import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeBackupRestorePlan,
  assembleBackupFromFirestoreChunks,
  buildErpBackupDocument,
  executeRestoreRollback,
  executeSafeRestoreWithAdapter,
  getBackupTotalRecordsCount,
  isCloudBackupManifestOnly,
  MAX_CLOUD_CHUNK_BYTES,
  MAX_CLOUD_CHUNK_ITEMS,
  parseAndVerifyBackupJson,
  shouldChunkCloudBackup,
  splitBackupIntoFirestoreChunks,
  verifyBackupSnapshotIntegrity,
  type BackupExtraModules,
  type BackupRestorePersistenceAdapter,
  type ErpCloudBackupDocument,
} from './backupEngine';
import type { Product, SolicitacaoOrcamento } from './erpLogic';
import type { CustomerItem, SupplierItem } from './customerSupplierRegistrations';
import type { ServiceItem, CompanyProfile } from './serviceCatalog';
import type { SellerItem, OperationNatureItem } from './auxiliaryRegistrations';
import type { ServiceOrderRecord } from './serviceOrderModule';
import type { PublicBidItem, CompanyCertificateItem } from './biddingModule';
import type { FinancialEntry } from './financialModule';
import type { PurchaseInvoiceRecord, SupplierProductLink } from './nfeXmlImporter';

function makeProduct(
  index: number,
  overrides: Partial<Product> & { updatedAtMs?: number } = {}
): Product & { updatedAtMs?: number } {
  const sku = String(index).padStart(6, '0');
  return {
    id: sku,
    sku,
    name: `Mangueira Hidráulica ${sku}`,
    oem: `OEM-${sku}`,
    category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
    system: 'Mangueiras e Conexões',
    application: 'Linha hidráulica alta pressão',
    stock: 12,
    demo: false,
    vehicleModel: 'Scania R450',
    vehicleYear: '2023',
    costPrice: 55,
    referencePrice: 120,
    ...overrides,
  };
}

function makeQuote(index: number): SolicitacaoOrcamento {
  const id = `COT-20261212-${String(index).padStart(6, '0')}`;
  return {
    id,
    canonicalId: id,
    protocolo: `#COT-${index}`,
    nome_cliente: `Cliente ${index}`,
    whatsapp: '65999990000',
    dados_veiculo: 'Mercedes Axor 2544',
    peca_solicitada: 'Mangueira R2AT 1/2',
    status: 'pendente',
    canonicalStatus: 'novo_pedido',
    data_criacao: '2026-12-12T10:00:00.000Z',
    horario_exibicao: '12/12/2026 10:00',
    custo_fornecedor: 60,
    margem_lucro: 50,
    preco_final: 120,
    version: 1,
    timestamp_ms: 1700000000000 + index,
    updatedAtMs: 1700000000000 + index,
  };
}

