import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PUBLIC_PRODUCT_ALLOWED_KEYS,
  applyBatchCategoryUpdate,
  getEstimatedProductUnitValue,
  mergeProductsWithPrivateCosts,
  normalizeFirestoreProduct,
  sanitizePublicProductDocForFirestore,
  stripCostPriceFromProductsCache,
  toFirestoreProductInternalCostPayload,
  toFirestoreProductPayload,
  type Product,
} from './erpLogic';
import {
  auditProductInternalCostIsolation,
  createInMemoryProductCostMigrationAdapter,
  executeProductCostMigrationRollback,
  executeStage1CopyLegacyCostsToPrivate,
  executeStage2StripLegacyCostFromPublicProducts,
  verifyMigrationSnapshotChecksum,
  type ProductCostMigrationBackupSnapshot,
} from './productInternalCostMigration';
import {
  createInMemoryCanonicalAdapter,
  executeCanonicalCreateQuote,
  executeCanonicalProposalSave,
  executeCanonicalStatusTransition,
} from './canonicalSyncEngine';
import { calculateProposalFinancials } from './pricingAndWhatsApp';
import { calculateBidFinancials } from './biddingModule';
import { calculateServiceOrderFinancials } from './serviceOrderModule';
import {
  buildCsvImportPreview,
  type CsvProductImportPayload,
} from './csvSpreadsheetImporter';
import {
  analyzeBackupRestorePlan,
  buildErpBackupDocument,
  executeSafeRestoreWithAdapter,
  type BackupRestorePersistenceAdapter,
} from './backupEngine';

function makeRawPublicProductDoc(
  id: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    id,
    sku: id,
    name: `Mangueira Hidráulica ${id}`,
    oem: 'SAE-100R2AT',
    category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
    system: 'Mangueiras e Conexões',
    application: 'Aplicação linha pesada diesel e implementos hidráulicos.',
    stock: 20,
    demo: false,
    referencePrice: 180,
    brand: 'Gates',
    ...overrides,
  };
}

