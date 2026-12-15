import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Copy,
  Check,
  Calculator,
  MessageSquare,
  Phone,
  ExternalLink,
  PackageCheck,
  Package,
  Plus,
  Minus,
  Trash2,
  Link2,
  AlertTriangle,
  RefreshCw,
  RotateCcw,
  FileCheck2,
  Loader2,
  CheckCircle2,
  History,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Clock,
  Wrench,
  FileDown,
  Receipt,
  Truck,
  SlidersHorizontal,
  Download,
  Upload,
} from 'lucide-react';
import { getNextAdhocItemCode } from '../erp/canonicalContract';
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
  MIN_LINE_QUANTITY,
  parseStrictFiniteNumber,
  roundQuantity,
  validateBrazilianWhatsAppPhone,
  type CommercialProposalSummaryView,
} from '../erp/pricingAndWhatsApp';
import {
  formatDecimalForEdit,
  parseFlexibleQuantity,
  sanitizeDecimalInputDraft,
} from '../erp/numericInputUtils';
import {
  matchQuoteItemToCatalogStock,
  type StockMatchCandidate,
} from '../erp/quoteStockMatcher';
import { StockLinkCombobox } from './StockLinkCombobox';
import type {
  ActiveDraftState,
  BatchCommercialTermsPayload,
  ConcurrencyConflictInfo,
} from '../erp/canonicalSyncEngine';
import {
  CARD_BRANDS,
  CUSTOM_PAYMENT_OPTION,
  DEFAULT_COMPANY_PROFILE,
  DEFAULT_DELIVERY_LEAD_TIME,
  DEFAULT_QUOTE_VALIDITY_DAYS,
  INVOICE_PAYMENT_TYPES,
  NFE_STATUS_LABELS,
  formatDefaultValidityPtBr,
  formatInstallmentOptionLabel,
  formatPaymentDetailsSummary,
  formatValidityDatePtBr,
  getMaxInstallmentsForPaymentType,
  matchStandardPaymentOption,
  sanitizeCardBrand,
  sanitizePaymentInstallments,
  supportsCardBrandForPaymentType,
  type CompanyProfile,
  type NfeStatus,
  type ServiceItem,
} from '../erp/serviceCatalog';
import { DeliveryLeadTimeSelect } from './DeliveryLeadTimeSelect';
import {
  buildNfeSummaryText,
  generateQuoteClientPdf,
  resolveStructuredVehicleFields,
} from '../erp/quotePdfGenerator';
import {
  OPERATION_NATURE_TYPE_LABELS,
  formatCfopInput,
  type OperationNatureItem,
  type OperationNatureType,
  type SellerItem,
} from '../erp/auxiliaryRegistrations';
import type {
  CustomerFleetVehicle,
  CustomerItem,
  CustomerType,
} from '../erp/customerSupplierRegistrations';
import type { CepLookupResult, CnpjLookupResult } from '../erp/brazilLookup';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import { UnifiedCatalogSmartSearch } from './UnifiedCatalogSmartSearch';
import {
  CepLookupField,
  CnpjLookupField,
  CustomerFleetQuickPicker,
} from './BrazilLookupInputs';
import {
  clearQuotePricingDraft,
  downloadQuotePricingDraftJson,
  formatDraftSavedTimePtBr,
  loadQuotePricingDraft,
  parseQuotePricingDraftImport,
  saveQuotePricingDraft,
  type QuotePricingDraftPayload,
} from '../erp/quoteDraftStorage';
import {
  buildPartialMirrorWarningMessage,
  canCloseQuoteModal,
  createPdfEmissionConcurrencyGuard,
  executeVerifiedQuotePdfEmission,
  formatPdfEmissionTimestampPtBr,
  type CanonicalProposalSaveOutcome,
  type QuotePdfAutoSaveTargetStatus,
  type QuotePdfEmissionRecord,
  type ServerConfirmedQuoteFetchOutcome,
} from '../erp/quotePdfIntegrity';

interface QuotePricingModalProps {
  order: Order | null;
  catalogProducts?: Product[];
  catalogServices?: ServiceItem[];
  sellers?: SellerItem[];
  customers?: CustomerItem[];
  onQuickSaveCustomer?: (data: {
    selectedCustomerId?: string;
    name: string;
    document?: string;
    phone?: string;
    contactName?: string;
    zipCode?: string;
    address?: string;
    neighborhood?: string;
    cityState?: string;
    customerType?: CustomerType;
    vehicle?: {
      model?: string;
      engine?: string;
      year?: string;
      licensePlate?: string;
      chassis?: string;
    };
  }) => Promise<{ ok: boolean; message: string; customer?: CustomerItem }>;
  operationNatures?: OperationNatureItem[];
  companyProfile?: CompanyProfile;
  remoteConflict?: ConcurrencyConflictInfo | null;
  canViewInternalCosts?: boolean;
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
    customerDetails?: {
      name?: string;
      phone?: string;
      document?: string;
      contactName?: string;
      address?: string;
      neighborhood?: string;
      zipCode?: string;
      cityState?: string;
    };
    vehicleDetails?: {
      model?: string;
      engine?: string;
      year?: string;
      licensePlate?: string;
      chassis?: string;
    };
    invoiceDetails?: {
      sellerName?: string;
      validityDate?: string;
      invoicePaymentType?: string;
      paymentInstallments?: number;
      paymentCardBrand?: string;
      invoiceDescription?: string;
      nfeNumber?: string;
      nfeStatus?: NfeStatus;
      operationNatureId?: string;
      operationNatureDescription?: string;
      operationCfop?: string;
      operationNatureType?: OperationNatureType;
    };
  }) => Promise<CanonicalProposalSaveOutcome>;
  onSaveQuoteAndReply: (
    orderId: string,
    updatedPrices: Record<string, number>,
    discountPercent: number,
    freightCost: number,
    paymentTerms: string,
    deliveryLeadTime: string,
    updatedItems?: OrderItem[]
  ) => void;
  currentOperatorLabel?: string;
  onFetchConfirmedProposal?: (
    canonicalId: string
  ) => Promise<ServerConfirmedQuoteFetchOutcome>;
  onRemoteVersionMismatch?: (conflict: ConcurrencyConflictInfo) => void;
  onRecordPdfEmission?: (emission: QuotePdfEmissionRecord) => void;
  batchSiblingOrders?: Order[];
  onSelectBatchSibling?: (siblingOrder: Order) => void;
  onApplyBatchCommercialTerms?: (
    batchId: string,
    terms: BatchCommercialTermsPayload
  ) => Promise<{ ok: boolean; updatedCount: number; message: string }>;
}