function makeFullModules(timestampIso: string): BackupExtraModules {
  const customer: CustomerItem = {
    id: 'cust-01',
    customerType: 'empresa_privada',
    name: 'Transportadora Pantanal Ltda',
    document: '12345678000190',
    phone: '65999991111',
    cityState: 'Cuiabá/MT',
    fleet: [],
    active: true,
    createdAt: timestampIso,
    updatedAt: timestampIso,
  };
  const supplier: SupplierItem = {
    id: 'sup-01',
    name: 'Parker Hannifin Distribuidora',
    document: '98765432000100',
    phone: '1133334444',
    cityState: 'São Paulo/SP',
    active: true,
    createdAt: timestampIso,
    updatedAt: timestampIso,
  };
  const service: ServiceItem = {
    id: 'srv-01',
    code: 'SRV-01',
    name: 'PRENSAGEM DE MANGUEIRA ALTA PRESSÃO',
    category: 'Hidráulica',
    defaultPrice: 180,
    active: true,
    createdAt: timestampIso,
    updatedAt: timestampIso,
  };
  const seller: SellerItem = {
    id: 'sel-01',
    name: 'CARLOS VENDEDOR',
    active: true,
    createdAt: timestampIso,
    updatedAt: timestampIso,
  };
  const nature: OperationNatureItem = {
    id: 'nat-01',
    description: 'VENDA DE MERCADORIA',
    cfop: '5102',
    type: 'peca',
    active: true,
    createdAt: timestampIso,
    updatedAt: timestampIso,
  };
  const companyProfile: CompanyProfile = {
    companyName: 'TEM DE TUDO MANGUEIRAS LTDA',
    cnpj: '11.222.333/0001-44',
    stateRegistration: '12345678',
    municipalRegistration: '',
    addressLine1: 'Av. Industrial, 100',
    addressLine2: 'Cuiabá/MT - 78000-000',
    phones: '(65) 3333-4444',
    defaultSeller: 'CARLOS',
    defaultInvoicePaymentType: 'FATURA NFE ELETRONICA',
    defaultInvoiceDescription: 'CARTEIRA / BOLETO',
    footerMessage: 'Obrigado pela preferência',
    updatedAt: timestampIso,
  };
  const serviceOrder: ServiceOrderRecord = {
    id: 'os-01',
    osNumber: 'OS-2026-0001',
    status: 'em_execucao',
    customerName: 'Transportadora Pantanal Ltda',
    vehicleModel: 'Volvo FH 540',
    reportedDefect: 'Vazamento na linha de direção',
    warrantyDays: 90,
    entryDate: '2026-12-10',
    items: [],
    createdAt: timestampIso,
    updatedAt: timestampIso,
  };
  const publicBid: PublicBidItem = {
    id: 'bid-01',
    processNumber: 'PE 014/2026',
    modality: 'pregao_eletronico',
    status: 'empenhado',
    agencyName: 'Prefeitura Municipal de Sinop',
    objectSummary: 'Aquisição de mangueiras e conexões hidráulicas',
    proposalValidityDays: 60,
    items: [],
    createdAt: timestampIso,
    updatedAt: timestampIso,
  };
  const certificate: CompanyCertificateItem = {
    id: 'cert-01',
    name: 'CND Federal',
    issuer: 'Receita Federal',
    issueDate: '2026-10-01',
    expiryDate: '2027-04-01',
    active: true,
    createdAt: timestampIso,
    updatedAt: timestampIso,
  };
  const financialEntry: FinancialEntry = {
    id: 'fin-01',
    type: 'receivable',
    status: 'pending',
    category: 'venda_balcao',
    description: 'Venda #COT-1',
    counterpartyName: 'Transportadora Pantanal Ltda',
    issueDate: '2026-12-10',
    dueDate: '2026-12-20',
    amount: 450,
    paidAmount: 0,
    sourceType: 'order',
    createdAt: timestampIso,
    updatedAt: timestampIso,
  };
  const purchaseInvoice: PurchaseInvoiceRecord = {
    id: 'nfe-35261200000000000000550010000001231000001234',
    accessKey: '35261200000000000000550010000001231000001234',
    invoiceNumber: '123',
    series: '1',
    issueDate: '2026-12-09',
    issueMonth: '2026-12',
    supplierName: 'Parker Hannifin',
    productsTotal: 1000,
    freightTotal: 0,
    taxesAndOtherTotal: 0,
    discountTotal: 0,
    totalAmount: 1000,
    itemsCount: 1,
    linkedItemsCount: 1,
    createdItemsCount: 0,
    ignoredItemsCount: 0,
    totalStockAdded: 10,
    items: [
      {
        itemNumber: 1,
        supplierCode: 'PK-100',
        name: 'Mangueira R2',
        unit: 'MT',
        xmlQuantity: 10,
        conversionFactor: 1,
        stockAdded: 10,
        unitPrice: 100,
        effectiveUnitCost: 100,
        action: 'link_existing',
        productId: '000001',
        productSku: '000001',
      },
    ],
    importedByUid: 'admin-uid',
    importedAt: timestampIso,
  };
  const supplierProductLink: SupplierProductLink = {
    id: 'link-01',
    supplierCnpjDigits: '98765432000100',
    supplierName: 'Parker Hannifin',
    supplierCode: 'PK-100',
    supplierCodeNorm: 'PK100',
    productId: '000001',
    productSku: '000001',
    conversionFactor: 1,
    updatedAt: timestampIso,
  };

  return {
    customers: [customer],
    suppliers: [supplier],
    services: [service],
    sellers: [seller],
    operationNatures: [nature],
    companyProfile,
    serviceOrders: [serviceOrder],
    publicBids: [publicBid],
    certificates: [certificate],
    financialEntries: [financialEntry],
    purchaseInvoices: [purchaseInvoice],
    supplierProductLinks: [supplierProductLink],
  };
}

