import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Download,
  FileCode2,
  FileSpreadsheet,
  Link2,
  Loader2,
  PackagePlus,
  PlusCircle,
  Search,
  ShoppingCart,
  Trash2,
  Upload,
  X,
  CloudDownload,
} from 'lucide-react';
import { DistDfeReceivedNotesPanel } from './DistDfeReceivedNotesPanel';
import { PurchaseReplenishmentPanel } from './PurchaseReplenishmentPanel';
import {
  AUTOMOTIVE_SYSTEMS,
  VEHICLE_CATEGORIES,
  downloadCsvFile,
  formatCurrencyBRL,
  formatQuantityBr,
  MIN_LINE_QUANTITY,
  type Order,
  type Product,
} from '../erp/erpLogic';
import { DecimalNumericInput } from './DecimalNumericInput';
import type { SupplierItem } from '../erp/customerSupplierRegistrations';
import type { ServiceOrderRecord } from '../erp/serviceOrderModule';
import {
  DEFAULT_COMPANY_PROFILE,
  type CompanyProfile,
} from '../erp/serviceCatalog';
import {
  buildReplenishmentSuggestions,
  loadMinStockOverrides,
} from '../erp/replenishmentAndCommissions';
import {
  formatCestCode,
  formatCfopInput,
  inferOperationDirectionFromCfop,
  suggestEntryOperationNature,
  type OperationNatureItem,
} from '../erp/auxiliaryRegistrations';
import {
  buildInitialReviewLines,
  buildSupplierLinksFromHistory,
  computeEffectiveUnitCost,
  computeStockUnitsAdded,
  computeSuggestedSalePriceFromCost,
  decodeXmlBuffer,
  downloadAccountantXmlZip,
  formatNcmCode,
  formatNfeAccessKey,
  generatePurchaseInvoicesCsv,
  matchNfeSupplier,
  parseNfeXml,
  PURCHASE_DEFAULT_MARKUP_STORAGE_KEY,
  triggerBinaryDownload,
  type ParsedNfeInvoice,
  type PurchaseImportItemAction,
  type PurchaseImportReviewLine,
  type PurchaseInvoiceRecord,
  type SupplierProductLink,
} from '../erp/nfeXmlImporter';

export interface ConfirmPurchaseXmlPayload {
  invoice: ParsedNfeInvoice;
  matchedSupplier: SupplierItem | null;
  autoCreateSupplier: boolean;
  reviewLines: PurchaseImportReviewLine[];
  entryOperationNatureId?: string;
  entryOperationNatureDescription?: string;
  entryCfop?: string;
}

export interface ConfirmPurchaseXmlResult {
  ok: boolean;
  message: string;
  invoiceId?: string;
}

interface PurchaseXmlImportViewProps {
  products: Product[];
  suppliers: SupplierItem[];
  purchaseInvoices: PurchaseInvoiceRecord[];
  supplierLinks?: SupplierProductLink[];
  operationNatures?: OperationNatureItem[];
  orders?: Order[];
  serviceOrders?: ServiceOrderRecord[];
  companyProfile?: CompanyProfile;
  onConfirmImport: (
    payload: ConfirmPurchaseXmlPayload
  ) => Promise<ConfirmPurchaseXmlResult>;
  onDeletePurchaseInvoice: (
    invoiceId: string,
    options?: { reverseStock?: boolean }
  ) => Promise<{ ok: boolean; message: string }>;
  onNavigateToCatalog?: () => void;
}

type PurchaseSubTab = 'replenishment' | 'import' | 'received' | 'history';

