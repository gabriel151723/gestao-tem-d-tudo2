import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANONICAL_SCHEMA_VERSION,
  buildMigrationInventory,
  detectDuplicateOrderLinks,
  generateCanonicalQuoteId,
  normalizeRawToCanonicalQuote,
  validateStatusTransition,
} from './canonicalContract';
import {
  createInMemoryCanonicalAdapter,
  executeCanonicalCreateQuote,
  executeCanonicalProposalSave,
  executeCanonicalStatusTransition,
  executeMigrationRollback,
  executeMirrorRecovery,
  executeReversibleMigration,
  reconcileIncomingSnapshotWithActiveDraft,
} from './canonicalSyncEngine';
import { canonicalQuoteToOrder } from './erpLogic';

const ADMIN_ACTOR = {
  uid: 'admin-uid-1',
  email: 'gabriel.gold1709@gmail.com',
  role: 'admin' as const,
};

const OPERATOR_ACTOR = {
  uid: 'operator-uid-2',
  email: 'balcao@temdetudo.com.br',
  role: 'operator' as const,
};

test('1. Pedido criado no site (legado v1 ou canônico v2) aparece no ERP preservando estrutura e vínculo de catálogo', async () => {
  // Cenário 1A: Payload legado v1 gravado pela loja atual em solicitacoes_orcamento
  const rawLegacySiteDoc: Record<string, unknown> = {
    protocolo: '#COT-2026-4410',
    nome_cliente: 'Transportadora Estrada Real',
    whatsapp: '(31) 99812-3344',
    cidade: 'Belo Horizonte / MG',
    dados_veiculo: 'Scania R450 2020 · Placa QWE4R56',
    peca_solicitada: 'Mangueira Alta Pressão 1/2 | Conexão JIC 37',
    status: 'pendente',
    data_criacao: '2026-11-29T10:00:00.000Z',
    timestamp_ms: 1795860000000,
  };

  const normalizedLegacy = normalizeRawToCanonicalQuote(
    'SOL-SITE-4410',
    rawLegacySiteDoc,
    'solicitacoes_orcamento'
  );
  const erpOrderLegacy = canonicalQuoteToOrder(normalizedLegacy);

  assert.equal(normalizedLegacy.canonicalId, 'SOL-SITE-4410');
  assert.equal(normalizedLegacy.canonicalStatus, 'novo_pedido');
  assert.equal(normalizedLegacy.legacyStatus, 'pendente');
  assert.equal(normalizedLegacy.items.length, 2);
  assert.equal(erpOrderLegacy.protocol, '#COT-2026-4410');
  assert.equal(erpOrderLegacy.customerName, 'Transportadora Estrada Real');
  assert.equal(erpOrderLegacy.canonicalStatus, 'novo_pedido');
  assert.equal(erpOrderLegacy.status, 'Pendente de Análise');

  // Cenário 1B: Payload canônico v2 gravado pelo site adequado (Tem-d-tudo)
  const store = createInMemoryCanonicalAdapter();
  const canonicalId = generateCanonicalQuoteId(new Date('2026-11-29T12:00:00Z'));
  const created = await executeCanonicalCreateQuote(
    store,
    {
      canonicalId,
      origin: 'site_landing',
      customerName: 'Oficina Diesel Minas',
      customerPhone: '(31) 99111-2233',
      cityState: 'Contagem / MG',
      vehicleSummary: 'Volvo FH 540 2021 · Placa ABC1D23',
      rawPartsText: 'Válvula Pneumática Pedal de Freio',
      items: [
        {
          sku: '01',
          name: 'Válvula Pneumática Pedal de Freio',
          quantity: 2,
          unitPrice: 0,
          catalogProductId: '01',
          catalogSku: '01',
        },
      ],
    },
    { uid: 'site-visitor', email: 'site@temdetudo' }
  );

  assert.equal(created.ok, true);
  assert.ok(created.record);
  assert.equal(created.record.canonicalId, canonicalId);
  assert.equal(created.record.canonicalStatus, 'novo_pedido');
  assert.equal(created.record.catalogLinks.length, 1);
  assert.equal(created.record.catalogLinks[0].productId, '01');
  assert.ok(store.collections.solicitacoes_orcamento.has(canonicalId));
  assert.ok(store.collections.orders.has(canonicalId));
});

