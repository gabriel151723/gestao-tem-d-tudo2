import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateDashboardMetrics,
  deduplicateOrdersForMetrics,
  getOrderPendingAgeInfo,
  normalizeFirestoreOrder,
  normalizeFirestoreProduct,
  normalizeSolicitacaoOrcamento,
  PENDING_OVERDUE_24H_THRESHOLD_HOURS,
  type Order,
  type Product,
  type SolicitacaoOrcamento,
} from './erpLogic';
import {
  createInitialNavHistory,
  goBackNav,
  goForwardNav,
  normalizeActiveTab,
  pushNavTab,
  VALID_ACTIVE_TABS,
} from '../hooks/useErpNavigation';
import {
  BACKUP_RETENTION_DAYS,
  BACKUP_SCHEMA_VERSION,
  analyzeBackupRestorePlan,
  buildErpBackupDocument,
  computeExpiredBackupIds,
  executeRestoreRollback,
  executeSafeRestoreWithAdapter,
  parseAndVerifyBackupJson,
  verifyBackupSnapshotIntegrity,
  type BackupRestorePersistenceAdapter,
  type ErpCloudBackupDocument,
} from './backupEngine';

function makeProduct(overrides: Partial<Product> & { updatedAtMs?: number } = {}): Product & { updatedAtMs?: number } {
  return {
    id: '000001',
    sku: '000001',
    name: 'Filtro Hidráulico Parker',
    oem: 'PK-9901',
    category: 'Máquinas Pesadas',
    system: 'Sistema Hidráulico',
    vehicleModel: 'CAT 320D',
    vehicleYear: '2019',
    licensePlate: '',
    chassis: '',
    application: 'CAT 320D (2019)',
    stock: 10,
    stockStatus: 'Disponível para Cotação',
    demo: false,
    madeToOrder: false,
    costPrice: 120,
    ...overrides,
  };
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  const now = Date.now();
  return {
    id: 'COT-20261130-0001',
    canonicalId: 'COT-20261130-0001',
    solicitacaoId: 'COT-20261130-0001',
    protocol: '#COT-20261130-0001',
    createdAt: new Date(now).toISOString(),
    createdAtMs: now,
    updatedAtMs: now,
    version: 1,
    customerName: 'Transportadora Alfa',
    customerPhone: '11988887777',
    cityState: 'São Paulo - SP',
    vehicleInfo: 'Scania R450 2021',
    itemsCount: 2,
    items: [
      {
        lineId: 'line-1',
        sku: '000001',
        name: 'Filtro Hidráulico Parker',
        quantity: 2,
        unitPrice: 250,
      },
    ],
    status: 'Pendente de Análise',
    canonicalStatus: 'novo_pedido',
    notes: '',
    freightCost: 50,
    discountPercent: 0,
    finalTotal: 550,
    ...overrides,
  };
}

function makeSolicitacao(overrides: Partial<SolicitacaoOrcamento> = {}): SolicitacaoOrcamento {
  const now = Date.now();
  return {
    id: 'COT-20261130-0001',
    canonicalId: 'COT-20261130-0001',
    protocolo: '#COT-20261130-0001',
    nome_cliente: 'Transportadora Alfa',
    whatsapp: '11988887777',
    dados_veiculo: 'Scania R450 2021',
    peca_solicitada: 'Filtro Hidráulico Parker (Qtd: 2)',
    status: 'pendente',
    canonicalStatus: 'novo_pedido',
    version: 1,
    data_criacao: new Date(now).toISOString(),
    horario_exibicao: new Date(now).toLocaleString('pt-BR'),
    timestamp_ms: now,
    updatedAtMs: now,
    custo_fornecedor: 240,
    margem_lucro: 50,
    preco_final: 550,
    frete: 50,
    desconto_percentual: 0,
    ...overrides,
  };
}

