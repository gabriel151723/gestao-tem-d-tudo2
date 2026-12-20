import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFinancialEntriesFromPosSale,
  buildFinancialEntryFromCashMovement,
  buildPosSaleWhatsAppReceipt,
  calculatePosCartTotals,
  calculatePosPaymentSettlement,
  computeCashShiftSummary,
  convertPosCartItemsToOrderItems,
  createNewCashShift,
  formatPosPaymentSummaryText,
  generateCashShiftCsv,
  generateNextShiftCode,
  type CashDrawerMovement,
  type CashRegisterShift,
  type PosCartItem,
  type PosPaymentSplit,
  type PosSaleRecord,
} from './posCashRegisterModule';
import { canAccessTab } from './rbac';

function makeCartItems(): PosCartItem[] {
  return [
    {
      lineId: 'l1',
      itemType: 'part',
      catalogProductId: 'prod-1',
      sku: '000120',
      name: 'Filtro de Óleo Motor',
      brand: 'Tecfil',
      quantity: 2,
      unitPrice: 45.5,
      unitCost: 22.0,
      availableStock: 10,
    },
    {
      lineId: 'l2',
      itemType: 'part',
      catalogProductId: 'prod-2',
      sku: '000450',
      name: 'Mangueira Hidráulica 1/2"',
      quantity: 1.5,
      unitPrice: 40.0,
      unitCost: 18.0,
      availableStock: 25,
    },
  ];
}

test('calculatePosCartTotals calcula subtotal, desconto limitado ao subtotal e total em centavos', () => {
  const items = makeCartItems();
  // 2 * 45.50 = 91.00 + 1.5 * 40.00 = 60.00 => 151.00
  const base = calculatePosCartTotals(items, 16);
  assert.equal(base.subtotal, 151);
  assert.equal(base.discountValue, 16);
  assert.equal(base.total, 135);
  assert.equal(base.itemsCount, 2);
  assert.equal(base.totalUnits, 3.5);

  // Desconto maior que subtotal deve ser limitado ao subtotal (total >= 0)
  const capped = calculatePosCartTotals(items, 999);
  assert.equal(capped.discountValue, 151);
  assert.equal(capped.total, 0);
});

test('calculatePosPaymentSettlement calcula pagamento misto (PIX + Dinheiro) com troco exato', () => {
  const splits: PosPaymentSplit[] = [
    { id: 'p1', method: 'pix', amount: 85 },
    { id: 'p2', method: 'dinheiro', amount: 100 },
  ];
  const settlement = calculatePosPaymentSettlement(135, splits);

  assert.equal(settlement.isSettled, true);
  assert.equal(settlement.remainingAmount, 0);
  assert.equal(settlement.nonCashExcess, 0);
  assert.equal(settlement.appliedByMethod.pix, 85);
  assert.equal(settlement.appliedByMethod.dinheiro, 50);
  assert.equal(settlement.cashTendered, 100);
  assert.equal(settlement.cashChange, 50);
  assert.equal(settlement.totalApplied, 135);
});

test('calculatePosPaymentSettlement sinaliza saldo restante e excesso em meios não-dinheiro', () => {
  // Falta receber R$ 35
  const partial = calculatePosPaymentSettlement(135, [
    { id: 'p1', method: 'cartao_debito', amount: 100 },
  ]);
  assert.equal(partial.isSettled, false);
  assert.equal(partial.remainingAmount, 35);
  assert.equal(partial.cashChange, 0);

  // Excesso em PIX não gera troco e bloqueia fechamento até corrigir
  const excess = calculatePosPaymentSettlement(135, [
    { id: 'p1', method: 'pix', amount: 150 },
  ]);
  assert.equal(excess.isSettled, false);
  assert.equal(excess.nonCashExcess, 15);
  assert.equal(excess.cashChange, 0);
});

