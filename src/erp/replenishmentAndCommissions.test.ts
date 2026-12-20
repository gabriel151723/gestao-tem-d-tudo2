import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCommissionPayableDocId,
  buildCommissionPayableEntry,
  buildCommissionPeriodKey,
  buildReplenishmentSuggestions,
  buildSupplierPurchaseWhatsAppMessage,
  computeSellerCommissions,
  generateReplenishmentCsv,
  generateSellerCommissionsCsv,
  groupPurchaseOrderBySupplier,
} from './replenishmentAndCommissions';
import type { Order, Product } from './erpLogic';
import type { ServiceOrderRecord } from './serviceOrderModule';
import type { PurchaseInvoiceRecord } from './nfeXmlImporter';
import type { SupplierItem } from './customerSupplierRegistrations';
import type { SellerItem } from './auxiliaryRegistrations';
import type { FinancialEntry } from './financialModule';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-1',
    sku: 'MNG-001',
    name: 'Mangueira Radiador Superior',
    oem: 'OEM-001',
    brand: 'Gates',
    category: 'Linha Leve',
    system: 'Arrefecimento',
    application: 'Gol 1.6',
    referencePrice: 120,
    costPrice: 60,
    stock: 2,
    demo: false,
    fiscalUnit: 'UN',
    vehicleModel: 'Gol 1.6',
    vehicleYear: '2018',
    ...overrides,
  };
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ORD-1',
    canonicalId: 'ORD-1',
    protocol: 'PED-001',
    customerName: 'Oficina Central',
    customerPhone: '(71) 99999-0000',
    cityState: 'Salvador - BA',
    vehicleInfo: 'Gol 1.6 2018',
    itemsCount: 1,
    status: 'Venda Concluída',
    canonicalStatus: 'venda_concluida',
    createdAt: '10/06/2026',
    createdAtMs: new Date(2026, 5, 10, 12, 0, 0).getTime(),
    items: [
      {
        sku: 'MNG-001',
        name: 'Mangueira Radiador Superior',
        quantity: 4,
        unitPrice: 120,
        catalogProductId: 'prod-1',
        catalogSku: 'MNG-001',
        itemType: 'part',
      },
    ],
    finalTotal: 480,
    sellerName: 'Carlos Silva',
    ...overrides,
  };
}

function makeServiceOrder(
  overrides: Partial<ServiceOrderRecord> = {}
): ServiceOrderRecord {
  return {
    id: 'OS-1',
    osNumber: 'OS-0001',
    status: 'entregue',
    customerName: 'Cliente Oficina',
    vehiclePlate: 'ABC1D23',
    vehicleModel: 'Gol 1.6',
    reportedDefect: 'Vazamento no radiador',
    warrantyDays: 90,
    entryDate: '2026-06-12',
    completedDate: '2026-06-14',
    items: [
      {
        id: 'osi-1',
        itemType: 'part',
        catalogProductId: 'prod-1',
        sku: 'MNG-001',
        description: 'Mangueira Radiador Superior',
        quantity: 2,
        unitPrice: 120,
      },
    ],
    createdAt: '2026-06-12T10:00:00.000Z',
    updatedAt: '2026-06-14T15:00:00.000Z',
    ...overrides,
  };
}