test('2. Pedido alterado no ERP mantém sua identidade (canonicalId, protocol, createdAt, origin e legacyStatus)', async () => {
  const store = createInMemoryCanonicalAdapter();
  const created = await executeCanonicalCreateQuote(
    store,
    {
      canonicalId: 'COT-20261129-IDTEST',
      protocol: '#COT-20261129-IDTEST',
      origin: 'site_landing',
      customerName: 'Frota Sul Logística',
      customerPhone: '(41) 99888-7766',
      vehicleSummary: 'Mercedes-Benz Actros 2651',
      rawPartsText: 'Filtro Separador de Água',
      items: [
        {
          sku: '02',
          name: 'Filtro Separador de Água',
          quantity: 3,
          unitPrice: 0,
          catalogProductId: '02',
          catalogSku: '02',
        },
      ],
    },
    { uid: 'site', email: 'site@temdetudo' }
  );

  assert.ok(created.ok && created.record);
  const originalCreatedAt = created.record.createdAt;
  const originalProtocol = created.record.protocol;

  // Avança para em_analise
  const analyzed = await executeCanonicalStatusTransition(store, {
    canonicalId: 'COT-20261129-IDTEST',
    targetStatus: 'em_analise',
    expectedVersion: 1,
    actor: ADMIN_ACTOR,
  });
  assert.equal(analyzed.ok, true);
  assert.equal(analyzed.record?.version, 2);

  // Salva proposta comercial precificada (v2 -> v3)
  const proposal = await executeCanonicalProposalSave(store, {
    canonicalId: 'COT-20261129-IDTEST',
    expectedVersion: 2,
    targetStatus: 'proposta_enviada_confirmada',
    items: [
      {
        sku: '02',
        name: 'Filtro Separador de Água',
        quantity: 3,
        unitPrice: 210,
        catalogProductId: '02',
        catalogSku: '02',
      },
    ],
    discountPercent: 10,
    freightCost: 45,
    paymentTerms: 'PIX à vista',
    deliveryLeadTime: 'Despacho hoje',
    actor: ADMIN_ACTOR,
  });

  assert.equal(proposal.ok, true);
  assert.ok(proposal.record);
  assert.equal(proposal.record.canonicalId, 'COT-20261129-IDTEST');
  assert.equal(proposal.record.protocol, originalProtocol);
  assert.equal(proposal.record.createdAt, originalCreatedAt);
  assert.equal(proposal.record.origin, 'site_landing');
  assert.equal(proposal.record.legacyStatus, 'pendente');
  assert.equal(proposal.record.version, 3);
  assert.equal(proposal.record.proposal.finalTotal, 612); // (3 * 210 = 630) - 10% (63) + 45 = 612

  // Verifica que o espelho em orders usa EXATAMENTE o mesmo ID sem criar documento extra
  assert.equal(store.collections.solicitacoes_orcamento.size, 1);
  assert.equal(store.collections.orders.size, 1);
  assert.equal(
    store.collections.orders.get('COT-20261129-IDTEST')?.canonicalStatus,
    'proposta_enviada_confirmada'
  );
});

