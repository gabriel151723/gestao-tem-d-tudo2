/**
 * Motor puro do Balcão Rápido (PDV) & Fechamento de Caixa Diário:
 * - Carrinho de venda rápida com matemática exata em centavos
 * - Pagamento misto (Dinheiro, PIX, Cartão Débito, Cartão Crédito, Faturado) com cálculo automático de troco
 * - Controle completo de turnos de caixa: abertura (fundo de troco), sangrias, reforços, conferência de gaveta e fechamento
 * - Integração limpa com Financeiro (FinancialEntry) e exportação CSV para contabilidade
 */

import {
  formatCurrencyBRL,
  formatQuantityBr,
  type OrderItem,
} from './erpLogic';
import {
  formatIsoDateBr,
  getTodayIsoDate,
  type FinancialEntry,
} from './financialModule';
import { onlyDigits } from './fiscalConfigService';
import { fromCents, roundQuantity, toCents } from './pricingAndWhatsApp';

export const POS_CASH_SHIFTS_STORAGE_KEY = 'tem_de_tudo_pos_cash_shifts_v1';

export type PosPaymentMethod =
  | 'dinheiro'
  | 'pix'
  | 'cartao_debito'
  | 'cartao_credito'
  | 'faturado';

export const POS_PAYMENT_METHODS_ORDER: readonly PosPaymentMethod[] = [
  'dinheiro',
  'pix',
  'cartao_debito',
  'cartao_credito',
  'faturado',
] as const;

export const POS_PAYMENT_METHOD_LABELS: Record<PosPaymentMethod, string> = {
  dinheiro: 'Dinheiro',
  pix: 'PIX',
  cartao_debito: 'Cartão Débito',
  cartao_credito: 'Cartão Crédito',
  faturado: 'Faturado / A Prazo',
};

export interface PosPaymentSplit {
  id: string;
  method: PosPaymentMethod;
  /** Valor informado pelo operador (para Dinheiro pode ser maior que o saldo, gerando troco) */
  amount: number;
  installments?: number;
  reference?: string;
}

export interface PosCartItem {
  lineId: string;
  itemType: 'part' | 'service';
  catalogProductId?: string;
  catalogServiceId?: string;
  sku?: string;
  name: string;
  brand?: string;
  quantity: number;
  unitPrice: number;
  unitCost?: number;
  availableStock?: number;
}

export interface PosSaleRecord {
  id: string;
  orderId?: string;
  protocol: string;
  shiftId: string;
  createdAtIso: string;
  customerId?: string;
  customerName: string;
  customerDocument?: string;
  customerPhone?: string;
  vehiclePlate?: string;
  vehicleModel?: string;
  sellerName?: string;
  items: PosCartItem[];
  subtotal: number;
  discountValue: number;
  total: number;
  payments: PosPaymentSplit[];
  /** Soma aplicada por forma de pagamento (Dinheiro já descontado o troco) */
  appliedByMethod: Record<PosPaymentMethod, number>;
  cashTendered: number;
  cashChange: number;
  notes?: string;
  stockDeducted: boolean;
  financialSynced: boolean;
}

export type CashMovementType = 'sangria' | 'reforco';

export interface CashDrawerMovement {
  id: string;
  shiftId: string;
  type: CashMovementType;
  amount: number;
  reason: string;
  operatorName: string;
  createdAtIso: string;
  syncedToFinance?: boolean;
}

export type CashRegisterShiftStatus = 'open' | 'closed';

export interface CashRegisterShift {
  id: string;
  shiftCode: string;
  status: CashRegisterShiftStatus;
  operatorName: string;
  operatorEmail?: string;
  openedAtIso: string;
  openingFloat: number;
  movements: CashDrawerMovement[];
  sales: PosSaleRecord[];
  closedAtIso?: string;
  countedCashAmount?: number;
  closingNotes?: string;
}

export interface PosCartTotals {
  subtotal: number;
  discountValue: number;
  total: number;
  itemsCount: number;
  totalUnits: number;
}

export interface PosPaymentSettlement {
  totalDue: number;
  nonCashTotal: number;
  cashTendered: number;
  cashApplied: number;
  cashChange: number;
  totalApplied: number;
  remainingAmount: number;
  nonCashExcess: number;
  isSettled: boolean;
  appliedByMethod: Record<PosPaymentMethod, number>;
}

