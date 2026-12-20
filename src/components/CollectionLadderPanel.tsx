import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  MessageCircle,
  Search,
  X,
} from 'lucide-react';
import { formatCurrencyBRL, type Order } from '../erp/erpLogic';
import { fromCents, toCents } from '../erp/pricingAndWhatsApp';
import type { CustomerItem } from '../erp/customerSupplierRegistrations';
import type { ServiceOrderRecord } from '../erp/serviceOrderModule';
import type { FiscalConfig } from '../erp/fiscalConfigService';
import type { StoredFiscalHistoryEntry } from '../erp/fiscalApiClient';
import {
  FINANCIAL_PAYMENT_METHOD_OPTIONS,
  formatIsoDateBr,
  getTodayIsoDate,
  type FinancialEntry,
  type FinancialEntryStatus,
} from '../erp/financialModule';
import {
  buildCollectionLadderItems,
  type CollectionAgingBucket,
  type CollectionQueueItem,
} from '../erp/fiscalBillingCenter';
import {
  formatDecimalForEdit,
  parseBrazilianDecimalInput,
  sanitizeDecimalInputDraft,
} from '../erp/numericInputUtils';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

export interface CollectionLadderPanelProps {
  financialEntries: FinancialEntry[];
  customers: CustomerItem[];
  orders: Order[];
  serviceOrders: ServiceOrderRecord[];
  fiscalHistory: StoredFiscalHistoryEntry[];
  fiscalConfig?: Partial<FiscalConfig>;
  onSaveEntry: (entry: FinancialEntry) => Promise<void>;
  compactHeader?: boolean;
}

type AgingFilter = 'all' | 'overdue' | 'due_today' | 'due_soon';

function getAgingLabel(item: CollectionQueueItem): {
  text: string;
  className: string;
} {
  if (item.daysFromDue >= 31) {
    return {
      text: `${item.daysFromDue}d em atraso`,
      className: 'text-rose-400 font-bold',
    };
  }
  if (item.daysFromDue >= 1) {
    return {
      text: `${item.daysFromDue}d em atraso`,
      className: 'text-rose-300 font-semibold',
    };
  }
  if (item.daysFromDue === 0) {
    return {
      text: 'Vence hoje',
      className: 'text-amber-300 font-semibold',
    };
  }
  const daysLeft = Math.abs(item.daysFromDue);
  if (daysLeft <= 7) {
    return {
      text: `Em ${daysLeft}d`,
      className: 'text-sky-300 font-medium',
    };
  }
  return {
    text: `Em ${daysLeft}d`,
    className: 'text-slate-400',
  };
}

function matchesAgingFilter(
  bucket: CollectionAgingBucket,
  filter: AgingFilter
): boolean {
  if (filter === 'all') return true;
  if (filter === 'overdue') {
    return (
      bucket === 'overdue_30plus' ||
      bucket === 'overdue_8_30' ||
      bucket === 'overdue_1_7'
    );
  }
  if (filter === 'due_today') return bucket === 'due_today';
  return bucket === 'due_soon_7';
}