test('3. Máquina de estados (8 etapas): transições válidas, bloqueio de transição inválida, autorização crítica e baixa idempotente de estoque', async () => {
  const store = createInMemoryCanonicalAdapter({
    products: {
      '01': {
        id: '01',
        sku: '01',
        name: 'Bomba Hidráulica Dupla',
        oem: '9510080',
        category: 'Máquinas Pesadas & Agrícolas (Tratores, Guindastes, Motoniveladoras)',
        system: 'Transmissão e Hidráulica',
        application: 'Tratores agrícolas',
        stock: 10,
        demo: false,
      },
    },
  });

  await executeCanonicalCreateQuote(
    store,
    {
      canonicalId: 'COT-20261129-FLOW01',
      origin: 'site_landing',
      customerName: 'Agro Cerrado',
      customerPhone: '(66) 99900-1122',
      vehicleSummary: 'John Deere 8R',
      rawPartsText: 'Bomba Hidráulica Dupla',
      items: [
        {
          sku: '01',
          name: 'Bomba Hidráulica Dupla',
          quantity: 2,
          unitPrice: 2400,
          catalogProductId: '01',
          catalogSku: '01',
        },
      ],
    },
    { uid: 'site', email: 'site@temdetudo' }
  );

  // Transição inválida: novo_pedido -> aguardando_cliente (não permitida diretamente)
  const invalidCheck = validateStatusTransition('novo_pedido', 'aguardando_cliente', ADMIN_ACTOR);
  assert.equal(invalidCheck.allowed, false);
  assert.equal(invalidCheck.errorCode, 'INVALID_TRANSITION');

  // Fluxo padrão: novo_pedido -> em_analise -> proposta_preparada -> proposta_disponibilizada -> proposta_enviada_confirmada -> aguardando_cliente
  const steps: Array<Parameters<typeof executeCanonicalStatusTransition>[1]['targetStatus']> = [
    'em_analise',
    'proposta_preparada',
    'proposta_disponibilizada',
    'proposta_enviada_confirmada',
    'aguardando_cliente',
  ];
  let expectedVer = 1;
  for (const target of steps) {
    const res = await executeCanonicalStatusTransition(store, {
      canonicalId: 'COT-20261129-FLOW01',
      targetStatus: target,
      expectedVersion: expectedVer,
      actor: OPERATOR_ACTOR,
    });
    assert.equal(res.ok, true, `Falhou ao transitar para ${target}`);
    expectedVer = res.record!.version;
  }

  // Transição crítica sem autorização de admin: aguardando_cliente -> cancelado deve ser bloqueada
  const blockedCancel = await executeCanonicalStatusTransition(store, {
    canonicalId: 'COT-20261129-FLOW01',
    targetStatus: 'cancelado',
    expectedVersion: expectedVer,
    actor: { ...OPERATOR_ACTOR, authorizedByAdmin: false },
  });
  assert.equal(blockedCancel.ok, false);
  assert.equal(blockedCancel.errorCode, 'AUTHORIZATION_REQUIRED');

  // Transição crítica com admin mas sem motivo detalhado deve retornar REASON_REQUIRED
  const missingReason = await executeCanonicalStatusTransition(store, {
    canonicalId: 'COT-20261129-FLOW01',
    targetStatus: 'cancelado',
    expectedVersion: expectedVer,
    actor: { ...ADMIN_ACTOR, authorizedByAdmin: true, reason: 'ok' },
  });
  assert.equal(missingReason.ok, false);
  assert.equal(missingReason.errorCode, 'REASON_REQUIRED');

  // Concluir venda (aguardando_cliente -> venda_concluida): baixa estoque de 10 -> 8
  const closed = await executeCanonicalStatusTransition(store, {
    canonicalId: 'COT-20261129-FLOW01',
    targetStatus: 'venda_concluida',
    expectedVersion: expectedVer,
    actor: ADMIN_ACTOR,
  });
  assert.equal(closed.ok, true);
  assert.equal(closed.record?.stockDeducted, true);
  assert.equal(store.collections.products.get('01')?.stock, 8);
  expectedVer = closed.record!.version;

  // Reabrir venda concluída com autorização de admin + motivo obrigatório
  const reopened = await executeCanonicalStatusTransition(store, {
    canonicalId: 'COT-20261129-FLOW01',
    targetStatus: 'em_analise',
    expectedVersion: expectedVer,
    actor: {
      ...ADMIN_ACTOR,
      authorizedByAdmin: true,
      reason: 'Cliente solicitou revisão de nota fiscal e acréscimo de item.',
    },
  });
  assert.equal(reopened.ok, true);
  assert.equal(reopened.record?.canonicalStatus, 'em_analise');
  const lastHistory = reopened.record!.changeHistory.at(-1)!;
  assert.equal(lastHistory.requiresAuthorization, true);
  assert.match(lastHistory.reason || '', /nota fiscal/i);

  // Fechar novamente não pode baixar estoque duas vezes (idempotência de baixa)
  const reclosed = await executeCanonicalStatusTransition(store, {
    canonicalId: 'COT-20261129-FLOW01',
    targetStatus: 'venda_concluida',
    expectedVersion: reopened.record!.version,
    actor: {
      ...ADMIN_ACTOR,
      authorizedByAdmin: true,
      reason: 'Fechamento reconfirmado após ajuste administrativo.',
    },
  });
  assert.equal(reclosed.ok, true);
  assert.equal(store.collections.products.get('01')?.stock, 8);
});