export interface CashShiftSummary {
  salesCount: number;
  grossSalesTotal: number;
  totalDiscounts: number;
  netSalesTotal: number;
  averageTicket: number;
  salesByMethod: Record<PosPaymentMethod, number>;
  totalReforcos: number;
  totalSangrias: number;
  expectedCashInDrawer: number;
  countedCashAmount: number | null;
  cashDifference: number | null;
}

export function createEmptyPaymentMethodMap(): Record<PosPaymentMethod, number> {
  return {
    dinheiro: 0,
    pix: 0,
    cartao_debito: 0,
    cartao_credito: 0,
    faturado: 0,
  };
}

export function calculatePosCartTotals(
  items: PosCartItem[],
  rawDiscountValue = 0
): PosCartTotals {
  let subtotalCents = 0;
  let totalUnits = 0;

  for (const item of items) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const unitCents = Math.max(0, toCents(Number(item.unitPrice) || 0));
    subtotalCents += Math.round(unitCents * qty);
    totalUnits = roundQuantity(totalUnits + qty, 4);
  }

  const discountCents = Math.min(
    subtotalCents,
    Math.max(0, toCents(Number(rawDiscountValue) || 0))
  );
  const totalCents = Math.max(0, subtotalCents - discountCents);

  return {
    subtotal: fromCents(subtotalCents),
    discountValue: fromCents(discountCents),
    total: fromCents(totalCents),
    itemsCount: items.length,
    totalUnits,
  };
}

/**
 * Liquidação de pagamento misto (ex.: PIX + Dinheiro) com cálculo exato de troco em centavos.
 * - Pagamentos não-dinheiro (PIX, Cartões, Faturado) abatem o valor devido primeiro.
 * - Pagamentos em Dinheiro abatem o saldo restante e o excedente vira troco.
 */
export function calculatePosPaymentSettlement(
  totalDue: number,
  payments: PosPaymentSplit[]
): PosPaymentSettlement {
  const totalDueCents = Math.max(0, toCents(totalDue));
  const appliedCents: Record<PosPaymentMethod, number> = {
    dinheiro: 0,
    pix: 0,
    cartao_debito: 0,
    cartao_credito: 0,
    faturado: 0,
  };

  let nonCashCents = 0;
  let cashTenderedCents = 0;

  for (const p of payments) {
    const amountCents = Math.max(0, toCents(Number(p.amount) || 0));
    if (amountCents <= 0) continue;
    if (p.method === 'dinheiro') {
      cashTenderedCents += amountCents;
    } else {
      nonCashCents += amountCents;
      appliedCents[p.method] += amountCents;
    }
  }

  const nonCashExcessCents = Math.max(0, nonCashCents - totalDueCents);
  const dueAfterNonCashCents = Math.max(0, totalDueCents - nonCashCents);
  const cashAppliedCents = Math.min(cashTenderedCents, dueAfterNonCashCents);
  const cashChangeCents = Math.max(0, cashTenderedCents - dueAfterNonCashCents);
  appliedCents.dinheiro = cashAppliedCents;

  const totalAppliedCents = Math.min(
    totalDueCents,
    nonCashCents + cashAppliedCents
  );
  const remainingCents = Math.max(0, totalDueCents - totalAppliedCents);

  return {
    totalDue: fromCents(totalDueCents),
    nonCashTotal: fromCents(nonCashCents),
    cashTendered: fromCents(cashTenderedCents),
    cashApplied: fromCents(cashAppliedCents),
    cashChange: fromCents(cashChangeCents),
    totalApplied: fromCents(totalAppliedCents),
    remainingAmount: fromCents(remainingCents),
    nonCashExcess: fromCents(nonCashExcessCents),
    isSettled:
      totalDueCents > 0 && remainingCents === 0 && nonCashExcessCents === 0,
    appliedByMethod: {
      dinheiro: fromCents(appliedCents.dinheiro),
      pix: fromCents(appliedCents.pix),
      cartao_debito: fromCents(appliedCents.cartao_debito),
      cartao_credito: fromCents(appliedCents.cartao_credito),
      faturado: fromCents(appliedCents.faturado),
    },
  };
}

