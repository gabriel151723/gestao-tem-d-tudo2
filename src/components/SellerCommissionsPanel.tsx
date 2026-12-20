import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Wallet,
  X,
} from 'lucide-react';
import {
  downloadCsvFile,
  formatCurrencyBRL,
  type Order,
} from '../erp/erpLogic';
import type { SellerItem } from '../erp/auxiliaryRegistrations';
import {
  FINANCIAL_PAYMENT_METHOD_OPTIONS,
  formatIsoDateBr,
  getTodayIsoDate,
  type FinancialEntry,
} from '../erp/financialModule';
import type { ReportDateRange } from '../erp/reportsModule';
import {
  DEFAULT_SELLER_COMMISSION_PERCENT,
  buildCommissionPayableEntry,
  computeSellerCommissions,
  generateSellerCommissionsCsv,
  loadSellerCommissionRates,
  saveSellerCommissionRates,
  type SellerCommissionRow,
} from '../erp/replenishmentAndCommissions';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

export interface SellerCommissionsPanelProps {
  orders: Order[];
  sellers: SellerItem[];
  financialEntries: FinancialEntry[];
  dateRange: ReportDateRange;
  periodLabel: string;
  onSaveFinancialEntry?: (entry: FinancialEntry) => Promise<void>;
}

function addDaysIso(isoDate: string, days: number): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days);
  const y = dt.getFullYear();
  const mo = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