describe('Etapa 4 — Backup Corporativo Completo & Particionamento Ilimitado em Lotes', () => {
  it('Snapshot completo cobre todos os 14 módulos, detecta adulteração e valida JSON v2', () => {
    const tIso = '2026-12-12T10:00:00.000Z';
    const modules = makeFullModules(tIso);
    const snapshot = buildErpBackupDocument({
      products: [makeProduct(1), makeProduct(2)],
      solicitacoes: [makeQuote(1)],
      orders: [],
      modules,
      kind: 'manual',
      actor: { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com' },
      now: new Date(tIso),
    });

    assert.equal(snapshot.summary.productsCount, 2);
    assert.equal(snapshot.summary.quotesCount, 1);
    assert.equal(snapshot.summary.customersCount, 1);
    assert.equal(snapshot.summary.suppliersCount, 1);
    assert.equal(snapshot.summary.publicBidsCount, 1);
    assert.equal(snapshot.summary.serviceOrdersCount, 1);
    assert.equal(snapshot.summary.financialEntriesCount, 1);
    assert.equal(snapshot.summary.purchaseInvoicesCount, 1);
    assert.equal(getBackupTotalRecordsCount(snapshot), 15);
    assert.equal(verifyBackupSnapshotIntegrity(snapshot), true);

    const parsed = parseAndVerifyBackupJson(JSON.stringify(snapshot));
    assert.equal(parsed.valid, true);
    assert.equal(parsed.checksumVerified, true);

    // Alteração em qualquer módulo extra deve invalidar checksum
    const tampered = structuredClone(snapshot);
    tampered.modules!.financialEntries![0].amount = 999999;
    const invalidParse = parseAndVerifyBackupJson(JSON.stringify(tampered));
    assert.equal(invalidParse.valid, false);
    assert.match(invalidParse.error || '', /checksum/i);
  });

  it('Rompe limite de 500 itens particionando > 650 produtos e > 650 cotações em chunks e remontando com 100% de fidelidade', () => {
    const tIso = '2026-12-12T10:00:00.000Z';
    const products = Array.from({ length: 650 }, (_, idx) =>
      makeProduct(idx + 1)
    );
    const quotes = Array.from({ length: 650 }, (_, idx) => makeQuote(idx + 1));
    const modules = makeFullModules(tIso);

    const fullSnapshot = buildErpBackupDocument({
      products,
      solicitacoes: quotes,
      orders: [],
      modules,
      kind: 'manual',
      actor: { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com' },
      now: new Date(tIso),
    });

    assert.equal(shouldChunkCloudBackup(fullSnapshot), true);

    const { manifest, chunks } = splitBackupIntoFirestoreChunks(fullSnapshot);
    assert.equal(manifest.chunked, true);
    assert.equal(manifest.products.length, 0);
    assert.equal(manifest.quotes.length, 0);
    assert.equal(manifest.modules, undefined);
    assert.equal(isCloudBackupManifestOnly(manifest), true);
    assert.ok(chunks.length >= 9, `Esperado múltiplos chunks, obtido ${chunks.length}`);

    const encoder = new TextEncoder();
    for (const chunk of chunks) {
      assert.ok(
        chunk.items.length <= MAX_CLOUD_CHUNK_ITEMS,
        `Chunk ${chunk.id} excedeu ${MAX_CLOUD_CHUNK_ITEMS} itens`
      );
      const chunkBytes = encoder.encode(JSON.stringify(chunk)).length;
      assert.ok(
        chunkBytes <= MAX_CLOUD_CHUNK_BYTES + 2048,
        `Chunk ${chunk.id} excedeu orçamento seguro de bytes (${chunkBytes})`
      );
    }

    // Reconstroi a partir dos chunks embaralhados para testar ordenação determinística
    const reassembled = assembleBackupFromFirestoreChunks(
      manifest,
      [...chunks].reverse()
    );

    assert.equal(reassembled.products.length, 650);
    assert.equal(reassembled.quotes.length, 650);
    assert.equal(reassembled.modules?.customers?.length, 1);
    assert.equal(reassembled.modules?.publicBids?.length, 1);
    assert.equal(reassembled.modules?.purchaseInvoices?.length, 1);
    assert.equal(verifyBackupSnapshotIntegrity(reassembled), true);
  });

  it('Restauração segura e rollback funcionam também para clientes, fornecedores, OS, licitações e financeiro', async () => {
    const tOld = '2026-12-01T10:00:00.000Z';
    const tNew = '2026-12-12T10:00:00.000Z';

    const oldMods = makeFullModules(tOld);
    oldMods.customers![0].name = 'Cliente Antigo Ltda';
    oldMods.financialEntries![0].amount = 200;

    const backupSnap = buildErpBackupDocument({
      products: [makeProduct(1, { stock: 5, updatedAtMs: Date.parse(tOld) })],
      solicitacoes: [],
      orders: [],
      modules: {
        customers: oldMods.customers,
        suppliers: oldMods.suppliers,
        serviceOrders: oldMods.serviceOrders,
        publicBids: oldMods.publicBids,
        financialEntries: oldMods.financialEntries,
      },
      kind: 'manual',
      actor: { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com' },
      now: new Date(tOld),
    });

    // Banco live possui cliente mais recente e financeiro ausente (recriado)
    const liveCustomer: CustomerItem = {
      ...oldMods.customers![0],
      name: 'Cliente Editado Recentemente Ltda',
      updatedAt: tNew,
    };

    const liveStore: Record<string, Map<string, Record<string, unknown>>> = {
      products: new Map([
        ['000001', makeProduct(1, { stock: 30, updatedAtMs: Date.parse(tNew) }) as unknown as Record<string, unknown>],
      ]),
      customers: new Map([[liveCustomer.id, liveCustomer as unknown as Record<string, unknown>]]),
      suppliers: new Map(),
      service_orders: new Map(),
      public_bids: new Map(),
      financial_entries: new Map(),
    };
    const snapshotsSaved: ErpCloudBackupDocument[] = [];

    const adapter: BackupRestorePersistenceAdapter = {
      async saveBackupSnapshot(doc) {
        snapshotsSaved.push(doc);
      },
      async writeProduct(docId, payload) {
        liveStore.products.set(docId, {
          ...payload,
          updatedAtMs: Date.parse(tOld),
        });
      },
      async writeQuoteAndMirror() {},
      async writeCollectionDoc(collectionName, docId, payload) {
        if (!liveStore[collectionName]) {
          liveStore[collectionName] = new Map();
        }
        liveStore[collectionName].set(docId, payload);
      },
    };

    const plan = analyzeBackupRestorePlan(backupSnap, {
      products: [makeProduct(1, { stock: 30, updatedAtMs: Date.parse(tNew) })],
      solicitacoes: [],
      orders: [],
      modules: {
        customers: [liveCustomer],
        suppliers: [],
        serviceOrders: [],
        publicBids: [],
        financialEntries: [],
      },
    });

    assert.equal(plan.counts.newRecords, 4); // supplier, service_order, public_bid, financial_entry
    assert.equal(plan.counts.conflictsLiveNewer, 2); // product 000001 + customer cust-01

    // 1. Modo seguro padrão preserva registros mais recentes e recria os ausentes
    const safeReport = await executeSafeRestoreWithAdapter({
      plan,
      currentState: {
        products: [makeProduct(1, { stock: 30, updatedAtMs: Date.parse(tNew) })],
        solicitacoes: [],
        orders: [],
        modules: {
          customers: [liveCustomer],
        },
      },
      adapter,
      actor: { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com' },
      overwriteNewerRecords: false,
      explicitOverwriteConfirmed: false,
    });

    assert.equal(safeReport.ok, true);
    assert.equal(safeReport.summary.restoredCount, 4);
    assert.equal(safeReport.summary.preservedNewerCount, 2);
    assert.equal(liveStore.customers.get('cust-01')?.name, 'Cliente Editado Recentemente Ltda');
    assert.equal(liveStore.suppliers.get('sup-01')?.name, 'Parker Hannifin Distribuidora');
    assert.equal(liveStore.financial_entries.get('fin-01')?.amount, 200);
    assert.ok(safeReport.rollbackPayload?.modules?.customers?.length === 1);

    // 2. Com confirmação explícita, sobrescreve e depois rollback restaura cliente e produto
    const overwriteReport = await executeSafeRestoreWithAdapter({
      plan,
      currentState: {
        products: [makeProduct(1, { stock: 30, updatedAtMs: Date.parse(tNew) })],
        solicitacoes: [],
        orders: [],
        modules: {
          customers: [liveCustomer],
        },
      },
      adapter,
      actor: { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com' },
      overwriteNewerRecords: true,
      explicitOverwriteConfirmed: true,
    });
    assert.equal(overwriteReport.ok, true);
    assert.equal(overwriteReport.summary.overwrittenNewerCount, 2);
    assert.equal(liveStore.customers.get('cust-01')?.name, 'Cliente Antigo Ltda');

    const rollbackReport = await executeRestoreRollback({
      rollbackSnapshot: overwriteReport.rollbackPayload!,
      currentState: {
        products: [makeProduct(1, { stock: 5, updatedAtMs: Date.parse(tOld) })],
        solicitacoes: [],
        orders: [],
        modules: {
          customers: [liveStore.customers.get('cust-01') as unknown as CustomerItem],
        },
      },
      adapter,
      actor: { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com' },
    });

    assert.equal(rollbackReport.ok, true);
    assert.equal(liveStore.customers.get('cust-01')?.name, 'Cliente Editado Recentemente Ltda');
  });
});