function formatDateBr(isoDate: string): string {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate || '—';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatMonthLabel(yyyyMm: string): string {
  const m = String(yyyyMm || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return yyyyMm;
  const monthNames = [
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
  const idx = Number.parseInt(m[2], 10) - 1;
  return `${monthNames[idx] || m[2]}/${m[1]}`;
}

export const PurchaseXmlImportView: React.FC<PurchaseXmlImportViewProps> = ({
  products,
  suppliers,
  purchaseInvoices,
  supplierLinks = [],
  operationNatures = [],
  orders = [],
  serviceOrders = [],
  companyProfile = DEFAULT_COMPANY_PROFILE,
  onConfirmImport,
  onDeletePurchaseInvoice,
  onNavigateToCatalog,
}) => {
  const [subTab, setSubTab] = useState<PurchaseSubTab>('import');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const replenishmentNeededCount = useMemo(() => {
    const overrides = loadMinStockOverrides();
    const result = buildReplenishmentSuggestions({
      products,
      orders,
      serviceOrders,
      purchaseInvoices,
      supplierLinks,
      suppliers,
      minStockOverrides: overrides,
    });
    return result.summary.needsPurchaseCount;
  }, [products, orders, serviceOrders, purchaseInvoices, supplierLinks, suppliers]);

  // Fila de XMLs (suporta enviar 1 ou vários .xml de uma vez)
  const [pendingQueue, setPendingQueue] = useState<
    Array<{ filename: string; invoice: ParsedNfeInvoice }>
  >([]);
  const [activeFilename, setActiveFilename] = useState<string>('');
  const [parsedInvoice, setParsedInvoice] = useState<ParsedNfeInvoice | null>(
    null
  );
  const [reviewLines, setReviewLines] = useState<PurchaseImportReviewLine[]>(
    []
  );
  const [autoCreateSupplier, setAutoCreateSupplier] = useState<boolean>(true);
  const [selectedEntryNatureId, setSelectedEntryNatureId] = useState<string>('');
  const [entryOperationDescription, setEntryOperationDescription] =
    useState<string>('');
  const [entryCfop, setEntryCfop] = useState<string>('');
  const [productSearchByLine, setProductSearchByLine] = useState<
    Record<number, string>
  >({});
  const [defaultMarkupPercent, setDefaultMarkupPercent] = useState<number>(
    () => {
      try {
        const raw = localStorage.getItem(PURCHASE_DEFAULT_MARKUP_STORAGE_KEY);
        const parsed = Number(raw);
        return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1000
          ? parsed
          : 50;
      } catch {
        return 50;
      }
    }
  );

  // Colar XML manualmente
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pastedXmlText, setPastedXmlText] = useState('');

  // Feedbacks e estados assíncronos
  const [parseError, setParseError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Histórico e exportação contador
  const [monthFilter, setMonthFilter] = useState<string>('ALL');
  const [historySearch, setHistorySearch] = useState<string>('');
  const [expandedInvoiceId, setExpandedInvoiceId] = useState<string | null>(
    null
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [reverseStockOnDelete, setReverseStockOnDelete] =
    useState<boolean>(true);
  const [deletingInvoiceId, setDeletingInvoiceId] = useState<string | null>(
    null
  );

  const effectiveSupplierLinks = useMemo(
    () => buildSupplierLinksFromHistory(purchaseInvoices, supplierLinks),
    [purchaseInvoices, supplierLinks]
  );

  const handleDefaultMarkupChange = (nextMarkup: number) => {
    const safe = Math.max(0, Math.min(1000, nextMarkup));
    setDefaultMarkupPercent(safe);
    try {
      localStorage.setItem(PURCHASE_DEFAULT_MARKUP_STORAGE_KEY, String(safe));
    } catch {
      // ignora erro de armazenamento local
    }
  };

  const applyMarkupToReviewLines = (scope: 'new_only' | 'all') => {
    setReviewLines((prev) =>
      prev.map((line) => {
        if (line.action === 'ignore') return line;
        if (scope === 'new_only' && line.action !== 'create_new') return line;
        const effCost = computeEffectiveUnitCost(
          line.item.landedTotal,
          line.item.quantity,
          line.conversionFactor
        );
        const nextPrice = computeSuggestedSalePriceFromCost(
          effCost,
          defaultMarkupPercent
        );
        return {
          ...line,
          suggestedSalePrice: nextPrice,
          updateSalePrice: nextPrice > 0,
          salePriceManuallyEdited: false,
        };
      })
    );
  };

  const activeInboundNatures = useMemo(
    () =>
      operationNatures.filter((n) => {
        if (!n.active) return false;
        const dir = n.direction || inferOperationDirectionFromCfop(n.cfop);
        return dir === 'entrada';
      }),
    [operationNatures]
  );

  const loadInvoiceIntoReview = (
    invoice: ParsedNfeInvoice,
    filename: string
  ) => {
    setParsedInvoice(invoice);
    setActiveFilename(filename);
    setReviewLines(
      buildInitialReviewLines(invoice, products, {
        supplierLinks: effectiveSupplierLinks,
        defaultMarkupPercent,
      })
    );
    setProductSearchByLine({});
    const existingSupplier = matchNfeSupplier(invoice.supplier, suppliers);
    setAutoCreateSupplier(!existingSupplier);
    const suggestion = suggestEntryOperationNature(
      invoice.items.map((it) => it.cfop),
      operationNatures
    );
    setSelectedEntryNatureId(suggestion.matchedNature?.id || '');
    setEntryOperationDescription(
      suggestion.matchedNature?.description ||
        (suggestion.entryCfop === '1403' || suggestion.entryCfop === '2403'
          ? 'Compra para Comercialização (ST)'
          : suggestion.entryCfop
            ? 'Compra para Comercialização'
            : '')
    );
    setEntryCfop(suggestion.entryCfop || '');
    setParseError(null);
  };

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setParseError(null);
    setFeedback(null);

    const parsedBatch: Array<{ filename: string; invoice: ParsedNfeInvoice }> =
      [];
    const errors: string[] = [];

    for (const file of files) {
      try {
        const buffer = await file.arrayBuffer();
        const xmlText = decodeXmlBuffer(buffer);
        const invoice = parseNfeXml(xmlText);
        parsedBatch.push({ filename: file.name, invoice });
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Falha ao ler arquivo XML.';
        errors.push(`${file.name}: ${msg}`);
      }
    }

    if (errors.length > 0) {
      setParseError(errors.join(' | '));
    }

    if (parsedBatch.length > 0) {
      const [first, ...rest] = parsedBatch;
      loadInvoiceIntoReview(first.invoice, first.filename);
      setPendingQueue(rest);
      setShowPasteBox(false);
      setPastedXmlText('');
    }
  };

  const handleLoadXmlFromDistDfe = (xmlText: string, filename: string) => {
    setParseError(null);
    setFeedback(null);
    try {
      const invoice = parseNfeXml(xmlText);
      loadInvoiceIntoReview(invoice, filename);
      setPendingQueue([]);
      setShowPasteBox(false);
      setPastedXmlText('');
      setSubTab('import');
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Não foi possível interpretar o XML recebido da SEFAZ.',
      });
    }
  };

  const handleParsePastedXml = () => {
    setParseError(null);
    setFeedback(null);
    try {
      const invoice = parseNfeXml(pastedXmlText);
      loadInvoiceIntoReview(invoice, `NF-${invoice.invoiceNumber}.xml`);
      setPendingQueue([]);
      setShowPasteBox(false);
      setPastedXmlText('');
    } catch (err) {
      setParseError(
        err instanceof Error
          ? err.message
          : 'Não foi possível interpretar o texto XML colado.'
      );
    }
  };

  const handleClearReview = () => {
    if (pendingQueue.length > 0) {
      const [next, ...rest] = pendingQueue;
      loadInvoiceIntoReview(next.invoice, next.filename);
      setPendingQueue(rest);
      return;
    }
    setParsedInvoice(null);
    setActiveFilename('');
    setReviewLines([]);
    setSelectedEntryNatureId('');
    setEntryOperationDescription('');
    setEntryCfop('');
    setProductSearchByLine({});
    setParseError(null);
  };

  const matchedSupplier = useMemo(() => {
    if (!parsedInvoice) return null;
    return matchNfeSupplier(parsedInvoice.supplier, suppliers) || null;
  }, [parsedInvoice, suppliers]);

  const duplicateExistingInvoice = useMemo(() => {
    if (!parsedInvoice) return null;
    return (
      purchaseInvoices.find(
        (inv) => inv.accessKey === parsedInvoice.accessKey
      ) || null
    );
  }, [parsedInvoice, purchaseInvoices]);

  const updateReviewLine = (
    itemNumber: number,
    patch: Partial<PurchaseImportReviewLine>
  ) => {
    setReviewLines((prev) =>
      prev.map((line) =>
        line.item.itemNumber === itemNumber ? { ...line, ...patch } : line
      )
    );
  };

  const reviewSummary = useMemo(() => {
    let linkedCount = 0;
    let createdCount = 0;
    let ignoredCount = 0;
    let totalStockUnits = 0;
    let missingLinks = 0;
    let invalidNewNames = 0;

    for (const line of reviewLines) {
      const units = computeStockUnitsAdded(
        line.item.quantity,
        line.conversionFactor
      );
      if (line.action === 'link_existing') {
        linkedCount += 1;
        totalStockUnits += units;
        if (!line.matchedProductId) missingLinks += 1;
      } else if (line.action === 'create_new') {
        createdCount += 1;
        totalStockUnits += units;
        if (line.newProductName.trim().length < 3) invalidNewNames += 1;
      } else {
        ignoredCount += 1;
      }
    }

    return {
      linkedCount,
      createdCount,
      ignoredCount,
      totalStockUnits,
      missingLinks,
      invalidNewNames,
    };
  }, [reviewLines]);

  const canConfirmImport =
    Boolean(parsedInvoice) &&
    !duplicateExistingInvoice &&
    !isSubmitting &&
    reviewSummary.missingLinks === 0 &&
    reviewSummary.invalidNewNames === 0;

  const handleConfirmSubmit = async () => {
    if (!parsedInvoice || !canConfirmImport) return;
    setIsSubmitting(true);
    setFeedback(null);
    try {
      const cleanEntryCfop = formatCfopInput(entryCfop);
      const result = await onConfirmImport({
        invoice: parsedInvoice,
        matchedSupplier,
        autoCreateSupplier: !matchedSupplier && autoCreateSupplier,
        reviewLines,
        ...(selectedEntryNatureId
          ? { entryOperationNatureId: selectedEntryNatureId }
          : {}),
        ...(entryOperationDescription.trim()
          ? { entryOperationNatureDescription: entryOperationDescription.trim() }
          : {}),
        ...(cleanEntryCfop.length === 4 ? { entryCfop: cleanEntryCfop } : {}),
      });

      if (!result.ok) {
        setFeedback({ type: 'error', message: result.message });
        return;
      }

      setFeedback({ type: 'success', message: result.message });

      if (pendingQueue.length > 0) {
        const [next, ...rest] = pendingQueue;
        loadInvoiceIntoReview(next.invoice, next.filename);
        setPendingQueue(rest);
      } else {
        setParsedInvoice(null);
        setActiveFilename('');
        setReviewLines([]);
        setSelectedEntryNatureId('');
        setEntryOperationDescription('');
        setEntryCfop('');
        setProductSearchByLine({});
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Erro inesperado ao confirmar entrada da NF-e.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Meses disponíveis para filtro do contador
  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const inv of purchaseInvoices) {
      if (inv.issueMonth) set.add(inv.issueMonth);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [purchaseInvoices]);

  const filteredHistoryInvoices = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return purchaseInvoices.filter((inv) => {
      if (monthFilter !== 'ALL' && inv.issueMonth !== monthFilter) {
        return false;
      }
      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.supplierName.toLowerCase().includes(q) ||
        (inv.supplierCnpj || '').toLowerCase().includes(q) ||
        inv.accessKey.includes(q.replace(/\D/g, ''))
      );
    });
  }, [purchaseInvoices, monthFilter, historySearch]);

  const historyTotals = useMemo(() => {
    return filteredHistoryInvoices.reduce(
      (acc, inv) => {
        acc.totalValue += inv.totalAmount || 0;
        acc.totalUnits += inv.totalStockAdded || 0;
        acc.xmlAvailable += inv.rawXml ? 1 : 0;
        return acc;
      },
      { totalValue: 0, totalUnits: 0, xmlAvailable: 0 }
    );
  }, [filteredHistoryInvoices]);

  const handleDownloadAccountantZip = () => {
    const label = monthFilter === 'ALL' ? 'Todos' : monthFilter;
    const { count } = downloadAccountantXmlZip(filteredHistoryInvoices, label);
    setFeedback({
      type: 'success',
      message: `Pacote ZIP gerado para o contador (${count} XML${count === 1 ? '' : 's'} + planilha CSV resumo).`,
    });
  };

  const handleDownloadHistoryCsv = () => {
    const label = monthFilter === 'ALL' ? 'Todos' : monthFilter;
    const csv = generatePurchaseInvoicesCsv(filteredHistoryInvoices);
    downloadCsvFile(csv, `Notas_Compra_NFe_${label}.csv`);
    setFeedback({
      type: 'success',
      message: `Planilha CSV exportada com ${filteredHistoryInvoices.length} nota(s) de compra.`,
    });
  };

  const handleDownloadSingleXml = (inv: PurchaseInvoiceRecord) => {
    if (!inv.rawXml) return;
    const encoder = new TextEncoder();
    triggerBinaryDownload(
      encoder.encode(inv.rawXml),
      `NFe_${inv.issueDate}_NF${inv.invoiceNumber}_${inv.accessKey}.xml`,
      'application/xml;charset=utf-8'
    );
  };

  const handleConfirmDeleteHistory = async (
    invoiceId: string,
    shouldReverseStock: boolean
  ) => {
    setDeletingInvoiceId(invoiceId);
    setFeedback(null);
    try {
      const res = await onDeletePurchaseInvoice(invoiceId, {
        reverseStock: shouldReverseStock,
      });
      setFeedback({
        type: res.ok ? 'success' : 'error',
        message: res.message,
      });
      if (res.ok) {
        setConfirmDeleteId(null);
        if (expandedInvoiceId === invoiceId) setExpandedInvoiceId(null);
      }
    } finally {
      setDeletingInvoiceId(null);
    }
  };

  const productsById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  return (
    <div className="space-y-5" data-testid="purchase-xml-import-view">
      {/* Cabeçalho e Sub-abas */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-white">
            Compras, Reposição Automática &amp; Entradas XML (NF-e SEFAZ)
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Planeje reposição pelo giro de 30 dias comparando fornecedores,
            importe XMLs de entrada no estoque e organize os arquivos para o
            contador.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap bg-[#0B0F17] border border-slate-800 rounded-lg p-1 gap-0.5">
            <button
              type="button"
              data-testid="purchase-subtab-replenishment"
              onClick={() => setSubTab('replenishment')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                subTab === 'replenishment'
                  ? 'bg-orange-500 text-slate-950 font-bold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <ShoppingCart className="w-3.5 h-3.5 shrink-0" />
              <span>
                Reposição &amp; Compras ({replenishmentNeededCount})
              </span>
            </button>
            <button
              type="button"
              data-testid="purchase-subtab-import"
              onClick={() => setSubTab('import')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                subTab === 'import'
                  ? 'bg-orange-500 text-slate-950 font-bold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span>Importar XML</span>
            </button>
            <button
              type="button"
              data-testid="purchase-subtab-received"
              onClick={() => setSubTab('received')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                subTab === 'received'
                  ? 'bg-orange-500 text-slate-950 font-bold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <CloudDownload className="w-3.5 h-3.5 shrink-0" />
              <span>NF-es Recebidas (SEFAZ)</span>
            </button>
            <button
              type="button"
              data-testid="purchase-subtab-history"
              onClick={() => setSubTab('history')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                subTab === 'history'
                  ? 'bg-orange-500 text-slate-950 font-bold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Archive className="w-3.5 h-3.5 shrink-0" />
              <span>
                Histórico &amp; Contador ({purchaseInvoices.length})
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Feedback global de operação */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          data-testid="purchase-import-feedback"
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/75 border-emerald-500/40 text-emerald-100'
              : 'bg-rose-950/75 border-rose-500/40 text-rose-100'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span className="leading-snug">{feedback.message}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {feedback.type === 'success' && onNavigateToCatalog && (
              <button
                type="button"
                onClick={onNavigateToCatalog}
                className="text-xs font-semibold text-emerald-300 hover:text-white underline whitespace-nowrap cursor-pointer"
              >
                Ver Estoque
              </button>
            )}
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Fechar mensagem"
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          ABA 1: IMPORTAR XML DE COMPRA
         ==================================================================== */}
      {subTab === 'import' && (
        <div className="space-y-5">
          {/* Zona de Upload / Drag & Drop */}
          {!parsedInvoice && (
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files?.length) {
                    void handleFilesSelected(e.dataTransfer.files);
                  }
                }}
                className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
                  isDragging
                    ? 'border-orange-500 bg-orange-500/10'
                    : 'border-slate-700 hover:border-slate-600 bg-[#0B0F17]'
                }`}
              >
                <div className="w-12 h-12 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center mx-auto text-orange-400 mb-3">
                  <FileCode2 className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-bold text-white">
                  Arraste o arquivo XML da NF-e aqui ou clique para selecionar
                </h4>
                <p className="text-xs text-slate-400 mt-1 max-w-lg mx-auto">
                  Aceita XML oficial da SEFAZ (modelo 55) enviado pelo
                  fornecedor por e-mail ou WhatsApp. Você pode selecionar um ou
                  vários arquivos <span className="font-mono">.xml</span> de uma
                  vez.
                </p>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xml,application/xml,text/xml"
                  multiple
                  data-testid="nfe-xml-file-input"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void handleFilesSelected(e.target.files);
                      e.target.value = '';
                    }
                  }}
                  className="hidden"
                />

                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    data-testid="select-nfe-xml-btn"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[40px] px-5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                  >
                    <Upload className="w-4 h-4 shrink-0" />
                    <span>Selecionar Arquivo(s) XML</span>
                  </button>
                  <button
                    type="button"
                    data-testid="toggle-paste-xml-btn"
                    onClick={() => setShowPasteBox((prev) => !prev)}
                    className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-700 hover:border-slate-600 bg-slate-900 text-slate-200 hover:text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Code2 className="w-4 h-4 text-slate-400 shrink-0" />
                    <span>
                      {showPasteBox ? 'Ocultar Colar XML' : 'Colar Texto XML'}
                    </span>
                  </button>
                </div>
              </div>

              {showPasteBox && (
                <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-3">
                  <label
                    htmlFor="paste-nfe-xml-textarea"
                    className="block text-xs font-semibold text-slate-300"
                  >
                    Cole abaixo o conteúdo completo do arquivo XML da NF-e:
                  </label>
                  <textarea
                    id="paste-nfe-xml-textarea"
                    data-testid="paste-nfe-xml-textarea"
                    rows={6}
                    value={pastedXmlText}
                    onChange={(e) => setPastedXmlText(e.target.value)}
                    placeholder="<?xml version=&quot;1.0&quot; encoding=&quot;UTF-8&quot;?><nfeProc>...</nfeProc>"
                    className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg p-3 text-xs font-mono text-slate-200 placeholder-slate-500 outline-none"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowPasteBox(false);
                        setPastedXmlText('');
                      }}
                      className="px-3.5 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      data-testid="parse-pasted-xml-btn"
                      disabled={!pastedXmlText.trim()}
                      onClick={handleParsePastedXml}
                      className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-slate-950 font-bold text-xs cursor-pointer"
                    >
                      Ler XML Colado
                    </button>
                  </div>
                </div>
              )}

              {parseError && (
                <div
                  role="alert"
                  data-testid="nfe-xml-parse-error"
                  className="bg-rose-950/75 border border-rose-500/40 rounded-lg px-4 py-3 text-xs text-rose-100 flex items-start gap-2.5"
                >
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{parseError}</span>
                </div>
              )}
            </div>
          )}

          {/* Revisão da NF-e carregada antes de confirmar entrada no estoque */}
          {parsedInvoice && (
            <div className="space-y-4">
              {/* Barra de fila quando múltiplos arquivos foram selecionados */}
              {pendingQueue.length > 0 && (
                <div className="bg-[#0D131F] border border-slate-700 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-slate-300">
                  <span>
                    Revisando arquivo{' '}
                    <strong className="font-mono text-white">
                      {activeFilename}
                    </strong>{' '}
                    &middot;{' '}
                    <span className="font-mono text-orange-400 font-semibold tabular-nums">
                      +{pendingQueue.length}
                    </span>{' '}
                    {pendingQueue.length === 1
                      ? 'XML aguardando na fila'
                      : 'XMLs aguardando na fila'}
                  </span>
                </div>
              )}

              {/* Alerta de nota duplicada */}
              {duplicateExistingInvoice && (
                <div
                  role="alert"
                  data-testid="duplicate-nfe-alert"
                  className="bg-rose-950/80 border border-rose-500/50 rounded-xl p-4 flex flex-wrap items-start justify-between gap-3 text-xs text-rose-100"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-bold text-white">
                        Esta NF-e já foi importada anteriormente (bloqueio contra
                        estoque duplicado).
                      </p>
                      <p className="text-rose-200">
                        NF-e nº{' '}
                        <span className="font-mono font-semibold">
                          {duplicateExistingInvoice.invoiceNumber}
                        </span>{' '}
                        de{' '}
                        <span className="font-semibold">
                          {duplicateExistingInvoice.supplierName}
                        </span>{' '}
                        foi lançada em{' '}
                        <span className="font-mono">
                          {formatDateBr(duplicateExistingInvoice.importedAt)}
                        </span>{' '}
                        (+{duplicateExistingInvoice.totalStockAdded} un. no
                        estoque).
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleClearReview}
                    className="px-3.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 hover:text-white font-semibold cursor-pointer"
                  >
                    {pendingQueue.length > 0
                      ? 'Pular para Próximo XML'
                      : 'Carregar Outro XML'}
                  </button>
                </div>
              )}

              {/* Resumo do Cabeçalho da NF-e + Fornecedor */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h4 className="text-base font-bold text-white font-mono tabular-nums">
                        NF-e nº {parsedInvoice.invoiceNumber} · Série{' '}
                        {parsedInvoice.series}
                      </h4>
                      <span className="text-xs font-mono text-slate-400 tabular-nums">
                        Emissão: {formatDateBr(parsedInvoice.issueDate)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">
                      {parsedInvoice.operationNature}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 tabular-nums break-all">
                      Chave SEFAZ: {formatNfeAccessKey(parsedInvoice.accessKey)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleClearReview}
                    disabled={isSubmitting}
                    className="px-3 py-1.5 rounded-lg border border-slate-700 hover:border-slate-600 text-xs font-semibold text-slate-300 hover:text-white transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Trocar XML</span>
                  </button>
                </div>

                {/* Strip de KPIs da Nota */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                    <div className="text-[11px] text-slate-400">
                      Valor Total da NF-e
                    </div>
                    <div className="text-lg font-bold font-mono text-white tabular-nums mt-0.5">
                      {formatCurrencyBRL(parsedInvoice.totalAmount)}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 tabular-nums mt-1">
                      Produtos: {formatCurrencyBRL(parsedInvoice.productsTotal)}
                    </div>
                  </div>

                  <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                    <div className="text-[11px] text-slate-400">
                      Frete, Impostos &amp; Desconto
                    </div>
                    <div className="text-xs font-mono text-slate-200 tabular-nums mt-1 space-y-0.5">
                      <div>
                        Frete: {formatCurrencyBRL(parsedInvoice.freightTotal)} ·
                        IPI/ST:{' '}
                        {formatCurrencyBRL(parsedInvoice.taxesAndOtherTotal)}
                      </div>
                      {parsedInvoice.discountTotal > 0 && (
                        <div className="text-emerald-400">
                          Desconto: -
                          {formatCurrencyBRL(parsedInvoice.discountTotal)}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                    <div className="text-[11px] text-slate-400">
                      Entrada Prevista no Estoque
                    </div>
                    <div className="text-lg font-bold font-mono text-emerald-400 tabular-nums mt-0.5">
                      +{formatQuantityBr(reviewSummary.totalStockUnits)} un.
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">
                      {reviewSummary.linkedCount} vinculada(s) ·{' '}
                      {reviewSummary.createdCount} nova(s) ·{' '}
                      {reviewSummary.ignoredCount} ignorada(s)
                    </div>
                  </div>

                  <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5">
                    <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                      <span>Fornecedor Emitente</span>
                    </div>
                    <div className="text-xs font-bold text-white mt-1 leading-snug line-clamp-2">
                      {parsedInvoice.supplier.name}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 tabular-nums mt-0.5">
                      {parsedInvoice.supplier.cnpj || 'Sem CNPJ'}
                      {parsedInvoice.supplier.cityState
                        ? ` · ${parsedInvoice.supplier.cityState}`
                        : ''}
                    </div>
                  </div>
                </div>

                {/* Status do Fornecedor (já cadastrado vs cadastrar automaticamente) */}
                <div className="bg-[#0D131F] border border-slate-800 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  {matchedSupplier ? (
                    <div className="flex items-center gap-2 text-xs text-emerald-300">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>
                        Fornecedor localizado automaticamente em Cadastros:{' '}
                        <strong className="text-white">
                          {matchedSupplier.name}
                        </strong>
                      </span>
                    </div>
                  ) : (
                    <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoCreateSupplier}
                        onChange={(e) =>
                          setAutoCreateSupplier(e.target.checked)
                        }
                        className="w-4 h-4 rounded border-slate-600 bg-[#0B0F17] text-orange-500 accent-orange-500 cursor-pointer"
                      />
                      <span>
                        Fornecedor ainda não cadastrado —{' '}
                        <strong className="text-white">
                          cadastrar automaticamente em Cadastros &rarr;
                          Fornecedores
                        </strong>{' '}
                        com CNPJ, IE e endereço do XML
                      </span>
                    </label>
                  )}
                </div>

                {/* Classificação Fiscal de Entrada (Natureza + CFOP convertido para a contabilidade) */}
                <div className="bg-[#0D131F] border border-slate-800 rounded-lg px-4 py-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">
                      Classificação Fiscal de Entrada (Escrituração ERP &amp; Contador)
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      CFOP fornecedor convertido automaticamente para entrada (5xxx &rarr; 1xxx · 6xxx &rarr; 2xxx)
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="md:col-span-8">
                      <label
                        htmlFor="xml-entry-operation-nature"
                        className="block text-[11px] font-medium text-slate-400 mb-1"
                      >
                        Natureza de Operação de Entrada
                      </label>
                      <select
                        id="xml-entry-operation-nature"
                        data-testid="xml-entry-operation-nature"
                        value={selectedEntryNatureId}
                        onChange={(e) => {
                          const id = e.target.value;
                          const found = activeInboundNatures.find(
                            (n) => n.id === id
                          );
                          if (found) {
                            setSelectedEntryNatureId(found.id);
                            setEntryOperationDescription(found.description);
                            setEntryCfop(found.cfop);
                          } else {
                            setSelectedEntryNatureId('');
                          }
                        }}
                        className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                      >
                        <option value="">
                          {activeInboundNatures.length > 0
                            ? 'Sugestão automática pelo CFOP do XML...'
                            : 'Cadastre Naturezas de Entrada em Cadastros → Naturezas de Op.'}
                        </option>
                        {activeInboundNatures.map((nat) => (
                          <option key={nat.id} value={nat.id}>
                            CFOP {nat.cfop} — {nat.description}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="md:col-span-4">
                      <label
                        htmlFor="xml-entry-cfop"
                        className="block text-[11px] font-medium text-slate-400 mb-1"
                      >
                        CFOP de Entrada (4 dígitos)
                      </label>
                      <input
                        id="xml-entry-cfop"
                        data-testid="xml-entry-cfop-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        value={entryCfop}
                        onChange={(e) =>
                          setEntryCfop(formatCfopInput(e.target.value))
                        }
                        placeholder="Ex.: 1102, 1403, 2102"
                        className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs font-mono text-sky-300 tabular-nums outline-none"
                      />
                    </div>
                  </div>
                </div>
                {/* Duplicatas / Parcelas reais lidas do XML (<cobr><dup>) */}
                <div
                  data-testid="xml-installments-preview"
                  className="bg-[#0D131F] border border-slate-800 rounded-lg px-4 py-3 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">
                      Financeiro Automático (Contas a Pagar)
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {parsedInvoice.installments &&
                      parsedInvoice.installments.length > 0
                        ? `${parsedInvoice.installments.length} parcela(s) lida(s) direto do XML · ${parsedInvoice.paymentMethodHint || 'Boleto Bancário'}`
                        : `Sem duplicatas no XML — 1 título padrão (+30 dias · ${parsedInvoice.paymentMethodHint || 'Boleto Bancário'})`}
                    </span>
                  </div>
                  {parsedInvoice.installments &&
                    parsedInvoice.installments.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {parsedInvoice.installments.map((dup, idx) => (
                          <div
                            key={`${dup.number}-${dup.dueDate}-${idx}`}
                            className="bg-[#0B0F17] border border-slate-700/80 rounded-md px-2.5 py-1.5 text-[11px] font-mono tabular-nums flex items-center gap-2"
                          >
                            <span className="text-slate-400">
                              #{idx + 1} (Dup. {dup.number})
                            </span>
                            <span className="text-sky-300 font-semibold">
                              {formatDateBr(dup.dueDate)}
                            </span>
                            <span className="text-emerald-400 font-bold">
                              {formatCurrencyBRL(dup.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                </div>
              </div>

              {/* Tabela Interativa de Conferência de Itens */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-white">
                      Conferência dos Itens da Nota ({reviewLines.length})
                    </h4>
                    <p className="text-xs text-slate-400">
                      Revise vínculo, fator de conversão (memorizado por
                      fornecedor) e preço de venda antes de gravar no estoque.
                    </p>
                  </div>

                  {/* Barra de Margem Padrão para Precificação Rápida */}
                  <div className="flex flex-wrap items-center gap-2 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2">
                    <label
                      htmlFor="xml-default-markup-input"
                      className="text-[11px] font-semibold text-slate-300 whitespace-nowrap"
                    >
                      Margem padrão (%):
                    </label>
                    <DecimalNumericInput
                      id="xml-default-markup-input"
                      data-testid="xml-default-markup-input"
                      min={0}
                      max={1000}
                      maxDecimals={2}
                      emptyFallback={0}
                      value={defaultMarkupPercent}
                      onValueChange={handleDefaultMarkupChange}
                      aria-label="Margem padrão sobre o custo real (%)"
                      className="w-16 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded px-2 py-1 text-xs font-mono text-orange-300 tabular-nums outline-none"
                    />
                    <button
                      type="button"
                      data-testid="apply-markup-new-btn"
                      onClick={() => applyMarkupToReviewLines('new_only')}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-slate-200 hover:text-white whitespace-nowrap cursor-pointer"
                    >
                      Aplicar em Novas
                    </button>
                    <button
                      type="button"
                      data-testid="apply-markup-all-btn"
                      onClick={() => applyMarkupToReviewLines('all')}
                      className="px-2.5 py-1 rounded bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/40 text-[11px] font-semibold text-orange-300 hover:text-orange-200 whitespace-nowrap cursor-pointer"
                    >
                      Aplicar em Todos
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-800 bg-[#0D131F] text-xs font-semibold text-slate-400">
                        <th className="py-3 px-4">Item XML &amp; Fiscal</th>
                        <th className="py-3 px-4 whitespace-nowrap">
                          Qtd. &amp; Fator
                        </th>
                        <th className="py-3 px-4 whitespace-nowrap">
                          Custo Real &amp; Preço Venda
                        </th>
                        <th className="py-3 px-4 min-w-[320px]">
                          Ação no Estoque
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80 text-xs">
                      {reviewLines.map((line) => {
                        const unitsToAdd = computeStockUnitsAdded(
                          line.item.quantity,
                          line.conversionFactor
                        );
                        const effUnitCost = computeEffectiveUnitCost(
                          line.item.landedTotal,
                          line.item.quantity,
                          line.conversionFactor
                        );
                        const linkedProduct = line.matchedProductId
                          ? productsById.get(line.matchedProductId)
                          : undefined;
                        const lineQuery = (
                          productSearchByLine[line.item.itemNumber] || ''
                        )
                          .trim()
                          .toLowerCase();
                        const filteredCatalogOptions = products.filter((p) => {
                          if (!lineQuery) return true;
                          return (
                            p.sku.toLowerCase().includes(lineQuery) ||
                            p.name.toLowerCase().includes(lineQuery) ||
                            p.oem.toLowerCase().includes(lineQuery) ||
                            (p.brand || '').toLowerCase().includes(lineQuery)
                          );
                        });

                        return (
                          <tr
                            key={line.item.itemNumber}
                            data-testid={`nfe-review-row-${line.item.itemNumber}`}
                            className={`align-top transition-colors ${
                              line.action === 'ignore'
                                ? 'opacity-60 bg-[#0B0F17]/60'
                                : 'hover:bg-slate-800/25'
                            }`}
                          >
                            {/* Coluna 1: Item XML & Fiscal */}
                            <td className="py-3.5 px-4 max-w-xs space-y-1">
                              <div className="flex items-start gap-2">
                                <span className="font-mono text-slate-500 tabular-nums shrink-0">
                                  #{line.item.itemNumber}
                                </span>
                                <span className="font-semibold text-white leading-snug">
                                  {line.item.name}
                                </span>
                              </div>
                              <div className="font-mono text-[11px] text-slate-400 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span>Cód.: {line.item.supplierCode}</span>
                                {line.item.ncm && (
                                  <span className="text-sky-300">
                                    NCM: {formatNcmCode(line.item.ncm)}
                                  </span>
                                )}
                                {line.item.cest && (
                                  <span className="text-slate-300">
                                    CEST: {formatCestCode(line.item.cest)}
                                  </span>
                                )}
                                {line.item.cfop && (
                                  <span>
                                    CFOP: {line.item.cfop}
                                    {line.item.entryCfop &&
                                    line.item.entryCfop !== line.item.cfop ? (
                                      <span className="text-emerald-400">
                                        {' '}
                                        &rarr; {line.item.entryCfop}
                                      </span>
                                    ) : null}
                                  </span>
                                )}
                              </div>
                              {line.item.ean && (
                                <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                                  EAN: {line.item.ean}
                                </div>
                              )}
                            </td>

                            {/* Coluna 2: Quantidade e Fator de Conversão */}
                            <td className="py-3.5 px-4 whitespace-nowrap space-y-2">
                              <div className="font-mono text-slate-200 tabular-nums">
                                {formatQuantityBr(line.item.quantity)} {line.item.unit}
                              </div>
                              {line.action !== 'ignore' && (
                                <div className="flex items-center gap-1.5">
                                  <label
                                    htmlFor={`factor-${line.item.itemNumber}`}
                                    className="text-[11px] text-slate-400"
                                  >
                                    ×
                                  </label>
                                  <DecimalNumericInput
                                    id={`factor-${line.item.itemNumber}`}
                                    min={MIN_LINE_QUANTITY}
                                    maxDecimals={4}
                                    emptyFallback={1}
                                    value={line.conversionFactor}
                                    onValueChange={(nextFactor) => {
                                      const nextEffCost =
                                        computeEffectiveUnitCost(
                                          line.item.landedTotal,
                                          line.item.quantity,
                                          nextFactor
                                        );
                                      const shouldAutoRecalcPrice =
                                        !line.salePriceManuallyEdited &&
                                        defaultMarkupPercent > 0 &&
                                        (line.action === 'create_new' ||
                                          line.updateSalePrice);
                                      updateReviewLine(line.item.itemNumber, {
                                        conversionFactor: nextFactor,
                                        ...(shouldAutoRecalcPrice
                                          ? {
                                              suggestedSalePrice:
                                                computeSuggestedSalePriceFromCost(
                                                  nextEffCost,
                                                  defaultMarkupPercent
                                                ),
                                            }
                                          : {}),
                                      });
                                    }}
                                    aria-label={`Fator de conversão item ${line.item.itemNumber}`}
                                    title="Fator de conversão (aceita inteiros e decimais, ex.: 10 ou 2,5)"
                                    className="w-16 bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded px-2 py-1 text-xs font-mono text-white tabular-nums outline-none"
                                  />
                                  <span className="font-mono text-emerald-400 font-bold tabular-nums">
                                    = +{formatQuantityBr(unitsToAdd)} {line.item.unit || 'un.'}
                                  </span>
                                </div>
                              )}
                            </td>

                            {/* Coluna 3: Custo Real Unitário & Preço de Venda */}
                            <td className="py-3.5 px-4 whitespace-nowrap space-y-2 font-mono tabular-nums">
                              <div className="space-y-0.5">
                                <div className="text-emerald-400 font-bold">
                                  Custo: {formatCurrencyBRL(effUnitCost)}
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  XML: {formatCurrencyBRL(line.item.unitPrice)} · Total:{' '}
                                  {formatCurrencyBRL(line.item.landedTotal)}
                                </div>
                              </div>

                              {line.action !== 'ignore' && (
                                <div className="pt-1 border-t border-slate-800/80 space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <label
                                      htmlFor={`sale-price-${line.item.itemNumber}`}
                                      className="text-[11px] font-sans text-slate-300 font-medium"
                                    >
                                      Venda (R$)
                                    </label>
                                    {effUnitCost > 0 &&
                                      line.suggestedSalePrice > 0 && (
                                        <span className="text-[10px] font-mono text-orange-300">
                                          {line.suggestedSalePrice >= effUnitCost
                                            ? `+${(((line.suggestedSalePrice - effUnitCost) / effUnitCost) * 100).toFixed(1).replace('.', ',')}%`
                                            : `${(((line.suggestedSalePrice - effUnitCost) / effUnitCost) * 100).toFixed(1).replace('.', ',')}%`}
                                        </span>
                                      )}
                                  </div>
                                  <DecimalNumericInput
                                    id={`sale-price-${line.item.itemNumber}`}
                                    data-testid={`nfe-sale-price-${line.item.itemNumber}`}
                                    min={0}
                                    maxDecimals={2}
                                    fixedDecimals={2}
                                    emptyFallback={0}
                                    blankWhenZero
                                    placeholder="Sob consulta"
                                    value={line.suggestedSalePrice}
                                    onValueChange={(nextPrice) => {
                                      updateReviewLine(line.item.itemNumber, {
                                        suggestedSalePrice: nextPrice,
                                        updateSalePrice: nextPrice > 0,
                                        salePriceManuallyEdited: true,
                                      });
                                    }}
                                    aria-label={`Preço de venda sugerido item ${line.item.itemNumber}`}
                                    className="w-28 bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded px-2 py-1 text-xs font-mono text-white placeholder-slate-500 tabular-nums outline-none"
                                  />
                                  {line.action === 'link_existing' && (
                                    <label className="flex items-center gap-1.5 text-[11px] font-sans text-slate-300 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={line.updateSalePrice}
                                        onChange={(e) =>
                                          updateReviewLine(
                                            line.item.itemNumber,
                                            {
                                              updateSalePrice: e.target.checked,
                                            }
                                          )
                                        }
                                        className="w-3.5 h-3.5 rounded accent-orange-500 cursor-pointer"
                                      />
                                      <span>Gravar preço venda</span>
                                    </label>
                                  )}
                                </div>
                              )}
                            </td>

                            {/* Coluna 4: Ação e Vínculo */}
                            <td className="py-3.5 px-4 space-y-2.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <select
                                  data-testid={`nfe-action-select-${line.item.itemNumber}`}
                                  value={line.action}
                                  onChange={(e) =>
                                    updateReviewLine(line.item.itemNumber, {
                                      action: e.target
                                        .value as PurchaseImportItemAction,
                                    })
                                  }
                                  className="bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white outline-none"
                                >
                                  <option value="link_existing">
                                    Vincular a peça existente
                                  </option>
                                  <option value="create_new">
                                    Cadastrar como nova peça
                                  </option>
                                  <option value="ignore">
                                    Ignorar (não entra no estoque)
                                  </option>
                                </select>

                                {line.action === 'link_existing' &&
                                  line.matchReason && (
                                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 font-medium">
                                      <Link2 className="w-3 h-3 shrink-0" />
                                      {line.matchReason}
                                    </span>
                                  )}
                                {line.action === 'create_new' && (
                                  <span className="inline-flex items-center gap-1 text-[11px] text-orange-300 font-medium">
                                    <PlusCircle className="w-3 h-3 shrink-0" />
                                    Gerará código automático
                                  </span>
                                )}
                              </div>

                              {/* Opção A: Vincular a peça existente */}
                              {line.action === 'link_existing' && (
                                <div className="space-y-2 bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                                  <div className="relative">
                                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                    <input
                                      type="text"
                                      value={
                                        productSearchByLine[
                                          line.item.itemNumber
                                        ] || ''
                                      }
                                      onChange={(e) =>
                                        setProductSearchByLine((prev) => ({
                                          ...prev,
                                          [line.item.itemNumber]:
                                            e.target.value,
                                        }))
                                      }
                                      placeholder="Filtrar peças do catálogo por código, nome ou OEM..."
                                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded px-7 py-1.5 text-xs text-white placeholder-slate-500 outline-none"
                                    />
                                  </div>
                                  <select
                                    data-testid={`nfe-link-product-select-${line.item.itemNumber}`}
                                    value={line.matchedProductId}
                                    onChange={(e) =>
                                      updateReviewLine(line.item.itemNumber, {
                                        matchedProductId: e.target.value,
                                      })
                                    }
                                    className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded px-2.5 py-1.5 text-xs text-white outline-none"
                                  >
                                    <option value="">
                                      Selecione a peça do catálogo...
                                    </option>
                                    {filteredCatalogOptions.map((prod) => (
                                      <option key={prod.id} value={prod.id}>
                                        [{prod.sku}] {prod.name} (Ref:{' '}
                                        {prod.oem} · Estoque: {prod.stock} un.)
                                      </option>
                                    ))}
                                  </select>

                                  {linkedProduct ? (
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-0.5">
                                      <span className="font-mono text-slate-300 tabular-nums">
                                        Estoque:{' '}
                                        <span className="text-slate-400">
                                          {formatQuantityBr(linkedProduct.stock)} un.
                                        </span>{' '}
                                        &rarr;{' '}
                                        <strong className="text-emerald-400">
                                          {formatQuantityBr(
                                            linkedProduct.stock + unitsToAdd
                                          )}{' '}
                                          un.
                                        </strong>
                                        {typeof linkedProduct.referencePrice ===
                                          'number' &&
                                        linkedProduct.referencePrice > 0 ? (
                                          <span className="text-slate-400 ml-2">
                                            · Venda atual:{' '}
                                            {formatCurrencyBRL(
                                              linkedProduct.referencePrice
                                            )}
                                          </span>
                                        ) : null}
                                      </span>
                                      <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={line.updateCostAndNcm}
                                          onChange={(e) =>
                                            updateReviewLine(
                                              line.item.itemNumber,
                                              {
                                                updateCostAndNcm:
                                                  e.target.checked,
                                              }
                                            )
                                          }
                                          className="w-3.5 h-3.5 rounded accent-orange-500 cursor-pointer"
                                        />
                                        <span>Atualizar custo e dados fiscais</span>
                                      </label>
                                    </div>
                                  ) : (
                                    <p className="text-[11px] text-amber-400">
                                      Selecione uma peça acima ou mude a ação
                                      para &ldquo;Cadastrar como nova
                                      peça&rdquo;.
                                    </p>
                                  )}
                                </div>
                              )}

                              {/* Opção B: Cadastrar como nova peça */}
                              {line.action === 'create_new' && (
                                <div className="space-y-2 bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                                    <input
                                      type="text"
                                      maxLength={200}
                                      value={line.newProductName}
                                      onChange={(e) =>
                                        updateReviewLine(line.item.itemNumber, {
                                          newProductName: e.target.value,
                                        })
                                      }
                                      placeholder="Nome da peça no catálogo"
                                      className="sm:col-span-8 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded px-2.5 py-1.5 text-xs text-white outline-none"
                                    />
                                    <input
                                      type="text"
                                      maxLength={100}
                                      value={line.newProductOem}
                                      onChange={(e) =>
                                        updateReviewLine(line.item.itemNumber, {
                                          newProductOem: e.target.value,
                                        })
                                      }
                                      placeholder="Ref / OEM"
                                      className="sm:col-span-4 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded px-2.5 py-1.5 text-xs font-mono text-white outline-none"
                                    />
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <select
                                      value={line.newProductCategory}
                                      onChange={(e) =>
                                        updateReviewLine(line.item.itemNumber, {
                                          newProductCategory: e.target.value,
                                        })
                                      }
                                      className="bg-[#111827] border border-slate-700 focus:border-orange-500 rounded px-2 py-1.5 text-xs text-white outline-none"
                                    >
                                      {VEHICLE_CATEGORIES.map((cat) => (
                                        <option key={cat} value={cat}>
                                          {cat}
                                        </option>
                                      ))}
                                    </select>
                                    <select
                                      value={line.newProductSystem}
                                      onChange={(e) =>
                                        updateReviewLine(line.item.itemNumber, {
                                          newProductSystem: e.target.value,
                                        })
                                      }
                                      className="bg-[#111827] border border-slate-700 focus:border-orange-500 rounded px-2 py-1.5 text-xs text-white outline-none"
                                    >
                                      {AUTOMOTIVE_SYSTEMS.map((sys) => (
                                        <option key={sys} value={sys}>
                                          {sys}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  {line.newProductName.trim().length < 3 && (
                                    <p className="text-[11px] text-rose-400">
                                      Informe um nome com pelo menos 3
                                      caracteres.
                                    </p>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Rodapé de Confirmação */}
                <div className="px-5 py-4 border-t border-slate-800 bg-[#0D131F] flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-400">
                    {reviewSummary.missingLinks > 0 ? (
                      <span className="text-amber-400 font-medium">
                        {reviewSummary.missingLinks} item(ns) marcado(s) para
                        vincular ainda precisam de uma peça selecionada.
                      </span>
                    ) : reviewSummary.invalidNewNames > 0 ? (
                      <span className="text-rose-400 font-medium">
                        Preencha o nome dos novos produtos (mín. 3 caracteres).
                      </span>
                    ) : (
                      <span>
                        Ao confirmar, o estoque, o custo interno e o NCM das
                        peças serão gravados no Firestore junto com o registro
                        da NF-e.
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleClearReview}
                      className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white disabled:opacity-50 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      data-testid="confirm-nfe-import-btn"
                      disabled={!canConfirmImport}
                      onClick={() => void handleConfirmSubmit()}
                      className="min-h-[40px] px-5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                    >
                      {isSubmitting ? (
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      ) : (
                        <PackagePlus className="w-4 h-4 shrink-0" />
                      )}
                      <span>
                        {isSubmitting
                          ? 'Gravando Entrada no Estoque...'
                          : 'Confirmar Entrada no Estoque & Salvar NF-e'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ====================================================================
          ABA 2: HISTÓRICO DE NOTAS IMPORTADAS & ENVIO AO CONTADOR
         ==================================================================== */}
      {subTab === 'history' && (
        <div className="space-y-4">
          {/* Barra de Filtros e Ações Contábeis */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 flex-1 min-w-[280px]">
                <div className="sm:col-span-4">
                  <label
                    htmlFor="purchase-month-filter"
                    className="block text-xs font-medium text-slate-400 mb-1.5"
                  >
                    Competência (Mês de Emissão)
                  </label>
                  <select
                    id="purchase-month-filter"
                    data-testid="purchase-month-filter"
                    value={monthFilter}
                    onChange={(e) => setMonthFilter(e.target.value)}
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none"
                  >
                    <option value="ALL">
                      Todos os meses ({purchaseInvoices.length})
                    </option>
                    {availableMonths.map((m) => (
                      <option key={m} value={m}>
                        {formatMonthLabel(m)} ({m})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-8">
                  <label
                    htmlFor="purchase-history-search"
                    className="block text-xs font-medium text-slate-400 mb-1.5"
                  >
                    Buscar por Fornecedor, CNPJ, Número NF-e ou Chave
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="purchase-history-search"
                      type="text"
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      placeholder="Ex: Distribuidora, 12.345.678/0001-99, 45812..."
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="export-purchases-csv-btn"
                  disabled={filteredHistoryInvoices.length === 0}
                  onClick={handleDownloadHistoryCsv}
                  className="min-h-[38px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Planilha CSV</span>
                </button>
                <button
                  type="button"
                  data-testid="download-accountant-zip-btn"
                  disabled={filteredHistoryInvoices.length === 0}
                  onClick={handleDownloadAccountantZip}
                  className="min-h-[38px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Baixar XMLs (.zip Contador · {historyTotals.xmlAvailable})
                  </span>
                </button>
              </div>
            </div>

            {/* Resumo do período filtrado */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-800/80">
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-4 py-3">
                <div className="text-[11px] text-slate-400">
                  Notas no Período
                </div>
                <div className="text-base font-bold font-mono text-white tabular-nums mt-0.5">
                  {filteredHistoryInvoices.length} NF-e
                </div>
              </div>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-4 py-3">
                <div className="text-[11px] text-slate-400">
                  Volume Comprado (Total NF-e)
                </div>
                <div className="text-base font-bold font-mono text-emerald-400 tabular-nums mt-0.5">
                  {formatCurrencyBRL(historyTotals.totalValue)}
                </div>
              </div>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-4 py-3">
                <div className="text-[11px] text-slate-400">
                  Unidades Lançadas no Estoque
                </div>
                <div className="text-base font-bold font-mono text-orange-400 tabular-nums mt-0.5">
                  +{formatQuantityBr(historyTotals.totalUnits)} un.
                </div>
              </div>
            </div>
          </div>

          {/* Lista de Notas Importadas */}
          {filteredHistoryInvoices.length === 0 ? (
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center space-y-2.5">
              <div className="w-11 h-11 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center mx-auto text-slate-400">
                <Archive className="w-5 h-5" />
              </div>
              <h4 className="text-sm font-bold text-white">
                Nenhuma NF-e de compra encontrada
              </h4>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Importe os arquivos XML das compras dos seus fornecedores na aba
                &ldquo;Importar XML&rdquo; para abastecer o estoque e montar o
                pacote mensal do contador automaticamente.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredHistoryInvoices.map((inv) => {
                const isExpanded = expandedInvoiceId === inv.id;
                const isConfirmingDelete = confirmDeleteId === inv.id;
                return (
                  <div
                    key={inv.id}
                    data-testid={`purchase-history-card-${inv.invoiceNumber}`}
                    className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden"
                  >
                    <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedInvoiceId(isExpanded ? null : inv.id)
                        }
                        className="flex-1 min-w-[240px] text-left flex items-start gap-3 cursor-pointer"
                      >
                        <div className="mt-0.5 text-slate-400 shrink-0">
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                            <span className="font-mono text-xs font-bold text-orange-400 tabular-nums">
                              NF-e {inv.invoiceNumber}/{inv.series}
                            </span>
                            <span className="text-xs font-semibold text-white truncate">
                              {inv.supplierName}
                            </span>
                            {inv.supplierCnpj && (
                              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                {inv.supplierCnpj}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono tabular-nums flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            <span>Emissão: {formatDateBr(inv.issueDate)}</span>
                            <span>
                              {inv.itemsCount}{' '}
                              {inv.itemsCount === 1 ? 'item' : 'itens'}
                            </span>
                            <span className="text-emerald-400">
                              +{formatQuantityBr(inv.totalStockAdded)} un. no estoque
                            </span>
                            {(inv.entryCfop || inv.entryOperationNatureDescription) && (
                              <span className="text-sky-300">
                                {inv.entryCfop ? `CFOP Ent. ${inv.entryCfop}` : ''}
                                {inv.entryCfop && inv.entryOperationNatureDescription
                                  ? ' · '
                                  : ''}
                                {inv.entryOperationNatureDescription || ''}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-3">
                        <div className="text-right font-mono tabular-nums">
                          <div className="text-sm font-bold text-white">
                            {formatCurrencyBRL(inv.totalAmount)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Importada em {formatDateBr(inv.importedAt)}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {inv.rawXml && (
                            <button
                              type="button"
                              onClick={() => handleDownloadSingleXml(inv)}
                              title="Baixar arquivo XML original"
                              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5 text-sky-400" />
                              <span>XML</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (isConfirmingDelete) {
                                setConfirmDeleteId(null);
                              } else {
                                setConfirmDeleteId(inv.id);
                                setReverseStockOnDelete(inv.totalStockAdded > 0);
                              }
                            }}
                            aria-label={`Remover registro da NF-e ${inv.invoiceNumber}`}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/30 text-rose-300 hover:text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {isConfirmingDelete && (
                      <div className="px-4 py-3 bg-rose-950/50 border-t border-rose-500/30 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-100">
                        <div className="space-y-1.5">
                          <p>
                            Remover esta NF-e cancela as contas a pagar
                            vinculadas no Financeiro e libera o XML para nova
                            importação.
                          </p>
                          {inv.totalStockAdded > 0 && (
                            <label className="inline-flex items-center gap-2 text-rose-50 font-semibold cursor-pointer">
                              <input
                                type="checkbox"
                                data-testid={`reverse-stock-checkbox-${inv.invoiceNumber}`}
                                checked={reverseStockOnDelete}
                                onChange={(e) =>
                                  setReverseStockOnDelete(e.target.checked)
                                }
                                className="w-4 h-4 rounded accent-orange-500 cursor-pointer"
                              />
                              <span>
                                Estornar automaticamente +
                                {formatQuantityBr(inv.totalStockAdded)} un.
                                lançadas no estoque por esta NF-e
                              </span>
                            </label>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={deletingInvoiceId === inv.id}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:text-white cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            data-testid={`confirm-delete-nfe-${inv.invoiceNumber}`}
                            disabled={deletingInvoiceId === inv.id}
                            onClick={() =>
                              void handleConfirmDeleteHistory(
                                inv.id,
                                inv.totalStockAdded > 0 && reverseStockOnDelete
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {deletingInvoiceId === inv.id && (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            )}
                            <span>
                              {inv.totalStockAdded > 0 && reverseStockOnDelete
                                ? 'Remover e Estornar Estoque'
                                : 'Confirmar Remoção'}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}

                    {isExpanded && (
                      <div className="border-t border-slate-800 bg-[#0D131F] p-4 space-y-3">
                        <div className="text-[11px] font-mono text-slate-400 break-all">
                          Chave de Acesso:{' '}
                          <span className="text-slate-200">
                            {formatNfeAccessKey(inv.accessKey)}
                          </span>
                        </div>
                        {inv.installments && inv.installments.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                            <span className="text-slate-400 font-sans">
                              Parcelas do XML ({inv.installments.length}x):
                            </span>
                            {inv.installments.map((dup, idx) => (
                              <span
                                key={`${inv.id}-dup-${idx}`}
                                className="bg-[#0B0F17] border border-slate-800 rounded px-2 py-0.5 text-slate-200 tabular-nums"
                              >
                                {formatDateBr(dup.dueDate)} ·{' '}
                                <span className="text-emerald-400">
                                  {formatCurrencyBRL(dup.amount)}
                                </span>
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-slate-800 text-slate-400">
                                <th className="py-2 pr-3">#</th>
                                <th className="py-2 pr-3">Peça / XML</th>
                                <th className="py-2 pr-3">NCM / CFOP</th>
                                <th className="py-2 pr-3">Entrada</th>
                                <th className="py-2 pr-3">Custo Real</th>
                                <th className="py-2">Destino</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/70">
                              {inv.items.map((it) => (
                                <tr key={`${inv.id}-${it.itemNumber}`}>
                                  <td className="py-2 pr-3 font-mono text-slate-500 tabular-nums">
                                    {it.itemNumber}
                                  </td>
                                  <td className="py-2 pr-3">
                                    <div className="text-slate-100 font-medium">
                                      {it.name}
                                    </div>
                                    <div className="text-[11px] font-mono text-slate-500">
                                      Cód. Forn.: {it.supplierCode}
                                    </div>
                                  </td>
                                  <td className="py-2 pr-3 font-mono text-[11px] text-slate-300 tabular-nums whitespace-nowrap">
                                    {it.ncm ? formatNcmCode(it.ncm) : '—'}
                                    {it.cest ? ` · CEST ${formatCestCode(it.cest)}` : ''}
                                    {it.cfop
                                      ? ` · ${it.cfop}${it.entryCfop && it.entryCfop !== it.cfop ? `→${it.entryCfop}` : ''}`
                                      : ''}
                                  </td>
                                  <td className="py-2 pr-3 font-mono tabular-nums whitespace-nowrap text-emerald-400">
                                    {it.action === 'ignore'
                                      ? '0 un.'
                                      : `+${it.stockAdded} un.`}
                                  </td>
                                  <td className="py-2 pr-3 font-mono tabular-nums whitespace-nowrap text-slate-200">
                                    {formatCurrencyBRL(it.effectiveUnitCost)}
                                  </td>
                                  <td className="py-2 whitespace-nowrap">
                                    {it.action === 'link_existing' && (
                                      <span className="text-emerald-400 font-medium">
                                        Vinculada ({it.productSku || it.productId})
                                      </span>
                                    )}
                                    {it.action === 'create_new' && (
                                      <span className="text-orange-300 font-medium">
                                        Nova Peça ({it.productSku || it.productId})
                                      </span>
                                    )}
                                    {it.action === 'ignore' && (
                                      <span className="text-slate-500">
                                        Ignorada
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ====================================================================
          ABA 2: NF-es RECEBIDAS CONTRA O CNPJ (DISTDF-E · FOCUS NFE)
         ==================================================================== */}
      {subTab === 'received' && (
        <DistDfeReceivedNotesPanel
          purchaseInvoices={purchaseInvoices}
          onLoadXmlForImport={handleLoadXmlFromDistDfe}
        />
      )}

      {/* ====================================================================
          ABA 4: REPOSIÇÃO AUTOMÁTICA & PEDIDOS DE COMPRA POR FORNECEDOR
         ==================================================================== */}
      {subTab === 'replenishment' && (
        <PurchaseReplenishmentPanel
          products={products}
          orders={orders}
          serviceOrders={serviceOrders}
          purchaseInvoices={purchaseInvoices}
          supplierLinks={supplierLinks}
          suppliers={suppliers}
          companyProfile={companyProfile}
        />
      )}
    </div>
  );
};
