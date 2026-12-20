import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Edit3,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  downloadCsvFile,
  formatCurrencyBRL,
  type Order,
} from '../erp/erpLogic';
import { fromCents, toCents } from '../erp/pricingAndWhatsApp';
import type { PublicBidItem } from '../erp/biddingModule';
import type { PurchaseInvoiceRecord } from '../erp/nfeXmlImporter';
import type { ServiceOrderRecord } from '../erp/serviceOrderModule';
import type {
  CustomerItem,
  SupplierItem,
} from '../erp/customerSupplierRegistrations';
import {
  FINANCIAL_CATEGORY_LABELS,
  FINANCIAL_PAYMENT_METHOD_OPTIONS,
  FINANCIAL_STATUS_LABELS,
  FINANCIAL_TYPE_LABELS,
  buildBatchOverdueSettlementEntries,
  computeFinancialSummary,
  computeMonthlyCashFlowSeries,
  computePendingFinancialSyncBatch,
  formatIsoDateBr,
  generateFinancialCsv,
  getEntryRemainingAmount,
  getTodayIsoDate,
  isFinancialEntryOverdue,
  validateFinancialEntryDraft,
  type BatchOverdueAction,
  type BatchOverdueScope,
  type FinancialCategory,
  type FinancialEntry,
  type FinancialEntryStatus,
  type FinancialEntryType,
} from '../erp/financialModule';
import {
  formatDecimalForEdit,
  parseBrazilianDecimalInput,
  sanitizeDecimalInputDraft,
} from '../erp/numericInputUtils';
import { normalizeRegistrationDocId } from '../erp/auxiliaryRegistrations';
import { loadFiscalConfig } from '../erp/fiscalConfigService';
import { loadFiscalHistory } from '../erp/fiscalApiClient';
import { CollectionLadderPanel } from './CollectionLadderPanel';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

export interface FinancialViewProps {
  entries: FinancialEntry[];
  orders: Order[];
  purchaseInvoices: PurchaseInvoiceRecord[];
  bids: PublicBidItem[];
  serviceOrders?: ServiceOrderRecord[];
  customers: CustomerItem[];
  suppliers: SupplierItem[];
  onSaveEntry: (entry: FinancialEntry) => Promise<void>;
  onBatchCreateEntries: (newEntries: FinancialEntry[]) => Promise<void>;
  onDeleteEntry: (entryId: string) => Promise<void>;
  onOpenCsvImport?: () => void;
}

type FinancialSubTab = 'overview' | 'receivable' | 'payable' | 'collections';
type StatusFilter = 'all' | 'open' | 'overdue' | 'paid' | 'canceled';

interface EntryFormState {
  id: string;
  type: FinancialEntryType;
  category: FinancialCategory;
  description: string;
  counterpartyName: string;
  counterpartyDocument: string;
  issueDate: string;
  dueDate: string;
  amount: string;
  paymentMethod: string;
  status: FinancialEntryStatus;
  paidAmount: string;
  paidDate: string;
  notes: string;
  sourceType: FinancialEntry['sourceType'];
  sourceId?: string;
  sourceLabel?: string;
  installmentNumber?: number;
  installmentTotal?: number;
  createdAt?: string;
}

const createEmptyForm = (defaultType: FinancialEntryType = 'receivable'): EntryFormState => {
  const today = getTodayIsoDate();
  return {
    id: '',
    type: defaultType,
    category: defaultType === 'receivable' ? 'venda_balcao' : 'despesa_fixa',
    description: '',
    counterpartyName: '',
    counterpartyDocument: '',
    issueDate: today,
    dueDate: today,
    amount: '',
    paymentMethod: 'PIX',
    status: 'pending',
    paidAmount: '0',
    paidDate: '',
    notes: '',
    sourceType: 'manual',
  };
};

