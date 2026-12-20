import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanceledReceivablesForFiscalNote,
  buildCollectionLadderItems,
  buildFiscalBillingQueue,
  findLinkedOpenReceivablesForFiscalEntry,
  generateFiscalLedgerCsv,
} from './fiscalBillingCenter';
import {
  createSandboxEmissionStore,
  validateFiscalCancelJustification,
  validateNfeCorrectionText,
} from './focusNfeEngine';
import { DEFAULT_FISCAL_CONFIG } from './fiscalConfigService';
import { canAccessTab } from './rbac';
import type { Order } from './erpLogic';
import type { ServiceOrderRecord } from './serviceOrderModule';
import type { FinancialEntry } from './financialModule';
import type { CustomerItem } from './customerSupplierRegistrations';
import type { StoredFiscalHistoryEntry } from './fiscalApiClient';

const SAMPLE_CUSTOMERS: CustomerItem[] = [
  {
    id: 'CUST-1',
    name: 'Transportadora Atlântico LTDA',
    customerType: 'empresa_privada',
    document: '12.345.678/0001-90',
    phone: '(71) 99988-7766',
    cityState: 'Salvador - BA',
    fleet: [],
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const MIXED_ORDER: Order = {
  id: 'ORD-100',
  canonicalId: 'ORD-100',
  protocol: '#PED-0100',
  customerName: 'Transportadora Atlântico LTDA',
  customerDocument: '12.345.678/0001-90',
  customerPhone: '(71) 99988-7766',
  cityState: 'Salvador - BA',
  vehicleInfo: 'Scania R450',
  status: 'Venda Concluída',
  canonicalStatus: 'venda_concluida',
  discountPercent: 10,
  freightCost: 60,
  createdAt: '05/03/2026',
  updatedAt: '2026-03-05T14:00:00.000Z',
  itemsCount: 2,
  items: [
    {
      sku: 'TDT-0001',
      name: 'Mangueira Hidráulica Alta Pressão',
      quantity: 2,
      unitPrice: 400,
      itemType: 'part',
    },
    {
      sku: 'SRV-0001',
      name: 'Prensagem e Instalação em Campo',
      quantity: 1,
      unitPrice: 500,
      itemType: 'service',
    },
  ],
};

const MIXED_OS: ServiceOrderRecord = {
  id: 'OS-200',
  osNumber: 'OS-0200',
  customerName: 'Oficina Central Bahia',
  customerDocument: '98.765.432/0001-10',
  customerPhone: '(71) 98811-2233',
  vehicleModel: 'Mercedes-Benz Accelo 1016',
  vehiclePlate: 'QWE1R23',
  reportedDefect: 'Vazamento na linha hidráulica de alta pressão',
  warrantyDays: 90,
  status: 'entregue',
  entryDate: '2026-03-04',
  completedDate: '2026-03-06',
  discountValue: 100,
  items: [
    {
      id: 'it-1',
      itemType: 'part',
      sku: 'TDT-0010',
      description: 'Conexão JIC 3/4',
      quantity: 2,
      unitPrice: 250,
    },
    {
      id: 'it-2',
      itemType: 'service',
      description: 'Mão de obra troca de linha hidráulica',
      quantity: 1,
      unitPrice: 500,
    },
  ],
  createdAt: '2026-03-04T10:00:00.000Z',
  updatedAt: '2026-03-06T16:00:00.000Z',
};

const LINKED_OS_DUPLICATE: ServiceOrderRecord = {
  ...MIXED_OS,
  id: 'OS-201',
  osNumber: 'OS-0201',
  linkedOrderId: 'ORD-100',
};

const SAMPLE_FINANCIAL: FinancialEntry[] = [
  {
    id: 'FIN-1',
    type: 'receivable',
    status: 'pending',
    category: 'venda_balcao',
    description: 'Venda #PED-0100 · Parcela 1/2',
    counterpartyName: 'Transportadora Atlântico LTDA',
    counterpartyDocument: '12.345.678/0001-90',
    issueDate: '2026-03-05',
    dueDate: '2026-02-20', // 15 dias vencido em 2026-03-07
    amount: 630,
    paidAmount: 0,
    sourceType: 'order',
    sourceId: 'ORD-100',
    sourceLabel: '#PED-0100',
    installmentNumber: 1,
    installmentTotal: 2,
    createdAt: '2026-03-05T14:00:00.000Z',
    updatedAt: '2026-03-05T14:00:00.000Z',
  },
  {
    id: 'FIN-2',
    type: 'receivable',
    status: 'partial',
    category: 'venda_balcao',
    description: 'Venda #PED-0100 · Parcela 2/2',
    counterpartyName: 'Transportadora Atlântico LTDA',
    counterpartyDocument: '12.345.678/0001-90',
    issueDate: '2026-03-05',
    dueDate: '2026-03-07', // vence hoje
    amount: 630,
    paidAmount: 130,
    sourceType: 'order',
    sourceId: 'ORD-100',
    sourceLabel: '#PED-0100',
    installmentNumber: 2,
    installmentTotal: 2,
    createdAt: '2026-03-05T14:00:00.000Z',
    updatedAt: '2026-03-05T14:00:00.000Z',
  },
  {
    id: 'FIN-3',
    type: 'receivable',
    status: 'pending',
    category: 'ordem_servico',
    description: 'OS-0200 · Manutenção hidráulica',
    counterpartyName: 'Oficina Central Bahia',
    issueDate: '2026-03-06',
    dueDate: '2026-03-11', // vence em 4 dias
    amount: 900,
    paidAmount: 0,
    sourceType: 'service_order',
    sourceId: 'OS-200',
    sourceLabel: 'OS-0200',
    createdAt: '2026-03-06T16:00:00.000Z',
    updatedAt: '2026-03-06T16:00:00.000Z',
  },
  {
    id: 'FIN-4',
    type: 'receivable',
    status: 'paid',
    category: 'venda_balcao',
    description: 'Venda antiga já paga',
    counterpartyName: 'Transportadora Atlântico LTDA',
    issueDate: '2026-01-10',
    dueDate: '2026-01-20',
    paidDate: '2026-01-19',
    amount: 500,
    paidAmount: 500,
    sourceType: 'order',
    sourceId: 'ORD-100',
    sourceLabel: '#PED-0100',
    createdAt: '2026-01-10T10:00:00.000Z',
    updatedAt: '2026-01-19T10:00:00.000Z',
  },
];

test('buildFiscalBillingQueue separa peças (NF-e) e serviços (NFS-e) e deduplica OS vinculada ao pedido', () => {
  const queue = buildFiscalBillingQueue({
    orders: [MIXED_ORDER],
    serviceOrders: [MIXED_OS, LINKED_OS_DUPLICATE],
    fiscalHistory: [],
    financialEntries: SAMPLE_FINANCIAL,
    customers: SAMPLE_CUSTOMERS,
    todayIso: '2026-03-07',
  });

  assert.equal(queue.length, 2, 'OS-0201 vinculada a ORD-100 não deve duplicar na fila');

  const orderItem = queue.find((i) => i.entityId === 'ORD-100')!;
  assert.ok(orderItem);
  assert.equal(orderItem.needsNfe, true);
  assert.equal(orderItem.needsNfse, true);
  assert.equal(orderItem.nfePending, true);
  assert.equal(orderItem.nfsePending, true);
  assert.equal(orderItem.isFullyBilled, false);
  // Peças: 800 * 0.9 + 60 frete = 780; Serviços: 500 * 0.9 = 450
  assert.equal(orderItem.partsTotal, 780);
  assert.equal(orderItem.servicesTotal, 450);
  assert.equal(orderItem.linkedOpenReceivablesCount, 2);
  assert.equal(orderItem.linkedOpenReceivablesTotal, 1130);
  assert.equal(orderItem.linkedOverdueReceivablesCount, 1);

  const osItem = queue.find((i) => i.entityId === 'OS-200')!;
  assert.ok(osItem);
  assert.equal(osItem.needsNfe, true);
  assert.equal(osItem.needsNfse, true);
  // OS: 500 peças + 500 serviços - 100 desconto proporcional = 450 + 450
  assert.equal(osItem.partsTotal, 450);
  assert.equal(osItem.servicesTotal, 450);
});

test('buildFiscalBillingQueue considera NF-e cancelada como pendente novamente e conclui quando NF-e + NFS-e estão autorizadas', () => {
  const historyWithCanceledNfe: StoredFiscalHistoryEntry[] = [
    {
      ref: 'NFE-100-OLD',
      entityType: 'order',
      entityId: 'ORD-100',
      entityLabel: '#PED-0100',
      kind: 'nfe',
      mode: 'simulacao_sandbox',
      status: 'cancelado',
      statusSefaz: '135',
      mensagemSefaz: 'Cancelada',
      numero: '101',
      serie: '1',
      dataEmissao: '2026-03-05',
      valorTotal: 780,
      updatedAt: '2026-03-05T15:00:00.000Z',
    },
    {
      ref: 'NFSE-100-OK',
      entityType: 'order',
      entityId: 'ORD-100',
      entityLabel: '#PED-0100',
      kind: 'nfse',
      mode: 'simulacao_sandbox',
      status: 'autorizado',
      statusSefaz: '100',
      mensagemSefaz: 'Autorizada',
      numero: '55',
      serie: 'RPS',
      dataEmissao: '2026-03-05',
      valorTotal: 450,
      updatedAt: '2026-03-05T15:10:00.000Z',
    },
  ];

  const queuePartial = buildFiscalBillingQueue({
    orders: [MIXED_ORDER],
    serviceOrders: [],
    fiscalHistory: historyWithCanceledNfe,
    financialEntries: SAMPLE_FINANCIAL,
    customers: SAMPLE_CUSTOMERS,
    todayIso: '2026-03-07',
  });
  assert.equal(queuePartial[0].nfePending, true);
  assert.equal(queuePartial[0].nfsePending, false);
  assert.equal(queuePartial[0].isFullyBilled, false);

  const historyBothAuthorized: StoredFiscalHistoryEntry[] = [
    ...historyWithCanceledNfe,
    {
      ref: 'NFE-100-NEW',
      entityType: 'order',
      entityId: 'ORD-100',
      entityLabel: '#PED-0100',
      kind: 'nfe',
      mode: 'simulacao_sandbox',
      status: 'autorizado',
      statusSefaz: '100',
      mensagemSefaz: 'Autorizada',
      numero: '102',
      serie: '1',
      dataEmissao: '2026-03-06',
      valorTotal: 780,
      updatedAt: '2026-03-06T10:00:00.000Z',
    },
  ];

  const queueDone = buildFiscalBillingQueue({
    orders: [MIXED_ORDER],
    serviceOrders: [],
    fiscalHistory: historyBothAuthorized,
    financialEntries: SAMPLE_FINANCIAL,
    customers: SAMPLE_CUSTOMERS,
    todayIso: '2026-03-07',
  });
  assert.equal(queueDone[0].nfePending, false);
  assert.equal(queueDone[0].nfsePending, false);
  assert.equal(queueDone[0].isFullyBilled, true);
});

test('findLinkedOpenReceivablesForFiscalEntry e buildCanceledReceivablesForFiscalNote localizam e cancelam apenas títulos em aberto', () => {
  const note: StoredFiscalHistoryEntry = {
    ref: 'NFE-100',
    entityType: 'order',
    entityId: 'ORD-100',
    entityLabel: '#PED-0100',
    kind: 'nfe',
    mode: 'producao',
    status: 'autorizado',
    statusSefaz: '100',
    mensagemSefaz: 'Autorizado',
    numero: '102',
    serie: '1',
    dataEmissao: '2026-03-05',
    valorTotal: 780,
    updatedAt: '2026-03-05T15:00:00.000Z',
  };

  const openLinked = findLinkedOpenReceivablesForFiscalEntry(
    note,
    SAMPLE_FINANCIAL
  );
  assert.equal(openLinked.length, 2, 'Deve retornar apenas FIN-1 (pending) e FIN-2 (partial), ignorando FIN-4 (paid)');
  assert.deepEqual(
    openLinked.map((e) => e.id),
    ['FIN-1', 'FIN-2']
  );

  const canceled = buildCanceledReceivablesForFiscalNote(
    openLinked,
    note,
    'Desistência da compra pelo cliente',
    '2026-03-07T12:00:00.000Z'
  );
  assert.equal(canceled.length, 2);
  for (const item of canceled) {
    assert.equal(item.status, 'canceled');
    assert.equal(item.paidAmount, 0);
    assert.equal(item.paidDate, undefined);
    assert.match(item.notes || '', /NFE Nº 102/);
  }
});

test('buildCollectionLadderItems classifica atraso, monta link seguro wa.me e anexa NF-e autorizada', () => {
  const authorizedNote: StoredFiscalHistoryEntry = {
    ref: 'NFE-100',
    entityType: 'order',
    entityId: 'ORD-100',
    entityLabel: '#PED-0100',
    kind: 'nfe',
    mode: 'producao',
    status: 'autorizado',
    statusSefaz: '100',
    mensagemSefaz: 'Autorizada',
    numero: '102',
    serie: '1',
    dataEmissao: '2026-03-05',
    valorTotal: 780,
    updatedAt: '2026-03-05T15:00:00.000Z',
  };

  const { items, summary } = buildCollectionLadderItems({
    financialEntries: SAMPLE_FINANCIAL,
    customers: SAMPLE_CUSTOMERS,
    orders: [MIXED_ORDER],
    serviceOrders: [MIXED_OS],
    fiscalHistory: [authorizedNote],
    fiscalConfig: DEFAULT_FISCAL_CONFIG,
    todayIso: '2026-03-07',
  });

  assert.equal(items.length, 3);
  assert.equal(items[0].entry.id, 'FIN-1', 'Mais atrasado deve vir primeiro');
  assert.equal(items[0].bucket, 'overdue_8_30');
  assert.equal(items[0].daysFromDue, 15);
  assert.equal(items[0].linkedFiscalNoteLabel, 'NFE Nº 102');
  assert.ok(items[0].whatsappUrl?.startsWith('https://wa.me/5571999887766?text='));
  assert.match(items[0].whatsappMessage, /NFE Nº 102/);

  assert.equal(items[1].entry.id, 'FIN-2');
  assert.equal(items[1].bucket, 'due_today');
  assert.equal(items[1].remainingAmount, 500);

  assert.equal(items[2].entry.id, 'FIN-3');
  assert.equal(items[2].bucket, 'due_soon_7');
  assert.ok(items[2].whatsappUrl?.startsWith('https://wa.me/5571988112233?text='));

  assert.equal(summary.totalOpenCount, 3);
  assert.equal(summary.totalOpenAmount, 2030);
  assert.equal(summary.overdueCount, 1);
  assert.equal(summary.overdueAmount, 630);
  assert.equal(summary.dueTodayCount, 1);
  assert.equal(summary.dueTodayAmount, 500);
  assert.equal(summary.dueSoonCount, 1);
  assert.equal(summary.dueSoonAmount, 900);
  assert.equal(summary.delinquencyRatePercent, 31);
});

test('generateFiscalLedgerCsv exporta CSV delimitado por ponto-e-vírgula para contabilidade', () => {
  const csv = generateFiscalLedgerCsv([
    {
      ref: 'NFE-100',
      entityType: 'order',
      entityId: 'ORD-100',
      entityLabel: '#PED-0100',
      customerName: 'Transportadora Atlântico',
      customerDocument: '12.345.678/0001-90',
      kind: 'nfe',
      mode: 'producao',
      status: 'autorizado',
      statusSefaz: '100',
      mensagemSefaz: 'Autorizada',
      numero: '102',
      serie: '1',
      chaveAcesso: '29260356994803000163550010000001021000001021',
      protocolo: '129260000123456',
      dataEmissao: '2026-03-05',
      valorTotal: 780.5,
      corrections: [
        {
          numero: 1,
          correcao: 'Ajuste de placa do veículo nas observações',
          dataEvento: '2026-03-06T10:00:00.000Z',
        },
      ],
      updatedAt: '2026-03-06T10:00:00.000Z',
    },
  ]);

  const lines = csv.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Data Emissao;Tipo;Numero;/);
  assert.match(lines[1], /05\/03\/2026;NFE;102;1;autorizado;producao;#PED-0100;Transportadora Atlântico;12\.345\.678\/0001-90;780,50;/);
  assert.match(lines[1], /;1;;NFE-100$/);
});

test('Validação SEFAZ e SandboxEmissionStore suportam Cancelamento e CC-e com proteções', () => {
  assert.equal(validateFiscalCancelJustification('curto').ok, false);
  assert.equal(
    validateFiscalCancelJustification('Desistência confirmada pelo cliente.').ok,
    true
  );
  assert.equal(validateNfeCorrectionText('abc').ok, false);
  assert.equal(
    validateNfeCorrectionText('Onde se lê placa AAA1111 leia-se AAA1B11.').ok,
    true
  );

  const store = createSandboxEmissionStore();
  const emitted = store.emitNfe({
    ref: 'NFE-SBX-1',
    orderId: 'ORD-SBX-1',
    protocol: '#PED-999',
    naturezaOperacao: 'VENDA DE MERCADORIA',
    customer: {
      name: 'Transportadora Atlântico LTDA',
      document: '56.994.803/0001-63',
      address: 'Av. Paralela, 1000',
      neighborhood: 'Patamares',
      city: 'Salvador',
      uf: 'BA',
      zipCode: '41680-000',
    },
    items: [
      {
        sku: 'TDT-0001',
        description: 'Mangueira Hidráulica R2',
        quantity: 2,
        unitPrice: 250,
        unit: 'UN',
        ncm: '40092290',
        cfop: '5102',
        csosn: '102',
        icmsOrigem: '0',
      },
    ],
    fiscalConfig: DEFAULT_FISCAL_CONFIG,
  });
  assert.equal(emitted.ok, true);
  assert.equal(emitted.status, 'autorizado');

  const cceRes = store.cartaCorrecao(
    'NFE-SBX-1',
    'Onde se lê placa AAA1111, leia-se placa AAA1B11.'
  );
  assert.ok(cceRes);
  assert.equal(cceRes.ok, true);
  assert.equal(cceRes.numeroCartaCorrecao, 1);

  const cancelRes = store.cancel(
    'NFE-SBX-1',
    'Cancelamento solicitado pelo comprador no prazo legal.'
  );
  assert.ok(cancelRes);
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.status, 'cancelado');

  // CC-e deve ser bloqueada em nota já cancelada
  const cceAfterCancel = store.cartaCorrecao(
    'NFE-SBX-1',
    'Tentativa de corrigir nota que já foi cancelada.'
  );
  assert.ok(cceAfterCancel);
  assert.equal(cceAfterCancel.ok, false);
});

test('RBAC libera Central Fiscal apenas para proprietario, gerente e financeiro', () => {
  assert.equal(canAccessTab('proprietario', 'fiscal'), true);
  assert.equal(canAccessTab('gerente', 'fiscal'), true);
  assert.equal(canAccessTab('financeiro', 'fiscal'), true);
  assert.equal(canAccessTab('vendedor', 'fiscal'), false);
  assert.equal(canAccessTab('estoquista', 'fiscal'), false);
  assert.equal(canAccessTab('mecanico', 'fiscal'), false);
  assert.equal(canAccessTab('licitacoes', 'fiscal'), false);
});
