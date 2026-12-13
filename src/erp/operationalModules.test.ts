import test from 'node:test';
import assert from 'node:assert/strict';
import type { Order, Product } from './erpLogic';
import type { PublicBidItem } from './biddingModule';
import type { PurchaseInvoiceRecord } from './nfeXmlImporter';
import {
  buildPayableFromPurchaseInvoice,
  buildReceivableFromBid,
  buildReceivablesFromOrder,
  computeFinancialSummary,
  computeMonthlyCashFlowSeries,
  computePendingFinancialSyncBatch,
  generateFinancialCsv,
  isFinancialEntryOverdue,
  normalizeFirestoreFinancialEntry,
  toFirestoreFinancialEntryPayload,
  validateFinancialEntryDraft,
  type FinancialEntry,
} from './financialModule';
import {
  computeAbcProducts,
  computeBidProfitability,
  computeCustomerRanking,
  computeManagementDre,
  computeMonthlyProfitSeries,
  generateManagementReportCsv,
  resolveReportDateRange,
} from './reportsModule';
import {
  calculateServiceOrderFinancials,
  enrichServiceOrderDetails,
  generateNextOsNumber,
  isOpenWorkshopStatus,
  normalizeFirestoreServiceOrder,
  toFirestoreServiceOrderPayload,
  validateServiceOrderDraft,
  type ServiceOrderRecord,
} from './serviceOrderModule';
import { buildServiceOrderPdfModel } from './serviceOrderPdfGenerator';
import { DEFAULT_COMPANY_PROFILE } from './serviceCatalog';

function makeOrder(partial: Partial<Order>): Order {
  return {
    id: 'ORD-1',
    canonicalId: 'ORD-1',
    protocol: '#COT-0001',
    customerName: 'Transportadora Alfa LTDA',
    customerPhone: '11999998888',
    customerDocument: '12.345.678/0001-99',
    cityState: 'São Paulo / SP',
    vehicleInfo: 'Mercedes Atego 2426',
    itemsCount: 1,
    status: 'Venda Concluída',
    canonicalStatus: 'venda_concluida',
    createdAt: '10/12/2026',
    createdAtMs: Date.UTC(2026, 11, 10, 12, 0, 0),
    finalTotal: 1000,
    items: [],
    ...partial,
  };
}

function makeProduct(partial: Partial<Product>): Product {
  return {
    id: 'PROD-1',
    sku: 'FLT-001',
    name: 'Filtro de Óleo Motor Diesel',
    oem: 'OEM-123',
    category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
    system: 'Componentes de Motor',
    application: 'Mercedes Atego',
    stock: 15,
    demo: false,
    costPrice: 50,
    referencePrice: 100,
    vehicleModel: 'Atego',
    vehicleYear: '2020',
    ...partial,
  };
}

