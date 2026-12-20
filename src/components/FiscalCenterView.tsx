import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Download,
  FileCheck2,
  FileCode2,
  FilePenLine,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import {
  downloadCsvFile,
  formatCurrencyBRL,
  type Order,
  type Product,
} from '../erp/erpLogic';
import { fromCents, toCents } from '../erp/pricingAndWhatsApp';
import type { CustomerItem } from '../erp/customerSupplierRegistrations';
import type { ServiceOrderRecord } from '../erp/serviceOrderModule';
import {
  formatIsoDateBr,
  getEntryRemainingAmount,
  getTodayIsoDate,
  type FinancialEntry,
} from '../erp/financialModule';
import {
  FISCAL_MODE_LABELS,
  loadFiscalConfig,
  type FiscalConfig,
} from '../erp/fiscalConfigService';
import {
  validateFiscalCancelJustification,
  validateNfeCorrectionText,
  type FiscalDocumentKind,
} from '../erp/focusNfeEngine';
import {
  cancelFiscalDocumentViaBackend,
  consultFiscalDocumentViaBackend,
  downloadFiscalArtifact,
  issueNfeCorrectionLetterViaBackend,
  loadFiscalHistory,
  upsertFiscalHistoryEntry,
  type StoredFiscalCorrectionEntry,
  type StoredFiscalHistoryEntry,
} from '../erp/fiscalApiClient';
import {
  buildCanceledReceivablesForFiscalNote,
  buildCollectionLadderItems,
  buildFiscalBillingQueue,
  findLinkedOpenReceivablesForFiscalEntry,
  generateFiscalLedgerCsv,
  type BillingQueueItem,
} from '../erp/fiscalBillingCenter';
import { FiscalEmissionModal } from './FiscalEmissionModal';
import { CollectionLadderPanel } from './CollectionLadderPanel';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

export interface FiscalCenterViewProps {
  orders: Order[];
  serviceOrders: ServiceOrderRecord[];
  products: Product[];
  customers: CustomerItem[];
  financialEntries: FinancialEntry[];
  onSaveFinancialEntry: (entry: FinancialEntry) => Promise<void>;
  onBatchSaveFinancialEntries: (entries: FinancialEntry[]) => Promise<void>;
  onNavigateToSettings: () => void;
  onNavigateToPurchases: () => void;
}

type FiscalCenterTab = 'queue' | 'issued' | 'collections';
type QueueStatusFilter = 'pending' | 'all' | 'billed';
type QueueEntityFilter = 'all' | 'order' | 'service_order';
type IssuedKindFilter = 'all' | 'nfe' | 'nfse';
type IssuedStatusFilter =
  | 'all'
  | 'autorizado'
  | 'processando_autorizacao'
  | 'cancelado'
  | 'erro';

const FISCAL_STATUS_META: Record<
  StoredFiscalHistoryEntry['status'],
  { label: string; className: string }
> = {
  autorizado: { label: 'Autorizada', className: 'text-emerald-400 font-semibold' },
  processando_autorizacao: {
    label: 'Processando',
    className: 'text-sky-300 font-semibold',
  },
  cancelado: { label: 'Cancelada', className: 'text-slate-400 font-semibold' },
  rejeitado: { label: 'Rejeitada', className: 'text-rose-400 font-semibold' },
  erro_autorizacao: { label: 'Erro', className: 'text-rose-400 font-semibold' },
};