test('computeCashShiftSummary apura gaveta esperada, sobra, falta e batido', () => {
  const sale1: PosSaleRecord = {
    id: 'pdv_1',
    orderId: 'COT-1',
    protocol: '#COT-1',
    shiftId: 'shift_1',
    createdAtIso: '2026-12-20T10:15:00.000Z',
    customerName: 'Consumidor Balcão',
    items: makeCartItems(),
    subtotal: 151,
    discountValue: 16,
    total: 135,
    payments: [
      { id: 'p1', method: 'pix', amount: 85 },
      { id: 'p2', method: 'dinheiro', amount: 100 },
    ],
    appliedByMethod: {
      dinheiro: 50,
      pix: 85,
      cartao_debito: 0,
      cartao_credito: 0,
      faturado: 0,
    },
    cashTendered: 100,
    cashChange: 50,
    stockDeducted: true,
    financialSynced: true,
  };

  const movements: CashDrawerMovement[] = [
    {
      id: 'm1',
      shiftId: 'shift_1',
      type: 'reforco',
      amount: 100,
      reason: 'Troco adicional',
      operatorName: 'Gabriel',
      createdAtIso: '2026-12-20T09:00:00.000Z',
    },
    {
      id: 'm2',
      shiftId: 'shift_1',
      type: 'sangria',
      amount: 60,
      reason: 'Pagamento motoboy',
      operatorName: 'Gabriel',
      createdAtIso: '2026-12-20T11:00:00.000Z',
    },
  ];

  // Fundo R$ 200 + Dinheiro vendas R$ 50 + Reforço R$ 100 - Sangria R$ 60 = R$ 290
  const openShift: CashRegisterShift = {
    id: 'shift_1',
    shiftCode: 'CX-20261220-01',
    status: 'open',
    operatorName: 'Gabriel',
    openedAtIso: '2026-12-20T08:00:00.000Z',
    openingFloat: 200,
    movements,
    sales: [sale1],
  };

  const openSummary = computeCashShiftSummary(openShift);
  assert.equal(openSummary.salesCount, 1);
  assert.equal(openSummary.grossSalesTotal, 151);
  assert.equal(openSummary.totalDiscounts, 16);
  assert.equal(openSummary.netSalesTotal, 135);
  assert.equal(openSummary.salesByMethod.dinheiro, 50);
  assert.equal(openSummary.salesByMethod.pix, 85);
  assert.equal(openSummary.totalReforcos, 100);
  assert.equal(openSummary.totalSangrias, 60);
  assert.equal(openSummary.expectedCashInDrawer, 290);
  assert.equal(openSummary.cashDifference, null);

  // Fechamento batido
  const closedExact = computeCashShiftSummary({
    ...openShift,
    status: 'closed',
    countedCashAmount: 290,
  });
  assert.equal(closedExact.cashDifference, 0);

  // Fechamento com sobra de R$ 5,50
  const closedOver = computeCashShiftSummary({
    ...openShift,
    status: 'closed',
    countedCashAmount: 295.5,
  });
  assert.equal(closedOver.cashDifference, 5.5);

  // Fechamento com falta de R$ 10,00
  const closedShort = computeCashShiftSummary({
    ...openShift,
    status: 'closed',
    countedCashAmount: 280,
  });
  assert.equal(closedShort.cashDifference, -10);
});

test('buildFinancialEntriesFromPosSale cria títulos quitados à vista e pendente +30d para faturado', () => {
  const sale: PosSaleRecord = {
    id: 'pdv_mix',
    orderId: 'COT-20261220-0005',
    protocol: '#COT-20261220-0005',
    shiftId: 'shift_1',
    createdAtIso: '2026-12-20T14:00:00.000Z',
    customerName: 'Transportadora Sul',
    customerDocument: '12.345.678/0001-99',
    vehiclePlate: 'ABC1D23',
    sellerName: 'Carlos',
    items: makeCartItems(),
    subtotal: 200,
    discountValue: 0,
    total: 200,
    payments: [
      { id: 'p1', method: 'dinheiro', amount: 50 },
      { id: 'p2', method: 'pix', amount: 50 },
      { id: 'p3', method: 'faturado', amount: 100 },
    ],
    appliedByMethod: {
      dinheiro: 50,
      pix: 50,
      cartao_debito: 0,
      cartao_credito: 0,
      faturado: 100,
    },
    cashTendered: 50,
    cashChange: 0,
    stockDeducted: true,
    financialSynced: false,
  };

  const entries = buildFinancialEntriesFromPosSale({
    sale,
    saleDateIso: '2026-12-20',
    nowIso: '2026-12-20T14:00:00.000Z',
  });

  assert.equal(entries.length, 3);
  const dinheiroEntry = entries.find((e) => e.paymentMethod === 'Dinheiro');
  const pixEntry = entries.find((e) => e.paymentMethod === 'PIX');
  const faturadoEntry = entries.find(
    (e) => e.paymentMethod === 'Faturado / A Prazo'
  );

  assert.equal(dinheiroEntry?.status, 'paid');
  assert.equal(dinheiroEntry?.paidAmount, 50);
  assert.equal(dinheiroEntry?.category, 'venda_balcao');
  assert.equal(dinheiroEntry?.dueDate, '2026-12-20');

  assert.equal(pixEntry?.status, 'paid');
  assert.equal(pixEntry?.paidAmount, 50);

  assert.equal(faturadoEntry?.status, 'pending');
  assert.equal(faturadoEntry?.paidAmount, 0);
  assert.equal(faturadoEntry?.dueDate, '2027-01-19');
});

