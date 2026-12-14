import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Order, Product } from './erpLogic';
import type { PublicBidItem } from './biddingModule';
import type { PurchaseInvoiceRecord } from './nfeXmlImporter';
import type { ServiceOrderRecord } from './serviceOrderModule';
import {
  buildBatchOverdueSettlementEntries,
  buildReceivablesFromOrder,
  computePendingFinancialSyncBatch,
  getOrderEffectiveFinalTotal,
  planBidFinancialSync,
  planOrderFinancialSync,
  planPurchaseInvoiceFinancialSync,
  planServiceOrderFinancialSync,
  toFirestoreFinancialEntryPayload,
  type FinancialEntry,
} from './financialModule';
import {
  computeAbcProducts,
  computeCustomerRanking,
  computeManagementDre,
  computeMonthlyProfitSeries,
  generateManagementReportCsv,
  resolveReportDateRange,
} from './reportsModule';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-001',
    canonicalId: 'SOL-001',
    protocol: 'ORC-2026-0001',
    createdAt: '01/12/2026 10:00',
    createdAtMs: Date.UTC(2026, 11, 1, 13, 0, 0),
    customerName: 'Transportadora Teste Ltda',
    customerPhone: '11999998888',
    cityState: 'São Paulo/SP',
    vehicleInfo: 'Scania R450',
    itemsCount: 1,
    items: [
      {
        lineId: 'l1',
        sku: 'MANG-01',
        name: 'Mangueira Hidráulica 1/2',
        quantity: 2,
        unitPrice: 50,
        unitCost: 25,
        itemType: 'part',
      },
    ],
    status: 'Venda Concluída',
    canonicalStatus: 'venda_concluida',
    finalTotal: 100,
    invoicePaymentType: 'PIX',
    paymentInstallments: 1,
    ...overrides,
  };
}

function makeBid(overrides: Partial<PublicBidItem> = {}): PublicBidItem {
  return {
    id: 'LIC-001',
    processNumber: 'PE-010/2026',
    modality: 'pregao_eletronico',
    agencyName: 'Prefeitura Municipal de Modelo',
    objectSummary: 'Fornecimento de mangueiras e filtros pesados',
    status: 'proposta_enviada',
    proposalValidityDays: 60,
    commitmentDate: '2026-12-10',
    paymentForecastDate: '2027-01-09',
    items: [
      {
        id: 'bi-1',
        itemNumber: '1',
        itemType: 'part',
        description: 'Mangueira 1/2',
        unit: 'MT',
        quantity: 10.5,
        costUnitPrice: 20,
        referenceUnitPrice: 40,
        bidUnitPrice: 30,
      },
    ],
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    ...overrides,
  };
}

function makeInvoice(
  overrides: Partial<PurchaseInvoiceRecord> = {}
): PurchaseInvoiceRecord {
  return {
    id: 'NFE-12345',
    accessKey: '35261200000000000000550010000123451000012345',
    invoiceNumber: '12345',
    series: '1',
    issueDate: '2026-12-10',
    issueMonth: '2026-12',
    supplierName: 'Distribuidora Hidráulica Brasil',
    supplierCnpj: '12.345.678/0001-90',
    productsTotal: 1540.75,
    totalAmount: 1540.75,
    freightTotal: 0,
    taxesAndOtherTotal: 0,
    discountTotal: 0,
    itemsCount: 3,
    linkedItemsCount: 2,
    createdItemsCount: 1,
    ignoredItemsCount: 0,
    totalStockAdded: 3,
    importedByUid: 'admin-test',
    importedAt: '2026-12-10T12:00:00.000Z',
    items: [],
    ...overrides,
  };
}