test('4. Duas sessões modificam o mesmo orçamento: concorrência otimista bloqueia sobrescrita e listener protege rascunho ativo', async () => {
  const store = createInMemoryCanonicalAdapter();
  await executeCanonicalCreateQuote(
    store,
    {
      canonicalId: 'COT-20261129-CONC01',
      origin: 'site_landing',
      customerName: 'Auto Center Paulista',
      customerPhone: '(11) 98765-4321',
      vehicleSummary: 'Toyota Hilux 2.8 2022',
      rawPartsText: 'Kit Embreagem Completo',
    },
    { uid: 'site', email: 'site@temdetudo' }
  );

  // Sessão A e Sessão B leram o documento na versão 1
  const sessionA = await executeCanonicalProposalSave(store, {
    canonicalId: 'COT-20261129-CONC01',
    expectedVersion: 1,
    targetStatus: 'proposta_preparada',
    items: [
      { sku: 'PECA-1', name: 'Kit Embreagem Completo', quantity: 1, unitPrice: 1450 },
    ],
    discountPercent: 0,
    freightCost: 60,
    paymentTerms: 'PIX',
    deliveryLeadTime: '24h',
    actor: ADMIN_ACTOR,
  });
  assert.equal(sessionA.ok, true);
  assert.equal(sessionA.record?.version, 2);

  // Sessão B tenta salvar ainda baseada na versão 1 -> deve falhar com CONCURRENCY_CONFLICT sem sobrescrever Sessão A
  const sessionB = await executeCanonicalProposalSave(store, {
    canonicalId: 'COT-20261129-CONC01',
    expectedVersion: 1,
    targetStatus: 'proposta_enviada_confirmada',
    items: [
      { sku: 'PECA-1', name: 'Kit Embreagem Completo', quantity: 1, unitPrice: 999 },
    ],
    discountPercent: 15,
    freightCost: 0,
    paymentTerms: 'Boleto',
    deliveryLeadTime: '48h',
    actor: OPERATOR_ACTOR,
  });

  assert.equal(sessionB.ok, false);
  assert.equal(sessionB.errorCode, 'CONCURRENCY_CONFLICT');
  assert.equal(sessionB.conflict?.remoteVersion, 2);
  assert.equal(sessionB.conflict?.expectedVersion, 1);

  // Confirma que o valor salvo pela Sessão A (1450 + 60 = 1510) permaneceu intacto
  const storedRaw = await store.getDoc('solicitacoes_orcamento', 'COT-20261129-CONC01');
  assert.equal(storedRaw?.preco_final, 1510);
  assert.equal(storedRaw?.version, 2);

  // Proteção de rascunho ativo contra resposta de listener (onSnapshot)
  const reconciliationDirty = reconcileIncomingSnapshotWithActiveDraft(
    sessionA.record!,
    {
      canonicalId: 'COT-20261129-CONC01',
      baseVersion: 1,
      hasUnsavedChanges: true,
    }
  );
  assert.equal(reconciliationDirty.shouldReplaceEditorState, false);
  assert.equal(reconciliationDirty.conflictDetected, true);
});