export const FiscalCenterView: React.FC<FiscalCenterViewProps> = ({
  orders,
  serviceOrders,
  products,
  customers,
  financialEntries,
  onSaveFinancialEntry,
  onBatchSaveFinancialEntries,
  onNavigateToSettings,
  onNavigateToPurchases,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<FiscalCenterTab>('queue');
  const [fiscalConfig, setFiscalConfig] = useState<FiscalConfig>(() =>
    loadFiscalConfig()
  );
  const [fiscalHistory, setFiscalHistory] = useState<
    StoredFiscalHistoryEntry[]
  >(() => loadFiscalHistory());

  // Filtros — Fila de Faturamento
  const [queueSearch, setQueueSearch] = useState('');
  const [queueFilter, setQueueFilter] = useState<QueueStatusFilter>('pending');
  const [queueEntityFilter, setQueueEntityFilter] =
    useState<QueueEntityFilter>('all');

  // Filtros — Notas Emitidas
  const [issuedSearch, setIssuedSearch] = useState('');
  const [issuedKindFilter, setIssuedKindFilter] =
    useState<IssuedKindFilter>('all');
  const [issuedStatusFilter, setIssuedStatusFilter] =
    useState<IssuedStatusFilter>('all');
  const [issuedMonthFilter, setIssuedMonthFilter] = useState('');

  // Modal de Emissão NF-e / NFS-e
  const [emissionModalState, setEmissionModalState] = useState<{
    isOpen: boolean;
    kind: FiscalDocumentKind;
    order?: Order | null;
    serviceOrder?: ServiceOrderRecord | null;
  }>({
    isOpen: false,
    kind: 'nfe',
    order: null,
    serviceOrder: null,
  });

  // Ações de consulta / download
  const [consultingRef, setConsultingRef] = useState<string | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  // Modal de Cancelamento + Pergunta sobre Financeiro
  const [cancelTarget, setCancelTarget] =
    useState<StoredFiscalHistoryEntry | null>(null);
  const [cancelJustification, setCancelJustification] = useState('');
  const [cancelLinkedReceivablesToo, setCancelLinkedReceivablesToo] =
    useState(true);
  const [isCanceling, setIsCanceling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  // Modal de Carta de Correção (CC-e)
  const [cceTarget, setCceTarget] = useState<StoredFiscalHistoryEntry | null>(
    null
  );
  const [cceText, setCceText] = useState('');
  const [isSendingCce, setIsSendingCce] = useState(false);
  const [cceError, setCceError] = useState<string | null>(null);

  // Feedback global
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const todayIso = getTodayIsoDate();

  const refreshFiscalData = () => {
    setFiscalConfig(loadFiscalConfig());
    setFiscalHistory(loadFiscalHistory());
  };

  const showTempFeedback = (
    message: string,
    type: 'success' | 'error' = 'success'
  ) => {
    setFeedback({ type, message });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, type === 'error' ? 7000 : 5000);
  };

  const billingQueue = useMemo(
    () =>
      buildFiscalBillingQueue({
        orders,
        serviceOrders,
        fiscalHistory,
        financialEntries,
        customers,
        todayIso,
      }),
    [orders, serviceOrders, fiscalHistory, financialEntries, customers, todayIso]
  );

  const collectionData = useMemo(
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

  const fiscalMetrics = useMemo(() => {
    const pendingQueue = billingQueue.filter((item) => !item.isFullyBilled);
    const pendingPartsCount = pendingQueue.filter((i) => i.nfePending).length;
    const pendingServicesCount = pendingQueue.filter((i) => i.nfsePending).length;
    const pendingTotalCents = pendingQueue.reduce((acc, i) => {
      let c = 0;
      if (i.nfePending) c += toCents(i.partsTotal);
      if (i.nfsePending) c += toCents(i.servicesTotal);
      return acc + c;
    }, 0);

    const authorizedNotes = fiscalHistory.filter(
      (h) => h.status === 'autorizado'
    );
    const authorizedNfeCount = authorizedNotes.filter(
      (h) => h.kind === 'nfe'
    ).length;
    const authorizedNfseCount = authorizedNotes.filter(
      (h) => h.kind === 'nfse'
    ).length;
    const authorizedTotalCents = authorizedNotes.reduce(
      (acc, h) => acc + toCents(h.valorTotal),
      0
    );

    const canceledCount = fiscalHistory.filter(
      (h) => h.status === 'cancelado'
    ).length;
    const attentionCount = fiscalHistory.filter(
      (h) =>
        h.status === 'processando_autorizacao' ||
        h.status === 'rejeitado' ||
        h.status === 'erro_autorizacao'
    ).length;

    return {
      pendingQueueCount: pendingQueue.length,
      pendingPartsCount,
      pendingServicesCount,
      pendingTotal: fromCents(pendingTotalCents),
      authorizedCount: authorizedNotes.length,
      authorizedNfeCount,
      authorizedNfseCount,
      authorizedTotal: fromCents(authorizedTotalCents),
      canceledCount,
      attentionCount,
    };
  }, [billingQueue, fiscalHistory]);

  const filteredQueue = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return billingQueue.filter((item) => {
      if (queueFilter === 'pending' && item.isFullyBilled) return false;
      if (queueFilter === 'billed' && !item.isFullyBilled) return false;
      if (queueEntityFilter !== 'all' && item.entityType !== queueEntityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.entityLabel.toLowerCase().includes(q) ||
        item.customerName.toLowerCase().includes(q) ||
        (item.customerDocument || '').toLowerCase().includes(q) ||
        (item.vehicleSummary || '').toLowerCase().includes(q)
      );
    });
  }, [billingQueue, queueSearch, queueFilter, queueEntityFilter]);

  const filteredHistory = useMemo(() => {
    const q = issuedSearch.trim().toLowerCase();
    return fiscalHistory.filter((entry) => {
      if (issuedKindFilter !== 'all' && entry.kind !== issuedKindFilter) {
        return false;
      }
      if (issuedStatusFilter === 'erro') {
        if (
          entry.status !== 'rejeitado' &&
          entry.status !== 'erro_autorizacao'
        ) {
          return false;
        }
      } else if (
        issuedStatusFilter !== 'all' &&
        entry.status !== issuedStatusFilter
      ) {
        return false;
      }
      if (issuedMonthFilter) {
        const entryMonth = String(entry.dataEmissao || '').slice(0, 7);
        if (entryMonth !== issuedMonthFilter) return false;
      }
      if (!q) return true;
      return (
        entry.entityLabel.toLowerCase().includes(q) ||
        (entry.customerName || '').toLowerCase().includes(q) ||
        (entry.customerDocument || '').toLowerCase().includes(q) ||
        (entry.numero || '').toLowerCase().includes(q) ||
        (entry.chaveAcesso || '').toLowerCase().includes(q) ||
        entry.ref.toLowerCase().includes(q)
      );
    });
  }, [
    fiscalHistory,
    issuedSearch,
    issuedKindFilter,
    issuedStatusFilter,
    issuedMonthFilter,
  ]);

  const cancelLinkedReceivables = useMemo(() => {
    if (!cancelTarget) return [];
    return findLinkedOpenReceivablesForFiscalEntry(
      cancelTarget,
      financialEntries
    );
  }, [cancelTarget, financialEntries]);

  const cancelLinkedReceivablesTotal = useMemo(
    () =>
      fromCents(
        cancelLinkedReceivables.reduce(
          (acc, fe) => acc + toCents(getEntryRemainingAmount(fe)),
          0
        )
      ),
    [cancelLinkedReceivables]
  );

  const cancelDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(cancelTarget),
    onClose: () => {
      if (!isCanceling) setCancelTarget(null);
    },
    disableEscape: isCanceling,
  });

  const cceDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(cceTarget),
    onClose: () => {
      if (!isSendingCce) setCceTarget(null);
    },
    disableEscape: isSendingCce,
  });

  const openEmissionForQueueItem = (
    item: BillingQueueItem,
    kind: FiscalDocumentKind
  ) => {
    setEmissionModalState({
      isOpen: true,
      kind,
      order: item.order || null,
      serviceOrder: item.serviceOrder || null,
    });
  };

  const handleConsultNote = async (entry: StoredFiscalHistoryEntry) => {
    setConsultingRef(entry.ref);
    try {
      const res = await consultFiscalDocumentViaBackend({
        ref: entry.ref,
        kind: entry.kind,
        mode: entry.mode,
      });
      const updated: StoredFiscalHistoryEntry = {
        ...entry,
        status: res.status,
        statusSefaz: res.statusSefaz || entry.statusSefaz,
        mensagemSefaz: res.mensagemSefaz || entry.mensagemSefaz,
        numero: res.numero || entry.numero,
        serie: res.serie || entry.serie,
        chaveAcesso: res.chaveAcesso || entry.chaveAcesso,
        codigoVerificacao: res.codigoVerificacao || entry.codigoVerificacao,
        protocolo: res.protocolo || entry.protocolo,
        xmlUrl: res.xmlUrl || entry.xmlUrl,
        danfeUrl: res.danfeUrl || entry.danfeUrl,
        updatedAt: new Date().toISOString(),
      };
      upsertFiscalHistoryEntry(updated);
      refreshFiscalData();
      showTempFeedback(
        `Status atualizado: ${updated.kind.toUpperCase()} Nº ${updated.numero || updated.ref} (${FISCAL_STATUS_META[updated.status].label}).`
      );
    } catch (err) {
      showTempFeedback(
        err instanceof Error
          ? err.message
          : 'Não foi possível consultar o status na SEFAZ.',
        'error'
      );
    } finally {
      setConsultingRef(null);
    }
  };

  const handleDownloadNoteArtifact = async (
    entry: StoredFiscalHistoryEntry,
    format: 'xml' | 'danfe'
  ) => {
    const url = format === 'xml' ? entry.xmlUrl : entry.danfeUrl;
    if (!url) {
      showTempFeedback(
        format === 'xml'
          ? 'Arquivo XML ainda não disponível para esta nota.'
          : 'Arquivo DANFE/NFS-e ainda não disponível para esta nota.',
        'error'
      );
      return;
    }
    const key = `${entry.ref}:${format}`;
    setDownloadingKey(key);
    try {
      const danfeExt =
        entry.kind === 'nfe' && entry.mode !== 'simulacao_sandbox'
          ? 'pdf'
          : 'html';
      await downloadFiscalArtifact({
        url,
        filename:
          format === 'xml'
            ? `${entry.kind.toUpperCase()}-${entry.numero || entry.ref}.xml`
            : `${entry.kind === 'nfse' ? 'NFSE' : 'DANFE'}-${entry.numero || entry.ref}.${danfeExt}`,
      });
    } catch (err) {
      showTempFeedback(
        err instanceof Error
          ? err.message
          : 'Falha ao baixar arquivo fiscal.',
        'error'
      );
    } finally {
      setDownloadingKey(null);
    }
  };

  const openCancelModal = (entry: StoredFiscalHistoryEntry) => {
    setCancelTarget(entry);
    setCancelJustification('');
    setCancelLinkedReceivablesToo(true);
    setCancelError(null);
  };

  const handleConfirmCancelNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;

    const validation = validateFiscalCancelJustification(cancelJustification);
    if (!validation.ok) {
      setCancelError(validation.error || 'Justificativa inválida.');
      return;
    }

    setIsCanceling(true);
    setCancelError(null);
    try {
      const result = await cancelFiscalDocumentViaBackend({
        ref: cancelTarget.ref,
        kind: cancelTarget.kind,
        mode: cancelTarget.mode,
        justificativa: validation.value,
      });

      const nowIso = new Date().toISOString();
      const updatedEntry: StoredFiscalHistoryEntry = {
        ...cancelTarget,
        status: 'cancelado',
        statusSefaz: result.statusSefaz || '135',
        mensagemSefaz: result.mensagemSefaz,
        cancelReason: validation.value,
        canceledAt: result.canceledAt || nowIso,
        cancelProtocol: result.protocolo,
        updatedAt: nowIso,
      };
      upsertFiscalHistoryEntry(updatedEntry);
      refreshFiscalData();

      let financialCanceledCount = 0;
      if (
        cancelLinkedReceivablesToo &&
        cancelLinkedReceivables.length > 0
      ) {
        const canceledFinancial = buildCanceledReceivablesForFiscalNote(
          cancelLinkedReceivables,
          updatedEntry,
          validation.value,
          nowIso
        );
        await onBatchSaveFinancialEntries(canceledFinancial);
        financialCanceledCount = canceledFinancial.length;
      }

      setCancelTarget(null);
      showTempFeedback(
        financialCanceledCount > 0
          ? `${updatedEntry.kind.toUpperCase()} Nº ${updatedEntry.numero || updatedEntry.ref} cancelada e ${financialCanceledCount} título(s) em aberto cancelado(s) no Financeiro.`
          : `${updatedEntry.kind.toUpperCase()} Nº ${updatedEntry.numero || updatedEntry.ref} cancelada com sucesso. Títulos financeiros mantidos.`
      );
    } catch (err) {
      setCancelError(
        err instanceof Error
          ? err.message
          : 'Não foi possível cancelar o documento fiscal.'
      );
    } finally {
      setIsCanceling(false);
    }
  };

  const openCceModal = (entry: StoredFiscalHistoryEntry) => {
    setCceTarget(entry);
    setCceText('');
    setCceError(null);
  };

  const handleConfirmCce = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cceTarget) return;

    const validation = validateNfeCorrectionText(cceText);
    if (!validation.ok) {
      setCceError(validation.error || 'Texto da Carta de Correção inválido.');
      return;
    }

    setIsSendingCce(true);
    setCceError(null);
    try {
      const result = await issueNfeCorrectionLetterViaBackend({
        ref: cceTarget.ref,
        mode: cceTarget.mode,
        correcao: validation.value,
      });

      const prevCorrections = cceTarget.corrections || [];
      const newCorrection: StoredFiscalCorrectionEntry = {
        numero:
          result.numeroCartaCorrecao || prevCorrections.length + 1,
        correcao: validation.value,
        protocolo: result.protocolo,
        dataEvento: result.dataEvento || new Date().toISOString(),
        mensagemSefaz: result.mensagemSefaz,
      };

      const updatedEntry: StoredFiscalHistoryEntry = {
        ...cceTarget,
        corrections: [...prevCorrections, newCorrection],
        updatedAt: new Date().toISOString(),
      };
      upsertFiscalHistoryEntry(updatedEntry);
      refreshFiscalData();
      setCceTarget(null);
      showTempFeedback(
        `Carta de Correção #${newCorrection.numero} registrada para NF-e Nº ${updatedEntry.numero || updatedEntry.ref}.`
      );
    } catch (err) {
      setCceError(
        err instanceof Error
          ? err.message
          : 'Não foi possível registrar a Carta de Correção.'
      );
    } finally {
      setIsSendingCce(false);
    }
  };

  const handleExportAccountantCsv = () => {
    const csv = generateFiscalLedgerCsv(filteredHistory);
    downloadCsvFile(
      csv,
      `central_fiscal_tem_de_tudo_${getTodayIsoDate()}.csv`
    );
  };

  const cancelJustificationTrimmedLen = cancelJustification.trim().length;
  const cceTextTrimmedLen = cceText.trim().length;

  return (
    <div className="space-y-5" data-testid="fiscal-center-view">
      {/* Cabeçalho e Ações Principais */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white tracking-tight">
            Central Fiscal &amp; Faturamento
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Emita NF-e (peças) e NFS-e (serviços) juntas a partir de Pedidos e OS, gerencie cancelamentos, CC-e e acompanhe cobranças em aberto.
            {' · '}
            <span
              className={
                fiscalConfig.mode === 'producao'
                  ? 'text-rose-300 font-semibold'
                  : fiscalConfig.mode === 'homologacao'
                    ? 'text-sky-300 font-semibold'
                    : 'text-amber-300 font-semibold'
              }
            >
              {FISCAL_MODE_LABELS[fiscalConfig.mode]}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onNavigateToPurchases}
            className="px-3 py-2 rounded-lg text-xs font-semibold bg-[#111827] hover:bg-slate-800 border border-slate-700 text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <span>NF-es Recebidas (DistDF-e)</span>
          </button>

          <button
            type="button"
            onClick={onNavigateToSettings}
            className="px-3 py-2 rounded-lg text-xs font-semibold bg-[#111827] hover:bg-slate-800 border border-slate-700 text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>Config. Fiscais</span>
          </button>

          <button
            type="button"
            onClick={handleExportAccountantCsv}
            disabled={filteredHistory.length === 0}
            className="px-3 py-2 rounded-lg text-xs font-semibold bg-[#111827] hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            <span>CSV Contabilidade</span>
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
            aria-label="Fechar aviso"
            className="text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Faixa de 4 KPIs da Central Fiscal */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setActiveSubTab('queue');
            setQueueFilter('pending');
          }}
          className="text-left bg-[#111827] hover:border-slate-700 border border-slate-800 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Pendentes de Faturamento
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-orange-300 mt-1">
            {formatCurrencyBRL(fiscalMetrics.pendingTotal)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1.5">
            {fiscalMetrics.pendingPartsCount} NF-e peças &middot;{' '}
            {fiscalMetrics.pendingServicesCount} NFS-e serviços
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveSubTab('issued');
            setIssuedStatusFilter('autorizado');
          }}
          className="text-left bg-[#111827] hover:border-slate-700 border border-slate-800 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Notas Autorizadas
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
            {formatCurrencyBRL(fiscalMetrics.authorizedTotal)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1.5">
            {fiscalMetrics.authorizedNfeCount} NF-e &middot;{' '}
            {fiscalMetrics.authorizedNfseCount} NFS-e emitidas
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveSubTab('issued');
            setIssuedStatusFilter('all');
          }}
          className="text-left bg-[#111827] hover:border-slate-700 border border-slate-800 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Canceladas &amp; Atenção SEFAZ
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
            {fiscalMetrics.canceledCount}{' '}
            <span className="text-sm font-normal text-slate-400">
              cancelada(s)
            </span>
          </div>
          <div className="text-[11px] font-mono tabular-nums mt-1.5">
            {fiscalMetrics.attentionCount > 0 ? (
              <span className="text-amber-300">
                {fiscalMetrics.attentionCount} em processamento ou rejeitada(s)
              </span>
            ) : (
              <span className="text-slate-400">Nenhuma pendência na SEFAZ</span>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('collections')}
          className="text-left bg-[#111827] hover:border-slate-700 border border-slate-800 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Inadimplência (Régua)
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              collectionData.summary.overdueAmount > 0
                ? 'text-rose-400'
                : 'text-emerald-400'
            }`}
          >
            {formatCurrencyBRL(collectionData.summary.overdueAmount)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1.5">
            {collectionData.summary.overdueCount} vencido(s) &middot;{' '}
            {collectionData.summary.dueTodayCount} vence(m) hoje
          </div>
        </button>
      </div>

      {/* Navegação Segmentada das 3 Visões */}
      <div
        className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg"
        role="tablist"
        aria-label="Seções da Central Fiscal"
      >
        {(
          [
            {
              id: 'queue',
              label: `Fila de Faturamento (${fiscalMetrics.pendingQueueCount})`,
            },
            {
              id: 'issued',
              label: `Notas Emitidas (${fiscalHistory.length})`,
            },
            {
              id: 'collections',
              label: `Régua de Cobrança (${collectionData.summary.overdueCount + collectionData.summary.dueTodayCount})`,
            },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeSubTab === tab.id}
            onClick={() => setActiveSubTab(tab.id)}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              activeSubTab === tab.id
                ? 'bg-orange-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* ABA 1: FILA DE FATURAMENTO MISTO (NF-e Peças + NFS-e Serviços) */}
      {activeSubTab === 'queue' && (
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="inline-flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg"
                role="group"
                aria-label="Filtrar fila por status de faturamento"
              >
                {(
                  [
                    { id: 'pending', label: 'Pendentes' },
                    { id: 'all', label: 'Todos' },
                    { id: 'billed', label: 'Já Faturados' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setQueueFilter(f.id)}
                    className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                      queueFilter === f.id
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <select
                value={queueEntityFilter}
                onChange={(e) =>
                  setQueueEntityFilter(e.target.value as QueueEntityFilter)
                }
                aria-label="Filtrar por origem"
                className="bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none"
              >
                <option value="all">Pedidos e OS</option>
                <option value="order">Somente Pedidos</option>
                <option value="service_order">Somente OS Oficina</option>
              </select>
            </div>

            <div className="relative min-w-[240px] lg:w-80">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={queueSearch}
                onChange={(e) => setQueueSearch(e.target.value)}
                placeholder="Buscar protocolo, OS, cliente ou placa..."
                className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none"
              />
            </div>
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            {filteredQueue.length === 0 ? (
              <div className="p-8 text-center space-y-1.5">
                <p className="text-sm font-semibold text-slate-200">
                  {queueFilter === 'pending'
                    ? 'Nenhum Pedido concluído ou OS pronta aguardando nota fiscal.'
                    : 'Nenhum registro encontrado neste filtro.'}
                </p>
                <p className="text-xs text-slate-400 max-w-lg mx-auto">
                  Pedidos marcados como Venda Concluída e OS com status Pronta ou Entregue aparecem automaticamente aqui com separação pronta entre peças (NF-e) e serviços (NFS-e).
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-[#0B0F17]/60">
                      <th className="py-2.5 px-3">Origem / Data</th>
                      <th className="py-2.5 px-3">Cliente &amp; Veículo</th>
                      <th className="py-2.5 px-3 text-right">Peças (NF-e)</th>
                      <th className="py-2.5 px-3 text-right">Serviços (NFS-e)</th>
                      <th className="py-2.5 px-3">Financeiro</th>
                      <th className="py-2.5 px-3 text-right">Faturamento</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-xs">
                    {filteredQueue.map((item) => (
                      <tr
                        key={item.key}
                        className="hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-mono font-bold text-white">
                            {item.entityLabel}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {item.entityType === 'order' ? 'Pedido' : 'OS Oficina'}
                            {' · '}
                            <span className="font-mono tabular-nums">
                              {formatIsoDateBr(item.referenceDate)}
                            </span>
                          </div>
                        </td>

                        <td className="py-3 px-3 min-w-[210px]">
                          <div className="font-semibold text-white">
                            {item.customerName}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            <span className="font-mono">
                              {item.customerDocument || 'CPF/CNPJ pendente'}
                            </span>
                            {item.vehicleSummary && (
                              <>
                                <span className="mx-1.5 text-slate-600">&middot;</span>
                                <span>{item.vehicleSummary}</span>
                              </>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                          {item.needsNfe ? (
                            <>
                              <div className="font-semibold text-slate-100">
                                {formatCurrencyBRL(item.partsTotal)}
                              </div>
                              <div className="text-[11px] mt-0.5">
                                {item.nfeEntry?.status === 'autorizado' ? (
                                  <span className="text-emerald-400">
                                    NF-e Nº {item.nfeEntry.numero}
                                  </span>
                                ) : item.nfeEntry?.status ===
                                  'processando_autorizacao' ? (
                                  <span className="text-sky-300">
                                    Processando
                                  </span>
                                ) : (
                                  <span className="text-orange-300">
                                    {item.partsCount} item(ns) · Pendente
                                  </span>
                                )}
                              </div>
                            </>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                          {item.needsNfse ? (
                            <>
                              <div className="font-semibold text-slate-100">
                                {formatCurrencyBRL(item.servicesTotal)}
                              </div>
                              <div className="text-[11px] mt-0.5">
                                {item.nfseEntry?.status === 'autorizado' ? (
                                  <span className="text-emerald-400">
                                    NFS-e Nº {item.nfseEntry.numero}
                                  </span>
                                ) : item.nfseEntry?.status ===
                                  'processando_autorizacao' ? (
                                  <span className="text-sky-300">
                                    Processando
                                  </span>
                                ) : (
                                  <span className="text-orange-300">
                                    {item.servicesCount} serv. · Pendente
                                  </span>
                                )}
                              </div>
                            </>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap text-[11px]">
                          {item.linkedOpenReceivablesCount > 0 ? (
                            <div>
                              <span
                                className={
                                  item.linkedOverdueReceivablesCount > 0
                                    ? 'text-rose-400 font-semibold font-mono tabular-nums'
                                    : 'text-slate-200 font-mono tabular-nums'
                                }
                              >
                                {formatCurrencyBRL(
                                  item.linkedOpenReceivablesTotal
                                )}
                              </span>
                              <div className="text-slate-400">
                                {item.linkedOpenReceivablesCount} parcela(s) em aberto
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-500">
                              Sem títulos em aberto
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {item.needsNfe && (
                              <button
                                type="button"
                                onClick={() =>
                                  openEmissionForQueueItem(item, 'nfe')
                                }
                                className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                                  item.nfePending
                                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                    : 'bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-slate-200'
                                }`}
                              >
                                <FileCheck2
                                  className="w-3.5 h-3.5"
                                  aria-hidden="true"
                                />
                                <span>
                                  {item.nfePending ? 'Emitir NF-e' : 'Ver NF-e'}
                                </span>
                              </button>
                            )}

                            {item.needsNfse && (
                              <button
                                type="button"
                                onClick={() =>
                                  openEmissionForQueueItem(item, 'nfse')
                                }
                                className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                                  item.nfsePending
                                    ? 'bg-sky-600 hover:bg-sky-500 text-white'
                                    : 'bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-slate-200'
                                }`}
                              >
                                <FileText
                                  className="w-3.5 h-3.5"
                                  aria-hidden="true"
                                />
                                <span>
                                  {item.nfsePending
                                    ? 'Emitir NFS-e'
                                    : 'Ver NFS-e'}
                                </span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ABA 2: NOTAS EMITIDAS (NF-e & NFS-e, Cancelamento, CC-e, XML/DANFE) */}
      {activeSubTab === 'issued' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={issuedSearch}
                onChange={(e) => setIssuedSearch(e.target.value)}
                placeholder="Buscar número, chave, cliente, OS ou protocolo..."
                className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none"
              />
            </div>

            <select
              value={issuedKindFilter}
              onChange={(e) =>
                setIssuedKindFilter(e.target.value as IssuedKindFilter)
              }
              aria-label="Filtrar por tipo de nota"
              className="bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none"
            >
              <option value="all">NF-e e NFS-e</option>
              <option value="nfe">Somente NF-e (Peças)</option>
              <option value="nfse">Somente NFS-e (Serviços)</option>
            </select>

            <select
              value={issuedStatusFilter}
              onChange={(e) =>
                setIssuedStatusFilter(e.target.value as IssuedStatusFilter)
              }
              aria-label="Filtrar por situação na SEFAZ"
              className="bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none"
            >
              <option value="all">Todas Situações</option>
              <option value="autorizado">Autorizadas</option>
              <option value="processando_autorizacao">Em Processamento</option>
              <option value="cancelado">Canceladas</option>
              <option value="erro">Rejeitadas / Erro</option>
            </select>

            <input
              type="month"
              value={issuedMonthFilter}
              onChange={(e) => setIssuedMonthFilter(e.target.value)}
              aria-label="Filtrar por mês de emissão"
              className="bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200 outline-none"
            />
            {issuedMonthFilter && (
              <button
                type="button"
                onClick={() => setIssuedMonthFilter('')}
                className="text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Limpar mês
              </button>
            )}
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            {filteredHistory.length === 0 ? (
              <div className="p-8 text-center space-y-1.5">
                <p className="text-sm font-semibold text-slate-200">
                  Nenhuma nota fiscal emitida neste filtro.
                </p>
                <p className="text-xs text-slate-400">
                  Use a aba Fila de Faturamento para transmitir NF-e de peças e NFS-e de serviços.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-[#0B0F17]/60">
                      <th className="py-2.5 px-3">Emissão / Tipo</th>
                      <th className="py-2.5 px-3">Número &amp; Origem</th>
                      <th className="py-2.5 px-3">Cliente / Tomador</th>
                      <th className="py-2.5 px-3">Situação SEFAZ</th>
                      <th className="py-2.5 px-3 text-right">Valor</th>
                      <th className="py-2.5 px-3 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-xs">
                    {filteredHistory.map((entry) => {
                      const statusMeta = FISCAL_STATUS_META[entry.status];
                      const canCancel =
                        entry.status === 'autorizado' ||
                        entry.status === 'processando_autorizacao';
                      const canIssueCce =
                        entry.kind === 'nfe' && entry.status === 'autorizado';
                      const cceCount = entry.corrections?.length || 0;

                      return (
                        <tr
                          key={entry.ref}
                          className="hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="font-mono font-bold text-white">
                              {entry.kind.toUpperCase()}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                              {formatIsoDateBr(entry.dataEmissao)}
                              {' · '}
                              {entry.mode === 'producao'
                                ? 'Prod'
                                : entry.mode === 'homologacao'
                                  ? 'Homolog'
                                  : 'Sandbox'}
                            </div>
                          </td>

                          <td className="py-3 px-3 min-w-[200px]">
                            <div className="font-mono font-semibold text-slate-100">
                              {entry.numero ? `Nº ${entry.numero}` : entry.ref}
                              {entry.serie ? ` · Série ${entry.serie}` : ''}
                              {' · '}
                              <span className="text-orange-300">
                                {entry.entityLabel}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 truncate max-w-[280px] mt-0.5">
                              {entry.chaveAcesso ||
                                entry.codigoVerificacao ||
                                entry.ref}
                            </div>
                          </td>

                          <td className="py-3 px-3 min-w-[180px]">
                            <div className="font-medium text-slate-100">
                              {entry.customerName || '—'}
                            </div>
                            {entry.customerDocument && (
                              <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                                {entry.customerDocument}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 min-w-[200px]">
                            <div className={statusMeta.className}>
                              {statusMeta.label}
                              {cceCount > 0 && (
                                <span className="text-sky-300 font-normal ml-1.5">
                                  &middot; {cceCount} CC-e
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate max-w-[250px] mt-0.5">
                              {entry.cancelReason
                                ? `Motivo: ${entry.cancelReason}`
                                : entry.mensagemSefaz}
                            </div>
                          </td>

                          <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums font-bold text-white">
                            {formatCurrencyBRL(entry.valorTotal)}
                          </td>

                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                disabled={consultingRef === entry.ref}
                                onClick={() => void handleConsultNote(entry)}
                                title="Reconsultar status na SEFAZ / Focus NFe"
                                aria-label="Reconsultar status na SEFAZ"
                                className="p-1.5 rounded-md hover:bg-slate-800 text-slate-400 hover:text-sky-300 cursor-pointer disabled:opacity-40"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${
                                    consultingRef === entry.ref
                                      ? 'animate-spin'
                                      : ''
                                  }`}
                                  aria-hidden="true"
                                />
                              </button>

                              {entry.xmlUrl && (
                                <button
                                  type="button"
                                  disabled={
                                    downloadingKey === `${entry.ref}:xml`
                                  }
                                  onClick={() =>
                                    void handleDownloadNoteArtifact(
                                      entry,
                                      'xml'
                                    )
                                  }
                                  title="Baixar XML fiscal"
                                  className="px-2 py-1 rounded-md bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                                >
                                  {downloadingKey === `${entry.ref}:xml` ? (
                                    <Loader2
                                      className="w-3 h-3 animate-spin"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <FileCode2
                                      className="w-3 h-3 text-emerald-400"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span>XML</span>
                                </button>
                              )}

                              {entry.danfeUrl && (
                                <button
                                  type="button"
                                  disabled={
                                    downloadingKey === `${entry.ref}:danfe`
                                  }
                                  onClick={() =>
                                    void handleDownloadNoteArtifact(
                                      entry,
                                      'danfe'
                                    )
                                  }
                                  title={
                                    entry.kind === 'nfse'
                                      ? 'Baixar PDF/HTML da NFS-e'
                                      : 'Baixar DANFE (PDF/HTML)'
                                  }
                                  className="px-2 py-1 rounded-md bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                                >
                                  {downloadingKey === `${entry.ref}:danfe` ? (
                                    <Loader2
                                      className="w-3 h-3 animate-spin"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Download
                                      className="w-3 h-3 text-orange-400"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span>
                                    {entry.kind === 'nfse' ? 'NFS-e' : 'DANFE'}
                                  </span>
                                </button>
                              )}

                              {canIssueCce && (
                                <button
                                  type="button"
                                  onClick={() => openCceModal(entry)}
                                  title="Emitir Carta de Correção Eletrônica (CC-e)"
                                  className="px-2 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <FilePenLine
                                    className="w-3 h-3"
                                    aria-hidden="true"
                                  />
                                  <span>CC-e</span>
                                </button>
                              )}

                              {canCancel && (
                                <button
                                  type="button"
                                  onClick={() => openCancelModal(entry)}
                                  title="Cancelar nota fiscal na SEFAZ / Prefeitura"
                                  className="px-2 py-1 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Ban
                                    className="w-3 h-3"
                                    aria-hidden="true"
                                  />
                                  <span>Cancelar</span>
                                </button>
                              )}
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
        </div>
      )}

      {/* ABA 3: RÉGUA DE COBRANÇA & INADIMPLÊNCIA */}
      {activeSubTab === 'collections' && (
        <CollectionLadderPanel
          financialEntries={financialEntries}
          customers={customers}
          orders={orders}
          serviceOrders={serviceOrders}
          fiscalHistory={fiscalHistory}
          fiscalConfig={fiscalConfig}
          onSaveEntry={onSaveFinancialEntry}
        />
      )}

      {/* Modal: Emissão NF-e / NFS-e */}
      <FiscalEmissionModal
        isOpen={emissionModalState.isOpen}
        onClose={() =>
          setEmissionModalState((prev) => ({ ...prev, isOpen: false }))
        }
        kind={emissionModalState.kind}
        order={emissionModalState.order}
        serviceOrder={emissionModalState.serviceOrder}
        catalogProducts={products}
        customers={customers}
        onHistoryUpdated={refreshFiscalData}
      />

      {/* Modal: Cancelamento Fiscal + Confirmação de Títulos Vinculados */}
      {cancelTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="fiscal-cancel-modal-title"
        >
          <div
            ref={cancelDialogRef}
            tabIndex={-1}
            data-testid="fiscal-cancel-modal"
            className="bg-[#111827] border border-slate-700 rounded-xl w-full max-w-lg shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3
                id="fiscal-cancel-modal-title"
                className="text-sm font-bold text-white"
              >
                Cancelar {cancelTarget.kind.toUpperCase()} Nº{' '}
                {cancelTarget.numero || cancelTarget.ref}
              </h3>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                disabled={isCanceling}
                aria-label="Fechar modal de cancelamento"
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleConfirmCancelNote} className="p-5 space-y-4">
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">
                    {cancelTarget.customerName || cancelTarget.entityLabel}
                  </span>
                  <span className="font-mono font-bold text-white tabular-nums">
                    {formatCurrencyBRL(cancelTarget.valorTotal)}
                  </span>
                </div>
                <div className="text-slate-400">
                  Origem: {cancelTarget.entityLabel} &middot;{' '}
                  {FISCAL_MODE_LABELS[cancelTarget.mode]}
                </div>
              </div>

              {cancelError && (
                <div
                  role="alert"
                  className="bg-rose-950/60 border border-rose-500/40 rounded-lg px-3 py-2 text-xs text-rose-200 flex items-start gap-2"
                >
                  <AlertTriangle
                    className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{cancelError}</span>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="fiscal-cancel-justification"
                    className="text-xs font-semibold text-slate-300"
                  >
                    Justificativa para a SEFAZ / Prefeitura (15 a 255 caracteres)
                  </label>
                  <span
                    className={`text-[11px] font-mono tabular-nums ${
                      cancelJustificationTrimmedLen >= 15 &&
                      cancelJustificationTrimmedLen <= 255
                        ? 'text-emerald-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {cancelJustificationTrimmedLen}/255
                  </span>
                </div>
                <textarea
                  id="fiscal-cancel-justification"
                  rows={3}
                  value={cancelJustification}
                  onChange={(e) => setCancelJustification(e.target.value)}
                  placeholder="Ex.: Desistência da compra pelo cliente antes da retirada da mercadoria."
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none resize-none"
                  required
                />
              </div>

              {/* Pergunta sobre títulos financeiros vinculados */}
              {cancelLinkedReceivables.length > 0 ? (
                <div className="bg-amber-950/35 border border-amber-500/35 rounded-lg p-3.5 space-y-2 text-xs">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cancelLinkedReceivablesToo}
                      onChange={(e) =>
                        setCancelLinkedReceivablesToo(e.target.checked)
                      }
                      className="mt-0.5 rounded border-slate-600 bg-[#0B0F17] text-orange-500 focus:ring-orange-500"
                    />
                    <span className="text-amber-100 leading-relaxed">
                      <strong>
                        Cancelar também {cancelLinkedReceivables.length} título(s) em aberto no Financeiro
                      </strong>{' '}
                      vinculado(s) a {cancelTarget.entityLabel} (total em aberto:{' '}
                      <strong className="font-mono tabular-nums">
                        {formatCurrencyBRL(cancelLinkedReceivablesTotal)}
                      </strong>
                      ).
                    </span>
                  </label>
                  <ul className="pl-6 space-y-0.5 text-[11px] text-amber-200/80 font-mono tabular-nums">
                    {cancelLinkedReceivables.slice(0, 4).map((fe) => (
                      <li key={fe.id}>
                        Venc. {formatIsoDateBr(fe.dueDate)} &middot;{' '}
                        {formatCurrencyBRL(getEntryRemainingAmount(fe))} &middot;{' '}
                        {fe.description}
                      </li>
                    ))}
                    {cancelLinkedReceivables.length > 4 && (
                      <li>
                        + {cancelLinkedReceivables.length - 4} parcela(s) adicional(is)
                      </li>
                    )}
                  </ul>
                </div>
              ) : (
                <p className="text-[11px] text-slate-400">
                  Nenhum título em aberto vinculado encontrado no Financeiro para esta origem.
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setCancelTarget(null)}
                  disabled={isCanceling}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  Voltar
                </button>
                <button
                  type="submit"
                  disabled={
                    isCanceling ||
                    cancelJustificationTrimmedLen < 15 ||
                    cancelJustificationTrimmedLen > 255
                  }
                  className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-45 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isCanceling && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  )}
                  <span>
                    {isCanceling
                      ? 'Transmitindo Cancelamento...'
                      : 'Confirmar Cancelamento'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Carta de Correção Eletrônica (CC-e) */}
      {cceTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="fiscal-cce-modal-title"
        >
          <div
            ref={cceDialogRef}
            tabIndex={-1}
            data-testid="fiscal-cce-modal"
            className="bg-[#111827] border border-slate-700 rounded-xl w-full max-w-lg shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3
                id="fiscal-cce-modal-title"
                className="text-sm font-bold text-white"
              >
                Carta de Correção (CC-e) — NF-e Nº{' '}
                {cceTarget.numero || cceTarget.ref}
              </h3>
              <button
                type="button"
                onClick={() => setCceTarget(null)}
                disabled={isSendingCce}
                aria-label="Fechar modal de CC-e"
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleConfirmCce} className="p-5 space-y-4">
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 text-xs text-slate-300 space-y-1">
                <p>
                  A CC-e corrige dados acessórios (ex.: placa do veículo, transportadora, observações ou CFOP sem alterar imposto). Não pode alterar valores, alíquotas, data de emissão nem CPF/CNPJ das partes.
                </p>
                <p className="text-[11px] font-mono text-slate-400">
                  Eventos registrados: {cceTarget.corrections?.length || 0}/20
                </p>
              </div>

              {cceTarget.corrections && cceTarget.corrections.length > 0 && (
                <div className="space-y-1.5 max-h-32 overflow-y-auto">
                  <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    Cartas de Correção Anteriores
                  </p>
                  {cceTarget.corrections.map((c) => (
                    <div
                      key={c.numero}
                      className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2 text-[11px] text-slate-300"
                    >
                      <span className="font-mono font-bold text-sky-300">
                        CC-e #{c.numero}
                      </span>
                      {' · '}
                      <span>{c.correcao}</span>
                    </div>
                  ))}
                </div>
              )}

              {cceError && (
                <div
                  role="alert"
                  className="bg-rose-950/60 border border-rose-500/40 rounded-lg px-3 py-2 text-xs text-rose-200"
                >
                  {cceError}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="fiscal-cce-text"
                    className="text-xs font-semibold text-slate-300"
                  >
                    Texto da Correção (15 a 1000 caracteres)
                  </label>
                  <span
                    className={`text-[11px] font-mono tabular-nums ${
                      cceTextTrimmedLen >= 15 && cceTextTrimmedLen <= 1000
                        ? 'text-emerald-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {cceTextTrimmedLen}/1000
                  </span>
                </div>
                <textarea
                  id="fiscal-cce-text"
                  rows={4}
                  value={cceText}
                  onChange={(e) => setCceText(e.target.value)}
                  placeholder="Ex.: Onde se lê placa ABC1234 nas informações complementares, leia-se placa ABC1D34."
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none resize-none"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setCceTarget(null)}
                  disabled={isSendingCce}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    isSendingCce ||
                    cceTextTrimmedLen < 15 ||
                    cceTextTrimmedLen > 1000
                  }
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-45 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSendingCce && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  )}
                  <span>
                    {isSendingCce ? 'Registrando CC-e...' : 'Registrar CC-e'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