export const QuotePricingModal: React.FC<QuotePricingModalProps> = ({
  order,
  catalogProducts = [],
  catalogServices = [],
  sellers = [],
  customers = [],
  onQuickSaveCustomer,
  operationNatures = [],
  companyProfile = DEFAULT_COMPANY_PROFILE,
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
  currentOperatorLabel,
  onFetchConfirmedProposal,
  onRemoteVersionMismatch,
  onRecordPdfEmission,
  batchSiblingOrders = [],
  onSelectBatchSibling,
  onApplyBatchCommercialTerms,
  canViewInternalCosts = true,
}) => {
  const [editableItems, setEditableItems] = useState<OrderItem[]>([]);
  // Todos os mapas de edição são indexados EXCLUSIVAMENTE por `lineId` (zero colisão por SKU)
  const [priceInputsByLine, setPriceInputsByLine] = useState<Record<string, string>>({});
  const [costInputsByLine, setCostInputsByLine] = useState<Record<string, string>>({});
  const [qtyInputsByLine, setQtyInputsByLine] = useState<Record<string, string>>({});
  const [autoMatchedByLine, setAutoMatchedByLine] = useState<
    Record<string, { productId: string; reason: string; score: number }>
  >({});
  const [stockSuggestionsByLine, setStockSuggestionsByLine] = useState<
    Record<string, StockMatchCandidate[]>
  >({});

  const [discountInput, setDiscountInput] = useState<string>('');
  const [freightInput, setFreightInput] = useState<string>('');
  const [paymentTerms, setPaymentTerms] = useState<string>('PIX À VISTA');
  const [isCustomPaymentTerms, setIsCustomPaymentTerms] = useState<boolean>(false);
  const [deliveryLeadTime, setDeliveryLeadTime] = useState<string>(
    DEFAULT_DELIVERY_LEAD_TIME
  );
  const [sellerNote, setSellerNote] = useState<string>('');

  // Peça ou serviço avulso rápido (fora do cadastro — gera PC-AV-XX / SVR-AV-XX)
  const [adhocItemType, setAdhocItemType] = useState<'part' | 'service'>('part');
  const [adhocItemName, setAdhocItemName] = useState<string>('');
  const [adhocItemDescription, setAdhocItemDescription] = useState<string>('');
  const [adhocItemBrand, setAdhocItemBrand] = useState<string>('');
  const [adhocItemQty, setAdhocItemQty] = useState<string>('1');
  const [adhocItemPrice, setAdhocItemPrice] = useState<string>('');

  // Metadados do Cliente, Veículo e NF-e (recolhidos por padrão — 1 clique para abrir)
  const [showPdfNfeFields, setShowPdfNfeFields] = useState<boolean>(false);
  const [showNfeSection, setShowNfeSection] = useState<boolean>(false);
  const [showInternalCostMargin, setShowInternalCostMargin] =
    useState<boolean>(false);
  const effectiveShowInternalCostMargin =
    canViewInternalCosts && showInternalCostMargin;
  const [showWhatsappPreview, setShowWhatsappPreview] = useState<boolean>(false);
  const [vehicleModel, setVehicleModel] = useState<string>('');
  const [vehicleEngine, setVehicleEngine] = useState<string>('');
  const [vehicleYear, setVehicleYear] = useState<string>('');
  const [licensePlate, setLicensePlate] = useState<string>('');
  const [chassis, setChassis] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [customerDocument, setCustomerDocument] = useState<string>('');
  const [customerContact, setCustomerContact] = useState<string>('');
  const [customerAddress, setCustomerAddress] = useState<string>('');
  const [customerNeighborhood, setCustomerNeighborhood] = useState<string>('');
  const [customerZipCode, setCustomerZipCode] = useState<string>('');
  const [customerCityState, setCustomerCityState] = useState<string>('');
  const [selectedPricingCustomerId, setSelectedPricingCustomerId] =
    useState<string>('');
  const [pricingCustomerTypeHint, setPricingCustomerTypeHint] = useState<
    CustomerType | undefined
  >(undefined);
  const [isSavingPricingCustomer, setIsSavingPricingCustomer] =
    useState<boolean>(false);
  const [pricingSaveCustomerFeedback, setPricingSaveCustomerFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [sellerName, setSellerName] = useState<string>('');
  const [isCustomSellerInput, setIsCustomSellerInput] = useState<boolean>(false);
  const [validityDate, setValidityDate] = useState<string>('');
  const [invoicePaymentType, setInvoicePaymentType] = useState<string>('');
  const [paymentInstallments, setPaymentInstallments] = useState<number>(1);
  const [paymentCardBrand, setPaymentCardBrand] = useState<string>('');
  const [isCustomCardBrand, setIsCustomCardBrand] = useState<boolean>(false);
  const [invoiceDescription, setInvoiceDescription] = useState<string>('');
  const [nfeNumber, setNfeNumber] = useState<string>('');
  const [nfeStatus, setNfeStatus] = useState<NfeStatus>('nao_emitida');
  const [operationNatureId, setOperationNatureId] = useState<string>('');
  const [operationNatureDescription, setOperationNatureDescription] =
    useState<string>('');
  const [operationCfop, setOperationCfop] = useState<string>('');
  const [operationNatureType, setOperationNatureType] =
    useState<OperationNatureType | undefined>(undefined);

  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [isApplyingBatchTerms, setIsApplyingBatchTerms] =
    useState<boolean>(false);
  const [batchTermsFeedback, setBatchTermsFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [whatsappOpenedLocally, setWhatsappOpenedLocally] = useState<boolean>(false);
  const [postSaveSummary, setPostSaveSummary] =
    useState<CommercialProposalSummaryView | null>(null);
  const [showVersionHistory, setShowVersionHistory] = useState<boolean>(false);

  const [baseVersion, setBaseVersion] = useState<number>(1);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [restoredDraftSavedAt, setRestoredDraftSavedAt] = useState<string | null>(
    null
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const [mirrorSyncWarning, setMirrorSyncWarning] = useState<string | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [lastPdfEmission, setLastPdfEmission] =
    useState<QuotePdfEmissionRecord | null>(null);

  const isMountedRef = useRef<boolean>(true);
  const prevReloadNonceRef = useRef<number>(reloadNonce);
  const skipFlushRef = useRef<boolean>(false);
  const saveInFlightRef = useRef<boolean>(false);
  const pdfEmissionGuardRef = useRef(createPdfEmissionConcurrencyGuard());
  const draftImportInputRef = useRef<HTMLInputElement | null>(null);
  const latestDraftRef = useRef<{
    canonicalId: string;
    hasUnsavedChanges: boolean;
    payload: Omit<
      QuotePricingDraftPayload,
      'schemaVersion' | 'canonicalId' | 'savedAtIso'
    >;
  } | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const activeCatalogServices = useMemo(
    () => catalogServices.filter((s) => s.active),
    [catalogServices]
  );

  const activeSellers = useMemo(
    () => sellers.filter((s) => s.active),
    [sellers]
  );

  const activeOperationNatures = useMemo(
    () => operationNatures.filter((n) => n.active),
    [operationNatures]
  );

  const isModalCloseLocked = !canCloseQuoteModal({
    isSaving,
    isGeneratingPdf,
  });

  const handleSafeClose = () => {
    if (
      !canCloseQuoteModal({
        isSaving,
        isGeneratingPdf,
        saveInFlight: saveInFlightRef.current,
        pdfGuardLocked: pdfEmissionGuardRef.current.isLocked(),
      })
    ) {
      setLocalError(
        'Aguarde a conclusão do salvamento ou da emissão do PDF oficial antes de fechar esta janela.'
      );
      return;
    }
    onClose();
  };

  const modalDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(order),
    onClose: handleSafeClose,
    disableEscape: isModalCloseLocked,
  });

  const canonicalId = order
    ? order.canonicalId ||
      order.solicitacaoId ||
      order.id.replace(/^ord-from-/, '')
    : '';

  const hydrateFormFromDbOrder = (targetOrder: Order) => {
    const rawItems: OrderItem[] =
      targetOrder.items.length === 1 && targetOrder.items[0].name.includes('|')
        ? parseSolicitacaoItems(targetOrder.items[0].name, undefined, 0)
        : targetOrder.items;

    const resolvedVehicleForMatch = resolveStructuredVehicleFields({
      vehicleInfo: targetOrder.vehicleInfo,
      vehicleModel: targetOrder.vehicleModel,
      vehicleEngine: targetOrder.vehicleEngine,
      vehicleYear: targetOrder.vehicleYear,
      licensePlate: targetOrder.licensePlate,
      chassis: targetOrder.chassis,
    });
    const allowAutoPreSelect =
      !targetOrder.proposalVersionNumber &&
      (targetOrder.status === 'Pendente de Análise' ||
        targetOrder.canonicalStatus === 'novo_pedido' ||
        targetOrder.canonicalStatus === 'em_analise');

    // Preserva o SKU real de cada linha (mesmo se repetido) e garante `lineId` único e estável
    const seenLineIds = new Set<string>();
    const initAutoMatched: Record<
      string,
      { productId: string; reason: string; score: number }
    > = {};
    const initSuggestions: Record<string, StockMatchCandidate[]> = {};

    const baseItems: OrderItem[] = rawItems.map((item, idx) => {
      let lineId = ensureQuoteLineId(item.lineId, idx);
      if (seenLineIds.has(lineId)) {
        lineId = generateQuoteLineId(idx);
      }
      seenLineIds.add(lineId);
      const linkedProd = catalogProducts.find(
        (p) =>
          p.id === item.catalogProductId ||
          (item.catalogSku && p.sku === item.catalogSku)
      );

      // Se a peça veio sem vínculo (ex.: Landing Page), cruza peça + veículo com o estoque
      if (!linkedProd && item.itemType !== 'service' && catalogProducts.length > 0) {
        const matchEval = matchQuoteItemToCatalogStock(
          item,
          {
            vehicleModel: resolvedVehicleForMatch.model,
            vehicleYear: resolvedVehicleForMatch.year,
            vehicleEngine: resolvedVehicleForMatch.engine,
            vehicleInfo: targetOrder.vehicleInfo,
          },
          catalogProducts
        );
        if (matchEval.suggestions.length > 0) {
          initSuggestions[lineId] = matchEval.suggestions;
        }
        if (
          allowAutoPreSelect &&
          matchEval.confidence === 'high' &&
          matchEval.bestMatch &&
          !(Number(item.unitPrice ?? 0) > 0)
        ) {
          const matchedProd = matchEval.bestMatch.product;
          initAutoMatched[lineId] = {
            productId: matchedProd.id,
            reason: matchEval.bestMatch.reason,
            score: matchEval.bestMatch.score,
          };
          return {
            ...item,
            lineId,
            catalogProductId: matchedProd.id,
            catalogSku: matchedProd.sku,
            madeToOrder: matchedProd.madeToOrder ? true : item.madeToOrder,
            ...(!item.brand && matchedProd.brand
              ? { brand: matchedProd.brand }
              : {}),
          };
        }
      }

      return {
        ...item,
        lineId,
        ...(!item.brand && item.itemType !== 'service' && linkedProd?.brand
          ? { brand: linkedProd.brand }
          : {}),
      };
    });

    setEditableItems(baseItems);
    setAutoMatchedByLine(initAutoMatched);
    setStockSuggestionsByLine(initSuggestions);

    const initPriceInputs: Record<string, string> = {};
    const initCostInputs: Record<string, string> = {};
    const initQtyInputs: Record<string, string> = {};

    for (const item of baseItems) {
      const lid = item.lineId!;
      const linkedProd = catalogProducts.find(
        (p) =>
          p.id === item.catalogProductId ||
          (item.catalogSku && p.sku === item.catalogSku)
      );
      const existingPriceVal = Number(item.unitPrice ?? 0);
      const autoRefPrice =
        initAutoMatched[lid] &&
        existingPriceVal <= 0 &&
        typeof linkedProd?.referencePrice === 'number' &&
        linkedProd.referencePrice > 0
          ? linkedProd.referencePrice
          : existingPriceVal;
      initPriceInputs[lid] =
        Number.isFinite(autoRefPrice) && autoRefPrice > 0
          ? String(autoRefPrice)
          : '';

      const costVal = Number(item.unitCost ?? linkedProd?.costPrice ?? 0);
      initCostInputs[lid] =
        Number.isFinite(costVal) && costVal > 0 ? String(costVal) : '';

      initQtyInputs[lid] = formatDecimalForEdit(
        parseFlexibleQuantity(item.quantity, 1)
      );
    }

    setPriceInputsByLine(initPriceInputs);
    setCostInputsByLine(initCostInputs);
    setQtyInputsByLine(initQtyInputs);

    const initDiscount = Number(targetOrder.discountPercent ?? 0) || 0;
    setDiscountInput(initDiscount > 0 ? String(initDiscount) : '');

    const initFreight = Number(targetOrder.freightCost ?? 0) || 0;
    setFreightInput(initFreight > 0 ? String(initFreight) : '');

    const rawInitialPaymentTerms = (targetOrder.paymentTerms || '').trim();
    const matchedStandardTerms = matchStandardPaymentOption(
      rawInitialPaymentTerms
    );
    const matchedInvoiceType = matchStandardPaymentOption(
      targetOrder.invoicePaymentType
    );
    const matchedProfileDefault = matchStandardPaymentOption(
      companyProfile.defaultInvoicePaymentType
    );

    const hasDetailedInvoicePayment = Boolean(
      matchedInvoiceType &&
        ((targetOrder.paymentInstallments &&
          targetOrder.paymentInstallments > 1) ||
          targetOrder.paymentCardBrand)
    );

    const resolvedUnifiedStandard = hasDetailedInvoicePayment
      ? matchedInvoiceType
      : matchedStandardTerms ||
        (!rawInitialPaymentTerms
          ? matchedInvoiceType || matchedProfileDefault
          : undefined);

    const resolvedPaymentTerms =
      resolvedUnifiedStandard || rawInitialPaymentTerms || 'PIX À VISTA';
    const isCustomInitial = Boolean(
      !resolvedUnifiedStandard && rawInitialPaymentTerms
    );

    setPaymentTerms(resolvedPaymentTerms);
    setIsCustomPaymentTerms(isCustomInitial);
    setDeliveryLeadTime(
      targetOrder.deliveryLeadTime || DEFAULT_DELIVERY_LEAD_TIME
    );
    setSellerNote(targetOrder.notes || '');
    setAdhocItemType('part');
    setAdhocItemName('');
    setAdhocItemDescription('');
    setAdhocItemBrand('');
    setAdhocItemQty('1');
    setAdhocItemPrice('');

    const resolvedVehicle = resolveStructuredVehicleFields({
      vehicleInfo: targetOrder.vehicleInfo,
      vehicleModel: targetOrder.vehicleModel,
      vehicleEngine: targetOrder.vehicleEngine,
      vehicleYear: targetOrder.vehicleYear,
      licensePlate: targetOrder.licensePlate,
      chassis: targetOrder.chassis,
    });
    setVehicleModel(resolvedVehicle.model);
    setVehicleEngine(resolvedVehicle.engine);
    setVehicleYear(resolvedVehicle.year);
    setLicensePlate(resolvedVehicle.licensePlate);
    setChassis(resolvedVehicle.chassis);
    setCustomerName(targetOrder.customerName || '');
    setCustomerPhone(targetOrder.customerPhone || '');
    setCustomerDocument(targetOrder.customerDocument || '');
    setCustomerContact(targetOrder.customerContact || '');
    setCustomerAddress(targetOrder.customerAddress || '');
    setCustomerNeighborhood(targetOrder.customerNeighborhood || '');
    setCustomerZipCode(targetOrder.customerZipCode || '');
    setCustomerCityState(targetOrder.cityState || '');
    const resolvedSeller =
      targetOrder.sellerName || companyProfile.defaultSeller || '';
    setSellerName(resolvedSeller);
    setIsCustomSellerInput(
      Boolean(
        resolvedSeller &&
          activeSellers.length > 0 &&
          !activeSellers.some(
            (s) =>
              s.name.trim().toLowerCase() === resolvedSeller.trim().toLowerCase()
          )
      )
    );
    setValidityDate(
      formatValidityDatePtBr(
        targetOrder.validityDate,
        DEFAULT_QUOTE_VALIDITY_DAYS
      )
    );
    const resolvedInvoiceType = isCustomInitial
      ? ''
      : resolvedUnifiedStandard || 'PIX À VISTA';
    setInvoicePaymentType(resolvedInvoiceType);
    const resolvedInstallments =
      sanitizePaymentInstallments(
        targetOrder.paymentInstallments,
        resolvedInvoiceType || resolvedPaymentTerms
      ) ?? 1;
    setPaymentInstallments(resolvedInstallments);
    const resolvedBrand =
      sanitizeCardBrand(
        targetOrder.paymentCardBrand,
        resolvedInvoiceType || resolvedPaymentTerms
      ) || '';
    setPaymentCardBrand(resolvedBrand);
    setIsCustomCardBrand(
      Boolean(
        resolvedBrand &&
          !CARD_BRANDS.some(
            (b) =>
              b !== 'Outra' && b.toLowerCase() === resolvedBrand.toLowerCase()
          )
      )
    );
    setInvoiceDescription(
      targetOrder.invoiceDescription ||
        companyProfile.defaultInvoiceDescription ||
        ''
    );
    setNfeNumber(targetOrder.nfeNumber || '');
    setNfeStatus(targetOrder.nfeStatus || 'nao_emitida');
    setOperationNatureId(targetOrder.operationNatureId || '');
    setOperationNatureDescription(targetOrder.operationNatureDescription || '');
    setOperationCfop(targetOrder.operationCfop || '');
    setOperationNatureType(targetOrder.operationNatureType);

    setActionFeedback(null);
    setWhatsappOpenedLocally(false);
    setPostSaveSummary(null);
    setLastPdfEmission(null);
    setMirrorSyncWarning(null);
    setLocalError(null);

    const nextBaseVersion = Math.max(1, Number(targetOrder.version ?? 1) || 1);
    setBaseVersion(nextBaseVersion);
    setHasUnsavedChanges(Object.keys(initAutoMatched).length > 0);
    setRestoredDraftSavedAt(null);
  };

  // Inicializa o formulário SOMENTE quando o ID do pedido muda ou o operador solicita recarga explícita
  useEffect(() => {
    const isExplicitReload = reloadNonce !== prevReloadNonceRef.current;
    prevReloadNonceRef.current = reloadNonce;

    if (!order) {
      onDraftStateChange?.(null);
      return;
    }

    skipFlushRef.current = false;

    if (isExplicitReload) {
      clearQuotePricingDraft(canonicalId);
      hydrateFormFromDbOrder(order);
      return;
    }

    const savedDraft = loadQuotePricingDraft(canonicalId);
    if (savedDraft) {
      setEditableItems(savedDraft.editableItems);
      setAutoMatchedByLine({});
      const draftSuggestions: Record<string, StockMatchCandidate[]> = {};
      if (catalogProducts.length > 0) {
        for (const item of savedDraft.editableItems) {
          if (item.lineId && item.itemType !== 'service' && !item.catalogProductId) {
            const evalRes = matchQuoteItemToCatalogStock(
              item,
              {
                vehicleModel: savedDraft.vehicleModel,
                vehicleYear: savedDraft.vehicleYear,
                vehicleEngine: savedDraft.vehicleEngine,
                vehicleInfo: order.vehicleInfo,
              },
              catalogProducts
            );
            if (evalRes.suggestions.length > 0) {
              draftSuggestions[item.lineId] = evalRes.suggestions;
            }
          }
        }
      }
      setStockSuggestionsByLine(draftSuggestions);
      setPriceInputsByLine(savedDraft.priceInputsByLine || {});
      setCostInputsByLine(savedDraft.costInputsByLine || {});
      setQtyInputsByLine(savedDraft.qtyInputsByLine || {});
      setDiscountInput(savedDraft.discountInput ?? '');
      setFreightInput(savedDraft.freightInput ?? '');
      setPaymentTerms(savedDraft.paymentTerms || 'PIX À VISTA');
      setIsCustomPaymentTerms(Boolean(savedDraft.isCustomPaymentTerms));
      setDeliveryLeadTime(
        savedDraft.deliveryLeadTime || DEFAULT_DELIVERY_LEAD_TIME
      );
      setSellerNote(savedDraft.sellerNote ?? '');
      setAdhocItemType('part');
      setAdhocItemName('');
      setAdhocItemDescription('');
      setAdhocItemBrand('');
      setAdhocItemQty('1');
      setAdhocItemPrice('');
      setVehicleModel(savedDraft.vehicleModel ?? '');
      setVehicleEngine(savedDraft.vehicleEngine ?? '');
      setVehicleYear(savedDraft.vehicleYear ?? '');
      setLicensePlate(savedDraft.licensePlate ?? '');
      setChassis(savedDraft.chassis ?? '');
      setCustomerName(savedDraft.customerName ?? order.customerName ?? '');
      setCustomerPhone(savedDraft.customerPhone ?? order.customerPhone ?? '');
      setCustomerDocument(savedDraft.customerDocument ?? '');
      setCustomerContact(savedDraft.customerContact ?? '');
      setCustomerAddress(savedDraft.customerAddress ?? '');
      setCustomerNeighborhood(savedDraft.customerNeighborhood ?? '');
      setCustomerZipCode(savedDraft.customerZipCode ?? '');
      setCustomerCityState(savedDraft.customerCityState ?? '');
      setSellerName(savedDraft.sellerName ?? '');
      setIsCustomSellerInput(Boolean(savedDraft.isCustomSellerInput));
      setValidityDate(
        savedDraft.validityDate
          ? formatValidityDatePtBr(
              savedDraft.validityDate,
              DEFAULT_QUOTE_VALIDITY_DAYS
            )
          : formatDefaultValidityPtBr(DEFAULT_QUOTE_VALIDITY_DAYS)
      );
      setInvoicePaymentType(savedDraft.invoicePaymentType ?? '');
      setPaymentInstallments(
        Math.max(1, Math.floor(Number(savedDraft.paymentInstallments) || 1))
      );
      setPaymentCardBrand(savedDraft.paymentCardBrand ?? '');
      setIsCustomCardBrand(Boolean(savedDraft.isCustomCardBrand));
      setInvoiceDescription(savedDraft.invoiceDescription ?? '');
      setNfeNumber(savedDraft.nfeNumber ?? '');
      setNfeStatus(savedDraft.nfeStatus || 'nao_emitida');
      setOperationNatureId(savedDraft.operationNatureId ?? '');
      setOperationNatureDescription(
        savedDraft.operationNatureDescription ?? ''
      );
      setOperationCfop(savedDraft.operationCfop ?? '');
      setOperationNatureType(savedDraft.operationNatureType);

      setActionFeedback(null);
      setWhatsappOpenedLocally(false);
      setPostSaveSummary(null);
      setLastPdfEmission(null);
      setMirrorSyncWarning(null);
      setLocalError(null);
      setBaseVersion(
        Math.max(
          1,
          Number(order.version ?? savedDraft.baseVersion ?? 1) || 1
        )
      );
      setHasUnsavedChanges(true);
      setRestoredDraftSavedAt(savedDraft.savedAtIso);
      return;
    }

    hydrateFormFromDbOrder(order);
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

  // Mantém snapshot atualizado para gravação automática local e flush ao fechar o modal/aba
  useEffect(() => {
    if (!order || !canonicalId) {
      latestDraftRef.current = null;
      return;
    }

    const payload: Omit<
      QuotePricingDraftPayload,
      'schemaVersion' | 'canonicalId' | 'savedAtIso'
    > = {
      baseVersion,
      editableItems,
      priceInputsByLine,
      costInputsByLine,
      qtyInputsByLine,
      discountInput,
      freightInput,
      paymentTerms,
      isCustomPaymentTerms,
      deliveryLeadTime,
      sellerNote,
      vehicleModel,
      vehicleEngine,
      vehicleYear,
      licensePlate,
      chassis,
      customerName,
      customerPhone,
      customerDocument,
      customerContact,
      customerAddress,
      customerNeighborhood,
      customerZipCode,
      customerCityState,
      sellerName,
      isCustomSellerInput,
      validityDate,
      invoicePaymentType,
      paymentInstallments,
      paymentCardBrand,
      isCustomCardBrand,
      invoiceDescription,
      nfeNumber,
      nfeStatus,
      operationNatureId,
      operationNatureDescription,
      operationCfop,
      ...(operationNatureType ? { operationNatureType } : {}),
    };

    latestDraftRef.current = {
      canonicalId,
      hasUnsavedChanges,
      payload,
    };

    if (!hasUnsavedChanges) return;
    skipFlushRef.current = false;

    const timerId = window.setTimeout(() => {
      if (!skipFlushRef.current) {
        saveQuotePricingDraft(canonicalId, payload);
      }
    }, 120);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [
    order,
    canonicalId,
    hasUnsavedChanges,
    baseVersion,
    editableItems,
    priceInputsByLine,
    costInputsByLine,
    qtyInputsByLine,
    discountInput,
    freightInput,
    paymentTerms,
    isCustomPaymentTerms,
    deliveryLeadTime,
    sellerNote,
    vehicleModel,
    vehicleEngine,
    vehicleYear,
    licensePlate,
    chassis,
    customerName,
    customerPhone,
    customerDocument,
    customerContact,
    customerAddress,
    customerNeighborhood,
    customerZipCode,
    customerCityState,
    sellerName,
    isCustomSellerInput,
    validityDate,
    invoicePaymentType,
    paymentInstallments,
    paymentCardBrand,
    isCustomCardBrand,
    invoiceDescription,
    nfeNumber,
    nfeStatus,
    operationNatureId,
    operationNatureDescription,
    operationCfop,
    operationNatureType,
  ]);

  // Garante flush síncrono ao fechar o modal ou recarregar/fechar a aba do navegador
  useEffect(() => {
    if (!order || !canonicalId) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const snap = latestDraftRef.current;
      if (snap && snap.hasUnsavedChanges && !skipFlushRef.current) {
        saveQuotePricingDraft(snap.canonicalId, snap.payload);
        e.preventDefault();
        e.returnValue = '';
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      const snap = latestDraftRef.current;
      if (snap && snap.hasUnsavedChanges && !skipFlushRef.current) {
        saveQuotePricingDraft(snap.canonicalId, snap.payload);
      }
    };
  }, [order, canonicalId]);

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
        madeToOrder: Boolean(it.madeToOrder) || it.itemType === 'service',
        itemType: it.itemType === 'service' ? ('service' as const) : ('part' as const),
        brand: it.brand,
        serviceId: it.serviceId,
        catalogProductId: it.itemType === 'service' ? undefined : it.catalogProductId,
        catalogSku: it.itemType === 'service' ? undefined : it.catalogSku,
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

  const effectiveCustomerName = customerName.trim() || order.customerName;
  const effectiveCustomerPhone = customerPhone.trim() || order.customerPhone;
  const phoneValidation = validateBrazilianWhatsAppPhone(effectiveCustomerPhone);

  // Constrói itens limpos por lineId para preview e salvamento
  const itemsWithUpdatedValues: OrderItem[] = editableItems.map((it, idx) => {
    const lineId = ensureQuoteLineId(it.lineId, idx);
    const computedLine = financials.lines.find((l) => l.lineId === lineId);
    const isService = it.itemType === 'service';
    return {
      ...it,
      lineId,
      quantity: computedLine
        ? Math.max(MIN_LINE_QUANTITY, roundQuantity(computedLine.quantity, 4))
        : parseFlexibleQuantity(it.quantity, 1),
      unitPrice: computedLine ? computedLine.unitPrice : 0,
      ...(computedLine && computedLine.unitCost > 0
        ? { unitCost: computedLine.unitCost }
        : { unitCost: undefined }),
      madeToOrder: isService ? true : Boolean(it.madeToOrder),
      ...(isService
        ? {
            itemType: 'service' as const,
            brand: 'SERVIÇO',
            catalogProductId: undefined,
            catalogSku: undefined,
          }
        : {}),
    };
  });

  const unitPriceMapByLineId: Record<string, number> = {};
  for (const line of financials.lines) {
    unitPriceMapByLineId[line.lineId] = line.unitPrice;
  }

  const effectivePaymentTypeForDetails =
    invoicePaymentType || matchStandardPaymentOption(paymentTerms) || '';
  const maxInstallmentsForCurrentType = getMaxInstallmentsForPaymentType(
    effectivePaymentTypeForDetails
  );
  const showCardBrandSelector = supportsCardBrandForPaymentType(
    effectivePaymentTypeForDetails
  );
  const effectiveInstallmentsToPersist =
    maxInstallmentsForCurrentType > 1
      ? sanitizePaymentInstallments(
          paymentInstallments,
          effectivePaymentTypeForDetails
        )
      : undefined;
  const effectiveCardBrandToPersist = showCardBrandSelector
    ? sanitizeCardBrand(paymentCardBrand, effectivePaymentTypeForDetails)
    : undefined;

  const formattedPaymentSummary = formatPaymentDetailsSummary({
    paymentTerms,
    invoicePaymentType: effectivePaymentTypeForDetails || undefined,
    paymentInstallments: effectiveInstallmentsToPersist,
    paymentCardBrand: effectiveCardBrandToPersist,
    finalTotal: financials.finalTotal,
  });

  const applyPaymentTypeSelection = (nextType: string) => {
    setInvoicePaymentType(nextType);
    const nextMax = getMaxInstallmentsForPaymentType(nextType);
    if (nextMax <= 1) {
      setPaymentInstallments(1);
    } else {
      setPaymentInstallments((prev) => Math.min(nextMax, Math.max(1, prev || 1)));
    }
    if (!supportsCardBrandForPaymentType(nextType)) {
      setPaymentCardBrand('');
      setIsCustomCardBrand(false);
    }
  };

  const handlePaymentTermsSelectChange = (selectedVal: string) => {
    setHasUnsavedChanges(true);
    if (selectedVal === CUSTOM_PAYMENT_OPTION) {
      setIsCustomPaymentTerms(true);
      if (matchStandardPaymentOption(paymentTerms)) {
        setPaymentTerms('');
      }
      applyPaymentTypeSelection('');
      return;
    }
    setIsCustomPaymentTerms(false);
    setPaymentTerms(selectedVal);
    applyPaymentTypeSelection(selectedVal);
  };

  const normalizedOrder: Order = {
    ...order,
    customerName: effectiveCustomerName,
    customerPhone: effectiveCustomerPhone,
    items: itemsWithUpdatedValues,
    itemsCount: Math.max(
      1,
      roundQuantity(
        itemsWithUpdatedValues.reduce(
          (acc, it) => acc + parseFlexibleQuantity(it.quantity, 1),
          0
        ),
        4
      )
    ),
  };

  const whatsappMessage = generateWhatsAppQuoteMessage(
    normalizedOrder,
    unitPriceMapByLineId,
    {
      discountPercent: financials.discountPercent,
      freightCost: financials.freightCost,
      paymentTerms,
      invoicePaymentType: effectivePaymentTypeForDetails || undefined,
      paymentInstallments: effectiveInstallmentsToPersist,
      paymentCardBrand: effectiveCardBrandToPersist,
      deliveryLeadTime,
      sellerNote,
    }
  );

  const validatedWaLink = buildValidatedWhatsAppLink(
    effectiveCustomerPhone,
    whatsappMessage
  );

  const currentStatus = getEffectiveCanonicalStatus(order);
  const proposalVersions = order.proposalVersions || [];

  const handlePriceInputChange = (lineId: string, rawVal: string) => {
    setHasUnsavedChanges(true);
    setLocalError(null);
    setPriceInputsByLine((prev) => ({
      ...prev,
      [lineId]: sanitizeDecimalInputDraft(rawVal),
    }));
  };

  const handleCostInputChange = (lineId: string, rawVal: string) => {
    setHasUnsavedChanges(true);
    setLocalError(null);
    setCostInputsByLine((prev) => ({
      ...prev,
      [lineId]: sanitizeDecimalInputDraft(rawVal),
    }));
  };

  const handleQuantityInputChange = (lineId: string, rawVal: string) => {
    setHasUnsavedChanges(true);
    setLocalError(null);
    const sanitized = sanitizeDecimalInputDraft(rawVal);
    setQtyInputsByLine((prev) => ({ ...prev, [lineId]: sanitized }));
    const parsed = parseStrictFiniteNumber(sanitized);
    if (parsed !== null && parsed >= MIN_LINE_QUANTITY) {
      const safeQty = roundQuantity(parsed, 4);
      setEditableItems((prev) =>
        prev.map((item) =>
          item.lineId === lineId ? { ...item, quantity: safeQty } : item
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

  const handleItemNameChange = (lineId: string, nextName: string) => {
    setHasUnsavedChanges(true);
    setEditableItems((prev) =>
      prev.map((item) =>
        item.lineId === lineId ? { ...item, name: nextName } : item
      )
    );
  };

  const handleItemDescriptionChange = (
    lineId: string,
    nextDescription: string
  ) => {
    setHasUnsavedChanges(true);
    setEditableItems((prev) =>
      prev.map((item) =>
        item.lineId === lineId
          ? {
              ...item,
              description: nextDescription.length > 0 ? nextDescription : undefined,
            }
          : item
      )
    );
  };

  const handleItemBrandChange = (lineId: string, nextBrand: string) => {
    setHasUnsavedChanges(true);
    const cleaned = nextBrand.trim();
    setEditableItems((prev) =>
      prev.map((item) =>
        item.lineId === lineId
          ? { ...item, brand: cleaned.length > 0 ? nextBrand : undefined }
          : item
      )
    );
  };

  const handleConfirmAutoMatch = (lineId: string) => {
    setAutoMatchedByLine((prev) => {
      if (!prev[lineId]) return prev;
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
  };

  const handleLinkCatalogProductToRow = (lineId: string, productId: string) => {
    setHasUnsavedChanges(true);
    setAutoMatchedByLine((prev) => {
      if (!prev[lineId]) return prev;
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
    if (!productId) {
      setEditableItems((prev) =>
        prev.map((item) =>
          item.lineId === lineId
            ? {
                ...item,
                catalogProductId: undefined,
                catalogSku: undefined,
                brand: undefined,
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
              ...(found.brand ? { brand: found.brand } : {}),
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

  const handleAddCatalogProductFromSearch = (
    found: Product,
    quantity: number
  ) => {
    setHasUnsavedChanges(true);
    const safeQty = parseFlexibleQuantity(quantity, 1);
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
      ...(found.brand ? { brand: found.brand } : {}),
      catalogProductId: found.id,
      catalogSku: found.sku,
    };

    setEditableItems((prev) => [...prev, newItem]);
    setPriceInputsByLine((prev) => ({
      ...prev,
      [newLineId]: defaultPrice > 0 ? formatDecimalForEdit(defaultPrice, { fixedDecimals: 2 }) : '',
    }));
    setCostInputsByLine((prev) => ({
      ...prev,
      [newLineId]: defaultCost > 0 ? formatDecimalForEdit(defaultCost, { fixedDecimals: 2 }) : '',
    }));
    setQtyInputsByLine((prev) => ({
      ...prev,
      [newLineId]: formatDecimalForEdit(safeQty),
    }));
  };

  const handleAddCatalogServiceFromSearch = (
    found: ServiceItem,
    quantity: number
  ) => {
    setHasUnsavedChanges(true);
    const safeQty = parseFlexibleQuantity(quantity, 1);
    const newLineId = generateQuoteLineId(editableItems.length);
    const defaultPrice =
      typeof found.defaultPrice === 'number' && found.defaultPrice >= 0
        ? found.defaultPrice
        : 0;

    const newItem: OrderItem = {
      lineId: newLineId,
      sku: found.code,
      name: found.name,
      quantity: safeQty,
      unitPrice: defaultPrice,
      madeToOrder: true,
      itemType: 'service',
      brand: 'SERVIÇO',
      serviceId: found.id,
    };

    setEditableItems((prev) => [...prev, newItem]);
    setPriceInputsByLine((prev) => ({
      ...prev,
      [newLineId]: defaultPrice > 0 ? formatDecimalForEdit(defaultPrice, { fixedDecimals: 2 }) : '',
    }));
    setCostInputsByLine((prev) => ({
      ...prev,
      [newLineId]: '',
    }));
    setQtyInputsByLine((prev) => ({
      ...prev,
      [newLineId]: formatDecimalForEdit(safeQty),
    }));
  };

  const handleAddAdhocItem = () => {
    const cleanName = adhocItemName.trim();
    if (!cleanName) return;
    const cleanDescription = adhocItemDescription.trim();
    const cleanBrand = adhocItemType === 'part' ? adhocItemBrand.trim() : '';
    const safeQty = parseFlexibleQuantity(adhocItemQty, 1);
    const parsedPrice = parseStrictFiniteNumber(adhocItemPrice);
    const safePrice = parsedPrice !== null && parsedPrice >= 0 ? parsedPrice : 0;

    setHasUnsavedChanges(true);
    const newLineId = generateQuoteLineId(editableItems.length);
    const nextCode = getNextAdhocItemCode(editableItems, adhocItemType);

    const newItem: OrderItem = {
      lineId: newLineId,
      sku: nextCode,
      name: cleanName,
      ...(cleanDescription ? { description: cleanDescription } : {}),
      quantity: safeQty,
      unitPrice: safePrice,
      itemType: adhocItemType,
      ...(adhocItemType === 'service'
        ? { madeToOrder: true, brand: 'SERVIÇO' }
        : cleanBrand
          ? { brand: cleanBrand }
          : {}),
    };

    setEditableItems((prev) => [...prev, newItem]);
    setPriceInputsByLine((prev) => ({
      ...prev,
      [newLineId]: safePrice > 0 ? formatDecimalForEdit(safePrice, { fixedDecimals: 2 }) : '',
    }));
    setCostInputsByLine((prev) => ({
      ...prev,
      [newLineId]: '',
    }));
    setQtyInputsByLine((prev) => ({
      ...prev,
      [newLineId]: formatDecimalForEdit(safeQty),
    }));
    setAdhocItemName('');
    setAdhocItemDescription('');
    setAdhocItemBrand('');
    setAdhocItemQty('1');
    setAdhocItemPrice('');
  };

  const handleDiscardLocalDraft = () => {
    skipFlushRef.current = true;
    clearQuotePricingDraft(canonicalId);
    hydrateFormFromDbOrder(order);
    setActionFeedback(
      'Rascunho local descartado. Os valores salvos no banco foram restaurados.'
    );
  };

  const applyDraftPayloadToForm = (draft: QuotePricingDraftPayload) => {
    setEditableItems(draft.editableItems);
    setPriceInputsByLine(draft.priceInputsByLine || {});
    setCostInputsByLine(draft.costInputsByLine || {});
    setQtyInputsByLine(draft.qtyInputsByLine || {});
    setDiscountInput(draft.discountInput ?? '');
    setFreightInput(draft.freightInput ?? '');
    setPaymentTerms(draft.paymentTerms || 'PIX À VISTA');
    setIsCustomPaymentTerms(Boolean(draft.isCustomPaymentTerms));
    setDeliveryLeadTime(
      draft.deliveryLeadTime || DEFAULT_DELIVERY_LEAD_TIME
    );
    setSellerNote(draft.sellerNote ?? '');
    setVehicleModel(draft.vehicleModel ?? '');
    setVehicleEngine(draft.vehicleEngine ?? '');
    setVehicleYear(draft.vehicleYear ?? '');
    setLicensePlate(draft.licensePlate ?? '');
    setChassis(draft.chassis ?? '');
    setCustomerName(draft.customerName ?? order.customerName ?? '');
    setCustomerPhone(draft.customerPhone ?? order.customerPhone ?? '');
    setCustomerDocument(draft.customerDocument ?? '');
    setCustomerContact(draft.customerContact ?? '');
    setCustomerAddress(draft.customerAddress ?? '');
    setCustomerNeighborhood(draft.customerNeighborhood ?? '');
    setCustomerZipCode(draft.customerZipCode ?? '');
    setCustomerCityState(draft.customerCityState ?? '');
    setSellerName(draft.sellerName ?? '');
    setIsCustomSellerInput(Boolean(draft.isCustomSellerInput));
    setValidityDate(
      draft.validityDate
        ? formatValidityDatePtBr(
            draft.validityDate,
            DEFAULT_QUOTE_VALIDITY_DAYS
          )
        : formatDefaultValidityPtBr(DEFAULT_QUOTE_VALIDITY_DAYS)
    );
    setInvoicePaymentType(draft.invoicePaymentType ?? '');
    setPaymentInstallments(
      Math.max(1, Math.floor(Number(draft.paymentInstallments) || 1))
    );
    setPaymentCardBrand(draft.paymentCardBrand ?? '');
    setIsCustomCardBrand(Boolean(draft.isCustomCardBrand));
    setInvoiceDescription(draft.invoiceDescription ?? '');
    setNfeNumber(draft.nfeNumber ?? '');
    setNfeStatus(draft.nfeStatus || 'nao_emitida');
    setOperationNatureId(draft.operationNatureId ?? '');
    setOperationNatureDescription(draft.operationNatureDescription ?? '');
    setOperationCfop(draft.operationCfop ?? '');
    setOperationNatureType(draft.operationNatureType);
  };

  const handleExportDraftBackup = () => {
    setLocalError(null);
    const snap = latestDraftRef.current;
    const payloadToSave = snap
      ? snap.payload
      : {
          baseVersion,
          editableItems: itemsWithUpdatedValues,
          priceInputsByLine,
          costInputsByLine,
          qtyInputsByLine,
          discountInput,
          freightInput,
          paymentTerms,
          isCustomPaymentTerms,
          deliveryLeadTime,
          sellerNote,
          vehicleModel,
          vehicleEngine,
          vehicleYear,
          licensePlate,
          chassis,
          customerName,
          customerPhone,
          customerDocument,
          customerContact,
          customerAddress,
          customerNeighborhood,
          customerZipCode,
          customerCityState,
          sellerName,
          isCustomSellerInput,
          validityDate,
          invoicePaymentType,
          paymentInstallments,
          paymentCardBrand,
          isCustomCardBrand,
          invoiceDescription,
          nfeNumber,
          nfeStatus,
          operationNatureId,
          operationNatureDescription,
          operationCfop,
          ...(operationNatureType ? { operationNatureType } : {}),
        };

    const fullDraft: QuotePricingDraftPayload = {
      ...payloadToSave,
      schemaVersion: 1,
      canonicalId,
      savedAtIso: new Date().toISOString(),
    };
    saveQuotePricingDraft(canonicalId, payloadToSave);
    const filename = downloadQuotePricingDraftJson(fullDraft, {
      protocol: order.protocol,
      customerName: effectiveCustomerName,
    });
    setActionFeedback(
      `Backup "${filename}" baixado com segurança (${itemsWithUpdatedValues.length} itens · Total ${formatCurrencyBRL(financials.finalTotal)}). Você pode enviá-lo e importar no mesmo orçamento em outro computador.`
    );
  };

  const handleDraftImportFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setLocalError(null);
    try {
      const rawText = await file.text();
      const parsed = parseQuotePricingDraftImport(rawText, canonicalId);
      if (parsed.ok === false) {
        setLocalError(
          'error' in parsed
            ? parsed.error
            : 'Arquivo de rascunho inválido.'
        );
        return;
      }

      const importedDraft = parsed.draft;
      applyDraftPayloadToForm(importedDraft);
      saveQuotePricingDraft(canonicalId, {
        ...importedDraft,
        baseVersion: Math.max(
          1,
          Number(order.version ?? importedDraft.baseVersion ?? 1) || 1
        ),
      });
      setBaseVersion(Math.max(1, Number(order.version ?? 1) || 1));
      setHasUnsavedChanges(true);
      setRestoredDraftSavedAt(importedDraft.savedAtIso);
      setPostSaveSummary(null);
      setActionFeedback(
        `Rascunho importado com sucesso (${importedDraft.editableItems.length} itens${
          parsed.protocol ? ` de ${parsed.protocol}` : ''
        }). Confira os valores e clique em "Salvar" para gravar no banco de dados.`
      );
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? `Falha ao ler o arquivo de rascunho: ${err.message}`
          : 'Não foi possível ler o arquivo de rascunho selecionado.'
      );
    }
  };

  const buildCurrentPdfInput = () => ({
    protocol: order.protocol,
    createdAt: order.createdAt,
    validityDate,
    vehicleInfo: order.vehicleInfo,
    vehicleModel,
    vehicleEngine,
    vehicleYear,
    licensePlate,
    chassis,
    customerName: effectiveCustomerName,
    customerDocument,
    customerContact,
    customerPhone: effectiveCustomerPhone,
    customerAddress,
    customerNeighborhood,
    customerZipCode,
    cityState: customerCityState || order.cityState,
    sellerName,
    invoicePaymentType: effectivePaymentTypeForDetails || undefined,
    paymentInstallments: effectiveInstallmentsToPersist,
    paymentCardBrand: effectiveCardBrandToPersist,
    invoiceDescription,
    paymentTerms,
    deliveryLeadTime,
    nfeNumber,
    nfeStatus,
    notes: sellerNote,
    discountPercent: financials.discountPercent,
    freightCost: financials.freightCost,
    items: itemsWithUpdatedValues.map((it) => ({
      sku: it.sku,
      catalogSku: it.catalogSku,
      name: it.name,
      description: it.description,
      brand: it.brand,
      quantity: it.quantity,
      unitPrice: it.unitPrice ?? 0,
      itemType: it.itemType,
      madeToOrder: it.madeToOrder,
    })),
    companyProfile,
  });

  const buildCanonicalProposalSavePayload = (
    targetStatus: QuotePdfAutoSaveTargetStatus
  ) => ({
    canonicalId,
    expectedVersion: baseVersion,
    targetStatus,
    items: itemsWithUpdatedValues,
    discountPercent: financials.discountPercent,
    freightCost: financials.freightCost,
    paymentTerms,
    deliveryLeadTime,
    notes: sellerNote,
    customerDetails: {
      name: effectiveCustomerName,
      phone: effectiveCustomerPhone,
      document: customerDocument,
      contactName: customerContact,
      address: customerAddress,
      neighborhood: customerNeighborhood,
      zipCode: customerZipCode,
      cityState: customerCityState,
    },
    vehicleDetails: {
      model: vehicleModel,
      engine: vehicleEngine,
      year: vehicleYear,
      licensePlate,
      chassis,
    },
    invoiceDetails: {
      sellerName,
      validityDate: formatValidityDatePtBr(
        validityDate,
        DEFAULT_QUOTE_VALIDITY_DAYS
      ),
      invoicePaymentType,
      paymentInstallments: effectiveInstallmentsToPersist,
      paymentCardBrand: effectiveCardBrandToPersist,
      invoiceDescription,
      nfeNumber,
      nfeStatus,
      operationNatureId,
      operationNatureDescription,
      operationCfop,
      ...(operationNatureType ? { operationNatureType } : {}),
    },
  });

  const handleGeneratePdf = async () => {
    if (
      saveInFlightRef.current ||
      pdfEmissionGuardRef.current.isLocked() ||
      isSaving ||
      isGeneratingPdf
    ) {
      return;
    }

    // Captura contexto imutável no início da operação (independente do ciclo de vida do modal)
    const opCanonicalId = canonicalId;
    const opDeliveryLeadTime = deliveryLeadTime;
    const opWhatsappOpened = whatsappOpenedLocally;
    const opProposalVersionsLen = proposalVersions.length;
    const opOperatorLabel =
      currentOperatorLabel || sellerName.trim() || 'Operador ERP';

    setLocalError(null);
    setActionFeedback(null);
    setMirrorSyncWarning(null);
    setIsGeneratingPdf(true);

    try {
      const emissionResult = await executeVerifiedQuotePdfEmission({
        order,
        canonicalId: opCanonicalId,
        baseVersion,
        hasUnsavedChanges,
        hasRestoredDraft: Boolean(restoredDraftSavedAt),
        hasRemoteConflict: Boolean(remoteConflict),
        financialsValid: financials.valid,
        financialsErrors: financials.errors,
        companyProfile,
        operatorLabel: opOperatorLabel,
        guard: pdfEmissionGuardRef.current,
        flushLocalDraft: () => {
          if (latestDraftRef.current) {
            skipFlushRef.current = false;
            saveQuotePricingDraft(opCanonicalId, latestDraftRef.current.payload);
          }
        },
        fetchConfirmedProposalFromServer: onFetchConfirmedProposal,
        onRemoteVersionMismatch,
        saveCanonicalProposal: onSaveCanonicalProposal
          ? (targetStatus) =>
              onSaveCanonicalProposal(
                buildCanonicalProposalSavePayload(targetStatus)
              )
          : undefined,
        onCanonicalSaveConfirmed: (confirmedRecord, meta) => {
          const confirmedProposalVersion =
            confirmedRecord.proposal.proposalVersionNumber ??
            (opProposalVersionsLen + 1);
          const confirmedFinancials = calculateProposalFinancials(
            confirmedRecord.items.map((it, idx) => ({
              lineId: ensureQuoteLineId(it.lineId, idx),
              sku: it.sku,
              name: it.name,
              quantity: it.quantity,
              unitPrice: it.unitPrice,
              unitCost: it.unitCost,
              madeToOrder: it.madeToOrder,
              itemType: it.itemType,
              brand: it.brand,
              serviceId: it.serviceId,
              catalogProductId: it.catalogProductId,
              catalogSku: it.catalogSku,
            })),
            confirmedRecord.proposal.discountPercent,
            confirmedRecord.proposal.freightCost
          );
          const confirmedPaymentSummary = formatPaymentDetailsSummary({
            paymentTerms: confirmedRecord.proposal.paymentTerms,
            invoicePaymentType: confirmedRecord.proposal.invoicePaymentType,
            paymentInstallments: confirmedRecord.proposal.paymentInstallments,
            paymentCardBrand: confirmedRecord.proposal.paymentCardBrand,
            finalTotal: confirmedFinancials.finalTotal,
          });

          skipFlushRef.current = true;
          clearQuotePricingDraft(opCanonicalId);

          if (!isMountedRef.current) return;

          setBaseVersion(confirmedRecord.version);
          setHasUnsavedChanges(false);
          setRestoredDraftSavedAt(null);
          if (meta.partialMirrorFailure && meta.mirrorWarning) {
            setMirrorSyncWarning(meta.mirrorWarning);
          }

          setPostSaveSummary(
            buildCommercialProposalSummary({
              proposalVersionNumber: confirmedProposalVersion,
              savedAt: confirmedRecord.updatedAt,
              canonicalStatus: confirmedRecord.canonicalStatus,
              statusLabel:
                CANONICAL_STATUS_METADATA[confirmedRecord.canonicalStatus]
                  ?.label ?? confirmedRecord.canonicalStatus,
              financials: confirmedFinancials,
              paymentTerms: confirmedPaymentSummary,
              deliveryLeadTime:
                confirmedRecord.proposal.deliveryLeadTime ||
                opDeliveryLeadTime ||
                DEFAULT_DELIVERY_LEAD_TIME,
              customerPhone: confirmedRecord.customer.phone,
              whatsappOpenedLocally: opWhatsappOpened,
            })
          );
        },
        generatePdf: generateQuoteClientPdf,
        onEmissionRecorded: (emission) => {
          if (isMountedRef.current) {
            setLastPdfEmission(emission);
            if (emission.partialMirrorFailure && emission.mirrorWarning) {
              setMirrorSyncWarning(emission.mirrorWarning);
            }
          }
          onRecordPdfEmission?.(emission);
        },
      });

      if (!isMountedRef.current) return;

      if (!emissionResult.ok) {
        if (!emissionResult.ignoredDuplicate) {
          if (!emissionResult.savedBeforePdfFailure) {
            skipFlushRef.current = false;
          }
          if (emissionResult.partialMirrorFailure && emissionResult.mirrorWarning) {
            setMirrorSyncWarning(emissionResult.mirrorWarning);
          }
          setLocalError(emissionResult.errorMessage);
        }
        return;
      }

      if (emissionResult.partialMirrorFailure && emissionResult.mirrorWarning) {
        setMirrorSyncWarning(emissionResult.mirrorWarning);
      } else {
        setMirrorSyncWarning(null);
      }
      setActionFeedback(emissionResult.message);
    } finally {
      if (isMountedRef.current) {
        setIsGeneratingPdf(false);
      }
    }
  };

  const handleCopyNfeSummary = async () => {
    setLocalError(null);
    const summaryText = buildNfeSummaryText({
      ...buildCurrentPdfInput(),
      operationNatureDescription,
      operationCfop,
      operationNatureType,
    });
    try {
      await navigator.clipboard.writeText(summaryText);
      setActionFeedback(
        'Resumo fiscal para emissão de NF-e/NFS-e copiado para a área de transferência.'
      );
    } catch {
      setLocalError(
        'Não foi possível copiar automaticamente. Verifique as permissões do navegador.'
      );
    }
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
          paymentTerms: formattedPaymentSummary,
          deliveryLeadTime,
          customerPhone: effectiveCustomerPhone,
          whatsappOpenedLocally: true,
        })
      );
    }
  };

  // AÇÃO 1 (SALVAR PROPOSTA) e AÇÃO 4 (CONFIRMAR ENVIO REALIZADO)
  const persistProposal = async (
    targetStatus: 'proposta_preparada' | 'proposta_enviada_confirmada'
  ) => {
    if (
      saveInFlightRef.current ||
      pdfEmissionGuardRef.current.isLocked() ||
      isSaving ||
      isGeneratingPdf
    ) {
      return;
    }

    setLocalError(null);
    setMirrorSyncWarning(null);
    if (!financials.valid) {
      setLocalError(financials.errors.join(' '));
      return;
    }

    const opCanonicalId = canonicalId;
    saveInFlightRef.current = true;
    try {
      // Garante flush síncrono imediato antes da gravação remota (nunca perde a última digitação se falhar)
      if (hasUnsavedChanges && latestDraftRef.current && !skipFlushRef.current) {
        saveQuotePricingDraft(opCanonicalId, latestDraftRef.current.payload);
      }

      if (onSaveCanonicalProposal) {
        const res = await onSaveCanonicalProposal(
          buildCanonicalProposalSavePayload(targetStatus)
        );

        if (!res.ok) {
          if (isMountedRef.current) {
            setLocalError(
              res.errorMessage || 'Não foi possível salvar a proposta comercial.'
            );
          }
          return;
        }

        const nextProposalVersion =
          res.savedRecord?.proposal.proposalVersionNumber ??
          (proposalVersions.length + 1);
        const savedAt = res.savedRecord?.updatedAt ?? new Date().toISOString();

        skipFlushRef.current = true;
        clearQuotePricingDraft(opCanonicalId);

        if (!isMountedRef.current) return;

        setBaseVersion(res.savedRecord?.version ?? baseVersion + 1);
        setHasUnsavedChanges(false);
        setRestoredDraftSavedAt(null);

        const hasPartialMirror = Boolean(
          res.partialMirrorFailure ||
            res.savedRecord?.syncMeta?.mirrorStatus === 'pending_recovery'
        );
        if (hasPartialMirror && res.savedRecord) {
          setMirrorSyncWarning(buildPartialMirrorWarningMessage(res.savedRecord));
        } else {
          setMirrorSyncWarning(null);
        }

        const summary = buildCommercialProposalSummary({
          proposalVersionNumber: nextProposalVersion,
          savedAt,
          canonicalStatus: targetStatus,
          statusLabel: CANONICAL_STATUS_METADATA[targetStatus].label,
          financials,
          paymentTerms: formattedPaymentSummary,
          deliveryLeadTime,
          customerPhone: effectiveCustomerPhone,
          whatsappOpenedLocally,
        });
        setPostSaveSummary(summary);

        const baseFeedback =
          targetStatus === 'proposta_enviada_confirmada'
            ? `Envio confirmado pelo operador! Proposta v${nextProposalVersion} registrada como "${CANONICAL_STATUS_METADATA[targetStatus].label}".`
            : `Proposta v${nextProposalVersion} salva como "${CANONICAL_STATUS_METADATA[targetStatus].label}". Envio ainda não confirmado.`;
        setActionFeedback(
          hasPartialMirror
            ? `${baseFeedback} Atenção: sincronização parcial — espelho "orders" pendente de recuperação.`
            : baseFeedback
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
      skipFlushRef.current = true;
      clearQuotePricingDraft(opCanonicalId);
      if (!isMountedRef.current) return;
      setHasUnsavedChanges(false);
      setRestoredDraftSavedAt(null);
      setActionFeedback(
        targetStatus === 'proposta_enviada_confirmada'
          ? 'Envio confirmado pelo operador e salvo.'
          : 'Proposta salva para revisão.'
      );
    } finally {
      saveInFlightRef.current = false;
    }
  };

  const handleApplyCommercialTermsToBatch = async () => {
    if (
      !order.batchId ||
      !onApplyBatchCommercialTerms ||
      isApplyingBatchTerms
    ) {
      return;
    }
    setIsApplyingBatchTerms(true);
    setBatchTermsFeedback(null);
    try {
      const res = await onApplyBatchCommercialTerms(order.batchId, {
        sellerName: sellerName.trim() || undefined,
        paymentTerms: paymentTerms.trim() || undefined,
        deliveryLeadTime: deliveryLeadTime.trim() || undefined,
        validityDate: formatValidityDatePtBr(
          validityDate,
          DEFAULT_QUOTE_VALIDITY_DAYS
        ),
        freightCost: financials.freightCost,
        discountPercent: financials.discountPercent,
        invoicePaymentType: effectivePaymentTypeForDetails || undefined,
        paymentInstallments: effectiveInstallmentsToPersist,
        paymentCardBrand: effectiveCardBrandToPersist,
        invoiceDescription: invoiceDescription.trim() || undefined,
        operationNatureId: operationNatureId.trim() || undefined,
        operationNatureDescription:
          operationNatureDescription.trim() || undefined,
        operationCfop: operationCfop.trim() || undefined,
        operationNatureType,
      });
      setBatchTermsFeedback({
        type: res.ok ? 'success' : 'error',
        message: res.message,
      });
    } catch (err) {
      setBatchTermsFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Falha ao replicar condições comerciais ao lote.',
      });
    } finally {
      setIsApplyingBatchTerms(false);
    }
  };

  const hasMultiVehicleBatch =
    Boolean(order.batchId) && batchSiblingOrders.length > 1;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-quote-title"
      data-testid="quote-pricing-modal"
    >
      <div
        ref={modalDialogRef}
        tabIndex={-1}
        className="bg-[#111827] border border-slate-700 rounded-xl max-w-6xl w-full max-h-[94vh] flex flex-col overflow-hidden shadow-2xl outline-none"
      >
        {/* Corpo rolável */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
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
                    Rascunho salvo localmente
                  </span>
                </>
              )}
            </div>
            <h3
              id="modal-quote-title"
              className="text-lg font-bold text-white mt-1 break-words"
            >
              Precificação Comercial e Proposta — {effectiveCustomerName}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 break-words">
              Veículo/Máquina:{' '}
              <span className="text-slate-200 font-medium">
                {vehicleModel
                  ? [vehicleModel, vehicleEngine, vehicleYear, licensePlate ? `Placa ${licensePlate}` : '']
                      .filter(Boolean)
                      .join(' · ')
                  : order.vehicleInfo}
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
          <div className="flex items-center gap-1.5 shrink-0">
            <input
              ref={draftImportInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleDraftImportFileChange(e)}
              className="hidden"
              data-testid="import-quote-draft-file-input"
            />
            <button
              type="button"
              data-testid="export-quote-draft-btn"
              onClick={handleExportDraftBackup}
              title="Baixar arquivo .json com todos os valores e itens desta cotação para transferir ou fazer backup"
              className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden sm:inline">Backup (.json)</span>
            </button>
            <button
              type="button"
              data-testid="import-quote-draft-btn"
              onClick={() => draftImportInputRef.current?.click()}
              title="Carregar rascunho .json exportado de outro computador"
              className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">Importar (.json)</span>
            </button>
            <button
              type="button"
              disabled={isModalCloseLocked}
              onClick={handleSafeClose}
              title={
                isModalCloseLocked
                  ? 'Aguarde a conclusão do salvamento/emissão do PDF antes de fechar.'
                  : 'Fechar janela de cotação'
              }
              aria-label="Fechar janela de cotação"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Barra de Navegação entre Veículos do Lote + Replicação de Condições Comerciais */}
        {hasMultiVehicleBatch && (
          <div
            data-testid="pricing-modal-batch-bar"
            className="rounded-xl border border-slate-800 bg-[#0B0F17] px-3.5 py-3 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-orange-400">
                  <Truck className="w-3.5 h-3.5" />
                  <span>
                    Lote {order.batchCode || order.protocol.replace(/-V\d+$/i, '')}
                  </span>
                </span>
                <span className="text-slate-600">&middot;</span>
                <span className="text-slate-300 tabular-nums">
                  {batchSiblingOrders.length} veículos neste atendimento
                </span>
                {order.batchLabel && (
                  <>
                    <span className="text-slate-600">&middot;</span>
                    <span className="text-slate-400">{order.batchLabel}</span>
                  </>
                )}
              </div>

              {onApplyBatchCommercialTerms && (
                <button
                  type="button"
                  data-testid="apply-batch-commercial-terms-btn"
                  disabled={isApplyingBatchTerms}
                  onClick={() => void handleApplyCommercialTermsToBatch()}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-800/90 hover:bg-slate-700 disabled:opacity-50 text-slate-100 text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Replica vendedor, pagamento, prazo, validade, frete, desconto e natureza de operação para todos os veículos em aberto deste lote"
                >
                  {isApplyingBatchTerms ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-400" />
                  ) : (
                    <SlidersHorizontal className="w-3.5 h-3.5 text-orange-400" />
                  )}
                  <span>
                    {isApplyingBatchTerms
                      ? 'Aplicando ao lote...'
                      : 'Aplicar condições comerciais a todo o lote'}
                  </span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {batchSiblingOrders.map((sibling, idx) => {
                const siblingKey = sibling.canonicalId || sibling.id;
                const isActiveSibling =
                  siblingKey === (order.canonicalId || order.id);
                const siblingStatus = getEffectiveCanonicalStatus(sibling);
                const vIdx = sibling.batchIndex ?? idx + 1;
                const shortTitle =
                  sibling.vehicleModel ||
                  sibling.vehicleInfo ||
                  `Veículo ${vIdx}`;
                const plateHint = sibling.licensePlate
                  ? ` · ${sibling.licensePlate}`
                  : '';

                return (
                  <button
                    key={siblingKey}
                    type="button"
                    data-testid={`batch-sibling-tab-${vIdx}`}
                    disabled={
                      isActiveSibling ||
                      !onSelectBatchSibling ||
                      isModalCloseLocked
                    }
                    onClick={() => {
                      if (
                        !isActiveSibling &&
                        onSelectBatchSibling &&
                        !isModalCloseLocked
                      ) {
                        setBatchTermsFeedback(null);
                        onSelectBatchSibling(sibling);
                      }
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-2 border ${
                      isActiveSibling
                        ? 'bg-orange-500 border-orange-400 text-slate-950 font-bold cursor-default'
                        : 'bg-[#111827] border-slate-800 hover:border-slate-600 text-slate-200 hover:text-white cursor-pointer'
                    }`}
                  >
                    <span className="font-mono text-[11px] tabular-nums">
                      V{vIdx}
                    </span>
                    <span className="truncate max-w-[190px]">
                      {shortTitle}
                      {plateHint}
                    </span>
                    <span
                      className={`text-[10px] ${
                        isActiveSibling
                          ? 'text-slate-900/80'
                          : siblingStatus === 'venda_concluida'
                          ? 'text-emerald-400'
                          : siblingStatus === 'cancelado'
                          ? 'text-rose-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {CANONICAL_STATUS_METADATA[siblingStatus].shortLabel}
                    </span>
                  </button>
                );
              })}
            </div>

            {batchTermsFeedback && (
              <div
                role="status"
                data-testid="batch-terms-feedback"
                className={`rounded-lg px-3 py-2 text-[11px] border flex items-center justify-between gap-2 ${
                  batchTermsFeedback.type === 'success'
                    ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                    : 'bg-rose-950/60 border-rose-500/40 text-rose-200'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {batchTermsFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  )}
                  <span>{batchTermsFeedback.message}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setBatchTermsFeedback(null)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                  aria-label="Fechar aviso do lote"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Faixa de Rascunho Local Restaurado */}
        {restoredDraftSavedAt && (
          <div
            role="status"
            data-testid="restored-local-draft-banner"
            className="bg-amber-950/50 border border-amber-500/40 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
          >
            <div className="flex items-start gap-2.5 text-amber-100">
              <Clock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong className="text-amber-200">
                  Rascunho local restaurado
                  {formatDraftSavedTimePtBr(restoredDraftSavedAt)
                    ? ` (salvo às ${formatDraftSavedTimePtBr(restoredDraftSavedAt)})`
                    : ''}
                  :
                </strong>{' '}
                suas edições anteriores foram mantidas automaticamente. Clique em{' '}
                <strong>Salvar Proposta</strong> para gravar no banco ou descarte para voltar à versão salva.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-auto">
              <button
                type="button"
                data-testid="export-restored-draft-btn"
                onClick={handleExportDraftBackup}
                className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-amber-400" />
                <span>Exportar (.json)</span>
              </button>
              <button
                type="button"
                data-testid="discard-local-draft-btn"
                onClick={handleDiscardLocalDraft}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                <span>Descartar rascunho</span>
              </button>
            </div>
          </div>
        )}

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
                  onClick={() => {
                    skipFlushRef.current = true;
                    clearQuotePricingDraft(canonicalId);
                    onReloadLatestVersion(remoteConflict.remoteRecord);
                  }}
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
                      {effectiveCustomerPhone || 'vazio'}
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
              {editableItems.length === 1 ? 'linha' : 'linhas'}):
            </h4>
            {canViewInternalCosts && (
            <button
              type="button"
              data-testid="toggle-internal-cost-margin-btn"
              onClick={() => setShowInternalCostMargin((prev) => !prev)}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                effectiveShowInternalCostMargin
                  ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                  : 'bg-[#0B0F17] border-slate-700 text-slate-400 hover:text-slate-200'
              }`}
            >
              {effectiveShowInternalCostMargin
                ? 'Ocultar custo e margem'
                : 'Mostrar custo e margem'}
            </button>
            )}
          </div>

          <div className="space-y-3">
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
                  className={`bg-[#0B0F17] border rounded-lg p-3.5 space-y-3 ${
                    rowErrors.length > 0
                      ? 'border-rose-500/60'
                      : computedLine?.isLineBelowCost
                        ? 'border-amber-500/50'
                        : 'border-slate-800'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                          <span className="text-slate-500">#{idx + 1}</span>
                          <span
                            className={`text-[11px] font-bold uppercase ${
                              item.itemType === 'service'
                                ? 'text-cyan-400'
                                : 'text-slate-400'
                            }`}
                          >
                            {item.itemType === 'service' ? 'SERVIÇO' : 'PEÇA'}
                          </span>
                          <span className="font-bold text-orange-400">
                            {item.catalogSku || item.sku}
                          </span>
                          {item.itemType !== 'service' &&
                            (item.brand || linkedProduct?.brand) &&
                            (item.brand || linkedProduct?.brand || '')
                              .trim()
                              .toUpperCase() !== 'NOVO' && (
                              <>
                                <span className="text-slate-600">&middot;</span>
                                <span className="text-[11px] text-slate-300">
                                  Marca:{' '}
                                  <strong className="text-white uppercase">
                                    {(item.brand || linkedProduct?.brand || '').trim()}
                                  </strong>
                                </span>
                              </>
                            )}
                          {item.itemType === 'service' ? (
                            <span className="text-[11px] font-semibold text-cyan-400 inline-flex items-center gap-1">
                              <Wrench className="w-3.5 h-3.5" />
                              <span>Mão de obra (sem baixa física)</span>
                            </span>
                          ) : (
                            linkedProduct && (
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
                            )
                          )}
                          {insufficientPreview && (
                            <span className="text-[11px] text-rose-400 font-semibold">
                              Saldo insuficiente para venda imediata
                            </span>
                          )}
                        </div>
                        <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-2">
                          <div>
                            <label
                              htmlFor={`item-name-${lineId}`}
                              className="block text-[10px] font-medium text-slate-400 mb-0.5"
                            >
                              {item.itemType === 'service'
                                ? 'Nome do Serviço'
                                : 'Nome da Peça'}{' '}
                              (Destaque no PDF)
                            </label>
                            <input
                              id={`item-name-${lineId}`}
                              data-testid={`modal-item-name-${lineId}`}
                              type="text"
                              value={item.name}
                              onChange={(e) =>
                                handleItemNameChange(lineId, e.target.value)
                              }
                              placeholder="Nome da peça ou serviço"
                              className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2.5 py-1.5 text-xs font-semibold text-white outline-none"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`item-desc-${lineId}`}
                              className="block text-[10px] font-medium text-slate-400 mb-0.5"
                            >
                              Descrição Complementar (opcional — abaixo do nome no PDF)
                            </label>
                            <input
                              id={`item-desc-${lineId}`}
                              data-testid={`modal-item-description-${lineId}`}
                              type="text"
                              value={item.description ?? ''}
                              onChange={(e) =>
                                handleItemDescriptionChange(lineId, e.target.value)
                              }
                              placeholder="Ex.: Medida, aplicação, lado, observação técnica..."
                              className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 outline-none"
                            />
                          </div>
                        </div>
                      </div>

                      {editableItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveItemRow(lineId)}
                          title="Remover linha da proposta"
                          aria-label={`Remover linha ${item.name}`}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 transition-colors shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    <div
                      className={`grid gap-3 items-end ${
                        effectiveShowInternalCostMargin
                          ? 'grid-cols-2 md:grid-cols-4'
                          : 'grid-cols-2 sm:grid-cols-3'
                      }`}
                    >
                      <div className="min-w-0">
                        <label
                          htmlFor={`qty-${lineId}`}
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Qtd
                        </label>
                        <input
                          id={`qty-${lineId}`}
                          data-testid={`modal-qty-${lineId}`}
                          type="text"
                          inputMode="decimal"
                          value={qtyInputsByLine[lineId] ?? formatDecimalForEdit(item.quantity)}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) =>
                            handleQuantityInputChange(lineId, e.target.value)
                          }
                          title="Digite qualquer quantidade (ex.: 30, 100 ou 1,5)"
                          placeholder="1"
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2.5 py-1.5 text-sm font-mono text-white outline-none tabular-nums"
                        />
                      </div>

                      {effectiveShowInternalCostMargin && (
                        <div className="min-w-0">
                          <label
                            htmlFor={`unit-cost-${lineId}`}
                            className="block text-[11px] text-slate-400 mb-1"
                          >
                            Custo Int. (R$)
                          </label>
                          <input
                            id={`unit-cost-${lineId}`}
                            data-testid={`modal-unit-cost-${lineId}`}
                            type="text"
                            inputMode="decimal"
                            placeholder="0,00"
                            value={costInputsByLine[lineId] ?? ''}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) =>
                              handleCostInputChange(lineId, e.target.value)
                            }
                            className="w-full bg-[#111827] border border-slate-700 focus:border-cyan-500 rounded-md px-2.5 py-1.5 text-sm font-mono text-slate-200 outline-none tabular-nums"
                          />
                        </div>
                      )}

                      <div className="min-w-0">
                        <label
                          htmlFor={`unit-price-${lineId}`}
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Venda Unit. (R$)
                        </label>
                        <input
                          id={`unit-price-${lineId}`}
                          data-testid={`modal-unit-price-${lineId}`}
                          type="text"
                          inputMode="decimal"
                          placeholder="0,00"
                          value={priceInputsByLine[lineId] ?? ''}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) =>
                            handlePriceInputChange(lineId, e.target.value)
                          }
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2.5 py-1.5 text-sm font-mono text-white outline-none tabular-nums"
                        />
                      </div>

                      <div className="col-span-2 sm:col-span-1 min-w-0 bg-[#111827]/90 border border-slate-800 rounded-md px-3 py-1.5 text-right">
                        <span className="block text-[11px] text-slate-400">
                          Subtotal Linha
                        </span>
                        <span className="block text-sm font-mono font-bold text-emerald-400 tabular-nums whitespace-nowrap">
                          {formatCurrencyBRL(computedLine?.lineSubtotal ?? 0)}
                        </span>
                        {effectiveShowInternalCostMargin &&
                          computedLine &&
                          computedLine.lineCost > 0 && (
                            <span
                              className={`block text-[10px] font-mono tabular-nums whitespace-nowrap ${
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
                    </div>
                  </div>

                  {/* Vínculo ao Catálogo + Marca opcional + Sob Encomenda */}
                  {item.itemType === 'service' ? (
                    <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-cyan-300/90">
                      <span>
                        Coluna Tipo / Marca no PDF:{' '}
                        <strong className="font-mono text-white">SERVIÇO</strong>
                      </span>
                      <span className="text-slate-400">
                        Somado separadamente em &ldquo;Valor Serviços&rdquo; no PDF e na NFS-e
                      </span>
                    </div>
                  ) : (
                    <div className="pt-2 border-t border-slate-800/80 space-y-2.5">
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                        <div className="md:col-span-5">
                          <label
                            htmlFor={`item-brand-${lineId}`}
                            className="block text-[10px] font-medium text-slate-400 mb-0.5"
                          >
                            Marca (opcional &middot; vazio exibe{' '}
                            <strong className="text-slate-200">PEÇA</strong> no PDF)
                          </label>
                          <input
                            id={`item-brand-${lineId}`}
                            data-testid={`modal-item-brand-${lineId}`}
                            type="text"
                            value={
                              item.brand &&
                              item.brand.trim().toUpperCase() !== 'NOVO'
                                ? item.brand
                                : ''
                            }
                            onChange={(e) =>
                              handleItemBrandChange(lineId, e.target.value)
                            }
                            placeholder="Deixe vazio para exibir PEÇA no PDF"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none"
                          />
                        </div>

                        <div className="md:col-span-7 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2.5">
                          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none whitespace-nowrap">
                            <input
                              type="checkbox"
                              data-testid={`modal-mto-${lineId}`}
                              checked={Boolean(item.madeToOrder)}
                              onChange={(e) =>
                                handleToggleMadeToOrder(lineId, e.target.checked)
                              }
                              className="rounded border-slate-600 bg-[#111827] text-orange-500 focus:ring-orange-500"
                            />
                            <span>Sob Encomenda</span>
                          </label>

                          <StockLinkCombobox
                            id={`link-catalog-${lineId}`}
                            testId={`link-catalog-select-${idx + 1}`}
                            products={catalogProducts}
                            selectedProductId={item.catalogProductId || ''}
                            autoMatchInfo={autoMatchedByLine[lineId] || null}
                            suggestedCandidates={
                              stockSuggestionsByLine[lineId] || []
                            }
                            onSelectProduct={(productId) =>
                              handleLinkCatalogProductToRow(lineId, productId)
                            }
                            onConfirmAutoMatch={() =>
                              handleConfirmAutoMatch(lineId)
                            }
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {rowErrors.length > 0 && (
                    <p className="text-[11px] text-rose-400 font-medium">
                      {rowErrors.join(' ')}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {/* Busca Inteligente Unificada de Peças e Serviços Cadastrados */}
          <UnifiedCatalogSmartSearch
            products={catalogProducts}
            services={activeCatalogServices}
            onAddProduct={handleAddCatalogProductFromSearch}
            onAddService={handleAddCatalogServiceFromSearch}
          />

          {/* Incluir Peça ou Serviço Avulso (fora do cadastro — PC-AV-XX / SVR-AV-XX) */}
          <div
            className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5 space-y-3"
            data-testid="add-service-item-bar"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-orange-300 inline-flex items-center gap-1.5">
                {adhocItemType === 'service' ? (
                  <Wrench className="w-3.5 h-3.5 text-cyan-400" />
                ) : (
                  <Package className="w-3.5 h-3.5 text-orange-400" />
                )}
                <span>Incluir Peça ou Serviço Avulso (fora do cadastro)</span>
              </span>

              <div className="flex items-center gap-1 p-0.5 bg-[#111827] border border-slate-800 rounded-lg">
                <button
                  type="button"
                  data-testid="modal-adhoc-type-part-btn"
                  onClick={() => setAdhocItemType('part')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    adhocItemType === 'part'
                      ? 'bg-orange-500 text-slate-950 font-bold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Peça Avulsa ({getNextAdhocItemCode(editableItems, 'part')})
                </button>
                <button
                  type="button"
                  data-testid="modal-adhoc-type-service-btn"
                  onClick={() => setAdhocItemType('service')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    adhocItemType === 'service'
                      ? 'bg-cyan-500 text-slate-950 font-bold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Serviço Avulso ({getNextAdhocItemCode(editableItems, 'service')})
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2">
              <div className="lg:col-span-4">
                <input
                  type="text"
                  data-testid="modal-adhoc-name-input"
                  value={adhocItemName}
                  onChange={(e) => setAdhocItemName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddAdhocItem();
                    }
                  }}
                  placeholder={
                    adhocItemType === 'service'
                      ? 'Nome do serviço (ex.: TROCA DE CORREIA)...'
                      : 'Nome da peça (ex.: MANGUEIRA HIDRÁULICA)...'
                  }
                  aria-label="Nome do item avulso"
                  className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none"
                />
              </div>

              <div className={adhocItemType === 'part' ? 'lg:col-span-3' : 'lg:col-span-5'}>
                <input
                  type="text"
                  data-testid="modal-adhoc-description-input"
                  value={adhocItemDescription}
                  onChange={(e) => setAdhocItemDescription(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddAdhocItem();
                    }
                  }}
                  placeholder="Descrição complementar (opcional — sai abaixo no PDF)"
                  aria-label="Descrição do item avulso"
                  className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none"
                />
              </div>

              {adhocItemType === 'part' && (
                <div className="lg:col-span-2">
                  <input
                    type="text"
                    data-testid="modal-adhoc-brand-input"
                    value={adhocItemBrand}
                    onChange={(e) => setAdhocItemBrand(e.target.value)}
                    placeholder="Marca (opc. / PEÇA)"
                    aria-label="Marca opcional da peça avulsa"
                    className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white placeholder:text-slate-500 outline-none"
                  />
                </div>
              )}

              <div className="sm:col-span-2 lg:col-span-3 flex items-center gap-1.5">
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label="Diminuir quantidade"
                    disabled={parseFlexibleQuantity(adhocItemQty, 1) <= 1}
                    onClick={() => {
                      const curr = parseFlexibleQuantity(adhocItemQty, 1);
                      setAdhocItemQty(
                        formatDecimalForEdit(
                          Math.max(MIN_LINE_QUANTITY, roundQuantity(curr - 1, 4))
                        )
                      );
                    }}
                    className="w-7 h-8 rounded-md bg-[#111827] hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <input
                    type="text"
                    inputMode="decimal"
                    data-testid="modal-adhoc-qty-input"
                    value={adhocItemQty}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) =>
                      setAdhocItemQty(sanitizeDecimalInputDraft(e.target.value))
                    }
                    onBlur={() => {
                      setAdhocItemQty(
                        formatDecimalForEdit(parseFlexibleQuantity(adhocItemQty, 1))
                      );
                    }}
                    aria-label="Quantidade do item avulso"
                    title="Digite qualquer quantidade (ex.: 30, 100 ou 1,5)"
                    className="w-16 h-8 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-1 text-xs font-mono text-center text-white outline-none tabular-nums"
                  />
                  <button
                    type="button"
                    aria-label="Aumentar quantidade"
                    onClick={() => {
                      const curr = parseFlexibleQuantity(adhocItemQty, 1);
                      setAdhocItemQty(
                        formatDecimalForEdit(roundQuantity(curr + 1, 4))
                      );
                    }}
                    className="w-7 h-8 rounded-md bg-[#111827] hover:bg-slate-800 border border-slate-700 text-slate-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>

                <input
                  type="text"
                  inputMode="decimal"
                  value={adhocItemPrice}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) =>
                    setAdhocItemPrice(sanitizeDecimalInputDraft(e.target.value))
                  }
                  placeholder="R$ (opc.)"
                  aria-label="Valor unitário do item avulso"
                  className="flex-1 min-w-[78px] bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2 py-2 text-xs font-mono text-white outline-none tabular-nums"
                />

                <button
                  type="button"
                  data-testid="add-custom-service-btn"
                  onClick={handleAddAdhocItem}
                  disabled={!adhocItemName.trim()}
                  className={`px-3 py-2 rounded-lg disabled:opacity-40 font-semibold text-xs inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer border ${
                    adhocItemType === 'service'
                      ? 'bg-slate-800 hover:bg-slate-700 border-cyan-500/40 text-cyan-300'
                      : 'bg-slate-800 hover:bg-slate-700 border-orange-500/40 text-orange-300'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Incluir</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Desconto, Frete e Condições Comerciais */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-800">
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
              type="text"
              inputMode="decimal"
              placeholder="0"
              value={discountInput}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                setHasUnsavedChanges(true);
                setDiscountInput(sanitizeDecimalInputDraft(e.target.value));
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
              type="text"
              inputMode="decimal"
              placeholder="0,00"
              value={freightInput}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                setHasUnsavedChanges(true);
                setFreightInput(sanitizeDecimalInputDraft(e.target.value));
              }}
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm font-mono text-white outline-none tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor="quote-leadtime-input"
              className="block text-xs font-medium text-slate-400 mb-1"
            >
              Prazo de Entrega
            </label>
            <DeliveryLeadTimeSelect
              id="quote-leadtime-input"
              dataTestId="quote-leadtime-select"
              value={deliveryLeadTime}
              onChange={(nextValue) => {
                setHasUnsavedChanges(true);
                setDeliveryLeadTime(nextValue);
              }}
            />
          </div>

          <div>
            <label
              htmlFor="quote-payment-select"
              className="block text-xs font-medium text-slate-400 mb-1"
            >
              Forma de Pagamento
            </label>
            <select
              id="quote-payment-select"
              data-testid="quote-payment-select"
              value={
                isCustomPaymentTerms
                  ? CUSTOM_PAYMENT_OPTION
                  : matchStandardPaymentOption(paymentTerms) ||
                    CUSTOM_PAYMENT_OPTION
              }
              onChange={(e) => handlePaymentTermsSelectChange(e.target.value)}
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
            >
              {INVOICE_PAYMENT_TYPES.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
              <option value={CUSTOM_PAYMENT_OPTION}>
                Outra (personalizada)
              </option>
            </select>
          </div>

          {/* Detalhes unificados do pagamento: Personalizado, Parcelas (12x Crédito / 6x Boleto) e Bandeiras */}
          {(isCustomPaymentTerms ||
            maxInstallmentsForCurrentType > 1 ||
            showCardBrandSelector) && (
            <div
              data-testid="unified-payment-details-panel"
              className="sm:col-span-2 lg:col-span-4 rounded-xl border border-slate-800 bg-[#0B0F17] p-3.5 space-y-3"
            >
              {isCustomPaymentTerms && (
                <div>
                  <label
                    htmlFor="quote-payment-input"
                    className="block text-[11px] text-slate-400 mb-1"
                  >
                    Condição de Pagamento Personalizada
                  </label>
                  <input
                    id="quote-payment-input"
                    data-testid="quote-payment-custom-input"
                    type="text"
                    value={paymentTerms}
                    onChange={(e) => {
                      setHasUnsavedChanges(true);
                      setPaymentTerms(e.target.value);
                    }}
                    placeholder="Digite a condição personalizada (ex.: 50% entrada + 50% na retirada)..."
                    className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                  />
                </div>
              )}

              {maxInstallmentsForCurrentType > 1 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end">
                  <div>
                    <label
                      htmlFor="quote-payment-installments"
                      className="block text-[11px] font-medium text-slate-300 mb-1"
                    >
                      Parcelamento sem juros (
                      {maxInstallmentsForCurrentType === 12
                        ? 'Cartão de Crédito até 12x'
                        : 'Boleto Bancário até 6x'}
                      )
                    </label>
                    <select
                      id="quote-payment-installments"
                      data-testid="quote-payment-installments"
                      value={Math.min(
                        maxInstallmentsForCurrentType,
                        Math.max(1, paymentInstallments)
                      )}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setPaymentInstallments(
                          Math.min(
                            maxInstallmentsForCurrentType,
                            Math.max(1, Number(e.target.value) || 1)
                          )
                        );
                      }}
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs font-mono tabular-nums text-white outline-none"
                    >
                      {Array.from(
                        { length: maxInstallmentsForCurrentType },
                        (_, i) => i + 1
                      ).map((qty) => (
                        <option key={qty} value={qty}>
                          {formatInstallmentOptionLabel(
                            qty,
                            financials.finalTotal
                          )}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-1 lg:col-span-2 text-xs text-slate-400 pb-1">
                    Parcelas iguais calculadas automaticamente sobre o Total Geral ({formatCurrencyBRL(financials.finalTotal)}).
                  </div>
                </div>
              )}

              {showCardBrandSelector && (
                <div
                  data-testid="card-brand-section"
                  className={`space-y-2 ${
                    maxInstallmentsForCurrentType > 1
                      ? 'pt-2.5 border-t border-slate-800'
                      : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-300">
                      Bandeira do Cartão (
                      {effectivePaymentTypeForDetails === 'CARTÃO DE DÉBITO'
                        ? 'Débito'
                        : 'Crédito'}
                      )
                    </span>
                    {paymentCardBrand && (
                      <button
                        type="button"
                        onClick={() => {
                          setHasUnsavedChanges(true);
                          setPaymentCardBrand('');
                          setIsCustomCardBrand(false);
                        }}
                        className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
                      >
                        Limpar bandeira
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {CARD_BRANDS.map((brand) => {
                      const isOther = brand === 'Outra';
                      const isSelected = isOther
                        ? isCustomCardBrand
                        : !isCustomCardBrand &&
                          paymentCardBrand.toLowerCase() ===
                            brand.toLowerCase();
                      return (
                        <button
                          key={brand}
                          type="button"
                          data-testid={`card-brand-btn-${brand.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                          onClick={() => {
                            setHasUnsavedChanges(true);
                            if (isOther) {
                              if (isCustomCardBrand) {
                                setIsCustomCardBrand(false);
                                setPaymentCardBrand('');
                              } else {
                                setIsCustomCardBrand(true);
                                setPaymentCardBrand('');
                              }
                            } else {
                              setIsCustomCardBrand(false);
                              setPaymentCardBrand(isSelected ? '' : brand);
                            }
                          }}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            isSelected
                              ? 'bg-orange-500 text-slate-950 border-orange-400 font-bold'
                              : 'bg-[#111827] text-slate-200 border-slate-700 hover:border-slate-500 hover:text-white'
                          }`}
                        >
                          {brand}
                        </button>
                      );
                    })}
                  </div>

                  {isCustomCardBrand && (
                    <input
                      type="text"
                      data-testid="card-brand-custom-input"
                      value={paymentCardBrand}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setPaymentCardBrand(e.target.value);
                      }}
                      placeholder="Digite a bandeira do cartão (ex.: Good Card, Banese, Ticket Log)..."
                      className="w-full sm:max-w-sm bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    />
                  )}
                </div>
              )}

              {(maxInstallmentsForCurrentType > 1 || showCardBrandSelector) && (
                <div className="text-[11px] text-slate-400 pt-2 border-t border-slate-800/80">
                  Exibição no PDF, WhatsApp e NF-e:{' '}
                  <span
                    data-testid="payment-summary-preview"
                    className="text-slate-100 font-mono tabular-nums font-semibold"
                  >
                    {formattedPaymentSummary}
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="sm:col-span-2 lg:col-span-4">
            <div className="flex items-center justify-between gap-2 mb-1">
              <label
                htmlFor="quote-complementary-info-input"
                className="block text-xs font-medium text-slate-300"
              >
                Informações Complementares / Observações{' '}
                <span className="text-orange-400 font-semibold">(Exibidas no PDF)</span>
              </label>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {sellerNote.length}/1000
              </span>
            </div>
            <textarea
              id="quote-complementary-info-input"
              data-testid="quote-complementary-info-input"
              rows={3}
              maxLength={1000}
              value={sellerNote}
              onChange={(e) => {
                setHasUnsavedChanges(true);
                setSellerNote(e.target.value);
              }}
              placeholder="Ex.: Garantia de 90 dias para peças e serviços, condições de pagamento, retirada no balcão, informações técnicas ou observações importantes para o cliente..."
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-500 outline-none resize-y"
            />
          </div>
        </div>

        {/* Bloco Recolhível 1: Dados Completos do Cliente, Endereço & Veículo (PDF) */}
        <div className="border border-slate-800 rounded-xl bg-[#0B0F17]">
          <button
            type="button"
            data-testid="toggle-pdf-nfe-section-btn"
            onClick={() => setShowPdfNfeFields((prev) => !prev)}
            className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-900/70 transition-colors rounded-xl cursor-pointer"
          >
            <span className="inline-flex flex-wrap items-center gap-2 text-left">
              <Receipt className="w-4 h-4 text-orange-400 shrink-0" />
              <span>Dados completos do cliente, endereço &amp; veículo (PDF)</span>
              <span className="text-[11px] font-normal text-slate-400">
                &middot;{' '}
                {[
                  effectiveCustomerName,
                  vehicleModel || order.vehicleInfo,
                  licensePlate ? `Placa ${licensePlate}` : '',
                  customerCityState || '',
                ]
                  .filter(Boolean)
                  .slice(0, 3)
                  .join(' · ')}
              </span>
            </span>
            {showPdfNfeFields ? (
              <ChevronUp className="w-4 h-4 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 shrink-0" />
            )}
          </button>

          {showPdfNfeFields && (
            <div className="p-4 border-t border-slate-800 space-y-4">
              {/* Sub-bloco 1: Cliente, Endereço, Contato, Vendedor e Veículo (espelho completo do cabeçalho do PDF) */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-orange-300">
                    Dados do Cliente, Vendedor &amp; Veículo (Exibidos no PDF)
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Todos os campos do cabeçalho do PDF editáveis aqui
                  </span>
                </div>

                <CustomerFleetQuickPicker
                  customers={customers}
                  selectedCustomerId={selectedPricingCustomerId}
                  onSelectCustomer={(customer) => {
                    setSelectedPricingCustomerId(customer.id);
                    setPricingCustomerTypeHint(customer.customerType);
                    setHasUnsavedChanges(true);
                    setCustomerName(customer.name);
                    if (customer.phone) setCustomerPhone(customer.phone);
                    setCustomerDocument(customer.document || '');
                    setCustomerContact(customer.contactName || '');
                    setCustomerAddress(customer.address || '');
                    setCustomerNeighborhood(customer.neighborhood || '');
                    setCustomerZipCode(customer.zipCode || '');
                    setCustomerCityState(customer.cityState || '');
                    setPricingSaveCustomerFeedback(null);
                    if (customer.fleet.length === 1) {
                      const v = customer.fleet[0];
                      setVehicleModel(v.model);
                      setVehicleEngine(v.engine || '');
                      setVehicleYear(v.year || '');
                      setLicensePlate(v.licensePlate || '');
                      setChassis(v.chassis || '');
                    }
                  }}
                  onClearSelectedCustomer={() => {
                    setSelectedPricingCustomerId('');
                    setPricingCustomerTypeHint(undefined);
                  }}
                  onSelectFleetVehicle={(vehicle: CustomerFleetVehicle) => {
                    setHasUnsavedChanges(true);
                    setVehicleModel(vehicle.model);
                    setVehicleEngine(vehicle.engine || '');
                    setVehicleYear(vehicle.year || '');
                    setLicensePlate(vehicle.licensePlate || '');
                    setChassis(vehicle.chassis || '');
                  }}
                  onSaveCurrentToDirectory={
                    onQuickSaveCustomer && order
                      ? async () => {
                          setIsSavingPricingCustomer(true);
                          setPricingSaveCustomerFeedback(null);
                          try {
                            const result = await onQuickSaveCustomer({
                              selectedCustomerId:
                                selectedPricingCustomerId || undefined,
                              name: effectiveCustomerName,
                              document: customerDocument.trim() || undefined,
                              phone: effectiveCustomerPhone || undefined,
                              contactName: customerContact.trim() || undefined,
                              zipCode: customerZipCode.trim() || undefined,
                              address: customerAddress.trim() || undefined,
                              neighborhood:
                                customerNeighborhood.trim() || undefined,
                              cityState: customerCityState.trim() || undefined,
                              customerType: pricingCustomerTypeHint,
                              vehicle: vehicleModel.trim()
                                ? {
                                    model: vehicleModel.trim(),
                                    engine: vehicleEngine.trim() || undefined,
                                    year: vehicleYear.trim() || undefined,
                                    licensePlate:
                                      licensePlate.trim().toUpperCase() ||
                                      undefined,
                                    chassis:
                                      chassis.trim().toUpperCase() || undefined,
                                  }
                                : undefined,
                            });
                            if (result.ok && result.customer) {
                              setSelectedPricingCustomerId(result.customer.id);
                            }
                            setPricingSaveCustomerFeedback({
                              type: result.ok ? 'success' : 'error',
                              message: result.message,
                            });
                          } finally {
                            setIsSavingPricingCustomer(false);
                          }
                        }
                      : undefined
                  }
                  isSavingToDirectory={isSavingPricingCustomer}
                  saveDirectoryFeedback={pricingSaveCustomerFeedback}
                  canSaveCurrent={Boolean(effectiveCustomerName.trim())}
                  saveButtonLabel={
                    selectedPricingCustomerId
                      ? 'Atualizar Cliente & Frota'
                      : 'Salvar Cliente & Frota'
                  }
                />

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <div className="md:col-span-7">
                    <label
                      htmlFor="pricing-customer-name"
                      className="block text-[11px] text-slate-400 mb-1"
                    >
                      Cliente / Razão Social / Órgão (PDF)
                    </label>
                    <input
                      id="pricing-customer-name"
                      data-testid="pricing-customer-name-input"
                      type="text"
                      value={customerName}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setCustomerName(e.target.value);
                      }}
                      placeholder="Nome completo, empresa ou órgão público"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                    />
                  </div>
                  <div className="md:col-span-5">
                    <label
                      htmlFor="pricing-customer-phone"
                      className="block text-[11px] text-slate-400 mb-1"
                    >
                      WhatsApp / Telefone (PDF &amp; Envio)
                    </label>
                    <input
                      id="pricing-customer-phone"
                      data-testid="pricing-customer-phone-input"
                      type="text"
                      value={customerPhone}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setCustomerPhone(e.target.value);
                      }}
                      placeholder="Ex.: (71) 98749-1709"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs font-mono text-white tabular-nums outline-none"
                    />
                  </div>

                  <div className="md:col-span-7">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      CPF / CNPJ do Cliente (14 dígitos preenche automaticamente)
                    </label>
                    <CnpjLookupField
                      compact
                      value={customerDocument}
                      onChange={(val) => {
                        setHasUnsavedChanges(true);
                        setCustomerDocument(val);
                      }}
                      onCnpjFound={(res: CnpjLookupResult) => {
                        setHasUnsavedChanges(true);
                        setCustomerDocument(res.cnpj);
                        if (res.razaoSocial) setCustomerName(res.razaoSocial);
                        if (res.phone && !customerPhone.trim()) {
                          setCustomerPhone(res.phone);
                        }
                        if (res.zipCode) setCustomerZipCode(res.zipCode);
                        if (res.address) setCustomerAddress(res.address);
                        if (res.neighborhood) {
                          setCustomerNeighborhood(res.neighborhood);
                        }
                        if (res.cityState) setCustomerCityState(res.cityState);
                        if (res.nomeFantasia && !customerContact.trim()) {
                          setCustomerContact(res.nomeFantasia);
                        }
                        setPricingCustomerTypeHint(
                          res.isPublicAgency ? 'orgao_publico' : 'empresa_privada'
                        );
                      }}
                      dataTestId="pricing-cnpj-input"
                    />
                  </div>
                  <div className="md:col-span-5">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Contato (Nome / Responsável)
                    </label>
                    <input
                      type="text"
                      value={customerContact}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setCustomerContact(e.target.value);
                      }}
                      placeholder="Nome do contato"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                    />
                  </div>

                  <div className="md:col-span-4">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      CEP (Busca automática)
                    </label>
                    <CepLookupField
                      compact
                      value={customerZipCode}
                      onChange={(val) => {
                        setHasUnsavedChanges(true);
                        setCustomerZipCode(val);
                      }}
                      onAddressFound={(res: CepLookupResult) => {
                        setHasUnsavedChanges(true);
                        setCustomerZipCode(res.cep);
                        if (res.address) setCustomerAddress(res.address);
                        if (res.neighborhood) {
                          setCustomerNeighborhood(res.neighborhood);
                        }
                        if (res.cityState) setCustomerCityState(res.cityState);
                      }}
                      dataTestId="pricing-cep-input"
                    />
                  </div>
                  <div className="md:col-span-8">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Endereço do Cliente (Opcional)
                    </label>
                    <input
                      type="text"
                      value={customerAddress}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setCustomerAddress(e.target.value);
                      }}
                      placeholder="Av./Rua, Nº, Complemento"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                    />
                  </div>

                  <div className="md:col-span-4">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Bairro (Opcional)
                    </label>
                    <input
                      type="text"
                      value={customerNeighborhood}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setCustomerNeighborhood(e.target.value);
                      }}
                      placeholder="Bairro"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                    />
                  </div>
                  <div className="md:col-span-4">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Cidade / UF
                    </label>
                    <input
                      type="text"
                      value={customerCityState}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setCustomerCityState(e.target.value);
                      }}
                      placeholder="Cidade - UF"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                    />
                  </div>
                  <div className="md:col-span-4">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Vendedor (PDF)
                    </label>
                    {activeSellers.length > 0 && !isCustomSellerInput ? (
                      <select
                        value={sellerName}
                        onChange={(e) => {
                          setHasUnsavedChanges(true);
                          if (e.target.value === '__custom__') {
                            setIsCustomSellerInput(true);
                            setSellerName('');
                          } else {
                            setSellerName(e.target.value);
                          }
                        }}
                        className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                      >
                        <option value="">— Selecionar vendedor —</option>
                        {activeSellers.map((s) => (
                          <option key={s.id} value={s.name}>
                            {s.name}
                          </option>
                        ))}
                        <option value="__custom__">
                          + Digitar manualmente...
                        </option>
                      </select>
                    ) : (
                      <div className="flex gap-1">
                        <input
                          type="text"
                          value={sellerName}
                          onChange={(e) => {
                            setHasUnsavedChanges(true);
                            setSellerName(e.target.value);
                          }}
                          placeholder="Nome do vendedor"
                          className="flex-1 min-w-0 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                        />
                        {activeSellers.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsCustomSellerInput(false);
                              setSellerName('');
                            }}
                            className="px-2 py-1 rounded-lg border border-slate-700 text-[11px] text-slate-300 hover:text-white cursor-pointer"
                            title="Selecionar da lista de vendedores"
                          >
                            Lista
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="md:col-span-4">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="block text-[11px] text-slate-400">
                        Validade (PDF · DD/MM/AAAA)
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setHasUnsavedChanges(true);
                          setValidityDate(
                            formatDefaultValidityPtBr(
                              DEFAULT_QUOTE_VALIDITY_DAYS
                            )
                          );
                        }}
                        className="text-[10px] font-medium text-orange-400 hover:text-orange-300 cursor-pointer"
                        title="Definir validade para 10 dias corridos a partir de hoje"
                      >
                        +10 dias
                      </button>
                    </div>
                    <input
                      type="text"
                      data-testid="quote-validity-date-input"
                      value={validityDate}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setValidityDate(e.target.value);
                      }}
                      onBlur={() => {
                        setValidityDate((prev) =>
                          formatValidityDatePtBr(
                            prev,
                            DEFAULT_QUOTE_VALIDITY_DAYS
                          )
                        );
                      }}
                      placeholder="DD/MM/AAAA"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs font-mono text-white outline-none"
                    />
                  </div>
                  <div className="md:col-span-8">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Modelo do Veículo / Máquina
                    </label>
                    <input
                      type="text"
                      value={vehicleModel}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setVehicleModel(e.target.value);
                      }}
                      placeholder="Ex.: Fiat Doblo Atractive"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                    />
                  </div>

                  <div className="md:col-span-3">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Motor
                    </label>
                    <input
                      type="text"
                      value={vehicleEngine}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setVehicleEngine(e.target.value);
                      }}
                      placeholder="Ex.: 1.4 Fire Flex"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Ano
                    </label>
                    <input
                      type="text"
                      value={vehicleYear}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setVehicleYear(e.target.value);
                      }}
                      placeholder="Ex.: 2022"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs font-mono text-white outline-none"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Placa do Veículo
                    </label>
                    <input
                      type="text"
                      value={licensePlate}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setLicensePlate(e.target.value.toUpperCase());
                      }}
                      placeholder="Ex.: OUF3136"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs font-mono text-white outline-none uppercase"
                    />
                  </div>
                  <div className="md:col-span-4">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Chassis
                    </label>
                    <input
                      type="text"
                      value={chassis}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setChassis(e.target.value.toUpperCase());
                      }}
                      placeholder="9BD119..."
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs font-mono text-white outline-none uppercase"
                    />
                    </div>
                  </div>
                </div>
            </div>
          )}
        </div>

        {/* Bloco Recolhível 2: NF-e & Natureza de Operação (Independente — 1 clique) */}
        <div className="border border-slate-800 rounded-xl bg-[#0B0F17]">
          <button
            type="button"
            data-testid="toggle-nfe-only-section-btn"
            onClick={() => setShowNfeSection((prev) => !prev)}
            className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-900/70 transition-colors rounded-xl cursor-pointer"
          >
            <span className="inline-flex flex-wrap items-center gap-2 text-left">
              <FileCheck2 className="w-4 h-4 text-sky-400 shrink-0" />
              <span>NF-e &amp; Natureza de Operação (Fiscal)</span>
              <span className="text-[11px] font-mono text-slate-400 font-normal">
                &middot;{' '}
                {[
                  nfeNumber ? `NF-e ${nfeNumber}` : NFE_STATUS_LABELS[nfeStatus],
                  operationCfop ? `CFOP ${operationCfop}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            {showNfeSection ? (
              <ChevronUp className="w-4 h-4 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 shrink-0" />
            )}
          </button>

          {showNfeSection && (
            <div className="p-4 border-t border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-sky-300">
                    Emissão de Nota Fiscal (NF-e / NFS-e)
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Natureza de Operação e CFOP são exclusivos da nota fiscal (não aparecem no PDF)
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Natureza de Operação (Somente NF-e)
                    </label>
                    <select
                      data-testid="quote-operation-nature-select"
                      value={operationNatureId}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        const nextId = e.target.value;
                        setOperationNatureId(nextId);
                        const found = activeOperationNatures.find(
                          (n) => n.id === nextId
                        );
                        if (found) {
                          setOperationNatureDescription(found.description);
                          setOperationCfop(found.cfop);
                          setOperationNatureType(found.type);
                        } else if (!nextId) {
                          setOperationNatureDescription('');
                          setOperationCfop('');
                          setOperationNatureType(undefined);
                        }
                      }}
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    >
                      <option value="">
                        {activeOperationNatures.length > 0
                          ? '— Selecionar natureza de operação —'
                          : '— Cadastre naturezas na aba Cadastros —'}
                      </option>
                      {activeOperationNatures.map((nature) => (
                        <option key={nature.id} value={nature.id}>
                          {nature.cfop} — {nature.description} (
                          {OPERATION_NATURE_TYPE_LABELS[nature.type]})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      CFOP (Somente NF-e)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={operationCfop}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setOperationCfop(formatCfopInput(e.target.value));
                      }}
                      placeholder="Ex.: 5102"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-orange-400 outline-none tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Status da NF-e / NFS-e
                    </label>
                    <select
                      value={nfeStatus}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setNfeStatus(e.target.value as NfeStatus);
                      }}
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    >
                      <option value="nao_emitida">Não Emitida</option>
                      <option value="solicitada">Em Emissão / Solicitada</option>
                      <option value="emitida">NF-e Emitida</option>
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Descrição / Gerenciadora
                    </label>
                    <input
                      type="text"
                      value={invoiceDescription}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setInvoiceDescription(e.target.value);
                      }}
                      placeholder="Ex.: PRIME GERENCIADORA"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Número da NF-e / NFS-e
                    </label>
                    <input
                      type="text"
                      value={nfeNumber}
                      onChange={(e) => {
                        setHasUnsavedChanges(true);
                        setNfeNumber(e.target.value);
                      }}
                      placeholder="Ex.: 000458"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white outline-none"
                    />
                  </div>

                  <div className="flex items-end justify-end">
                    <button
                      type="button"
                      data-testid="copy-nfe-summary-btn"
                      onClick={handleCopyNfeSummary}
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5 text-amber-400" />
                      <span>Copiar Resumo NF-e</span>
                    </button>
                  </div>

                  <div className="sm:col-span-2 lg:col-span-4 text-[11px] text-slate-400 pt-1">
                    Pagamento herdado da precificação comercial:{' '}
                    <span className="text-slate-200 font-mono tabular-nums font-semibold">
                      {formattedPaymentSummary}
                    </span>
                  </div>
                </div>
            </div>
          )}
        </div>

        {/* Painel Financeiro Transparente: Peças vs Serviços vs Desconto vs Frete vs Lucro vs Total */}
        <div
          className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-3"
          data-testid="quote-financial-breakdown"
        >
          <div
            className={`grid grid-cols-2 gap-3 ${
              canViewInternalCosts && (effectiveShowInternalCostMargin || financials.isBelowCost)
                ? 'sm:grid-cols-3 lg:grid-cols-6'
                : 'sm:grid-cols-4'
            }`}
          >
            <div className="min-w-0">
              <span className="block text-[11px] text-slate-400">
                Total de Peças
              </span>
              <span className="block text-sm font-mono font-semibold text-white tabular-nums whitespace-nowrap">
                {formatCurrencyBRL(financials.partsSubtotal)}
              </span>
            </div>
            <div className="min-w-0">
              <span className="block text-[11px] text-cyan-400">
                Valor Serviços
              </span>
              <span className="block text-sm font-mono font-semibold text-cyan-300 tabular-nums whitespace-nowrap">
                {formatCurrencyBRL(financials.servicesSubtotal)}
              </span>
            </div>
            {canViewInternalCosts && (effectiveShowInternalCostMargin || financials.isBelowCost) && (
              <div className="min-w-0">
                <span className="block text-[11px] text-slate-400">
                  Custo Interno
                </span>
                <span className="block text-sm font-mono font-semibold text-slate-200 tabular-nums whitespace-nowrap">
                  {formatCurrencyBRL(financials.internalCostTotal)}
                </span>
              </div>
            )}
            <div className="min-w-0">
              <span className="block text-[11px] text-slate-400">
                Desconto ({financials.discountPercent}%)
              </span>
              <span className="block text-sm font-mono font-semibold text-amber-300 tabular-nums whitespace-nowrap">
                - {formatCurrencyBRL(financials.discountAmount)}
              </span>
            </div>
            <div className="min-w-0">
              <span className="block text-[11px] text-slate-400">Frete</span>
              <span className="block text-sm font-mono font-semibold text-slate-200 tabular-nums whitespace-nowrap">
                {formatCurrencyBRL(financials.freightCost)}
              </span>
            </div>
            {canViewInternalCosts && (effectiveShowInternalCostMargin || financials.isBelowCost) && (
              <div className="min-w-0">
                <span className="block text-[11px] text-slate-400">
                  Lucro / Margem
                </span>
                <span
                  className={`block text-sm font-mono font-bold tabular-nums break-words ${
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
            )}
          </div>

          <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-orange-400">
              Total Geral do Orçamento
            </span>
            <span
              className="text-lg sm:text-xl font-mono font-bold text-white tabular-nums whitespace-nowrap"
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

        {/* 2. Prévia da Mensagem Comercial Formatada (recolhida por padrão) */}
        <div className="border border-slate-800 rounded-xl bg-[#0B0F17] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowWhatsappPreview((prev) => !prev)}
            className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-emerald-400 hover:bg-slate-900/60 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              <span>Prévia da mensagem do WhatsApp</span>
            </span>
            {showWhatsappPreview ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>
          {showWhatsappPreview && (
            <div className="p-3 border-t border-slate-800">
              <textarea
                id="whatsapp-quote-textarea"
                data-testid="whatsapp-quote-textarea"
                rows={7}
                readOnly
                value={whatsappMessage}
                className="w-full bg-[#111827] border border-slate-700 rounded-lg p-3 text-xs font-mono text-slate-200 leading-relaxed outline-none"
              />
            </div>
          )}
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

        {/* Aviso de Falha Parcial de Espelhamento (`orders`) */}
        {mirrorSyncWarning && (
          <div
            role="alert"
            data-testid="quote-mirror-warning-banner"
            className="bg-amber-950/75 border border-amber-500/45 rounded-xl px-4 py-3 text-xs text-amber-100 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span className="break-words">{mirrorSyncWarning}</span>
          </div>
        )}

        {/* Registro da Última Emissão Oficial de PDF */}
        {lastPdfEmission && (
          <div
            data-testid="quote-last-pdf-emission"
            className="bg-sky-950/60 border border-sky-500/35 rounded-xl px-4 py-2.5 text-[11px] text-sky-100 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2">
              <FileDown className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>
                PDF oficial emitido:{' '}
                <strong className="font-mono text-white">
                  v{lastPdfEmission.documentVersion}
                  {lastPdfEmission.proposalVersionNumber > 0
                    ? ` (Proposta #${lastPdfEmission.proposalVersionNumber})`
                    : ''}
                </strong>{' '}
                &middot; Responsável:{' '}
                <strong className="text-sky-200">{lastPdfEmission.emittedBy}</strong>
                {lastPdfEmission.partialMirrorFailure && (
                  <span className="ml-1.5 text-amber-300 font-semibold">
                    (Espelho pendente)
                  </span>
                )}
              </span>
            </div>
            <div className="font-mono text-sky-200/90 tabular-nums">
              {formatPdfEmissionTimestampPtBr(lastPdfEmission.emittedAtIso)} &middot;{' '}
              <strong>{formatCurrencyBRL(lastPdfEmission.finalTotal)}</strong>
            </div>
          </div>
        )}

        {/* Feedback de Ação Executada */}
        {actionFeedback && (
          <div
            role="status"
            data-testid="quote-action-feedback"
            className={
              mirrorSyncWarning
                ? 'bg-amber-950/65 border border-amber-500/40 rounded-xl px-4 py-3 text-xs text-amber-100 flex items-center gap-2'
                : 'bg-emerald-950/75 border border-emerald-500/40 rounded-xl px-4 py-3 text-xs text-emerald-100 flex items-center gap-2'
            }
          >
            {mirrorSyncWarning ? (
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            ) : (
              <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span>{actionFeedback}</span>
          </div>
        )}
        </div>

        {/* Rodapé Fixo com Alerta de Erro Visível + Total e Ações Principais */}
        <div className="shrink-0 border-t border-slate-800 bg-[#0B0F17]/95 backdrop-blur-md">
          {(saveError || localError || !financials.valid) && (
            <div
              role="alert"
              data-testid="quote-footer-error-banner"
              className="px-4 sm:px-6 py-2.5 bg-rose-950/90 border-b border-rose-500/40 text-xs text-rose-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span className="break-words">
                  {saveError || localError || financials.errors.join(' ')}
                </span>
              </div>
              <button
                type="button"
                data-testid="footer-export-draft-btn"
                onClick={handleExportDraftBackup}
                className="px-2.5 py-1.5 rounded-lg bg-rose-900/60 hover:bg-rose-800/80 border border-rose-400/40 text-rose-100 text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-rose-200" />
                <span>Baixar Backup (.json)</span>
              </button>
            </div>
          )}
          <div className="px-4 sm:px-6 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex items-center justify-between lg:justify-start gap-3">
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                Total Geral · {editableItems.length}{' '}
                {editableItems.length === 1 ? 'item' : 'itens'}
              </span>
              <span className="text-base sm:text-lg font-mono font-bold text-white tabular-nums">
                {formatCurrencyBRL(financials.finalTotal)}
              </span>
            </div>
            <button
              type="button"
              disabled={isModalCloseLocked}
              onClick={handleSafeClose}
              title={
                isModalCloseLocked
                  ? 'Aguarde a conclusão do salvamento/emissão do PDF antes de fechar.'
                  : undefined
              }
              className="lg:hidden px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Fechar
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              disabled={isModalCloseLocked}
              onClick={handleSafeClose}
              title={
                isModalCloseLocked
                  ? 'Aguarde a conclusão do salvamento/emissão do PDF antes de fechar.'
                  : undefined
              }
              className="hidden lg:inline-flex px-3 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Fechar
            </button>

            {/* 1. Salvar Proposta */}
            <button
              type="button"
              disabled={isSaving || isGeneratingPdf || !financials.valid}
              data-testid="save-prepared-quote-btn"
              onClick={() => persistProposal('proposta_preparada')}
              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-45 border border-slate-600 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileCheck2 className="w-3.5 h-3.5 text-orange-400" />
              )}
              <span>Salvar</span>
            </button>

            {/* Gerar PDF Oficial do Orçamento (Persistência Canônica Obrigatória + Download A4) */}
            <button
              type="button"
              disabled={
                isSaving ||
                isGeneratingPdf ||
                !financials.valid ||
                Boolean(remoteConflict)
              }
              title={
                remoteConflict
                  ? 'Resolva ou recarregue o conflito de versão antes de gerar o PDF oficial.'
                  : hasUnsavedChanges || Boolean(restoredDraftSavedAt)
                    ? 'Salva e confirma as alterações no Firestore antes de emitir o PDF oficial.'
                    : 'Emite o PDF oficial a partir da versão confirmada no Firestore.'
              }
              data-testid="generate-quote-pdf-btn"
              onClick={() => {
                void handleGeneratePdf();
              }}
              className="px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-45 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isGeneratingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <FileDown className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {isGeneratingPdf
                  ? hasUnsavedChanges || Boolean(restoredDraftSavedAt)
                    ? 'Salvando e gerando...'
                    : 'Gerando PDF...'
                  : 'PDF'}
              </span>
            </button>

            {/* 2. Copiar Proposta (ação puramente local — não marca enviada) */}
            <button
              type="button"
              data-testid="copy-only-quote-btn"
              onClick={handleCopyProposalOnly}
              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden sm:inline">Copiar</span>
            </button>

            {/* 3. Abrir WhatsApp (somente com telefone BR válido — não marca enviada) */}
            {validatedWaLink.ok && validatedWaLink.url ? (
              <a
                href={validatedWaLink.url}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="open-whatsapp-only-btn"
                onClick={handleOpenWhatsAppOnly}
                className="px-3 py-2 rounded-lg bg-emerald-700/80 hover:bg-emerald-600 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                <span>WhatsApp</span>
                <ExternalLink className="w-3 h-3 shrink-0 opacity-80" />
              </a>
            ) : (
              <button
                type="button"
                disabled
                data-testid="open-whatsapp-disabled-btn"
                title={phoneValidation.errorMessage}
                className="px-3 py-2 rounded-lg bg-slate-800/60 border border-rose-500/30 text-slate-500 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-not-allowed"
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                <span>WhatsApp</span>
              </button>
            )}

            {/* 4. Confirmar envio realizado (única ação que marca proposta_enviada_confirmada) */}
            <button
              type="button"
              disabled={isSaving || isGeneratingPdf || !financials.valid}
              data-testid="confirm-whatsapp-sent-btn"
              onClick={() => persistProposal('proposta_enviada_confirmada')}
              className="px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-45 text-slate-950 text-xs font-bold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span>Confirmar envio</span>
            </button>
          </div>
          </div>
        </div>
      </div>
    </div>
  );
};