// =============================================================================
// 1. DASHBOARD: 8 INDICADORES PERSISTIDOS, DEDUPLICAÇÃO E SLA > 24H
// =============================================================================
test('Dashboard deduplica espelhos, não soma negociação ou simulação em receita e calcula SLA > 24h', () => {
  const nowMs = Date.now();
  const h25Ago = nowMs - 25 * 60 * 60 * 1000;
  const h10Ago = nowMs - 10 * 60 * 60 * 1000;
  const h40Ago = nowMs - 40 * 60 * 60 * 1000;

  const products: Product[] = [
    makeProduct({ id: '000001', sku: '000001', stock: 12 }),
    makeProduct({ id: '000002', sku: '000002', stock: 0, stockStatus: 'Sob Encomenda' }),
    makeProduct({ id: '000003', sku: '000003', stock: 5, demo: false }),
  ];

  const orders: Order[] = [
    // Novo pedido há 25h (deve contar como Novo, Aguardando Atendimento e Atrasado > 24h)
    makeOrder({
      id: 'COT-1',
      canonicalId: 'COT-1',
      solicitacaoId: 'COT-1',
      protocol: '#COT-1',
      canonicalStatus: 'novo_pedido',
      createdAtMs: h25Ago,
      finalTotal: 900,
    }),
    // Espelho duplicado do mesmo COT-1 vindo de orders (NÃO pode ser contado duas vezes!)
    makeOrder({
      id: 'ord-from-COT-1',
      canonicalId: 'COT-1',
      solicitacaoId: 'COT-1',
      protocol: '#COT-1',
      canonicalStatus: 'novo_pedido',
      createdAtMs: h25Ago,
      finalTotal: 900,
    }),
    // Em análise há 10h (Aguardando Atendimento, mas NÃO atrasado)
    makeOrder({
      id: 'COT-2',
      canonicalId: 'COT-2',
      solicitacaoId: 'COT-2',
      protocol: '#COT-2',
      canonicalStatus: 'em_analise',
      createdAtMs: h10Ago,
      finalTotal: 400,
    }),
    // Proposta em negociação há 40h (NÃO deve somar em receita realizada, e conta como negociação)
    makeOrder({
      id: 'COT-3',
      canonicalId: 'COT-3',
      solicitacaoId: 'COT-3',
      protocol: '#COT-3',
      canonicalStatus: 'proposta_enviada_confirmada',
      status: 'Orçamento Respondido no WhatsApp',
      createdAtMs: h40Ago,
      finalTotal: 2500,
    }),
    // Venda real concluída (DEVE somar em faturamento confirmado)
    makeOrder({
      id: 'COT-4',
      canonicalId: 'COT-4',
      solicitacaoId: 'COT-4',
      protocol: '#COT-4',
      canonicalStatus: 'venda_concluida',
      status: 'Venda Concluída',
      createdAtMs: h40Ago,
      finalTotal: 1350.5,
    }),
    // Venda de simulação concluída (NÃO pode contaminar faturamento confirmado)
    makeOrder({
      id: 'COT-SIM',
      canonicalId: 'COT-SIM',
      solicitacaoId: 'COT-SIM',
      protocol: '#COT-SIM',
      canonicalStatus: 'venda_concluida',
      status: 'Venda Concluída',
      isSimulation: true,
      createdAtMs: h10Ago,
      finalTotal: 9999,
    }),
    // Cancelado há 40h (conta em cancelados, NÃO conta como atrasado nem receita)
    makeOrder({
      id: 'COT-5',
      canonicalId: 'COT-5',
      solicitacaoId: 'COT-5',
      protocol: '#COT-5',
      canonicalStatus: 'cancelado',
      status: 'Cancelado',
      createdAtMs: h40Ago,
      finalTotal: 780,
    }),
  ];

  const deduped = deduplicateOrdersForMetrics(orders);
  assert.equal(deduped.length, 6, 'Espelho de COT-1 deve ser deduplicado');

  const metrics = calculateDashboardMetrics(products, orders);

  assert.equal(PENDING_OVERDUE_24H_THRESHOLD_HOURS, 24);
  assert.equal(metrics.newQuotesCount, 1);
  assert.equal(metrics.awaitingServiceCount, 2); // novo_pedido + em_analise
  assert.equal(metrics.negotiatingProposalsCount, 1); // proposta_enviada_confirmada
  assert.equal(metrics.completedOrders, 1); // apenas venda real (simulação ignorada)
  assert.equal(metrics.cancelledOrders, 1);
  assert.equal(metrics.completedRevenue, 1350.5); // nunca soma proposta em negociação nem simulação
  assert.equal(metrics.totalUnitsInStock, 17);
  assert.equal(metrics.overdueOrdersCount, 1); // apenas COT-1 (>24h sem resposta)

  const ageOverdue = getOrderPendingAgeInfo(orders[0], nowMs);
  assert.equal(ageOverdue.isOverdue24h, true);
  assert.match(ageOverdue.badgeLabel24h, /\+24h/);

  const ageRecent = getOrderPendingAgeInfo(orders[2], nowMs);
  assert.equal(ageRecent.isOverdue24h, false);
});

