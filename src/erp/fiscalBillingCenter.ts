/**
 * Motor puro da Central Fiscal, Fila de Faturamento Misto (NF-e Peças + NFS-e Serviços)
 * e Régua de Cobrança / Inadimplência com WhatsApp pronto.
 */

import {
  formatCurrencyBRL,
  parseSolicitacaoItems,
  type Order,
} from './erpLogic';
import { fromCents, toCents } from './pricingAndWhatsApp';
import type { CustomerItem } from './customerSupplierRegistrations';
import {
  formatIsoDateBr,
  getEntryRemainingAmount,
  getTodayIsoDate,
  isFinancialEntryOverdue,
  type FinancialEntry,
} from './financialModule';
import {
  calculateServiceOrderFinancials,
  type ServiceOrderRecord,
} from './serviceOrderModule';
import { onlyDigits, type FiscalConfig } from './fiscalConfigService';
import type { StoredFiscalHistoryEntry } from './fiscalApiClient';

export interface BillingQueueItem {
  key: string;
  entityType: 'order' | 'service_order';
  entityId: string;
  entityLabel: string;
  customerName: string;
  customerDocument?: string;
  customerPhone?: string;
  vehicleSummary?: string;
  referenceDate: string; // YYYY-MM-DD
  partsCount: number;
  servicesCount: number;
  partsTotal: number;
  servicesTotal: number;
  totalAmount: number;
  needsNfe: boolean;
  needsNfse: boolean;
  nfeEntry?: StoredFiscalHistoryEntry;
  nfseEntry?: StoredFiscalHistoryEntry;
  nfePending: boolean;
  nfsePending: boolean;
  isFullyBilled: boolean;
  linkedOpenReceivablesCount: number;
  linkedOpenReceivablesTotal: number;
  linkedOverdueReceivablesCount: number;
  order?: Order;
  serviceOrder?: ServiceOrderRecord;
}

export type CollectionAgingBucket =
  | 'overdue_30plus'
  | 'overdue_8_30'
  | 'overdue_1_7'
  | 'due_today'
  | 'due_soon_7'
  | 'upcoming';

export interface CollectionQueueItem {
  entry: FinancialEntry;
  remainingAmount: number;
  daysFromDue: number; // >0 = dias em atraso, 0 = vence hoje, <0 = dias até vencer
  bucket: CollectionAgingBucket;
  customerPhone?: string;
  linkedFiscalNoteLabel?: string;
  whatsappMessage: string;
  whatsappUrl: string | null;
}

export interface CollectionSummaryMetrics {
  totalOpenCount: number;
  totalOpenAmount: number;
  overdueCount: number;
  overdueAmount: number;
  dueTodayCount: number;
  dueTodayAmount: number;
  dueSoonCount: number;
  dueSoonAmount: number;
  delinquencyRatePercent: number;
}