test('5. Pedido duplicado entre solicitacoes_orcamento e orders é reconhecido sem exclusão automática', async () => {
  const store = createInMemoryCanonicalAdapter({
    solicitacoes_orcamento: {
      'SOL-DUP-01': {
        protocolo: '#COT-2026-9901',
        nome_cliente: 'Mecânica Irmãos Silva',
        whatsapp: '(11) 97777-8888',
        dados_veiculo: 'VW Constellation 24.280 2019',
        peca_solicitada: 'Filtro de Óleo Blindado',
        status: 'pendente',
        timestamp_ms: 1795865000000,
      },
    },
    orders: {
      'ORD-LEGACY-PED-9901': {
        protocol: '#PED-2026-9901',
        customerName: 'Mecânica Irmãos Silva',
        customerPhone: '5511977778888',
        vehicleInfo: 'VW Constellation 24.280 2019',
        itemsCount: 1,
        items: [{ sku: 'ITEM-1', name: 'Filtro de Óleo Blindado', quantity: 1 }],
        status: 'Pendente de Análise',
        timestamp_ms: 1795865005000,
      },
    },
  });

  const rawSolicitacoes = Array.from(
    store.collections.solicitacoes_orcamento.entries()
  ).map(([docId, raw]) => ({ docId, raw }));
  const rawOrders = Array.from(store.collections.orders.entries()).map(
    ([docId, raw]) => ({ docId, raw })
  );

  const canonicalQuotes = rawSolicitacoes.map((e) =>
    normalizeRawToCanonicalQuote(e.docId, e.raw, 'solicitacoes_orcamento')
  );
  const dupResult = detectDuplicateOrderLinks(canonicalQuotes, rawOrders);
  assert.deepEqual(dupResult.duplicatesByCanonicalId['SOL-DUP-01'], [
    'ORD-LEGACY-PED-9901',
  ]);
  assert.equal(dupResult.standaloneOrderIds.length, 0);

  const inventory = buildMigrationInventory(rawSolicitacoes, rawOrders);
  assert.equal(inventory.summary.recognizedDuplicatesCount, 1);
  assert.equal(inventory.summary.standaloneLegacyOrdersCount, 0);
  const dupRow = inventory.items.find((i) => i.docId === 'ORD-LEGACY-PED-9901');
  assert.equal(dupRow?.classification, 'recognized_duplicate_order');

  // Nenhuma exclusão ocorreu
  assert.equal(store.deleteCount, 0);
  assert.equal(store.collections.solicitacoes_orcamento.size, 1);
  assert.equal(store.collections.orders.size, 1);
});

test('6. Falha parcial de espelhamento em orders é sinalizada e recuperada de forma idempotente sem sobrescrever registros mais recentes', async () => {
  const store = createInMemoryCanonicalAdapter();
  await executeCanonicalCreateQuote(
    store,
    {
      canonicalId: 'COT-20261129-REC01',
      origin: 'site_landing',
      customerName: 'Rodoviário Alfa',
      customerPhone: '(21) 98888-1100',
      vehicleSummary: 'Volvo VM 270 2018',
      rawPartsText: 'Disco de Freio Dianteiro',
    },
    { uid: 'site', email: 'site@temdetudo' }
  );

  // Simula falha parcial exclusivamente na escrita do espelho em `orders`
  store.failNextMirrorWrite = true;
  const transitionWithPartialFailure = await executeCanonicalStatusTransition(
    store,
    {
      canonicalId: 'COT-20261129-REC01',
      targetStatus: 'em_analise',
      expectedVersion: 1,
      actor: ADMIN_ACTOR,
    }
  );

  assert.equal(transitionWithPartialFailure.ok, true);
  assert.equal(transitionWithPartialFailure.partialMirrorFailure, true);
  assert.equal(
    transitionWithPartialFailure.record?.syncMeta.mirrorStatus,
    'pending_recovery'
  );
  // Canônico avançou para v2, mas espelho ainda está na v1
  assert.equal(
    store.collections.solicitacoes_orcamento.get('COT-20261129-REC01')?.version,
    2
  );
  assert.equal(
    store.collections.orders.get('COT-20261129-REC01')?.version,
    1
  );

  // Recuperação idempotente reconcilia orders para v2 e marca synced
  const recovered = await executeMirrorRecovery(store, 'COT-20261129-REC01', 2);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.record?.syncMeta.mirrorStatus, 'synced');
  assert.equal(
    store.collections.orders.get('COT-20261129-REC01')?.version,
    2
  );
  assert.equal(
    store.collections.orders.get('COT-20261129-REC01')?.canonicalStatus,
    'em_analise'
  );

  // Garante que uma tentativa de recuperação obsoleta (v1) NÃO sobrescreve v2 mais recente
  const staleRecovery = await executeMirrorRecovery(store, 'COT-20261129-REC01', 1);
  assert.equal(staleRecovery.ok, false);
  assert.equal(staleRecovery.errorCode, 'CONCURRENCY_CONFLICT');
  assert.equal(
    store.collections.orders.get('COT-20261129-REC01')?.version,
    2
  );
});

