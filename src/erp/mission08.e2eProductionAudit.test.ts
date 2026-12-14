import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  generateCanonicalQuoteId,
  generateCanonicalProtocol,
  normalizeRawToCanonicalQuote,
} from './canonicalContract';
import {
  createInMemoryCanonicalAdapter,
  executeCanonicalCreateQuote,
  executeCanonicalProposalSave,
  executeCanonicalStatusTransition,
} from './canonicalSyncEngine';
import {
  calculateProposalFinancials,
  validateBrazilianWhatsAppPhone,
  buildValidatedWhatsAppLink,
} from './pricingAndWhatsApp';
import {
  calculateDashboardMetrics,
  deduplicateOrdersForMetrics,
  generateOrdersCsv,
  generateWhatsAppQuoteMessage,
  normalizeFirestoreOrder,
  normalizeFirestoreProduct,
  normalizeSolicitacaoOrcamento,
  type Product,
} from './erpLogic';
import {
  buildErpBackupDocument,
  analyzeBackupRestorePlan,
  executeSafeRestoreWithAdapter,
  type BackupRestorePersistenceAdapter,
} from './backupEngine';

const ADMIN_ACTOR = {
  uid: 'admin-audit-01',
  email: 'gabriel.gold1709@gmail.com',
  role: 'admin' as const,
};

