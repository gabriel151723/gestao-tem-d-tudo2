import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Copy,
  Check,
  Calculator,
  MessageSquare,
  Phone,
  ExternalLink,
  PackageCheck,
  Plus,
  Trash2,
  Link2,
  AlertTriangle,
  RefreshCw,
  FileCheck2,
  Loader2,
  CheckCircle2,
  History,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Clock,
} from 'lucide-react';
import {
  Order,
  OrderItem,
  Product,
  CanonicalQuoteRecord,
  CANONICAL_STATUS_METADATA,
  getEffectiveCanonicalStatus,
  formatCurrencyBRL,
  generateWhatsAppQuoteMessage,
  parseSolicitacaoItems,
} from '../erp/erpLogic';
import {
  buildCommercialProposalSummary,
  buildValidatedWhatsAppLink,
  calculateProposalFinancials,
  ensureQuoteLineId,
  generateQuoteLineId,
  parseStrictFiniteNumber,
  validateBrazilianWhatsAppPhone,
  type CommercialProposalSummaryView,
} from '../erp/pricingAndWhatsApp';
import type {
  ActiveDraftState,
  ConcurrencyConflictInfo,
} from '../erp/canonicalSyncEngine';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

interface QuotePricingModalProps {
  order: Order | null;
  catalogProducts?: Product[];
  remoteConflict?: ConcurrencyConflictInfo | null;
  isSaving?: boolean;
  saveError?: string | null;
  reloadNonce?: number;
  onDraftStateChange?: (draft: ActiveDraftState | null) => void;
  onReloadLatestVersion?: (latestRecord: CanonicalQuoteRecord) => void;
  onDismissConflict?: () => void;
  onClose: () => void;
  onSaveCanonicalProposal?: (params: {
    canonicalId: string;
    expectedVersion: number;
    targetStatus:
      | 'proposta_preparada'
      | 'proposta_disponibilizada'
      | 'proposta_enviada_confirmada';
    items: OrderItem[];
    discountPercent: number;
    freightCost: number;
    paymentTerms: string;
    deliveryLeadTime: string;
    notes?: string;
  }) => Promise<{ ok: boolean; errorMessage?: string; savedRecord?: CanonicalQuoteRecord }>;
  onSaveQuoteAndReply: (
    orderId: string,
    updatedPrices: Record<string, number>,
    discountPercent: number,
    freightCost: number,
    paymentTerms: string,
    deliveryLeadTime: string,
    updatedItems?: OrderItem[]
  ) => void;
}