test('Financeiro: divide parcelas em centavos exatos e evita duplicidade na sincronização ERP', () => {
  const order = makeOrder({
    id: 'ORD-PARCELADO',
    canonicalId: 'ORD-PARCELADO',
    protocol: '#COT-0050',
    finalTotal: 100,
    paymentInstallments: 3,
    invoicePaymentType: 'Cartão de Crédito',
  });

  const recs = buildReceivablesFromOrder(order);
  assert.equal(recs.length, 3);
  assert.equal(recs[0].amount, 33.34);
  assert.equal(recs[1].amount, 33.33);
  assert.equal(recs[2].amount, 33.33);
  assert.equal(recs[0].status, 'pending');

  const pixOrder = makeOrder({
    id: 'ORD-PIX',
    canonicalId: 'ORD-PIX',
    protocol: '#COT-0051',
    finalTotal: 250,
    paymentInstallments: 1,
    invoicePaymentType: 'PIX',
  });
  const pixRecs = buildReceivablesFromOrder(pixOrder);
  assert.equal(pixRecs.length, 1);
  assert.equal(pixRecs[0].status, 'paid');
  assert.equal(pixRecs[0].paidAmount, 250);

  const invoice: PurchaseInvoiceRecord = {
    id: 'NFE-100',
    accessKey: '35261212345678000199550010000001001123456789',
    invoiceNumber: '100',
    series: '1',
    issueDate: '2026-12-01',
    issueMonth: '2026-12',
    supplierName: 'Distribuidora Hidráulica Sul',
    supplierCnpj: '98.765.432/0001-10',
    productsTotal: 400,
    freightTotal: 20,
    taxesAndOtherTotal: 0,
    discountTotal: 0,
    totalAmount: 420,
    itemsCount: 2,
    linkedItemsCount: 2,
    createdItemsCount: 0,
    ignoredItemsCount: 0,
    totalStockAdded: 10,
    items: [],
    importedByUid: 'uid-admin',
    importedAt: '2026-12-01T10:00:00.000Z',
  };
  const payable = buildPayableFromPurchaseInvoice(invoice);
  assert.ok(payable);
  assert.equal(payable.type, 'payable');
  assert.equal(payable.amount, 420);

  const bidUnlinked: PublicBidItem = {
    id: 'BID-1',
    processNumber: 'PE 012/2026',
    modality: 'pregao_eletronico',
    status: 'empenhado',
    objectSummary: 'Fornecimento de mangueiras',
    agencyName: 'Prefeitura Municipal Exemplo',
    proposalValidityDays: 60,
    commitmentNumber: 'NE-2026-099',
    commitmentDate: '2026-12-05',
    items: [
      {
        id: 'i1',
        itemNumber: '01',
        itemType: 'part',
        description: 'Mangueira R2AT',
        unit: 'MT',
        quantity: 10,
        referenceUnitPrice: 80,
        costUnitPrice: 40,
        bidUnitPrice: 75,
      },
    ],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z',
  };
  const bidLinked: PublicBidItem = {
    ...bidUnlinked,
    id: 'BID-2',
    processNumber: 'PE 013/2026',
    linkedOrderId: '#COT-0050',
  };

  const recBid = buildReceivableFromBid(bidUnlinked);
  assert.ok(recBid);
  assert.equal(recBid.amount, 750);

  const firstSync = computePendingFinancialSyncBatch({
    orders: [order, pixOrder],
    purchaseInvoices: [invoice],
    bids: [bidUnlinked, bidLinked],
    existingEntries: [],
  });
  // 3 (order) + 1 (pixOrder) + 1 (invoice) + 1 (bidUnlinked) = 6; bidLinked is skipped!
  assert.equal(firstSync.length, 6);

  const secondSync = computePendingFinancialSyncBatch({
    orders: [order, pixOrder],
    purchaseInvoices: [invoice],
    bids: [bidUnlinked, bidLinked],
    existingEntries: firstSync,
  });
  assert.equal(secondSync.length, 0);
});

test('Financeiro: KPIs, vencidos, validação, CSV e roundtrip Firestore', () => {
  const validDraft = validateFinancialEntryDraft({
    type: 'payable',
    category: 'despesa_fixa',
    description: 'Aluguel Galpão Oficina',
    counterpartyName: 'Imobiliária Central',
    issueDate: '2026-12-01',
    dueDate: '2026-12-05',
    amount: 3200,
  });
  assert.equal(validDraft.valid, true);

  const overdueEntry: FinancialEntry = {
    id: 'FIN-1',
    type: 'payable',
    status: 'pending',
    category: 'despesa_fixa',
    description: 'Energia Elétrica',
    counterpartyName: 'Concessionária',
    issueDate: '2026-11-01',
    dueDate: '2026-11-20',
    amount: 800,
    paidAmount: 0,
    sourceType: 'manual',
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
  };
  const paidReceivable: FinancialEntry = {
    id: 'FIN-2',
    type: 'receivable',
    status: 'paid',
    category: 'venda_balcao',
    description: 'Venda Balcão #01',
    counterpartyName: 'Cliente VIP',
    issueDate: '2026-12-02',
    dueDate: '2026-12-02',
    paidDate: '2026-12-02',
    amount: 2000,
    paidAmount: 2000,
    sourceType: 'manual',
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
  };

  assert.equal(isFinancialEntryOverdue(overdueEntry, '2026-12-11'), true);
  assert.equal(isFinancialEntryOverdue(paidReceivable, '2026-12-11'), false);

  const summary = computeFinancialSummary(
    [overdueEntry, paidReceivable],
    '2026-12-11'
  );
  assert.equal(summary.realizedInflow, 2000);
  assert.equal(summary.totalPayableOpen, 800);
  assert.equal(summary.overduePayable, 800);
  assert.equal(summary.overdueCount, 1);
  assert.equal(summary.projectedBalance, 1200);

  const series = computeMonthlyCashFlowSeries([overdueEntry, paidReceivable], 6);
  assert.ok(series.length >= 6);

  const csv = generateFinancialCsv([overdueEntry, paidReceivable]);
  assert.ok(csv.includes('Energia Elétrica'));
  assert.ok(csv.includes('Cliente VIP'));

  const payload = toFirestoreFinancialEntryPayload(paidReceivable);
  const restored = normalizeFirestoreFinancialEntry(
    String(payload.id),
    payload
  );
  assert.ok(restored);
  assert.equal(restored.amount, 2000);
  assert.equal(restored.paidDate, '2026-12-02');
});