function makeSupplier(overrides: Partial<SupplierItem> = {}): SupplierItem {
  return {
    id: 'sup-1',
    name: 'Distribuidora Alfa Autopeças LTDA',
    tradeName: 'Alfa Peças',
    document: '11.222.333/0001-81',
    phone: '(11) 98888-7777',
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makePurchaseInvoice(
  overrides: Partial<PurchaseInvoiceRecord> = {}
): PurchaseInvoiceRecord {
  return {
    id: 'NF-1',
    accessKey: '35260611222333000181550010000001001000001001',
    invoiceNumber: '100',
    series: '1',
    issueDate: '2026-05-20',
    issueMonth: '2026-05',
    supplierName: 'Distribuidora Alfa Autopeças LTDA',
    supplierCnpj: '11222333000181',
    productsTotal: 500,
    freightTotal: 0,
    taxesAndOtherTotal: 0,
    discountTotal: 0,
    totalAmount: 500,
    itemsCount: 1,
    linkedItemsCount: 1,
    createdItemsCount: 0,
    ignoredItemsCount: 0,
    totalStockAdded: 10,
    importedByUid: 'uid-admin',
    importedAt: '2026-05-20T14:00:00.000Z',
    items: [
      {
        itemNumber: 1,
        supplierCode: 'ALFA-99',
        name: 'Mangueira Radiador Sup',
        unit: 'UN',
        xmlQuantity: 10,
        conversionFactor: 1,
        stockAdded: 10,
        unitPrice: 50,
        effectiveUnitCost: 50,
        action: 'link_existing',
        productId: 'prod-1',
        productSku: 'MNG-001',
      },
    ],
    ...overrides,
  };
}

test('buildReplenishmentSuggestions calcula Estoque Mínimo + Giro 30d sem duplicar OS vinculada', () => {
  const products = [
    makeProduct({ id: 'prod-1', sku: 'MNG-001', stock: 2 }),
    makeProduct({ id: 'prod-2', sku: 'FLT-002', name: 'Filtro Óleo', stock: 0 }),
    makeProduct({ id: 'prod-3', sku: 'COR-003', name: 'Correia Dentada', stock: 20 }),
  ];

  const orders = [
    makeOrder({ id: 'ORD-1', canonicalId: 'ORD-1' }), // giro 4 de prod-1
    makeOrder({
      id: 'ORD-OLD',
      canonicalId: 'ORD-OLD',
      createdAt: '01/04/2026',
      createdAtMs: new Date(2026, 3, 1, 12, 0, 0).getTime(), // fora da janela de 30d
    }),
  ];

  const serviceOrders = [
    // OS avulsa (não vinculada ao pedido): deve somar +2 no giro
    makeServiceOrder({ id: 'OS-1', linkedOrderId: undefined }),
    // OS vinculada ao pedido ORD-1: NÃO deve duplicar giro
    makeServiceOrder({ id: 'OS-2', linkedOrderId: 'ORD-1' }),
  ];

  const res = buildReplenishmentSuggestions({
    products,
    orders,
    serviceOrders,
    purchaseInvoices: [],
    suppliers: [],
    minStockOverrides: { 'prod-1': 5 },
    defaultMinStock: 3,
    todayIso: '2026-06-15',
  });

  const item1 = res.items.find((i) => i.product.id === 'prod-1')!;
  assert.equal(item1.minStock, 5);
  assert.equal(item1.ordersTurnover30d, 4);
  assert.equal(item1.workshopTurnover30d, 2);
  assert.equal(item1.turnover30d, 6);
  // target = 5 + 6 = 11; stock = 2 => suggestedQty = 9
  assert.equal(item1.targetStock, 11);
  assert.equal(item1.suggestedQty, 9);
  assert.equal(item1.urgency, 'critico');

  const item2 = res.items.find((i) => i.product.id === 'prod-2')!;
  assert.equal(item2.urgency, 'ruptura');
  assert.equal(item2.suggestedQty, 3); // defaultMinStock 3 + 0 giro - 0 estoque

  const item3 = res.items.find((i) => i.product.id === 'prod-3')!;
  assert.equal(item3.urgency, 'saudavel');
  assert.equal(item3.suggestedQty, 0);

  // Ordenação coloca ruptura antes de crítico e saudável
  assert.equal(res.items[0].product.id, 'prod-2');
  assert.equal(res.items[1].product.id, 'prod-1');
  assert.equal(res.summary.rupturaCount, 1);
  assert.equal(res.summary.criticoCount, 1);
  assert.equal(res.summary.needsPurchaseCount, 2);
});

test('buildReplenishmentSuggestions compara múltiplos fornecedores de XMLs e calcula economia', () => {
  const prod = makeProduct({ id: 'prod-1', stock: 1 });
  const supAlfa = makeSupplier({
    id: 'sup-alfa',
    tradeName: 'Alfa Peças',
    document: '11.222.333/0001-81',
    phone: '(11) 98888-7777',
  });
  const supBeta = makeSupplier({
    id: 'sup-beta',
    name: 'Beta Distribuidora LTDA',
    tradeName: 'Beta Distribuidora',
    document: '44.555.666/0001-99',
    phone: '(11) 97777-6666',
  });

  const invoices = [
    makePurchaseInvoice({
      id: 'NF-ALFA',
      supplierName: 'Alfa Peças',
      supplierCnpj: '11222333000181',
      issueDate: '2026-05-10',
      items: [
        {
          itemNumber: 1,
          supplierCode: 'ALFA-99',
          name: 'Mangueira',
          unit: 'UN',
          xmlQuantity: 10,
          conversionFactor: 1,
          stockAdded: 10,
          unitPrice: 40,
          effectiveUnitCost: 40,
          action: 'link_existing',
          productId: 'prod-1',
          productSku: 'MNG-001',
        },
      ],
    }),
    makePurchaseInvoice({
      id: 'NF-BETA',
      supplierName: 'Beta Distribuidora',
      supplierCnpj: '44555666000199',
      issueDate: '2026-06-01',
      items: [
        {
          itemNumber: 1,
          supplierCode: 'BETA-50',
          name: 'Mangueira',
          unit: 'UN',
          xmlQuantity: 5,
          conversionFactor: 1,
          stockAdded: 5,
          unitPrice: 50,
          effectiveUnitCost: 50,
          action: 'link_existing',
          productId: 'prod-1',
          productSku: 'MNG-001',
        },
      ],
    }),
  ];

  const res = buildReplenishmentSuggestions({
    products: [prod],
    orders: [],
    serviceOrders: [],
    purchaseInvoices: invoices,
    suppliers: [supAlfa, supBeta],
    defaultMinStock: 5, // target 5, stock 1 => buy 4
    todayIso: '2026-06-15',
  });

  const item = res.items[0];
  assert.equal(item.supplierOffers.length, 2);
  assert.equal(item.bestSupplier?.supplierName, 'Alfa Peças');
  assert.equal(item.bestSupplier?.lastUnitCost, 40);
  assert.equal(item.lastSupplier?.supplierName, 'Beta Distribuidora');
  assert.equal(item.highestUnitCost, 50);
  assert.equal(item.estimatedLineCost, 160); // 4 * 40
  assert.equal(item.potentialSavingAmount, 40); // 4 * (50 - 40)
  assert.equal(item.potentialSavingPercent, 20);
  assert.equal(res.summary.productsWithPriceComparison, 1);

  // Agrupamento de pedido de compra + WhatsApp seguro
  const groups = groupPurchaseOrderBySupplier({
    selectedLines: [
      {
        item,
        quantity: 4,
        chosenSupplierKey: item.bestSupplier!.supplierKey,
      },
    ],
    suppliers: [supAlfa, supBeta],
    companyName: 'Tem de Tudo Auto Peças',
    companyCnpj: '56.994.803/0001-63',
    notes: 'Entrega urgente até sexta',
  });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].supplierName, 'Alfa Peças');
  assert.equal(groups[0].estimatedTotal, 160);
  assert.ok(groups[0].whatsappUrl?.startsWith('https://wa.me/5511988887777?text='));
  assert.match(groups[0].whatsappMessage, /ALFA-99/);
  assert.match(groups[0].whatsappMessage, /Entrega urgente/);

  const csv = generateReplenishmentCsv(res.items);
  assert.match(csv, /MNG-001/);
  assert.match(csv, /Alfa Peças/);
});