function makeServiceOrder(
  overrides: Partial<ServiceOrderRecord> = {}
): ServiceOrderRecord {
  return {
    id: 'OS-0001',
    osNumber: 'OS-0001',
    status: 'entregue',
    customerName: 'João Mecânica',
    vehicleModel: 'Volvo FH 540',
    vehiclePlate: 'ABC1D23',
    reportedDefect: 'Vazamento na linha hidráulica',
    warrantyDays: 90,
    entryDate: '2026-12-08',
    completedDate: '2026-12-10',
    items: [
      {
        id: 'os-l1',
        itemType: 'part',
        description: 'Mangueira R2AT',
        quantity: 1.5,
        unitPrice: 120,
        unitCost: 60,
      },
      {
        id: 'os-l2',
        itemType: 'service',
        description: 'Prensagem e montagem',
        quantity: 1,
        unitPrice: 80,
      },
    ],
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-10T16:00:00.000Z',
    ...overrides,
  };
}

describe('Etapa 3 — Sincronização Financeira Automática & Consistência de Relatórios', () => {
  it('Pedido concluído à vista (PIX) cria título quitado; parcelado 3x divide centavos exatos; cancelamento estorna sem paidDate', () => {
    const pixOrder = makeOrder({
      finalTotal: 250.5,
      invoicePaymentType: 'PIX',
      paymentInstallments: 1,
    });
    const pixPlan = planOrderFinancialSync({
      order: pixOrder,
      action: 'status_changed',
      targetStatus: 'venda_concluida',
      existingEntries: [],
      saleDateIso: '2026-12-12',
    });
    assert.equal(pixPlan.upsert.length, 1);
    assert.equal(pixPlan.cancel.length, 0);
    assert.equal(pixPlan.upsert[0].status, 'paid');
    assert.equal(pixPlan.upsert[0].amount, 250.5);
    assert.equal(pixPlan.upsert[0].paidAmount, 250.5);
    assert.equal(pixPlan.upsert[0].issueDate, '2026-12-12');
    assert.equal(pixPlan.upsert[0].paidDate, '2026-12-12');

    const parcelOrder = makeOrder({
      id: 'ord-002',
      canonicalId: 'SOL-002',
      protocol: 'ORC-2026-0002',
      finalTotal: 100,
      invoicePaymentType: 'Boleto Bancário',
      paymentInstallments: 3,
    });
    const parcelPlan = planOrderFinancialSync({
      order: parcelOrder,
      action: 'status_changed',
      targetStatus: 'venda_concluida',
      existingEntries: [],
      saleDateIso: '2026-12-12',
    });
    assert.equal(parcelPlan.upsert.length, 3);
    assert.deepEqual(
      parcelPlan.upsert.map((e) => e.amount),
      [33.34, 33.33, 33.33]
    );
    assert.ok(parcelPlan.upsert.every((e) => e.status === 'pending'));

    // Cancelar o pedido cancela automaticamente todas as 3 parcelas com paidAmount=0 e sem paidDate
    const cancelPlan = planOrderFinancialSync({
      order: parcelOrder,
      action: 'status_changed',
      targetStatus: 'cancelado',
      existingEntries: parcelPlan.upsert,
      reason: 'Cliente desistiu',
    });
    assert.equal(cancelPlan.upsert.length, 0);
    assert.equal(cancelPlan.cancel.length, 3);
    for (const canceled of cancelPlan.cancel) {
      assert.equal(canceled.status, 'canceled');
      assert.equal(canceled.paidAmount, 0);
      assert.equal(canceled.paidDate, undefined);
      const fsPayload = toFirestoreFinancialEntryPayload(canceled);
      assert.equal('paidDate' in fsPayload, false);
    }

    // Re-concluir o mesmo pedido reativa os títulos sem duplicar IDs
    const reopenPlan = planOrderFinancialSync({
      order: parcelOrder,
      action: 'status_changed',
      targetStatus: 'venda_concluida',
      existingEntries: cancelPlan.cancel,
      saleDateIso: '2026-12-13',
    });
    assert.equal(reopenPlan.upsert.length, 3);
    assert.deepEqual(
      reopenPlan.upsert.map((e) => e.id),
      parcelPlan.upsert.map((e) => e.id)
    );
    assert.ok(reopenPlan.upsert.every((e) => e.status === 'pending'));
  });

  it('Fallback de finalTotal e detecção de categoria de origem (Oficina e Licitação)', () => {
    const orderMissingTotal = makeOrder({
      finalTotal: 0,
      notes: 'ORIGEM OFICINA: OS-0009',
      items: [
        {
          lineId: 'l1',
          sku: 'MANG-01',
          name: 'Mangueira',
          quantity: 1.5,
          unitPrice: 40,
          itemType: 'part',
        },
        {
          lineId: 'l2',
          sku: 'MANG-02',
          name: 'Conexão',
          quantity: 0.5,
          unitPrice: 80,
          itemType: 'part',
        },
      ],
    });
    assert.equal(getOrderEffectiveFinalTotal(orderMissingTotal), 100);
    const entries = buildReceivablesFromOrder(orderMissingTotal, {
      saleDateIso: '2026-12-12',
    });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].amount, 100);
    assert.equal(entries[0].category, 'ordem_servico');
  });

  it('NF-e XML importada gera Conta a Pagar automaticamente e exclusão cancela o título', () => {
    const invoice = makeInvoice();
    const importPlan = planPurchaseInvoiceFinancialSync({
      invoice,
      action: 'imported',
      existingEntries: [],
    });
    assert.equal(importPlan.upsert.length, 1);
    assert.equal(importPlan.upsert[0].type, 'payable');
    assert.equal(importPlan.upsert[0].category, 'compra_mercadoria');
    assert.equal(importPlan.upsert[0].amount, 1540.75);
    assert.equal(importPlan.upsert[0].status, 'pending');

    // Segunda importação com título ativo é no-op
    const duplicatePlan = planPurchaseInvoiceFinancialSync({
      invoice,
      action: 'imported',
      existingEntries: importPlan.upsert,
    });
    assert.equal(duplicatePlan.upsert.length, 0);
    assert.equal(duplicatePlan.cancel.length, 0);

    // Exclusão da NF-e cancela a Conta a Pagar vinculada
    const deletePlan = planPurchaseInvoiceFinancialSync({
      invoice,
      action: 'deleted',
      existingEntries: importPlan.upsert,
    });
    assert.equal(deletePlan.cancel.length, 1);
    assert.equal(deletePlan.cancel[0].status, 'canceled');
  });

  it('Licitação sincroniza em empenhado -> edição -> pago_concluido e impede dupla contagem ao vincular pedido', () => {
    const bidDraft = makeBid({ status: 'proposta_enviada' });
    const planPre = planBidFinancialSync({
      bid: bidDraft,
      action: 'saved',
      existingEntries: [],
    });
    assert.equal(planPre.upsert.length, 0);

    // Empenhado: 10.5 * 30 = R$ 315,00
    const bidEmpenhado = { ...bidDraft, status: 'empenhado' as const };
    const planEmp = planBidFinancialSync({
      bid: bidEmpenhado,
      action: 'saved',
      existingEntries: [],
    });
    assert.equal(planEmp.upsert.length, 1);
    assert.equal(planEmp.upsert[0].amount, 315);
    assert.equal(planEmp.upsert[0].status, 'pending');

    // Edição do preço enquanto em aberto atualiza o título existente
    const bidEdited: PublicBidItem = {
      ...bidEmpenhado,
      items: [{ ...bidEmpenhado.items[0], bidUnitPrice: 40 }],
    };
    const planEdited = planBidFinancialSync({
      bid: bidEdited,
      action: 'saved',
      existingEntries: planEmp.upsert,
    });
    assert.equal(planEdited.upsert.length, 1);
    assert.equal(planEdited.upsert[0].amount, 420);

    // Vincular a um pedido cancela o título aberto da licitação para não duplicar receita
    const planLinked = planBidFinancialSync({
      bid: { ...bidEdited, linkedOrderId: 'ORC-2026-0099' },
      action: 'linked_to_order',
      linkedOrderProtocol: 'ORC-2026-0099',
      existingEntries: planEdited.upsert,
    });
    assert.equal(planLinked.cancel.length, 1);
    assert.equal(planLinked.cancel[0].status, 'canceled');

    // Cenário alternativo: licitação quitada (pago_concluido) -> pedido vinculado NÃO duplica receita
    const bidPaid: PublicBidItem = { ...bidEdited, status: 'pago_concluido' };
    const planPaid = planBidFinancialSync({
      bid: bidPaid,
      action: 'saved',
      existingEntries: planEdited.upsert,
    });
    assert.equal(planPaid.upsert.length, 1);
    assert.equal(planPaid.upsert[0].status, 'paid');
    assert.equal(planPaid.upsert[0].paidAmount, 420);

    const linkedOrder = makeOrder({
      protocol: 'ORC-2026-0099',
      finalTotal: 420,
      notes: 'ORIGEM LICITAÇÃO: PE-010/2026',
    });
    const orderSyncWithPaidBid = planOrderFinancialSync({
      order: linkedOrder,
      action: 'status_changed',
      targetStatus: 'venda_concluida',
      existingEntries: planPaid.upsert,
      linkedBids: [{ ...bidPaid, linkedOrderId: 'ORC-2026-0099' }],
    });
    assert.equal(orderSyncWithPaidBid.upsert.length, 0);
    assert.equal(orderSyncWithPaidBid.cancel.length, 0);
  });

  it('Ordem de Serviço entregue sincroniza automaticamente e evita duplicidade ao virar pedido', () => {
    const os = makeServiceOrder(); // 1.5 * 120 + 80 = R$ 260,00
    const osPlan = planServiceOrderFinancialSync({
      os,
      action: 'saved',
      existingEntries: [],
    });
    assert.equal(osPlan.upsert.length, 1);
    assert.equal(osPlan.upsert[0].sourceType, 'service_order');
    assert.equal(osPlan.upsert[0].category, 'ordem_servico');
    assert.equal(osPlan.upsert[0].amount, 260);

    // Vinculada a pedido -> cancela título aberto da OS
    const linkedPlan = planServiceOrderFinancialSync({
      os: { ...os, linkedOrderId: 'ORC-2026-0100' },
      action: 'linked_to_order',
      linkedOrderProtocol: 'ORC-2026-0100',
      existingEntries: osPlan.upsert,
    });
    assert.equal(linkedPlan.cancel.length, 1);
    assert.equal(linkedPlan.cancel[0].status, 'canceled');

    // Batch de reconciliação legada também detecta OS entregue sem título ativo
    const batch = computePendingFinancialSyncBatch({
      orders: [],
      purchaseInvoices: [],
      bids: [],
      serviceOrders: [os],
      existingEntries: [],
    });
    assert.equal(batch.length, 1);
    assert.equal(batch[0].sourceType, 'service_order');
    assert.equal(batch[0].amount, 260);
  });

  it('Relatórios DRE, Lucro Mensal, Curva ABC e Ranking preservam quantidades decimais (0,5 e 1,5) e fallback de total', () => {
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const products: Product[] = [
      {
        id: 'p1',
        sku: 'MANG-R2',
        name: 'Mangueira R2 1/2',
        oem: 'OEM-MANG-R2',
        category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
        system: 'Mangueiras e Conexões',
        brand: 'Parker',
        application: 'Hidráulica',
        referencePrice: 100,
        costPrice: 40,
        stock: 50,
        demo: false,
        vehicleModel: 'Scania R450',
        vehicleYear: '2022',
      },
    ];

    const decimalOrder = makeOrder({
      createdAtMs: now.getTime(),
      finalTotal: 0, // força fallback de cálculo exato
      items: [
        {
          lineId: 'l-dec-1',
          sku: 'MANG-R2',
          name: 'Mangueira R2 1/2',
          quantity: 0.5, // antes era arredondado para 1!
          unitPrice: 100,
          unitCost: 40,
          itemType: 'part',
          catalogProductId: 'p1',
        },
        {
          lineId: 'l-dec-2',
          sku: 'MANG-R2',
          name: 'Mangueira R2 1/2',
          quantity: 1.5,
          unitPrice: 100,
          unitCost: 40,
          itemType: 'part',
          catalogProductId: 'p1',
        },
      ],
    });

    const dre = computeManagementDre({
      orders: [decimalOrder],
      products,
      purchaseInvoices: [],
      financialEntries: [] as FinancialEntry[],
      dateRange: { startDate: '', endDate: '' },
    });
    // Total = (0.5 + 1.5) * 100 = 200; CMV = (0.5 + 1.5) * 40 = 80; Lucro Bruto = 120
    assert.equal(dre.grossRevenue, 200);
    assert.equal(dre.estimatedCogs, 80);
    assert.equal(dre.grossProfit, 120);

    const abc = computeAbcProducts({
      orders: [decimalOrder],
      products,
      dateRange: { startDate: '', endDate: '' },
    });
    assert.equal(abc.length, 1);
    assert.equal(abc[0].quantitySold, 2);
    assert.equal(abc[0].revenue, 200);
    assert.equal(abc[0].estimatedCost, 80);

    // Testa item individual com quantidade fracionada 0,5 isolada
    const halfOrder = makeOrder({
      id: 'ord-half',
      canonicalId: 'SOL-HALF',
      createdAtMs: now.getTime(),
      finalTotal: 50,
      items: [
        {
          lineId: 'l-half',
          sku: 'MANG-R2',
          name: 'Mangueira R2 1/2',
          quantity: 0.5,
          unitPrice: 100,
          unitCost: 40,
          itemType: 'part',
          catalogProductId: 'p1',
        },
      ],
    });
    const abcHalf = computeAbcProducts({
      orders: [halfOrder],
      products,
      dateRange: { startDate: '', endDate: '' },
    });
    assert.equal(abcHalf[0].quantitySold, 0.5);
    assert.equal(abcHalf[0].revenue, 50);
    assert.equal(abcHalf[0].estimatedCost, 20);

    const csv = generateManagementReportCsv({
      dre,
      abcRows: abcHalf,
      periodLabel: todayIso,
    });
    assert.ok(csv.includes('"0,5"'));

    const monthly = computeMonthlyProfitSeries([halfOrder], products, 6);
    const currentBucket = monthly[monthly.length - 1];
    assert.equal(currentBucket.receita, 50);
    assert.equal(currentBucket.custo, 20);
    assert.equal(currentBucket.lucroBruto, 30);

    const ranking = computeCustomerRanking({
      orders: [decimalOrder],
      dateRange: { startDate: '', endDate: '' },
    });
    assert.equal(ranking[0].totalRevenue, 200);
  });

  it('computePendingFinancialSyncBatch gera todas as parcelas de NF-e parcelada e reconhece linkedOrderId normalizado (# / ord-from-)', () => {
    const parcelledInvoice = makeInvoice({
      id: 'NFE-PARC-3X',
      invoiceNumber: '7777',
      totalAmount: 900,
      installments: [
        { number: '001', dueDate: '2026-12-20', amount: 300 },
        { number: '002', dueDate: '2027-01-20', amount: 300 },
        { number: '003', dueDate: '2027-02-20', amount: 300 },
      ],
    });

    const paidBidBase = makeBid({
      id: 'BID-NORM-1',
      status: 'pago_concluido',
    });
    const paidBidEntry = planBidFinancialSync({
      bid: paidBidBase,
      action: 'saved',
      existingEntries: [],
    }).upsert[0];
    assert.equal(paidBidEntry.status, 'paid');

    const paidBid: PublicBidItem = {
      ...paidBidBase,
      linkedOrderId: '#orc-2026-0099', // prefixo # e minúsculas propositais
    };

    const linkedOrder = makeOrder({
      id: 'ord-from-SOL-099',
      canonicalId: 'SOL-099',
      protocol: 'ORC-2026-0099',
      finalTotal: 315,
    });

    // planOrderFinancialSync também não deve duplicar receita quando linkedOrderId tem # ou caixa diferente
    const syncPlan = planOrderFinancialSync({
      order: linkedOrder,
      action: 'status_changed',
      targetStatus: 'venda_concluida',
      existingEntries: [paidBidEntry],
      linkedBids: [paidBid],
    });
    assert.equal(syncPlan.upsert.length, 0);

    // Batch pendente deve criar as 3 parcelas da NF-e e pular o pedido da licitação já quitada
    const batch = computePendingFinancialSyncBatch({
      orders: [linkedOrder],
      purchaseInvoices: [parcelledInvoice],
      bids: [paidBid],
      serviceOrders: [],
      existingEntries: [paidBidEntry],
    });
    assert.equal(batch.length, 3);
    assert.deepEqual(
      batch.map((e) => [e.installmentNumber, e.installmentTotal, e.dueDate, e.amount]),
      [
        [1, 3, '2026-12-20', 300],
        [2, 3, '2027-01-20', 300],
        [3, 3, '2027-02-20', 300],
      ]
    );
  });

  it('resolveReportDateRange mantém datas locais consistentes em horários noturnos (sem drift UTC)', () => {
    const lateEvening = new Date(2026, 11, 13, 23, 45, 0); // 13/12/2026 23:45 local
    const r30 = resolveReportDateRange('last_30_days', undefined, lateEvening);
    assert.equal(r30.endDate, '2026-12-13');
    assert.equal(r30.startDate, '2026-11-14');

    const r90 = resolveReportDateRange('last_90_days', undefined, lateEvening);
    assert.equal(r90.endDate, '2026-12-13');
    assert.equal(r90.startDate, '2026-09-15');
  });

  it('buildBatchOverdueSettlementEntries dá baixa em lote em NF-es vencidas sem ressuscitar no Sincronizar ERP', () => {
    const overdueNfeInvoice = makeInvoice({
      id: 'NFE-OLD-STOCK',
      invoiceNumber: '9001',
      issueDate: '2026-05-01',
      totalAmount: 1200,
      installments: [
        { number: '001', dueDate: '2026-06-01', amount: 600 },
        { number: '002', dueDate: '2026-07-01', amount: 600 },
      ],
    });
    const nfePayables = planPurchaseInvoiceFinancialSync({
      invoice: overdueNfeInvoice,
      action: 'imported',
      existingEntries: [],
    }).upsert;
    assert.equal(nfePayables.length, 2);

    const otherOverdueManual: FinancialEntry = {
      id: 'FIN-MAN-OLD',
      type: 'payable',
      status: 'pending',
      category: 'despesa_fixa',
      description: 'Aluguel antigo',
      counterpartyName: 'Imobiliária',
      issueDate: '2026-10-01',
      dueDate: '2026-11-01',
      amount: 500,
      paidAmount: 0,
      sourceType: 'manual',
      createdAt: '2026-10-01T10:00:00.000Z',
      updatedAt: '2026-10-01T10:00:00.000Z',
    };

    const allEntries = [...nfePayables, otherOverdueManual];

    // 1) Modo carga de estoque: cancela somente NF-es vencidas sem afetar o caixa nem a despesa manual
    const canceledNfes = buildBatchOverdueSettlementEntries(allEntries, {
      scope: 'purchase_invoices',
      action: 'cancel_stock_only',
      todayIso: '2026-12-13',
    });
    assert.equal(canceledNfes.length, 2);
    for (const item of canceledNfes) {
      assert.equal(item.status, 'canceled');
      assert.equal(item.paidAmount, 0);
      assert.equal(item.paidDate, undefined);
      const fsPayload = toFirestoreFinancialEntryPayload(item);
      assert.equal('paidDate' in fsPayload, false);
    }

    // Sincronizar ERP NÃO deve ressuscitar as NF-es canceladas de carga de estoque
    const pendingAfterCancel = computePendingFinancialSyncBatch({
      orders: [],
      purchaseInvoices: [overdueNfeInvoice],
      bids: [],
      serviceOrders: [],
      existingEntries: [...canceledNfes, otherOverdueManual],
    });
    assert.equal(pendingAfterCancel.length, 0);

    // 2) Modo quitar todas as vencidas: quita inclusive o título manual vencido
    const settledAll = buildBatchOverdueSettlementEntries(allEntries, {
      scope: 'all_overdue',
      action: 'settle_paid',
      settleDateIso: '2026-12-13',
      paymentMethod: 'PIX',
      todayIso: '2026-12-13',
    });
    assert.equal(settledAll.length, 3);
    for (const item of settledAll) {
      assert.equal(item.status, 'paid');
      assert.equal(item.paidAmount, item.amount);
      assert.equal(item.paidDate, '2026-12-13');
    }
  });
});