export const CollectionLadderPanel: React.FC<CollectionLadderPanelProps> = ({
  financialEntries,
  customers,
  orders,
  serviceOrders,
  fiscalHistory,
  fiscalConfig,
  onSaveEntry,
  compactHeader = false,
}) => {
  const [agingFilter, setAgingFilter] = useState<AgingFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<CollectionQueueItem | null>(
    null
  );

  // Estado da Baixa Rápida
  const [settlingItem, setSettlingItem] = useState<CollectionQueueItem | null>(
    null
  );
  const [settleAmountInput, setSettleAmountInput] = useState('');
  const [settleDateInput, setSettleDateInput] = useState(getTodayIsoDate());
  const [settleMethodInput, setSettleMethodInput] = useState('PIX');
  const [settleError, setSettleError] = useState<string | null>(null);
  const [isSettling, setIsSettling] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const todayIso = getTodayIsoDate();

  const { items, summary } = useMemo(
    () =>
      buildCollectionLadderItems({
        financialEntries,
        customers,
        orders,
        serviceOrders,
        fiscalHistory,
        fiscalConfig,
        todayIso,
      }),
    [
      financialEntries,
      customers,
      orders,
      serviceOrders,
      fiscalHistory,
      fiscalConfig,
      todayIso,
    ]
  );

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return items.filter((item) => {
      if (!matchesAgingFilter(item.bucket, agingFilter)) return false;
      if (!q) return true;
      return (
        item.entry.counterpartyName.toLowerCase().includes(q) ||
        item.entry.description.toLowerCase().includes(q) ||
        (item.entry.sourceLabel || '').toLowerCase().includes(q) ||
        (item.linkedFiscalNoteLabel || '').toLowerCase().includes(q) ||
        (item.customerPhone || '').toLowerCase().includes(q)
      );
    });
  }, [items, agingFilter, searchTerm]);

  const settleDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(settlingItem),
    onClose: () => {
      if (!isSettling) setSettlingItem(null);
    },
    disableEscape: isSettling,
  });

  const previewDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(previewItem),
    onClose: () => setPreviewItem(null),
  });

  const showTempFeedback = (
    message: string,
    type: 'success' | 'error' = 'success'
  ) => {
    setFeedback({ type, message });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  };

  const handleCopyMessage = async (item: CollectionQueueItem) => {
    try {
      await navigator.clipboard.writeText(item.whatsappMessage);
      setCopiedId(item.entry.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === item.entry.id ? null : prev));
      }, 2200);
    } catch {
      showTempFeedback(
        'Não foi possível copiar automaticamente. Abra a prévia da mensagem para selecionar o texto.',
        'error'
      );
    }
  };

  const openQuickSettle = (item: CollectionQueueItem) => {
    setSettlingItem(item);
    setSettleAmountInput(
      formatDecimalForEdit(item.remainingAmount, { fixedDecimals: 2 })
    );
    setSettleDateInput(getTodayIsoDate());
    setSettleMethodInput(item.entry.paymentMethod || 'PIX');
    setSettleError(null);
  };

  const handleConfirmQuickSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settlingItem) return;
    const payVal = parseBrazilianDecimalInput(settleAmountInput);
    if (payVal === null || !Number.isFinite(payVal) || payVal <= 0) {
      setSettleError('Informe um valor recebido maior que zero.');
      return;
    }

    const entry = settlingItem.entry;
    const amountCents = toCents(entry.amount);
    const newPaidCents = Math.min(
      amountCents,
      toCents(entry.paidAmount) + toCents(payVal)
    );
    const newStatus: FinancialEntryStatus =
      newPaidCents >= amountCents ? 'paid' : 'partial';

    const updated: FinancialEntry = {
      ...entry,
      paidAmount: fromCents(newPaidCents),
      status: newStatus,
      paidDate: settleDateInput || getTodayIsoDate(),
      paymentMethod: settleMethodInput || entry.paymentMethod || 'PIX',
      updatedAt: new Date().toISOString(),
    };

    setIsSettling(true);
    setSettleError(null);
    try {
      await onSaveEntry(updated);
      setSettlingItem(null);
      showTempFeedback(
        newStatus === 'paid'
          ? `Recebimento quitado para ${entry.counterpartyName}.`
          : `Recebimento parcial registrado para ${entry.counterpartyName}.`
      );
    } catch (err) {
      setSettleError(
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível registrar a baixa do título.'
      );
    } finally {
      setIsSettling(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="collection-ladder-panel">
      {!compactHeader && (
        <div>
          <h3 className="text-sm font-bold text-white">
            Régua de Cobrança &amp; Inadimplência
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Priorize títulos em atraso e vencimentos próximos com mensagem de WhatsApp pronta e baixa rápida em 1 clique.
          </p>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`rounded-lg px-4 py-2.5 text-xs flex items-center justify-between border ${
            feedback.type === 'error'
              ? 'bg-rose-950/60 border-rose-700/70 text-rose-200'
              : 'bg-emerald-950/50 border-emerald-800/70 text-emerald-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fechar aviso"
            className="text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 4 KPIs da Régua de Cobrança */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Total a Receber em Aberto
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
            {formatCurrencyBRL(summary.totalOpenAmount)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
            {summary.totalOpenCount} título(s) em aberto
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Vencido / Inadimplência
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              summary.overdueAmount > 0 ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            {formatCurrencyBRL(summary.overdueAmount)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
            {summary.overdueCount} vencido(s) &middot; {summary.delinquencyRatePercent}% da carteira
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Vence Hoje
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              summary.dueTodayAmount > 0 ? 'text-amber-300' : 'text-slate-300'
            }`}
          >
            {formatCurrencyBRL(summary.dueTodayAmount)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
            {summary.dueTodayCount} título(s) hoje
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Próximos 7 Dias
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-sky-300 mt-1">
            {formatCurrencyBRL(summary.dueSoonAmount)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
            {summary.dueSoonCount} lembrete(s) preventivo(s)
          </div>
        </div>
      </div>

      {/* Filtros de Faixa de Atraso + Busca */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg self-start"
          role="group"
          aria-label="Filtrar régua por vencimento"
        >
          {(
            [
              { id: 'all', label: `Todos (${summary.totalOpenCount})` },
              { id: 'overdue', label: `Vencidos (${summary.overdueCount})` },
              { id: 'due_today', label: `Hoje (${summary.dueTodayCount})` },
              { id: 'due_soon', label: `Próx. 7d (${summary.dueSoonCount})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setAgingFilter(f.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                agingFilter === f.id
                  ? 'bg-orange-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-[240px] lg:w-80">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar cliente, OS, pedido ou NF-e..."
            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none"
          />
        </div>
      </div>

      {/* Tabela da Régua de Cobrança */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        {filteredItems.length === 0 ? (
          <div className="p-8 text-center space-y-1.5">
            <p className="text-sm font-semibold text-slate-200">
              Nenhum recebível em aberto neste filtro.
            </p>
            <p className="text-xs text-slate-400">
              Todas as parcelas desta faixa estão quitadas ou ainda não foram lançadas no Financeiro.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-[#0B0F17]/60">
                  <th className="py-2.5 px-3">Vencimento / Atraso</th>
                  <th className="py-2.5 px-3">Cliente &amp; Contato</th>
                  <th className="py-2.5 px-3">Título / Documento Fiscal</th>
                  <th className="py-2.5 px-3 text-right">Saldo em Aberto</th>
                  <th className="py-2.5 px-3 text-right">Ações de Cobrança</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {filteredItems.map((item) => {
                  const aging = getAgingLabel(item);
                  const isCopied = copiedId === item.entry.id;

                  return (
                    <tr
                      key={item.entry.id}
                      className="hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3 px-3 whitespace-nowrap font-mono tabular-nums">
                        <div className="text-slate-200 font-semibold">
                          {formatIsoDateBr(item.entry.dueDate)}
                        </div>
                        <div className={`text-[11px] mt-0.5 ${aging.className}`}>
                          {aging.text}
                        </div>
                      </td>

                      <td className="py-3 px-3 min-w-[190px]">
                        <div className="font-semibold text-white">
                          {item.entry.counterpartyName}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                          {item.customerPhone ? (
                            <span>{item.customerPhone}</span>
                          ) : (
                            <span className="text-slate-500">Sem WhatsApp cadastrado</span>
                          )}
                          {item.entry.counterpartyDocument && (
                            <>
                              <span className="mx-1.5 text-slate-600">&middot;</span>
                              <span>{item.entry.counterpartyDocument}</span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 min-w-[240px]">
                        <div className="text-slate-100 font-medium">
                          {item.entry.description}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {item.entry.sourceLabel && (
                            <span>{item.entry.sourceLabel}</span>
                          )}
                          {item.entry.installmentNumber &&
                            item.entry.installmentTotal &&
                            item.entry.installmentTotal > 1 && (
                              <>
                                {item.entry.sourceLabel && (
                                  <span className="mx-1.5 text-slate-600">&middot;</span>
                                )}
                                <span>
                                  Parcela {item.entry.installmentNumber}/
                                  {item.entry.installmentTotal}
                                </span>
                              </>
                            )}
                          {item.linkedFiscalNoteLabel && (
                            <>
                              <span className="mx-1.5 text-slate-600">&middot;</span>
                              <span className="text-emerald-300 font-mono">
                                {item.linkedFiscalNoteLabel}
                              </span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                        <div className="font-bold text-white">
                          {formatCurrencyBRL(item.remainingAmount)}
                        </div>
                        {item.entry.status === 'partial' && (
                          <div className="text-[10px] text-amber-300 mt-0.5">
                            Parcial ({formatCurrencyBRL(item.entry.paidAmount)} pago)
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {item.whatsappUrl ? (
                            <a
                              href={item.whatsappUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
                              title="Abrir conversa no WhatsApp com a cobrança pronta"
                            >
                              <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>WhatsApp</span>
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setPreviewItem(item)}
                              className="px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              title="Ver texto pronto de cobrança"
                            >
                              <MessageCircle className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                              <span>Ver Mensagem</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(item)}
                            className="px-2 py-1.5 rounded-md bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            title="Copiar mensagem de cobrança para a área de transferência"
                          >
                            {isCopied ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                            ) : (
                              <Copy className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                            )}
                            <span>{isCopied ? 'Copiado' : 'Copiar'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => openQuickSettle(item)}
                            className="px-2.5 py-1.5 rounded-md bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/40 text-orange-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            title="Registrar recebimento total ou parcial"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Baixa Rápida</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal: Baixa Rápida */}
      {settlingItem && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="collection-quick-settle-title"
        >
          <div
            ref={settleDialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-700 rounded-xl w-full max-w-md shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3
                id="collection-quick-settle-title"
                className="text-sm font-bold text-white"
              >
                Baixa Rápida de Recebimento
              </h3>
              <button
                type="button"
                onClick={() => setSettlingItem(null)}
                disabled={isSettling}
                aria-label="Fechar modal de baixa"
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleConfirmQuickSettle} className="p-5 space-y-4">
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 text-xs space-y-1">
                <div className="font-semibold text-white">
                  {settlingItem.entry.counterpartyName}
                </div>
                <div className="text-slate-400">
                  {settlingItem.entry.description}
                </div>
                <div className="text-slate-400 font-mono tabular-nums pt-1">
                  Em aberto:{' '}
                  <strong className="text-emerald-400">
                    {formatCurrencyBRL(settlingItem.remainingAmount)}
                  </strong>
                  {' · '}Venc.: {formatIsoDateBr(settlingItem.entry.dueDate)}
                </div>
              </div>

              {settleError && (
                <div
                  role="alert"
                  className="bg-rose-950/60 border border-rose-700/70 rounded-lg px-3 py-2 text-xs text-rose-200"
                >
                  {settleError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="collection-settle-amount"
                    className="block text-[11px] font-semibold text-slate-300 mb-1"
                  >
                    Valor Recebido (R$)
                  </label>
                  <input
                    id="collection-settle-amount"
                    type="text"
                    inputMode="decimal"
                    value={settleAmountInput}
                    onChange={(e) =>
                      setSettleAmountInput(
                        sanitizeDecimalInputDraft(e.target.value)
                      )
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none"
                    required
                  />
                </div>

                <div>
                  <label
                    htmlFor="collection-settle-date"
                    className="block text-[11px] font-semibold text-slate-300 mb-1"
                  >
                    Data do Recebimento
                  </label>
                  <input
                    id="collection-settle-date"
                    type="date"
                    value={settleDateInput}
                    onChange={(e) => setSettleDateInput(e.target.value)}
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none"
                    required
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="collection-settle-method"
                  className="block text-[11px] font-semibold text-slate-300 mb-1"
                >
                  Forma de Recebimento
                </label>
                <select
                  id="collection-settle-method"
                  value={settleMethodInput}
                  onChange={(e) => setSettleMethodInput(e.target.value)}
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                >
                  {FINANCIAL_PAYMENT_METHOD_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setSettlingItem(null)}
                  disabled={isSettling}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSettling}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-bold text-white cursor-pointer"
                >
                  {isSettling ? 'Salvando...' : 'Confirmar Baixa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Prévia da Mensagem (quando não há WhatsApp cadastrado) */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="collection-msg-preview-title"
        >
          <div
            ref={previewDialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-700 rounded-xl w-full max-w-lg shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3
                id="collection-msg-preview-title"
                className="text-sm font-bold text-white"
              >
                Mensagem de Cobrança — {previewItem.entry.counterpartyName}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                aria-label="Fechar prévia"
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-slate-400">
                Este cliente não possui telefone com DDD cadastrado. Copie o texto abaixo para enviar manualmente ou atualize o cadastro do cliente.
              </p>
              <pre className="whitespace-pre-wrap font-sans text-xs text-slate-100 bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 leading-relaxed">
                {previewItem.whatsappMessage}
              </pre>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewItem(null)}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  Fechar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void handleCopyMessage(previewItem);
                    setPreviewItem(null);
                  }}
                  className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-xs font-bold text-slate-950 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Copiar Mensagem</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