export const QuotePricingModal: React.FC<QuotePricingModalProps> = ({
  order,
  catalogProducts = [],
  remoteConflict = null,
  isSaving = false,
  saveError = null,
  reloadNonce = 0,
  onDraftStateChange,
  onReloadLatestVersion,
  onDismissConflict,
  onClose,
  onSaveCanonicalProposal,
  onSaveQuoteAndReply,
}) => {
  const [editableItems, setEditableItems] = useState<OrderItem[]>([]);
  // Todos os mapas de edição são indexados EXCLUSIVAMENTE por `lineId` (zero colisão por SKU)
  const [priceInputsByLine, setPriceInputsByLine] = useState<Record<string, string>>({});
  const [costInputsByLine, setCostInputsByLine] = useState<Record<string, string>>({});
  const [qtyInputsByLine, setQtyInputsByLine] = useState<Record<string, string>>({});

  const [discountInput, setDiscountInput] = useState<string>('');
  const [freightInput, setFreightInput] = useState<string>('');
  const [paymentTerms, setPaymentTerms] = useState<string>(
    'PIX à vista ou Faturamento mediante cadastro'
  );
  const [deliveryLeadTime, setDeliveryLeadTime] = useState<string>(
    'Pronta entrega — Envio imediato após confirmação'
  );
  const [sellerNote, setSellerNote] = useState<string>('');
  const [selectedExtraProductId, setSelectedExtraProductId] = useState<string>('');
  const [extraProductQty, setExtraProductQty] = useState<number>(1);

  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [whatsappOpenedLocally, setWhatsappOpenedLocally] = useState<boolean>(false);
  const [postSaveSummary, setPostSaveSummary] =
    useState<CommercialProposalSummaryView | null>(null);
  const [showVersionHistory, setShowVersionHistory] = useState<boolean>(false);

  const [baseVersion, setBaseVersion] = useState<number>(1);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const modalDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(order),
    onClose,
    disableEscape: isSaving,
  });

  const canonicalId = order
    ? order.canonicalId ||
      order.solicitacaoId ||
      order.id.replace(/^ord-from-/, '')
    : '';

  // Inicializa o formulário SOMENTE quando o ID do pedido muda ou o operador solicita recarga explícita
  useEffect(() => {
    if (!order) {
      onDraftStateChange?.(null);
      return;
    }

    const rawItems: OrderItem[] =
      order.items.length === 1 && order.items[0].name.includes('|')
        ? parseSolicitacaoItems(order.items[0].name, undefined, 0)
        : order.items;

    // Preserva o SKU real de cada linha (mesmo se repetido) e garante `lineId` único e estável
    const seenLineIds = new Set<string>();
    const baseItems: OrderItem[] = rawItems.map((item, idx) => {
      let lineId = ensureQuoteLineId(item.lineId, idx);
      if (seenLineIds.has(lineId)) {
        lineId = generateQuoteLineId(idx);
      }
      seenLineIds.add(lineId);
      return {
        ...item,
        lineId,
      };
    });

    setEditableItems(baseItems);

    const initPriceInputs: Record<string, string> = {};
    const initCostInputs: Record<string, string> = {};
    const initQtyInputs: Record<string, string> = {};

    for (const item of baseItems) {
      const lid = item.lineId!;
      const priceVal = Number(item.unitPrice ?? 0);
      initPriceInputs[lid] =
        Number.isFinite(priceVal) && priceVal > 0 ? String(priceVal) : '';

      const linkedProd = catalogProducts.find(
        (p) =>
          p.id === item.catalogProductId ||
          (item.catalogSku && p.sku === item.catalogSku)
      );
      const costVal = Number(item.unitCost ?? linkedProd?.costPrice ?? 0);
      initCostInputs[lid] =
        Number.isFinite(costVal) && costVal > 0 ? String(costVal) : '';

      initQtyInputs[lid] = String(Math.max(1, Math.floor(Number(item.quantity) || 1)));
    }

    setPriceInputsByLine(initPriceInputs);
    setCostInputsByLine(initCostInputs);
    setQtyInputsByLine(initQtyInputs);

    const initDiscount = Number(order.discountPercent ?? 0) || 0;
    setDiscountInput(initDiscount > 0 ? String(initDiscount) : '');

    const initFreight = Number(order.freightCost ?? 0) || 0;
    setFreightInput(initFreight > 0 ? String(initFreight) : '');

    setPaymentTerms(
      order.paymentTerms || 'PIX à vista ou Faturamento mediante cadastro'
    );
    setDeliveryLeadTime(
      order.deliveryLeadTime ||
        'Pronta entrega — Envio imediato após confirmação'
    );
    setSellerNote(order.notes || '');
    setSelectedExtraProductId('');
    setExtraProductQty(1);
    setActionFeedback(null);
    setWhatsappOpenedLocally(false);
    setPostSaveSummary(null);
    setLocalError(null);

    const nextBaseVersion = Math.max(1, Number(order.version ?? 1) || 1);
    setBaseVersion(nextBaseVersion);
    setHasUnsavedChanges(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.id, reloadNonce]);

  useEffect(() => {
    if (!order || !canonicalId) {
      onDraftStateChange?.(null);
      return;
    }
    onDraftStateChange?.({
      canonicalId,
      baseVersion,
      hasUnsavedChanges,
    });
  }, [order, canonicalId, baseVersion, hasUnsavedChanges, onDraftStateChange]);

  // Calcula o resumo financeiro completo em centavos inteiros (com validação estrita)
  const pricedInputs = useMemo(() => {
    return editableItems.map((it, idx) => {
      const lineId = ensureQuoteLineId(it.lineId, idx);
      const rawPrice = priceInputsByLine[lineId] ?? '';
      const rawCost = costInputsByLine[lineId] ?? '';
      const rawQty = qtyInputsByLine[lineId] ?? String(it.quantity ?? 1);
      const parsedPrice = parseStrictFiniteNumber(rawPrice);
      const parsedCost = parseStrictFiniteNumber(rawCost);
      const parsedQty = parseStrictFiniteNumber(rawQty);

      return {
        lineId,
        sku: it.sku,
        name: it.name,
        quantity: parsedQty === null ? Number.NaN : parsedQty,
        unitPrice: parsedPrice === null ? Number.NaN : parsedPrice,
        unitCost: parsedCost === null ? Number.NaN : parsedCost,
        madeToOrder: Boolean(it.madeToOrder),
        catalogProductId: it.catalogProductId,
        catalogSku: it.catalogSku,
      };
    });
  }, [editableItems, priceInputsByLine, costInputsByLine, qtyInputsByLine]);

  const financials = useMemo(() => {
    const parsedDiscount =
      discountInput.trim() === ''
        ? 0
        : (parseStrictFiniteNumber(discountInput) ?? Number.NaN);
    const parsedFreight =
      freightInput.trim() === ''
        ? 0
        : (parseStrictFiniteNumber(freightInput) ?? Number.NaN);

    return calculateProposalFinancials(
      pricedInputs,
      parsedDiscount,
      parsedFreight
    );
  }, [pricedInputs, discountInput, freightInput]);

  if (!order) return null;

  const phoneValidation = validateBrazilianWhatsAppPhone(order.customerPhone);

  // Constrói itens limpos por lineId para preview e salvamento
  const itemsWithUpdatedValues: OrderItem[] = editableItems.map((it, idx) => {
    const lineId = ensureQuoteLineId(it.lineId, idx);
    const computedLine = financials.lines.find((l) => l.lineId === lineId);
    return {
      ...it,
      lineId,
      quantity: computedLine ? Math.max(1, computedLine.quantity) : Math.max(1, it.quantity),
      unitPrice: computedLine ? computedLine.unitPrice : 0,
      ...(computedLine && computedLine.unitCost > 0
        ? { unitCost: computedLine.unitCost }
        : { unitCost: undefined }),
      madeToOrder: Boolean(it.madeToOrder),
    };
  });

  const unitPriceMapByLineId: Record<string, number> = {};
  for (const line of financials.lines) {
    unitPriceMapByLineId[line.lineId] = line.unitPrice;
  }

  const normalizedOrder: Order = {
    ...order,
    items: itemsWithUpdatedValues,
    itemsCount: itemsWithUpdatedValues.reduce(
      (acc, it) => acc + Math.max(1, it.quantity || 1),
      0
    ),
  };

  const whatsappMessage = generateWhatsAppQuoteMessage(
    normalizedOrder,
    unitPriceMapByLineId,
    {
      discountPercent: financials.discountPercent,
      freightCost: financials.freightCost,
      paymentTerms,
      deliveryLeadTime,
      sellerNote,
    }
  );

  const validatedWaLink = buildValidatedWhatsAppLink(
    order.customerPhone,
    whatsappMessage
  );

  const currentStatus = getEffectiveCanonicalStatus(order);
  const proposalVersions = order.proposalVersions || [];

  const handlePriceInputChange = (lineId: string, rawVal: string) => {
    setHasUnsavedChanges(true);
    setLocalError(null);
    setPriceInputsByLine((prev) => ({ ...prev, [lineId]: rawVal }));
  };

  const handleCostInputChange = (lineId: string, rawVal: string) => {
    setHasUnsavedChanges(true);
    setLocalError(null);
    setCostInputsByLine((prev) => ({ ...prev, [lineId]: rawVal }));
  };

  const handleQuantityInputChange = (lineId: string, rawVal: string) => {
    setHasUnsavedChanges(true);
    setLocalError(null);
    setQtyInputsByLine((prev) => ({ ...prev, [lineId]: rawVal }));
    const parsed = parseStrictFiniteNumber(rawVal);
    if (parsed !== null && Number.isInteger(parsed) && parsed >= 1) {
      setEditableItems((prev) =>
        prev.map((item) =>
          item.lineId === lineId ? { ...item, quantity: parsed } : item
        )
      );
    }
  };

  const handleToggleMadeToOrder = (lineId: string, checked: boolean) => {
    setHasUnsavedChanges(true);
    setEditableItems((prev) =>
      prev.map((item) =>
        item.lineId === lineId ? { ...item, madeToOrder: checked } : item
      )
    );
  };

  const handleLinkCatalogProductToRow = (lineId: string, productId: string) => {
    setHasUnsavedChanges(true);
    if (!productId) {
      setEditableItems((prev) =>
        prev.map((item) =>
          item.lineId === lineId
            ? {
                ...item,
                catalogProductId: undefined,
                catalogSku: undefined,
              }
            : item
        )
      );
      return;
    }

    const found = catalogProducts.find((p) => p.id === productId);
    if (!found) return;

    setEditableItems((prev) =>
      prev.map((item) =>
        item.lineId === lineId
          ? {
              ...item,
              catalogProductId: found.id,
              catalogSku: found.sku,
              madeToOrder: found.madeToOrder ? true : item.madeToOrder,
            }
          : item
      )
    );

    if (
      (!priceInputsByLine[lineId] || Number(priceInputsByLine[lineId]) === 0) &&
      typeof found.referencePrice === 'number' &&
      found.referencePrice > 0
    ) {
      setPriceInputsByLine((prev) => ({
        ...prev,
        [lineId]: String(found.referencePrice!),
      }));
    }

    if (
      (!costInputsByLine[lineId] || Number(costInputsByLine[lineId]) === 0) &&
      typeof found.costPrice === 'number' &&
      found.costPrice > 0
    ) {
      setCostInputsByLine((prev) => ({
        ...prev,
        [lineId]: String(found.costPrice!),
      }));
    }
  };

  const handleAddCatalogProductAsExtraItem = () => {
    if (!selectedExtraProductId) return;
    const found = catalogProducts.find((p) => p.id === selectedExtraProductId);
    if (!found) return;

    setHasUnsavedChanges(true);
    const safeQty = Math.max(1, Math.floor(Number(extraProductQty) || 1));
    const newLineId = generateQuoteLineId(editableItems.length);
    const defaultPrice =
      typeof found.referencePrice === 'number' && found.referencePrice > 0
        ? found.referencePrice
        : 0;
    const defaultCost =
      typeof found.costPrice === 'number' && found.costPrice > 0
        ? found.costPrice
        : 0;

    // Preserva o SKU real da peça (mesmo que já exista outra linha com o mesmo SKU!)
    const newItem: OrderItem = {
      lineId: newLineId,
      sku: found.sku,
      name: found.name,
      quantity: safeQty,
      unitPrice: defaultPrice,
      ...(defaultCost > 0 ? { unitCost: defaultCost } : {}),
      ...(found.madeToOrder ? { madeToOrder: true } : {}),
      catalogProductId: found.id,
      catalogSku: found.sku,
    };

    setEditableItems((prev) => [...prev, newItem]);
    setPriceInputsByLine((prev) => ({
      ...prev,
      [newLineId]: defaultPrice > 0 ? String(defaultPrice) : '',
    }));
    setCostInputsByLine((prev) => ({
      ...prev,
      [newLineId]: defaultCost > 0 ? String(defaultCost) : '',
    }));
    setQtyInputsByLine((prev) => ({
      ...prev,
      [newLineId]: String(safeQty),
    }));
    setSelectedExtraProductId('');
    setExtraProductQty(1);
  };

  const handleRemoveItemRow = (lineId: string) => {
    if (editableItems.length <= 1) return;
    setHasUnsavedChanges(true);
    setEditableItems((prev) => prev.filter((it) => it.lineId !== lineId));
  };

  // AÇÃO 2 (ISOLADA): Copiar proposta para área de transferência — NÃO altera status nem marca como enviada!
  const handleCopyProposalOnly = async () => {
    setLocalError(null);
    try {
      await navigator.clipboard.writeText(whatsappMessage);
    } catch {
      const textarea = document.getElementById(
        'whatsapp-quote-textarea'
      ) as HTMLTextAreaElement | null;
      if (textarea) {
        textarea.select();
        document.execCommand('copy');
      }
    }
    setActionFeedback(
      'Texto da proposta copiado. O status do orçamento NÃO foi alterado (copiar não confirma envio).'
    );
  };

  // AÇÃO 3 (ISOLADA): Abrir WhatsApp — NÃO altera status nem marca como enviada!
  const handleOpenWhatsAppOnly = () => {
    setWhatsappOpenedLocally(true);
    setActionFeedback(
      'WhatsApp aberto em nova aba. Após enviar a mensagem ao cliente, clique em "Confirmar envio realizado" para registrar o envio.'
    );
    if (postSaveSummary) {
      setPostSaveSummary(
        buildCommercialProposalSummary({
          proposalVersionNumber: postSaveSummary.proposalVersionNumber,
          savedAt: postSaveSummary.savedAt,
          canonicalStatus: currentStatus,
          statusLabel: postSaveSummary.statusLabel,
          financials,
          paymentTerms,
          deliveryLeadTime,
          customerPhone: order.customerPhone,
          whatsappOpenedLocally: true,
        })
      );
    }
  };

  // AÇÃO 1 (SALVAR PROPOSTA) e AÇÃO 4 (CONFIRMAR ENVIO REALIZADO)
  const persistProposal = async (
    targetStatus: 'proposta_preparada' | 'proposta_enviada_confirmada'
  ) => {
    setLocalError(null);
    if (!financials.valid) {
      setLocalError(financials.errors.join(' '));
      return;
    }

    if (onSaveCanonicalProposal) {
      const res = await onSaveCanonicalProposal({
        canonicalId,
        expectedVersion: baseVersion,
        targetStatus,
        items: itemsWithUpdatedValues,
        discountPercent: financials.discountPercent,
        freightCost: financials.freightCost,
        paymentTerms,
        deliveryLeadTime,
        notes: sellerNote,
      });

      if (!res.ok) {
        setLocalError(
          res.errorMessage || 'Não foi possível salvar a proposta comercial.'
        );
        return;
      }

      const nextProposalVersion =
        res.savedRecord?.proposal.proposalVersionNumber ??
        (proposalVersions.length + 1);
      const savedAt = res.savedRecord?.updatedAt ?? new Date().toISOString();

      setBaseVersion(res.savedRecord?.version ?? baseVersion + 1);
      setHasUnsavedChanges(false);

      const summary = buildCommercialProposalSummary({
        proposalVersionNumber: nextProposalVersion,
        savedAt,
        canonicalStatus: targetStatus,
        statusLabel: CANONICAL_STATUS_METADATA[targetStatus].label,
        financials,
        paymentTerms,
        deliveryLeadTime,
        customerPhone: order.customerPhone,
        whatsappOpenedLocally,
      });
      setPostSaveSummary(summary);

      setActionFeedback(
        targetStatus === 'proposta_enviada_confirmada'
          ? `Envio confirmado pelo operador! Proposta v${nextProposalVersion} registrada como "${CANONICAL_STATUS_METADATA[targetStatus].label}".`
          : `Proposta v${nextProposalVersion} salva como "${CANONICAL_STATUS_METADATA[targetStatus].label}". Envio ainda não confirmado.`
      );
      return;
    }

    onSaveQuoteAndReply(
      order.id,
      unitPriceMapByLineId,
      financials.discountPercent,
      financials.freightCost,
      paymentTerms,
      deliveryLeadTime,
      itemsWithUpdatedValues
    );
    setHasUnsavedChanges(false);
    setActionFeedback(
      targetStatus === 'proposta_enviada_confirmada'
        ? 'Envio confirmado pelo operador e salvo.'
        : 'Proposta salva para revisão.'
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-quote-title"
      data-testid="quote-pricing-modal"
    >
      <div
        ref={modalDialogRef}
        tabIndex={-1}
        className="bg-[#111827] border border-slate-700 rounded-xl max-w-5xl w-full p-4 sm:p-6 space-y-5 my-6 shadow-2xl outline-none"
      >
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-orange-400">
              <Calculator className="w-4 h-4" />
              <span>MESA DE COTAÇÃO COMERCIAL &middot; {order.protocol}</span>
              <span className="text-slate-600">&middot;</span>
              <span className="text-slate-300 tabular-nums">
                Versão v{baseVersion}
              </span>
              <span className="text-slate-600">&middot;</span>
              <span className="text-emerald-400">
                {CANONICAL_STATUS_METADATA[currentStatus].shortLabel}
              </span>
              {order.isSimulation && (
                <>
                  <span className="text-slate-600">&middot;</span>
                  <span className="text-amber-300 font-semibold">
                    Simulação (sem baixa de estoque)
                  </span>
                </>
              )}
              {hasUnsavedChanges && (
                <>
                  <span className="text-slate-600">&middot;</span>
                  <span className="text-amber-400 font-semibold">
                    Rascunho em edição
                  </span>
                </>
              )}
            </div>
            <h3
              id="modal-quote-title"
              className="text-lg font-bold text-white mt-1"
            >
              Precificação Comercial e Proposta — {order.customerName}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Veículo/Máquina:{' '}
              <span className="text-slate-200 font-medium">
                {order.vehicleInfo}
              </span>
              {order.sentConfirmedAt && (
                <>
                  <span className="mx-2 text-slate-600">&middot;</span>
                  <span className="text-emerald-400">
                    Envio confirmado em{' '}
                    {new Date(order.sentConfirmedAt).toLocaleString('pt-BR')} por{' '}
                    {order.sentConfirmedBy || 'operador'}
                  </span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de cotação"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Banner de Conflito de Concorrência */}
        {remoteConflict && (
          <div
            role="alert"
            data-testid="quote-concurrency-conflict-banner"
            className="bg-amber-950/75 border border-amber-500/50 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <p className="font-bold text-amber-100">
                  Conflito de Concorrência Detectado — Sobrescrita Bloqueada
                </p>
                <p className="text-amber-200/90">
                  Outra sessão avançou este orçamento para{' '}
                  <strong className="font-mono text-white">
                    v{remoteConflict.remoteVersion}
                  </strong>{' '}
                  ({CANONICAL_STATUS_METADATA[remoteConflict.remoteStatus].label})
                  enquanto seu rascunho estava na{' '}
                  <strong className="font-mono">
                    v{remoteConflict.expectedVersion}
                  </strong>
                  .
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onReloadLatestVersion && (
                <button
                  type="button"
                  data-testid="reload-latest-version-btn"
                  onClick={() =>
                    onReloadLatestVersion(remoteConflict.remoteRecord)
                  }
                  className="px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Recarregar v{remoteConflict.remoteVersion}</span>
                </button>
              )}
              {onDismissConflict && (
                <button
                  type="button"
                  onClick={onDismissConflict}
                  className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  Manter Rascunho
                </button>
              )}
            </div>
          </div>
        )}

        {/* Erros de validação ou persistência */}
        {(saveError || localError || !financials.valid) && (
          <div
            role="alert"
            data-testid="quote-validation-error-banner"
            className="bg-rose-950/75 border border-rose-500/40 rounded-xl px-4 py-3 text-xs text-rose-100 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>
              {saveError || localError || financials.errors.join(' ')}
            </span>
          </div>
        )}

        {/* Alerta de Prejuízo / Margem Negativa (não bloqueia, mas exige ciência) */}
        {financials.valid && financials.isBelowCost && (
          <div
            role="alert"
            data-testid="quote-below-cost-alert"
            className="bg-amber-950/70 border border-amber-500/50 rounded-xl px-4 py-3 text-xs text-amber-100 flex items-start gap-2.5"
          >
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <strong className="text-amber-200">
                Alerta de Prejuízo na Precificação:
              </strong>{' '}
              A receita líquida das peças ({formatCurrencyBRL(financials.netItemsTotal)}) está{' '}
              <strong className="font-mono text-rose-300 tabular-nums">
                {formatCurrencyBRL(Math.abs(financials.grossProfit))} abaixo
              </strong>{' '}
              do custo interno informado ({formatCurrencyBRL(financials.internalCostTotal)}). Margem
              efetiva:{' '}
              <strong className="font-mono text-rose-300 tabular-nums">
                {financials.effectiveMarginPercent.toFixed(2)}%
              </strong>
              . Revise o desconto ou preço unitário antes de enviar.
            </div>
          </div>
        )}

        {/* Barra de Validação Estrita de Telefone Brasileiro */}
        <div
          className={`rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border ${
            phoneValidation.valid
              ? 'bg-emerald-950/35 border-emerald-500/30'
              : 'bg-rose-950/45 border-rose-500/40'
          }`}
          data-testid="detected-whatsapp-contact-bar"
        >
          <div className="flex items-center gap-3">
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                phoneValidation.valid
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                  : 'bg-rose-500/15 border-rose-500/40 text-rose-400'
              }`}
            >
              <Phone className="w-4 h-4" />
            </div>
            <div>
              <span
                className={`text-[11px] font-semibold block ${
                  phoneValidation.valid ? 'text-emerald-300/90' : 'text-rose-300'
                }`}
              >
                {phoneValidation.valid
                  ? 'Telefone Brasileiro Validado para WhatsApp'
                  : 'WhatsApp Bloqueado — Telefone Inválido ou Ausente'}
              </span>
              <div className="flex flex-wrap items-center gap-2 mt-0.5">
                {phoneValidation.valid ? (
                  <>
                    <span
                      className="text-sm font-mono font-bold text-white tabular-nums"
                      data-testid="detected-whatsapp-number"
                    >
                      {phoneValidation.formattedDisplay} (+{phoneValidation.e164Digits})
                    </span>
                    <span className="text-slate-600">&middot;</span>
                    <span className="text-xs text-slate-300">
                      {phoneValidation.lineType === 'mobile' ? 'Celular' : 'Fixo'}
                    </span>
                  </>
                ) : (
                  <span
                    className="text-xs text-rose-200"
                    data-testid="invalid-whatsapp-warning"
                  >
                    {phoneValidation.errorMessage} (Valor recebido:{' '}
                    <code className="font-mono">
                      {order.customerPhone || 'vazio'}
                    </code>
                    )
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="text-[11px] text-slate-400 shrink-0">
            Abrir WhatsApp ou copiar texto <strong>não</strong> altera o status do pedido.
          </div>
        </div>

        {/* 1. Precificação por Linha (Indexada por lineId — Zero Colisão por SKU) */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-slate-300">
              1. Linhas do Orçamento ({editableItems.length}{' '}
              {editableItems.length === 1 ? 'linha' : 'linhas'} &middot; cálculo em centavos inteiros):
            </h4>
            <span className="text-[11px] text-slate-400">
              Itens marcados como &ldquo;Sob Encomenda&rdquo; concluem sem baixar estoque físico
            </span>
          </div>

          <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
            {editableItems.map((item, idx) => {
              const lineId = ensureQuoteLineId(item.lineId, idx);
              const computedLine = financials.lines.find((l) => l.lineId === lineId);
              const rowErrors = financials.lineErrors[lineId] || [];

              const linkedProduct = catalogProducts.find(
                (p) =>
                  p.id === item.catalogProductId ||
                  (item.catalogSku && p.sku === item.catalogSku)
              );

              const effectiveMadeToOrder =
                Boolean(item.madeToOrder) || Boolean(linkedProduct?.madeToOrder);

              const insufficientPreview =
                !effectiveMadeToOrder &&
                linkedProduct &&
                !linkedProduct.demo &&
                (computedLine?.quantity ?? item.quantity) > linkedProduct.stock;

              return (
                <div
                  key={lineId}
                  data-testid={`quote-item-row-${idx + 1}`}
                  className={`bg-[#0B0F17] border rounded-lg p-3.5 space-y-2.5 ${
                    rowErrors.length > 0
                      ? 'border-rose-500/60'
                      : computedLine?.isLineBelowCost
                        ? 'border-amber-500/50'
                        : 'border-slate-800'
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                        <span className="text-slate-500">#{idx + 1}</span>
                        <span className="font-bold text-orange-400">
                          {item.catalogSku || item.sku}
                        </span>
                        {linkedProduct && (
                          <span
                            className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                              effectiveMadeToOrder
                                ? 'text-cyan-400'
                                : insufficientPreview
                                  ? 'text-rose-400'
                                  : 'text-emerald-400'
                            }`}
                          >
                            <PackageCheck className="w-3.5 h-3.5" />
                            <span>
                              {effectiveMadeToOrder
                                ? 'Sob Encomenda (sem baixa física)'
                                : `Estoque: ${linkedProduct.stock} un. disp.`}
                            </span>
                          </span>
                        )}
                        {insufficientPreview && (
                          <span className="text-[11px] text-rose-400 font-semibold">
                            Saldo insuficiente para venda imediata
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-medium text-white mt-0.5">
                        {item.name}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-end gap-2.5 shrink-0">
                      <div className="w-20">
                        <label
                          htmlFor={`qty-${lineId}`}
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Qtd
                        </label>
                        <input
                          id={`qty-${lineId}`}
                          data-testid={`modal-qty-${lineId}`}
                          type="number"
                          min="1"
                          step="1"
                          value={qtyInputsByLine[lineId] ?? String(item.quantity)}
                          onChange={(e) =>
                            handleQuantityInputChange(lineId, e.target.value)
                          }
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1.5 text-sm font-mono text-white outline-none tabular-nums"
                        />
                      </div>

                      <div className="w-32">
                        <label
                          htmlFor={`unit-cost-${lineId}`}
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Custo Int. (R$)
                        </label>
                        <input
                          id={`unit-cost-${lineId}`}
                          data-testid={`modal-unit-cost-${lineId}`}
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="0,00"
                          value={costInputsByLine[lineId] ?? ''}
                          onChange={(e) =>
                            handleCostInputChange(lineId, e.target.value)
                          }
                          className="w-full bg-[#111827] border border-slate-700 focus:border-cyan-500 rounded-md px-2.5 py-1.5 text-sm font-mono text-slate-200 outline-none tabular-nums"
                        />
                      </div>

                      <div className="w-32">
                        <label
                          htmlFor={`unit-price-${lineId}`}
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Venda Unit. (R$)
                        </label>
                        <input
                          id={`unit-price-${lineId}`}
                          data-testid={`modal-unit-price-${lineId}`}
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="0,00"
                          value={priceInputsByLine[lineId] ?? ''}
                          onChange={(e) =>
                            handlePriceInputChange(lineId, e.target.value)
                          }
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2.5 py-1.5 text-sm font-mono text-white outline-none tabular-nums"
                        />
                      </div>

                      <div className="text-right min-w-[105px]">
                        <span className="block text-[11px] text-slate-400">
                          Subtotal Linha
                        </span>
                        <span className="text-sm font-mono font-bold text-emerald-400 tabular-nums">
                          {formatCurrencyBRL(computedLine?.lineSubtotal ?? 0)}
                        </span>
                        {computedLine && computedLine.lineCost > 0 && (
                          <span
                            className={`block text-[10px] font-mono tabular-nums ${
                              computedLine.isLineBelowCost
                                ? 'text-rose-400 font-semibold'
                                : 'text-slate-400'
                            }`}
                          >
                            Lucro:{' '}
                            {formatCurrencyBRL(
                              computedLine.lineProfitBeforeDiscount
                            )}
                          </span>
                        )}
                      </div>

                      {editableItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveItemRow(lineId)}
                          title="Remover linha da proposta"
                          aria-label={`Remover linha ${item.name}`}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Vínculo ao Catálogo + Checkbox Sob Encomenda */}
                  <div className="pt-2 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          data-testid={`modal-mto-${lineId}`}
                          checked={Boolean(item.madeToOrder)}
                          onChange={(e) =>
                            handleToggleMadeToOrder(lineId, e.target.checked)
                          }
                          className="rounded border-slate-600 bg-[#111827] text-orange-500 focus:ring-orange-500"
                        />
                        <span>Sob Encomenda (não baixa estoque)</span>
                      </label>
                    </div>

                    <div className="flex items-center gap-2">
                      <Link2 className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                      <select
                        id={`link-catalog-${lineId}`}
                        data-testid={`link-catalog-select-${idx + 1}`}
                        value={item.catalogProductId || ''}
                        onChange={(e) =>
                          handleLinkCatalogProductToRow(lineId, e.target.value)
                        }
                        className="bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2.5 py-1 text-xs text-slate-200 outline-none max-w-sm w-full sm:w-auto"
                      >
                        <option value="">
                          {catalogProducts.length === 0
                            ? 'Nenhuma peça no catálogo'
                            : '— Não vinculado ao estoque (avulso) —'}
                        </option>
                        {catalogProducts.map((prod) => (
                          <option key={prod.id} value={prod.id}>
                            [{prod.sku}] {prod.name} —{' '}
                            {prod.madeToOrder
                              ? 'Sob Encomenda'
                              : `Saldo: ${prod.stock} un.`}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {rowErrors.length > 0 && (
                    <p className="text-[11px] text-rose-400 font-medium">
                      {rowErrors.join(' ')}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {/* Adicionar Peça Extra do Catálogo */}
          <div
            className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5 space-y-2"
            data-testid="add-catalog-item-bar"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-orange-400 inline-flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" />
                <span>Incluir Peça do Catálogo (suporta linhas independentes)</span>
              </span>
              <span className="text-[11px] text-slate-400">
                {catalogProducts.length} peça(s) no catálogo
              </span>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <select
                data-testid="add-extra-catalog-select"
                value={selectedExtraProductId}
                onChange={(e) => setSelectedExtraProductId(e.target.value)}
                disabled={catalogProducts.length === 0}
                className="flex-1 bg-[#111827] border border-slate-700 focus:border-orange-500 disabled:opacity-50 rounded-lg px-3 py-2 text-xs text-white outline-none"
              >
                <option value="">
                  {catalogProducts.length === 0
                    ? 'Catálogo vazio — cadastre peças na aba Catálogo & Estoque'
                    : 'Selecione uma peça do catálogo para adicionar linha...'}
                </option>
                {catalogProducts.map((prod) => (
                  <option key={prod.id} value={prod.id}>
                    [{prod.sku}] {prod.name} —{' '}
                    {prod.madeToOrder ? 'Sob Encomenda' : `Saldo: ${prod.stock} un.`}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={extraProductQty}
                  onChange={(e) =>
                    setExtraProductQty(
                      Math.max(1, Math.floor(Number(e.target.value) || 1))
                    )
                  }
                  disabled={!selectedExtraProductId}
                  aria-label="Quantidade da peça do catálogo"
                  className="w-20 bg-[#111827] border border-slate-700 focus:border-orange-500 disabled:opacity-50 rounded-lg px-2.5 py-2 text-xs font-mono text-white outline-none tabular-nums"
                />

                <button
                  type="button"
                  data-testid="add-extra-catalog-btn"
                  onClick={handleAddCatalogProductAsExtraItem}
                  disabled={!selectedExtraProductId}
                  className="px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Incluir Linha</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Desconto, Frete e Condições Comerciais */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-800">
          <div>
            <label
              htmlFor="quote-discount-input"
              className="block text-xs font-medium text-slate-400 mb-1"
            >
              Desconto (0% a 100%)
            </label>
            <input
              id="quote-discount-input"
              data-testid="quote-discount-input"
              type="number"
              min="0"
              max="100"
              step="0.5"
              placeholder="0"
              value={discountInput}
              onChange={(e) => {
                setHasUnsavedChanges(true);
                setDiscountInput(e.target.value);
              }}
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm font-mono text-white outline-none tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor="quote-freight-input"
              className="block text-xs font-medium text-slate-400 mb-1"
            >
              Frete / Envio (R$)
            </label>
            <input
              id="quote-freight-input"
              data-testid="quote-freight-input"
              type="number"
              min="0"
              step="0.01"
              placeholder="0,00"
              value={freightInput}
              onChange={(e) => {
                setHasUnsavedChanges(true);
                setFreightInput(e.target.value);
              }}
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm font-mono text-white outline-none tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor="quote-payment-input"
              className="block text-xs font-medium text-slate-400 mb-1"
            >
              Forma de Pagamento
            </label>
            <input
              id="quote-payment-input"
              type="text"
              value={paymentTerms}
              onChange={(e) => {
                setHasUnsavedChanges(true);
                setPaymentTerms(e.target.value);
              }}
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="quote-leadtime-input"
              className="block text-xs font-medium text-slate-400 mb-1"
            >
              Prazo de Entrega
            </label>
            <input
              id="quote-leadtime-input"
              type="text"
              value={deliveryLeadTime}
              onChange={(e) => {
                setHasUnsavedChanges(true);
                setDeliveryLeadTime(e.target.value);
              }}
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
            />
          </div>
        </div>

        {/* Painel Financeiro Transparente: Custo Interno vs Preço de Venda vs Lucro vs Margem */}
        <div
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5"
          data-testid="quote-financial-breakdown"
        >
          <div>
            <span className="block text-[11px] text-slate-400">Custo Interno</span>
            <span className="text-sm font-mono font-semibold text-slate-200 tabular-nums">
              {formatCurrencyBRL(financials.internalCostTotal)}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-slate-400">Subtotal Peças</span>
            <span className="text-sm font-mono font-semibold text-white tabular-nums">
              {formatCurrencyBRL(financials.itemsSubtotal)}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-slate-400">
              Desconto ({financials.discountPercent}%)
            </span>
            <span className="text-sm font-mono font-semibold text-amber-300 tabular-nums">
              - {formatCurrencyBRL(financials.discountAmount)}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-slate-400">Frete</span>
            <span className="text-sm font-mono font-semibold text-slate-200 tabular-nums">
              {formatCurrencyBRL(financials.freightCost)}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-slate-400">Lucro / Margem</span>
            <span
              className={`text-sm font-mono font-bold tabular-nums ${
                financials.isBelowCost
                  ? 'text-rose-400'
                  : financials.hasAnyCostInformed
                    ? 'text-emerald-400'
                    : 'text-slate-400'
              }`}
            >
              {financials.hasAnyCostInformed
                ? `${formatCurrencyBRL(financials.grossProfit)} (${financials.effectiveMarginPercent.toFixed(1)}%)`
                : 'Informe custo'}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-orange-400 font-semibold">
              Total Final Cliente
            </span>
            <span
              className="text-base font-mono font-bold text-white tabular-nums"
              data-testid="quote-final-total-display"
            >
              {formatCurrencyBRL(financials.finalTotal)}
            </span>
          </div>
        </div>

        {/* Resumo Comercial Pós-Salvamento */}
        {postSaveSummary && (
          <div
            data-testid="post-save-commercial-summary"
            className="bg-slate-900/90 border border-emerald-500/40 rounded-xl p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  Resumo Comercial Salvo — Proposta v
                  {postSaveSummary.proposalVersionNumber} ({postSaveSummary.statusLabel})
                </span>
              </div>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                Salvo em {new Date(postSaveSummary.savedAt).toLocaleString('pt-BR')}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div>
                <span className="text-slate-400 block">Total Final</span>
                <strong className="text-white font-mono text-sm tabular-nums">
                  {formatCurrencyBRL(postSaveSummary.finalTotal)}
                </strong>
              </div>
              <div>
                <span className="text-slate-400 block">Desconto</span>
                <strong className="text-amber-300 font-mono tabular-nums">
                  {postSaveSummary.discountPercent}% (-
                  {formatCurrencyBRL(postSaveSummary.discountAmount)})
                </strong>
              </div>
              <div>
                <span className="text-slate-400 block">Frete</span>
                <strong className="text-slate-200 font-mono tabular-nums">
                  {formatCurrencyBRL(postSaveSummary.freightCost)}
                </strong>
              </div>
              <div>
                <span className="text-slate-400 block">Forma de Pagamento</span>
                <strong className="text-slate-200">
                  {postSaveSummary.paymentTerms}
                </strong>
              </div>
              <div>
                <span className="text-slate-400 block">Prazo</span>
                <strong className="text-slate-200">
                  {postSaveSummary.deliveryLeadTime}
                </strong>
              </div>
            </div>

            <div className="text-xs space-y-1 border-t border-slate-800 pt-2">
              <span className="text-slate-400 font-semibold block">
                Itens e Quantidades:
              </span>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-200 font-mono">
                {postSaveSummary.items.map((it) => (
                  <span key={it.lineId} className="tabular-nums">
                    &bull; {it.name} ({it.quantity} un. &times;{' '}
                    {formatCurrencyBRL(it.unitPrice)} ={' '}
                    {formatCurrencyBRL(it.lineSubtotal)})
                    {it.madeToOrder ? ' [Sob Encomenda]' : ''}
                  </span>
                ))}
              </div>
            </div>

            <div className="bg-[#0B0F17] border border-orange-500/30 rounded-lg px-3 py-2 text-xs text-orange-200 flex items-start gap-2">
              <Clock className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
              <div>
                <strong className="text-orange-400">
                  Próxima ação necessária:
                </strong>{' '}
                {postSaveSummary.nextRequiredAction}
              </div>
            </div>
          </div>
        )}

        {/* 2. Prévia da Mensagem Comercial Formatada */}
        <div className="space-y-2">
          <label
            htmlFor="whatsapp-quote-textarea"
            className="text-xs font-semibold text-emerald-400 inline-flex items-center gap-1.5"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>2. Prévia da Proposta Formatada para o Cliente:</span>
          </label>
          <textarea
            id="whatsapp-quote-textarea"
            data-testid="whatsapp-quote-textarea"
            rows={8}
            readOnly
            value={whatsappMessage}
            className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg p-3.5 text-xs font-mono text-slate-200 leading-relaxed outline-none"
          />
        </div>

        {/* Histórico de Versões da Proposta */}
        {proposalVersions.length > 0 && (
          <div className="border border-slate-800 rounded-xl bg-[#0B0F17] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowVersionHistory((prev) => !prev)}
              className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-900/60 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <History className="w-4 h-4 text-orange-400" />
                <span>
                  Histórico de Versões da Proposta ({proposalVersions.length})
                </span>
              </span>
              {showVersionHistory ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>
            {showVersionHistory && (
              <div className="border-t border-slate-800 divide-y divide-slate-800/70 max-h-44 overflow-y-auto">
                {[...proposalVersions].reverse().map((snap) => (
                  <div
                    key={`${snap.versionNumber}-${snap.savedAt}`}
                    className="px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5">
                      <span className="font-mono font-bold text-orange-400">
                        v{snap.versionNumber}
                      </span>{' '}
                      <span className="text-slate-300">
                        {CANONICAL_STATUS_METADATA[snap.targetStatus]?.shortLabel ??
                          snap.targetStatus}
                      </span>{' '}
                      <span className="text-slate-500">&middot;</span>{' '}
                      <span className="text-slate-400">{snap.savedByEmail}</span>
                    </div>
                    <div className="font-mono text-slate-200 tabular-nums">
                      Total: <strong>{formatCurrencyBRL(snap.finalTotal)}</strong>{' '}
                      &middot; Desc: {snap.discountPercent}% &middot; Frete:{' '}
                      {formatCurrencyBRL(snap.freightCost)} &middot;{' '}
                      <span className="text-slate-400">
                        {new Date(snap.savedAt).toLocaleString('pt-BR')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Feedback de Ação Executada */}
        {actionFeedback && (
          <div
            role="status"
            data-testid="quote-action-feedback"
            className="bg-emerald-950/75 border border-emerald-500/40 rounded-xl px-4 py-3 text-xs text-emerald-100 flex items-center gap-2"
          >
            <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{actionFeedback}</span>
          </div>
        )}

        {/* Rodapé com 4 Ações Estritamente Separadas (Zero Confirmação Falsa de Envio) */}
        <div className="pt-3 border-t border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="text-xs text-slate-400">
            Fluxo seguro: 1) Salve a proposta &rarr; 2) Copie ou abra o WhatsApp
            &rarr; 3) Confirme o envio somente após disparar.
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Fechar
            </button>

            {/* 1. Salvar Proposta */}
            <button
              type="button"
              disabled={isSaving || !financials.valid}
              data-testid="save-prepared-quote-btn"
              onClick={() => persistProposal('proposta_preparada')}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-45 border border-slate-600 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileCheck2 className="w-3.5 h-3.5 text-orange-400" />
              )}
              <span>Salvar proposta</span>
            </button>

            {/* 2. Copiar Proposta (ação puramente local — não marca enviada) */}
            <button
              type="button"
              data-testid="copy-only-quote-btn"
              onClick={handleCopyProposalOnly}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-cyan-400" />
              <span>Copiar proposta</span>
            </button>

            {/* 3. Abrir WhatsApp (somente com telefone BR válido — não marca enviada) */}
            {validatedWaLink.ok && validatedWaLink.url ? (
              <a
                href={validatedWaLink.url}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="open-whatsapp-only-btn"
                onClick={handleOpenWhatsAppOnly}
                className="px-3.5 py-2 rounded-lg bg-emerald-700/80 hover:bg-emerald-600 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                <span>Abrir WhatsApp</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-80" />
              </a>
            ) : (
              <button
                type="button"
                disabled
                data-testid="open-whatsapp-disabled-btn"
                title={phoneValidation.errorMessage}
                className="px-3.5 py-2 rounded-lg bg-slate-800/60 border border-rose-500/30 text-slate-500 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-not-allowed"
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                <span>Abrir WhatsApp (tel. inválido)</span>
              </button>
            )}

            {/* 4. Confirmar envio realizado (única ação que marca proposta_enviada_confirmada) */}
            <button
              type="button"
              disabled={isSaving || !financials.valid}
              data-testid="confirm-whatsapp-sent-btn"
              onClick={() => persistProposal('proposta_enviada_confirmada')}
              className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-45 text-slate-950 text-xs font-bold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span>Confirmar envio realizado</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