test('Relatórios: DRE com fallback de custo do catálogo, Curva ABC, Ranking e Licitações', () => {
  const prodA = makeProduct({ id: 'P-A', sku: 'MANG-01', name: 'Mangueira R2AT', costPrice: 60 });
  const prodB = makeProduct({ id: 'P-B', sku: 'FLT-02', name: 'Filtro Lubrificante', costPrice: 20 });

  const order1 = makeOrder({
    id: 'O1',
    customerName: 'Frota Norte LTDA',
    customerDocument: '11.111.111/0001-11',
    finalTotal: 1500,
    items: [
      {
        sku: 'MANG-01',
        name: 'Mangueira R2AT',
        quantity: 10,
        unitPrice: 120,
        itemType: 'part',
        catalogProductId: 'P-A',
      },
      {
        sku: 'SRV-01',
        name: 'Prensagem e Instalação',
        quantity: 1,
        unitPrice: 300,
        itemType: 'service',
      },
    ],
  });

  const order2 = makeOrder({
    id: 'O2',
    customerName: 'Oficina Sul',
    customerDocument: '22.222.222/0001-22',
    finalTotal: 100,
    items: [
      {
        sku: 'FLT-02',
        name: 'Filtro Lubrificante',
        quantity: 2,
        unitPrice: 50,
        itemType: 'part',
        catalogProductId: 'P-B',
      },
    ],
  });

  const opEx: FinancialEntry = {
    id: 'FIN-OPEX',
    type: 'payable',
    status: 'paid',
    category: 'despesa_fixa',
    description: 'Aluguel',
    counterpartyName: 'Locador',
    issueDate: '2026-12-01',
    dueDate: '2026-12-05',
    paidDate: '2026-12-05',
    amount: 400,
    paidAmount: 400,
    sourceType: 'manual',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  const range = resolveReportDateRange('all_time');
  const dre = computeManagementDre({
    orders: [order1, order2],
    products: [prodA, prodB],
    purchaseInvoices: [],
    financialEntries: [opEx],
    dateRange: range,
  });

  assert.equal(dre.grossRevenue, 1600);
  assert.equal(dre.partsRevenue, 1300);
  assert.equal(dre.servicesRevenue, 300);
  // CMV = 10*60 + 2*20 = 640
  assert.equal(dre.estimatedCogs, 640);
  assert.equal(dre.costCoveragePercent, 100);
  assert.equal(dre.grossProfit, 960);
  assert.equal(dre.operatingExpenses, 400);
  assert.equal(dre.netOperatingResult, 560);

  const abc = computeAbcProducts({
    orders: [order1, order2],
    products: [prodA, prodB],
    dateRange: range,
  });
  assert.equal(abc.length, 3);
  assert.equal(abc[0].sku, 'MANG-01');
  assert.equal(abc[0].abcClass, 'A');

  const ranking = computeCustomerRanking({
    orders: [order1, order2],
    dateRange: range,
  });
  assert.equal(ranking[0].customerName, 'Frota Norte LTDA');
  assert.equal(ranking[0].totalRevenue, 1500);

  const monthly = computeMonthlyProfitSeries([order1, order2], [prodA, prodB], 6);
  assert.equal(monthly.length, 6);

  const bidProf = computeBidProfitability([
    {
      id: 'B1',
      processNumber: 'PE 99/2026',
      modality: 'pregao_eletronico',
      status: 'empenhado',
      objectSummary: 'Peças',
      agencyName: 'Prefeitura',
      proposalValidityDays: 60,
      items: [
        {
          id: '1',
          itemNumber: '01',
          itemType: 'part',
          description: 'Mangueira',
          unit: 'UN',
          quantity: 5,
          referenceUnitPrice: 160,
          costUnitPrice: 100,
          bidUnitPrice: 150,
        },
      ],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ]);
  assert.equal(bidProf[0].profit, 250);

  const csv = generateManagementReportCsv({
    dre,
    abcRows: abc,
    periodLabel: 'Todo o Período',
  });
  assert.ok(csv.includes('RELATÓRIO GERENCIAL'));
  assert.ok(csv.includes('MANG-01'));
});

test('Ordem de Serviço (OS): numeração sequencial, totais com desconto, validação e roundtrip Firestore', () => {
  const sampleOs: ServiceOrderRecord = {
    id: 'OS-0007-ABC',
    osNumber: 'OS-0007',
    status: 'em_execucao',
    customerName: 'Construtora Rocha LTDA',
    customerPhone: '11988887777',
    vehicleModel: 'Escavadeira CAT 320D',
    vehiclePlate: 'FRT-202',
    mechanicName: 'Carlos Silva',
    reportedDefect: 'Estouro na mangueira do cilindro principal',
    technicalDiagnosis: 'Substituída mangueira 4SH + óleo hidráulico',
    warrantyDays: 90,
    entryDate: '2026-12-10',
    promisedDate: '2026-12-12',
    items: [
      {
        id: 'l1',
        itemType: 'part',
        description: 'Mangueira Hidráulica 4SH',
        sku: 'MNG-4SH',
        quantity: 2,
        unitPrice: 280,
        unitCost: 150,
      },
      {
        id: 'l2',
        itemType: 'service',
        description: 'Troca e teste de pressão no pátio',
        sku: 'SRV-HID',
        quantity: 1,
        unitPrice: 240,
      },
    ],
    discountValue: 50,
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
  };

  assert.equal(generateNextOsNumber([]), 'OS-0001');
  assert.equal(generateNextOsNumber([sampleOs]), 'OS-0008');
  assert.equal(isOpenWorkshopStatus('em_execucao'), true);
  assert.equal(isOpenWorkshopStatus('entregue'), false);

  const fin = calculateServiceOrderFinancials(
    sampleOs.items,
    sampleOs.discountValue
  );
  assert.equal(fin.partsSubtotal, 560);
  assert.equal(fin.servicesSubtotal, 240);
  assert.equal(fin.subtotal, 800);
  assert.equal(fin.total, 750);
  assert.equal(fin.estimatedCost, 300);
  assert.equal(fin.estimatedProfit, 450);

  const val = validateServiceOrderDraft({
    customerName: sampleOs.customerName,
    vehicleModel: sampleOs.vehicleModel,
    reportedDefect: sampleOs.reportedDefect,
    entryDate: sampleOs.entryDate,
    warrantyDays: sampleOs.warrantyDays,
  });
  assert.equal(val.valid, true);

  const payload = toFirestoreServiceOrderPayload(sampleOs);
  const restored = normalizeFirestoreServiceOrder(
    String(payload.id),
    payload
  );
  assert.ok(restored);
  assert.equal(restored.osNumber, 'OS-0007');
  assert.equal(restored.items.length, 2);
  assert.equal(restored.discountValue, 50);
});

test('Ordem de Serviço (OS): persiste e enriquece endereço, contato, motor e chassis para o PDF sem sobreposições', () => {
  const legacyOs: ServiceOrderRecord = {
    id: 'OS-0001-IFBA',
    osNumber: 'OS-0001',
    status: 'aberta',
    customerName: 'INSTITUTO FEDERAL DE EDUCACAO, CIENCIA E TECNOLOGIA DA BAHIA',
    customerDocument: '10.764.307/0001-12',
    customerPhone: '(71) 2102-0426',
    vehicleModel: 'NISSAN FRONTIER',
    vehiclePlate: 'OUK8143',
    vehicleYear: '2013/2014',
    mechanicName: 'CLEIDISON',
    reportedDefect: 'VEICULO NÃO PEGA E NÃO FUNCIONA',
    technicalDiagnosis: 'SISTEMA DE ALIMENTAÇÃO DE COMBUSTIVEL',
    warrantyDays: 90,
    entryDate: '2026-12-13',
    promisedDate: '2027-01-10',
    items: [
      {
        id: 'l1',
        itemType: 'part',
        sku: '01',
        description: 'FILTRO ACD FRONTIER 2.5 16V 09 (SOB ENCOMENDA)',
        quantity: 1,
        unitPrice: 99.89,
      },
      {
        id: 'l2',
        itemType: 'service',
        sku: 'SRV-64',
        description: 'SERVIÇO REPARAÇÃO BICO INJETOR',
        quantity: 4,
        unitPrice: 1250,
      },
    ],
    notes: 'REFERENTE A MANUTENÇÃO NO VEÍCULO ACIMA DESCRITO',
    createdAt: '2026-12-13T10:00:00.000Z',
    updatedAt: '2026-12-13T10:00:00.000Z',
  };

  const relatedOrder = makeOrder({
    id: 'COT-0004',
    protocol: '#COT-0004',
    customerName: 'INSTITUTO FEDERAL DE EDUCACAO, CIENCIA E TECNOLOGIA DA BAHIA',
    customerDocument: '10.764.307/0001-12',
    customerContact: 'EDIELSON',
    customerAddress: 'AVENIDA ARAUJO PINHO, 39',
    customerNeighborhood: 'CANELA',
    customerZipCode: '40110-150',
    cityState: 'SALVADOR - BA',
    vehicleModel: 'NISSAN FRONTIER',
    vehicleEngine: '2.5 16V',
    licensePlate: 'OUK8143',
    chassis: '94DVCUD40EJ653973',
  });

  const enriched = enrichServiceOrderDetails(legacyOs, [], [relatedOrder]);
  assert.equal(enriched.customerContact, 'EDIELSON');
  assert.equal(enriched.customerAddress, 'AVENIDA ARAUJO PINHO, 39');
  assert.equal(enriched.customerNeighborhood, 'CANELA');
  assert.equal(enriched.customerZipCode, '40110-150');
  assert.equal(enriched.cityState, 'SALVADOR - BA');
  assert.equal(enriched.vehicleEngine, '2.5 16V');
  assert.equal(enriched.vehicleChassis, '94DVCUD40EJ653973');

  // Round-trip Firestore mantém todos os novos campos
  const payload = toFirestoreServiceOrderPayload(enriched);
  const restored = normalizeFirestoreServiceOrder(String(payload.id), payload);
  assert.ok(restored);
  assert.equal(restored.customerContact, 'EDIELSON');
  assert.equal(restored.customerAddress, 'AVENIDA ARAUJO PINHO, 39');
  assert.equal(restored.customerNeighborhood, 'CANELA');
  assert.equal(restored.customerZipCode, '40110-150');
  assert.equal(restored.cityState, 'SALVADOR - BA');
  assert.equal(restored.vehicleEngine, '2.5 16V');
  assert.equal(restored.vehicleChassis, '94DVCUD40EJ653973');

  // Modelo do PDF da OS contém endereço, contato, motor, chassis e remove "(SOB ENCOMENDA)"
  const pdfModel = buildServiceOrderPdfModel(restored, DEFAULT_COMPANY_PROFILE);
  assert.equal(pdfModel.osNumber, 'OS-0001');
  assert.equal(pdfModel.customerContact, 'EDIELSON');
  assert.equal(pdfModel.customerAddress, 'AVENIDA ARAUJO PINHO, 39');
  assert.equal(pdfModel.customerNeighborhood, 'CANELA');
  assert.equal(pdfModel.cepCityState, '40110-150 - SALVADOR - BA');
  assert.equal(pdfModel.vehicleEngine, '2.5 16V');
  assert.equal(pdfModel.vehicleChassis, '94DVCUD40EJ653973');
  assert.equal(pdfModel.entryDateLabel, '13/12/2026');
  assert.equal(pdfModel.promisedDateLabel, '10/01/2027');
  assert.equal(pdfModel.rows[0].description.includes('SOB ENCOMENDA'), false);
  assert.equal(pdfModel.rows[0].itemTypeLabel, 'PEÇA');
  assert.equal(pdfModel.rows[1].itemTypeLabel, 'SERVIÇO');
});