export function computeCashShiftSummary(
  shift: CashRegisterShift
): CashShiftSummary {
  let grossCents = 0;
  let discountCents = 0;
  let netCents = 0;
  const byMethodCents: Record<PosPaymentMethod, number> = {
    dinheiro: 0,
    pix: 0,
    cartao_debito: 0,
    cartao_credito: 0,
    faturado: 0,
  };

  for (const sale of shift.sales || []) {
    grossCents += toCents(sale.subtotal);
    discountCents += toCents(sale.discountValue);
    netCents += toCents(sale.total);
    for (const method of POS_PAYMENT_METHODS_ORDER) {
      byMethodCents[method] += toCents(sale.appliedByMethod?.[method] || 0);
    }
  }

  let reforcosCents = 0;
  let sangriasCents = 0;
  for (const mov of shift.movements || []) {
    const amt = Math.max(0, toCents(mov.amount));
    if (mov.type === 'reforco') {
      reforcosCents += amt;
    } else {
      sangriasCents += amt;
    }
  }

  const openingCents = Math.max(0, toCents(shift.openingFloat));
  const expectedCashCents =
    openingCents + byMethodCents.dinheiro + reforcosCents - sangriasCents;

  const hasCounted =
    typeof shift.countedCashAmount === 'number' &&
    Number.isFinite(shift.countedCashAmount);
  const countedCents = hasCounted ? toCents(shift.countedCashAmount!) : null;
  const diffCents =
    countedCents !== null ? countedCents - expectedCashCents : null;

  const salesCount = (shift.sales || []).length;

  return {
    salesCount,
    grossSalesTotal: fromCents(grossCents),
    totalDiscounts: fromCents(discountCents),
    netSalesTotal: fromCents(netCents),
    averageTicket: salesCount > 0 ? fromCents(Math.round(netCents / salesCount)) : 0,
    salesByMethod: {
      dinheiro: fromCents(byMethodCents.dinheiro),
      pix: fromCents(byMethodCents.pix),
      cartao_debito: fromCents(byMethodCents.cartao_debito),
      cartao_credito: fromCents(byMethodCents.cartao_credito),
      faturado: fromCents(byMethodCents.faturado),
    },
    totalReforcos: fromCents(reforcosCents),
    totalSangrias: fromCents(sangriasCents),
    expectedCashInDrawer: fromCents(expectedCashCents),
    countedCashAmount: countedCents !== null ? fromCents(countedCents) : null,
    cashDifference: diffCents !== null ? fromCents(diffCents) : null,
  };
}

export function formatPosPaymentSummaryText(
  appliedByMethod: Record<PosPaymentMethod, number>
): string {
  const parts = POS_PAYMENT_METHODS_ORDER.filter(
    (m) => (appliedByMethod[m] || 0) > 0
  ).map((m) => `${POS_PAYMENT_METHOD_LABELS[m]} (${formatCurrencyBRL(appliedByMethod[m])})`);
  return parts.join(' + ') || 'Dinheiro';
}

export function convertPosCartItemsToOrderItems(
  items: PosCartItem[]
): OrderItem[] {
  return items.map((it) => ({
    lineId: it.lineId,
    itemType: it.itemType,
    sku: it.sku || (it.itemType === 'service' ? 'SERVICO' : 'BALCAO'),
    ...(it.itemType === 'part' && it.sku ? { catalogSku: it.sku } : {}),
    ...(it.catalogProductId ? { catalogProductId: it.catalogProductId } : {}),
    ...(it.catalogServiceId ? { serviceId: it.catalogServiceId } : {}),
    name: it.name,
    ...(it.brand ? { brand: it.brand } : {}),
    quantity: roundQuantity(it.quantity, 4),
    unitPrice: fromCents(toCents(it.unitPrice)),
    ...(typeof it.unitCost === 'number' && it.unitCost > 0
      ? { unitCost: fromCents(toCents(it.unitCost)) }
      : {}),
  }));
}

/**
 * Gera lançamentos financeiros (Contas a Receber) a partir de uma venda concluída no PDV.
 * - Pagamentos à vista (Dinheiro, PIX, Débito, Crédito) nascem já quitados (`status: 'paid'`).
 * - Pagamento "Faturado / A Prazo" nasce pendente (`status: 'pending'`) com vencimento +30 dias.
 */