// =============================================================================
// 2. NAVEGAÇÃO: ELIMINAÇÃO DE `mural`, NORMALIZAÇÃO DE HASH E HISTÓRICO VOLTAR/AVANÇAR
// =============================================================================
test('Navegação normaliza rota obsoleta #/mural, suporta #/settings e mantém histórico Voltar/Avançar', () => {
  assert.equal(VALID_ACTIVE_TABS.includes('mural' as never), false);
  assert.equal(VALID_ACTIVE_TABS.includes('settings'), true);

  assert.equal(normalizeActiveTab('#/mural'), 'orders');
  assert.equal(normalizeActiveTab('mural'), 'orders');
  assert.equal(normalizeActiveTab('#/settings'), 'settings');
  assert.equal(normalizeActiveTab('#/rota-inexistente'), 'dashboard');
  assert.equal(normalizeActiveTab(''), 'dashboard');

  let nav = createInitialNavHistory('dashboard');
  nav = pushNavTab(nav, 'orders');
  nav = pushNavTab(nav, 'orders'); // duplicata consecutiva não empilha
  assert.deepEqual(nav.entries, ['dashboard', 'orders']);
  assert.equal(nav.index, 1);

  nav = pushNavTab(nav, 'catalog');
  nav = pushNavTab(nav, 'settings');
  assert.equal(nav.entries[nav.index], 'settings');

  // Voltar duas vezes
  nav = goBackNav(nav);
  assert.equal(nav.entries[nav.index], 'catalog');
  nav = goBackNav(nav);
  assert.equal(nav.entries[nav.index], 'orders');

  // Avançar uma vez
  nav = goForwardNav(nav);
  assert.equal(nav.entries[nav.index], 'catalog');

  // Navegar para nova aba trunca ramo futuro ('settings')
  nav = pushNavTab(nav, 'history');
  assert.deepEqual(nav.entries, ['dashboard', 'orders', 'catalog', 'history']);
  assert.equal(nav.index, 3);
  assert.equal(goForwardNav(nav).index, 3);
});