describe('Missão 08/08 — Teste Integrado Essencial de 12 Etapas + Regressões de Produção', () => {
  it('executa integralmente as 12 etapas do fluxo ponta a ponta (Site -> DB -> ERP -> Proposta -> WhatsApp -> Confirmação Explícita -> Venda -> Estoque Transacional -> Histórico/Financeiro -> Idempotência)', async () => {
    // Catálogo inicial em estoque + 1 peça sob encomenda em ambiente totalmente isolado
    const store = createInMemoryCanonicalAdapter({
      products: {
        'MNG-HID-010': {
          id: 'MNG-HID-010',
          sku: 'MNG-HID-010',
          name: 'Mangueira Hidráulica SAE 100R2AT 1/2"',
          oem: 'DIN-EN853-2SN',
          category:
            'Máquinas Pesadas & Agrícolas (Tratores, Guindastes, Motoniveladoras)',
          system: 'Mangueiras e Conexões',
          application: 'Linha hidráulica máquinas pesadas',
          stock: 10,
          demo: false,
          madeToOrder: false,
          referencePrice: 385,
        },
        'MNG-ENC-099': {
          id: 'MNG-ENC-099',
          sku: 'MNG-ENC-099',
          name: 'Bomba Hidráulica Especial Sob Encomenda',
          oem: 'OEM-ENC-99',
          category:
            'Máquinas Pesadas & Agrícolas (Tratores, Guindastes, Motoniveladoras)',
          system: 'Transmissão e Hidráulica',
          application: 'Sob encomenda de fábrica',
          stock: 0,
          demo: false,
          madeToOrder: true,
          referencePrice: 2450,
        },
      },
    });

    // =========================================================================
    // ETAPA 1 & 2: Cliente solicita orçamento no site Tem-d-tudo e banco grava
    // =========================================================================
    const canonicalId = generateCanonicalQuoteId(
      new Date('2026-12-01T14:00:00.000Z')
    );
    const protocol = generateCanonicalProtocol(canonicalId);

    const sitePayload: Record<string, unknown> = {
      id: canonicalId,
      canonicalId,
      schemaVersion: 2,
      protocol,
      origin: 'site_landing',
      status: 'pendente',
      canonicalStatus: 'novo_pedido',
      nome_cliente: 'Transportadora Estrada Real Ltda',
      whatsapp: '(41) 99876-5432',
      cidade: 'Curitiba / PR',
      dados_veiculo: 'Volvo FH 540 2022',
      peca_solicitada:
        '3x Mangueira Hidráulica SAE 100R2AT (1m) + 2x Mangueira Hidráulica SAE 100R2AT (2m) + 1x Bomba Sob Encomenda',
      items: [
        {
          lineId: 'line_a',
          sku: 'MNG-HID-010',
          catalogProductId: 'MNG-HID-010',
          catalogSku: 'MNG-HID-010',
          name: 'Mangueira Hidráulica SAE 100R2AT 1/2" (Lance 1m)',
          quantity: 3,
          unitPrice: 0,
        },
        {
          lineId: 'line_b',
          sku: 'MNG-HID-010',
          catalogProductId: 'MNG-HID-010',
          catalogSku: 'MNG-HID-010',
          name: 'Mangueira Hidráulica SAE 100R2AT 1/2" (Lance 2m)',
          quantity: 2,
          unitPrice: 0,
        },
        {
          lineId: 'line_c',
          sku: 'MNG-ENC-099',
          catalogProductId: 'MNG-ENC-099',
          catalogSku: 'MNG-ENC-099',
          name: 'Bomba Hidráulica Especial Sob Encomenda',
          quantity: 1,
          unitPrice: 0,
          madeToOrder: true,
        },
      ],
      itemsCount: 6,
      timestamp_ms: Date.parse('2026-12-01T14:00:00.000Z'),
    };

    await store.setDoc('solicitacoes_orcamento', canonicalId, sitePayload);
    const persistedRaw = await store.getDoc('solicitacoes_orcamento', canonicalId);
    assert.ok(persistedRaw, 'Servidor/banco deve registrar a solicitação do site');

    // =========================================================================
    // ETAPA 3: ERP identifica e normaliza o novo pedido sem duplicidade
    // =========================================================================
    const detectedRecord = normalizeRawToCanonicalQuote(
      canonicalId,
      persistedRaw,
      'solicitacoes_orcamento'
    );
    assert.equal(detectedRecord.canonicalId, canonicalId);
    assert.equal(detectedRecord.canonicalStatus, 'novo_pedido');
    assert.equal(detectedRecord.items.length, 3);
    assert.notEqual(
      detectedRecord.items[0].lineId,
      detectedRecord.items[1].lineId,
      'Linhas com mesmo SKU precisam preservar lineIds distintos'
    );

    // =========================================================================
    // ETAPA 4 & 5: Operador prepara proposta e salva valores + versão
    // =========================================================================
    const pricedLines = [
      {
        lineId: 'line_a',
        sku: 'MNG-HID-010',
        catalogProductId: 'MNG-HID-010',
        catalogSku: 'MNG-HID-010',
        name: 'Mangueira Hidráulica SAE 100R2AT 1/2" (Lance 1m)',
        quantity: 3,
        unitPrice: 120.5,
        unitCost: 70,
        madeToOrder: false,
      },
      {
        lineId: 'line_b',
        sku: 'MNG-HID-010',
        catalogProductId: 'MNG-HID-010',
        catalogSku: 'MNG-HID-010',
        name: 'Mangueira Hidráulica SAE 100R2AT 1/2" (Lance 2m)',
        quantity: 2,
        unitPrice: 215.25,
        unitCost: 130,
        madeToOrder: false,
      },
      {
        lineId: 'line_c',
        sku: 'MNG-ENC-099',
        catalogProductId: 'MNG-ENC-099',
        catalogSku: 'MNG-ENC-099',
        name: 'Bomba Hidráulica Especial Sob Encomenda',
        quantity: 1,
        unitPrice: 2450,
        unitCost: 1800,
        madeToOrder: true,
      },
    ];

    const summary = calculateProposalFinancials(pricedLines, 5, 95);
    assert.equal(summary.valid, true);
    // 3*120.50 = 361.50; 2*215.25 = 430.50; 1*2450 = 2450.00 -> subtotal = 3242.00
    assert.equal(summary.itemsSubtotal, 3242);
    // 5% de 3242 = 162.10 -> após desconto = 3079.90 + 95 frete = 3174.90
    assert.equal(summary.discountAmount, 162.1);
    assert.equal(summary.finalTotal, 3174.9);
    // Custo interno = 3*70 + 2*130 + 1800 = 2270.00; lucro = 3079.90 - 2270.00 = 809.90
    assert.equal(summary.internalCostTotal, 2270);
    assert.equal(summary.grossProfit, 809.9);
    assert.equal(summary.isBelowCost, false);

    const savedProposalRes = await executeCanonicalProposalSave(store, {
      canonicalId,
      expectedVersion: detectedRecord.version,
      targetStatus: 'proposta_preparada',
      items: pricedLines,
      discountPercent: 5,
      freightCost: 95,
      paymentTerms: 'PIX à vista ou Faturado 28 DDL',
      deliveryLeadTime: 'Pronta entrega (mangueiras) / 7 dias úteis (bomba)',
      notes: 'Condições válidas por 5 dias úteis.',
      actor: ADMIN_ACTOR,
      mutationId: 'mut-save-v1',
    });
    assert.equal(savedProposalRes.ok, true);
    assert.equal(savedProposalRes.record?.canonicalStatus, 'proposta_preparada');
    assert.equal(savedProposalRes.record?.proposal.finalTotal, 3174.9);
    assert.equal(savedProposalRes.record?.proposalVersions?.length, 1);

    // Espelho em orders/{canonicalId} sincronizado automaticamente
    const mirroredAfterSave = store.collections.orders.get(canonicalId);
    assert.ok(mirroredAfterSave);
    assert.equal(mirroredAfterSave.finalTotal, 3174.9);
    assert.equal(mirroredAfterSave.canonicalStatus, 'proposta_preparada');

    // =========================================================================
    // ETAPA 6: WhatsApp valida telefone BR e gera link/mensagem corretos (sem fake fallback)
    // =========================================================================
    const phoneCheck = validateBrazilianWhatsAppPhone('(41) 99876-5432');
    assert.equal(phoneCheck.valid, true);
    assert.equal(phoneCheck.e164Digits, '5541998765432');

    const emptyWa = buildValidatedWhatsAppLink('', 'Teste');
    assert.equal(emptyWa.ok, false);
    assert.equal(emptyWa.url, null);

    const orderViewBeforeSend = normalizeFirestoreOrder(
      canonicalId,
      mirroredAfterSave
    );
    const priceByLineId: Record<string, number> = {
      line_a: 120.5,
      line_b: 215.25,
      line_c: 2450,
    };
    const waMessage = generateWhatsAppQuoteMessage(
      orderViewBeforeSend,
      priceByLineId,
      {
        discountPercent: 5,
        freightCost: 95,
        paymentTerms: 'PIX à vista ou Faturado 28 DDL',
        deliveryLeadTime: 'Pronta entrega (mangueiras) / 7 dias úteis (bomba)',
        sellerNote: 'Condições válidas por 5 dias úteis.',
      }
    );
    assert.match(waMessage, /3\.174,90/);
    assert.match(waMessage, /Lance 1m/);
    assert.match(waMessage, /Lance 2m/);
    assert.match(waMessage, /Sob Encomenda/);

    const safeWa = buildValidatedWhatsAppLink('(41) 99876-5432', waMessage);
    assert.equal(safeWa.ok, true);
    assert.ok(safeWa.url?.startsWith('https://wa.me/5541998765432?text='));

    // =========================================================================
    // ETAPA 7: Copiar ou abrir WhatsApp NÃO confirma envio; apenas ação explícita confirma
    // =========================================================================
    const disponibilizadaRes = await executeCanonicalProposalSave(store, {
      canonicalId,
      expectedVersion: savedProposalRes.record!.version,
      targetStatus: 'proposta_disponibilizada',
      items: pricedLines,
      discountPercent: 5,
      freightCost: 95,
      paymentTerms: 'PIX à vista ou Faturado 28 DDL',
      deliveryLeadTime: 'Pronta entrega (mangueiras) / 7 dias úteis (bomba)',
      notes: 'Condições válidas por 5 dias úteis.',
      actor: ADMIN_ACTOR,
      mutationId: 'mut-open-wa-1',
    });
    assert.equal(disponibilizadaRes.ok, true);
    assert.equal(
      disponibilizadaRes.record?.canonicalStatus,
      'proposta_disponibilizada'
    );
    assert.equal(
      disponibilizadaRes.record?.proposal.sentConfirmedAt,
      undefined,
      'Abrir WhatsApp não pode registrar sentConfirmedAt'
    );

    const confirmedSentRes = await executeCanonicalProposalSave(store, {
      canonicalId,
      expectedVersion: disponibilizadaRes.record!.version,
      targetStatus: 'proposta_enviada_confirmada',
      items: pricedLines,
      discountPercent: 5,
      freightCost: 95,
      paymentTerms: 'PIX à vista ou Faturado 28 DDL',
      deliveryLeadTime: 'Pronta entrega (mangueiras) / 7 dias úteis (bomba)',
      notes: 'Condições válidas por 5 dias úteis.',
      actor: ADMIN_ACTOR,
      mutationId: 'mut-confirm-sent-1',
    });
    assert.equal(confirmedSentRes.ok, true);
    assert.equal(
      confirmedSentRes.record?.canonicalStatus,
      'proposta_enviada_confirmada'
    );
    assert.ok(confirmedSentRes.record?.proposal.sentConfirmedAt);
    assert.equal(
      confirmedSentRes.record?.proposal.sentConfirmedBy,
      ADMIN_ACTOR.email
    );

    // =========================================================================
    // ETAPA 8, 9 & 10: Cliente aceita -> Operador conclui venda -> Estoque transacional
    // =========================================================================
    const waitingRes = await executeCanonicalStatusTransition(store, {
      canonicalId,
      targetStatus: 'aguardando_cliente',
      expectedVersion: confirmedSentRes.record!.version,
      actor: ADMIN_ACTOR,
      mutationId: 'mut-wait-1',
    });
    assert.equal(waitingRes.ok, true);
    assert.equal(waitingRes.record?.canonicalStatus, 'aguardando_cliente');

    const closeMutationId = 'mut-complete-sale-1';
    const closeOpId = 'STK-DED-AUDIT-001';
    const completedRes = await executeCanonicalStatusTransition(store, {
      canonicalId,
      targetStatus: 'venda_concluida',
      expectedVersion: waitingRes.record!.version,
      actor: ADMIN_ACTOR,
      stockOperationId: closeOpId,
      mutationId: closeMutationId,
    });
    assert.equal(completedRes.ok, true);
    assert.equal(completedRes.record?.canonicalStatus, 'venda_concluida');
    assert.equal(completedRes.record?.stockDeducted, true);
    assert.equal(completedRes.record?.activeStockOperationId, closeOpId);

    // Saldo físico MNG-HID-010: 10 - (3 + 2) = 5; MNG-ENC-099 (Sob Encomenda): 0 intacto
    assert.equal(store.collections.products.get('MNG-HID-010')?.stock, 5);
    assert.equal(store.collections.products.get('MNG-ENC-099')?.stock, 0);
    assert.equal(store.collections.stock_operations.size, 1);
    const dedOp = store.collections.stock_operations.get(closeOpId);
    assert.equal(dedOp?.type, 'deduction');
    assert.equal(dedOp?.actorUid, ADMIN_ACTOR.uid);

    // =========================================================================
    // ETAPA 11: Histórico, Financeiro (Dashboard), CSV e Backup/Restore íntegros
    // =========================================================================
    const finalSolDoc = store.collections.solicitacoes_orcamento.get(canonicalId)!;
    const finalOrdDoc = store.collections.orders.get(canonicalId)!;
    const finalSol = normalizeSolicitacaoOrcamento(canonicalId, finalSolDoc);
    const finalOrd = normalizeFirestoreOrder(canonicalId, finalOrdDoc);
    const finalOrdMirror = { ...finalOrd, id: `mirror-${canonicalId}` };
    const currentProducts: Product[] = Array.from(
      store.collections.products.entries()
    ).map(([id, raw]) => normalizeFirestoreProduct(id, raw));

    // Mesmo recebendo registro principal + espelho, deduplicação conta 1 venda (zero contagem dupla)
    const deduped = deduplicateOrdersForMetrics([finalOrd, finalOrdMirror]);
    assert.equal(deduped.length, 1);

    const kpis = calculateDashboardMetrics(currentProducts, [
      finalOrd,
      finalOrdMirror,
    ]);
    assert.equal(kpis.completedOrders, 1);
    assert.equal(kpis.completedRevenue, 3174.9);
    assert.equal(kpis.availableProducts, 1);
    assert.equal(kpis.newQuotesCount, 0);

    // Exportação CSV inclui protocolo, total confirmado exato sem colisão de SKU (3174,90) e neutraliza fórmulas
    const csv = generateOrdersCsv([finalOrd]);
    assert.match(csv, new RegExp(protocol));
    assert.match(csv, /3174,90/);
    const maliciousCsv = generateOrdersCsv([
      { ...finalOrd, customerName: '=CMD|"/C calc"!A0' },
    ]);
    assert.ok(
      maliciousCsv.includes(`'=CMD`),
      'CSV deve neutralizar fórmulas perigosas vindas de dados de clientes'
    );

    // Histórico imutável preserva trilha completa
    assert.ok(completedRes.record!.changeHistory.length >= 5);

    // Backup snapshot independente do dispositivo + prévia + restauração segura
    const backupDoc = buildErpBackupDocument({
      kind: 'manual',
      label: 'Auditoria Missão 08',
      products: currentProducts,
      orders: [finalOrd],
      solicitacoes: [finalSol],
      actor: { uid: ADMIN_ACTOR.uid, email: ADMIN_ACTOR.email },
    });
    const plan = analyzeBackupRestorePlan(backupDoc, {
      products: currentProducts,
      orders: [finalOrd],
      solicitacoes: [finalSol],
    });
    assert.equal(plan.counts.identicalSkipped, 3);

    const savedBackups = new Map<string, unknown>();
    const restoreAdapter: BackupRestorePersistenceAdapter = {
      saveBackupSnapshot: async (preSnap) => {
        savedBackups.set(preSnap.id, preSnap);
      },
      writeProduct: async (docId, payload) => {
        store.collections.products.set(
          docId,
          payload as unknown as Record<string, unknown>
        );
      },
      writeQuoteAndMirror: async (cId, solPayload, ordPayload) => {
        store.collections.solicitacoes_orcamento.set(cId, solPayload);
        store.collections.orders.set(cId, ordPayload);
      },
    };
    const restoreRes = await executeSafeRestoreWithAdapter({
      plan,
      currentState: {
        products: currentProducts,
        orders: [finalOrd],
        solicitacoes: [finalSol],
      },
      adapter: restoreAdapter,
      actor: { uid: ADMIN_ACTOR.uid, email: ADMIN_ACTOR.email },
      overwriteNewerRecords: false,
      explicitOverwriteConfirmed: false,
    });
    assert.equal(restoreRes.ok, true);
    assert.equal(restoreRes.rollbackAvailable, true);
    assert.ok(restoreRes.rollbackPayload);
    assert.equal(savedBackups.size, 1);

    // =========================================================================
    // ETAPA 12: Tentativas repetidas NÃO duplicam operações ou baixas/estornos
    // =========================================================================
    // 12a. Replay idempotente (mesmo mutationId) não baixa estoque duas vezes
    const replayComplete = await executeCanonicalStatusTransition(store, {
      canonicalId,
      targetStatus: 'venda_concluida',
      expectedVersion: waitingRes.record!.version,
      actor: ADMIN_ACTOR,
      stockOperationId: closeOpId,
      mutationId: closeMutationId,
    });
    assert.equal(replayComplete.ok, true);
    assert.equal(replayComplete.idempotentReplay, true);
    assert.equal(store.collections.products.get('MNG-HID-010')?.stock, 5);
    assert.equal(store.collections.stock_operations.size, 1);

    // 12b. Cancelamento de venda concluída exige autorização explícita + motivo; depois estorna estoque atomicamente sem duplicação em retry
    const unauthorizedCancel = await executeCanonicalStatusTransition(store, {
      canonicalId,
      targetStatus: 'cancelado',
      expectedVersion: completedRes.record!.version,
      actor: ADMIN_ACTOR,
      mutationId: 'mut-cancel-unauth',
    });
    assert.equal(unauthorizedCancel.ok, false);
    assert.equal(store.collections.products.get('MNG-HID-010')?.stock, 5);

    const cancelMutationId = 'mut-cancel-audit-1';
    const cancelRes = await executeCanonicalStatusTransition(store, {
      canonicalId,
      targetStatus: 'cancelado',
      expectedVersion: completedRes.record!.version,
      actor: {
        ...ADMIN_ACTOR,
        authorizedByAdmin: true,
        reason: 'Cliente solicitou cancelamento do pedido',
      },
      mutationId: cancelMutationId,
    });
    assert.equal(cancelRes.ok, true);
    assert.equal(cancelRes.record?.canonicalStatus, 'cancelado');
    assert.equal(cancelRes.record?.stockDeducted, false);
    assert.equal(store.collections.products.get('MNG-HID-010')?.stock, 10);
    assert.equal(store.collections.stock_operations.size, 2);

    const replayCancel = await executeCanonicalStatusTransition(store, {
      canonicalId,
      targetStatus: 'cancelado',
      expectedVersion: completedRes.record!.version,
      actor: {
        ...ADMIN_ACTOR,
        authorizedByAdmin: true,
        reason: 'Retry de cancelamento',
      },
      mutationId: cancelMutationId,
    });
    assert.equal(replayCancel.ok, true);
    assert.equal(replayCancel.idempotentReplay, true);
    assert.equal(store.collections.products.get('MNG-HID-010')?.stock, 10);
    assert.equal(store.collections.stock_operations.size, 2);
  });

  it('bloqueia venda acima do estoque disponível atomicamente sem marcar estoque como baixado', async () => {
    const store = createInMemoryCanonicalAdapter({
      products: {
        'MNG-LOW-001': {
          id: 'MNG-LOW-001',
          sku: 'MNG-LOW-001',
          name: 'Válvula Pneumática Escassa',
          oem: 'OEM-LOW-1',
          category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
          system: 'Sistemas de Freio',
          application: 'Caminhões pesados',
          stock: 2,
          demo: false,
        },
      },
    });

    const created = await executeCanonicalCreateQuote(
      store,
      {
        canonicalId: 'COT-20261201-LOW001',
        origin: 'erp_manual',
        customerName: 'Cliente Estoque Insuficiente',
        customerPhone: '11999998888',
        vehicleSummary: 'MB Axor 2544',
        rawPartsText: '5x Válvula Pneumática Escassa',
        items: [
          {
            lineId: 'line_low_1',
            sku: 'MNG-LOW-001',
            catalogProductId: 'MNG-LOW-001',
            catalogSku: 'MNG-LOW-001',
            name: 'Válvula Pneumática Escassa',
            quantity: 5,
            unitPrice: 500,
          },
        ],
      },
      ADMIN_ACTOR
    );
    assert.equal(created.ok, true);

    const sent = await executeCanonicalProposalSave(store, {
      canonicalId: 'COT-20261201-LOW001',
      expectedVersion: created.record!.version,
      targetStatus: 'proposta_enviada_confirmada',
      items: created.record!.items,
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: 'PIX',
      deliveryLeadTime: 'Imediato',
      actor: ADMIN_ACTOR,
    });
    assert.equal(sent.ok, true);

    const failedClose = await executeCanonicalStatusTransition(store, {
      canonicalId: 'COT-20261201-LOW001',
      targetStatus: 'venda_concluida',
      expectedVersion: sent.record!.version,
      actor: ADMIN_ACTOR,
    });
    assert.equal(failedClose.ok, false);
    assert.equal(failedClose.errorCode, 'INSUFFICIENT_STOCK');
    assert.equal(store.collections.products.get('MNG-LOW-001')?.stock, 2);
    assert.equal(
      store.collections.solicitacoes_orcamento.get('COT-20261201-LOW001')
        ?.stockDeducted,
      false
    );
    assert.equal(store.collections.stock_operations.size, 0);
  });

  it('regressões de segurança e precificação: referencePrice nunca herda costPrice, public/admin.html removido e payload legado do site aceito sem perda', () => {
    // 1. Custo interno (costPrice) é descartado na leitura pública e nunca vaza como referencePrice comercial
    const rawWithLegacyCost = {
      id: 'MNG-COST-TEST',
      sku: 'MNG-COST-TEST',
      name: 'Peça Teste Custo Interno',
      oem: 'OEM-COST',
      category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
      system: 'Componentes de Motor',
      application: 'Teste',
      stock: 5,
      demo: false,
      costPrice: 123.45,
    };
    const normalizedPublic = normalizeFirestoreProduct(
      'MNG-COST-TEST',
      rawWithLegacyCost
    );
    assert.equal(
      normalizedPublic.costPrice,
      undefined,
      'Leitura pública de /products deve descartar costPrice legado'
    );
    assert.notEqual(
      normalizedPublic.referencePrice,
      123.45,
      'referencePrice não deve usar costPrice como fallback (evita venda com margem 0%)'
    );

    const normalizedBackup = normalizeFirestoreProduct(
      'MNG-COST-TEST',
      rawWithLegacyCost,
      { includeLegacyCostPrice: true }
    );
    assert.equal(normalizedBackup.costPrice, 123.45);
    assert.notEqual(normalizedBackup.referencePrice, 123.45);

    // 2. Superfície legada insegura public/admin.html foi removida
    const legacyAdminPath = path.resolve(process.cwd(), 'public', 'admin.html');
    assert.equal(
      fs.existsSync(legacyAdminPath),
      false,
      'Arquivo legado public/admin.html deve estar removido'
    );

    // 3. Compatibilidade de contrato: normalização aceita payload v1 legado do site Tem-d-tudo sem perda
    const legacyNormalized = normalizeRawToCanonicalQuote(
      'legacy-site-doc-99',
      {
        nome_cliente: 'Cliente Site Legado',
        whatsapp: '41991234567',
        dados_veiculo: 'Mercedes 1620',
        peca_solicitada: 'Kit embreagem 1620',
        status: 'pendente',
      },
      'solicitacoes_orcamento'
    );
    assert.equal(legacyNormalized.canonicalStatus, 'novo_pedido');
    assert.equal(legacyNormalized.customer.name, 'Cliente Site Legado');
    assert.equal(legacyNormalized.items.length, 1);
  });

  it('regressão crítica: transição v1 -> v2 de cotação UUID dual-write e paridade completa de chaves com firestore.rules', async () => {
    const quoteId = 'COT-91F4E63E-1CF8-454D-B83B-22504EF9A4E6';
    const store = createInMemoryCanonicalAdapter({
      solicitacoes_orcamento: {
        [quoteId]: {
          status: 'pendente',
          nome_cliente: 'Andressa dos Santos',
          whatsapp: '(71) 98290-1653',
          dados_veiculo: 'chevrolet camaro 3.0 6v biturbo · Ano 2023',
          peca_solicitada: '[Linha Leve] correia dentada (Qtd: 1)',
          timestamp_ms: Date.parse('2026-12-05T13:52:43.000Z'),
        },
      },
      orders: {
        [quoteId]: {
          name: 'Andressa dos Santos',
          whatsapp: '(71) 98290-1653',
          vehicle: 'chevrolet camaro 3.0 6v biturbo · Ano 2023',
          itemsSummary: '[Linha Leve] correia dentada (Qtd: 1)',
          itemsCount: 1,
          status: 'Pendente de Análise',
          origin: 'site_landing',
        },
      },
    });

    const transition = await executeCanonicalStatusTransition(store, {
      canonicalId: quoteId,
      targetStatus: 'em_analise',
      expectedVersion: 1,
      actor: ADMIN_ACTOR,
    });
    assert.equal(transition.ok, true);
    assert.equal(transition.record?.canonicalStatus, 'em_analise');
    assert.equal(transition.record?.schemaVersion, 2);

    const updatedOrderMirror = store.collections.orders.get(quoteId)!;
    const updatedSol = store.collections.solicitacoes_orcamento.get(quoteId)!;
    assert.equal(updatedOrderMirror.canonicalStatus, 'em_analise');
    assert.equal(updatedSol.canonicalStatus, 'em_analise');

    // Garante em CI que todas as chaves serializadas no espelho e na solicitação
    // constam nas allowlists hasOnly(...) de firestore.rules e que a avaliação
    // fica bem abaixo do limite rígido de 1.000 expressões por requisição do Firestore.
    const rulesContent = fs.readFileSync(
      path.resolve(process.cwd(), 'firestore.rules'),
      'utf8'
    );
    const extractList = (regex: RegExp): Set<string> => {
      const m = rulesContent.match(regex);
      assert.ok(m, `Bloco não encontrado em firestore.rules: ${regex}`);
      return new Set(
        Array.from(m[1].matchAll(/'([^']+)'/g)).map((entry) => entry[1])
      );
    };

    const orderCreateKeys = extractList(
      /function isValidOrderCreate\(data\)[\s\S]*?data\.keys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/
    );
    for (const key of Object.keys(updatedOrderMirror)) {
      assert.equal(
        orderCreateKeys.has(key),
        true,
        `Chave '${key}' de serializeCanonicalToOrderMirrorDoc precisa existir em isValidOrderCreate`
      );
    }

    const solCreateKeys = extractList(
      /function isValidSolicitacaoOrcamentoCreate\(data\)[\s\S]*?data\.keys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/
    );
    for (const key of Object.keys(updatedSol)) {
      assert.equal(
        solCreateKeys.has(key),
        true,
        `Chave '${key}' de serializeCanonicalToSolicitacaoDoc precisa existir em isValidSolicitacaoOrcamentoCreate`
      );
    }

    // Garante que allow update usa a validação canônica única (sem duplicar listas gigantes em diff)
    assert.match(
      rulesContent,
      /match \/orders\/\{orderId\}[\s\S]*?allow update:[\s\S]*?isValidOrderCreate\(incoming\(\)\)/
    );
    assert.match(
      rulesContent,
      /match \/solicitacoes_orcamento\/\{solicitacaoId\}[\s\S]*?allow update:[\s\S]*?isValidSolicitacaoOrcamentoCreate\(incoming\(\)\)/
    );

    // Orçamento de expressões: mantém isValidSolicitacaoCoreFields + Create + update muito abaixo do teto de 1000
    const countApproxExprs = (chunk: string) => {
      const strings = (chunk.match(/'[^']*'/g) || []).length;
      const ops = (chunk.match(/&&|\|\||==|!=|<=|>=|<|>|\bin\b|\bis\b|!/g) || []).length;
      const calls = (chunk.match(/\.\w+\s*\(/g) || []).length;
      const props = (chunk.match(/\.\w+(?!\s*\()/g) || []).length;
      const nums = (chunk.match(/\b\d+\b/g) || []).length;
      return strings + ops + calls + props + nums;
    };
    const solCoreBlock =
      rulesContent.match(/function isValidSolicitacaoCoreFields\(data\) \{[\s\S]*?\n    \}/)?.[0] || '';
    const solCreateBlock =
      rulesContent.match(/function isValidSolicitacaoOrcamentoCreate\(data\) \{[\s\S]*?\n    \}/)?.[0] || '';
    const solMatchBlock =
      rulesContent.match(/match \/solicitacoes_orcamento\/\{solicitacaoId\} \{[\s\S]*?\n    \}/)?.[0] || '';
    const approxSolUpdateExprs =
      countApproxExprs(solCoreBlock) +
      countApproxExprs(solCreateBlock) +
      countApproxExprs(solMatchBlock);
    assert.ok(
      approxSolUpdateExprs < 650,
      `Orçamento de expressões em solicitacoes_orcamento (${approxSolUpdateExprs}) está alto demais frente ao teto de 1000 do Firestore`
    );
  });
});