test('7. Dados históricos permanecem acessíveis, inventário lista estruturas antigas e migração reversível suporta rollback integral', async () => {
  const originalLegacyRaw: Record<string, unknown> = {
    protocolo: '#COT-2025-1102',
    nome_cliente: 'Oficina Tradição Diesel',
    whatsapp: '(19) 99123-4567',
    dados_veiculo: 'Mercedes-Benz 1620 OM 366',
    peca_solicitada: 'Kit Pistão e Anéis Diesel',
    status: 'respondido',
    custo_fornecedor: 1200,
    margem_lucro: 35,
    preco_final: 1890,
    data_criacao: '2025-09-10T14:20:00.000Z',
    timestamp_ms: 1757514000000,
  };

  const store = createInMemoryCanonicalAdapter({
    solicitacoes_orcamento: {
      'SOL-HIST-2025': originalLegacyRaw,
    },
  });

  // 1. Inventário pré-migração identifica schema v1 e status legado
  const inventoryBefore = buildMigrationInventory(
    [{ docId: 'SOL-HIST-2025', raw: originalLegacyRaw }],
    []
  );
  assert.equal(inventoryBefore.summary.legacyV1Count, 1);
  assert.equal(inventoryBefore.summary.canonicalV2Count, 0);
  assert.equal(inventoryBefore.legacyStatusBreakdown['respondido'], 1);
  assert.equal(
    inventoryBefore.canonicalStatusBreakdown['proposta_enviada_confirmada'],
    1
  );

  // 2. Migração assistida reversível para Contrato Canônico v2
  const migrated = await executeReversibleMigration(store, {
    docId: 'SOL-HIST-2025',
    sourceCollection: 'solicitacoes_orcamento',
    actor: { uid: ADMIN_ACTOR.uid, email: ADMIN_ACTOR.email },
  });
  assert.equal(migrated.ok, true);
  assert.equal(migrated.record?.schemaVersion, CANONICAL_SCHEMA_VERSION);
  assert.equal(migrated.record?.canonicalStatus, 'proposta_enviada_confirmada');
  assert.equal(migrated.record?.legacyStatus, 'respondido');
  assert.equal(migrated.record?.proposal.finalTotal, 1890);
  assert.ok(migrated.record?.migrationMeta?.legacySnapshot);
  assert.ok(store.collections.orders.has('SOL-HIST-2025'));

  // 3. Rollback restaura integralmente a estrutura original v1 sem perda de dados históricos
  const rolledBack = await executeMigrationRollback(store, 'SOL-HIST-2025');
  assert.equal(rolledBack.ok, true);

  const restoredRaw = await store.getDoc('solicitacoes_orcamento', 'SOL-HIST-2025');
  assert.ok(restoredRaw);
  assert.equal(restoredRaw.status, 'respondido');
  assert.equal(restoredRaw.preco_final, 1890);
  assert.equal(restoredRaw.nome_cliente, 'Oficina Tradição Diesel');
  assert.equal(restoredRaw.schemaVersion, undefined);
  assert.equal(store.deleteCount, 0);
});