// =============================================================================
// 3. BACKUPS INDEPENDENTES DO DISPOSITIVO: CHECKSUM, 14 DIAS, CONFLITOS E ROLLBACK
// =============================================================================
test('Backup v2 valida integridade por checksum, converte v1 legado e aplica retenção de 14 dias', () => {
  const baseDate = new Date('2026-11-15T12:00:00.000Z');
  const prod = makeProduct({ id: '000010', sku: '000010', stock: 8 });
  const demoProd = makeProduct({ id: 'DEMO-1', sku: 'DEMO-1', demo: true });
  const sol = makeSolicitacao({ id: 'COT-10', canonicalId: 'COT-10', protocolo: '#COT-10' });
  const ord = makeOrder({ id: 'COT-10', canonicalId: 'COT-10', solicitacaoId: 'COT-10', protocol: '#COT-10' });

  const snapshot = buildErpBackupDocument({
    products: [prod, demoProd],
    solicitacoes: [sol],
    orders: [ord],
    kind: 'daily',
    actor: { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com' },
    now: baseDate,
  });

  assert.equal(snapshot.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.equal(snapshot.products.length, 1, 'Produtos demo não entram no backup');
  assert.equal(snapshot.quotes.length, 1, 'Espelho orders não duplica cotação');
  assert.equal(verifyBackupSnapshotIntegrity(snapshot), true);

  // Validação JSON v2 íntegro
  const validParse = parseAndVerifyBackupJson(JSON.stringify(snapshot));
  assert.equal(validParse.valid, true);
  assert.equal(validParse.checksumVerified, true);

  // Adulteração no JSON deve ser rejeitada pelo checksum
  const tampered = structuredClone(snapshot);
  tampered.products[0].data.stock = 9999;
  const tamperedParse = parseAndVerifyBackupJson(JSON.stringify(tampered));
  assert.equal(tamperedParse.valid, false);
  assert.match(tamperedParse.error || '', /checksum/i);

  // Compatibilidade de leitura com JSON legado v1
  const legacyV1 = JSON.stringify({
    version: 1,
    backupDateKey: '2026-11-01',
    generatedAt: '2026-11-01T10:00:00.000Z',
    data: {
      products: [prod],
      orders: [ord],
      solicitacoes: [sol],
    },
  });
  const legacyParse = parseAndVerifyBackupJson(legacyV1);
  assert.equal(legacyParse.valid, true);
  assert.equal(legacyParse.isLegacyV1, true);
  assert.equal(legacyParse.snapshot?.products.length, 1);

  // Política de retenção de 14 dias
  const dayMs = 24 * 60 * 60 * 1000;
  const nowMs = baseDate.getTime() + 20 * dayMs;
  const expiredIds = computeExpiredBackupIds(
    [
      {
        id: 'old-15d',
        createdAtMs: nowMs - 15 * dayMs,
        expiresAtMs: nowMs - 1 * dayMs,
      },
      {
        id: 'fresh-5d',
        createdAtMs: nowMs - 5 * dayMs,
        expiresAtMs: nowMs + 9 * dayMs,
      },
    ],
    nowMs,
    BACKUP_RETENTION_DAYS
  );
  assert.deepEqual(expiredIds, ['old-15d']);
});

test('Restauração segura detecta conflitos, preserva mais recentes por padrão, exige confirmação explícita e executa rollback', async () => {
  const tOld = Date.parse('2026-11-20T10:00:00.000Z');
  const tNew = Date.parse('2026-11-25T10:00:00.000Z');

  // Snapshot antigo contendo:
  // - P1 (ausente no banco atual -> create_new)
  // - P2 (estoque 5 no backup tOld vs estoque 20 no banco atual tNew -> conflict_live_newer)
  // - Q1 (v1 no backup tOld vs v3 no banco atual tNew -> conflict_live_newer)
  const backupSnapshot = buildErpBackupDocument({
    products: [
      makeProduct({ id: '000001', sku: '000001', name: 'Peça Excluída', stock: 7, updatedAtMs: tOld }),
      makeProduct({ id: '000002', sku: '000002', name: 'Mangueira R2', stock: 5, updatedAtMs: tOld }),
    ],
    solicitacoes: [
      makeSolicitacao({
        id: 'COT-50',
        canonicalId: 'COT-50',
        protocolo: '#COT-50',
        version: 1,
        updatedAtMs: tOld,
        canonicalStatus: 'novo_pedido',
        preco_final: 100,
      }),
    ],
    orders: [],
    kind: 'manual',
    actor: { uid: 'admin', email: 'gabriel.gold1709@gmail.com' },
    now: new Date(tOld),
  });

  // Estado atual (mais recente) no Firestore em memória
  const liveProducts = new Map<string, Product & { updatedAtMs?: number }>([
    [
      '000002',
      makeProduct({
        id: '000002',
        sku: '000002',
        name: 'Mangueira R2',
        stock: 20,
        updatedAtMs: tNew,
      }),
    ],
  ]);
  const liveQuotes = new Map<string, SolicitacaoOrcamento>([
    [
      'COT-50',
      makeSolicitacao({
        id: 'COT-50',
        canonicalId: 'COT-50',
        protocolo: '#COT-50',
        version: 3,
        updatedAtMs: tNew,
        canonicalStatus: 'proposta_enviada_confirmada',
        preco_final: 350,
      }),
    ],
  ]);
  const savedSnapshots: ErpCloudBackupDocument[] = [];

  const memoryAdapter: BackupRestorePersistenceAdapter = {
    async saveBackupSnapshot(doc) {
      savedSnapshots.push(doc);
    },
    async writeProduct(docId, payload) {
      liveProducts.set(docId, {
        ...(payload as unknown as Product),
        stockStatus: 'Disponível para Cotação',
        updatedAtMs: tOld,
      });
    },
    async writeQuoteAndMirror(canonicalId, solPayload) {
      liveQuotes.set(canonicalId, {
        ...(solPayload as unknown as SolicitacaoOrcamento),
        id: canonicalId,
        canonicalId,
      });
    },
  };

  // 1. Prévia de conflitos
  const preview = analyzeBackupRestorePlan(backupSnapshot, {
    products: Array.from(liveProducts.values()),
    solicitacoes: Array.from(liveQuotes.values()),
    orders: [],
  });

  assert.equal(preview.counts.newRecords, 1);
  assert.equal(preview.counts.conflictsLiveNewer, 2);

  // 2. Execução SEM autorização de sobrescrita (ou sem confirmação explícita) preserva dados mais recentes!
  const safeReport = await executeSafeRestoreWithAdapter({
    plan: preview,
    currentState: {
      products: Array.from(liveProducts.values()),
      solicitacoes: Array.from(liveQuotes.values()),
      orders: [],
    },
    adapter: memoryAdapter,
    actor: { uid: 'admin', email: 'gabriel.gold1709@gmail.com' },
    overwriteNewerRecords: true,
    explicitOverwriteConfirmed: false, // não confirmou explicitamente -> DEVE preservar!
  });

  assert.equal(safeReport.ok, true);
  assert.equal(safeReport.summary.restoredCount, 1);
  assert.equal(safeReport.summary.preservedNewerCount, 2);
  assert.equal(safeReport.summary.overwrittenNewerCount, 0);
  assert.equal(liveProducts.get('000001')?.stock, 7);
  assert.equal(liveProducts.get('000002')?.stock, 20, 'Produto mais recente preservado');
  assert.equal(liveQuotes.get('COT-50')?.version, 3, 'Cotação mais recente preservada');
  assert.equal(safeReport.rollbackAvailable, true);
  assert.equal(savedSnapshots.length, 1);
  assert.equal(savedSnapshots[0].kind, 'pre_restore');

  // 3. Execução COM confirmação explícita sobrescreve conflitos e gera ponto de rollback
  const preview2 = analyzeBackupRestorePlan(backupSnapshot, {
    products: Array.from(liveProducts.values()),
    solicitacoes: Array.from(liveQuotes.values()),
    orders: [],
  });
  const overwriteReport = await executeSafeRestoreWithAdapter({
    plan: preview2,
    currentState: {
      products: Array.from(liveProducts.values()),
      solicitacoes: Array.from(liveQuotes.values()),
      orders: [],
    },
    adapter: memoryAdapter,
    actor: { uid: 'admin', email: 'gabriel.gold1709@gmail.com' },
    overwriteNewerRecords: true,
    explicitOverwriteConfirmed: true,
  });

  assert.equal(overwriteReport.ok, true);
  assert.equal(overwriteReport.summary.overwrittenNewerCount, 2);
  assert.equal(liveProducts.get('000002')?.stock, 5);
  assert.equal(liveQuotes.get('COT-50')?.version, 1);
  assert.ok(overwriteReport.rollbackPayload);

  // 4. Rollback retorna P2 para estoque 20 e COT-50 para v3
  const rollbackReport = await executeRestoreRollback({
    rollbackSnapshot: overwriteReport.rollbackPayload!,
    currentState: {
      products: Array.from(liveProducts.values()),
      solicitacoes: Array.from(liveQuotes.values()),
      orders: [],
    },
    adapter: memoryAdapter,
    actor: { uid: 'admin', email: 'gabriel.gold1709@gmail.com' },
  });

  assert.equal(rollbackReport.ok, true);
  assert.equal(liveProducts.get('000002')?.stock, 20);
  assert.equal(liveQuotes.get('COT-50')?.version, 3);
});

test('Restauração reporta falha real por item sem emitir falsa confirmação', async () => {
  const snapshot = buildErpBackupDocument({
    products: [
      makeProduct({ id: '000001', sku: '000001', stock: 3 }),
      makeProduct({ id: '000002', sku: '000002', stock: 9 }),
    ],
    solicitacoes: [],
    orders: [],
    kind: 'manual',
    actor: { uid: 'admin', email: 'gabriel.gold1709@gmail.com' },
  });

  const failingAdapter: BackupRestorePersistenceAdapter = {
    async saveBackupSnapshot() {
      // ok
    },
    async writeProduct(docId) {
      if (docId === '000002') {
        throw new Error('Permissão negada simulada no Firestore');
      }
    },
    async writeQuoteAndMirror() {
      // ok
    },
  };

  const plan = analyzeBackupRestorePlan(snapshot, {
    products: [],
    solicitacoes: [],
    orders: [],
  });

  const report = await executeSafeRestoreWithAdapter({
    plan,
    currentState: { products: [], solicitacoes: [], orders: [] },
    adapter: failingAdapter,
    actor: { uid: 'admin', email: 'gabriel.gold1709@gmail.com' },
    overwriteNewerRecords: false,
    explicitOverwriteConfirmed: false,
  });

  assert.equal(report.ok, false);
  assert.equal(report.summary.restoredCount, 1);
  assert.equal(report.summary.failedCount, 1);
  const failedItem = report.itemResults.find((r) => r.outcome === 'failed');
  assert.equal(failedItem?.id, '000002');
  assert.match(failedItem?.errorMessage || '', /Permissão negada/i);
});

test('Regressão Firestore: buildErpBackupDocument remove recursivamente campos undefined de produtos, solicitações e pedidos normalizados', () => {
  const normalizedProd = normalizeFirestoreProduct('000099', {
    id: '000099',
    sku: '000099',
    name: 'Mangueira R2AT 1/2',
    stock: 4,
    demo: false,
  });

  const normalizedSol = normalizeSolicitacaoOrcamento('COT-20261203-AAAAAA', {
    id: 'COT-20261203-AAAAAA',
    nome_cliente: 'Cliente Site',
    whatsapp: '61991234567',
    peca_solicitada: 'Mangueira R2AT',
    status: 'pendente',
  });

  const normalizedOrd = normalizeFirestoreOrder('COT-20261203-AAAAAA', {
    id: 'COT-20261203-AAAAAA',
    customerName: 'Cliente Site',
    customerPhone: '61991234567',
    items: [{ sku: '000099', name: 'Mangueira R2AT', quantity: 1 }],
    status: 'Pendente de Análise',
  });

  // Confirma que os objetos normalizados em memória possuem chaves opcionais com `undefined`
  assert.equal('observacoes' in normalizedSol, true);
  assert.equal(normalizedSol.observacoes, undefined);
  assert.equal('notes' in normalizedOrd, true);
  assert.equal(normalizedOrd.notes, undefined);

  const snapshot = buildErpBackupDocument({
    products: [normalizedProd],
    solicitacoes: [normalizedSol],
    orders: [normalizedOrd],
    kind: 'daily',
    actor: { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com' },
    now: new Date('2026-12-03T20:02:31.000Z'),
  });

  const findUndefinedPaths = (val: unknown, path = '$'): string[] => {
    if (val === undefined) return [path];
    if (val === null || typeof val !== 'object') return [];
    if (Array.isArray(val)) {
      return val.flatMap((item, idx) => findUndefinedPaths(item, `${path}[${idx}]`));
    }
    return Object.entries(val as Record<string, unknown>).flatMap(([k, v]) =>
      v === undefined
        ? [`${path}.${k}`]
        : findUndefinedPaths(v, `${path}.${k}`)
    );
  };

  const undefinedPaths = findUndefinedPaths(snapshot);
  assert.deepEqual(undefinedPaths, []);
  assert.equal(verifyBackupSnapshotIntegrity(snapshot), true);
  assert.equal(parseAndVerifyBackupJson(JSON.stringify(snapshot)).valid, true);
});