export function buildFinancialEntriesFromPosSale(params: {
  sale: PosSaleRecord;
  saleDateIso?: string;
  nowIso?: string;
}): FinancialEntry[] {
  const { sale } = params;
  const saleDateIso = params.saleDateIso || getTodayIsoDate();
  const nowIso = params.nowIso || new Date().toISOString();
  const baseSourceId = (sale.orderId || sale.id).replace(/[^a-zA-Z0-9_-]/g, '_');

  const activeMethods = POS_PAYMENT_METHODS_ORDER.filter(
    (m) => toCents(sale.appliedByMethod[m] || 0) > 0
  );
  if (activeMethods.length === 0) return [];

  const totalParts = activeMethods.length;
  const faturadoDueDate = (() => {
    const m = saleDateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return saleDateIso;
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 30);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  })();

  return activeMethods.map((method, idx) => {
    const amount = fromCents(toCents(sale.appliedByMethod[method]));
    const isFaturado = method === 'faturado';
    const methodLabel = POS_PAYMENT_METHOD_LABELS[method];
    const cleanId = `fin_pdv_${baseSourceId}_${method}`.slice(0, 120);

    return {
      id: cleanId,
      type: 'receivable',
      status: isFaturado ? 'pending' : 'paid',
      category: 'venda_balcao',
      description: `Venda Balcão PDV ${sale.protocol} · ${methodLabel}${
        sale.vehiclePlate ? ` · Placa ${sale.vehiclePlate}` : ''
      }`.slice(0, 200),
      counterpartyName: (sale.customerName || 'Consumidor Balcão').slice(0, 160),
      ...(sale.customerDocument
        ? { counterpartyDocument: sale.customerDocument.slice(0, 40) }
        : {}),
      issueDate: saleDateIso,
      dueDate: isFaturado ? faturadoDueDate : saleDateIso,
      ...(isFaturado ? {} : { paidDate: saleDateIso }),
      amount,
      paidAmount: isFaturado ? 0 : amount,
      paymentMethod: methodLabel,
      installmentNumber: idx + 1,
      installmentTotal: totalParts,
      sourceType: 'order',
      sourceId: sale.orderId || sale.id,
      sourceLabel: sale.protocol,
      notes: [
        `Turno ${sale.shiftId}`,
        sale.sellerName ? `Vendedor: ${sale.sellerName}` : '',
        sale.notes || '',
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 500),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  });
}