describe('Missão 02 — Isolamento Definitivo dos Custos Internos', () => {
  it('1. Contrato e Regras: firestore.rules e firebase-blueprint.json proíbem costPrice em /products e isolam /product_internal_costs para admins', () => {
    const rulesContent = fs.readFileSync(
      path.resolve(process.cwd(), 'firestore.rules'),
      'utf8'
    );
    const blueprint = JSON.parse(
      fs.readFileSync(
        path.resolve(process.cwd(), 'firebase-blueprint.json'),
        'utf8'
      )
    ) as {
      entities: Record<string, { properties: Record<string, unknown> }>;
      firestore: Record<string, unknown>;
    };

    // Extrai o corpo de function isValidProduct(data)
    const isValidProductMatch = rulesContent.match(
      /function isValidProduct\(data\)\s*\{([\s\S]*?)\n\s*\}/
    );
    assert.ok(isValidProductMatch, 'Função isValidProduct(data) deve existir em firestore.rules');
    const isValidProductBody = isValidProductMatch[1];

    // costPrice não pode estar no hasOnly nem ser permitido como campo opcional
    const hasOnlyMatch = isValidProductBody.match(/hasOnly\(\[([\s\S]*?)\]\)/);
    assert.ok(hasOnlyMatch, 'isValidProduct deve conter data.keys().hasOnly([...])');
    assert.equal(
      hasOnlyMatch[1].includes("'costPrice'"),
      false,
      'costPrice deve estar ausente de hasOnly em isValidProduct()'
    );
    assert.match(
      isValidProductBody,
      /!\('costPrice'\s+in\s+data\)/,
      'isValidProduct() deve proibir explicitamente costPrice'
    );

    // Allowlist de chaves públicas em TypeScript sincronizada com firestore.rules
    for (const key of PUBLIC_PRODUCT_ALLOWED_KEYS) {
      assert.equal(
        hasOnlyMatch[1].includes(`'${key}'`),
        true,
        `Chave pública "${key}" deve constar na allowlist de isValidProduct()`
      );
    }
    assert.equal(
      (PUBLIC_PRODUCT_ALLOWED_KEYS as readonly string[]).includes('costPrice'),
      false
    );

    // /products preserva leitura pública e exige isAdmin() nas mutações
    const productsMatch = rulesContent.match(
      /match \/products\/\{productId\}\s*\{([\s\S]*?)\n\s*\}/
    );
    assert.ok(productsMatch, 'Bloco match /products/{productId} deve existir');
    assert.match(productsMatch[1], /allow get:\s*if isValidId\(productId\);/);
    assert.match(productsMatch[1], /allow list:\s*if true;/);
    assert.match(productsMatch[1], /allow create:\s*if (isAdmin\(\)|canWriteProducts\(\)|hasAnyRole\(\['proprietario', 'gerente', 'estoquista'\]\))/);
    assert.match(productsMatch[1], /allow update:\s*if (isAdmin\(\)|canWriteProducts\(\))/);
    assert.match(productsMatch[1], /allow delete:\s*if (isAdmin\(\)|hasAnyRole\(\['proprietario', 'gerente'\]\)|isOwner\(\))/);

    // /product_internal_costs restringe get, list, create, update, delete exclusivamente a cargos autorizados no RBAC
    const privateCostsMatch = rulesContent.match(
      /match \/product_internal_costs\/\{productId\}\s*\{([\s\S]*?)\n\s*\}/
    );
    assert.ok(privateCostsMatch, 'Bloco match /product_internal_costs/{productId} deve existir');
    assert.match(privateCostsMatch[1], /allow get:\s*if (isAdmin\(\)|canReadInternalCosts\(\))/);
    assert.match(privateCostsMatch[1], /allow list:\s*if (isAdmin\(\)|canReadInternalCosts\(\))/);
    assert.match(privateCostsMatch[1], /allow create:\s*if (isAdmin\(\)|canWriteInternalCosts\(\))/);
    assert.match(privateCostsMatch[1], /allow update:\s*if (isAdmin\(\)|canWriteInternalCosts\(\))/);
    assert.match(privateCostsMatch[1], /allow delete:\s*if (isAdmin\(\)|canWriteInternalCosts\(\)|hasAnyRole\(\['proprietario', 'gerente'\]\))/);

    // firebase-blueprint.json sincronizado sem costPrice em Product e com ProductInternalCost
    assert.equal(
      'costPrice' in blueprint.entities.Product.properties,
      false,
      'firebase-blueprint.json não deve declarar costPrice na entidade pública Product'
    );
    assert.ok(blueprint.entities.ProductInternalCost);
    assert.ok(blueprint.firestore['/product_internal_costs/{productId}']);
  });

  it('2. Serializador público nunca envia costPrice ou campos confidenciais para /products', () => {
    const publicPayload = toFirestoreProductPayload({
      id: '000501',
      sku: '000501',
      name: 'Terminal Hidráulico JIC 3/4',
      oem: 'JIC-34',
      category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
      system: 'Mangueiras e Conexões',
      vehicleModel: 'Scania R450',
      vehicleYear: '2022',
      application: 'Conexão linha hidráulica',
      stock: 14,
      demo: false,
      costPrice: 42.75,
      referencePrice: 89.9,
      brand: 'Parker',
    });

    assert.equal('costPrice' in publicPayload, false);
    assert.equal(publicPayload.referencePrice, 89.9);
    assert.equal(publicPayload.stock, 14);
    assert.equal(publicPayload.brand, 'Parker');

    const allowedSet = new Set<string>(PUBLIC_PRODUCT_ALLOWED_KEYS);
    for (const key of Object.keys(publicPayload)) {
      assert.equal(
        allowedSet.has(key),
        true,
        `Chave inesperada "${key}" emitida pelo serializador público`
      );
    }

    // Sanitizador de documento legado bruto remove costPrice e shadow fields preservando campos públicos
    const sanitized = sanitizePublicProductDocForFirestore(
      '000501',
      makeRawPublicProductDoc('000501', {
        costPrice: 42.75,
        marginPercent: 110,
        supplierSecret: 'Distribuidora X',
      }),
      { stock: 11.5 }
    );
    assert.equal('costPrice' in sanitized, false);
    assert.equal('marginPercent' in sanitized, false);
    assert.equal('supplierSecret' in sanitized, false);
    assert.equal(sanitized.stock, 11.5);
    assert.equal(sanitized.referencePrice, 180);
  });

  it('3. ERP consulta custos EXCLUSIVAMENTE em /product_internal_costs e nunca usa costPrice legado de /products nem grava custo no cache público', () => {
    // Mesmo que um documento antigo em /products ainda contenha costPrice, a normalização pública o descarta
    const legacyPublicProd = normalizeFirestoreProduct(
      'PROD-001',
      makeRawPublicProductDoc('PROD-001', { costPrice: 55.0 })
    );
    assert.equal(legacyPublicProd.costPrice, undefined);
    assert.equal(legacyPublicProd.referencePrice, 180);

    // Mesclagem exclusiva com a coleção privada
    const mergedWithPrivate = mergeProductsWithPrivateCosts(
      [
        { ...legacyPublicProd, costPrice: 999.99 }, // simulando resíduo indevido no objeto público
        normalizeFirestoreProduct('PROD-002', makeRawPublicProductDoc('PROD-002')),
      ],
      {
        'PROD-001': 72.4,
      }
    );

    assert.equal(
      mergedWithPrivate[0].costPrice,
      72.4,
      'Deve usar exclusivamente o valor da coleção privada /product_internal_costs'
    );
    assert.equal(
      mergedWithPrivate[1].costPrice,
      undefined,
      'Produto sem entrada em /product_internal_costs não deve receber custo'
    );

    // Se a coleção privada estiver vazia (ex.: após logout ou sem permissão), qualquer custo residual é removido
    const mergedWithoutPrivate = mergeProductsWithPrivateCosts(mergedWithPrivate, {});
    assert.equal(mergedWithoutPrivate[0].costPrice, undefined);
    assert.equal('costPrice' in mergedWithoutPrivate[0], false);

    // Cache local de produtos públicos sempre remove costPrice
    const cleanedCache = stripCostPriceFromProductsCache(mergedWithPrivate);
    assert.equal('costPrice' in cleanedCache[0], false);
    assert.equal('costPrice' in cleanedCache[1], false);

    // Modo explícito de restauração de backup administrativo continua preservando costPrice do snapshot privado
    const backupHydrated = normalizeFirestoreProduct(
      'PROD-001',
      makeRawPublicProductDoc('PROD-001', { costPrice: 55.0 }),
      { includeLegacyCostPrice: true }
    );
    assert.equal(backupHydrated.costPrice, 55.0);
  });

  it('4. Margens do ERP (orçamentos, licitações, OS e avaliação de estoque) continuam calculando corretamente com custos vindos da coleção privada', () => {
    const publicProduct = normalizeFirestoreProduct(
      'PROD-MARGEM-01',
      makeRawPublicProductDoc('PROD-MARGEM-01', {
        referencePrice: 200,
        costPrice: 1, // custo legado intencionalmente falso que deve ser ignorado
      })
    );
    const [hydratedProduct] = mergeProductsWithPrivateCosts([publicProduct], {
      'PROD-MARGEM-01': 120,
    });
    assert.equal(hydratedProduct.costPrice, 120);

    // Orçamento / Proposta
    const quoteFin = calculateProposalFinancials(
      [
        {
          lineId: 'l1',
          sku: hydratedProduct.sku,
          name: hydratedProduct.name,
          quantity: 3,
          unitPrice: hydratedProduct.referencePrice!,
          unitCost: hydratedProduct.costPrice,
        },
      ],
      0,
      0
    );
    assert.equal(quoteFin.valid, true);
    assert.equal(quoteFin.finalTotal, 600);
    assert.equal(quoteFin.internalCostTotal, 360);
    assert.equal(quoteFin.grossProfit, 240);
    assert.equal(quoteFin.effectiveMarginPercent, 40);

    // Licitação
    const bidFin = calculateBidFinancials([
      {
        id: 'b1',
        itemNumber: '01',
        description: hydratedProduct.name,
        unit: 'UN',
        quantity: 2,
        referenceUnitPrice: 220,
        costUnitPrice: hydratedProduct.costPrice!,
        bidUnitPrice: 200,
        itemType: 'part',
      },
    ]);
    assert.equal(bidFin.offeredTotal, 400);
    assert.equal(bidFin.costTotal, 240);
    assert.equal(bidFin.grossProfit, 160);

    // Ordem de Serviço
    const osFin = calculateServiceOrderFinancials([
      {
        id: 'os1',
        itemType: 'part',
        description: hydratedProduct.name,
        quantity: 2,
        unitPrice: 200,
        unitCost: hydratedProduct.costPrice,
      },
    ]);
    assert.equal(osFin.partsSubtotal, 400);
    assert.equal(osFin.estimatedCost, 240);
    assert.equal(osFin.estimatedProfit, 160);

    // Avaliação de estoque sem referencePrice usa costPrice privado real
    assert.equal(
      getEstimatedProductUnitValue({ ...hydratedProduct, referencePrice: undefined }),
      120
    );
  });

  it('5. Baixa e estorno atômicos de estoque em canonicalSyncEngine nunca regravam costPrice legado em /products', async () => {
    const adapter = createInMemoryCanonicalAdapter();
    await adapter.setDoc(
      'products',
      'PROD-STOCK-LEG',
      makeRawPublicProductDoc('PROD-STOCK-LEG', {
        stock: 10,
        costPrice: 85.5, // simulando documento antigo ainda não higienizado
      })
    );

    const actor = {
      uid: 'admin-1',
      email: 'gabriel.gold1709@gmail.com',
      role: 'admin' as const,
    };

    const created = await executeCanonicalCreateQuote(
      adapter,
      {
        canonicalId: 'COT-M02-STOCK1',
        protocol: '#COT-M02-STOCK1',
        origin: 'erp_manual',
        customerName: 'Frota Alpha',
        customerPhone: '11988887777',
        vehicleSummary: 'Volvo FH 540',
        rawPartsText: '2x Mangueira',
        items: [
          {
            lineId: 'line-1',
            sku: 'PROD-STOCK-LEG',
            name: 'Mangueira Hidráulica PROD-STOCK-LEG',
            quantity: 2,
            unitPrice: 180,
            catalogProductId: 'PROD-STOCK-LEG',
            catalogSku: 'PROD-STOCK-LEG',
          },
        ],
      },
      actor
    );
    assert.equal(created.ok, true);

    const saved = await executeCanonicalProposalSave(adapter, {
      canonicalId: 'COT-M02-STOCK1',
      expectedVersion: created.record!.version,
      targetStatus: 'proposta_enviada_confirmada',
      items: [
        {
          lineId: 'line-1',
          sku: 'PROD-STOCK-LEG',
          name: 'Mangueira Hidráulica PROD-STOCK-LEG',
          quantity: 2,
          unitPrice: 180,
          unitCost: 85.5,
          catalogProductId: 'PROD-STOCK-LEG',
          catalogSku: 'PROD-STOCK-LEG',
        },
      ],
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: 'PIX À VISTA',
      deliveryLeadTime: 'Pronta entrega',
      actor,
    });
    assert.equal(saved.ok, true);

    const closed = await executeCanonicalStatusTransition(adapter, {
      canonicalId: 'COT-M02-STOCK1',
      expectedVersion: saved.record!.version,
      targetStatus: 'venda_concluida',
      actor,
    });
    assert.equal(closed.ok, true);

    const docAfterDeduct = await adapter.getDoc('products', 'PROD-STOCK-LEG');
    assert.ok(docAfterDeduct);
    assert.equal(docAfterDeduct.stock, 8);
    assert.equal(
      'costPrice' in docAfterDeduct,
      false,
      'Baixa de estoque jamais pode regravar costPrice em /products'
    );

    const cancelled = await executeCanonicalStatusTransition(adapter, {
      canonicalId: 'COT-M02-STOCK1',
      expectedVersion: closed.record!.version,
      targetStatus: 'cancelado',
      actor: { ...actor, authorizedByAdmin: true, reason: 'Teste estorno Missão 02' },
    });
    assert.equal(cancelled.ok, true);

    const docAfterReversal = await adapter.getDoc('products', 'PROD-STOCK-LEG');
    assert.ok(docAfterReversal);
    assert.equal(docAfterReversal.stock, 10);
    assert.equal(
      'costPrice' in docAfterReversal,
      false,
      'Estorno de estoque jamais pode regravar costPrice em /products'
    );
  });

  it('6. Migração reversível em 2 etapas: dry-run, cópia Etapa 1 com validação de integridade, trava na Etapa 2, limpeza segura e rollback integral', async () => {
    const adapter = createInMemoryProductCostMigrationAdapter({
      products: {
        // Legado puro (custo apenas em /products)
        'PROD-LEG-1': makeRawPublicProductDoc('PROD-LEG-1', { costPrice: 64.5 }),
        // Já copiado para privado, pendente limpeza pública
        'PROD-SYNC-2': makeRawPublicProductDoc('PROD-SYNC-2', { costPrice: 90.0 }),
        // Divergência entre legado público (50) e privado mais recente (75)
        'PROD-CONF-3': makeRawPublicProductDoc('PROD-CONF-3', { costPrice: 50.0 }),
        // Novo já isolado (sem costPrice em /products)
        'PROD-NEW-4': makeRawPublicProductDoc('PROD-NEW-4'),
      },
      productInternalCosts: {
        'PROD-SYNC-2': toFirestoreProductInternalCostPayload({
          productId: 'PROD-SYNC-2',
          costPrice: 90.0,
          updatedByUid: 'admin-1',
          updatedAt: '2026-12-10T10:00:00.000Z',
        }) as unknown as Record<string, unknown>,
        'PROD-CONF-3': toFirestoreProductInternalCostPayload({
          productId: 'PROD-CONF-3',
          costPrice: 75.0,
          updatedByUid: 'admin-1',
          updatedAt: '2026-12-12T10:00:00.000Z',
        }) as unknown as Record<string, unknown>,
        'PROD-NEW-4': toFirestoreProductInternalCostPayload({
          productId: 'PROD-NEW-4',
          costPrice: 110.0,
          updatedByUid: 'admin-1',
          updatedAt: '2026-12-13T10:00:00.000Z',
        }) as unknown as Record<string, unknown>,
        // Órfão
        'PROD-ORPHAN-9': toFirestoreProductInternalCostPayload({
          productId: 'PROD-ORPHAN-9',
          costPrice: 30.0,
          updatedByUid: 'admin-1',
          updatedAt: '2026-12-01T10:00:00.000Z',
        }) as unknown as Record<string, unknown>,
      },
    });

    const actor = { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com' };

    // 1. Auditoria inicial identifica todos os estados sem alterar nada
    const initialAudit = await auditProductInternalCostIsolation(adapter);
    assert.equal(initialAudit.totalPublicProducts, 4);
    assert.equal(initialAudit.productsWithPublicCostCount, 3);
    assert.equal(initialAudit.pendingMigrationCount, 1);
    assert.equal(initialAudit.pendingPublicCleanupCount, 1);
    assert.equal(initialAudit.conflictMismatchCount, 1);
    assert.equal(initialAudit.isolatedCleanCount, 1);
    assert.equal(initialAudit.orphanPrivateCostCount, 1);
    assert.equal(initialAudit.safeToDeployStrictRules, false);

    // 2. TRAVA DE SEGURANÇA: tentar Etapa 2 ANTES da Etapa 1 bloqueia PROD-LEG-1 (sem privado) e PROD-CONF-3 (conflito)
    const prematureStage2 = await executeStage2StripLegacyCostFromPublicProducts(
      adapter,
      actor,
      { dryRun: true }
    );
    assert.equal(prematureStage2.ok, false);
    assert.deepEqual(prematureStage2.blockedUnmigratedIds.sort(), [
      'PROD-CONF-3',
      'PROD-LEG-1',
    ]);
    assert.deepEqual(prematureStage2.cleanedProductIds, ['PROD-SYNC-2']);

    // 3. Etapa 1 em dry-run não escreve nada
    const stage1Dry = await executeStage1CopyLegacyCostsToPrivate(adapter, actor);
    assert.equal(stage1Dry.dryRun, true);
    assert.deepEqual(stage1Dry.copiedProductIds, ['PROD-LEG-1']);
    assert.deepEqual(stage1Dry.conflictProductIds, ['PROD-CONF-3']);
    assert.equal(adapter.productInternalCosts.has('PROD-LEG-1'), false);

    // 4. Etapa 1 real: copia PROD-LEG-1, preserva PROD-CONF-3 (75.0), valida integridade e NÃO altera /products
    const stage1Real = await executeStage1CopyLegacyCostsToPrivate(adapter, actor, {
      dryRun: false,
      nowIso: () => '2026-12-14T14:00:00.000Z',
    });
    assert.equal(stage1Real.ok, true);
    assert.equal(stage1Real.integrityVerified, true);
    assert.equal(adapter.productInternalCosts.get('PROD-LEG-1')?.costPrice, 64.5);
    assert.equal(adapter.productInternalCosts.get('PROD-CONF-3')?.costPrice, 75.0);
    assert.equal(
      adapter.products.get('PROD-LEG-1')?.costPrice,
      64.5,
      'Etapa 1 nunca deve remover campos de /products'
    );

    // 5. Etapa 2 real (autorizando preservar valor privado validado para PROD-CONF-3): limpa todos os /products
    const stage2Real = await executeStage2StripLegacyCostFromPublicProducts(
      adapter,
      actor,
      {
        dryRun: false,
        allowVerifiedPrivateOverride: true,
        nowIso: () => '2026-12-14T14:05:00.000Z',
      }
    );
    assert.equal(stage2Real.ok, true);
    assert.equal(stage2Real.integrityVerified, true);
    assert.equal(stage2Real.remainingPublicCostCount, 0);
    assert.deepEqual(stage2Real.cleanedProductIds.sort(), [
      'PROD-CONF-3',
      'PROD-LEG-1',
      'PROD-SYNC-2',
    ]);

    for (const [docId, docData] of adapter.products.entries()) {
      assert.equal(
        'costPrice' in docData,
        false,
        `Documento público /products/${docId} ainda contém costPrice após Etapa 2`
      );
    }

    const postAudit = await auditProductInternalCostIsolation(adapter);
    assert.equal(postAudit.isFullyIsolated, true);
    assert.equal(postAudit.safeToDeployStrictRules, true);
    assert.equal(postAudit.productsWithPublicCostCount, 0);

    // 6. Rollback da Etapa 2 rejeita snapshot adulterado
    const tamperedRollback = await executeProductCostMigrationRollback(
      adapter,
      { ...stage2Real.snapshot, checksum: 'fnv1a-00000000' },
      { dryRun: false }
    );
    assert.equal(tamperedRollback.ok, false);
    assert.equal(tamperedRollback.checksumValid, false);

    // 7. Rollback integral da Etapa 2 e depois da Etapa 1 restaura estado exato inicial
    const rbStage2 = await executeProductCostMigrationRollback(
      adapter,
      stage2Real.snapshot,
      { dryRun: false }
    );
    assert.equal(rbStage2.ok, true);
    assert.equal(rbStage2.restoredPublicCount, 3);
    assert.equal(adapter.products.get('PROD-LEG-1')?.costPrice, 64.5);

    const rbStage1 = await executeProductCostMigrationRollback(
      adapter,
      stage1Real.snapshot,
      { dryRun: false }
    );
    assert.equal(rbStage1.ok, true);
    assert.equal(rbStage1.deletedPrivateCount, 1);
    assert.equal(
      adapter.productInternalCosts.has('PROD-LEG-1'),
      false,
      'Rollback da Etapa 1 deve remover custo privado criado apenas na migração'
    );
    assert.equal(
      adapter.productInternalCosts.get('PROD-CONF-3')?.costPrice,
      75.0,
      'Rollback nunca deve perder custos privados pré-existentes'
    );
  });
});

describe('Missão 02.1 — Hardening Definitivo da Migração de Custos', () => {
  const actor = { uid: 'admin-hardening-1', email: 'gabriel.gold1709@gmail.com' };

  it('1. Snapshot SHA-256 é entregue ANTES da primeira escrita e protege metadados e payload contra adulteração', async () => {
    const timeline: string[] = [];
    let capturedSnapshot: ProductCostMigrationBackupSnapshot | null = null;
    let persistedSnapshot: ProductCostMigrationBackupSnapshot | null = null;

    const adapter = createInMemoryProductCostMigrationAdapter({
      products: {
        'SNAP-01': makeRawPublicProductDoc('SNAP-01', { costPrice: 45.25 }),
      },
      onBeforeSetPrivateCost(docId) {
        timeline.push(`write_private:${docId}`);
      },
    });

    const res = await executeStage1CopyLegacyCostsToPrivate(adapter, actor, {
      dryRun: false,
      nowIso: () => '2026-12-14T15:00:00.000Z',
      persistSnapshot(snap) {
        timeline.push('persist_snapshot');
        persistedSnapshot = snap;
      },
      onSnapshotReady(snap) {
        timeline.push('on_snapshot_ready');
        capturedSnapshot = snap;
      },
    });

    assert.equal(res.ok, true);
    assert.equal(res.snapshotDispatchedBeforeWrite, true);
    assert.deepEqual(timeline, [
      'persist_snapshot',
      'on_snapshot_ready',
      'write_private:SNAP-01',
    ]);
    assert.ok(capturedSnapshot);
    assert.ok(persistedSnapshot);
    assert.match(res.snapshot.checksum, /^sha256-[0-9a-f]{64}$/);
    assert.equal(await verifyMigrationSnapshotChecksum(res.snapshot), true);

    // Adulterar qualquer metadado protegido (schemaVersion, snapshotId, stage, createdAtIso, actorUid, beforePublicDocs, beforePrivateDocs) invalida SHA-256
    assert.equal(
      await verifyMigrationSnapshotChecksum({
        ...res.snapshot,
        snapshotId: 'COST-MIG-TAMPERED',
      }),
      false
    );
    assert.equal(
      await verifyMigrationSnapshotChecksum({
        ...res.snapshot,
        actorUid: 'attacker-uid',
      }),
      false
    );
    assert.equal(
      await verifyMigrationSnapshotChecksum({
        ...res.snapshot,
        createdAtIso: '2026-12-15T00:00:00.000Z',
      }),
      false
    );
    assert.equal(
      await verifyMigrationSnapshotChecksum({
        ...res.snapshot,
        stage: 'stage2_strip_public_cost',
      }),
      false
    );
    assert.equal(
      await verifyMigrationSnapshotChecksum({
        ...res.snapshot,
        checksum: 'fnv1a-deadbeef',
      }),
      false
    );
  });

  it('2. Interrupção inesperada no meio da migração preserva snapshot entregue previamente e permite retomada idempotente', async () => {
    let failOnSecond = true;
    const savedSnapshots: ProductCostMigrationBackupSnapshot[] = [];

    const adapter = createInMemoryProductCostMigrationAdapter({
      products: {
        'RES-01': makeRawPublicProductDoc('RES-01', { costPrice: 10 }),
        'RES-02': makeRawPublicProductDoc('RES-02', { costPrice: 20 }),
        'RES-03': makeRawPublicProductDoc('RES-03', { costPrice: 30 }),
      },
      onBeforeSetPrivateCost(docId) {
        if (failOnSecond && docId === 'RES-02') {
          throw new Error('Simulação de queda de rede no item RES-02');
        }
      },
    });

    // Execução 1: interrompe no 2º item, mas o snapshot completo já foi salvo antes do 1º write
    const firstRun = await executeStage1CopyLegacyCostsToPrivate(adapter, actor, {
      dryRun: false,
      nowIso: () => '2026-12-14T15:05:00.000Z',
      persistSnapshot(snap) {
        savedSnapshots.push(snap);
      },
    });

    assert.equal(firstRun.ok, false);
    assert.equal(firstRun.interrupted, true);
    assert.equal(firstRun.snapshotDispatchedBeforeWrite, true);
    assert.equal(savedSnapshots.length, 1);
    assert.deepEqual(
      Object.keys(savedSnapshots[0].beforePublicDocs).sort(),
      ['RES-01', 'RES-02', 'RES-03'],
      'Snapshot entregue antes da 1ª escrita deve cobrir o lote inteiro para recuperação'
    );
    assert.deepEqual(firstRun.writtenProductIds, ['RES-01']);
    assert.equal(firstRun.failedWrites.length, 1);
    assert.equal(firstRun.failedWrites[0].docId, 'RES-02');

    // Execução 2 (retomada): RES-01 já sincronizado é pulado e RES-02/RES-03 são concluídos
    failOnSecond = false;
    const resumedRun = await executeStage1CopyLegacyCostsToPrivate(adapter, actor, {
      dryRun: false,
      nowIso: () => '2026-12-14T15:06:00.000Z',
    });

    assert.equal(resumedRun.ok, true);
    assert.equal(resumedRun.interrupted, false);
    assert.equal(resumedRun.alreadySyncedCount, 1);
    assert.deepEqual(resumedRun.writtenProductIds.sort(), ['RES-02', 'RES-03']);
    assert.equal(adapter.productInternalCosts.get('RES-01')?.costPrice, 10);
    assert.equal(adapter.productInternalCosts.get('RES-02')?.costPrice, 20);
    assert.equal(adapter.productInternalCosts.get('RES-03')?.costPrice, 30);

    // E o snapshot salvo antes da 1ª execução permite rollback integral do lote inteiro (RES-01 + RES-02 + RES-03) se necessário
    const rbFirst = await executeProductCostMigrationRollback(
      adapter,
      savedSnapshots[0],
      { dryRun: false }
    );
    // RES-01 bate com o timestamp da 1ª execução; RES-02 e RES-03 tiveram updatedAt da 2ª execução -> detectados como divergentes para proteção!
    assert.deepEqual(rbFirst.deletedPrivateIds, ['RES-01']);
    assert.equal(rbFirst.conflictCount, 2);
  });

  it('3. Paginação completa acima de 5.000 documentos sem teto silencioso e detecção na última página', async () => {
    const products: Record<string, Record<string, unknown>> = {};
    const privateCosts: Record<string, Record<string, unknown>> = {};
    const TOTAL = 5250;

    for (let i = 1; i <= TOTAL; i++) {
      const id = `P-${String(i).padStart(5, '0')}`;
      if (i === TOTAL) {
        // Último documento (página 11) ainda possui costPrice legado não migrado
        products[id] = makeRawPublicProductDoc(id, { costPrice: 77.7 });
      } else {
        products[id] = makeRawPublicProductDoc(id);
        privateCosts[id] = toFirestoreProductInternalCostPayload({
          productId: id,
          costPrice: 50,
          updatedByUid: actor.uid,
          updatedAt: '2026-12-14T10:00:00.000Z',
        }) as unknown as Record<string, unknown>;
      }
    }

    const adapter = createInMemoryProductCostMigrationAdapter({
      products,
      productInternalCosts: privateCosts,
    });

    const report = await auditProductInternalCostIsolation(adapter, {
      pageSize: 500,
    });

    assert.equal(report.totalPublicProducts, 5250);
    assert.equal(report.totalPrivateCostDocs, 5249);
    assert.equal(report.publicPagesProcessed, 11);
    assert.equal(report.privatePagesProcessed, 11);
    assert.equal(report.paginationCompleted, true);
    assert.equal(report.productsWithPublicCostCount, 1);
    assert.equal(report.pendingMigrationCount, 1);
    assert.equal(report.safeToDeployStrictRules, false);

    const lastPending = report.items.find((it) => it.productId === 'P-05250');
    assert.equal(lastPending?.status, 'pending_migration_to_private');
  });

  it('4. Auditoria inclui documentos sem campo stock ou com stock inválido e contabiliza produtos sem custo público e privado', async () => {
    const noStockDoc = makeRawPublicProductDoc('NO-STOCK-01', { costPrice: 40 });
    delete noStockDoc.stock;

    const badStockDoc = makeRawPublicProductDoc('BAD-STOCK-02', {
      stock: -5,
    });

    const noCostDoc = makeRawPublicProductDoc('NO-COST-03');

    const adapter = createInMemoryProductCostMigrationAdapter({
      products: {
        'NO-STOCK-01': noStockDoc,
        'BAD-STOCK-02': badStockDoc,
        'NO-COST-03': noCostDoc,
      },
      productInternalCosts: {
        'ORPHAN-99': toFirestoreProductInternalCostPayload({
          productId: 'ORPHAN-99',
          costPrice: 12,
          updatedByUid: actor.uid,
          updatedAt: '2026-12-14T10:00:00.000Z',
        }) as unknown as Record<string, unknown>,
      },
    });

    const report = await auditProductInternalCostIsolation(adapter);
    assert.equal(report.totalPublicProducts, 3);
    assert.equal(report.productsWithoutValidStockCount, 2);
    assert.equal(report.pendingMigrationCount, 1);
    assert.equal(report.noCostRegisteredCount, 2);
    assert.equal(report.productsWithoutPrivateCostCount, 3);
    assert.equal(report.orphanPrivateCostCount, 1);
    assert.equal(report.safeToDeployStrictRules, false);

    const noCostItem = report.items.find((i) => i.productId === 'NO-COST-03');
    assert.equal(noCostItem?.status, 'no_cost_registered');
    assert.equal(noCostItem?.hasLegacyPublicCost, false);
    assert.equal(noCostItem?.hasPrivateCost, false);
  });

  it('5. Custo legado em formato brasileiro ("120,50" e "R$ 1.250,90") é detectado na auditoria e bloqueado explicitamente na Etapa 2', async () => {
    const adapter = createInMemoryProductCostMigrationAdapter({
      products: {
        'BR-COST-01': makeRawPublicProductDoc('BR-COST-01', {
          costPrice: '120,50',
        }),
        'BR-COST-02': makeRawPublicProductDoc('BR-COST-02', {
          costPrice: 'R$ 1.250,90',
        }),
      },
    });

    const audit = await auditProductInternalCostIsolation(adapter);
    assert.equal(audit.invalidLegacyCostCount, 2);
    assert.equal(audit.safeToDeployStrictRules, false);
    const brItem = audit.items.find((i) => i.productId === 'BR-COST-01');
    assert.equal(brItem?.status, 'invalid_legacy_cost');
    assert.equal(brItem?.isBrazilianFormatCandidate, true);

    const stage1 = await executeStage1CopyLegacyCostsToPrivate(adapter, actor, {
      dryRun: false,
    });
    assert.deepEqual(stage1.invalidLegacyProductIds.sort(), [
      'BR-COST-01',
      'BR-COST-02',
    ]);
    assert.equal(adapter.productInternalCosts.size, 0);

    const stage2 = await executeStage2StripLegacyCostFromPublicProducts(
      adapter,
      actor,
      { dryRun: false }
    );
    assert.equal(stage2.ok, false);
    assert.equal(stage2.cleanedCount, 0);
    assert.equal(stage2.blockedInvalidLegacyCount, 2);
    assert.deepEqual(stage2.blockedInvalidLegacyIds.sort(), [
      'BR-COST-01',
      'BR-COST-02',
    ]);
    // Valores originais preservados intactos até normalização explícita
    assert.equal(adapter.products.get('BR-COST-01')?.costPrice, '120,50');
    assert.equal(adapter.products.get('BR-COST-02')?.costPrice, 'R$ 1.250,90');
  });

  it('6. Divergência entre custo público e privado é bloqueada na Etapa 2 e preservada na Etapa 1 por padrão', async () => {
    const adapter = createInMemoryProductCostMigrationAdapter({
      products: {
        'DIV-01': makeRawPublicProductDoc('DIV-01', { costPrice: 100 }),
      },
      productInternalCosts: {
        'DIV-01': toFirestoreProductInternalCostPayload({
          productId: 'DIV-01',
          costPrice: 135,
          updatedByUid: actor.uid,
          updatedAt: '2026-12-14T10:00:00.000Z',
        }) as unknown as Record<string, unknown>,
      },
    });

    const audit = await auditProductInternalCostIsolation(adapter);
    assert.equal(audit.conflictMismatchCount, 1);
    assert.equal(audit.safeToDeployStrictRules, false);

    const stage1 = await executeStage1CopyLegacyCostsToPrivate(adapter, actor, {
      dryRun: false,
    });
    assert.deepEqual(stage1.conflictProductIds, ['DIV-01']);
    assert.equal(adapter.productInternalCosts.get('DIV-01')?.costPrice, 135);

    const stage2 = await executeStage2StripLegacyCostFromPublicProducts(
      adapter,
      actor,
      { dryRun: false }
    );
    assert.equal(stage2.ok, false);
    assert.deepEqual(stage2.blockedUnmigratedIds, ['DIV-01']);
    assert.equal(adapter.products.get('DIV-01')?.costPrice, 100);
  });

  it('7. Rollback da Etapa 2 detecta alteração legítima posterior de estoque, preço, cadastro e metadados sem sobrescrevê-los', async () => {
    const adapter = createInMemoryProductCostMigrationAdapter({
      products: {
        'RB-STOCK': makeRawPublicProductDoc('RB-STOCK', {
          stock: 20,
          costPrice: 55,
        }),
        'RB-PRICE': makeRawPublicProductDoc('RB-PRICE', {
          referencePrice: 180,
          costPrice: 65,
        }),
        'RB-META': makeRawPublicProductDoc('RB-META', {
          name: 'Peça Original',
          brand: 'Gates',
          ncm: '40092110',
          costPrice: 75,
        }),
        'RB-CLEAN': makeRawPublicProductDoc('RB-CLEAN', {
          costPrice: 85,
        }),
      },
      productInternalCosts: {
        'RB-STOCK': toFirestoreProductInternalCostPayload({
          productId: 'RB-STOCK',
          costPrice: 55,
          updatedByUid: actor.uid,
          updatedAt: '2026-12-14T10:00:00.000Z',
        }) as unknown as Record<string, unknown>,
        'RB-PRICE': toFirestoreProductInternalCostPayload({
          productId: 'RB-PRICE',
          costPrice: 65,
          updatedByUid: actor.uid,
          updatedAt: '2026-12-14T10:00:00.000Z',
        }) as unknown as Record<string, unknown>,
        'RB-META': toFirestoreProductInternalCostPayload({
          productId: 'RB-META',
          costPrice: 75,
          updatedByUid: actor.uid,
          updatedAt: '2026-12-14T10:00:00.000Z',
        }) as unknown as Record<string, unknown>,
        'RB-CLEAN': toFirestoreProductInternalCostPayload({
          productId: 'RB-CLEAN',
          costPrice: 85,
          updatedByUid: actor.uid,
          updatedAt: '2026-12-14T10:00:00.000Z',
        }) as unknown as Record<string, unknown>,
      },
    });

    const stage2 = await executeStage2StripLegacyCostFromPublicProducts(
      adapter,
      actor,
      { dryRun: false }
    );
    assert.equal(stage2.ok, true);

    // Alterações legítimas ocorridas DEPOIS do snapshot da Etapa 2:
    // a) Baixa de estoque em RB-STOCK
    adapter.products.set('RB-STOCK', {
      ...adapter.products.get('RB-STOCK')!,
      stock: 14,
    });
    // b) Reajuste de preço de venda em RB-PRICE
    adapter.products.set('RB-PRICE', {
      ...adapter.products.get('RB-PRICE')!,
      referencePrice: 229.9,
    });
    // c) Alteração de cadastro/metadados fiscais em RB-META
    adapter.products.set('RB-META', {
      ...adapter.products.get('RB-META')!,
      name: 'Peça Atualizada Pós-Migração',
      ncm: '40092210',
    });
    // d) RB-CLEAN permanece sem alterações posteriores -> deve ser restaurado com segurança

    const rollback = await executeProductCostMigrationRollback(
      adapter,
      stage2.snapshot,
      { dryRun: false }
    );

    assert.equal(rollback.checksumValid, true);
    assert.equal(rollback.ok, false, 'Conflitos devem sinalizar necessidade de revisão');
    assert.deepEqual(rollback.restoredPublicIds, ['RB-CLEAN']);
    assert.equal(rollback.restoredPublicCount, 1);
    assert.equal(rollback.conflictCount, 3);

    // Verifica que nenhuma alteração legítima posterior foi sobrescrita!
    assert.equal(adapter.products.get('RB-STOCK')?.stock, 14);
    assert.equal('costPrice' in adapter.products.get('RB-STOCK')!, false);

    assert.equal(adapter.products.get('RB-PRICE')?.referencePrice, 229.9);
    assert.equal('costPrice' in adapter.products.get('RB-PRICE')!, false);

    assert.equal(
      adapter.products.get('RB-META')?.name,
      'Peça Atualizada Pós-Migração'
    );
    assert.equal(adapter.products.get('RB-META')?.ncm, '40092210');

    // RB-CLEAN (sem alterações posteriores) teve somente costPrice restaurado
    assert.equal(adapter.products.get('RB-CLEAN')?.costPrice, 85);

    // Relatório de conflitos indica exatamente os campos divergentes
    const stockConflict = rollback.conflicts.find((c) => c.docId === 'RB-STOCK');
    assert.deepEqual(stockConflict?.changedFields, ['stock']);
    const priceConflict = rollback.conflicts.find((c) => c.docId === 'RB-PRICE');
    assert.deepEqual(priceConflict?.changedFields, ['referencePrice']);
    const metaConflict = rollback.conflicts.find((c) => c.docId === 'RB-META');
    assert.deepEqual(metaConflict?.changedFields.sort(), ['name', 'ncm']);
  });

  it('8. Rollback da Etapa 1 NUNCA grava em /products e protege custo privado alterado após o snapshot', async () => {
    const adapter = createInMemoryProductCostMigrationAdapter({
      products: {
        'S1-UNTOUCHED': makeRawPublicProductDoc('S1-UNTOUCHED', {
          stock: 10,
          costPrice: 40,
        }),
        'S1-EDITED-PRIV': makeRawPublicProductDoc('S1-EDITED-PRIV', {
          stock: 15,
          costPrice: 60,
        }),
      },
    });

    const stage1 = await executeStage1CopyLegacyCostsToPrivate(adapter, actor, {
      dryRun: false,
      nowIso: () => '2026-12-14T16:00:00.000Z',
    });
    assert.equal(stage1.ok, true);
    assert.equal(adapter.publicWriteCount, 0);

    // Simula alteração posterior em /products (estoque) e em /product_internal_costs (nova NF-e)
    adapter.products.set('S1-UNTOUCHED', {
      ...adapter.products.get('S1-UNTOUCHED')!,
      stock: 4,
    });
    adapter.productInternalCosts.set(
      'S1-EDITED-PRIV',
      toFirestoreProductInternalCostPayload({
        productId: 'S1-EDITED-PRIV',
        costPrice: 72.5,
        updatedByUid: 'admin-nfe',
        notes: 'Entrada NF-e nº 9981',
        updatedAt: '2026-12-14T17:00:00.000Z',
      }) as unknown as Record<string, unknown>
    );

    const writesBeforeRollback = adapter.publicWriteCount;
    const rollback = await executeProductCostMigrationRollback(
      adapter,
      stage1.snapshot,
      { dryRun: false }
    );

    // REGRA ABSOLUTA: zero escritas em /products no rollback da Etapa 1
    assert.equal(adapter.publicWriteCount, writesBeforeRollback);
    assert.equal(rollback.restoredPublicCount, 0);
    assert.equal(adapter.products.get('S1-UNTOUCHED')?.stock, 4);

    // S1-UNTOUCHED (não modificado após Etapa 1) foi excluído de /product_internal_costs com segurança
    assert.deepEqual(rollback.deletedPrivateIds, ['S1-UNTOUCHED']);
    assert.equal(adapter.productInternalCosts.has('S1-UNTOUCHED'), false);

    // S1-EDITED-PRIV (modificado após snapshot) gerou conflito e NÃO foi excluído!
    assert.equal(rollback.conflictCount, 1);
    assert.equal(rollback.conflicts[0].docId, 'S1-EDITED-PRIV');
    assert.equal(
      rollback.conflicts[0].changedFields.includes('costPrice'),
      true
    );
    assert.equal(
      adapter.productInternalCosts.get('S1-EDITED-PRIV')?.costPrice,
      72.5
    );
  });

  it('9. Concorrência na Etapa 2: transação lê estado atual, preserva alteração concorrente de estoque/preço/cadastro e remove apenas costPrice', async () => {
    const adapter = createInMemoryProductCostMigrationAdapter({
      products: {
        'CONC-01': makeRawPublicProductDoc('CONC-01', {
          stock: 50,
          referencePrice: 200,
          application: 'Texto livre original sem prefixo',
          fiscalOrigin: '2',
          ncm: '40092110',
          costPrice: 95,
        }),
      },
      productInternalCosts: {
        'CONC-01': toFirestoreProductInternalCostPayload({
          productId: 'CONC-01',
          costPrice: 95,
          updatedByUid: actor.uid,
          updatedAt: '2026-12-14T10:00:00.000Z',
        }) as unknown as Record<string, unknown>,
      },
      onBeforeTransactionRead(docId) {
        if (docId === 'CONC-01') {
          // Simula venda concorrente + atualização de preço acontecendo DEPOIS da listagem inicial e ANTES da transação ler o doc!
          const cur = adapter.products.get('CONC-01')!;
          adapter.products.set('CONC-01', {
            ...cur,
            stock: 43,
            referencePrice: 249.9,
            brand: 'Parker',
          });
        }
      },
    });

    const stage2 = await executeStage2StripLegacyCostFromPublicProducts(
      adapter,
      actor,
      { dryRun: false }
    );

    assert.equal(stage2.ok, true);
    assert.deepEqual(stage2.cleanedProductIds, ['CONC-01']);

    const finalDoc = adapter.products.get('CONC-01')!;
    assert.equal('costPrice' in finalDoc, false);
    assert.equal(finalDoc.stock, 43, 'Baixa concorrente de estoque preservada');
    assert.equal(finalDoc.referencePrice, 249.9, 'Preço concorrente preservado');
    assert.equal(finalDoc.brand, 'Parker', 'Marca concorrente preservada');
    assert.equal(
      finalDoc.application,
      'Texto livre original sem prefixo',
      'Etapa 2 deve preservar todos os campos públicos atuais sem alterar application'
    );
    assert.equal(finalDoc.fiscalOrigin, '2');
    assert.equal(finalDoc.ncm, '40092110');
  });

  it('10. Cache local do catálogo não persiste costPrice após atualização em lote de categoria e em todos os caminhos de App.tsx', () => {
    const hydratedProducts: Product[] = [
      {
        ...normalizeFirestoreProduct('CAT-01', makeRawPublicProductDoc('CAT-01')),
        costPrice: 88.5,
      },
      {
        ...normalizeFirestoreProduct('CAT-02', makeRawPublicProductDoc('CAT-02')),
        costPrice: 132.0,
      },
    ];

    const { affectedProducts } = applyBatchCategoryUpdate(
      hydratedProducts,
      ['CAT-01'],
      'Utilitários (Pick-ups e Vans)'
    );
    assert.equal(affectedProducts.length, 1);

    const succeededMap = new Map(affectedProducts.map((p) => [p.id, p]));
    const cachedNext = stripCostPriceFromProductsCache(
      hydratedProducts.map((p) => succeededMap.get(p.id) ?? p)
    );
    const serialized = JSON.stringify(cachedNext);
    assert.equal(serialized.includes('costPrice'), false);
    assert.equal(cachedNext[0].category, 'Utilitários (Pick-ups e Vans)');

    // Verificação estática: todo `localStorage.setItem(PRODUCTS_STORAGE_KEY, ...)` não-vazio em App.tsx usa `stripCostPriceFromProductsCache`
    const appSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/App.tsx'),
      'utf8'
    );
    const lines = appSource.split('\n');
    const storageSetLineNumbers: number[] = [];
    lines.forEach((line, idx) => {
      if (
        line.includes('localStorage.setItem(') &&
        (/\bPRODUCTS_STORAGE_KEY\b/.test(line) ||
          /\bPRODUCTS_STORAGE_KEY\b/.test(lines[idx + 1] || ''))
      ) {
        storageSetLineNumbers.push(idx + 1);
      }
    });
    assert.ok(storageSetLineNumbers.length >= 6);
    for (const ln of storageSetLineNumbers) {
      const windowText = lines.slice(Math.max(0, ln - 12), ln + 3).join('\n');
      const isEmptyReset = windowText.includes('JSON.stringify([])');
      const usesStrip = windowText.includes('stripCostPriceFromProductsCache');
      assert.equal(
        isEmptyReset || usesStrip,
        true,
        `Gravação em PRODUCTS_STORAGE_KEY próxima à linha ${ln} de src/App.tsx deve usar stripCostPriceFromProductsCache`
      );
    }
  });

  it('11. Importação de CSV preserva fiscalOrigin ao atualizar produto existente sem enviar costPrice em publicProduct', () => {
    const existingProduct: Product = {
      ...normalizeFirestoreProduct(
        '01',
        makeRawPublicProductDoc('01', {
          sku: '01',
          fiscalOrigin: '2',
          ncm: '40092110',
          cest: '0100100',
          defaultCsosn: '500',
          defaultCfop: '5405',
          fiscalUnit: 'MT',
        })
      ),
      costPrice: 70,
    };

    const plan = buildCsvImportPreview({
      entityType: 'products',
      rows: [
        ['01', 'Mangueira Hidráulica 01 Atualizada', '35', '210,00', '82,50'],
      ],
      mapping: {
        sku: 0,
        name: 1,
        stock: 2,
        referencePrice: 3,
        costPrice: 4,
      },
      duplicatePolicy: 'update_existing',
      products: [existingProduct],
      productCodeLastNumber: 1,
      customers: [],
      suppliers: [],
      financialEntries: [],
    });

    assert.equal(plan.rows.length, 1);
    assert.equal(plan.rows[0].status, 'update');
    const payload = plan.rows[0].payload as CsvProductImportPayload;
    assert.equal(payload.publicProduct.fiscalOrigin, '2');
    assert.equal(payload.publicProduct.ncm, '40092110');
    assert.equal(payload.publicProduct.cest, '0100100');
    assert.equal(payload.publicProduct.defaultCsosn, '500');
    assert.equal(payload.publicProduct.defaultCfop, '5405');
    assert.equal(payload.publicProduct.fiscalUnit, 'MT');
    assert.equal('costPrice' in payload.publicProduct, false);
    assert.equal(payload.costPrice, 82.5);
  });

  it('12. Restauração de backup detecta diferenças em campos fiscais/marca (brand, ncm, cest, fiscalOrigin, defaultCsosn, defaultCfop, fiscalUnit, demo) e restaura corretamente', async () => {
    const backupProduct: Product = {
      ...normalizeFirestoreProduct(
        '05',
        makeRawPublicProductDoc('05', {
          sku: '05',
          brand: 'Continental',
          ncm: '40092110',
          cest: '0100100',
          fiscalOrigin: '2',
          defaultCsosn: '500',
          defaultCfop: '5405',
          fiscalUnit: 'MT',
          demo: false,
        })
      ),
      costPrice: 112.4,
    };

    const snapshot = buildErpBackupDocument({
      products: [backupProduct],
      solicitacoes: [],
      orders: [],
      kind: 'manual',
      actor: { uid: actor.uid, email: actor.email },
      now: new Date('2026-12-14T12:00:00.000Z'),
    });

    // Estado atual em produção tem EXATAMENTE os mesmos nome/sku/estoque/preços, mas campos fiscais e marca corrompidos/divergentes!
    const liveCorruptedProduct: Product = {
      ...backupProduct,
      brand: 'Outra Marca',
      ncm: '99999999',
      cest: undefined,
      fiscalOrigin: '0',
      defaultCsosn: '102',
      defaultCfop: '5102',
      fiscalUnit: 'UN',
    };

    const plan = analyzeBackupRestorePlan(snapshot, {
      products: [liveCorruptedProduct],
      solicitacoes: [],
      orders: [],
    });

    const prodDiff = plan.items.find(
      (it) => it.collection === 'products' && it.id === '05'
    );
    assert.ok(prodDiff);
    assert.notEqual(
      prodDiff.action,
      'skip_identical',
      'Diferenças em brand/ncm/cest/fiscalOrigin/defaultCsosn/defaultCfop/fiscalUnit jamais devem retornar skip_identical'
    );

    const writtenPublic: Record<string, Record<string, unknown>> = {};
    const writtenPrivate: Record<string, Record<string, unknown>> = {};

    const restoreAdapter: BackupRestorePersistenceAdapter = {
      async saveBackupSnapshot() {},
      async writeProduct(docId, payload) {
        writtenPublic[docId] = payload;
      },
      async writeProductInternalCost(docId, payload) {
        writtenPrivate[docId] = payload;
      },
      async writeQuoteAndMirror() {},
    };

    const report = await executeSafeRestoreWithAdapter({
      plan,
      currentState: {
        products: [liveCorruptedProduct],
        solicitacoes: [],
        orders: [],
      },
      adapter: restoreAdapter,
      actor: { uid: actor.uid, email: actor.email },
      overwriteNewerRecords: true,
      explicitOverwriteConfirmed: true,
    });

    assert.equal(report.ok, true);
    assert.ok(writtenPublic['05']);
    assert.equal('costPrice' in writtenPublic['05'], false);
    assert.equal(writtenPublic['05'].brand, 'Continental');
    assert.equal(writtenPublic['05'].ncm, '40092110');
    assert.equal(writtenPublic['05'].cest, '0100100');
    assert.equal(writtenPublic['05'].fiscalOrigin, '2');
    assert.equal(writtenPublic['05'].defaultCsosn, '500');
    assert.equal(writtenPublic['05'].defaultCfop, '5405');
    assert.equal(writtenPublic['05'].fiscalUnit, 'MT');
    assert.equal(writtenPrivate['05']?.costPrice, 112.4);
  });
});

