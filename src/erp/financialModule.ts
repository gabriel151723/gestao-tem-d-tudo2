import { formatCurrencyBRL, type Order } from './erpLogic';
import { fromCents, toCents } from './pricingAndWhatsApp';
import type { PublicBidItem } from './biddingModule';
import { calculateBidFinancials } from './biddingModule';
import type { PurchaseInvoiceRecord } from './nfeXmlImporter';
import { normalizeRegistrationDocId } from './auxiliaryRegistrations';

export const FINANCIAL_ENTRIES_STORAGE_KEY = 'tem_de_tudo_financial_entries_v1';

export type FinancialEntryType = 'receivable' | 'payable';
export type FinancialEntryStatus = 'pending' | 'partial' | 'paid' | 'canceled';
export type FinancialCategory =
  | 'venda_balcao'
  | 'licitacao_empenho'
  | 'ordem_servico'
  | 'compra_mercadoria'
  | 'despesa_fixa'
  | 'imposto_taxa'
  | 'fornecedor_servico'
  | 'outros';
export type FinancialSourceType =
  | 'manual'
  | 'order'
  | 'purchase_invoice'
  | 'bid'
  | 'service_order';

export interface FinancialEntry {
  id: string;
  type: FinancialEntryType;
  status: FinancialEntryStatus;
  category: FinancialCategory;
  description: string;
  counterpartyName: string;
  counterpartyDocument?: string;
  issueDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  paidDate?: string; // YYYY-MM-DD
  amount: number;
  paidAmount: number;
  paymentMethod?: string;
  installmentNumber?: number;
  installmentTotal?: number;
  sourceType: FinancialSourceType;
  sourceId?: string;
  sourceLabel?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export const FINANCIAL_TYPE_LABELS: Record<FinancialEntryType, string> = {
  receivable: 'A Receber',
  payable: 'A Pagar',
};

export const FINANCIAL_STATUS_LABELS: Record<FinancialEntryStatus, string> = {
  pending: 'Em Aberto',
  partial: 'Parcial',
  paid: 'Quitado',
  canceled: 'Cancelado',
};

export const FINANCIAL_CATEGORY_LABELS: Record<FinancialCategory, string> = {
  venda_balcao: 'Venda Balcão / Pedido',
  licitacao_empenho: 'Licitação / Empenho Público',
  ordem_servico: 'Ordem de Serviço (Oficina)',
  compra_mercadoria: 'Compra de Peças (XML / Fornecedor)',
  despesa_fixa: 'Despesa Fixa (Aluguel / Energia / Folha)',
  imposto_taxa: 'Impostos / DAS / Taxas',
  fornecedor_servico: 'Serviço Terceirizado / Frete',
  outros: 'Outras Movimentações',
};

export const FINANCIAL_PAYMENT_METHOD_OPTIONS: readonly string[] = [
  'PIX',
  'Transferência / Empenho',
  'Boleto Bancário',
  'Cartão de Crédito',
  'Cartão de Débito',
  'Dinheiro',
  'Cheque',
  'Outro',
];

const VALID_TYPES: readonly FinancialEntryType[] = ['receivable', 'payable'];
const VALID_STATUSES: readonly FinancialEntryStatus[] = [
  'pending',
  'partial',
  'paid',
  'canceled',
];
const VALID_CATEGORIES: readonly FinancialCategory[] = [
  'venda_balcao',
  'licitacao_empenho',
  'ordem_servico',
  'compra_mercadoria',
  'despesa_fixa',
  'imposto_taxa',
  'fornecedor_servico',
  'outros',
];
const VALID_SOURCES: readonly FinancialSourceType[] = [
  'manual',
  'order',
  'purchase_invoice',
  'bid',
  'service_order',
];

export function isValidIsoDate(val?: string): boolean {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const base = isValidIsoDate(isoDate) ? isoDate : getTodayIsoDate();
  const [y, m, d] = base.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function formatIsoDateBr(isoDate?: string): string {
  if (!isoDate) return '—';
  const match = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function isFinancialEntryOverdue(
  entry: FinancialEntry,
  todayIso = getTodayIsoDate()
): boolean {
  if (entry.status === 'paid' || entry.status === 'canceled') return false;
  if (!isValidIsoDate(entry.dueDate)) return false;
  return entry.dueDate < todayIso;
}

export function getEntryRemainingAmount(entry: FinancialEntry): number {
  if (entry.status === 'paid' || entry.status === 'canceled') return 0;
  const remCents = Math.max(0, toCents(entry.amount) - toCents(entry.paidAmount));
  return fromCents(remCents);
}

export function validateFinancialEntryDraft(draft: {
  type: string;
  category: string;
  description: string;
  counterpartyName: string;
  issueDate: string;
  dueDate: string;
  amount: number | string;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!VALID_TYPES.includes(draft.type as FinancialEntryType)) {
    errors.type = 'Selecione Contas a Receber ou Contas a Pagar.';
  }
  if (!VALID_CATEGORIES.includes(draft.category as FinancialCategory)) {
    errors.category = 'Selecione uma categoria válida.';
  }
  const desc = String(draft.description || '').trim();
  if (desc.length < 3) {
    errors.description = 'Informe uma descrição com pelo menos 3 caracteres.';
  } else if (desc.length > 200) {
    errors.description = 'Descrição deve ter no máximo 200 caracteres.';
  }
  const cp = String(draft.counterpartyName || '').trim();
  if (cp.length < 2) {
    errors.counterpartyName = 'Informe o cliente, órgão ou fornecedor.';
  } else if (cp.length > 160) {
    errors.counterpartyName = 'Nome deve ter no máximo 160 caracteres.';
  }
  if (!isValidIsoDate(draft.issueDate)) {
    errors.issueDate = 'Informe a data de emissão válida (AAAA-MM-DD).';
  }
  if (!isValidIsoDate(draft.dueDate)) {
    errors.dueDate = 'Informe a data de vencimento válida (AAAA-MM-DD).';
  }
  const parsedAmount = Number(draft.amount);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    errors.amount = 'Informe um valor maior que R$ 0,00.';
  } else if (parsedAmount > 100000000) {
    errors.amount = 'Valor acima do limite permitido.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function toFirestoreFinancialEntryPayload(
  entry: FinancialEntry
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const safeId = normalizeRegistrationDocId(entry.id, 'FIN');
  const safeAmount = fromCents(
    Math.min(10000000000, Math.max(0, toCents(entry.amount)))
  );
  const safePaidAmount = fromCents(
    Math.min(toCents(safeAmount), Math.max(0, toCents(entry.paidAmount)))
  );
  const safeType: FinancialEntryType = VALID_TYPES.includes(entry.type)
    ? entry.type
    : 'receivable';
  const safeStatus: FinancialEntryStatus = VALID_STATUSES.includes(entry.status)
    ? entry.status
    : 'pending';
  const safeCategory: FinancialCategory = VALID_CATEGORIES.includes(
    entry.category
  )
    ? entry.category
    : 'outros';
  const safeSourceType: FinancialSourceType = VALID_SOURCES.includes(
    entry.sourceType
  )
    ? entry.sourceType
    : 'manual';

  const cleanIssueDate = isValidIsoDate(entry.issueDate)
    ? entry.issueDate.trim()
    : getTodayIsoDate();
  const cleanDueDate = isValidIsoDate(entry.dueDate)
    ? entry.dueDate.trim()
    : cleanIssueDate;

  return {
    id: safeId,
    type: safeType,
    status: safeStatus,
    category: safeCategory,
    description: String(entry.description || 'Lançamento financeiro')
      .trim()
      .slice(0, 200),
    counterpartyName: String(entry.counterpartyName || 'Não informado')
      .trim()
      .slice(0, 160),
    ...(entry.counterpartyDocument?.trim()
      ? {
          counterpartyDocument: entry.counterpartyDocument.trim().slice(0, 40),
        }
      : {}),
    issueDate: cleanIssueDate,
    dueDate: cleanDueDate,
    ...(entry.paidDate && isValidIsoDate(entry.paidDate)
      ? { paidDate: entry.paidDate.trim() }
      : {}),
    amount: safeAmount,
    paidAmount: safePaidAmount,
    ...(entry.paymentMethod?.trim()
      ? { paymentMethod: entry.paymentMethod.trim().slice(0, 80) }
      : {}),
    ...(typeof entry.installmentNumber === 'number' &&
    entry.installmentNumber >= 1
      ? {
          installmentNumber: Math.min(
            120,
            Math.floor(entry.installmentNumber)
          ),
        }
      : {}),
    ...(typeof entry.installmentTotal === 'number' &&
    entry.installmentTotal >= 1
      ? {
          installmentTotal: Math.min(120, Math.floor(entry.installmentTotal)),
        }
      : {}),
    sourceType: safeSourceType,
    ...(entry.sourceId?.trim()
      ? { sourceId: entry.sourceId.trim().slice(0, 128) }
      : {}),
    ...(entry.sourceLabel?.trim()
      ? { sourceLabel: entry.sourceLabel.trim().slice(0, 120) }
      : {}),
    ...(entry.notes?.trim()
      ? { notes: entry.notes.trim().slice(0, 500) }
      : {}),
    createdAt: (entry.createdAt || nowIso).slice(0, 80),
    updatedAt: (entry.updatedAt || nowIso).slice(0, 80),
  };
}

export function normalizeFirestoreFinancialEntry(
  docId: string,
  raw: Record<string, unknown>
): FinancialEntry | null {
  const description = String(raw.description || '').trim();
  if (!description) return null;
  const nowIso = new Date().toISOString();
  const type = VALID_TYPES.includes(raw.type as FinancialEntryType)
    ? (raw.type as FinancialEntryType)
    : 'receivable';
  const status = VALID_STATUSES.includes(raw.status as FinancialEntryStatus)
    ? (raw.status as FinancialEntryStatus)
    : 'pending';
  const category = VALID_CATEGORIES.includes(raw.category as FinancialCategory)
    ? (raw.category as FinancialCategory)
    : 'outros';
  const sourceType = VALID_SOURCES.includes(
    raw.sourceType as FinancialSourceType
  )
    ? (raw.sourceType as FinancialSourceType)
    : 'manual';
  const amount = Math.max(0, Number(raw.amount) || 0);
  const paidAmount = Math.min(amount, Math.max(0, Number(raw.paidAmount) || 0));

  return {
    id: String(raw.id || docId),
    type,
    status,
    category,
    description,
    counterpartyName: String(raw.counterpartyName || 'Não informado').trim(),
    ...(raw.counterpartyDocument
      ? { counterpartyDocument: String(raw.counterpartyDocument).trim() }
      : {}),
    issueDate: isValidIsoDate(String(raw.issueDate || ''))
      ? String(raw.issueDate).trim()
      : getTodayIsoDate(),
    dueDate: isValidIsoDate(String(raw.dueDate || ''))
      ? String(raw.dueDate).trim()
      : getTodayIsoDate(),
    ...(raw.paidDate && isValidIsoDate(String(raw.paidDate))
      ? { paidDate: String(raw.paidDate).trim() }
      : {}),
    amount: fromCents(toCents(amount)),
    paidAmount: fromCents(toCents(paidAmount)),
    ...(raw.paymentMethod
      ? { paymentMethod: String(raw.paymentMethod).trim() }
      : {}),
    ...(typeof raw.installmentNumber === 'number'
      ? { installmentNumber: Math.floor(raw.installmentNumber) }
      : {}),
    ...(typeof raw.installmentTotal === 'number'
      ? { installmentTotal: Math.floor(raw.installmentTotal) }
      : {}),
    sourceType,
    ...(raw.sourceId ? { sourceId: String(raw.sourceId).trim() } : {}),
    ...(raw.sourceLabel ? { sourceLabel: String(raw.sourceLabel).trim() } : {}),
    ...(raw.notes ? { notes: String(raw.notes).trim() } : {}),
    createdAt: String(raw.createdAt || nowIso),
    updatedAt: String(raw.updatedAt || nowIso),
  };
}

/**
 * Gera lançamentos de Contas a Receber a partir de um pedido concluído,
 * dividindo exatamente em centavos quando houver parcelamento (crédito/boleto).
 */
export function buildReceivablesFromOrder(order: Order): FinancialEntry[] {
  const totalCents = toCents(order.finalTotal || 0);
  if (totalCents <= 0) return [];

  const nowIso = new Date().toISOString();
  const baseDate =
    typeof order.createdAtMs === 'number' && order.createdAtMs > 0
      ? new Date(order.createdAtMs).toISOString().slice(0, 10)
      : getTodayIsoDate();

  const installments = Math.min(
    12,
    Math.max(1, Math.floor(Number(order.paymentInstallments) || 1))
  );
  const perInstallmentCents = Math.floor(totalCents / installments);
  const remainderCents = totalCents - perInstallmentCents * installments;

  const isPixOrCash = /pix|dinheiro|d[eé]bito/i.test(
    `${order.invoicePaymentType || ''} ${order.paymentTerms || ''}`
  );
  const isBidOrder = /ORIGEM LICITA[CÇ][AÃ]O/i.test(order.notes || '');

  const entries: FinancialEntry[] = [];
  for (let i = 1; i <= installments; i++) {
    const cents =
      i === 1 ? perInstallmentCents + remainderCents : perInstallmentCents;
    const dueDays =
      installments === 1 ? (isPixOrCash ? 0 : 30) : i * 30;
    const dueDate = addDaysToIsoDate(baseDate, dueDays);
    const id = normalizeRegistrationDocId(
      `FIN-ORD-${order.canonicalId || order.id}-P${i}`,
      'FIN'
    );
    const amount = fromCents(cents);
    const protocolLabel = order.protocol || order.id;

    entries.push({
      id,
      type: 'receivable',
      status: isPixOrCash && installments === 1 ? 'paid' : 'pending',
      category: isBidOrder ? 'licitacao_empenho' : 'venda_balcao',
      description:
        installments > 1
          ? `Pedido ${protocolLabel} — Parcela ${i}/${installments}`
          : `Pedido ${protocolLabel} — ${order.vehicleInfo || 'Venda de Peças/Serviços'}`,
      counterpartyName: order.customerName || 'Cliente',
      ...(order.customerDocument
        ? { counterpartyDocument: order.customerDocument }
        : {}),
      issueDate: baseDate,
      dueDate,
      ...(isPixOrCash && installments === 1 ? { paidDate: baseDate } : {}),
      amount,
      paidAmount: isPixOrCash && installments === 1 ? amount : 0,
      paymentMethod:
        order.invoicePaymentType ||
        order.paymentTerms ||
        (isPixOrCash ? 'PIX' : 'Boleto Bancário'),
      installmentNumber: i,
      installmentTotal: installments,
      sourceType: 'order',
      sourceId: order.canonicalId || order.id,
      sourceLabel: protocolLabel,
      notes: `Gerado automaticamente do pedido ${protocolLabel}.`,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  return entries;
}

/**
 * Gera lançamento de Contas a Pagar a partir de uma NF-e de compra importada via XML.
 */
export function buildPayableFromPurchaseInvoice(
  invoice: PurchaseInvoiceRecord,
  dueOffsetDays = 30
): FinancialEntry | null {
  const totalCents = toCents(invoice.totalAmount || 0);
  if (totalCents <= 0) return null;
  const nowIso = new Date().toISOString();
  const issueDate = isValidIsoDate(invoice.issueDate)
    ? invoice.issueDate
    : getTodayIsoDate();
  const dueDate = addDaysToIsoDate(issueDate, dueOffsetDays);
  const id = normalizeRegistrationDocId(`FIN-NFE-${invoice.id}`, 'FIN');

  return {
    id,
    type: 'payable',
    status: 'pending',
    category: 'compra_mercadoria',
    description: `NF-e Compra nº ${invoice.invoiceNumber}/${invoice.series} — ${invoice.itemsCount} item(ns)`,
    counterpartyName: invoice.supplierName,
    ...(invoice.supplierCnpj
      ? { counterpartyDocument: invoice.supplierCnpj }
      : {}),
    issueDate,
    dueDate,
    amount: fromCents(totalCents),
    paidAmount: 0,
    paymentMethod: 'Boleto Bancário',
    sourceType: 'purchase_invoice',
    sourceId: invoice.id,
    sourceLabel: `NF-e ${invoice.invoiceNumber}`,
    notes: `Importação XML chave ${invoice.accessKey.slice(-12)}.`,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Gera lançamento de Contas a Receber a partir de uma Licitação empenhada/faturada.
 */
export function buildReceivableFromBid(
  bid: PublicBidItem
): FinancialEntry | null {
  const eligibleStatuses: PublicBidItem['status'][] = [
    'empenhado',
    'em_entrega',
    'faturado_aguardando_pagamento',
    'pago_concluido',
  ];
  if (!eligibleStatuses.includes(bid.status)) return null;
  const fin = calculateBidFinancials(bid.items);
  const totalCents = toCents(fin.offeredTotal);
  if (totalCents <= 0) return null;

  const nowIso = new Date().toISOString();
  const issueDate = isValidIsoDate(bid.commitmentDate)
    ? bid.commitmentDate!
    : getTodayIsoDate();
  const dueDate = isValidIsoDate(bid.paymentForecastDate)
    ? bid.paymentForecastDate!
    : addDaysToIsoDate(issueDate, 30);
  const isPaid = bid.status === 'pago_concluido';
  const amount = fromCents(totalCents);
  const id = normalizeRegistrationDocId(`FIN-BID-${bid.id}`, 'FIN');

  return {
    id,
    type: 'receivable',
    status: isPaid ? 'paid' : 'pending',
    category: 'licitacao_empenho',
    description: `Licitação ${bid.processNumber}${bid.commitmentNumber ? ` · NE ${bid.commitmentNumber}` : ''}`,
    counterpartyName: bid.agencyName,
    ...(bid.agencyCnpj ? { counterpartyDocument: bid.agencyCnpj } : {}),
    issueDate,
    dueDate,
    ...(isPaid ? { paidDate: dueDate } : {}),
    amount,
    paidAmount: isPaid ? amount : 0,
    paymentMethod: 'Transferência / Empenho',
    sourceType: 'bid',
    sourceId: bid.id,
    sourceLabel: bid.processNumber,
    notes: bid.objectSummary.slice(0, 400),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Calcula quantos e quais lançamentos novos podem ser sincronizados sem duplicidade
 * a partir de Pedidos concluídos, NF-es de compra e Licitações empenhadas.
 */
export function computePendingFinancialSyncBatch(params: {
  orders: Order[];
  purchaseInvoices: PurchaseInvoiceRecord[];
  bids: PublicBidItem[];
  existingEntries: FinancialEntry[];
}): FinancialEntry[] {
  const existingKeys = new Set<string>();
  const existingIds = new Set<string>();
  for (const e of params.existingEntries) {
    existingIds.add(e.id);
    if (e.sourceId && e.sourceType !== 'manual') {
      existingKeys.add(`${e.sourceType}:${e.sourceId}`);
    }
  }

  const toCreate: FinancialEntry[] = [];

  for (const order of params.orders) {
    if (order.isSimulation) continue;
    const isConcluded =
      order.canonicalStatus === 'venda_concluida' ||
      order.status === 'Venda Concluída';
    if (!isConcluded) continue;
    const sourceKey = `order:${order.canonicalId || order.id}`;
    if (existingKeys.has(sourceKey)) continue;
    const created = buildReceivablesFromOrder(order).filter(
      (e) => !existingIds.has(e.id)
    );
    toCreate.push(...created);
  }

  for (const inv of params.purchaseInvoices) {
    const sourceKey = `purchase_invoice:${inv.id}`;
    if (existingKeys.has(sourceKey)) continue;
    const payable = buildPayableFromPurchaseInvoice(inv);
    if (payable && !existingIds.has(payable.id)) {
      toCreate.push(payable);
    }
  }

  for (const bid of params.bids) {
    // Se a licitação já tem pedido vinculado, o pedido concluído já gera o recebível
    if (bid.linkedOrderId) continue;
    const sourceKey = `bid:${bid.id}`;
    if (existingKeys.has(sourceKey)) continue;
    const rec = buildReceivableFromBid(bid);
    if (rec && !existingIds.has(rec.id)) {
      toCreate.push(rec);
    }
  }

  return toCreate;
}

export interface FinancialSummaryMetrics {
  totalReceivableOpen: number;
  totalPayableOpen: number;
  overdueReceivable: number;
  overduePayable: number;
  overdueCount: number;
  dueSoonCount: number;
  realizedInflow: number;
  realizedOutflow: number;
  netCashFlow: number;
  projectedBalance: number;
}

export function computeFinancialSummary(
  entries: FinancialEntry[],
  todayIso = getTodayIsoDate()
): FinancialSummaryMetrics {
  const soonIso = addDaysToIsoDate(todayIso, 7);
  let receivableOpenCents = 0;
  let payableOpenCents = 0;
  let overdueRecCents = 0;
  let overduePayCents = 0;
  let overdueCount = 0;
  let dueSoonCount = 0;
  let inflowCents = 0;
  let outflowCents = 0;

  for (const e of entries) {
    if (e.status === 'canceled') continue;
    const amountCents = toCents(e.amount);
    const paidCents = toCents(e.paidAmount);
    const openCents =
      e.status === 'paid' ? 0 : Math.max(0, amountCents - paidCents);

    if (e.type === 'receivable') {
      inflowCents += paidCents;
      receivableOpenCents += openCents;
      if (openCents > 0 && e.dueDate < todayIso) {
        overdueRecCents += openCents;
        overdueCount += 1;
      } else if (
        openCents > 0 &&
        e.dueDate >= todayIso &&
        e.dueDate <= soonIso
      ) {
        dueSoonCount += 1;
      }
    } else {
      outflowCents += paidCents;
      payableOpenCents += openCents;
      if (openCents > 0 && e.dueDate < todayIso) {
        overduePayCents += openCents;
        overdueCount += 1;
      } else if (
        openCents > 0 &&
        e.dueDate >= todayIso &&
        e.dueDate <= soonIso
      ) {
        dueSoonCount += 1;
      }
    }
  }

  const netCents = inflowCents - outflowCents;
  const projectedCents = netCents + receivableOpenCents - payableOpenCents;

  return {
    totalReceivableOpen: fromCents(receivableOpenCents),
    totalPayableOpen: fromCents(payableOpenCents),
    overdueReceivable: fromCents(overdueRecCents),
    overduePayable: fromCents(overduePayCents),
    overdueCount,
    dueSoonCount,
    realizedInflow: fromCents(inflowCents),
    realizedOutflow: fromCents(outflowCents),
    netCashFlow: fromCents(netCents),
    projectedBalance: fromCents(projectedCents),
  };
}

export interface MonthlyCashFlowPoint {
  monthKey: string; // YYYY-MM
  label: string; // Ex: Dez/26
  entradas: number;
  saidas: number;
  saldo: number;
}

const SHORT_MONTHS = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

export function formatMonthShortPtBr(yyyyMm: string): string {
  const m = yyyyMm.match(/^(\d{4})-(\d{2})$/);
  if (!m) return yyyyMm;
  const idx = Number.parseInt(m[2], 10) - 1;
  return `${SHORT_MONTHS[idx] || m[2]}/${m[1].slice(-2)}`;
}

export function computeMonthlyCashFlowSeries(
  entries: FinancialEntry[],
  monthsBack = 6
): MonthlyCashFlowPoint[] {
  const now = new Date();
  const buckets = new Map<string, { inCents: number; outCents: number }>();

  for (let i = monthsBack - 1; i >= 0; i--) {
    const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    buckets.set(key, { inCents: 0, outCents: 0 });
  }

  for (const e of entries) {
    if (e.status === 'canceled') continue;
    const refDate =
      e.status === 'paid' && e.paidDate ? e.paidDate : e.dueDate;
    const monthKey = refDate.slice(0, 7);
    if (!buckets.has(monthKey)) {
      // Também inclui meses futuros se já houver lançamentos agendados
      if (monthKey >= getTodayIsoDate().slice(0, 7)) {
        buckets.set(monthKey, { inCents: 0, outCents: 0 });
      } else {
        continue;
      }
    }
    const bucket = buckets.get(monthKey)!;
    const cents = toCents(e.amount);
    if (e.type === 'receivable') {
      bucket.inCents += cents;
    } else {
      bucket.outCents += cents;
    }
  }

  return Array.from(buckets.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-8)
    .map(([monthKey, val]) => ({
      monthKey,
      label: formatMonthShortPtBr(monthKey),
      entradas: fromCents(val.inCents),
      saidas: fromCents(val.outCents),
      saldo: fromCents(val.inCents - val.outCents),
    }));
}

function escapeCsvCell(value: string | number | undefined): string {
  const str = String(value ?? '').replace(/"/g, '""');
  return `"${str}"`;
}

export function generateFinancialCsv(entries: FinancialEntry[]): string {
  const headers = [
    'Tipo',
    'Status',
    'Categoria',
    'Descrição',
    'Cliente / Fornecedor',
    'CPF/CNPJ',
    'Emissão',
    'Vencimento',
    'Data Pagamento',
    'Valor (R$)',
    'Valor Pago (R$)',
    'Saldo em Aberto (R$)',
    'Forma de Pagamento',
    'Origem',
    'Observações',
  ];

  const rows = entries.map((e) => [
    FINANCIAL_TYPE_LABELS[e.type],
    FINANCIAL_STATUS_LABELS[e.status],
    FINANCIAL_CATEGORY_LABELS[e.category],
    e.description,
    e.counterpartyName,
    e.counterpartyDocument || '',
    formatIsoDateBr(e.issueDate),
    formatIsoDateBr(e.dueDate),
    e.paidDate ? formatIsoDateBr(e.paidDate) : '',
    formatCurrencyBRL(e.amount),
    formatCurrencyBRL(e.paidAmount),
    formatCurrencyBRL(getEntryRemainingAmount(e)),
    e.paymentMethod || '',
    e.sourceLabel || e.sourceType,
    e.notes || '',
  ]);

  return (
    '\uFEFF' +
    [headers, ...rows]
      .map((line) => line.map(escapeCsvCell).join(';'))
      .join('\n')
  );
}
