import {
  calculateQuoteTotals,
  formatCurrencyBRL,
  type CanonicalQuoteStatus,
  type Order,
} from './erpLogic';
import { fromCents, toCents } from './pricingAndWhatsApp';
import type { PublicBidItem } from './biddingModule';
import { calculateBidFinancials } from './biddingModule';
import type { PurchaseInvoiceRecord } from './nfeXmlImporter';
import {
  calculateServiceOrderFinancials,
  type ServiceOrderRecord,
} from './serviceOrderModule';
import { normalizeRegistrationDocId } from './auxiliaryRegistrations';
import { doesLinkedOrderMatch } from './crossModuleStatusSync';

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

export function formatLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayIsoDate(): string {
  return formatLocalIsoDate(new Date());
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

export const ELIGIBLE_BID_FINANCIAL_STATUSES: readonly PublicBidItem['status'][] = [
  'empenhado',
  'em_entrega',
  'faturado_aguardando_pagamento',
  'pago_concluido',
];

export interface FinancialSyncPlan {
  upsert: FinancialEntry[];
  cancel: FinancialEntry[];
}

function appendAuditNote(existing: string | undefined, addition: string): string {
  const cleanAdd = addition.trim();
  const base = String(existing || '').trim();
  if (!base) return cleanAdd.slice(0, 500);
  if (base.includes(cleanAdd)) return base.slice(0, 500);
  return `${base} | ${cleanAdd}`.slice(0, 500);
}

function buildCanceledFinancialEntry(
  entry: FinancialEntry,
  reasonNote: string,
  nowIso: string
): FinancialEntry {
  const next: FinancialEntry = {
    ...entry,
    status: 'canceled',
    paidAmount: 0,
    notes: appendAuditNote(entry.notes, reasonNote),
    updatedAt: nowIso,
  };
  delete next.paidDate;
  return next;
}

/**
 * Calcula o valor efetivo de um pedido para Financeiro e Relatórios.
 * Usa `order.finalTotal` quando preenchido e positivo; caso contrário, recalcula
 * com precisão em centavos a partir dos itens (incluindo quantidades decimais),
 * desconto e frete.
 */
export function getOrderEffectiveFinalTotal(order: Order): number {
  const explicit = Number(order.finalTotal);
  if (Number.isFinite(explicit) && explicit > 0) {
    return fromCents(toCents(explicit));
  }
  if (Array.isArray(order.items) && order.items.length > 0) {
    const calc = calculateQuoteTotals(
      order.items,
      {},
      Number(order.discountPercent) || 0,
      Number(order.freightCost) || 0
    );
    return Math.max(0, calc.finalTotal);
  }
  return 0;
}

/**
 * Gera lançamentos de Contas a Receber a partir de um pedido concluído,
 * dividindo exatamente em centavos quando houver parcelamento (crédito/boleto).
 */
export function buildReceivablesFromOrder(
  order: Order,
  options?: { saleDateIso?: string; nowIso?: string }
): FinancialEntry[] {
  const effectiveTotal = getOrderEffectiveFinalTotal(order);
  const totalCents = toCents(effectiveTotal);
  if (totalCents <= 0) return [];

  const nowIso = options?.nowIso || new Date().toISOString();
  const updatedDateCandidate =
    typeof order.updatedAt === 'string' ? order.updatedAt.slice(0, 10) : '';
  const baseDate =
    options?.saleDateIso && isValidIsoDate(options.saleDateIso)
      ? options.saleDateIso
      : isValidIsoDate(updatedDateCandidate)
        ? updatedDateCandidate
        : typeof order.createdAtMs === 'number' && order.createdAtMs > 0
          ? formatLocalIsoDate(new Date(order.createdAtMs))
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
  const notesText = order.notes || '';
  const isBidOrder = /ORIGEM LICITA[CÇ][AÃ]O/i.test(notesText);
  const isWorkshopOrder = /ORIGEM OFICINA|ORIGEM OS\b/i.test(notesText);
  const category: FinancialCategory = isBidOrder
    ? 'licitacao_empenho'
    : isWorkshopOrder
      ? 'ordem_servico'
      : 'venda_balcao';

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
      category,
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
 * Gera um ou mais lançamentos de Contas a Pagar a partir de uma NF-e de compra (XML).
 * Quando o XML trouxer duplicatas reais (<cobr><dup>), cria 1 título por parcela com
 * vencimento e valor exatos da nota; caso contrário, gera 1 título padrão (+dueOffsetDays).
 */
export function buildPayablesFromPurchaseInvoice(
  invoice: PurchaseInvoiceRecord,
  dueOffsetDays = 30,
  nowIso = new Date().toISOString()
): FinancialEntry[] {
  const issueDate = isValidIsoDate(invoice.issueDate)
    ? invoice.issueDate
    : getTodayIsoDate();
  const paymentMethod = invoice.paymentMethodHint?.trim() || 'Boleto Bancário';
  const validInstallments = (invoice.installments || []).filter(
    (dup) => isValidIsoDate(dup.dueDate) && toCents(dup.amount || 0) > 0
  );

  if (validInstallments.length > 0) {
    const totalCount = validInstallments.length;
    return validInstallments.map((dup, idx) => {
      const installmentNum = idx + 1;
      const amount = fromCents(toCents(dup.amount));
      const id =
        totalCount === 1
          ? normalizeRegistrationDocId(`FIN-NFE-${invoice.id}`, 'FIN')
          : normalizeRegistrationDocId(
              `FIN-NFE-${invoice.id}-P${installmentNum}`,
              'FIN'
            );
      const dupLabel = dup.number?.trim() ? ` (Dup. ${dup.number.trim()})` : '';
      return {
        id,
        type: 'payable',
        status: 'pending',
        category: 'compra_mercadoria',
        description:
          totalCount > 1
            ? `NF-e Compra nº ${invoice.invoiceNumber}/${invoice.series} — Parcela ${installmentNum}/${totalCount}${dupLabel}`
            : `NF-e Compra nº ${invoice.invoiceNumber}/${invoice.series}${dupLabel} — ${invoice.itemsCount} item(ns)`,
        counterpartyName: invoice.supplierName,
        ...(invoice.supplierCnpj
          ? { counterpartyDocument: invoice.supplierCnpj }
          : {}),
        issueDate,
        dueDate: dup.dueDate,
        amount,
        paidAmount: 0,
        paymentMethod,
        installmentNumber: installmentNum,
        installmentTotal: totalCount,
        sourceType: 'purchase_invoice',
        sourceId: invoice.id,
        sourceLabel: `NF-e ${invoice.invoiceNumber}`,
        notes: `Importação XML chave ${invoice.accessKey.slice(-12)} · Duplicata ${dup.number || installmentNum}/${totalCount}.`,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    });
  }

  const totalCents = toCents(invoice.totalAmount || 0);
  if (totalCents <= 0) return [];
  const dueDate = addDaysToIsoDate(issueDate, dueOffsetDays);
  const id = normalizeRegistrationDocId(`FIN-NFE-${invoice.id}`, 'FIN');

  return [
    {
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
      paymentMethod,
      sourceType: 'purchase_invoice',
      sourceId: invoice.id,
      sourceLabel: `NF-e ${invoice.invoiceNumber}`,
      notes: `Importação XML chave ${invoice.accessKey.slice(-12)}.`,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}

/**
 * Compatibilidade: retorna o primeiro título gerado pela NF-e de compra.
 */
export function buildPayableFromPurchaseInvoice(
  invoice: PurchaseInvoiceRecord,
  dueOffsetDays = 30,
  nowIso = new Date().toISOString()
): FinancialEntry | null {
  return buildPayablesFromPurchaseInvoice(invoice, dueOffsetDays, nowIso)[0] || null;
}

/**
 * Gera lançamento de Contas a Receber a partir de uma Licitação empenhada/faturada.
 */
export function buildReceivableFromBid(
  bid: PublicBidItem,
  nowIso = new Date().toISOString()
): FinancialEntry | null {
  if (!ELIGIBLE_BID_FINANCIAL_STATUSES.includes(bid.status)) return null;
  const fin = calculateBidFinancials(bid.items);
  const totalCents = toCents(fin.offeredTotal);
  if (totalCents <= 0) return null;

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
    ...(isPaid ? { paidDate: getTodayIsoDate() } : {}),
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
 * Gera lançamento de Contas a Receber a partir de uma Ordem de Serviço (Oficina)
 * entregue diretamente sem pedido comercial vinculado.
 */
export function buildReceivableFromServiceOrder(
  os: ServiceOrderRecord,
  nowIso = new Date().toISOString()
): FinancialEntry | null {
  if (os.status !== 'entregue') return null;
  if (os.linkedOrderId) return null;
  const fin = calculateServiceOrderFinancials(os.items, os.discountValue || 0);
  const totalCents = toCents(fin.total);
  if (totalCents <= 0) return null;

  const issueDate = isValidIsoDate(os.completedDate)
    ? os.completedDate!
    : isValidIsoDate(os.entryDate)
      ? os.entryDate
      : getTodayIsoDate();
  const dueDate = issueDate;
  const id = normalizeRegistrationDocId(`FIN-OS-${os.id}`, 'FIN');

  return {
    id,
    type: 'receivable',
    status: 'pending',
    category: 'ordem_servico',
    description: `${os.osNumber} — ${os.vehicleModel}${os.vehiclePlate ? ` (${os.vehiclePlate})` : ''}`,
    counterpartyName: os.customerName || 'Cliente Oficina',
    ...(os.customerDocument ? { counterpartyDocument: os.customerDocument } : {}),
    issueDate,
    dueDate,
    amount: fromCents(totalCents),
    paidAmount: 0,
    paymentMethod: 'PIX',
    sourceType: 'service_order',
    sourceId: os.id,
    sourceLabel: os.osNumber,
    notes: `Gerado automaticamente da Ordem de Serviço ${os.osNumber}.`,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function hasPendingEntryChanged(
  existing: FinancialEntry,
  candidate: FinancialEntry
): boolean {
  return (
    toCents(existing.amount) !== toCents(candidate.amount) ||
    existing.dueDate !== candidate.dueDate ||
    existing.issueDate !== candidate.issueDate ||
    existing.description !== candidate.description ||
    existing.counterpartyName !== candidate.counterpartyName ||
    existing.category !== candidate.category ||
    (existing.paymentMethod || '') !== (candidate.paymentMethod || '')
  );
}

/**
 * Planeja sincronização automática do Financeiro quando um Pedido muda de status ou é excluído.
 * - `venda_concluida`: cria/atualiza parcelas a receber (evita duplicidade com licitação/OS já quitada).
 * - Saída de `venda_concluida` / cancelamento / exclusão: cancela lançamentos vinculados.
 */
export function planOrderFinancialSync(params: {
  order: Order;
  action: 'status_changed' | 'deleted';
  targetStatus?: CanonicalQuoteStatus;
  existingEntries: FinancialEntry[];
  linkedBids?: PublicBidItem[];
  linkedServiceOrders?: ServiceOrderRecord[];
  reason?: string;
  saleDateIso?: string;
  nowIso?: string;
}): FinancialSyncPlan {
  const nowIso = params.nowIso || new Date().toISOString();
  const orderKey = params.order.canonicalId || params.order.id;
  const orderIds = new Set([orderKey, params.order.id, params.order.protocol].filter(Boolean));
  const orderEntries = params.existingEntries.filter(
    (e) =>
      e.sourceType === 'order' &&
      (e.sourceId === orderKey || e.sourceId === params.order.id)
  );

  // Simulações nunca geram financeiro (e cancelam qualquer resquício)
  if (params.order.isSimulation) {
    return {
      upsert: [],
      cancel: orderEntries
        .filter((e) => e.status !== 'canceled')
        .map((e) =>
          buildCanceledFinancialEntry(
            e,
            'Simulação não gera movimentação financeira.',
            nowIso
          )
        ),
    };
  }

  const isConcluded =
    params.action === 'status_changed' &&
    params.targetStatus === 'venda_concluida';

  if (!isConcluded) {
    const cancelReason =
      params.reason ||
      (params.action === 'deleted'
        ? `Pedido ${params.order.protocol || params.order.id} excluído do ERP.`
        : `Pedido ${params.order.protocol || params.order.id} deixou o status de Venda Concluída.`);
    return {
      upsert: [],
      cancel: orderEntries
        .filter((e) => e.status !== 'canceled')
        .map((e) => buildCanceledFinancialEntry(e, cancelReason, nowIso)),
    };
  }

  // Proteção contra dupla contagem: verifica se há licitação ou OS vinculada
  const cancel: FinancialEntry[] = [];
  const matchingBids = (params.linkedBids || []).filter(
    (b) => b.linkedOrderId && doesLinkedOrderMatch(b.linkedOrderId, params.order)
  );
  for (const bid of matchingBids) {
    const bidEntries = params.existingEntries.filter(
      (e) => e.sourceType === 'bid' && e.sourceId === bid.id && e.status !== 'canceled'
    );
    if (bidEntries.some((e) => e.status === 'paid')) {
      // Licitação já foi quitada diretamente no Financeiro — não duplica receita
      return { upsert: [], cancel: [] };
    }
    for (const be of bidEntries) {
      cancel.push(
        buildCanceledFinancialEntry(
          be,
          `Substituído pelo pedido concluído ${params.order.protocol || params.order.id}.`,
          nowIso
        )
      );
    }
  }

  const matchingOsList = (params.linkedServiceOrders || []).filter(
    (os) => os.linkedOrderId && doesLinkedOrderMatch(os.linkedOrderId, params.order)
  );
  for (const os of matchingOsList) {
    const osEntries = params.existingEntries.filter(
      (e) =>
        e.sourceType === 'service_order' &&
        e.sourceId === os.id &&
        e.status !== 'canceled'
    );
    if (osEntries.some((e) => e.status === 'paid')) {
      // OS já foi quitada diretamente no Financeiro — não duplica receita
      return { upsert: [], cancel: [] };
    }
    for (const oe of osEntries) {
      cancel.push(
        buildCanceledFinancialEntry(
          oe,
          `Substituído pelo pedido concluído ${params.order.protocol || params.order.id}.`,
          nowIso
        )
      );
    }
  }

  const candidates = buildReceivablesFromOrder(params.order, {
    saleDateIso: params.saleDateIso || getTodayIsoDate(),
    nowIso,
  });
  const candidateIds = new Set(candidates.map((c) => c.id));
  const existingById = new Map(orderEntries.map((e) => [e.id, e]));
  const upsert: FinancialEntry[] = [];

  for (const candidate of candidates) {
    const existing = existingById.get(candidate.id);
    if (!existing) {
      upsert.push(candidate);
    } else if (existing.status === 'canceled') {
      // Reativa lançamento quando o pedido volta para Venda Concluída
      upsert.push({
        ...candidate,
        createdAt: existing.createdAt || nowIso,
        updatedAt: nowIso,
      });
    } else if (existing.status === 'pending' && hasPendingEntryChanged(existing, candidate)) {
      upsert.push({
        ...candidate,
        createdAt: existing.createdAt || nowIso,
        updatedAt: nowIso,
      });
    }
    // Se já estiver 'paid' ou 'partial', preserva o histórico financeiro real
  }

  // Cancela parcelas excedentes ainda em aberto caso o parcelamento tenha diminuído
  for (const existing of orderEntries) {
    if (!candidateIds.has(existing.id) && existing.status === 'pending') {
      cancel.push(
        buildCanceledFinancialEntry(
          existing,
          `Parcelamento recalculado no pedido ${params.order.protocol || params.order.id}.`,
          nowIso
        )
      );
    }
  }

  return { upsert, cancel };
}

/**
 * Planeja sincronização automática do Financeiro para NF-e de compra (XML).
 */
export function planPurchaseInvoiceFinancialSync(params: {
  invoice: PurchaseInvoiceRecord;
  action: 'imported' | 'deleted';
  existingEntries: FinancialEntry[];
  dueOffsetDays?: number;
  nowIso?: string;
}): FinancialSyncPlan {
  const nowIso = params.nowIso || new Date().toISOString();
  const expectedId = normalizeRegistrationDocId(
    `FIN-NFE-${params.invoice.id}`,
    'FIN'
  );
  const matchedEntries = params.existingEntries.filter(
    (e) =>
      (e.sourceType === 'purchase_invoice' && e.sourceId === params.invoice.id) ||
      e.id === expectedId
  );

  if (params.action === 'deleted') {
    return {
      upsert: [],
      cancel: matchedEntries
        .filter((e) => e.status !== 'canceled')
        .map((e) =>
          buildCanceledFinancialEntry(
            e,
            `NF-e de compra ${params.invoice.invoiceNumber} excluída do ERP.`,
            nowIso
          )
        ),
    };
  }

  const candidates = buildPayablesFromPurchaseInvoice(
    params.invoice,
    params.dueOffsetDays ?? 30,
    nowIso
  );
  if (candidates.length === 0) return { upsert: [], cancel: [] };

  const existingById = new Map(matchedEntries.map((e) => [e.id, e]));
  const candidateIds = new Set(candidates.map((c) => c.id));
  const upsert: FinancialEntry[] = [];
  const cancel: FinancialEntry[] = [];

  for (const candidate of candidates) {
    const existing = existingById.get(candidate.id);
    if (!existing) {
      upsert.push(candidate);
    } else if (existing.status === 'canceled') {
      upsert.push({
        ...candidate,
        createdAt: existing.createdAt || nowIso,
        updatedAt: nowIso,
      });
    } else if (
      existing.status === 'pending' &&
      hasPendingEntryChanged(existing, candidate)
    ) {
      upsert.push({
        ...candidate,
        createdAt: existing.createdAt || nowIso,
        updatedAt: nowIso,
      });
    }
  }

  for (const existing of matchedEntries) {
    if (!candidateIds.has(existing.id) && existing.status === 'pending') {
      cancel.push(
        buildCanceledFinancialEntry(
          existing,
          `Parcelamento recalculado na NF-e ${params.invoice.invoiceNumber}.`,
          nowIso
        )
      );
    }
  }

  return { upsert, cancel };
}

/**
 * Planeja sincronização automática do Financeiro para Licitações / Empenhos.
 */
export function planBidFinancialSync(params: {
  bid: PublicBidItem;
  action: 'saved' | 'deleted' | 'linked_to_order';
  linkedOrderProtocol?: string;
  existingEntries: FinancialEntry[];
  nowIso?: string;
}): FinancialSyncPlan {
  const nowIso = params.nowIso || new Date().toISOString();
  const expectedId = normalizeRegistrationDocId(`FIN-BID-${params.bid.id}`, 'FIN');
  const matchedEntries = params.existingEntries.filter(
    (e) =>
      (e.sourceType === 'bid' && e.sourceId === params.bid.id) ||
      e.id === expectedId
  );

  if (params.action === 'deleted') {
    return {
      upsert: [],
      cancel: matchedEntries
        .filter((e) => e.status !== 'canceled')
        .map((e) =>
          buildCanceledFinancialEntry(
            e,
            `Licitação ${params.bid.processNumber} excluída do ERP.`,
            nowIso
          )
        ),
    };
  }

  if (params.action === 'linked_to_order' || Boolean(params.bid.linkedOrderId)) {
    const orderRef = params.linkedOrderProtocol || params.bid.linkedOrderId || 'pedido vinculado';
    return {
      upsert: [],
      cancel: matchedEntries
        .filter((e) => e.status !== 'canceled' && e.status !== 'paid')
        .map((e) =>
          buildCanceledFinancialEntry(
            e,
            `Substituído pelo pedido ${orderRef} para evitar duplicidade.`,
            nowIso
          )
        ),
    };
  }

  if (!ELIGIBLE_BID_FINANCIAL_STATUSES.includes(params.bid.status)) {
    return {
      upsert: [],
      cancel: matchedEntries
        .filter((e) => e.status !== 'canceled')
        .map((e) =>
          buildCanceledFinancialEntry(
            e,
            `Status da licitação ${params.bid.processNumber} alterado para ${params.bid.status}.`,
            nowIso
          )
        ),
    };
  }

  const candidate = buildReceivableFromBid(params.bid, nowIso);
  if (!candidate) {
    return {
      upsert: [],
      cancel: matchedEntries
        .filter((e) => e.status === 'pending')
        .map((e) =>
          buildCanceledFinancialEntry(
            e,
            `Licitação ${params.bid.processNumber} sem valor financeiro elegível.`,
            nowIso
          )
        ),
    };
  }

  const existing = matchedEntries.find((e) => e.id === candidate.id);
  if (!existing) {
    return { upsert: [candidate], cancel: [] };
  }
  if (existing.status === 'canceled') {
    return {
      upsert: [{ ...candidate, createdAt: existing.createdAt || nowIso, updatedAt: nowIso }],
      cancel: [],
    };
  }
  if (params.bid.status === 'pago_concluido') {
    if (existing.status !== 'paid') {
      return {
        upsert: [
          {
            ...existing,
            status: 'paid',
            amount: candidate.amount,
            paidAmount: candidate.amount,
            paidDate: existing.paidDate || getTodayIsoDate(),
            dueDate: candidate.dueDate,
            issueDate: candidate.issueDate,
            description: candidate.description,
            counterpartyName: candidate.counterpartyName,
            updatedAt: nowIso,
          },
        ],
        cancel: [],
      };
    }
    return { upsert: [], cancel: [] };
  }
  if (existing.status === 'pending' && hasPendingEntryChanged(existing, candidate)) {
    return {
      upsert: [{ ...candidate, createdAt: existing.createdAt || nowIso, updatedAt: nowIso }],
      cancel: [],
    };
  }

  return { upsert: [], cancel: [] };
}

/**
 * Planeja sincronização automática do Financeiro para Ordens de Serviço (Oficina).
 */
export function planServiceOrderFinancialSync(params: {
  os: ServiceOrderRecord;
  action: 'saved' | 'deleted' | 'linked_to_order';
  linkedOrderProtocol?: string;
  existingEntries: FinancialEntry[];
  nowIso?: string;
}): FinancialSyncPlan {
  const nowIso = params.nowIso || new Date().toISOString();
  const expectedId = normalizeRegistrationDocId(`FIN-OS-${params.os.id}`, 'FIN');
  const matchedEntries = params.existingEntries.filter(
    (e) =>
      (e.sourceType === 'service_order' && e.sourceId === params.os.id) ||
      e.id === expectedId
  );

  if (params.action === 'deleted') {
    return {
      upsert: [],
      cancel: matchedEntries
        .filter((e) => e.status !== 'canceled')
        .map((e) =>
          buildCanceledFinancialEntry(
            e,
            `Ordem de Serviço ${params.os.osNumber} excluída do ERP.`,
            nowIso
          )
        ),
    };
  }

  if (params.action === 'linked_to_order' || Boolean(params.os.linkedOrderId)) {
    const orderRef = params.linkedOrderProtocol || params.os.linkedOrderId || 'pedido vinculado';
    return {
      upsert: [],
      cancel: matchedEntries
        .filter((e) => e.status !== 'canceled' && e.status !== 'paid')
        .map((e) =>
          buildCanceledFinancialEntry(
            e,
            `Substituído pelo pedido ${orderRef} para evitar duplicidade.`,
            nowIso
          )
        ),
    };
  }

  if (params.os.status !== 'entregue') {
    return {
      upsert: [],
      cancel: matchedEntries
        .filter((e) => e.status !== 'canceled')
        .map((e) =>
          buildCanceledFinancialEntry(
            e,
            `Status da ${params.os.osNumber} alterado para ${params.os.status}.`,
            nowIso
          )
        ),
    };
  }

  const candidate = buildReceivableFromServiceOrder(params.os, nowIso);
  if (!candidate) return { upsert: [], cancel: [] };

  const existing = matchedEntries.find((e) => e.id === candidate.id);
  if (!existing) {
    return { upsert: [candidate], cancel: [] };
  }
  if (existing.status === 'canceled') {
    return {
      upsert: [{ ...candidate, createdAt: existing.createdAt || nowIso, updatedAt: nowIso }],
      cancel: [],
    };
  }
  if (existing.status === 'pending' && hasPendingEntryChanged(existing, candidate)) {
    return {
      upsert: [{ ...candidate, createdAt: existing.createdAt || nowIso, updatedAt: nowIso }],
      cancel: [],
    };
  }
  return { upsert: [], cancel: [] };
}

/**
 * Calcula quantos e quais lançamentos novos podem ser sincronizados sem duplicidade
 * a partir de Pedidos concluídos, NF-es de compra, Licitações empenhadas e OS entregues
 * (usado como reconciliação de registros antigos/históricos).
 */
export function computePendingFinancialSyncBatch(params: {
  orders: Order[];
  purchaseInvoices: PurchaseInvoiceRecord[];
  bids: PublicBidItem[];
  serviceOrders?: ServiceOrderRecord[];
  existingEntries: FinancialEntry[];
}): FinancialEntry[] {
  const existingActiveKeys = new Set<string>();
  const existingActiveIds = new Set<string>();
  const existingPurchaseInvoiceKeys = new Set<string>();
  for (const e of params.existingEntries) {
    if (e.sourceType === 'purchase_invoice' && e.sourceId) {
      existingPurchaseInvoiceKeys.add(`purchase_invoice:${e.sourceId}`);
    }
    if (e.status === 'canceled') continue;
    existingActiveIds.add(e.id);
    if (e.sourceId && e.sourceType !== 'manual') {
      existingActiveKeys.add(`${e.sourceType}:${e.sourceId}`);
    }
  }

  const toCreate: FinancialEntry[] = [];
  const plannedIds = new Set<string>();

  for (const order of params.orders) {
    if (order.isSimulation) continue;
    const isConcluded =
      order.canonicalStatus === 'venda_concluida' ||
      order.status === 'Venda Concluída';
    if (!isConcluded) continue;
    const sourceKey = `order:${order.canonicalId || order.id}`;
    if (existingActiveKeys.has(sourceKey)) continue;

    // Evita duplicar se licitação ou OS vinculada já estiver quitada no Financeiro
    const hasPaidLinkedBid = params.bids.some(
      (b) =>
        b.linkedOrderId &&
        doesLinkedOrderMatch(b.linkedOrderId, order) &&
        params.existingEntries.some(
          (e) => e.sourceType === 'bid' && e.sourceId === b.id && e.status === 'paid'
        )
    );
    const hasPaidLinkedOs = (params.serviceOrders || []).some(
      (os) =>
        os.linkedOrderId &&
        doesLinkedOrderMatch(os.linkedOrderId, order) &&
        params.existingEntries.some(
          (e) =>
            e.sourceType === 'service_order' &&
            e.sourceId === os.id &&
            e.status === 'paid'
        )
    );
    if (hasPaidLinkedBid || hasPaidLinkedOs) continue;

    const created = buildReceivablesFromOrder(order).filter(
      (e) => !existingActiveIds.has(e.id) && !plannedIds.has(e.id)
    );
    for (const c of created) {
      plannedIds.add(c.id);
      toCreate.push(c);
    }
  }

  for (const inv of params.purchaseInvoices) {
    const sourceKey = `purchase_invoice:${inv.id}`;
    if (
      existingActiveKeys.has(sourceKey) ||
      existingPurchaseInvoiceKeys.has(sourceKey)
    ) {
      continue;
    }
    const payables = buildPayablesFromPurchaseInvoice(inv).filter(
      (p) => !existingActiveIds.has(p.id) && !plannedIds.has(p.id)
    );
    for (const payable of payables) {
      plannedIds.add(payable.id);
      toCreate.push(payable);
    }
  }

  for (const bid of params.bids) {
    if (bid.linkedOrderId) continue;
    const sourceKey = `bid:${bid.id}`;
    if (existingActiveKeys.has(sourceKey)) continue;
    const rec = buildReceivableFromBid(bid);
    if (rec && !existingActiveIds.has(rec.id) && !plannedIds.has(rec.id)) {
      plannedIds.add(rec.id);
      toCreate.push(rec);
    }
  }

  for (const os of params.serviceOrders || []) {
    if (os.linkedOrderId) continue;
    const sourceKey = `service_order:${os.id}`;
    if (existingActiveKeys.has(sourceKey)) continue;
    const rec = buildReceivableFromServiceOrder(os);
    if (rec && !existingActiveIds.has(rec.id) && !plannedIds.has(rec.id)) {
      plannedIds.add(rec.id);
      toCreate.push(rec);
    }
  }

  return toCreate;
}

export type BatchOverdueScope = 'purchase_invoices' | 'all_overdue';
export type BatchOverdueAction = 'settle_paid' | 'cancel_stock_only';

export interface BatchOverdueSettlementOptions {
  scope: BatchOverdueScope;
  action: BatchOverdueAction;
  settleDateIso?: string;
  paymentMethod?: string;
  todayIso?: string;
  nowIso?: string;
}

/**
 * Gera em lote os lançamentos financeiros atualizados para zerar notas/títulos em atraso:
 * - 'cancel_stock_only': cancela títulos sem contabilizar saída no fluxo de caixa (ideal para NF-es importadas só para carga de estoque);
 * - 'settle_paid': registra baixa total como quitado/pago na data informada.
 */
export function buildBatchOverdueSettlementEntries(
  entries: FinancialEntry[],
  options: BatchOverdueSettlementOptions
): FinancialEntry[] {
  const todayIso =
    options.todayIso && isValidIsoDate(options.todayIso)
      ? options.todayIso
      : getTodayIsoDate();
  const nowIso = options.nowIso || new Date().toISOString();
  const safeSettleDate =
    options.settleDateIso && isValidIsoDate(options.settleDateIso)
      ? options.settleDateIso
      : todayIso;

  const targets = entries.filter((entry) => {
    if (!isFinancialEntryOverdue(entry, todayIso)) return false;
    if (options.scope === 'purchase_invoices') {
      return entry.sourceType === 'purchase_invoice';
    }
    return true;
  });

  return targets.map((entry) => {
    if (options.action === 'cancel_stock_only') {
      return buildCanceledFinancialEntry(
        entry,
        'Baixa em lote — nota importada apenas para carga de estoque (sem impacto no caixa).',
        nowIso
      );
    }

    const auditTag = `[Baixa em lote ${formatIsoDateBr(safeSettleDate)}]`;
    const mergedNotes = entry.notes
      ? `${entry.notes} · ${auditTag}`.slice(0, 500)
      : auditTag;

    return {
      ...entry,
      status: 'paid',
      paidAmount: fromCents(toCents(entry.amount)),
      paidDate: safeSettleDate,
      paymentMethod:
        options.paymentMethod?.trim() || entry.paymentMethod || 'PIX',
      notes: mergedNotes,
      updatedAt: nowIso,
    };
  });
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