export const SellerCommissionsPanel: React.FC<SellerCommissionsPanelProps> = ({
  orders,
  sellers,
  financialEntries,
  dateRange,
  periodLabel,
  onSaveFinancialEntry,
}) => {
  const [defaultRate, setDefaultRate] = useState<number>(
    DEFAULT_SELLER_COMMISSION_PERCENT
  );
  const [commissionRates, setCommissionRates] = useState<
    Record<string, number>
  >(() => loadSellerCommissionRates());
  const [expandedSellerKey, setExpandedSellerKey] = useState<string | null>(
    null
  );

  // Modal de lançamento no Contas a Pagar
  const [launchingRow, setLaunchingRow] = useState<SellerCommissionRow | null>(
    null
  );
  const [dueDateInput, setDueDateInput] = useState(() =>
    addDaysIso(getTodayIsoDate(), 5)
  );
  const [paymentMethodInput, setPaymentMethodInput] = useState('PIX');
  const [isLaunching, setIsLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const { rows, summary, periodKey } = useMemo(
    () =>
      computeSellerCommissions({
        orders,
        sellers,
        financialEntries,
        dateRange,
        commissionRates,
        defaultRatePercent: defaultRate,
      }),
    [orders, sellers, financialEntries, dateRange, commissionRates, defaultRate]
  );

  const launchDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(launchingRow),
    onClose: () => {
      if (!isLaunching) setLaunchingRow(null);
    },
    disableEscape: isLaunching,
  });

  const handleRateChange = (row: SellerCommissionRow, rawValue: string) => {
    const cleaned = rawValue.replace(',', '.');
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) return;
    const rateKey = row.sellerId || row.sellerKey;
    const next = saveSellerCommissionRates({
      ...commissionRates,
      [rateKey]: parsed,
    });
    setCommissionRates(next);
  };

  const openLaunchModal = (row: SellerCommissionRow) => {
    setLaunchingRow(row);
    setDueDateInput(addDaysIso(getTodayIsoDate(), 5));
    setPaymentMethodInput('PIX');
    setLaunchError(null);
  };

  const handleConfirmLaunchPayable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!launchingRow || !onSaveFinancialEntry) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDateInput)) {
      setLaunchError('Informe uma data de vencimento válida.');
      return;
    }

    const payableEntry = buildCommissionPayableEntry({
      sellerRow: launchingRow,
      periodLabel,
      periodKey,
      dueDate: dueDateInput,
      paymentMethod: paymentMethodInput,
    });

    setIsLaunching(true);
    setLaunchError(null);
    try {
      await onSaveFinancialEntry(payableEntry);
      setLaunchingRow(null);
      setFeedback(
        `Comissão de ${launchingRow.sellerName} (${formatCurrencyBRL(
          launchingRow.commissionAmount
        )}) lançada no Contas a Pagar para ${formatIsoDateBr(dueDateInput)}.`
      );
      window.setTimeout(() => setFeedback(null), 5500);
    } catch (err) {
      setLaunchError(
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível lançar a comissão no Contas a Pagar.'
      );
    } finally {
      setIsLaunching(false);
    }
  };

  const handleExportCsv = () => {
    const csv = generateSellerCommissionsCsv({ rows, periodLabel });
    downloadCsvFile(
      csv,
      `comissoes_vendedores_${getTodayIsoDate()}.csv`
    );
  };

  return (
    <div className="space-y-4" data-testid="seller-commissions-panel">
      {/* 4 KPIs de Comissões */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Vendas Comissionadas
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
            {formatCurrencyBRL(summary.totalCommissionableSales)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
            {summary.sellersWithSalesCount} vendedor(es) com vendas concluídas
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Total de Comissões
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
            {formatCurrencyBRL(summary.totalCommissionAmount)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
            Taxa média efetiva: {summary.effectiveAverageRatePercent}%
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Pendente de Lançar no Financeiro
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              summary.pendingLaunchAmount > 0
                ? 'text-orange-300'
                : 'text-emerald-400'
            }`}
          >
            {formatCurrencyBRL(summary.pendingLaunchAmount)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
            {summary.pendingLaunchCount} vendedor(es) aguardando Contas a Pagar
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Vendas sem Vendedor Informado
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              summary.unassignedOrdersCount > 0
                ? 'text-amber-300'
                : 'text-slate-300'
            }`}
          >
            {summary.unassignedOrdersCount} pedido(s)
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
            {formatCurrencyBRL(summary.unassignedSalesTotal)} fora da apuração
          </div>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className="rounded-lg px-4 py-2.5 text-xs bg-emerald-950/50 border border-emerald-800/70 text-emerald-200 flex items-center justify-between"
        >
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fechar aviso"
            className="text-emerald-300 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {summary.unassignedOrdersCount > 0 && (
        <div className="rounded-lg px-4 py-2.5 text-xs bg-amber-950/35 border border-amber-500/35 text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
          <span>
            Existem <strong>{summary.unassignedOrdersCount} venda(s) concluída(s)</strong> (
            {formatCurrencyBRL(summary.unassignedSalesTotal)}) no período sem vendedor atribuído no orçamento.
          </span>
        </div>
      )}

      {/* Barra de Controle: Taxa Padrão + Exportar CSV */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
          <label className="inline-flex items-center gap-2 bg-[#111827] border border-slate-800 rounded-lg px-3 py-1.5">
            <span>Comissão padrão (%):</span>
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={defaultRate}
              onChange={(e) =>
                setDefaultRate(
                  Math.max(0, Math.min(100, Number(e.target.value) || 0))
                )
              }
              aria-label="Percentual padrão de comissão"
              className="w-16 bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded px-2 py-0.5 text-xs font-mono text-white text-right outline-none"
            />
          </label>
          <span className="text-slate-400">
            Base: vendas concluídas em <strong className="text-slate-200">{periodLabel}</strong>
          </span>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          disabled={rows.length === 0}
          className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#111827] hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Exportar Comissões (CSV)</span>
        </button>
      </div>

      {/* Tabela de Comissões por Vendedor */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-8 text-center space-y-1.5">
            <p className="text-sm font-semibold text-slate-200">
              Nenhum vendedor cadastrado ou venda comissionada neste período.
            </p>
            <p className="text-xs text-slate-400">
              Cadastre vendedores em Cadastros → Vendedores e atribua o vendedor responsável ao fechar orçamentos.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-[#0B0F17]/60">
                  <th className="py-2.5 px-3">Vendedor</th>
                  <th className="py-2.5 px-3 text-right">Vendas</th>
                  <th className="py-2.5 px-3 text-right">Faturamento</th>
                  <th className="py-2.5 px-3 text-right">Taxa (%)</th>
                  <th className="py-2.5 px-3 text-right">Comissão Apurada</th>
                  <th className="py-2.5 px-3 text-right">Contas a Pagar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {rows.map((row) => {
                  const isExpanded = expandedSellerKey === row.sellerKey;
                  const alreadyLaunched = Boolean(row.existingPayableEntry);

                  return (
                    <React.Fragment key={row.sellerKey}>
                      <tr className="hover:bg-slate-800/40 transition-colors">
                        <td className="py-3 px-3 min-w-[200px]">
                          <div className="flex items-center gap-2">
                            {row.orders.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSellerKey(
                                    isExpanded ? null : row.sellerKey
                                  )
                                }
                                aria-label={`Ver vendas de ${row.sellerName}`}
                                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                              >
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                              </button>
                            )}
                            <div>
                              <div className="font-semibold text-white">
                                {row.sellerName}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                {row.active ? 'Ativo' : 'Inativo'}
                                {row.sellerPhone && (
                                  <>
                                    <span className="mx-1.5 text-slate-600">&middot;</span>
                                    <span className="font-mono">
                                      {row.sellerPhone}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                          <div className="text-slate-100 font-semibold">
                            {row.ordersCount}
                          </div>
                          {row.ordersCount > 0 && (
                            <div className="text-[10px] text-slate-400">
                              Ticket {formatCurrencyBRL(row.averageTicket)}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-100">
                          {formatCurrencyBRL(row.grossSalesTotal)}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={0.5}
                              value={row.commissionPercent}
                              onChange={(e) =>
                                handleRateChange(row, e.target.value)
                              }
                              aria-label={`Percentual de comissão de ${row.sellerName}`}
                              className="w-16 bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1 text-xs font-mono text-white text-right outline-none"
                            />
                            <span className="text-slate-400 font-mono">%</span>
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums font-bold text-emerald-400">
                          {formatCurrencyBRL(row.commissionAmount)}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          {alreadyLaunched && row.existingPayableEntry ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300">
                              <CheckCircle2
                                className="w-3.5 h-3.5"
                                aria-hidden="true"
                              />
                              <span>
                                {row.existingPayableEntry.status === 'paid'
                                  ? `Pago ${formatIsoDateBr(
                                      row.existingPayableEntry.paidDate ||
                                        row.existingPayableEntry.dueDate
                                    )}`
                                  : `Lançado (${formatIsoDateBr(
                                      row.existingPayableEntry.dueDate
                                    )})`}
                              </span>
                            </span>
                          ) : row.commissionAmount > 0 &&
                            onSaveFinancialEntry ? (
                            <button
                              type="button"
                              onClick={() => openLaunchModal(row)}
                              className="px-2.5 py-1.5 rounded-md bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/40 text-orange-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Wallet
                                className="w-3.5 h-3.5"
                                aria-hidden="true"
                              />
                              <span>Lançar no Contas a Pagar</span>
                            </button>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                      </tr>

                      {isExpanded && row.orders.length > 0 && (
                        <tr className="bg-[#0B0F17]/80">
                          <td colSpan={6} className="px-8 py-3">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                              Vendas Concluídas de {row.sellerName} ({row.orders.length})
                            </div>
                            <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-lg bg-[#111827]">
                              {row.orders.map((ord) => (
                                <div
                                  key={ord.orderId}
                                  className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <span className="font-mono font-bold text-orange-300">
                                      {ord.protocol}
                                    </span>
                                    <span className="mx-1.5 text-slate-600">&middot;</span>
                                    <span className="font-mono text-slate-400">
                                      {formatIsoDateBr(ord.dateIso)}
                                    </span>
                                    <span className="mx-1.5 text-slate-600">&middot;</span>
                                    <span className="text-slate-200">
                                      {ord.customerName}
                                    </span>
                                  </div>
                                  <div className="font-mono tabular-nums flex items-center gap-3 shrink-0">
                                    <span className="text-slate-300">
                                      Venda: {formatCurrencyBRL(ord.orderTotal)}
                                    </span>
                                    <span className="text-emerald-400 font-semibold">
                                      Com.: {formatCurrencyBRL(ord.commissionAmount)}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal: Confirmar Lançamento da Comissão no Contas a Pagar */}
      {launchingRow && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="commission-launch-modal-title"
        >
          <div
            ref={launchDialogRef}
            tabIndex={-1}
            data-testid="commission-launch-modal"
            className="bg-[#111827] border border-slate-700 rounded-xl w-full max-w-md shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3
                id="commission-launch-modal-title"
                className="text-sm font-bold text-white"
              >
                Lançar Comissão no Contas a Pagar
              </h3>
              <button
                type="button"
                onClick={() => setLaunchingRow(null)}
                disabled={isLaunching}
                aria-label="Fechar modal"
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form
              onSubmit={handleConfirmLaunchPayable}
              className="p-5 space-y-4"
            >
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 text-xs space-y-1">
                <div className="font-semibold text-white">
                  {launchingRow.sellerName}
                </div>
                <div className="text-slate-400">
                  {launchingRow.ordersCount} venda(s) concluída(s) &middot;{' '}
                  {periodLabel}
                </div>
                <div className="font-mono tabular-nums pt-1 text-slate-300">
                  Faturamento: {formatCurrencyBRL(launchingRow.grossSalesTotal)}{' '}
                  &middot; Taxa: {launchingRow.commissionPercent}% &middot;{' '}
                  <strong className="text-emerald-400">
                    {formatCurrencyBRL(launchingRow.commissionAmount)}
                  </strong>
                </div>
              </div>

              {launchError && (
                <div
                  role="alert"
                  className="bg-rose-950/60 border border-rose-700/70 rounded-lg px-3 py-2 text-xs text-rose-200"
                >
                  {launchError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="commission-due-date"
                    className="block text-[11px] font-semibold text-slate-300 mb-1"
                  >
                    Data de Vencimento
                  </label>
                  <input
                    id="commission-due-date"
                    type="date"
                    value={dueDateInput}
                    onChange={(e) => setDueDateInput(e.target.value)}
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none"
                    required
                  />
                </div>

                <div>
                  <label
                    htmlFor="commission-payment-method"
                    className="block text-[11px] font-semibold text-slate-300 mb-1"
                  >
                    Forma de Pagamento
                  </label>
                  <select
                    id="commission-payment-method"
                    value={paymentMethodInput}
                    onChange={(e) => setPaymentMethodInput(e.target.value)}
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                  >
                    {FINANCIAL_PAYMENT_METHOD_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setLaunchingRow(null)}
                  disabled={isLaunching}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isLaunching}
                  className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-xs font-bold text-slate-950 cursor-pointer"
                >
                  {isLaunching ? 'Lançando...' : 'Confirmar Lançamento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