export const FinancialView: React.FC<FinancialViewProps> = ({
  entries,
  orders,
  purchaseInvoices,
  bids,
  serviceOrders = [],
  customers,
  suppliers,
  onSaveEntry,
  onBatchCreateEntries,
  onDeleteEntry,
  onOpenCsvImport,
}) => {
  const [subTab, setSubTab] = useState<FinancialSubTab>('overview');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [monthFilter, setMonthFilter] = useState<string>('');

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [formState, setFormState] = useState<EntryFormState>(() =>
    createEmptyForm('receivable')
  );
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  const [settlingEntry, setSettlingEntry] = useState<FinancialEntry | null>(null);
  const [settleAmountInput, setSettleAmountInput] = useState('');
  const [settleDateInput, setSettleDateInput] = useState(getTodayIsoDate());
  const [settleMethodInput, setSettleMethodInput] = useState('PIX');
  const [settleError, setSettleError] = useState<string | null>(null);
  const [isSettling, setIsSettling] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isBatchOverdueOpen, setIsBatchOverdueOpen] = useState(false);
  const [batchOverdueScope, setBatchOverdueScope] =
    useState<BatchOverdueScope>('purchase_invoices');
  const [batchOverdueAction, setBatchOverdueAction] =
    useState<BatchOverdueAction>('cancel_stock_only');
  const [batchSettleDate, setBatchSettleDate] = useState(getTodayIsoDate());
  const [batchSettleMethod, setBatchSettleMethod] = useState('PIX');
  const [batchOverdueError, setBatchOverdueError] = useState<string | null>(null);
  const [isBatchSettling, setIsBatchSettling] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const todayIso = getTodayIsoDate();

  const summary = useMemo(
    () => computeFinancialSummary(entries, todayIso),
    [entries, todayIso]
  );

  const overdueEntries = useMemo(
    () => entries.filter((e) => isFinancialEntryOverdue(e, todayIso)),
    [entries, todayIso]
  );

  const overduePurchaseEntries = useMemo(
    () =>
      overdueEntries.filter((e) => e.sourceType === 'purchase_invoice'),
    [overdueEntries]
  );

  const batchPreviewEntries = useMemo(
    () =>
      buildBatchOverdueSettlementEntries(entries, {
        scope: batchOverdueScope,
        action: batchOverdueAction,
        settleDateIso: batchSettleDate,
        paymentMethod: batchSettleMethod,
        todayIso,
      }),
    [
      entries,
      batchOverdueScope,
      batchOverdueAction,
      batchSettleDate,
      batchSettleMethod,
      todayIso,
    ]
  );

  const batchPreviewRemainingTotal = useMemo(() => {
    const ids = new Set(batchPreviewEntries.map((e) => e.id));
    return fromCents(
      entries
        .filter((e) => ids.has(e.id))
        .reduce((acc, e) => acc + toCents(getEntryRemainingAmount(e)), 0)
    );
  }, [entries, batchPreviewEntries]);

  const cashFlowSeries = useMemo(
    () => computeMonthlyCashFlowSeries(entries, 6),
    [entries]
  );

  const pendingSyncBatch = useMemo(
    () =>
      computePendingFinancialSyncBatch({
        orders,
        purchaseInvoices,
        bids,
        serviceOrders,
        existingEntries: entries,
      }),
    [orders, purchaseInvoices, bids, serviceOrders, entries]
  );

  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return entries
      .filter((entry) => {
        if (subTab === 'receivable' && entry.type !== 'receivable') return false;
        if (subTab === 'payable' && entry.type !== 'payable') return false;
        if (categoryFilter !== 'all' && entry.category !== categoryFilter) {
          return false;
        }
        if (monthFilter) {
          const refMonth = (
            entry.status === 'paid' && entry.paidDate
              ? entry.paidDate
              : entry.dueDate
          ).slice(0, 7);
          if (refMonth !== monthFilter) return false;
        }
        if (statusFilter === 'open') {
          if (entry.status !== 'pending' && entry.status !== 'partial') return false;
        } else if (statusFilter === 'overdue') {
          if (!isFinancialEntryOverdue(entry, todayIso)) return false;
        } else if (statusFilter === 'paid') {
          if (entry.status !== 'paid') return false;
        } else if (statusFilter === 'canceled') {
          if (entry.status !== 'canceled') return false;
        }
        if (!q) return true;
        return (
          entry.description.toLowerCase().includes(q) ||
          entry.counterpartyName.toLowerCase().includes(q) ||
          (entry.counterpartyDocument || '').toLowerCase().includes(q) ||
          (entry.sourceLabel || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aOverdue = isFinancialEntryOverdue(a, todayIso) ? 0 : 1;
        const bOverdue = isFinancialEntryOverdue(b, todayIso) ? 0 : 1;
        if (aOverdue !== bOverdue) return aOverdue - bOverdue;
        const aOpen = a.status === 'pending' || a.status === 'partial' ? 0 : 1;
        const bOpen = b.status === 'pending' || b.status === 'partial' ? 0 : 1;
        if (aOpen !== bOpen) return aOpen - bOpen;
        return a.dueDate.localeCompare(b.dueDate);
      });
  }, [entries, subTab, searchTerm, statusFilter, categoryFilter, monthFilter, todayIso]);

  const formDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isFormOpen,
    onClose: () => {
      if (!isSaving) setIsFormOpen(false);
    },
    disableEscape: isSaving,
  });

  const settleDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(settlingEntry),
    onClose: () => {
      if (!isSettling) setSettlingEntry(null);
    },
    disableEscape: isSettling,
  });

  const batchOverdueDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isBatchOverdueOpen,
    onClose: () => {
      if (!isBatchSettling) setIsBatchOverdueOpen(false);
    },
    disableEscape: isBatchSettling,
  });

  const showTempFeedback = (
    message: string,
    type: 'success' | 'error' = 'success'
  ) => {
    setFeedback({ type, message });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, type === 'error' ? 6500 : 4500);
  };

  const openCreateModal = (defaultType?: FinancialEntryType) => {
    const resolvedType: FinancialEntryType =
      defaultType || (subTab === 'payable' ? 'payable' : 'receivable');
    setFormState(createEmptyForm(resolvedType));
    setFormErrors({});
    setIsFormOpen(true);
  };

  const openEditModal = (entry: FinancialEntry) => {
    setFormState({
      id: entry.id,
      type: entry.type,
      category: entry.category,
      description: entry.description,
      counterpartyName: entry.counterpartyName,
      counterpartyDocument: entry.counterpartyDocument || '',
      issueDate: entry.issueDate,
      dueDate: entry.dueDate,
      amount: formatDecimalForEdit(entry.amount, { fixedDecimals: 2 }),
      paymentMethod: entry.paymentMethod || 'PIX',
      status: entry.status,
      paidAmount: formatDecimalForEdit(entry.paidAmount, { fixedDecimals: 2 }),
      paidDate: entry.paidDate || '',
      notes: entry.notes || '',
      sourceType: entry.sourceType,
      sourceId: entry.sourceId,
      sourceLabel: entry.sourceLabel,
      installmentNumber: entry.installmentNumber,
      installmentTotal: entry.installmentTotal,
      createdAt: entry.createdAt,
    });
    setFormErrors({});
    setIsFormOpen(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = parseBrazilianDecimalInput(formState.amount);
    const numericAmount = parsedAmount ?? NaN;
    const validation = validateFinancialEntryDraft({
      type: formState.type,
      category: formState.category,
      description: formState.description,
      counterpartyName: formState.counterpartyName,
      issueDate: formState.issueDate,
      dueDate: formState.dueDate,
      amount: numericAmount,
    });
    if (!validation.valid) {
      setFormErrors(validation.errors);
      return;
    }

    const nowIso = new Date().toISOString();
    const safeAmount = fromCents(toCents(numericAmount));
    const parsedPaid = parseBrazilianDecimalInput(formState.paidAmount) ?? 0;
    let safePaidAmount = fromCents(Math.max(0, toCents(parsedPaid)));
    let resolvedStatus = formState.status;
    let resolvedPaidDate = formState.paidDate || undefined;

    if (resolvedStatus === 'paid') {
      safePaidAmount = safeAmount;
      resolvedPaidDate = resolvedPaidDate || getTodayIsoDate();
    } else if (resolvedStatus === 'pending' || resolvedStatus === 'canceled') {
      safePaidAmount = 0;
      resolvedPaidDate = undefined;
    } else if (resolvedStatus === 'partial') {
      safePaidAmount = Math.min(safeAmount, safePaidAmount);
      if (safePaidAmount <= 0) {
        resolvedStatus = 'pending';
        resolvedPaidDate = undefined;
      } else if (safePaidAmount >= safeAmount) {
        resolvedStatus = 'paid';
        resolvedPaidDate = resolvedPaidDate || getTodayIsoDate();
      } else {
        resolvedPaidDate = resolvedPaidDate || getTodayIsoDate();
      }
    }

    const entryId =
      formState.id ||
      normalizeRegistrationDocId(
        `FIN-MAN-${Date.now().toString(36).toUpperCase()}`,
        'FIN'
      );

    const payload: FinancialEntry = {
      id: entryId,
      type: formState.type,
      status: resolvedStatus,
      category: formState.category,
      description: formState.description.trim(),
      counterpartyName: formState.counterpartyName.trim(),
      ...(formState.counterpartyDocument.trim()
        ? { counterpartyDocument: formState.counterpartyDocument.trim() }
        : {}),
      issueDate: formState.issueDate,
      dueDate: formState.dueDate,
      ...(resolvedPaidDate ? { paidDate: resolvedPaidDate } : {}),
      amount: safeAmount,
      paidAmount: safePaidAmount,
      ...(formState.paymentMethod.trim()
        ? { paymentMethod: formState.paymentMethod.trim() }
        : {}),
      sourceType: formState.sourceType,
      ...(formState.sourceId ? { sourceId: formState.sourceId } : {}),
      ...(formState.sourceLabel ? { sourceLabel: formState.sourceLabel } : {}),
      ...(formState.installmentNumber !== undefined
        ? { installmentNumber: formState.installmentNumber }
        : {}),
      ...(formState.installmentTotal !== undefined
        ? { installmentTotal: formState.installmentTotal }
        : {}),
      ...(formState.notes.trim() ? { notes: formState.notes.trim() } : {}),
      createdAt: formState.createdAt || nowIso,
      updatedAt: nowIso,
    };

    setIsSaving(true);
    try {
      await onSaveEntry(payload);
      setIsFormOpen(false);
      showTempFeedback(
        formState.id
          ? 'Lançamento financeiro atualizado com sucesso.'
          : 'Lançamento financeiro registrado com sucesso.'
      );
    } catch (err) {
      setFormErrors({
        submit:
          err instanceof Error && err.message
            ? err.message
            : 'Falha ao salvar o lançamento financeiro no banco de dados.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const openSettleModal = (entry: FinancialEntry) => {
    const remaining = getEntryRemainingAmount(entry);
    setSettlingEntry(entry);
    setSettleAmountInput(
      formatDecimalForEdit(remaining, { fixedDecimals: 2 })
    );
    setSettleDateInput(getTodayIsoDate());
    setSettleMethodInput(entry.paymentMethod || 'PIX');
    setSettleError(null);
  };

  const handleConfirmSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settlingEntry) return;
    const payVal = parseBrazilianDecimalInput(settleAmountInput);
    if (payVal === null || !Number.isFinite(payVal) || payVal <= 0) {
      setSettleError('Informe um valor recebido/pago maior que zero.');
      return;
    }
    setSettleError(null);

    const amountCents = toCents(settlingEntry.amount);
    const newPaidCents = Math.min(
      amountCents,
      toCents(settlingEntry.paidAmount) + toCents(payVal)
    );
    const newStatus: FinancialEntryStatus =
      newPaidCents >= amountCents ? 'paid' : 'partial';

    const updated: FinancialEntry = {
      ...settlingEntry,
      paidAmount: fromCents(newPaidCents),
      status: newStatus,
      paidDate: settleDateInput || getTodayIsoDate(),
      paymentMethod: settleMethodInput || settlingEntry.paymentMethod || 'PIX',
      updatedAt: new Date().toISOString(),
    };

    setIsSettling(true);
    try {
      await onSaveEntry(updated);
      setSettlingEntry(null);
      showTempFeedback(
        newStatus === 'paid'
          ? 'Baixa total registrada com sucesso.'
          : 'Baixa parcial registrada com sucesso.'
      );
    } catch (err) {
      setSettleError(
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível registrar a baixa financeira.'
      );
    } finally {
      setIsSettling(false);
    }
  };

  const handleSyncErp = async () => {
    if (pendingSyncBatch.length === 0 || isSyncing) return;
    setIsSyncing(true);
    try {
      await onBatchCreateEntries(pendingSyncBatch);
      showTempFeedback(
        `${pendingSyncBatch.length} lançamento(s) sincronizado(s) automaticamente do ERP.`
      );
    } catch (err) {
      showTempFeedback(
        err instanceof Error && err.message
          ? err.message
          : 'Falha ao sincronizar títulos pendentes do ERP.',
        'error'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const openBatchOverdueModal = () => {
    const hasOverdueNfes = overduePurchaseEntries.length > 0;
    setBatchOverdueScope(hasOverdueNfes ? 'purchase_invoices' : 'all_overdue');
    setBatchOverdueAction(hasOverdueNfes ? 'cancel_stock_only' : 'settle_paid');
    setBatchSettleDate(getTodayIsoDate());
    setBatchSettleMethod('PIX');
    setBatchOverdueError(null);
    setIsBatchOverdueOpen(true);
  };

  const handleConfirmBatchOverdue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBatchSettling) return;
    const updatedEntries = buildBatchOverdueSettlementEntries(entries, {
      scope: batchOverdueScope,
      action: batchOverdueAction,
      settleDateIso: batchSettleDate,
      paymentMethod: batchSettleMethod,
      todayIso,
    });
    if (updatedEntries.length === 0) {
      setBatchOverdueError('Nenhum título vencido encontrado para este filtro.');
      return;
    }
    setBatchOverdueError(null);
    setIsBatchSettling(true);
    try {
      await onBatchCreateEntries(updatedEntries);
      setIsBatchOverdueOpen(false);
      showTempFeedback(
        batchOverdueAction === 'cancel_stock_only'
          ? `${updatedEntries.length} nota(s)/título(s) em atraso baixado(s) sem impacto no fluxo de caixa.`
          : `${updatedEntries.length} nota(s)/título(s) em atraso quitado(s) com sucesso.`
      );
    } catch (err) {
      setBatchOverdueError(
        err instanceof Error && err.message
          ? err.message
          : 'Falha ao dar baixa em lote nos títulos vencidos.'
      );
    } finally {
      setIsBatchSettling(false);
    }
  };

  const handleExportCsv = () => {
    const csv = generateFinancialCsv(filteredEntries);
    downloadCsvFile(
      csv,
      `financeiro_tem_de_tudo_${getTodayIsoDate()}.csv`
    );
  };

  const counterpartySuggestions = useMemo(() => {
    if (formState.type === 'receivable') {
      return customers.map((c) => ({ name: c.name, doc: c.document || '' }));
    }
    return suppliers.map((s) => ({ name: s.name, doc: s.document || '' }));
  }, [formState.type, customers, suppliers]);

  return (
    <div className="space-y-5">
      {/* Cabeçalho e Ações Principais */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white tracking-tight">
            Financeiro · Contas a Receber, Pagar e Fluxo de Caixa
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Vendas concluídas, compras XML, licitações empenhadas e OS entregues sincronizam automaticamente em tempo real.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {overdueEntries.length > 0 && (
            <button
              type="button"
              onClick={openBatchOverdueModal}
              data-testid="financial-batch-settle-overdue-btn"
              className="px-3.5 py-2 rounded-lg text-xs font-bold bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/45 text-amber-300 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {overduePurchaseEntries.length > 0
                  ? `Baixar NF-es Vencidas (${overduePurchaseEntries.length})`
                  : `Baixar Vencidas (${overdueEntries.length})`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSyncErp}
            disabled={pendingSyncBatch.length === 0 || isSyncing}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              pendingSyncBatch.length > 0
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                : 'bg-[#111827] border-slate-800 text-slate-500 cursor-not-allowed'
            }`}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
            />
            <span>
              {pendingSyncBatch.length > 0
                ? `Sincronizar ERP (${pendingSyncBatch.length} pendente${pendingSyncBatch.length === 1 ? '' : 's'})`
                : 'ERP Sincronizado'}
            </span>
          </button>

          {onOpenCsvImport && (
            <button
              type="button"
              onClick={onOpenCsvImport}
              data-testid="financial-import-csv-btn"
              className="px-3 py-2 rounded-lg text-xs font-semibold bg-[#111827] hover:bg-slate-800 border border-slate-700 text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-sky-400" />
              <span>Importar CSV</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredEntries.length === 0}
            className="px-3 py-2 rounded-lg text-xs font-semibold bg-[#111827] hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar CSV</span>
          </button>

          <button
            type="button"
            onClick={() => openCreateModal()}
            className="px-3.5 py-2 rounded-lg text-xs font-bold bg-orange-500 hover:bg-orange-400 text-slate-950 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Lançamento</span>
          </button>
        </div>
      </div>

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
            className={
              feedback.type === 'error'
                ? 'text-rose-300 hover:text-white cursor-pointer'
                : 'text-emerald-400 hover:text-white cursor-pointer'
            }
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Faixa de 4 KPIs Financeiros */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Saldo Realizado (Caixa)
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              summary.netCashFlow >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatCurrencyBRL(summary.netCashFlow)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1.5">
            Entradas {formatCurrencyBRL(summary.realizedInflow)} · Saídas{' '}
            {formatCurrencyBRL(summary.realizedOutflow)}
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            A Receber (Em Aberto)
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
            {formatCurrencyBRL(summary.totalReceivableOpen)}
          </div>
          <div className="text-[11px] font-mono tabular-nums mt-1.5">
            {summary.overdueReceivable > 0 ? (
              <span className="text-rose-400">
                Vencido: {formatCurrencyBRL(summary.overdueReceivable)}
              </span>
            ) : (
              <span className="text-slate-400">Nenhum recebível vencido</span>
            )}
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            A Pagar (Em Aberto)
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
            {formatCurrencyBRL(summary.totalPayableOpen)}
          </div>
          <div className="text-[11px] font-mono tabular-nums mt-1.5">
            {summary.overduePayable > 0 ? (
              <span className="text-rose-400">
                Em atraso: {formatCurrencyBRL(summary.overduePayable)}
              </span>
            ) : (
              <span className="text-slate-400">Pagamentos em dia</span>
            )}
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Projeção Líquida Total
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              summary.projectedBalance >= 0 ? 'text-cyan-300' : 'text-rose-400'
            }`}
          >
            {formatCurrencyBRL(summary.projectedBalance)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1.5">
            {summary.overdueCount} vencido(s) · {summary.dueSoonCount} vence(m) em 7 dias
          </div>
        </div>
      </div>

      {/* Sub-abas + Filtros */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          className="inline-flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg self-start"
          role="tablist"
          aria-label="Visão financeira"
        >
          {(
            [
              { id: 'overview', label: 'Fluxo de Caixa' },
              { id: 'receivable', label: 'Contas a Receber' },
              { id: 'payable', label: 'Contas a Pagar' },
              { id: 'collections', label: 'Régua de Cobrança' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={subTab === t.id}
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                subTab === t.id
                  ? 'bg-orange-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {subTab !== 'collections' && (

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[210px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar descrição, cliente, NF-e..."
              className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            aria-label="Filtrar por situação"
            className="bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none"
          >
            <option value="all">Todas Situações</option>
            <option value="open">Em Aberto / Parcial</option>
            <option value="overdue">Somente Vencidos</option>
            <option value="paid">Quitados</option>
            <option value="canceled">Cancelados</option>
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filtrar por categoria"
            className="bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none"
          >
            <option value="all">Todas Categorias</option>
            {Object.entries(FINANCIAL_CATEGORY_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>

          <input
            type="month"
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            aria-label="Filtrar por mês"
            className="bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200 outline-none"
          />
          {monthFilter && (
            <button
              type="button"
              onClick={() => setMonthFilter('')}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Limpar mês
            </button>
          )}
        </div>
        )}
      </div>

      {/* Régua de Cobrança & Inadimplência */}
      {subTab === 'collections' && (
        <CollectionLadderPanel
          financialEntries={entries}
          customers={customers}
          orders={orders}
          serviceOrders={serviceOrders}
          fiscalHistory={loadFiscalHistory()}
          fiscalConfig={loadFiscalConfig()}
          onSaveEntry={onSaveEntry}
          compactHeader
        />
      )}

      {/* Gráfico de Fluxo de Caixa Mensal (na aba Fluxo de Caixa) */}
      {subTab === 'overview' && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-bold text-white">
                Entradas vs. Saídas por Mês
              </h3>
              <p className="text-[11px] text-slate-400">
                Consolidado por data de pagamento (quitados) ou vencimento (em aberto).
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] font-mono">
              <span className="text-emerald-400">■ Entradas (Receber)</span>
              <span className="text-rose-400">■ Saídas (Pagar)</span>
            </div>
          </div>

          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={cashFlowSeries}
                margin={{ top: 6, right: 12, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#94a3b8', fontSize: 11 }}
                  axisLine={{ stroke: '#334155' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#94a3b8', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) =>
                    v >= 1000 ? `R$${(v / 1000).toFixed(0)}k` : `R$${v}`
                  }
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0F17',
                    borderColor: '#334155',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                  formatter={(value: unknown, name: unknown) => [
                    formatCurrencyBRL(Number(value) || 0),
                    name === 'entradas' ? 'Entradas' : 'Saídas',
                  ]}
                />
                <Bar dataKey="entradas" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={32} />
                <Bar dataKey="saidas" fill="#f43f5e" radius={[4, 4, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Tabela de Lançamentos Financeiros */}
      {subTab !== 'collections' && (
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between text-xs text-slate-400">
          <span>
            Exibindo{' '}
            <strong className="text-white font-mono tabular-nums">
              {filteredEntries.length}
            </strong>{' '}
            lançamento(s)
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => openCreateModal('receivable')}
              className="text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
            >
              + Recebível
            </button>
            <span className="text-slate-700">&middot;</span>
            <button
              type="button"
              onClick={() => openCreateModal('payable')}
              className="text-rose-400 hover:text-rose-300 font-semibold cursor-pointer"
            >
              + Despesa / Pagar
            </button>
          </div>
        </div>

        {filteredEntries.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-200">
              Nenhum lançamento financeiro encontrado neste filtro.
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Clique em &ldquo;Sincronizar ERP&rdquo; para importar pedidos concluídos, XMLs de compra e empenhos de licitações, ou registre uma movimentação manual.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-[#0B0F17]/60">
                  <th className="py-2.5 px-3">Vencimento</th>
                  <th className="py-2.5 px-3">Descrição / Origem</th>
                  <th className="py-2.5 px-3">Cliente / Fornecedor</th>
                  <th className="py-2.5 px-3">Situação</th>
                  <th className="py-2.5 px-3 text-right">Valor</th>
                  <th className="py-2.5 px-3 text-right">Em Aberto</th>
                  <th className="py-2.5 px-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {filteredEntries.map((entry) => {
                  const overdue = isFinancialEntryOverdue(entry, todayIso);
                  const remaining = getEntryRemainingAmount(entry);
                  const isOpen =
                    entry.status === 'pending' || entry.status === 'partial';

                  return (
                    <tr
                      key={entry.id}
                      className="hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono tabular-nums">
                        <div
                          className={
                            overdue
                              ? 'text-rose-400 font-bold'
                              : 'text-slate-200'
                          }
                        >
                          {formatIsoDateBr(entry.dueDate)}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {entry.paidDate
                            ? `Pago ${formatIsoDateBr(entry.paidDate)}`
                            : `Emis. ${formatIsoDateBr(entry.issueDate)}`}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 min-w-[220px]">
                        <div className="flex items-center gap-1.5">
                          {entry.type === 'receivable' ? (
                            <ArrowDownLeft
                              className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <ArrowUpRight
                              className="w-3.5 h-3.5 text-rose-400 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span className="font-semibold text-white">
                            {entry.description}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          <span>{FINANCIAL_TYPE_LABELS[entry.type]}</span>
                          <span className="mx-1.5 text-slate-600">&middot;</span>
                          <span>{FINANCIAL_CATEGORY_LABELS[entry.category]}</span>
                          {entry.paymentMethod && (
                            <>
                              <span className="mx-1.5 text-slate-600">&middot;</span>
                              <span className="text-slate-300">
                                {entry.paymentMethod}
                              </span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="py-2.5 px-3">
                        <div className="text-slate-200 font-medium">
                          {entry.counterpartyName}
                        </div>
                        {entry.counterpartyDocument && (
                          <div className="text-[11px] font-mono text-slate-500">
                            {entry.counterpartyDocument}
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap font-semibold">
                        {overdue ? (
                          <span className="text-rose-400">Vencido</span>
                        ) : entry.status === 'paid' ? (
                          <span className="text-emerald-400">Quitado</span>
                        ) : entry.status === 'partial' ? (
                          <span className="text-amber-300">Parcial</span>
                        ) : entry.status === 'canceled' ? (
                          <span className="text-slate-500">Cancelado</span>
                        ) : (
                          <span className="text-cyan-300">Em Aberto</span>
                        )}
                      </td>

                      <td
                        className={`py-2.5 px-3 text-right whitespace-nowrap font-mono tabular-nums font-bold ${
                          entry.type === 'receivable'
                            ? 'text-emerald-300'
                            : 'text-rose-300'
                        }`}
                      >
                        {entry.type === 'receivable' ? '+' : '-'}
                        {formatCurrencyBRL(entry.amount)}
                      </td>

                      <td className="py-2.5 px-3 text-right whitespace-nowrap font-mono tabular-nums text-slate-300">
                        {remaining > 0 ? formatCurrencyBRL(remaining) : '—'}
                      </td>

                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {confirmDeleteId === entry.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await onDeleteEntry(entry.id);
                                  setConfirmDeleteId(null);
                                  showTempFeedback('Lançamento excluído.');
                                } catch (err) {
                                  showTempFeedback(
                                    err instanceof Error && err.message
                                      ? err.message
                                      : 'Falha ao excluir lançamento.',
                                    'error'
                                  );
                                }
                              }}
                              className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-[11px] font-bold text-white cursor-pointer"
                            >
                              Excluir
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded bg-slate-800 text-[11px] text-slate-300 cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            {isOpen && (
                              <button
                                type="button"
                                onClick={() => openSettleModal(entry)}
                                className="px-2.5 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                title="Registrar recebimento ou pagamento"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Baixar</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditModal(entry)}
                              aria-label="Editar lançamento"
                              className="p-1.5 rounded-md hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(entry.id)}
                              aria-label="Excluir lançamento"
                              className="p-1.5 rounded-md hover:bg-slate-800 text-slate-400 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {/* Modal: Criar / Editar Lançamento */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Lançamento financeiro"
        >
          <div
            ref={formDialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-700 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                {formState.id
                  ? 'Editar Lançamento Financeiro'
                  : 'Novo Lançamento Financeiro'}
              </h3>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="p-5 space-y-4">
              {formErrors.submit && (
                <div className="bg-rose-950/60 border border-rose-700/70 rounded-lg px-3.5 py-2.5 text-xs text-rose-200">
                  {formErrors.submit}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Natureza da Conta
                  </label>
                  <select
                    value={formState.type}
                    onChange={(e) => {
                      const nextType = e.target.value as FinancialEntryType;
                      setFormState((prev) => ({
                        ...prev,
                        type: nextType,
                        category:
                          nextType === 'receivable'
                            ? 'venda_balcao'
                            : 'despesa_fixa',
                      }));
                    }}
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  >
                    <option value="receivable">Contas a Receber (Entrada)</option>
                    <option value="payable">Contas a Pagar (Saída)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Categoria
                  </label>
                  <select
                    value={formState.category}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        category: e.target.value as FinancialCategory,
                      }))
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  >
                    {Object.entries(FINANCIAL_CATEGORY_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Descrição *
                </label>
                <input
                  type="text"
                  value={formState.description}
                  onChange={(e) =>
                    setFormState((prev) => ({
                      ...prev,
                      description: e.target.value,
                    }))
                  }
                  placeholder="Ex.: Aluguel galpão, Boleto fornecedor Distribuidora X, Empenho nº 442..."
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                />
                {formErrors.description && (
                  <p className="text-[11px] text-rose-400 mt-1">
                    {formErrors.description}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    {formState.type === 'receivable'
                      ? 'Cliente / Órgão Público *'
                      : 'Fornecedor / Beneficiário *'}
                  </label>
                  <input
                    type="text"
                    list="fin-counterparty-list"
                    value={formState.counterpartyName}
                    onChange={(e) => {
                      const val = e.target.value;
                      const match = counterpartySuggestions.find(
                        (s) => s.name === val
                      );
                      setFormState((prev) => ({
                        ...prev,
                        counterpartyName: val,
                        counterpartyDocument:
                          match?.doc || prev.counterpartyDocument,
                      }));
                    }}
                    placeholder="Nome ou razão social"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  />
                  <datalist id="fin-counterparty-list">
                    {counterpartySuggestions.map((item, idx) => (
                      <option key={`${item.name}-${idx}`} value={item.name} />
                    ))}
                  </datalist>
                  {formErrors.counterpartyName && (
                    <p className="text-[11px] text-rose-400 mt-1">
                      {formErrors.counterpartyName}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    CPF / CNPJ (opcional)
                  </label>
                  <input
                    type="text"
                    value={formState.counterpartyDocument}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        counterpartyDocument: e.target.value,
                      }))
                    }
                    placeholder="00.000.000/0001-00"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Valor Total (R$) *
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={formState.amount}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        amount: sanitizeDecimalInputDraft(e.target.value),
                      }))
                    }
                    placeholder="0,00"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                  {formErrors.amount && (
                    <p className="text-[11px] text-rose-400 mt-1">
                      {formErrors.amount}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Data de Emissão *
                  </label>
                  <input
                    type="date"
                    value={formState.issueDate}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        issueDate: e.target.value,
                      }))
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Data de Vencimento *
                  </label>
                  <input
                    type="date"
                    value={formState.dueDate}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        dueDate: e.target.value,
                      }))
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Situação
                  </label>
                  <select
                    value={formState.status}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        status: e.target.value as FinancialEntryStatus,
                      }))
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  >
                    {Object.entries(FINANCIAL_STATUS_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Forma de Pagamento
                  </label>
                  <select
                    value={formState.paymentMethod}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        paymentMethod: e.target.value,
                      }))
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  >
                    {FINANCIAL_PAYMENT_METHOD_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                {(formState.status === 'paid' || formState.status === 'partial') && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Data do Pagamento
                    </label>
                    <input
                      type="date"
                      value={formState.paidDate || getTodayIsoDate()}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          paidDate: e.target.value,
                        }))
                      }
                      className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                    />
                  </div>
                )}
              </div>

              {formState.status === 'partial' && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Valor Já Pago / Recebido (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={formState.paidAmount}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        paidAmount: sanitizeDecimalInputDraft(e.target.value),
                      }))
                    }
                    placeholder="0,00"
                    className="w-full sm:w-52 bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Observações
                </label>
                <textarea
                  rows={2}
                  value={formState.notes}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, notes: e.target.value }))
                  }
                  placeholder="Detalhes adicionais, número de boleto, comprovante ou referência bancária..."
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold border border-slate-700 text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-4 py-2 rounded-lg text-xs font-bold bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-slate-950 cursor-pointer"
                >
                  {isSaving ? 'Salvando...' : 'Salvar Lançamento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Dar Baixa (Total ou Parcial) */}
      {settlingEntry && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Registrar baixa financeira"
        >
          <div
            ref={settleDialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-700 rounded-xl w-full max-w-md shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                {settlingEntry.type === 'receivable'
                  ? 'Registrar Recebimento'
                  : 'Registrar Pagamento'}
              </h3>
              <button
                type="button"
                onClick={() => setSettlingEntry(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmSettle} className="p-5 space-y-4">
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 space-y-1 text-xs">
                <div className="font-semibold text-white">
                  {settlingEntry.description}
                </div>
                <div className="text-slate-400">
                  {settlingEntry.counterpartyName}
                </div>
                <div className="font-mono tabular-nums text-slate-300 pt-1">
                  Total: {formatCurrencyBRL(settlingEntry.amount)} · Saldo em aberto:{' '}
                  <strong className="text-emerald-400">
                    {formatCurrencyBRL(getEntryRemainingAmount(settlingEntry))}
                  </strong>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Valor Recebido / Pago (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={settleAmountInput}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) =>
                      setSettleAmountInput(sanitizeDecimalInputDraft(e.target.value))
                    }
                    placeholder="0,00"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-emerald-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Data da Baixa
                  </label>
                  <input
                    type="date"
                    value={settleDateInput}
                    onChange={(e) => setSettleDateInput(e.target.value)}
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-emerald-500"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Forma de Pagamento
                </label>
                <select
                  value={settleMethodInput}
                  onChange={(e) => setSettleMethodInput(e.target.value)}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-emerald-500"
                >
                  {FINANCIAL_PAYMENT_METHOD_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              {settleError && (
                <div className="bg-rose-950/60 border border-rose-700/70 rounded-lg px-3.5 py-2 text-xs text-rose-200">
                  {settleError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setSettlingEntry(null)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold border border-slate-700 text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSettling}
                  className="px-4 py-2 rounded-lg text-xs font-bold bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 cursor-pointer"
                >
                  {isSettling ? 'Registrando...' : 'Confirmar Baixa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Baixa em Lote de Notas / Contas Vencidas */}
      {isBatchOverdueOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Dar baixa em lote nas contas vencidas"
        >
          <div
            ref={batchOverdueDialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-700 rounded-xl w-full max-w-lg shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                Dar Baixa em Lote · Notas e Contas Vencidas
              </h3>
              <button
                type="button"
                onClick={() => !isBatchSettling && setIsBatchOverdueOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmBatchOverdue} className="p-5 space-y-4">
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-1.5 text-xs">
                <div className="text-slate-200 font-semibold">
                  Resumo atual de atrasos no Financeiro
                </div>
                <div className="text-slate-400 font-mono tabular-nums">
                  NF-es (XML importadas):{' '}
                  <strong className="text-amber-300">
                    {overduePurchaseEntries.length} título(s)
                  </strong>{' '}
                  · Total vencido geral:{' '}
                  <strong className="text-white">
                    {overdueEntries.length} título(s)
                  </strong>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  1. Quais títulos baixar?
                </label>
                <div className="grid grid-cols-1 gap-2">
                  <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#0B0F17] border border-slate-700/80 cursor-pointer hover:border-amber-500/50">
                    <input
                      type="radio"
                      name="batchOverdueScope"
                      checked={batchOverdueScope === 'purchase_invoices'}
                      onChange={() => setBatchOverdueScope('purchase_invoices')}
                      disabled={overduePurchaseEntries.length === 0}
                      className="mt-0.5 accent-amber-500"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-white">
                        Apenas NF-es / Notas Fiscais importadas em atraso (
                        {overduePurchaseEntries.length})
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Seleciona somente os títulos gerados por XML de NF-e vencidos.
                      </div>
                    </div>
                  </label>
                  <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#0B0F17] border border-slate-700/80 cursor-pointer hover:border-amber-500/50">
                    <input
                      type="radio"
                      name="batchOverdueScope"
                      checked={batchOverdueScope === 'all_overdue'}
                      onChange={() => setBatchOverdueScope('all_overdue')}
                      className="mt-0.5 accent-amber-500"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-white">
                        Todas as contas em atraso ({overdueEntries.length})
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Inclui NF-es e quaisquer outros lançamentos vencidos em aberto.
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  2. Como registrar a baixa?
                </label>
                <div className="grid grid-cols-1 gap-2">
                  <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#0B0F17] border border-slate-700/80 cursor-pointer hover:border-emerald-500/50">
                    <input
                      type="radio"
                      name="batchOverdueAction"
                      checked={batchOverdueAction === 'cancel_stock_only'}
                      onChange={() => setBatchOverdueAction('cancel_stock_only')}
                      className="mt-0.5 accent-emerald-500"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-emerald-300">
                        Baixar / Zerar sem afetar o Caixa (Recomendado p/ carga de estoque)
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Remove as notas da lista de vencidas e mantém o estoque intacto, sem somar saída falsa no Fluxo de Caixa.
                      </div>
                    </div>
                  </label>
                  <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#0B0F17] border border-slate-700/80 cursor-pointer hover:border-emerald-500/50">
                    <input
                      type="radio"
                      name="batchOverdueAction"
                      checked={batchOverdueAction === 'settle_paid'}
                      onChange={() => setBatchOverdueAction('settle_paid')}
                      className="mt-0.5 accent-emerald-500"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-white">
                        Marcar como Pagas / Quitadas (Lança saída no Caixa)
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Registra o pagamento integral na data escolhida e contabiliza no Saldo Realizado.
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              {batchOverdueAction === 'settle_paid' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Data da Baixa
                    </label>
                    <input
                      type="date"
                      value={batchSettleDate}
                      onChange={(e) => setBatchSettleDate(e.target.value)}
                      className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-emerald-500"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Forma de Pagamento
                    </label>
                    <select
                      value={batchSettleMethod}
                      onChange={(e) => setBatchSettleMethod(e.target.value)}
                      className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-emerald-500"
                    >
                      {FINANCIAL_PAYMENT_METHOD_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="bg-amber-950/30 border border-amber-500/30 rounded-lg px-3.5 py-2.5 text-xs text-amber-200 font-mono tabular-nums">
                Serão atualizados{' '}
                <strong>{batchPreviewEntries.length} título(s)</strong>{' '}
                totalizando{' '}
                <strong>{formatCurrencyBRL(batchPreviewRemainingTotal)}</strong>{' '}
                em aberto. O estoque das peças não será alterado.
              </div>

              {batchOverdueError && (
                <div className="bg-rose-950/60 border border-rose-700/70 rounded-lg px-3.5 py-2 text-xs text-rose-200">
                  {batchOverdueError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsBatchOverdueOpen(false)}
                  disabled={isBatchSettling}
                  className="px-4 py-2 rounded-lg text-xs font-semibold border border-slate-700 text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isBatchSettling || batchPreviewEntries.length === 0}
                  className="px-4 py-2 rounded-lg text-xs font-bold bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 cursor-pointer"
                >
                  {isBatchSettling
                    ? 'Aplicando baixa em lote...'
                    : `Confirmar Baixa (${batchPreviewEntries.length})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default FinancialView;