test('buildSupplierPurchaseWhatsAppMessage inclui SKU quando não há código do fornecedor', () => {
  const msg = buildSupplierPurchaseWhatsAppMessage({
    supplierName: 'Auto Distribuidora',
    lines: [
      {
        productId: 'p1',
        sku: 'SKU-123',
        name: 'Bomba Dagua',
        brand: 'Urba',
        unit: 'UN',
        quantity: 3,
        referenceUnitCost: 85,
        estimatedSubtotal: 255,
        currentStock: 0,
        turnover30d: 2,
      },
    ],
  });
  assert.match(msg, /SKU: SKU-123/);
  assert.match(msg, /Bomba Dagua \(Urba\)/);
});

test('computeSellerCommissions apura comissões por vendedor, detecta lançamentos e gera Contas a Pagar válido', () => {
  const sellers: SellerItem[] = [
    {
      id: 'SEL-CARLOS',
      name: 'Carlos Silva',
      phone: '(11) 91111-2222',
      active: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'SEL-ANA',
      name: 'Ana Souza',
      phone: '(11) 93333-4444',
      active: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  const orders: Order[] = [
    makeOrder({
      id: 'ORD-1',
      sellerName: 'Carlos Silva',
      finalTotal: 1000,
      createdAtMs: new Date(2026, 5, 5, 10, 0, 0).getTime(),
    }),
    makeOrder({
      id: 'ORD-2',
      sellerName: 'Carlos Silva',
      finalTotal: 500,
      createdAtMs: new Date(2026, 5, 12, 10, 0, 0).getTime(),
    }),
    makeOrder({
      id: 'ORD-3',
      sellerName: 'Ana Souza',
      finalTotal: 2000,
      createdAtMs: new Date(2026, 5, 15, 10, 0, 0).getTime(),
    }),
    // Pedido sem vendedor atribuído
    makeOrder({
      id: 'ORD-NOSELLER',
      sellerName: '',
      finalTotal: 300,
      createdAtMs: new Date(2026, 5, 16, 10, 0, 0).getTime(),
    }),
    // Pedido pendente (NÃO concluído) não deve entrar na comissão
    makeOrder({
      id: 'ORD-OPEN',
      status: 'Pendente de Análise',
      canonicalStatus: 'em_analise',
      sellerName: 'Ana Souza',
      finalTotal: 9000,
      createdAtMs: new Date(2026, 5, 17, 10, 0, 0).getTime(),
    }),
  ];

  const dateRange = { startDate: '2026-06-01', endDate: '2026-06-30' };
  const periodKey = buildCommissionPeriodKey(dateRange);
  assert.equal(periodKey, '2026-06-01_2026-06-30');

  // Simula comissão da Ana já lançada no financeiro
  const anaExistingDocId = buildCommissionPayableDocId('Ana Souza', periodKey);
  const existingEntries: FinancialEntry[] = [
    {
      id: anaExistingDocId,
      type: 'payable',
      status: 'pending',
      category: 'outros',
      description: 'Comissão Vendas · Ana Souza (01/06/2026 a 30/06/2026)',
      counterpartyName: 'Ana Souza',
      issueDate: '2026-06-30',
      dueDate: '2026-07-05',
      amount: 100,
      paidAmount: 0,
      paymentMethod: 'PIX',
      sourceType: 'manual',
      sourceLabel: `COM-${periodKey}`,
      createdAt: '2026-06-30T12:00:00.000Z',
      updatedAt: '2026-06-30T12:00:00.000Z',
    },
  ];

  const result = computeSellerCommissions({
    orders,
    sellers,
    financialEntries: existingEntries,
    dateRange,
    commissionRates: {
      'SEL-ANA': 5, // taxa personalizada 5%
    },
    defaultRatePercent: 3, // taxa padrão 3% para Carlos
  });

  const anaRow = result.rows.find((r) => r.sellerName === 'Ana Souza')!;
  const carlosRow = result.rows.find((r) => r.sellerName === 'Carlos Silva')!;

  assert.equal(anaRow.grossSalesTotal, 2000);
  assert.equal(anaRow.commissionPercent, 5);
  assert.equal(anaRow.commissionAmount, 100);
  assert.ok(anaRow.existingPayableEntry, 'Deve reconhecer título já lançado');

  assert.equal(carlosRow.ordersCount, 2);
  assert.equal(carlosRow.grossSalesTotal, 1500);
  assert.equal(carlosRow.averageTicket, 750);
  assert.equal(carlosRow.commissionPercent, 3);
  assert.equal(carlosRow.commissionAmount, 45);
  assert.equal(carlosRow.existingPayableEntry, undefined);

  assert.equal(result.summary.totalCommissionableSales, 3500);
  assert.equal(result.summary.totalCommissionAmount, 145);
  assert.equal(result.summary.pendingLaunchCount, 1);
  assert.equal(result.summary.pendingLaunchAmount, 45);
  assert.equal(result.summary.unassignedOrdersCount, 1);
  assert.equal(result.summary.unassignedSalesTotal, 300);

  // Valida contrato de gravação no Firestore (/financial_entries)
  const payable = buildCommissionPayableEntry({
    sellerRow: carlosRow,
    periodLabel: '01/06/2026 a 30/06/2026',
    periodKey,
    dueDate: '2026-07-05',
    paymentMethod: 'PIX',
    todayIso: '2026-06-30',
  });

  assert.equal(payable.type, 'payable');
  assert.equal(payable.status, 'pending');
  assert.equal(payable.category, 'outros');
  assert.equal(payable.sourceType, 'manual');
  assert.equal(payable.amount, 45);
  assert.equal(payable.paidAmount, 0);
  assert.equal(payable.dueDate, '2026-07-05');
  assert.ok(payable.description.length <= 200);
  assert.ok((payable.notes || '').length <= 500);
  assert.equal(
    payable.id,
    buildCommissionPayableDocId('Carlos Silva', periodKey)
  );

  const csv = generateSellerCommissionsCsv({
    rows: result.rows,
    periodLabel: '01/06/2026 a 30/06/2026',
  });
  assert.match(csv, /Carlos Silva/);
  assert.match(csv, /Ana Souza/);
  assert.match(csv, /45,00/);
});