test('buildFinancialEntryFromCashMovement mapeia sangria como payable e reforço como receivable', () => {
  const sangria = buildFinancialEntryFromCashMovement({
    movement: {
      id: 'mov_1',
      shiftId: 's1',
      type: 'sangria',
      amount: 75,
      reason: 'Depósito banco',
      operatorName: 'Maria',
      createdAtIso: '2026-12-20T15:00:00.000Z',
    },
    shiftCode: 'CX-20261220-01',
    dateIso: '2026-12-20',
  });
  assert.equal(sangria.type, 'payable');
  assert.equal(sangria.status, 'paid');
  assert.equal(sangria.amount, 75);

  const reforco = buildFinancialEntryFromCashMovement({
    movement: {
      id: 'mov_2',
      shiftId: 's1',
      type: 'reforco',
      amount: 120,
      reason: 'Reforço troco',
      operatorName: 'Maria',
      createdAtIso: '2026-12-20T15:10:00.000Z',
    },
    shiftCode: 'CX-20261220-01',
    dateIso: '2026-12-20',
  });
  assert.equal(reforco.type, 'receivable');
  assert.equal(reforco.status, 'paid');
  assert.equal(reforco.amount, 120);
});

test('buildPosSaleWhatsAppReceipt, convertPosCartItemsToOrderItems, generateNextShiftCode e generateCashShiftCsv funcionam corretamente', () => {
  const items = makeCartItems();
  const converted = convertPosCartItemsToOrderItems(items);
  assert.equal(converted.length, 2);
  assert.equal(converted[0].catalogProductId, 'prod-1');
  assert.equal(converted[0].catalogSku, '000120');

  const sale: PosSaleRecord = {
    id: 'pdv_w',
    protocol: '#COT-99',
    shiftId: 's1',
    createdAtIso: '2026-12-20T16:00:00.000Z',
    customerName: 'João Mecânica',
    customerPhone: '(65) 99988-7766',
    vehiclePlate: 'QBD4E55',
    items,
    subtotal: 151,
    discountValue: 16,
    total: 135,
    payments: [{ id: 'p1', method: 'pix', amount: 135 }],
    appliedByMethod: {
      dinheiro: 0,
      pix: 135,
      cartao_debito: 0,
      cartao_credito: 0,
      faturado: 0,
    },
    cashTendered: 0,
    cashChange: 0,
    stockDeducted: true,
    financialSynced: true,
  };

  const wa = buildPosSaleWhatsAppReceipt({ sale });
  assert.ok(wa.url?.startsWith('https://wa.me/5565999887766?text='));
  assert.ok(wa.message.includes('#COT-99'));
  assert.ok(wa.message.includes('QBD4E55'));
  assert.ok(formatPosPaymentSummaryText(sale.appliedByMethod).includes('PIX'));

  const shift1 = createNewCashShift({
    existingShifts: [],
    operatorName: 'Operador 1',
    openingFloat: 150,
    todayIso: '2026-12-20',
  });
  assert.equal(shift1.shiftCode, 'CX-20261220-01');
  assert.equal(generateNextShiftCode([shift1], '2026-12-20'), 'CX-20261220-02');

  const csv = generateCashShiftCsv({ ...shift1, sales: [sale] });
  assert.ok(csv.includes('CX-20261220-01'));
  assert.ok(csv.includes('#COT-99'));
  assert.ok(csv.includes('QBD4E55'));
});

test('RBAC libera aba pdv para proprietario, gerente, vendedor e financeiro e restringe demais cargos', () => {
  assert.equal(canAccessTab('proprietario', 'pdv'), true);
  assert.equal(canAccessTab('gerente', 'pdv'), true);
  assert.equal(canAccessTab('vendedor', 'pdv'), true);
  assert.equal(canAccessTab('financeiro', 'pdv'), true);
  assert.equal(canAccessTab('estoquista', 'pdv'), false);
  assert.equal(canAccessTab('mecanico', 'pdv'), false);
  assert.equal(canAccessTab('licitacoes', 'pdv'), false);
});