export function buildFinancialEntryFromCashMovement(params: {
  movement: CashDrawerMovement;
  shiftCode: string;
  dateIso?: string;
  nowIso?: string;
}): FinancialEntry {
  const { movement, shiftCode } = params;
  const dateIso = params.dateIso || getTodayIsoDate();
  const nowIso = params.nowIso || new Date().toISOString();
  const isSangria = movement.type === 'sangria';
  const safeId = `fin_cx_${movement.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`.slice(
    0,
    120
  );

  return {
    id: safeId,
    type: isSangria ? 'payable' : 'receivable',
    status: 'paid',
    category: 'outros',
    description: `${isSangria ? 'Sangria de Caixa' : 'Reforço de Caixa'} (${shiftCode}): ${movement.reason}`.slice(
      0,
      200
    ),
    counterpartyName: `Caixa Balcão (${movement.operatorName})`.slice(0, 160),
    issueDate: dateIso,
    dueDate: dateIso,
    paidDate: dateIso,
    amount: fromCents(toCents(movement.amount)),
    paidAmount: fromCents(toCents(movement.amount)),
    paymentMethod: 'Dinheiro',
    sourceType: 'manual',
    sourceLabel: shiftCode,
    notes: `Movimentação registrada no fechamento de caixa diário (${shiftCode}).`,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function buildPosSaleWhatsAppReceipt(params: {
  sale: PosSaleRecord;
  companyName?: string;
}): { message: string; url: string | null } {
  const { sale } = params;
  const company =
    params.companyName?.trim() || 'Tem de Tudo Auto Peças e Serviços';
  const lines: string[] = [
    `*${company}*`,
    `Comprovante de Venda Balcão *${sale.protocol}*`,
    `Cliente: ${sale.customerName}${
      sale.vehiclePlate ? ` · Placa ${sale.vehiclePlate}` : ''
    }`,
    '',
    '*Itens:*',
    ...sale.items.map(
      (it) =>
        `• ${formatQuantityBr(it.quantity)}x ${it.name} — ${formatCurrencyBRL(
          fromCents(Math.round(toCents(it.unitPrice) * it.quantity))
        )}`
    ),
    '',
  ];

  if (sale.discountValue > 0) {
    lines.push(`Subtotal: ${formatCurrencyBRL(sale.subtotal)}`);
    lines.push(`Desconto: -${formatCurrencyBRL(sale.discountValue)}`);
  }
  lines.push(`*Total Pago: ${formatCurrencyBRL(sale.total)}*`);
  lines.push(`Forma: ${formatPosPaymentSummaryText(sale.appliedByMethod)}`);
  if (sale.cashChange > 0) {
    lines.push(
      `Recebido em dinheiro: ${formatCurrencyBRL(sale.cashTendered)} · Troco: ${formatCurrencyBRL(sale.cashChange)}`
    );
  }
  lines.push('', 'Obrigado pela preferência!');

  const message = lines.join('\n');
  const digits = onlyDigits(sale.customerPhone);
  const waDigits =
    digits.length >= 12 && digits.startsWith('55')
      ? digits
      : digits.length === 10 || digits.length === 11
        ? `55${digits}`
        : null;

  return {
    message,
    url: waDigits
      ? `https://wa.me/${waDigits}?text=${encodeURIComponent(message)}`
      : null,
  };
}

export function generateNextShiftCode(
  existingShifts: CashRegisterShift[],
  todayIso = getTodayIsoDate()
): string {
  const compactDate = todayIso.replace(/-/g, '');
  const prefix = `CX-${compactDate}-`;
  let maxSeq = 0;
  for (const s of existingShifts) {
    if (s.shiftCode.startsWith(prefix)) {
      const seq = Number.parseInt(s.shiftCode.slice(prefix.length), 10);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(2, '0')}`;
}

export function createNewCashShift(params: {
  existingShifts: CashRegisterShift[];
  operatorName: string;
  operatorEmail?: string;
  openingFloat: number;
  nowIso?: string;
  todayIso?: string;
}): CashRegisterShift {
  const nowIso = params.nowIso || new Date().toISOString();
  const todayIso = params.todayIso || getTodayIsoDate();
  const shiftCode = generateNextShiftCode(params.existingShifts, todayIso);
  return {
    id: `shift_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    shiftCode,
    status: 'open',
    operatorName: params.operatorName.trim() || 'Operador Balcão',
    ...(params.operatorEmail ? { operatorEmail: params.operatorEmail } : {}),
    openedAtIso: nowIso,
    openingFloat: Math.max(0, fromCents(toCents(params.openingFloat))),
    movements: [],
    sales: [],
  };
}

export function loadPosCashShifts(): CashRegisterShift[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(POS_CASH_SHIFTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is CashRegisterShift =>
        Boolean(s) && typeof s === 'object' && typeof s.id === 'string' && typeof s.shiftCode === 'string'
    );
  } catch {
    return [];
  }
}

export function savePosCashShifts(
  shifts: CashRegisterShift[]
): CashRegisterShift[] {
  // Mantém até os 90 turnos mais recentes no localStorage
  const trimmed = shifts.slice(0, 90);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(
        POS_CASH_SHIFTS_STORAGE_KEY,
        JSON.stringify(trimmed)
      );
    } catch {
      // ignora erro de quota
    }
  }
  return trimmed;
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (s.includes(';') || s.includes('"')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function generateCashShiftCsv(shift: CashRegisterShift): string {
  const headers = [
    'Turno',
    'Tipo',
    'Data/Hora',
    'Protocolo/Ref',
    'Cliente/Descricao',
    'Placa',
    'Vendedor/Operador',
    'Forma Pagamento',
    'Valor (R$)',
  ];

  const rows: string[][] = [];

  for (const sale of shift.sales) {
    const dt = sale.createdAtIso.slice(0, 16).replace('T', ' ');
    rows.push([
      shift.shiftCode,
      'VENDA_PDV',
      dt,
      sale.protocol,
      sale.customerName,
      sale.vehiclePlate || '',
      sale.sellerName || shift.operatorName,
      formatPosPaymentSummaryText(sale.appliedByMethod),
      sale.total.toFixed(2).replace('.', ','),
    ]);
  }

  for (const mov of shift.movements) {
    const dt = mov.createdAtIso.slice(0, 16).replace('T', ' ');
    const signed = mov.type === 'sangria' ? -mov.amount : mov.amount;
    rows.push([
      shift.shiftCode,
      mov.type === 'sangria' ? 'SANGRIA' : 'REFORCO',
      dt,
      mov.id.slice(0, 12),
      mov.reason,
      '',
      mov.operatorName,
      'Dinheiro',
      signed.toFixed(2).replace('.', ','),
    ]);
  }

  return [headers, ...rows]
    .map((r) => r.map(escapeCsvCell).join(';'))
    .join('\n');
}

export function formatIsoDateTimeBr(iso?: string): string {
  if (!iso) return '—';
  const m = iso.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (m) return `${formatIsoDateBr(m[1])} ${m[2]}`;
  return iso;
}