function normalizePhoneDigitsForBrazilWa(raw?: string): string | null {
  const digits = onlyDigits(raw);
  if (digits.length < 10 || digits.length > 13) return null;
  if (digits.startsWith('55') && digits.length >= 12) return digits;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return null;
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function pickLatestActiveFiscalEntry(
  history: StoredFiscalHistoryEntry[],
  entityType: 'order' | 'service_order',
  entityId: string,
  kind: 'nfe' | 'nfse'
): StoredFiscalHistoryEntry | undefined {
  const matches = history.filter(
    (h) =>
      h.entityType === entityType &&
      h.entityId === entityId &&
      h.kind === kind &&
      h.status !== 'cancelado'
  );
  if (matches.length === 0) return undefined;
  const authorized = matches.find((m) => m.status === 'autorizado');
  if (authorized) return authorized;
  const processing = matches.find((m) => m.status === 'processando_autorizacao');
  if (processing) return processing;
  return matches[0];
}

function findCustomerForEntity(
  customers: CustomerItem[],
  name?: string,
  doc?: string
): CustomerItem | undefined {
  const docDigits = onlyDigits(doc);
  if (docDigits.length >= 11) {
    const byDoc = customers.find((c) => onlyDigits(c.document) === docDigits);
    if (byDoc) return byDoc;
  }
  const upper = String(name || '').trim().toUpperCase();
  if (upper.length >= 3) {
    return customers.find((c) => String(c.name || '').trim().toUpperCase() === upper);
  }
  return undefined;
}

/**
 * Monta a fila unificada de faturamento (Pedidos concluídos + OS prontas/entregues)
 * identificando automaticamente se há peças (NF-e), serviços (NFS-e) ou ambos pendentes.
 */
export function buildFiscalBillingQueue(params: {
  orders: Order[];
  serviceOrders: ServiceOrderRecord[];
  fiscalHistory: StoredFiscalHistoryEntry[];
  financialEntries: FinancialEntry[];
  customers: CustomerItem[];
  todayIso?: string;
}): BillingQueueItem[] {
  const todayIso = params.todayIso || getTodayIsoDate();
  const items: BillingQueueItem[] = [];
  const includedOrderIds = new Set<string>();

  const summarizeReceivables = (
    sourceType: 'order' | 'service_order',
    sourceIds: string[]
  ) => {
    const idSet = new Set(sourceIds.filter(Boolean));
    let openCount = 0;
    let openCents = 0;
    let overdueCount = 0;
    for (const fe of params.financialEntries) {
      if (fe.type !== 'receivable') continue;
      if (fe.status !== 'pending' && fe.status !== 'partial') continue;
      if (fe.sourceType !== sourceType) continue;
      if (!fe.sourceId || !idSet.has(fe.sourceId)) continue;
      openCount += 1;
      openCents += toCents(getEntryRemainingAmount(fe));
      if (isFinancialEntryOverdue(fe, todayIso)) overdueCount += 1;
    }
    return {
      openCount,
      openTotal: fromCents(openCents),
      overdueCount,
    };
  };

  // 1) Pedidos concluídos (não simulação)
  for (const order of params.orders) {
    if (order.isSimulation) continue;
    const isConcluded =
      order.canonicalStatus === 'venda_concluida' ||
      order.status === 'Venda Concluída';
    if (!isConcluded) continue;

    const entityId = order.canonicalId || order.id;
    includedOrderIds.add(entityId);
    if (order.id) includedOrderIds.add(order.id);
    if (order.protocol) includedOrderIds.add(order.protocol);

    const rawLines =
      order.items.length === 1 && order.items[0].name.includes('|')
        ? parseSolicitacaoItems(
            order.items[0].name,
            undefined,
            order.items[0].unitPrice ?? 0
          )
        : order.items;

    const partLines = rawLines.filter((l) => l.itemType !== 'service');
    const serviceLines = rawLines.filter((l) => l.itemType === 'service');

    const partsCents = partLines.reduce(
      (acc, l) => acc + toCents((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0)),
      0
    );
    const servicesCents = serviceLines.reduce(
      (acc, l) => acc + toCents((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0)),
      0
    );

    const discountPct = Math.max(0, Math.min(100, Number(order.discountPercent) || 0));
    const freightCents = toCents(Number(order.freightCost) || 0);
    const partsNetCents = Math.max(
      0,
      Math.round(partsCents * (1 - discountPct / 100)) + (partsCents > 0 ? freightCents : 0)
    );
    const servicesNetCents = Math.max(
      0,
      Math.round(servicesCents * (1 - discountPct / 100))
    );

    const needsNfe = partLines.length > 0 && partsNetCents > 0;
    const needsNfse = serviceLines.length > 0 && servicesNetCents > 0;
    if (!needsNfe && !needsNfse) continue;

    const nfeEntry = pickLatestActiveFiscalEntry(
      params.fiscalHistory,
      'order',
      entityId,
      'nfe'
    );
    const nfseEntry = pickLatestActiveFiscalEntry(
      params.fiscalHistory,
      'order',
      entityId,
      'nfse'
    );

    const nfeDone =
      nfeEntry?.status === 'autorizado' ||
      nfeEntry?.status === 'processando_autorizacao';
    const nfseDone =
      nfseEntry?.status === 'autorizado' ||
      nfseEntry?.status === 'processando_autorizacao';

    const nfePending = needsNfe && !nfeDone;
    const nfsePending = needsNfse && !nfseDone;

    const matchedCustomer = findCustomerForEntity(
      params.customers,
      order.customerName,
      order.customerDocument
    );
    const rec = summarizeReceivables('order', [entityId, order.id]);
    const refDate =
      typeof order.updatedAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(order.updatedAt)
        ? order.updatedAt.slice(0, 10)
        : todayIso;

    items.push({
      key: `order:${entityId}`,
      entityType: 'order',
      entityId,
      entityLabel: order.protocol || order.id,
      customerName: order.customerName || 'Cliente',
      customerDocument: order.customerDocument || matchedCustomer?.document,
      customerPhone: order.customerPhone || matchedCustomer?.phone,
      vehicleSummary: order.vehicleInfo || undefined,
      referenceDate: refDate,
      partsCount: partLines.length,
      servicesCount: serviceLines.length,
      partsTotal: fromCents(partsNetCents),
      servicesTotal: fromCents(servicesNetCents),
      totalAmount: fromCents(partsNetCents + servicesNetCents),
      needsNfe,
      needsNfse,
      nfeEntry,
      nfseEntry,
      nfePending,
      nfsePending,
      isFullyBilled: !nfePending && !nfsePending,
      linkedOpenReceivablesCount: rec.openCount,
      linkedOpenReceivablesTotal: rec.openTotal,
      linkedOverdueReceivablesCount: rec.overdueCount,
      order,
    });
  }

  // 2) Ordens de Serviço prontas ou entregues (não duplicadas com pedido já incluído)
  for (const os of params.serviceOrders) {
    if (os.status !== 'pronta' && os.status !== 'entregue') continue;
    if (os.linkedOrderId && includedOrderIds.has(os.linkedOrderId)) continue;

    const fin = calculateServiceOrderFinancials(os.items, os.discountValue || 0);
    const partLines = (os.items || []).filter((it) => it.itemType === 'part');
    const serviceLines = (os.items || []).filter((it) => it.itemType === 'service');

    const grossCents = toCents(fin.partsSubtotal) + toCents(fin.servicesSubtotal);
    const discountCents = toCents(fin.discountValue);
    let partsNetCents = toCents(fin.partsSubtotal);
    let servicesNetCents = toCents(fin.servicesSubtotal);
    if (grossCents > 0 && discountCents > 0) {
      const partDisc = Math.round((discountCents * partsNetCents) / grossCents);
      const srvDisc = discountCents - partDisc;
      partsNetCents = Math.max(0, partsNetCents - partDisc);
      servicesNetCents = Math.max(0, servicesNetCents - srvDisc);
    }

    const needsNfe = partLines.length > 0 && partsNetCents > 0;
    const needsNfse = serviceLines.length > 0 && servicesNetCents > 0;
    if (!needsNfe && !needsNfse) continue;

    const nfeEntry = pickLatestActiveFiscalEntry(
      params.fiscalHistory,
      'service_order',
      os.id,
      'nfe'
    );
    const nfseEntry = pickLatestActiveFiscalEntry(
      params.fiscalHistory,
      'service_order',
      os.id,
      'nfse'
    );

    const nfeDone =
      nfeEntry?.status === 'autorizado' ||
      nfeEntry?.status === 'processando_autorizacao';
    const nfseDone =
      nfseEntry?.status === 'autorizado' ||
      nfseEntry?.status === 'processando_autorizacao';

    const nfePending = needsNfe && !nfeDone;
    const nfsePending = needsNfse && !nfseDone;

    const matchedCustomer = findCustomerForEntity(
      params.customers,
      os.customerName,
      os.customerDocument
    );
    const rec = summarizeReceivables('service_order', [os.id]);
    const refDate = os.completedDate || os.entryDate || todayIso;

    items.push({
      key: `service_order:${os.id}`,
      entityType: 'service_order',
      entityId: os.id,
      entityLabel: os.osNumber,
      customerName: os.customerName || 'Cliente Oficina',
      customerDocument: os.customerDocument || matchedCustomer?.document,
      customerPhone: os.customerPhone || matchedCustomer?.phone,
      vehicleSummary: [os.vehicleModel, os.vehiclePlate ? `Placa ${os.vehiclePlate}` : '']
        .filter(Boolean)
        .join(' · '),
      referenceDate: refDate,
      partsCount: partLines.length,
      servicesCount: serviceLines.length,
      partsTotal: fromCents(partsNetCents),
      servicesTotal: fromCents(servicesNetCents),
      totalAmount: fromCents(partsNetCents + servicesNetCents),
      needsNfe,
      needsNfse,
      nfeEntry,
      nfseEntry,
      nfePending,
      nfsePending,
      isFullyBilled: !nfePending && !nfsePending,
      linkedOpenReceivablesCount: rec.openCount,
      linkedOpenReceivablesTotal: rec.openTotal,
      linkedOverdueReceivablesCount: rec.overdueCount,
      serviceOrder: os,
    });
  }

  return items.sort((a, b) => {
    const aPend = a.isFullyBilled ? 1 : 0;
    const bPend = b.isFullyBilled ? 1 : 0;
    if (aPend !== bPend) return aPend - bPend;
    return b.referenceDate.localeCompare(a.referenceDate);
  });
}

/**
 * Localiza lançamentos de Contas a Receber ainda em aberto vinculados à nota fiscal
 * que será cancelada, para perguntar ao operador se deseja cancelá-los no Financeiro.
 */
export function findLinkedOpenReceivablesForFiscalEntry(
  fiscalEntry: Pick<StoredFiscalHistoryEntry, 'entityType' | 'entityId' | 'entityLabel'>,
  financialEntries: FinancialEntry[]
): FinancialEntry[] {
  return financialEntries.filter((fe) => {
    if (fe.type !== 'receivable') return false;
    if (fe.status !== 'pending' && fe.status !== 'partial') return false;
    if (fe.sourceType !== fiscalEntry.entityType) return false;
    if (fe.sourceId && fe.sourceId === fiscalEntry.entityId) return true;
    if (
      fiscalEntry.entityLabel &&
      fe.sourceLabel &&
      fe.sourceLabel.trim().toLowerCase() ===
        fiscalEntry.entityLabel.trim().toLowerCase()
    ) {
      return true;
    }
    return false;
  });
}

/**
 * Gera os lançamentos financeiros cancelados após confirmação do usuário no cancelamento fiscal.
 */
export function buildCanceledReceivablesForFiscalNote(
  openReceivables: FinancialEntry[],
  fiscalEntry: Pick<StoredFiscalHistoryEntry, 'kind' | 'numero' | 'ref'>,
  cancelReason: string,
  nowIso = new Date().toISOString()
): FinancialEntry[] {
  const noteTag = `${fiscalEntry.kind.toUpperCase()} ${fiscalEntry.numero ? `Nº ${fiscalEntry.numero}` : fiscalEntry.ref}`;
  const noteSuffix = `Cancelado junto com ${noteTag}: ${cancelReason.trim()}`;

  return openReceivables.map((entry) => {
    const baseNotes = String(entry.notes || '').trim();
    const mergedNotes = baseNotes
      ? `${baseNotes} | ${noteSuffix}`.slice(0, 500)
      : noteSuffix.slice(0, 500);
    const updated: FinancialEntry = {
      ...entry,
      status: 'canceled',
      paidAmount: 0,
      notes: mergedNotes,
      updatedAt: nowIso,
    };
    delete updated.paidDate;
    return updated;
  });
}

/**
 * Monta mensagem pronta de cobrança/lembrete para WhatsApp com dados exatos da parcela,
 * referência fiscal (NF-e/NFS-e/OS/Pedido) e dados da empresa.
 */
export function buildWhatsAppCollectionMessage(params: {
  entry: FinancialEntry;
  remainingAmount: number;
  daysFromDue: number;
  linkedFiscalNoteLabel?: string;
  companyName?: string;
  pixKeyHint?: string;
}): string {
  const company = params.companyName?.trim() || 'Tem de Tudo Auto Peças e Serviços';
  const customer = params.entry.counterpartyName || 'Cliente';
  const valueStr = formatCurrencyBRL(params.remainingAmount);
  const dueStr = formatIsoDateBr(params.entry.dueDate);
  const installmentStr =
    params.entry.installmentNumber && params.entry.installmentTotal && params.entry.installmentTotal > 1
      ? ` (Parcela ${params.entry.installmentNumber}/${params.entry.installmentTotal})`
      : '';
  const refParts = [
    params.entry.sourceLabel ? `Ref.: ${params.entry.sourceLabel}` : '',
    params.linkedFiscalNoteLabel || '',
  ].filter(Boolean);
  const refLine = refParts.length > 0 ? `\nDocumento: ${refParts.join(' · ')}` : '';
  const pixLine = params.pixKeyHint?.trim()
    ? `\nChave PIX (CNPJ): ${params.pixKeyHint.trim()}`
    : '';

  if (params.daysFromDue > 0) {
    return [
      `Olá, ${customer}! Tudo bem?`,
      `Aqui é do setor financeiro da *${company}*.`,
      `Identificamos em nosso sistema um título em aberto há *${params.daysFromDue} dia(s)*:`,
      `• Descrição: ${params.entry.description}${installmentStr}`,
      `• Vencimento: ${dueStr}`,
      `• Valor em aberto: *${valueStr}*${refLine}${pixLine}`,
      `Caso o pagamento já tenha sido efetuado, por favor nos envie o comprovante para baixarmos imediatamente. Qualquer dúvida, estamos à disposição!`,
    ].join('\n');
  }

  if (params.daysFromDue === 0) {
    return [
      `Olá, ${customer}! Tudo bem?`,
      `Passando para lembrar do vencimento *hoje (${dueStr})* junto à *${company}*:`,
      `• Descrição: ${params.entry.description}${installmentStr}`,
      `• Valor: *${valueStr}*${refLine}${pixLine}`,
      `Assim que realizar o pagamento, basta nos encaminhar o comprovante por aqui. Muito obrigado!`,
    ].join('\n');
  }

  return [
    `Olá, ${customer}! Tudo bem?`,
    `Lembrete amigável da *${company}* sobre o próximo vencimento:`,
    `• Descrição: ${params.entry.description}${installmentStr}`,
    `• Vencimento: ${dueStr}`,
    `• Valor: *${valueStr}*${refLine}${pixLine}`,
    `Qualquer necessidade de 2ª via da nota ou boleto, é só responder esta mensagem.`,
  ].join('\n');
}

/**
 * Monta a Régua de Cobrança & Inadimplência ordenando por urgência (mais atrasados primeiro),
 * resolvendo telefone do cliente e nota fiscal emitida correspondente.
 */
export function buildCollectionLadderItems(params: {
  financialEntries: FinancialEntry[];
  customers: CustomerItem[];
  orders: Order[];
  serviceOrders: ServiceOrderRecord[];
  fiscalHistory: StoredFiscalHistoryEntry[];
  fiscalConfig?: Partial<FiscalConfig>;
  todayIso?: string;
}): { items: CollectionQueueItem[]; summary: CollectionSummaryMetrics } {
  const todayIso = params.todayIso || getTodayIsoDate();
  const companyName =
    params.fiscalConfig?.nomeFantasia ||
    params.fiscalConfig?.razaoSocial ||
    'Tem de Tudo Auto Peças e Serviços';
  const pixKeyHint = params.fiscalConfig?.cnpj || '56.994.803/0001-63';

  const openReceivables = params.financialEntries.filter(
    (e) => e.type === 'receivable' && (e.status === 'pending' || e.status === 'partial')
  );

  let totalOpenCents = 0;
  let overdueCount = 0;
  let overdueCents = 0;
  let dueTodayCount = 0;
  let dueTodayCents = 0;
  let dueSoonCount = 0;
  let dueSoonCents = 0;

  const items: CollectionQueueItem[] = openReceivables.map((entry) => {
    const remainingAmount = getEntryRemainingAmount(entry);
    const remCents = toCents(remainingAmount);
    totalOpenCents += remCents;

    const daysFromDue = diffDaysIso(entry.dueDate, todayIso);
    let bucket: CollectionAgingBucket;
    if (daysFromDue >= 31) {
      bucket = 'overdue_30plus';
      overdueCount += 1;
      overdueCents += remCents;
    } else if (daysFromDue >= 8) {
      bucket = 'overdue_8_30';
      overdueCount += 1;
      overdueCents += remCents;
    } else if (daysFromDue >= 1) {
      bucket = 'overdue_1_7';
      overdueCount += 1;
      overdueCents += remCents;
    } else if (daysFromDue === 0) {
      bucket = 'due_today';
      dueTodayCount += 1;
      dueTodayCents += remCents;
    } else if (daysFromDue >= -7) {
      bucket = 'due_soon_7';
      dueSoonCount += 1;
      dueSoonCents += remCents;
    } else {
      bucket = 'upcoming';
    }

    // Resolve telefone via cliente, pedido ou OS
    const matchedCustomer = findCustomerForEntity(
      params.customers,
      entry.counterpartyName,
      entry.counterpartyDocument
    );
    let customerPhone = matchedCustomer?.phone;
    if (!customerPhone && entry.sourceType === 'order' && entry.sourceId) {
      const ord = params.orders.find(
        (o) => o.canonicalId === entry.sourceId || o.id === entry.sourceId
      );
      customerPhone = ord?.customerPhone;
    }
    if (!customerPhone && entry.sourceType === 'service_order' && entry.sourceId) {
      const os = params.serviceOrders.find((o) => o.id === entry.sourceId);
      customerPhone = os?.customerPhone;
    }

    // Resolve nota fiscal autorizada vinculada
    let linkedFiscalNoteLabel: string | undefined;
    if (
      (entry.sourceType === 'order' || entry.sourceType === 'service_order') &&
      entry.sourceId
    ) {
      const notes = params.fiscalHistory.filter(
        (h) =>
          h.entityType === entry.sourceType &&
          h.entityId === entry.sourceId &&
          h.status === 'autorizado'
      );
      if (notes.length > 0) {
        linkedFiscalNoteLabel = notes
          .map((n) => `${n.kind.toUpperCase()} Nº ${n.numero || n.ref}`)
          .join(' + ');
      }
    }

    const whatsappMessage = buildWhatsAppCollectionMessage({
      entry,
      remainingAmount,
      daysFromDue,
      linkedFiscalNoteLabel,
      companyName,
      pixKeyHint,
    });
    const waDigits = normalizePhoneDigitsForBrazilWa(customerPhone);
    const whatsappUrl = waDigits
      ? `https://wa.me/${waDigits}?text=${encodeURIComponent(whatsappMessage)}`
      : null;

    return {
      entry,
      remainingAmount,
      daysFromDue,
      bucket,
      customerPhone,
      linkedFiscalNoteLabel,
      whatsappMessage,
      whatsappUrl,
    };
  });

  items.sort((a, b) => {
    if (a.daysFromDue !== b.daysFromDue) return b.daysFromDue - a.daysFromDue;
    return toCents(b.remainingAmount) - toCents(a.remainingAmount);
  });

  const delinquencyRatePercent =
    totalOpenCents > 0 ? Number(((overdueCents / totalOpenCents) * 100).toFixed(1)) : 0;

  return {
    items,
    summary: {
      totalOpenCount: items.length,
      totalOpenAmount: fromCents(totalOpenCents),
      overdueCount,
      overdueAmount: fromCents(overdueCents),
      dueTodayCount,
      dueTodayAmount: fromCents(dueTodayCents),
      dueSoonCount,
      dueSoonAmount: fromCents(dueSoonCents),
      delinquencyRatePercent,
    },
  };
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (s.includes(';') || s.includes('"')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Exporta o livro de NF-e e NFS-e emitidas para envio à contabilidade (CSV UTF-8 com `;`).
 */
export function generateFiscalLedgerCsv(entries: StoredFiscalHistoryEntry[]): string {
  const headers = [
    'Data Emissao',
    'Tipo',
    'Numero',
    'Serie',
    'Status',
    'Ambiente',
    'Origem',
    'Cliente / Tomador',
    'CPF/CNPJ',
    'Valor Total (R$)',
    'Chave de Acesso / Codigo Verificacao',
    'Protocolo',
    'Qtd CC-e',
    'Motivo Cancelamento',
    'Referencia Focus',
  ];

  const rows = entries.map((e) => [
    formatIsoDateBr(e.dataEmissao),
    e.kind.toUpperCase(),
    e.numero || '',
    e.serie || '',
    e.status,
    e.mode,
    e.entityLabel,
    e.customerName || '',
    e.customerDocument || '',
    e.valorTotal.toFixed(2).replace('.', ','),
    e.chaveAcesso || e.codigoVerificacao || '',
    e.protocolo || '',
    String(e.corrections?.length || 0),
    e.cancelReason || '',
    e.ref,
  ]);

  return [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(';'))
    .join('\n');
}
