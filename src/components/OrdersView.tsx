import React, { useState, useEffect } from 'react';
import {
  Calculator,
  Phone,
  MapPin,
  Truck,
  Clock,
  CheckCircle2,
  MessageSquare,
  XCircle,
  ClipboardList,
  Download,
  Trash2,
  AlertTriangle,
  X,
  Plus,
  Minus,
  Search,
  ExternalLink,
  PackageCheck,
  Archive,
  RotateCcw,
  ArrowUpRight,
  ShieldAlert,
  Lock,
  History,
  RefreshCw,
  FileCheck2,
  Send,
  Hourglass,
  SearchCheck,
  ChevronDown,
  ChevronUp,
  Loader2,
  FileDown,
  Wrench,
  Package,
  KeyRound,
  Eye,
  EyeOff,
  Copy,
  Landmark,
} from 'lucide-react';
import { getNextAdhocItemCode } from '../erp/canonicalContract';
import {
  formatDecimalForEdit,
  parseBrazilianDecimalInput,
  parseFlexibleQuantity,
  sanitizeDecimalInputDraft,
} from '../erp/numericInputUtils';
import { DecimalNumericInput } from './DecimalNumericInput';
import {
  Product,
  Order,
  OrderItem,
  OrderStatus,
  CanonicalQuoteStatus,
  ACTIVE_CANONICAL_STATUSES,
  TERMINAL_CANONICAL_STATUSES,
  CANONICAL_STATUS_METADATA,
  getEffectiveCanonicalStatus,
  getAllowedTransitionsForStatus,
  isCanonicalActiveStatus,
  isCanonicalTerminalStatus,
  projectCanonicalToLegacyOrderStatus,
  isActiveOrderStatus,
  isHistoryOrderStatus,
  getOrderPendingAgeInfo,
  sortActiveOrdersWithOverdueFirst,
  parseOrderTimestampMs,
  calculateQuoteTotals,
  calculateQuickMarkupPrice,
  formatCurrencyBRL,
  formatQuantityBr,
  MIN_LINE_QUANTITY,
  roundQuantity,
  buildDirectOrderWhatsAppCtaLink,
  parseSolicitacaoItems,
  getOrderDateKey,
  matchesDateRange,
} from '../erp/erpLogic';
import {
  generateQuoteLineId,
  validateBrazilianWhatsAppPhone,
} from '../erp/pricingAndWhatsApp';
import {
  DEFAULT_COMPANY_PROFILE,
  NFE_STATUS_LABELS,
  type CompanyProfile,
  type ServiceItem,
} from '../erp/serviceCatalog';
import { generateQuoteClientPdf } from '../erp/quotePdfGenerator';
import type { SellerItem } from '../erp/auxiliaryRegistrations';
import {
  findCustomerVehicleByPlate,
  isCompleteBrazilLicensePlate,
  type CustomerFleetVehicle,
  type CustomerItem,
  type CustomerType,
} from '../erp/customerSupplierRegistrations';
import type { CepLookupResult, CnpjLookupResult } from '../erp/brazilLookup';
import { DateRangePicker } from './DateRangePicker';
import { UnifiedCatalogSmartSearch } from './UnifiedCatalogSmartSearch';
import {
  CepLookupField,
  CnpjLookupField,
  CustomerFleetQuickPicker,
} from './BrazilLookupInputs';
import {
  BID_STATUS_LABELS,
  type PublicBidItem,
} from '../erp/biddingModule';
import {
  SERVICE_ORDER_STATUS_LABELS,
  type ServiceOrderRecord,
} from '../erp/serviceOrderModule';
import {
  findLinkedBidsForOrder,
  findLinkedServiceOrdersForOrder,
} from '../erp/crossModuleStatusSync';
import type { OrdersViewFilterState } from '../hooks/useErpNavigation';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import {
  hasQuotePricingDraft,
  QUOTE_PRICING_DRAFT_EVENT,
} from '../erp/quoteDraftStorage';
import {
  groupOrdersForDisplay,
  type QuoteBatchGroup,
} from '../erp/quoteBatchEngine';
import { BatchOrderCard } from './BatchOrderCard';
import {
  ManualBatchQuoteModal,
  type ManualBatchSubmissionPayload,
} from './ManualBatchQuoteModal';
import { FiscalEmissionModal } from './FiscalEmissionModal';

interface OrdersViewProps {
  orders: Order[];
  mode?: 'active' | 'history';
  statusFilter: string;
  onStatusFilterChange: (status: string) => void;
  filters?: OrdersViewFilterState;
  onFiltersChange?: (next: Partial<OrdersViewFilterState>) => void;
  onUpdateOrderStatus?: (orderId: string, newStatus: OrderStatus) => void;
  onTransitionOrderStatus?: (
    order: Order,
    targetStatus: CanonicalQuoteStatus,
    options?: { reason?: string; authorizedByAdmin?: boolean }
  ) => Promise<{ ok: boolean; errorMessage?: string }>;
  onRecoverMirror?: (canonicalId: string) => Promise<void>;
  operationFeedback?: {
    type: 'success' | 'error' | 'conflict';
    message: string;
  } | null;
  onDismissOperationFeedback?: () => void;
  onOpenQuoteModal: (order: Order) => void;
  onSimulateIncomingOrder?: () => void;
  onExportOrdersCsv: (ordersToExport: Order[]) => void;
  onDeleteOrder?: (
    orderId: string,
    deletePassword: string
  ) => Promise<{ ok: boolean; errorMessage?: string } | void> | void;
  onDuplicateOrder?: (
    order: Order
  ) => Promise<{ ok: boolean; createdOrder?: Order; errorMessage?: string } | void> | void;
  onCreateCustomSolicitacao?: (data: {
    nome_cliente: string;
    whatsapp: string;
    cpf_cnpj?: string;
    contato?: string;
    endereco?: string;
    bairro?: string;
    cep?: string;
    cidade_uf?: string;
    vendedor?: string;
    dados_veiculo: string;
    modelo_veiculo?: string;
    motor_veiculo?: string;
    ano_veiculo?: string;
    placa_veiculo?: string;
    chassi_veiculo?: string;
    peca_solicitada: string;
    items?: OrderItem[];
    observacoes?: string;
  }) => Promise<{ ok: boolean; createdOrder?: Order; errorMessage?: string } | void> | void;
  onCreateManualBatch?: (
    payload: ManualBatchSubmissionPayload
  ) => Promise<{
    ok: boolean;
    createdOrders?: Order[];
    errorMessage?: string;
  }>;
  onSaveBatchVehiclesToFleet?: (
    batch: QuoteBatchGroup
  ) => Promise<{ ok: boolean; message: string }>;
  openManualModalNonce?: number;
  onSwitchToHistoryTab?: () => void;
  onSwitchToActiveTab?: () => void;
  companyProfile?: CompanyProfile;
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
  catalogProducts?: Product[];
  catalogServices?: ServiceItem[];
  linkedBids?: PublicBidItem[];
  linkedServiceOrders?: ServiceOrderRecord[];
  onOpenBiddingTab?: () => void;
  onOpenWorkshopTab?: () => void;
  onOpenVehicleDossier?: (plate: string) => void;
  prefillManualQuotePlate?: string | null;
  onClearPrefillManualQuotePlate?: () => void;
  canViewInternalCosts?: boolean;
}

export const OrdersView: React.FC<OrdersViewProps> = ({
  orders,
  mode = 'active',
  statusFilter,
  onStatusFilterChange,
  filters,
  onFiltersChange,
  onUpdateOrderStatus,
  onTransitionOrderStatus,
  onRecoverMirror,
  operationFeedback,
  onDismissOperationFeedback,
  onOpenQuoteModal,
  onExportOrdersCsv,
  onDeleteOrder,
  onDuplicateOrder,
  onCreateCustomSolicitacao,
  onCreateManualBatch,
  onSaveBatchVehiclesToFleet,
  openManualModalNonce = 0,
  onSwitchToHistoryTab,
  onSwitchToActiveTab,
  companyProfile = DEFAULT_COMPANY_PROFILE,
  sellers = [],
  customers = [],
  onQuickSaveCustomer,
  catalogProducts = [],
  catalogServices = [],
  linkedBids = [],
  linkedServiceOrders = [],
  onOpenBiddingTab,
  onOpenWorkshopTab,
  onOpenVehicleDossier,
  prefillManualQuotePlate = null,
  onClearPrefillManualQuotePlate,
  canViewInternalCosts = true,
}) => {
  const isHistoryMode = mode === 'history';
  const [duplicatingOrderId, setDuplicatingOrderId] = useState<string | null>(
    null
  );
  const [fiscalModalOrder, setFiscalModalOrder] = useState<Order | null>(null);

  const handleDuplicateOrderClick = async (targetOrder: Order) => {
    if (!onDuplicateOrder || duplicatingOrderId) return;
    setDuplicatingOrderId(targetOrder.id);
    try {
      await onDuplicateOrder(targetOrder);
    } finally {
      setDuplicatingOrderId(null);
    }
  };

  const [localSearchQuery, setLocalSearchQuery] = useState<string>('');
  const [localDateRange, setLocalDateRange] = useState<{
    startDate: string;
    endDate: string;
  }>({ startDate: '', endDate: '' });
  const [localOverdueOnly, setLocalOverdueOnly] = useState<boolean>(false);

  const searchQuery = filters ? filters.search : localSearchQuery;
  const dateRange = filters
    ? { startDate: filters.startDate, endDate: filters.endDate }
    : localDateRange;
  const overdueOnly = filters ? filters.overdueOnly : localOverdueOnly;
  const activeStatusFilter = filters ? filters.status : statusFilter;

  const setSearchQuery = (val: string) => {
    if (onFiltersChange) onFiltersChange({ search: val });
    else setLocalSearchQuery(val);
  };

  const setDateRange = (next: { startDate: string; endDate: string }) => {
    if (onFiltersChange) {
      onFiltersChange({ startDate: next.startDate, endDate: next.endDate });
    } else {
      setLocalDateRange(next);
    }
  };

  const setOverdueOnly = (val: boolean) => {
    if (onFiltersChange) onFiltersChange({ overdueOnly: val });
    else setLocalOverdueOnly(val);
  };

  const handleStatusChange = (nextStatus: string) => {
    if (onFiltersChange) onFiltersChange({ status: nextStatus });
    onStatusFilterChange(nextStatus);
  };

  const [csvFeedbackCount, setCsvFeedbackCount] = useState<number | null>(null);
  const [orderToDelete, setOrderToDelete] = useState<Order | null>(null);
  const [deletePasswordInput, setDeletePasswordInput] = useState<string>('');
  const [showDeletePassword, setShowDeletePassword] = useState<boolean>(false);
  const [isDeletingOrder, setIsDeletingOrder] = useState<boolean>(false);
  const [deleteOrderError, setDeleteOrderError] = useState<string | null>(null);
  const [deletedOrderFeedback, setDeletedOrderFeedback] = useState<
    string | null
  >(null);
  const [movedOrderFeedback, setMovedOrderFeedback] = useState<{
    protocol: string;
    customerName: string;
    newStatusLabel: string;
    movedToHistory: boolean;
  } | null>(null);

  // Estado da Calculadora Rápida de Markup por Pedido (expansível)
  const [openMarkupByOrderId, setOpenMarkupByOrderId] = useState<
    Record<string, boolean>
  >({});
  const [openHistoryByOrderId, setOpenHistoryByOrderId] = useState<
    Record<string, boolean>
  >({});
  const [costByOrderId, setCostByOrderId] = useState<Record<string, string>>(
    {}
  );
  const [marginByOrderId, setMarginByOrderId] = useState<
    Record<string, string>
  >({});

  // Modal de Autorização de Transição Crítica (motivo obrigatório + auditoria admin)
  const [privilegedModal, setPrivilegedModal] = useState<{
    order: Order;
    fromStatus: CanonicalQuoteStatus;
    targetStatus: CanonicalQuoteStatus;
    ruleDescription: string;
  } | null>(null);
  const [privilegedReason, setPrivilegedReason] = useState<string>('');
  const [privilegedError, setPrivilegedError] = useState<string>('');
  const [privilegedSubmitting, setPrivilegedSubmitting] =
    useState<boolean>(false);

  // Modal de Registro Manual de Orçamento (legado + novo multi-veículo)
  const [isNewModalOpen, setIsNewModalOpen] = useState<boolean>(false);
  const [isManualBatchModalOpen, setIsManualBatchModalOpen] =
    useState<boolean>(false);
  const [manualQuoteInitialPlate, setManualQuoteInitialPlate] =
    useState<string | null>(null);
  const [appendTargetBatch, setAppendTargetBatch] =
    useState<QuoteBatchGroup | null>(null);
  const [expandedBatchIds, setExpandedBatchIds] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    if (!isHistoryMode && openManualModalNonce > 0) {
      if (onCreateManualBatch) {
        setAppendTargetBatch(null);
        setManualQuoteInitialPlate(null);
        setIsManualBatchModalOpen(true);
      } else if (onCreateCustomSolicitacao) {
        setIsNewModalOpen(true);
      }
    }
  }, [openManualModalNonce, isHistoryMode, onCreateManualBatch, onCreateCustomSolicitacao]);

  useEffect(() => {
    if (!isHistoryMode && prefillManualQuotePlate && onCreateManualBatch) {
      setAppendTargetBatch(null);
      setManualQuoteInitialPlate(prefillManualQuotePlate);
      setIsManualBatchModalOpen(true);
      onClearPrefillManualQuotePlate?.();
    }
  }, [
    isHistoryMode,
    prefillManualQuotePlate,
    onCreateManualBatch,
    onClearPrefillManualQuotePlate,
  ]);
  const [selectedManualCustomerId, setSelectedManualCustomerId] = useState<string>('');
  const [manualCustomerTypeHint, setManualCustomerTypeHint] = useState<
    CustomerType | undefined
  >(undefined);
  const [isSavingManualCustomer, setIsSavingManualCustomer] =
    useState<boolean>(false);
  const [manualSaveCustomerFeedback, setManualSaveCustomerFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [autoSaveCustomerOnManualQuote, setAutoSaveCustomerOnManualQuote] =
    useState<boolean>(false);
  const [newCustomerName, setNewCustomerName] = useState<string>('');
  const [newWhatsapp, setNewWhatsapp] = useState<string>('');
  const [newCustomerDocument, setNewCustomerDocument] = useState<string>('');
  const [newCustomerContact, setNewCustomerContact] = useState<string>('');
  const [newCustomerAddress, setNewCustomerAddress] = useState<string>('');
  const [newCustomerNeighborhood, setNewCustomerNeighborhood] =
    useState<string>('');
  const [newCustomerZipCode, setNewCustomerZipCode] = useState<string>('');
  const [newCustomerCityState, setNewCustomerCityState] = useState<string>('');
  const [newSellerName, setNewSellerName] = useState<string>('');
  const [isCustomManualSeller, setIsCustomManualSeller] =
    useState<boolean>(false);
  const [newVehicleModel, setNewVehicleModel] = useState<string>('');
  const [newVehicleEngine, setNewVehicleEngine] = useState<string>('');
  const [newVehicleYear, setNewVehicleYear] = useState<string>('');
  const [newVehiclePlate, setNewVehiclePlate] = useState<string>('');
  const [newVehicleChassis, setNewVehicleChassis] = useState<string>('');
  const [manualSelectedItems, setManualSelectedItems] = useState<OrderItem[]>([]);
  const [manualQtyInputsByLine, setManualQtyInputsByLine] = useState<
    Record<string, string>
  >({});
  const [showExtraManualFields, setShowExtraManualFields] =
    useState<boolean>(false);
  const [showManualAdhocForm, setShowManualAdhocForm] =
    useState<boolean>(false);
  const [adhocItemType, setAdhocItemType] = useState<'part' | 'service'>('part');
  const [adhocItemName, setAdhocItemName] = useState<string>('');
  const [adhocItemDescription, setAdhocItemDescription] = useState<string>('');
  const [adhocItemBrand, setAdhocItemBrand] = useState<string>('');
  const [adhocItemQty, setAdhocItemQty] = useState<string>('1');
  const [adhocItemPrice, setAdhocItemPrice] = useState<string>('');
  const [newNotes, setNewNotes] = useState<string>('');
  const [newFormError, setNewFormError] = useState<string>('');
  const [isCreatingManual, setIsCreatingManual] = useState<boolean>(false);
  const [manualSubmitMode, setManualSubmitMode] = useState<
    'save' | 'save_and_price'
  >('save');
  const [manualCreatedFeedback, setManualCreatedFeedback] = useState<
    string | null
  >(null);

  const activeSellers = sellers.filter((s) => s.active);

  const filledExtraManualFieldsCount = [
    newCustomerDocument,
    newCustomerContact,
    newCustomerAddress,
    newCustomerNeighborhood,
    newCustomerZipCode,
    newCustomerCityState,
    newVehicleEngine,
    newVehicleYear,
    newVehicleChassis,
  ].filter((v) => v.trim().length > 0).length;

  const manualEstimatedTotal = manualSelectedItems.reduce(
    (acc, it) =>
      acc +
      Math.round(
        Math.round(Math.max(0, it.unitPrice ?? 0) * 100) *
          parseFlexibleQuantity(it.quantity, 1)
      ) /
        100,
    0
  );
  const manualTotalUnits = roundQuantity(
    manualSelectedItems.reduce(
      (acc, it) => acc + parseFlexibleQuantity(it.quantity, 1),
      0
    ),
    4
  );

  const handleAddManualCatalogProduct = (found: Product, quantity: number) => {
    const safeQty = parseFlexibleQuantity(quantity, 1);
    setNewFormError('');
    const existingItem = manualSelectedItems.find(
      (it) => it.itemType !== 'service' && it.catalogProductId === found.id
    );
    if (existingItem && existingItem.lineId) {
      const nextQty = roundQuantity(existingItem.quantity + safeQty, 4);
      setManualSelectedItems((prev) =>
        prev.map((it) =>
          it.lineId === existingItem.lineId ? { ...it, quantity: nextQty } : it
        )
      );
      setManualQtyInputsByLine((curr) => ({
        ...curr,
        [existingItem.lineId!]: formatDecimalForEdit(nextQty),
      }));
      return;
    }

    const newLineId = generateQuoteLineId(manualSelectedItems.length);
    const defaultPrice =
      typeof found.referencePrice === 'number' && found.referencePrice > 0
        ? found.referencePrice
        : 0;
    const defaultCost =
      typeof found.costPrice === 'number' && found.costPrice > 0
        ? found.costPrice
        : 0;

    setManualSelectedItems((prev) => [
      ...prev,
      {
        lineId: newLineId,
        sku: found.sku,
        name: found.name,
        quantity: safeQty,
        unitPrice: defaultPrice,
        ...(defaultCost > 0 ? { unitCost: defaultCost } : {}),
        ...(found.madeToOrder ? { madeToOrder: true } : {}),
        ...(found.brand ? { brand: found.brand } : {}),
        itemType: 'part',
        catalogProductId: found.id,
        catalogSku: found.sku,
      },
    ]);
    setManualQtyInputsByLine((curr) => ({
      ...curr,
      [newLineId]: formatDecimalForEdit(safeQty),
    }));
  };

  const handleAddManualCatalogService = (
    found: ServiceItem,
    quantity: number
  ) => {
    const safeQty = parseFlexibleQuantity(quantity, 1);
    setNewFormError('');
    const existingItem = manualSelectedItems.find(
      (it) => it.itemType === 'service' && it.serviceId === found.id
    );
    if (existingItem && existingItem.lineId) {
      const nextQty = roundQuantity(existingItem.quantity + safeQty, 4);
      setManualSelectedItems((prev) =>
        prev.map((it) =>
          it.lineId === existingItem.lineId ? { ...it, quantity: nextQty } : it
        )
      );
      setManualQtyInputsByLine((curr) => ({
        ...curr,
        [existingItem.lineId!]: formatDecimalForEdit(nextQty),
      }));
      return;
    }

    const newLineId = generateQuoteLineId(manualSelectedItems.length);
    const defaultPrice =
      typeof found.defaultPrice === 'number' && found.defaultPrice >= 0
        ? found.defaultPrice
        : 0;

    setManualSelectedItems((prev) => [
      ...prev,
      {
        lineId: newLineId,
        sku: found.code,
        name: found.name,
        quantity: safeQty,
        unitPrice: defaultPrice,
        madeToOrder: true,
        itemType: 'service',
        brand: 'SERVIÇO',
        serviceId: found.id,
      },
    ]);
    setManualQtyInputsByLine((curr) => ({
      ...curr,
      [newLineId]: formatDecimalForEdit(safeQty),
    }));
  };

  const handleAddManualAdhocItem = () => {
    const cleanName = adhocItemName.trim();
    if (!cleanName) return;
    const cleanDescription = adhocItemDescription.trim();
    const cleanBrand = adhocItemType === 'part' ? adhocItemBrand.trim() : '';
    const safeQty = parseFlexibleQuantity(adhocItemQty, 1);
    const parsedPrice = parseBrazilianDecimalInput(adhocItemPrice);
    const safePrice =
      parsedPrice !== null && parsedPrice > 0
        ? Number(parsedPrice.toFixed(2))
        : 0;
    setNewFormError('');
    const nextCode = getNextAdhocItemCode(manualSelectedItems, adhocItemType);
    const newLineId = generateQuoteLineId(manualSelectedItems.length);

    setManualSelectedItems((prev) => [
      ...prev,
      {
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
      },
    ]);
    setManualQtyInputsByLine((curr) => ({
      ...curr,
      [newLineId]: formatDecimalForEdit(safeQty),
    }));
    setAdhocItemName('');
    setAdhocItemDescription('');
    setAdhocItemBrand('');
    setAdhocItemQty('1');
    setAdhocItemPrice('');
  };

  const handleUpdateManualItemName = (lineId: string, nextName: string) => {
    setManualSelectedItems((prev) =>
      prev.map((it) => (it.lineId === lineId ? { ...it, name: nextName } : it))
    );
  };

  const handleUpdateManualItemDescription = (
    lineId: string,
    nextDescription: string
  ) => {
    setManualSelectedItems((prev) =>
      prev.map((it) =>
        it.lineId === lineId
          ? {
              ...it,
              description: nextDescription.length > 0 ? nextDescription : undefined,
            }
          : it
      )
    );
  };

  const handleUpdateManualItemUnitPrice = (lineId: string, nextPrice: number) => {
    const safePrice = Number.isFinite(nextPrice) && nextPrice >= 0 ? Number(nextPrice.toFixed(2)) : 0;
    setManualSelectedItems((prev) =>
      prev.map((it) =>
        it.lineId === lineId ? { ...it, unitPrice: safePrice } : it
      )
    );
  };

  const handleUpdateManualItemQuantity = (lineId: string, rawVal: string) => {
    const sanitized = sanitizeDecimalInputDraft(rawVal);
    setManualQtyInputsByLine((prev) => ({ ...prev, [lineId]: sanitized }));
    if (sanitized !== '') {
      const parsed = parseBrazilianDecimalInput(sanitized);
      if (parsed !== null && parsed >= MIN_LINE_QUANTITY) {
        setManualSelectedItems((prev) =>
          prev.map((it) =>
            it.lineId === lineId ? { ...it, quantity: roundQuantity(parsed, 4) } : it
          )
        );
      }
    }
  };

  const handleManualItemQuantityBlur = (lineId: string) => {
    const raw = manualQtyInputsByLine[lineId];
    const safeQty = parseFlexibleQuantity(raw, 1);
    setManualQtyInputsByLine((prev) => ({
      ...prev,
      [lineId]: formatDecimalForEdit(safeQty),
    }));
    setManualSelectedItems((prev) =>
      prev.map((it) =>
        it.lineId === lineId ? { ...it, quantity: safeQty } : it
      )
    );
  };

  const handleStepManualItemQuantity = (lineId: string, delta: number) => {
    const target = manualSelectedItems.find((it) => it.lineId === lineId);
    if (!target) return;
    const nextQty = roundQuantity(
      Math.max(MIN_LINE_QUANTITY, (target.quantity || 1) + delta),
      4
    );
    setManualSelectedItems((prev) =>
      prev.map((it) =>
        it.lineId === lineId ? { ...it, quantity: nextQty } : it
      )
    );
    setManualQtyInputsByLine((curr) => ({
      ...curr,
      [lineId]: formatDecimalForEdit(nextQty),
    }));
  };

  const handleRemoveManualItem = (lineId: string) => {
    setManualSelectedItems((prev) => prev.filter((it) => it.lineId !== lineId));
    setManualQtyInputsByLine((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
  };

  const privilegedDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(privilegedModal),
    onClose: () => {
      if (!privilegedSubmitting) setPrivilegedModal(null);
    },
    disableEscape: privilegedSubmitting,
  });

  const newManualDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isNewModalOpen,
    onClose: () => {
      if (!isCreatingManual) setIsNewModalOpen(false);
    },
    disableEscape: isCreatingManual,
  });

  const closeDeleteOrderModal = () => {
    if (isDeletingOrder) return;
    setOrderToDelete(null);
    setDeletePasswordInput('');
    setShowDeletePassword(false);
    setDeleteOrderError(null);
  };

  const deleteOrderDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(orderToDelete),
    onClose: closeDeleteOrderModal,
    disableEscape: isDeletingOrder,
  });

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [draftSyncTick, setDraftSyncTick] = useState<number>(0);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    const bumpDraftTick = () => setDraftSyncTick((t) => t + 1);
    window.addEventListener(QUOTE_PRICING_DRAFT_EVENT, bumpDraftTick);
    window.addEventListener('storage', bumpDraftTick);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener(QUOTE_PRICING_DRAFT_EVENT, bumpDraftTick);
      window.removeEventListener('storage', bumpDraftTick);
    };
  }, []);

  // Separa os pedidos conforme a aba atual usando o estado canônico efetivo
  const scopedOrders = orders.filter((o) => {
    const canonical = getEffectiveCanonicalStatus(o);
    return isHistoryMode
      ? isCanonicalTerminalStatus(canonical)
      : isCanonicalActiveStatus(canonical);
  });

  const overdueOrdersInScope = !isHistoryMode
    ? scopedOrders.filter((o) => getOrderPendingAgeInfo(o, nowMs).isOverdue24h)
    : [];

  const availableCanonicalStatuses: CanonicalQuoteStatus[] = isHistoryMode
    ? TERMINAL_CANONICAL_STATUSES
    : ACTIVE_CANONICAL_STATUSES;

  const isLegacyFilterMatch = (
    order: Order,
    filterVal: string
  ): boolean => {
    const canonical = getEffectiveCanonicalStatus(order);
    if (filterVal === 'ALL') return true;
    if (availableCanonicalStatuses.includes(filterVal as CanonicalQuoteStatus)) {
      return canonical === filterVal;
    }
    if (filterVal === 'Pendente de Análise') {
      return (
        canonical === 'novo_pedido' ||
        canonical === 'em_analise' ||
        canonical === 'proposta_preparada' ||
        canonical === 'proposta_disponibilizada'
      );
    }
    if (filterVal === 'Orçamento Respondido no WhatsApp') {
      return (
        canonical === 'proposta_enviada_confirmada' ||
        canonical === 'aguardando_cliente'
      );
    }
    if (filterVal === 'Venda Concluída') {
      return canonical === 'venda_concluida';
    }
    if (filterVal === 'Cancelado') {
      return canonical === 'cancelado';
    }
    return true;
  };

  const effectiveStatusFilter =
    activeStatusFilter === 'ALL' ||
    availableCanonicalStatuses.includes(
      activeStatusFilter as CanonicalQuoteStatus
    ) ||
    activeStatusFilter === 'Pendente de Análise' ||
    activeStatusFilter === 'Orçamento Respondido no WhatsApp' ||
    activeStatusFilter === 'Venda Concluída' ||
    activeStatusFilter === 'Cancelado'
      ? activeStatusFilter
      : 'ALL';

  const matchingOrders = scopedOrders.filter((o) => {
    const matchesStatus = isLegacyFilterMatch(o, effectiveStatusFilter);
    const matchesPeriod = matchesDateRange(
      getOrderDateKey(o),
      dateRange.startDate,
      dateRange.endDate
    );
    const matchesOverdue =
      !overdueOnly ||
      isHistoryMode ||
      getOrderPendingAgeInfo(o, nowMs).isOverdue24h;
    if (!matchesStatus || !matchesPeriod || !matchesOverdue) return false;

    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const itemsText = o.items
      .map((it) => `${it.sku} ${it.catalogSku || ''} ${it.name}`)
      .join(' ')
      .toLowerCase();

    return (
      o.customerName.toLowerCase().includes(q) ||
      o.customerPhone.toLowerCase().includes(q) ||
      o.vehicleInfo.toLowerCase().includes(q) ||
      (o.vehicleModel || '').toLowerCase().includes(q) ||
      (o.vehicleEngine || '').toLowerCase().includes(q) ||
      (o.vehicleYear || '').toLowerCase().includes(q) ||
      (o.licensePlate || '').toLowerCase().includes(q) ||
      (o.chassis || '').toLowerCase().includes(q) ||
      o.protocol.toLowerCase().includes(q) ||
      (o.canonicalId || '').toLowerCase().includes(q) ||
      (o.batchCode || '').toLowerCase().includes(q) ||
      (o.batchLabel || '').toLowerCase().includes(q) ||
      itemsText.includes(q)
    );
  });

  // Na Central Ativa, fixa no topo os atrasados > 24h; no Histórico, ordena do mais recente para o mais antigo
  const filteredOrders = isHistoryMode
    ? [...matchingOrders].sort(
        (a, b) =>
          (parseOrderTimestampMs(b) ?? 0) - (parseOrderTimestampMs(a) ?? 0)
      )
    : sortActiveOrdersWithOverdueFirst(matchingOrders, nowMs);

  const draftIds = React.useMemo(() => {
    const set = new Set<string>();
    if (draftSyncTick >= 0) {
      for (const ord of orders) {
        const canonicalDocId = ord.canonicalId || ord.solicitacaoId || ord.id;
        if (hasQuotePricingDraft(canonicalDocId)) {
          set.add(canonicalDocId);
        }
      }
    }
    return set;
  }, [orders, draftSyncTick]);

  const displayEntries = React.useMemo(
    () =>
      groupOrdersForDisplay(filteredOrders, {
        draftIds,
        allOrdersForContext: orders,
        includeContextSiblings:
          !isHistoryMode && effectiveStatusFilter === 'ALL' && !overdueOnly,
      }),
    [
      filteredOrders,
      draftIds,
      orders,
      isHistoryMode,
      effectiveStatusFilter,
      overdueOnly,
    ]
  );

  // Métricas exclusivas para o cabeçalho da aba de Concluídos & Cancelados
  const completedOrdersList = scopedOrders.filter(
    (o) => getEffectiveCanonicalStatus(o) === 'venda_concluida'
  );
  const cancelledOrdersList = scopedOrders.filter(
    (o) => getEffectiveCanonicalStatus(o) === 'cancelado'
  );
  const completedRevenueTotal = completedOrdersList.reduce((acc, order) => {
    const effectiveItems =
      order.items.length === 1 && order.items[0].name.includes('|')
        ? parseSolicitacaoItems(
            order.items[0].name,
            undefined,
            order.items[0].unitPrice ?? 0
          )
        : order.items;
    const priceMap: Record<string, number> = {};
    for (const item of effectiveItems) {
      const key = item.lineId || item.sku;
      priceMap[key] = item.unitPrice ?? 0;
    }
    return (
      acc +
      calculateQuoteTotals(
        effectiveItems,
        priceMap,
        order.discountPercent ?? 0,
        order.freightCost ?? 0
      ).finalTotal
    );
  }, 0);

  const handleExportClick = () => {
    onExportOrdersCsv(filteredOrders);
    setCsvFeedbackCount(filteredOrders.length);
    setTimeout(() => setCsvFeedbackCount(null), 4000);
  };

  const handleConfirmDeleteOrder = async () => {
    if (!orderToDelete || !onDeleteOrder || isDeletingOrder) return;
    if (!deletePasswordInput.trim()) {
      setDeleteOrderError(
        'Informe a senha de exclusão para apagar este orçamento permanentemente.'
      );
      return;
    }
    const label = `${orderToDelete.protocol} — ${orderToDelete.customerName}`;
    setIsDeletingOrder(true);
    setDeleteOrderError(null);
    try {
      const res = await onDeleteOrder(orderToDelete.id, deletePasswordInput);
      if (res && res.ok === false) {
        setDeleteOrderError(
          res.errorMessage ||
            'Não foi possível excluir o orçamento no Firestore.'
        );
        return;
      }
      setOrderToDelete(null);
      setDeletePasswordInput('');
      setShowDeletePassword(false);
      setDeletedOrderFeedback(label);
      setTimeout(() => setDeletedOrderFeedback(null), 5000);
    } catch (err) {
      setDeleteOrderError(
        err instanceof Error
          ? err.message
          : 'Erro ao excluir orçamento no Firestore.'
      );
    } finally {
      setIsDeletingOrder(false);
    }
  };

  const executeTransition = async (
    order: Order,
    targetStatus: CanonicalQuoteStatus,
    options?: { reason?: string; authorizedByAdmin?: boolean }
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    if (onTransitionOrderStatus) {
      const res = await onTransitionOrderStatus(order, targetStatus, options);
      if (res.ok) {
        const movedToHistory =
          !isHistoryMode && isCanonicalTerminalStatus(targetStatus);
        const movedToActive =
          isHistoryMode && isCanonicalActiveStatus(targetStatus);
        if (movedToHistory || movedToActive) {
          setMovedOrderFeedback({
            protocol: order.protocol,
            customerName: order.customerName,
            newStatusLabel: CANONICAL_STATUS_METADATA[targetStatus].label,
            movedToHistory,
          });
          setTimeout(() => setMovedOrderFeedback(null), 6000);
        }
      }
      return res;
    }

    if (onUpdateOrderStatus) {
      const legacyStatus = projectCanonicalToLegacyOrderStatus(targetStatus);
      onUpdateOrderStatus(order.id, legacyStatus);
      const movedToHistory =
        !isHistoryMode && isHistoryOrderStatus(legacyStatus);
      const movedToActive =
        isHistoryMode && isActiveOrderStatus(legacyStatus);
      if (movedToHistory || movedToActive) {
        setMovedOrderFeedback({
          protocol: order.protocol,
          customerName: order.customerName,
          newStatusLabel: CANONICAL_STATUS_METADATA[targetStatus].label,
          movedToHistory,
        });
        setTimeout(() => setMovedOrderFeedback(null), 6000);
      }
      return { ok: true };
    }
    return { ok: false, errorMessage: 'Handler de transição indisponível.' };
  };

  const handleTransitionButtonClick = (
    order: Order,
    targetStatus: CanonicalQuoteStatus,
    requiresAuthorization: boolean,
    ruleDescription: string
  ) => {
    const currentStatus = getEffectiveCanonicalStatus(order);
    if (currentStatus === targetStatus) return;

    if (requiresAuthorization) {
      setPrivilegedReason('');
      setPrivilegedError('');
      setPrivilegedModal({
        order,
        fromStatus: currentStatus,
        targetStatus,
        ruleDescription,
      });
      return;
    }

    void executeTransition(order, targetStatus, { authorizedByAdmin: false });
  };

  const handleConfirmPrivilegedTransition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!privilegedModal) return;
    const trimmed = privilegedReason.trim();
    if (trimmed.length < 5) {
      setPrivilegedError(
        'Informe um motivo detalhado (mínimo de 5 caracteres) para registrar na trilha de auditoria.'
      );
      return;
    }
    setPrivilegedSubmitting(true);
    setPrivilegedError('');
    try {
      const result = await executeTransition(
        privilegedModal.order,
        privilegedModal.targetStatus,
        {
          reason: trimmed,
          authorizedByAdmin: true,
        }
      );
      if (result.ok) {
        setPrivilegedModal(null);
        setPrivilegedReason('');
      } else {
        setPrivilegedError(
          result.errorMessage || 'Não foi possível concluir a transição crítica.'
        );
      }
    } finally {
      setPrivilegedSubmitting(false);
    }
  };

  const submitManualQuote = async (mode: 'save' | 'save_and_price') => {
    if (isCreatingManual) return;
    if (!newCustomerName.trim()) {
      setNewFormError('Informe o nome do cliente ou empresa.');
      return;
    }
    if (!newWhatsapp.trim()) {
      setNewFormError('Informe o WhatsApp do cliente.');
      return;
    }
    if (!newVehicleModel.trim()) {
      setNewFormError('Informe o modelo do veículo ou máquina.');
      return;
    }
    if (manualSelectedItems.length === 0) {
      setNewFormError(
        'Adicione pelo menos 1 peça do estoque, serviço ou item avulso ao orçamento.'
      );
      return;
    }

    const cleanModel = newVehicleModel.trim();
    const cleanEngine = newVehicleEngine.trim();
    const cleanYear = newVehicleYear.trim();
    const cleanPlate = newVehiclePlate.trim().toUpperCase();
    const cleanChassis = newVehicleChassis.trim().toUpperCase();
    const composedVehicleSummary = [
      cleanModel,
      cleanEngine ? `Motor ${cleanEngine}` : '',
      cleanYear ? `Ano ${cleanYear}` : '',
      cleanPlate ? `Placa ${cleanPlate}` : '',
      cleanChassis ? `Chassi ${cleanChassis}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const composedPartsSummary = manualSelectedItems
      .map((it) => `${formatQuantityBr(it.quantity)}x ${it.name}`)
      .join(' | ');

    setManualSubmitMode(mode);
    setIsCreatingManual(true);
    setNewFormError('');
    try {
      const res = await onCreateCustomSolicitacao?.({
        nome_cliente: newCustomerName.trim(),
        whatsapp: newWhatsapp.trim(),
        cpf_cnpj: newCustomerDocument.trim() || undefined,
        contato: newCustomerContact.trim() || undefined,
        endereco: newCustomerAddress.trim() || undefined,
        bairro: newCustomerNeighborhood.trim() || undefined,
        cep: newCustomerZipCode.trim() || undefined,
        cidade_uf: newCustomerCityState.trim() || undefined,
        vendedor: newSellerName.trim() || undefined,
        dados_veiculo: composedVehicleSummary,
        modelo_veiculo: cleanModel,
        motor_veiculo: cleanEngine || undefined,
        ano_veiculo: cleanYear || undefined,
        placa_veiculo: cleanPlate || undefined,
        chassi_veiculo: cleanChassis || undefined,
        peca_solicitada: composedPartsSummary,
        items: manualSelectedItems,
        observacoes: newNotes.trim(),
      });
      if (res && res.ok === false) {
        setNewFormError(
          res.errorMessage ||
            'Não foi possível gravar o orçamento manual no Firestore.'
        );
        return;
      }
      const createdCustomer = newCustomerName.trim();
      const createdOrder = res && 'createdOrder' in res ? res.createdOrder : undefined;

      if (autoSaveCustomerOnManualQuote && onQuickSaveCustomer) {
        await onQuickSaveCustomer({
          selectedCustomerId: selectedManualCustomerId || undefined,
          name: createdCustomer,
          document: newCustomerDocument.trim() || undefined,
          phone: newWhatsapp.trim() || undefined,
          contactName: newCustomerContact.trim() || undefined,
          zipCode: newCustomerZipCode.trim() || undefined,
          address: newCustomerAddress.trim() || undefined,
          neighborhood: newCustomerNeighborhood.trim() || undefined,
          cityState: newCustomerCityState.trim() || undefined,
          customerType: manualCustomerTypeHint,
          vehicle: cleanModel
            ? {
                model: cleanModel,
                engine: cleanEngine || undefined,
                year: cleanYear || undefined,
                licensePlate: cleanPlate || undefined,
                chassis: cleanChassis || undefined,
              }
            : undefined,
        });
      }

      setSelectedManualCustomerId('');
      setManualCustomerTypeHint(undefined);
      setManualSaveCustomerFeedback(null);
      setAutoSaveCustomerOnManualQuote(false);
      setNewCustomerName('');
      setNewWhatsapp('');
      setNewCustomerDocument('');
      setNewCustomerContact('');
      setNewCustomerAddress('');
      setNewCustomerNeighborhood('');
      setNewCustomerZipCode('');
      setNewCustomerCityState('');
      setNewSellerName('');
      setIsCustomManualSeller(false);
      setNewVehicleModel('');
      setNewVehicleEngine('');
      setNewVehicleYear('');
      setNewVehiclePlate('');
      setNewVehicleChassis('');
      setManualSelectedItems([]);
      setManualQtyInputsByLine({});
      setShowExtraManualFields(false);
      setShowManualAdhocForm(false);
      setAdhocItemName('');
      setAdhocItemDescription('');
      setAdhocItemBrand('');
      setAdhocItemQty('1');
      setAdhocItemPrice('');
      setNewNotes('');
      setNewFormError('');
      setIsNewModalOpen(false);

      if (mode === 'save_and_price' && createdOrder) {
        onOpenQuoteModal(createdOrder);
      } else {
        setManualCreatedFeedback(
          `Orçamento manual de "${createdCustomer}" gravado e confirmado no Firestore.`
        );
        setTimeout(() => setManualCreatedFeedback(null), 5000);
      }
    } catch (err) {
      setNewFormError(
        err instanceof Error
          ? err.message
          : 'Erro ao gravar orçamento manual no Firestore.'
      );
    } finally {
      setIsCreatingManual(false);
    }
  };

  const handleCreateManualQuoteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitManualQuote('save');
  };

  const renderCanonicalStatusLabel = (status: CanonicalQuoteStatus) => {
    switch (status) {
      case 'novo_pedido':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-400">
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>Novo pedido</span>
          </span>
        );
      case 'em_analise':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
            <SearchCheck className="w-3.5 h-3.5 shrink-0" />
            <span>Em análise</span>
          </span>
        );
      case 'proposta_preparada':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-400">
            <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
            <span>Proposta preparada</span>
          </span>
        );
      case 'proposta_disponibilizada':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-400">
            <Send className="w-3.5 h-3.5 shrink-0" />
            <span>Proposta disponibilizada</span>
          </span>
        );
      case 'proposta_enviada_confirmada':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-400">
            <MessageSquare className="w-3.5 h-3.5 shrink-0" />
            <span>Enviada e confirmada</span>
          </span>
        );
      case 'aguardando_cliente':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-400">
            <Hourglass className="w-3.5 h-3.5 shrink-0" />
            <span>Aguardando cliente</span>
          </span>
        );
      case 'venda_concluida':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>Venda concluída</span>
          </span>
        );
      case 'cancelado':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            <span>Cancelado</span>
          </span>
        );
    }
  };

  const formatOriginLabel = (origin?: Order['origin']): string => {
    if (origin === 'site_landing') return 'Site / Loja';
    if (origin === 'erp_manual') return 'ERP Manual';
    if (origin === 'whatsapp_balcao') return 'WhatsApp / Balcão';
    if (origin === 'legacy_import') return 'Importação Legada';
    return 'Loja / ERP';
  };

  return (
    <div
      className="space-y-5"
      data-testid={
        isHistoryMode ? 'history-orders-view' : 'unified-orders-view'
      }
    >
      {/* Resumo Financeiro e Operacional Exclusivo da Aba Concluídos & Cancelados */}
      {isHistoryMode && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
            <span className="text-xs text-slate-400 font-medium">
              Pedidos c/ Venda Concluída
            </span>
            <div className="flex items-baseline justify-between gap-2 pt-1">
              <span className="text-2xl font-bold font-mono text-emerald-400 tabular-nums">
                {completedOrdersList.length}
              </span>
              <span className="text-xs text-slate-400">
                Baixa automática no estoque
              </span>
            </div>
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
            <span className="text-xs text-slate-400 font-medium">
              Total Faturado (Vendas Concluídas)
            </span>
            <div className="flex items-baseline justify-between gap-2 pt-1">
              <span className="text-2xl font-bold font-mono text-white tabular-nums">
                {formatCurrencyBRL(completedRevenueTotal)}
              </span>
              <span className="text-xs text-emerald-400 font-medium">
                Receita consolidada
              </span>
            </div>
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-1">
            <span className="text-xs text-slate-400 font-medium">
              Orçamentos Cancelados
            </span>
            <div className="flex items-baseline justify-between gap-2 pt-1">
              <span className="text-2xl font-bold font-mono text-rose-400 tabular-nums">
                {cancelledOrdersList.length}
              </span>
              <span className="text-xs text-slate-400">
                Podem ser reabertos a qualquer momento
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Alerta de Prioridade para Orçamentos Ativos sem Resposta há mais de 24 Horas */}
      {!isHistoryMode && overdueOrdersInScope.length > 0 && (
        <div
          role="region"
          aria-label="Alerta de pedidos ativos sem resposta há mais de 24 horas"
          data-testid="overdue-24h-summary-banner"
          className="bg-rose-950/50 border border-rose-500/50 rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-rose-100">
                Atenção: {overdueOrdersInScope.length}{' '}
                {overdueOrdersInScope.length === 1
                  ? 'pedido ativo está'
                  : 'pedidos ativos estão'}{' '}
                sem resposta há mais de 24 horas
              </p>
              <p className="text-xs text-rose-200/80">
                Esses registros foram destacados em vermelho e fixados automaticamente no topo da fila para atendimento imediato.
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="toggle-overdue-only-btn"
            onClick={() => setOverdueOnly(!overdueOnly)}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              overdueOnly
                ? 'bg-slate-800 hover:bg-slate-700 border border-rose-500/40 text-rose-200'
                : 'bg-rose-600 hover:bg-rose-500 text-white'
            }`}
          >
            {overdueOnly
              ? 'Mostrar Todos os Ativos'
              : `Filtrar Atrasados +24h (${overdueOrdersInScope.length})`}
          </button>
        </div>
      )}

      {/* Barra de Controle de Orçamentos & Pedidos */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-white">
              {isHistoryMode
                ? 'Histórico de Pedidos Concluídos & Cancelados'
                : 'Central Unificada de Orçamentos & Pedidos (Em Aberto)'}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {isHistoryMode
                ? 'Arquivo dedicado para conferência de vendas fechadas e pedidos cancelados. Você pode exportar relatórios ou reabrir qualquer pedido para a fila ativa.'
                : 'Fila ativa de cotações unificadas (#COT) com vínculo direto ao catálogo de estoque, alerta de atraso (+24h) e envio de proposta em lista no WhatsApp.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!isHistoryMode && onSwitchToHistoryTab && (
              <button
                type="button"
                data-testid="open-history-tab-shortcut-btn"
                onClick={onSwitchToHistoryTab}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>
                  Ver Concluídos &amp; Cancelados (
                  {
                    orders.filter((o) => isHistoryOrderStatus(o.status))
                      .length
                  }
                  )
                </span>
              </button>
            )}

            {isHistoryMode && onSwitchToActiveTab && (
              <button
                type="button"
                data-testid="open-active-tab-shortcut-btn"
                onClick={onSwitchToActiveTab}
                className="px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 text-xs font-bold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ClipboardList className="w-4 h-4 shrink-0" />
                <span>
                  Voltar para Orçamentos Ativos (
                  {orders.filter((o) => isActiveOrderStatus(o.status)).length})
                </span>
              </button>
            )}

            {!isHistoryMode && (onCreateManualBatch || onCreateCustomSolicitacao) && (
              <button
                type="button"
                data-testid="open-new-custom-quote-modal-btn"
                onClick={() => {
                  if (onCreateManualBatch) {
                    setAppendTargetBatch(null);
                    setIsManualBatchModalOpen(true);
                  } else {
                    setNewFormError('');
                    setIsNewModalOpen(true);
                  }
                }}
                className="px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 text-xs font-bold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Registrar Orçamento Manual</span>
              </button>
            )}

            <button
              type="button"
              data-testid="export-orders-csv-btn"
              onClick={handleExportClick}
              disabled={filteredOrders.length === 0}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Exportar CSV ({filteredOrders.length})</span>
            </button>
          </div>
        </div>

        {/* Abas de Status Canônico (8 Etapas) + Campo de Busca */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => {
                handleStatusChange('ALL');
                if (overdueOnly) setOverdueOnly(false);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                effectiveStatusFilter === 'ALL' && !overdueOnly
                  ? 'bg-orange-500 text-slate-950 font-bold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {isHistoryMode
                ? `Todos do Histórico (${scopedOrders.length})`
                : `Todos Ativos (${scopedOrders.length})`}
            </button>
            {availableCanonicalStatuses.map((st) => {
              const count = scopedOrders.filter(
                (o) => getEffectiveCanonicalStatus(o) === st
              ).length;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => handleStatusChange(st)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    effectiveStatusFilter === st
                      ? 'bg-orange-500 text-slate-950 font-bold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {CANONICAL_STATUS_METADATA[st].shortLabel} ({count})
                </button>
              );
            })}
          </div>

          <div className="relative flex-1 max-w-md">
            <label
              htmlFor={
                isHistoryMode ? 'history-orders-search' : 'active-orders-search'
              }
              className="sr-only"
            >
              Buscar por cliente, WhatsApp, veículo, peça ou protocolo
            </label>
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id={
                isHistoryMode ? 'history-orders-search' : 'active-orders-search'
              }
              type="text"
              data-testid="orders-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por cliente, WhatsApp, veículo, peça ou protocolo..."
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg pl-10 pr-8 py-2 text-xs text-white placeholder-slate-500 outline-none"
            />
            {searchQuery.trim() !== '' && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Limpar busca de orçamentos"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Seletor de Intervalo de Datas (Date Range Picker) */}
        <DateRangePicker
          startDate={dateRange.startDate}
          endDate={dateRange.endDate}
          onChange={setDateRange}
          totalMatchingCount={filteredOrders.length}
          testIdPrefix={
            isHistoryMode ? 'history-date-range' : 'orders-date-range'
          }
        />

        {operationFeedback && (
          <div
            role="alert"
            data-testid="orders-operation-feedback"
            className={`rounded-lg px-4 py-2.5 text-xs border flex items-center justify-between gap-3 ${
              operationFeedback.type === 'conflict'
                ? 'bg-amber-950/80 border-amber-500/50 text-amber-100'
                : operationFeedback.type === 'error'
                ? 'bg-rose-950/80 border-rose-500/50 text-rose-100'
                : 'bg-emerald-950/80 border-emerald-500/40 text-emerald-100'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              {operationFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <span>{operationFeedback.message}</span>
            </span>
            {onDismissOperationFeedback && (
              <button
                type="button"
                onClick={onDismissOperationFeedback}
                aria-label="Fechar aviso"
                className="p-1 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {movedOrderFeedback && (
          <div
            role="status"
            data-testid="order-moved-feedback"
            className="bg-emerald-950/80 border border-emerald-500/40 rounded-lg px-4 py-2.5 text-xs text-emerald-100 flex flex-wrap items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                O orçamento{' '}
                <strong className="font-mono">
                  {movedOrderFeedback.protocol}
                </strong>{' '}
                ({movedOrderFeedback.customerName}) foi marcado como{' '}
                <strong>{movedOrderFeedback.newStatusLabel}</strong> e movido para{' '}
                {movedOrderFeedback.movedToHistory
                  ? 'a aba Concluídos & Cancelados.'
                  : 'a Central de Orçamentos Ativos.'}
              </span>
            </span>

            {movedOrderFeedback.movedToHistory && onSwitchToHistoryTab && (
              <button
                type="button"
                onClick={() => {
                  setMovedOrderFeedback(null);
                  onSwitchToHistoryTab();
                }}
                className="px-3 py-1 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <span>Abrir Concluídos &amp; Cancelados</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}

            {!movedOrderFeedback.movedToHistory && onSwitchToActiveTab && (
              <button
                type="button"
                onClick={() => {
                  setMovedOrderFeedback(null);
                  onSwitchToActiveTab();
                }}
                className="px-3 py-1 rounded-md bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <span>Ir para Central de Orçamentos</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {csvFeedbackCount !== null && (
          <div
            role="status"
            data-testid="orders-csv-feedback"
            className="bg-emerald-950/80 border border-emerald-500/40 rounded-lg px-4 py-2.5 text-xs text-emerald-100 flex items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Arquivo CSV gerado com sucesso ({csvFeedbackCount}{' '}
                {csvFeedbackCount === 1
                  ? 'registro exportado'
                  : 'registros exportados'}
                ).
              </span>
            </span>
          </div>
        )}

        {manualCreatedFeedback && (
          <div
            role="status"
            data-testid="manual-order-created-feedback"
            className="bg-emerald-950/80 border border-emerald-500/40 rounded-lg px-4 py-2.5 text-xs text-emerald-100 flex items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{manualCreatedFeedback}</span>
            </span>
            <button
              type="button"
              onClick={() => setManualCreatedFeedback(null)}
              aria-label="Fechar aviso"
              className="text-emerald-300 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {deletedOrderFeedback && (
          <div
            role="status"
            data-testid="orders-delete-feedback"
            className="bg-rose-950/80 border border-rose-500/40 rounded-lg px-4 py-2.5 text-xs text-rose-100 flex items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-rose-400 shrink-0" />
              <span>
                Registro de orçamento <strong>{deletedOrderFeedback}</strong>{' '}
                excluído permanentemente do sistema e confirmado no Firestore.
              </span>
            </span>
          </div>
        )}
      </div>

      {/* Lista de Pedidos / Orçamentos */}
      {filteredOrders.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center mx-auto text-slate-400">
            {isHistoryMode ? (
              <Archive className="w-6 h-6" />
            ) : (
              <ClipboardList className="w-6 h-6" />
            )}
          </div>
          <h4 className="text-base font-bold text-white">
            {isHistoryMode
              ? 'Nenhum Pedido Concluído ou Cancelado para o Filtro Atual'
              : 'Nenhum Orçamento em Aberto para o Filtro Atual'}
          </h4>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            {isHistoryMode
              ? 'Assim que você marcar uma cotação como "Venda Concluída" ou "Cancelado" na Central de Orçamentos, ela será arquivada automaticamente aqui.'
              : 'Todos os orçamentos concluídos ou cancelados foram movidos para a aba "Concluídos & Cancelados". Novas solicitações da Landing Page aparecerão aqui em tempo real.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {displayEntries.map((entry) => {
            if (entry.kind === 'batch') {
              const batch = entry.batch;
              const isExpanded = expandedBatchIds[batch.batchId] ?? true;
              return (
                <BatchOrderCard
                  key={entry.key}
                  batch={batch}
                  isExpanded={isExpanded}
                  onToggleExpand={() =>
                    setExpandedBatchIds((prev) => ({
                      ...prev,
                      [batch.batchId]: !(prev[batch.batchId] ?? true),
                    }))
                  }
                  companyProfile={companyProfile}
                  isHistoryMode={isHistoryMode}
                  onOpenQuoteModal={onOpenQuoteModal}
                  onAddVehicleToBatch={
                    !isHistoryMode && onCreateManualBatch
                      ? (target) => {
                          setAppendTargetBatch(target);
                          setIsManualBatchModalOpen(true);
                        }
                      : undefined
                  }
                  onRequestTransitionStatus={(ord, targetStatus) => {
                    const current = getEffectiveCanonicalStatus(ord);
                    const rule = getAllowedTransitionsForStatus(current).find(
                      (r) => r.to === targetStatus
                    );
                    handleTransitionButtonClick(
                      ord,
                      targetStatus,
                      Boolean(rule?.requiresAuthorization),
                      rule?.description ||
                        'Transição de status em lote multi-veículo'
                    );
                  }}
                  onRequestDeleteOrder={
                    onDeleteOrder ? (ord) => setOrderToDelete(ord) : undefined
                  }
                  onDuplicateOrder={
                    onDuplicateOrder ? handleDuplicateOrderClick : undefined
                  }
                  duplicatingOrderId={duplicatingOrderId}
                  onSaveBatchVehiclesToFleet={onSaveBatchVehiclesToFleet}
                  draftIds={draftIds}
                />
              );
            }

            const order = entry.order;
            const effectiveItems: OrderItem[] =
              order.items.length === 1 && order.items[0].name.includes('|')
                ? parseSolicitacaoItems(
                    order.items[0].name,
                    undefined,
                    order.items[0].unitPrice ?? 0
                  )
                : order.items;

            const priceMap: Record<string, number> = {};
            for (const item of effectiveItems) {
              const key = item.lineId || item.sku;
              priceMap[key] = item.unitPrice ?? 0;
            }
            const totals = calculateQuoteTotals(
              effectiveItems,
              priceMap,
              order.discountPercent ?? 0,
              order.freightCost ?? 0
            );

            const normalizedOrder: Order = {
              ...order,
              items: effectiveItems,
              itemsCount: Math.max(
                1,
                roundQuantity(
                  effectiveItems.reduce(
                    (acc, it) => acc + parseFlexibleQuantity(it.quantity, 1),
                    0
                  ),
                  4
                )
              ),
            };

            const phoneValidation = validateBrazilianWhatsAppPhone(
              order.customerPhone
            );
            const directWaLink = phoneValidation.valid
              ? buildDirectOrderWhatsAppCtaLink(normalizedOrder, priceMap, {
                  discountPercent: order.discountPercent ?? 0,
                  freightCost: order.freightCost ?? 0,
                  paymentTerms: order.paymentTerms,
                  invoicePaymentType: order.invoicePaymentType,
                  paymentInstallments: order.paymentInstallments,
                  paymentCardBrand: order.paymentCardBrand,
                  deliveryLeadTime: order.deliveryLeadTime,
                })
              : '';

            const hasLinkedCatalogParts = effectiveItems.some(
              (it) => Boolean(it.catalogProductId || it.catalogSku)
            );

            const ageInfo = getOrderPendingAgeInfo(order, nowMs);
            const isOverdue24h = !isHistoryMode && ageInfo.isOverdue24h;

            const isMarkupOpen =
              canViewInternalCosts && Boolean(openMarkupByOrderId[order.id]);
            const rawCost = costByOrderId[order.id] ?? '';
            const rawMargin = marginByOrderId[order.id] ?? '35';
            const markupCalc = calculateQuickMarkupPrice(
              parseBrazilianDecimalInput(rawCost) ?? 0,
              parseBrazilianDecimalInput(rawMargin) ?? 0
            );

            const currentCanonicalStatus = getEffectiveCanonicalStatus(order);
            const allowedTransitions = getAllowedTransitionsForStatus(
              currentCanonicalStatus
            );
            const canonicalDocId =
              order.canonicalId ||
              order.solicitacaoId ||
              order.id.replace(/^ord-from-/, '');
            const changeHistory = order.changeHistory || [];
            const isHistoryAccordionOpen = Boolean(
              openHistoryByOrderId[order.id]
            );
            const needsMirrorRecovery =
              order.syncMeta?.mirrorStatus === 'pending_recovery';
            const hasLocalDraft =
              draftSyncTick >= 0 && hasQuotePricingDraft(canonicalDocId);
            const matchedBids = findLinkedBidsForOrder(order, linkedBids);
            const matchedServiceOrders = findLinkedServiceOrdersForOrder(
              order,
              linkedServiceOrders
            );

            return (
              <article
                key={order.id}
                data-testid={`order-card-${order.id}`}
                data-overdue-24h={isOverdue24h ? 'true' : 'false'}
                className={`rounded-xl p-4 sm:p-5 space-y-4 transition-colors ${
                  isOverdue24h
                    ? 'bg-rose-950/25 border-2 border-rose-500/70'
                    : 'bg-[#111827] border border-slate-800'
                }`}
              >
                {/* Faixa de Destaque no Topo do Card se estiver sem resposta há mais de 24h */}
                {isOverdue24h && (
                  <div
                    data-testid={`overdue-24h-badge-${order.id}`}
                    className="bg-rose-950/80 border border-rose-500/50 rounded-lg px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span className="inline-flex items-center gap-2 font-bold text-rose-200">
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>
                        ALERTA DE ATRASO (+24H): {ageInfo.badgeLabel24h} sem resposta comercial
                      </span>
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-rose-300 tabular-nums">
                      Prioridade Máxima &middot; Fixado no Topo
                    </span>
                  </div>
                )}

                {/* Cabeçalho do Orçamento */}
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-slate-800 pb-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      <span className="font-mono text-sm font-bold text-orange-400 tabular-nums">
                        {order.protocol}
                      </span>
                      <span aria-hidden="true" className="text-slate-600">
                        &middot;
                      </span>
                      <span className="font-mono text-slate-400 tabular-nums">
                        {order.createdAt}
                      </span>
                      <span aria-hidden="true" className="text-slate-600">
                        &middot;
                      </span>
                      {renderCanonicalStatusLabel(currentCanonicalStatus)}
                      {order.stockDeducted && (
                        <>
                          <span aria-hidden="true" className="text-slate-600">
                            &middot;
                          </span>
                          <span
                            data-testid={`stock-deducted-badge-${order.id}`}
                            className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-emerald-400"
                          >
                            <PackageCheck className="w-3.5 h-3.5" />
                            <span>
                              Estoque Baixado
                              {order.activeStockOperationId
                                ? ` (${order.activeStockOperationId})`
                                : ''}
                            </span>
                          </span>
                        </>
                      )}
                      {!order.stockDeducted &&
                        order.lastStockReversalOperationId && (
                          <>
                            <span aria-hidden="true" className="text-slate-600">
                              &middot;
                            </span>
                            <span
                              data-testid={`stock-reversed-badge-${order.id}`}
                              className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-sky-400"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>
                                Estoque Estornado (
                                {order.lastStockReversalOperationId})
                              </span>
                            </span>
                          </>
                        )}
                      {matchedBids.map((bid) => (
                        <React.Fragment key={bid.id}>
                          <span aria-hidden="true" className="text-slate-600">
                            &middot;
                          </span>
                          <button
                            type="button"
                            onClick={onOpenBiddingTab}
                            data-testid={`order-linked-bid-badge-${order.id}`}
                            title="Abrir módulo de Licitações (status sincronizado automaticamente)"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300 hover:text-amber-200 underline decoration-amber-500/40 underline-offset-2 cursor-pointer"
                          >
                            <Landmark className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Licitação {bid.processNumber} (
                              {BID_STATUS_LABELS[bid.status] || bid.status})
                            </span>
                          </button>
                        </React.Fragment>
                      ))}
                      {matchedServiceOrders.map((os) => (
                        <React.Fragment key={os.id}>
                          <span aria-hidden="true" className="text-slate-600">
                            &middot;
                          </span>
                          <button
                            type="button"
                            onClick={onOpenWorkshopTab}
                            data-testid={`order-linked-os-badge-${order.id}`}
                            title="Abrir Ordem de Serviço na Oficina (status sincronizado automaticamente)"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-300 hover:text-cyan-200 underline decoration-cyan-500/40 underline-offset-2 cursor-pointer"
                          >
                            <Wrench className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {os.osNumber} (
                              {SERVICE_ORDER_STATUS_LABELS[os.status] ||
                                os.status}
                              )
                            </span>
                          </button>
                        </React.Fragment>
                      ))}
                      {order.isSimulation && (
                        <>
                          <span aria-hidden="true" className="text-slate-600">
                            &middot;
                          </span>
                          <span className="text-xs font-mono font-semibold text-amber-400">
                            Simulação (sem baixa de estoque)
                          </span>
                        </>
                      )}
                    </div>

                    {/* Metadados Canônicos Inline (sem pílulas) */}
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                      <span>v{order.version ?? 1}</span>
                      <span className="text-slate-600">&middot;</span>
                      <span>schema v{order.schemaVersion ?? 1}</span>
                      <span className="text-slate-600">&middot;</span>
                      <span>Origem: {formatOriginLabel(order.origin)}</span>
                      {order.proposalVersionNumber &&
                        order.proposalVersionNumber > 0 && (
                          <>
                            <span className="text-slate-600">&middot;</span>
                            <span>Proposta #{order.proposalVersionNumber}</span>
                          </>
                        )}
                      {order.sentConfirmedAt && (
                        <>
                          <span className="text-slate-600">&middot;</span>
                          <span className="text-emerald-400">
                            Envio confirmado em{' '}
                            {new Date(order.sentConfirmedAt).toLocaleString(
                              'pt-BR'
                            )}
                            {order.sentConfirmedBy
                              ? ` por ${order.sentConfirmedBy}`
                              : ''}
                          </span>
                        </>
                      )}
                      {order.legacyStatus && (
                        <>
                          <span className="text-slate-600">&middot;</span>
                          <span>Legado: {order.legacyStatus}</span>
                        </>
                      )}
                      {order.recognizedDuplicateIds &&
                        order.recognizedDuplicateIds.length > 0 && (
                          <>
                            <span className="text-slate-600">&middot;</span>
                            <span className="text-sky-400">
                              Duplicado vinculado (preservado):{' '}
                              {order.recognizedDuplicateIds.join(', ')}
                            </span>
                          </>
                        )}
                      {hasLocalDraft && (
                        <>
                          <span className="text-slate-600">&middot;</span>
                          <span
                            data-testid={`order-local-draft-indicator-${order.id}`}
                            className="text-amber-400 font-semibold font-sans"
                          >
                            Rascunho local pendente
                          </span>
                        </>
                      )}
                      {needsMirrorRecovery && onRecoverMirror && (
                        <>
                          <span className="text-slate-600">&middot;</span>
                          <button
                            type="button"
                            onClick={() => onRecoverMirror(canonicalDocId)}
                            className="inline-flex items-center gap-1 text-amber-400 hover:text-amber-300 font-semibold underline cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Reconciliar Espelho orders</span>
                          </button>
                        </>
                      )}
                    </div>

                    <h4 className="text-base font-bold text-white break-words">
                      {order.customerName}
                    </h4>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300 pt-0.5">
                      {phoneValidation.valid ? (
                        <span className="inline-flex items-center gap-1.5">
                          <Phone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span className="font-mono tabular-nums">
                            {phoneValidation.formattedDisplay}
                          </span>
                        </span>
                      ) : (
                        <span
                          title={phoneValidation.errorMessage}
                          className="inline-flex items-center gap-1.5 text-rose-400 font-medium"
                        >
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>WhatsApp ausente/inválido</span>
                        </span>
                      )}
                      {order.customerDocument && (
                        <>
                          <span aria-hidden="true" className="text-slate-600">
                            &middot;
                          </span>
                          <span className="font-mono tabular-nums text-slate-200">
                            CPF/CNPJ: {order.customerDocument}
                          </span>
                        </>
                      )}
                      {order.customerContact && (
                        <>
                          <span aria-hidden="true" className="text-slate-600">
                            &middot;
                          </span>
                          <span className="break-words">
                            Contato: {order.customerContact}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-slate-600">
                        &middot;
                      </span>
                      <span className="inline-flex items-center gap-1.5 break-words">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>
                          {[
                            order.customerAddress,
                            order.customerNeighborhood,
                            order.customerZipCode
                              ? `CEP ${order.customerZipCode}`
                              : '',
                            order.cityState,
                          ]
                            .filter(Boolean)
                            .join(' — ')}
                        </span>
                      </span>
                      {order.sellerName && (
                        <>
                          <span aria-hidden="true" className="text-slate-600">
                            &middot;
                          </span>
                          <span className="text-slate-300">
                            Vendedor: <strong className="text-white font-medium">{order.sellerName}</strong>
                          </span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-slate-600">
                        &middot;
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium break-words">
                        <Truck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>Veículo/Máquina: {order.vehicleInfo}</span>
                      </span>
                    </div>

                    {order.notes && (
                      <p className="text-xs text-slate-400 pt-1 break-words">
                        Observação:{' '}
                        <span className="text-slate-200">{order.notes}</span>
                      </p>
                    )}
                  </div>

                  {/* Ações Primárias: Ajustar Preço / Vincular Estoque + Abrir WhatsApp */}
                  <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-2.5 shrink-0">
                    <div className="text-left lg:text-right">
                      <span className="text-[11px] text-slate-400 block">
                        Valor Total da Proposta (c/ Frete)
                      </span>
                      <span className="text-lg font-bold font-mono text-white tabular-nums">
                        {formatCurrencyBRL(totals.finalTotal)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid={`open-quote-modal-btn-${order.id}`}
                        onClick={() => onOpenQuoteModal(normalizedOrder)}
                        className="px-3.5 py-2.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Calculator className="w-4 h-4" />
                        <span>Ajustar Preço / Peças e Serviços</span>
                      </button>

                      <button
                        type="button"
                        data-testid={`download-order-pdf-btn-${order.id}`}
                        title="Gerar e baixar PDF do orçamento para entregar ao cliente"
                        onClick={() =>
                          generateQuoteClientPdf({
                            protocol: order.protocol,
                            createdAt: order.createdAt,
                            validityDate: order.validityDate,
                            vehicleInfo: order.vehicleInfo,
                            vehicleModel: order.vehicleModel,
                            vehicleEngine: order.vehicleEngine,
                            vehicleYear: order.vehicleYear,
                            licensePlate: order.licensePlate,
                            chassis: order.chassis,
                            customerName: order.customerName,
                            customerDocument: order.customerDocument,
                            customerContact: order.customerContact,
                            customerPhone: order.customerPhone,
                            customerAddress: order.customerAddress,
                            customerNeighborhood: order.customerNeighborhood,
                            customerZipCode: order.customerZipCode,
                            cityState: order.cityState,
                            sellerName: order.sellerName,
                            invoicePaymentType: order.invoicePaymentType,
                            paymentInstallments: order.paymentInstallments,
                            paymentCardBrand: order.paymentCardBrand,
                            invoiceDescription: order.invoiceDescription,
                            paymentTerms: order.paymentTerms,
                            deliveryLeadTime: order.deliveryLeadTime,
                            nfeNumber: order.nfeNumber,
                            nfeStatus: order.nfeStatus,
                            notes: order.notes,
                            discountPercent: order.discountPercent ?? 0,
                            freightCost: order.freightCost ?? 0,
                            items: effectiveItems.map((it) => ({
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
                          })
                        }
                        className="px-3 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <FileDown className="w-4 h-4" />
                        <span>PDF</span>
                      </button>

                      <button
                        type="button"
                        data-testid={`emit-nfe-order-btn-${order.id}`}
                        title="Emitir ou consultar NF-e Modelo 55 (Focus NFe / Sandbox)"
                        onClick={() => setFiscalModalOrder(normalizedOrder)}
                        className="px-3 py-2.5 rounded-lg bg-emerald-700/90 hover:bg-emerald-600 text-white font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <FileCheck2 className="w-4 h-4" />
                        <span>Emitir NF-e</span>
                      </button>

                      {onOpenVehicleDossier && order.licensePlate && (
                        <button
                          type="button"
                          data-testid={`order-open-dossier-btn-${order.id}`}
                          title={`Abrir Prontuário Histórico da placa ${order.licensePlate}`}
                          onClick={() => onOpenVehicleDossier(order.licensePlate!)}
                          className="px-3 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 hover:text-sky-200 font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <History className="w-4 h-4" />
                          <span>Prontuário</span>
                        </button>
                      )}

                      {onDuplicateOrder && (
                        <button
                          type="button"
                          data-testid={`duplicate-order-btn-${order.id}`}
                          disabled={duplicatingOrderId === order.id}
                          title="Criar novo orçamento copiando cliente, veículo, itens, preços e condições deste registro"
                          onClick={() => void handleDuplicateOrderClick(normalizedOrder)}
                          className="px-3 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                        >
                          {duplicatingOrderId === order.id ? (
                            <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                          ) : (
                            <Copy className="w-4 h-4 text-sky-400" />
                          )}
                          <span>
                            {duplicatingOrderId === order.id
                              ? 'Duplicando...'
                              : 'Duplicar'}
                          </span>
                        </button>
                      )}

                      {directWaLink ? (
                        <a
                          href={directWaLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid={`direct-whatsapp-link-${order.id}`}
                          title="Abre o WhatsApp em nova aba sem alterar o status (confirme o envio no modal de proposta)"
                          className="px-3.5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <MessageSquare className="w-4 h-4" />
                          <span>Abrir WhatsApp</span>
                          <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                        </a>
                      ) : (
                        <button
                          type="button"
                          disabled
                          data-testid={`direct-whatsapp-disabled-${order.id}`}
                          title={
                            phoneValidation.errorMessage ||
                            'Número de WhatsApp brasileiro inválido ou ausente'
                          }
                          className="px-3.5 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-500 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-not-allowed"
                        >
                          <AlertTriangle className="w-4 h-4 text-rose-400" />
                          <span>WhatsApp inválido</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Lista Vertical de Peças e Serviços da Proposta */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <span className="font-semibold">
                      Itens da Proposta ({effectiveItems.length}{' '}
                      {effectiveItems.length === 1 ? 'item' : 'itens'})
                      {hasLinkedCatalogParts && (
                        <span className="ml-2 text-emerald-400 font-normal">
                          &middot; Peças vinculadas ao estoque
                        </span>
                      )}
                      {effectiveItems.some((it) => it.itemType === 'service') && (
                        <span className="ml-2 text-cyan-400 font-normal">
                          &middot; Inclui serviços
                        </span>
                      )}
                      {(order.nfeNumber || (order.nfeStatus && order.nfeStatus !== 'nao_emitida')) && (
                        <span className="ml-2 text-amber-300 font-mono font-normal">
                          &middot; NF-e:{' '}
                          {order.nfeNumber
                            ? `Nº ${order.nfeNumber}`
                            : NFE_STATUS_LABELS[order.nfeStatus || 'nao_emitida']}
                        </span>
                      )}
                    </span>
                    <span className="font-mono tabular-nums">
                      {effectiveItems.some((it) => it.itemType === 'service')
                        ? `Peças: ${formatCurrencyBRL(
                            order.partsSubtotal ??
                              effectiveItems
                                .filter((it) => it.itemType !== 'service')
                                .reduce(
                                  (acc, it) =>
                                    acc +
                                    Math.round(
                                      Math.round((it.unitPrice ?? 0) * 100) *
                                        parseFlexibleQuantity(it.quantity, 1)
                                    ) /
                                      100,
                                  0
                                )
                          )} · Serviços: ${formatCurrencyBRL(
                            order.servicesSubtotal ??
                              effectiveItems
                                .filter((it) => it.itemType === 'service')
                                .reduce(
                                  (acc, it) =>
                                    acc +
                                    Math.round(
                                      Math.round((it.unitPrice ?? 0) * 100) *
                                        parseFlexibleQuantity(it.quantity, 1)
                                    ) /
                                      100,
                                  0
                                )
                          )}`
                        : `Subtotal Peças: ${formatCurrencyBRL(totals.itemsSubtotal)}`}
                      {totals.discountAmount > 0 &&
                        ` · Desc: -${formatCurrencyBRL(totals.discountAmount)}`}
                      {` · Frete: ${formatCurrencyBRL(totals.freightCost)}`}
                    </span>
                  </div>

                  <div className="bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/70">
                    {effectiveItems.map((item, idx) => {
                      const unit = item.unitPrice ?? 0;
                      const safeLineQty = parseFlexibleQuantity(item.quantity, 1);
                      const lineTotal =
                        Math.round(Math.round(unit * 100) * safeLineQty) / 100;
                      const isGenericSku =
                        /^PE[CÇ]A-\d+/i.test(item.sku) ||
                        /^ITEM-\d+/i.test(item.sku) ||
                        item.sku === 'PEÇA-SOLICITADA' ||
                        item.sku === 'COT-MURAL';

                      return (
                        <div
                          key={`${order.id}-${item.lineId || item.sku}-${idx}`}
                          className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="font-mono font-bold text-orange-400 shrink-0 tabular-nums">
                              {item.catalogSku
                                ? item.catalogSku
                                : isGenericSku
                                ? `#${idx + 1}`
                                : item.sku}
                            </span>
                            <span className="text-slate-600" aria-hidden="true">
                              &middot;
                            </span>
                            <span className="text-slate-100 font-medium">
                              {item.name}
                            </span>
                            {item.itemType === 'service' ? (
                              <span className="text-[11px] font-mono text-cyan-400 inline-flex items-center gap-1">
                                <Wrench className="w-3.5 h-3.5" />
                                <span>Serviço</span>
                              </span>
                            ) : (
                              <>
                                {item.catalogSku && (
                                  <span className="text-[11px] font-mono text-emerald-400 inline-flex items-center gap-1">
                                    <PackageCheck className="w-3.5 h-3.5" />
                                    <span>Estoque [{item.catalogSku}]</span>
                                  </span>
                                )}
                                {item.madeToOrder && (
                                  <span className="text-[11px] font-mono text-amber-400 inline-flex items-center gap-1">
                                    <Clock className="w-3.5 h-3.5" />
                                    <span>Sob Encomenda</span>
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                          <div className="flex items-center gap-4 font-mono text-slate-300 shrink-0 tabular-nums">
                            <span>
                              Qtd:{' '}
                              <strong className="text-white">
                                {formatQuantityBr(item.quantity)}
                              </strong>{' '}
                              un.
                            </span>
                            <span>Unit: {formatCurrencyBRL(unit)}</span>
                            <span className="text-emerald-400 font-semibold">
                              Valor: {formatCurrencyBRL(lineTotal)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Calculadora Rápida de Markup (Opcional / Expansível) */}
                {isMarkupOpen && (
                  <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Simular Custo Fornecedor (R$)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="0,00"
                        value={rawCost}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) =>
                          setCostByOrderId((prev) => ({
                            ...prev,
                            [order.id]: sanitizeDecimalInputDraft(
                              e.target.value
                            ),
                          }))
                        }
                        className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-1.5 text-xs font-mono text-white outline-none tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Margem de Lucro Desejada (%)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="35"
                        value={rawMargin}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) =>
                          setMarginByOrderId((prev) => ({
                            ...prev,
                            [order.id]: sanitizeDecimalInputDraft(
                              e.target.value
                            ),
                          }))
                        }
                        className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-1.5 text-xs font-mono text-white outline-none tabular-nums"
                      />
                    </div>
                    <div className="flex flex-col justify-center">
                      <span className="text-[11px] text-slate-400">
                        Preço Sugerido c/ Margem:
                      </span>
                      <span className="text-sm font-mono font-bold text-emerald-400 tabular-nums">
                        {formatCurrencyBRL(markupCalc.precoFinalCliente)}{' '}
                        <span className="text-xs font-normal text-slate-400">
                          (Lucro: {formatCurrencyBRL(markupCalc.lucroBruto)})
                        </span>
                      </span>
                    </div>
                  </div>
                )}

                {/* Rodapé do Card: Transições Permitidas da Máquina de Estados + Histórico + Simulador + Apagar */}
                <div className="pt-2 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-slate-400 mr-1">
                        Transições permitidas:
                      </span>
                      {allowedTransitions.map((rule) => {
                        const targetMeta = CANONICAL_STATUS_METADATA[rule.to];
                        const isCloseSale = rule.to === 'venda_concluida';
                        const isCancel = rule.to === 'cancelado';
                        return (
                          <button
                            key={rule.to}
                            type="button"
                            title={
                              rule.requiresAuthorization
                                ? `${rule.description} (Exige autorização de administrador e motivo)`
                                : rule.description
                            }
                            data-testid={`transition-btn-${order.id}-${rule.to}`}
                            onClick={() =>
                              handleTransitionButtonClick(
                                order,
                                rule.to,
                                rule.requiresAuthorization,
                                rule.description
                              )
                            }
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                              isCloseSale
                                ? 'bg-emerald-600/20 hover:bg-emerald-500 border border-emerald-500/40 text-emerald-300 hover:text-slate-950 font-semibold'
                                : isCancel
                                ? 'bg-rose-950/60 hover:bg-rose-600 border border-rose-500/40 text-rose-300 hover:text-white'
                                : 'bg-slate-800/90 hover:bg-slate-700 border border-slate-700/80 text-slate-200 hover:text-white'
                            }`}
                          >
                            {rule.requiresAuthorization && (
                              <Lock className="w-3 h-3 text-amber-400 shrink-0" />
                            )}
                            <span>{targetMeta.shortLabel}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {isHistoryMode && (
                        <button
                          type="button"
                          data-testid={`reopen-order-btn-${order.id}`}
                          onClick={() =>
                            handleTransitionButtonClick(
                              order,
                              'em_analise',
                              true,
                              'Reabrir registro terminal mediante autorização administrativa.'
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-orange-500/15 hover:bg-orange-500 border border-orange-500/40 text-orange-300 hover:text-slate-950 text-xs font-bold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                          <span>Reabrir c/ Auditoria</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setOpenHistoryByOrderId((prev) => ({
                            ...prev,
                            [order.id]: !prev[order.id],
                          }))
                        }
                        className="px-3 py-1.5 rounded-lg border border-slate-700 hover:border-slate-600 text-slate-300 hover:text-white text-xs font-medium transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5 text-sky-400" />
                        <span>Histórico ({changeHistory.length})</span>
                        {isHistoryAccordionOpen ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {canViewInternalCosts && (
                        <button
                          type="button"
                          onClick={() =>
                            setOpenMarkupByOrderId((prev) => ({
                              ...prev,
                              [order.id]: !prev[order.id],
                            }))
                          }
                          className="px-3 py-1.5 rounded-lg border border-slate-700 hover:border-slate-600 text-slate-300 hover:text-white text-xs font-medium transition-colors cursor-pointer"
                        >
                          {isMarkupOpen
                            ? 'Ocultar Simulador'
                            : 'Simular Margem'}
                        </button>
                      )}

                      {onDeleteOrder && (
                        <button
                          type="button"
                          data-testid={`delete-order-btn-${order.id}`}
                          onClick={() => {
                            setDeletePasswordInput('');
                            setShowDeletePassword(false);
                            setDeleteOrderError(null);
                            setOrderToDelete(order);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-600 border border-rose-500/40 text-rose-300 hover:text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Apagar Registro</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Acordeão de Trilha de Auditoria (changeHistory) */}
                  {isHistoryAccordionOpen && (
                    <div
                      data-testid={`change-history-${order.id}`}
                      className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                        <span>TRILHA DE AUDITORIA &amp; TRANSIÇÕES</span>
                        <span>ID Canônico: {canonicalDocId}</span>
                      </div>
                      {changeHistory.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          Registro legado sem entradas de auditoria v2 ainda. A próxima atualização iniciará o histórico versionado.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-800/80">
                          {[...changeHistory].reverse().map((entry) => (
                            <div
                              key={entry.id}
                              className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                            >
                              <div className="space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-[11px] text-orange-400 font-bold">
                                    v{entry.version}
                                  </span>
                                  <span className="font-semibold text-slate-200">
                                    {entry.action}
                                  </span>
                                  {entry.requiresAuthorization && (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-amber-400">
                                      <ShieldAlert className="w-3 h-3" />
                                      <span>Autorizado Admin</span>
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] font-mono text-slate-400">
                                  {entry.fromStatus
                                    ? `${CANONICAL_STATUS_METADATA[entry.fromStatus].shortLabel} → `
                                    : 'Criação → '}
                                  <span className="text-emerald-400">
                                    {CANONICAL_STATUS_METADATA[entry.toStatus].shortLabel}
                                  </span>
                                  {' · '}
                                  {entry.actorEmail}
                                </div>
                                {entry.reason && (
                                  <p className="text-[11px] text-amber-200/90">
                                    Motivo: {entry.reason}
                                  </p>
                                )}
                              </div>
                              <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
                                {new Date(entry.timestamp).toLocaleString('pt-BR')}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal de Autorização Administrativa para Transições Críticas */}
      {privilegedModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="privileged-transition-title"
          data-testid="privileged-transition-modal"
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            ref={privilegedDialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-amber-500/40 rounded-2xl max-w-lg w-full p-6 space-y-5 shadow-2xl outline-none"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h4
                    id="privileged-transition-title"
                    className="text-base font-bold text-white"
                  >
                    Autorização de Transição Crítica
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {privilegedModal.ruleDescription}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPrivilegedModal(null)}
                aria-label="Fechar modal de autorização"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-orange-400">
                  {privilegedModal.order.protocol}
                </span>
                <span className="font-mono text-slate-400">
                  v{privilegedModal.order.version ?? 1}
                </span>
              </div>
              <p className="text-sm font-bold text-white">
                {privilegedModal.order.customerName}
              </p>
              <div className="text-xs font-mono text-slate-300">
                {CANONICAL_STATUS_METADATA[privilegedModal.fromStatus].label}{' '}
                &rarr;{' '}
                <strong className="text-amber-400">
                  {CANONICAL_STATUS_METADATA[privilegedModal.targetStatus].label}
                </strong>
              </div>
              {privilegedModal.fromStatus === 'venda_concluida' &&
                privilegedModal.targetStatus === 'cancelado' &&
                privilegedModal.order.stockDeducted && (
                  <div
                    data-testid="privileged-stock-reversal-notice"
                    className="mt-2 rounded-lg bg-sky-950/60 border border-sky-500/40 px-3 py-2 text-xs text-sky-200 flex items-start gap-2"
                  >
                    <RotateCcw className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                    <span>
                      Estorno transacional de estoque: as quantidades físicas baixadas
                      {privilegedModal.order.activeStockOperationId
                        ? ` na operação ${privilegedModal.order.activeStockOperationId}`
                        : ' nesta venda'}{' '}
                      serão estornadas automaticamente na mesma transação com novo ID de operação de estorno.
                    </span>
                  </div>
                )}
            </div>

            <form
              onSubmit={handleConfirmPrivilegedTransition}
              className="space-y-4"
            >
              <div>
                <label
                  htmlFor="privileged-transition-reason"
                  className="block text-xs font-semibold text-slate-200 mb-1.5"
                >
                  Motivo obrigatório da autorização administrativa (mín. 5 caracteres) *
                </label>
                <textarea
                  id="privileged-transition-reason"
                  data-testid="privileged-reason-input"
                  rows={3}
                  value={privilegedReason}
                  onChange={(e) => setPrivilegedReason(e.target.value)}
                  placeholder="Ex: Cliente desistiu após revisão de prazo de entrega / Reabertura para acerto de quantidade..."
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-amber-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
                />
              </div>

              {privilegedError && (
                <p className="text-xs text-rose-400 font-medium">
                  {privilegedError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setPrivilegedModal(null)}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  data-testid="confirm-privileged-transition-btn"
                  disabled={privilegedSubmitting}
                  className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>
                    {privilegedSubmitting
                      ? 'Validando Transação...'
                      : 'Autorizar e Gravar na Auditoria'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Registro Manual de Orçamento */}
      {isNewModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-manual-quote-title"
          data-testid="new-custom-quote-modal"
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            ref={newManualDialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-700 rounded-2xl max-w-4xl w-full p-5 sm:p-6 space-y-5 shadow-2xl outline-none max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h4
                  id="new-manual-quote-title"
                  className="text-base font-bold text-white"
                >
                  Registrar Novo Orçamento Manual
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Preencha os dados essenciais e adicione peças direto do estoque ou serviços pela busca inteligente.
                </p>
              </div>
              <button
                type="button"
                disabled={isCreatingManual}
                onClick={() => setIsNewModalOpen(false)}
                aria-label="Fechar janela"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleCreateManualQuoteSubmit}
              className="space-y-4"
            >
              {/* Bloco 1: Dados Essenciais (sempre visíveis para atendimento rápido) */}
              <div className="rounded-xl border border-slate-800 bg-[#0B0F17]/70 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-orange-300">
                    Dados Essenciais do Atendimento
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Campos com * são obrigatórios
                  </span>
                </div>

                <CustomerFleetQuickPicker
                  customers={customers}
                  selectedCustomerId={selectedManualCustomerId}
                  onSelectCustomer={(customer) => {
                    setSelectedManualCustomerId(customer.id);
                    setManualCustomerTypeHint(customer.customerType);
                    setNewCustomerName(customer.name);
                    if (customer.phone) setNewWhatsapp(customer.phone);
                    setNewCustomerDocument(customer.document || '');
                    setNewCustomerContact(customer.contactName || '');
                    setNewCustomerAddress(customer.address || '');
                    setNewCustomerNeighborhood(customer.neighborhood || '');
                    setNewCustomerZipCode(customer.zipCode || '');
                    setNewCustomerCityState(customer.cityState || '');
                    setManualSaveCustomerFeedback(null);
                    if (customer.fleet.length === 1) {
                      const v = customer.fleet[0];
                      setNewVehicleModel(v.model);
                      setNewVehicleEngine(v.engine || '');
                      setNewVehicleYear(v.year || '');
                      setNewVehiclePlate(v.licensePlate || '');
                      setNewVehicleChassis(v.chassis || '');
                    }
                  }}
                  onClearSelectedCustomer={() => {
                    setSelectedManualCustomerId('');
                    setManualCustomerTypeHint(undefined);
                  }}
                  onSelectFleetVehicle={(vehicle: CustomerFleetVehicle) => {
                    setNewVehicleModel(vehicle.model);
                    setNewVehicleEngine(vehicle.engine || '');
                    setNewVehicleYear(vehicle.year || '');
                    setNewVehiclePlate(vehicle.licensePlate || '');
                    setNewVehicleChassis(vehicle.chassis || '');
                  }}
                  onSaveCurrentToDirectory={
                    onQuickSaveCustomer
                      ? async () => {
                          if (!newCustomerName.trim()) {
                            setManualSaveCustomerFeedback({
                              type: 'error',
                              message:
                                'Informe ao menos o Nome do Cliente antes de salvar no cadastro.',
                            });
                            return;
                          }
                          setIsSavingManualCustomer(true);
                          setManualSaveCustomerFeedback(null);
                          try {
                            const result = await onQuickSaveCustomer({
                              selectedCustomerId:
                                selectedManualCustomerId || undefined,
                              name: newCustomerName.trim(),
                              document: newCustomerDocument.trim() || undefined,
                              phone: newWhatsapp.trim() || undefined,
                              contactName: newCustomerContact.trim() || undefined,
                              zipCode: newCustomerZipCode.trim() || undefined,
                              address: newCustomerAddress.trim() || undefined,
                              neighborhood:
                                newCustomerNeighborhood.trim() || undefined,
                              cityState: newCustomerCityState.trim() || undefined,
                              customerType: manualCustomerTypeHint,
                              vehicle: newVehicleModel.trim()
                                ? {
                                    model: newVehicleModel.trim(),
                                    engine: newVehicleEngine.trim() || undefined,
                                    year: newVehicleYear.trim() || undefined,
                                    licensePlate:
                                      newVehiclePlate.trim().toUpperCase() ||
                                      undefined,
                                    chassis:
                                      newVehicleChassis.trim().toUpperCase() ||
                                      undefined,
                                  }
                                : undefined,
                            });
                            if (result.ok && result.customer) {
                              setSelectedManualCustomerId(result.customer.id);
                            }
                            setManualSaveCustomerFeedback({
                              type: result.ok ? 'success' : 'error',
                              message: result.message,
                            });
                          } finally {
                            setIsSavingManualCustomer(false);
                          }
                        }
                      : undefined
                  }
                  isSavingToDirectory={isSavingManualCustomer}
                  saveDirectoryFeedback={manualSaveCustomerFeedback}
                  canSaveCurrent={Boolean(newCustomerName.trim())}
                  saveButtonLabel={
                    selectedManualCustomerId
                      ? 'Atualizar Cliente & Frota'
                      : 'Salvar no Cadastro de Clientes'
                  }
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                  <div className="sm:col-span-2 lg:col-span-3">
                    <label
                      htmlFor="manual-quote-customer"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      Nome do Cliente / Empresa *
                    </label>
                    <input
                      id="manual-quote-customer"
                      type="text"
                      value={newCustomerName}
                      onChange={(e) => setNewCustomerName(e.target.value)}
                      placeholder="Ex: Oficina Mecânica Silva"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
                    />
                  </div>

                  <div className="lg:col-span-3">
                    <label
                      htmlFor="manual-quote-whatsapp"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      WhatsApp / Fone *
                    </label>
                    <input
                      id="manual-quote-whatsapp"
                      type="text"
                      value={newWhatsapp}
                      onChange={(e) => setNewWhatsapp(e.target.value)}
                      placeholder="Ex: 71987491709"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm font-mono text-white outline-none tabular-nums"
                    />
                  </div>

                  <div className="sm:col-span-2 lg:col-span-3">
                    <label
                      htmlFor="manual-quote-vehicle-model"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      Modelo do Veículo / Máquina *
                    </label>
                    <input
                      id="manual-quote-vehicle-model"
                      type="text"
                      value={newVehicleModel}
                      onChange={(e) => setNewVehicleModel(e.target.value)}
                      placeholder="Ex: Fiat Doblo Atractive / Toyota Hilux"
                      className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
                    />
                  </div>

                  <div className="lg:col-span-1">
                    <label
                      htmlFor="manual-quote-vehicle-plate"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      Placa
                    </label>
                    <input
                      id="manual-quote-vehicle-plate"
                      type="text"
                      value={newVehiclePlate}
                      onChange={(e) => {
                        const upper = e.target.value.toUpperCase();
                        setNewVehiclePlate(upper);
                        if (isCompleteBrazilLicensePlate(upper)) {
                          const match = findCustomerVehicleByPlate(
                            customers,
                            upper,
                            { preferredCustomerId: selectedManualCustomerId || undefined }
                          );
                          if (match) {
                            const { customer, vehicle } = match;
                            setSelectedManualCustomerId(customer.id);
                            setManualCustomerTypeHint(customer.customerType);
                            setNewCustomerName(customer.name);
                            if (customer.phone) setNewWhatsapp(customer.phone);
                            setNewCustomerDocument(customer.document || '');
                            setNewCustomerContact(customer.contactName || '');
                            setNewCustomerAddress(customer.address || '');
                            setNewCustomerNeighborhood(customer.neighborhood || '');
                            setNewCustomerZipCode(customer.zipCode || '');
                            setNewCustomerCityState(customer.cityState || '');
                            setNewVehicleModel(vehicle.model);
                            setNewVehicleEngine(vehicle.engine || '');
                            setNewVehicleYear(vehicle.year || '');
                            setNewVehiclePlate(
                              (vehicle.licensePlate || match.normalizedPlate).toUpperCase()
                            );
                            setNewVehicleChassis(vehicle.chassis || '');
                            setManualSaveCustomerFeedback({
                              type: 'success',
                              message: `Placa ${vehicle.licensePlate || match.normalizedPlate} reconhecida · ${customer.name} (${vehicle.model}).`,
                            });
                          }
                        }
                      }}
                      placeholder="OUF3136"
                      className="w-full bg-[#111827] border border-orange-500/45 focus:border-orange-500 rounded-lg px-3 py-2 text-sm font-mono text-white outline-none uppercase"
                    />
                  </div>

                  <div className="lg:col-span-2">
                    <label
                      htmlFor="manual-quote-seller"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      Vendedor
                    </label>
                    {activeSellers.length > 0 && !isCustomManualSeller ? (
                      <select
                        id="manual-quote-seller"
                        value={newSellerName}
                        onChange={(e) => {
                          if (e.target.value === '__custom__') {
                            setIsCustomManualSeller(true);
                            setNewSellerName('');
                          } else {
                            setNewSellerName(e.target.value);
                          }
                        }}
                        className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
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
                      <div className="flex gap-1.5">
                        <input
                          id="manual-quote-seller"
                          type="text"
                          value={newSellerName}
                          onChange={(e) => setNewSellerName(e.target.value)}
                          placeholder="Nome do vendedor"
                          className="flex-1 min-w-0 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
                        />
                        {activeSellers.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsCustomManualSeller(false);
                              setNewSellerName('');
                            }}
                            className="px-2.5 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                            title="Escolher da lista de vendedores"
                          >
                            Lista
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Toggle de 1 clique para Dados Complementares (CPF, Endereço, Motor, Ano, Chassi) */}
                <div className="pt-2 border-t border-slate-800/80">
                  <button
                    type="button"
                    data-testid="toggle-manual-extra-fields-btn"
                    onClick={() => setShowExtraManualFields((prev) => !prev)}
                    className="w-full flex items-center justify-between gap-2 py-1 text-xs font-medium text-slate-300 hover:text-white transition-colors cursor-pointer"
                  >
                    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-left">
                      <span className="text-orange-400 font-semibold">
                        {showExtraManualFields
                          ? 'Ocultar dados complementares'
                          : '+ Mais dados do cliente e veículo (CPF/CNPJ, Contato, Endereço, Motor, Ano, Chassi)'}
                      </span>
                      {filledExtraManualFieldsCount > 0 && (
                        <span className="text-[11px] font-mono text-emerald-400 tabular-nums">
                          &middot; {filledExtraManualFieldsCount}{' '}
                          {filledExtraManualFieldsCount === 1
                            ? 'preenchido'
                            : 'preenchidos'}
                        </span>
                      )}
                    </span>
                    {showExtraManualFields ? (
                      <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {showExtraManualFields && (
                    <div
                      data-testid="manual-extra-fields-panel"
                      className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 mt-2 border-t border-slate-800/80"
                    >
                      <div className="sm:col-span-2">
                        <label
                          htmlFor="manual-quote-document"
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          CPF / CNPJ (14 dígitos preenche empresa ou órgão público)
                        </label>
                        <CnpjLookupField
                          id="manual-quote-document"
                          compact
                          value={newCustomerDocument}
                          onChange={setNewCustomerDocument}
                          onCnpjFound={(res: CnpjLookupResult) => {
                            setNewCustomerDocument(res.cnpj);
                            if (res.razaoSocial) setNewCustomerName(res.razaoSocial);
                            if (res.phone && !newWhatsapp.trim()) {
                              setNewWhatsapp(res.phone);
                            }
                            if (res.zipCode) setNewCustomerZipCode(res.zipCode);
                            if (res.address) setNewCustomerAddress(res.address);
                            if (res.neighborhood) {
                              setNewCustomerNeighborhood(res.neighborhood);
                            }
                            if (res.cityState) setNewCustomerCityState(res.cityState);
                            setManualCustomerTypeHint(
                              res.isPublicAgency ? 'orgao_publico' : 'empresa_privada'
                            );
                          }}
                          dataTestId="manual-quote-cnpj-input"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="manual-quote-contact"
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Contato (Responsável)
                        </label>
                        <input
                          id="manual-quote-contact"
                          type="text"
                          value={newCustomerContact}
                          onChange={(e) => setNewCustomerContact(e.target.value)}
                          placeholder="Ex: João / Compras"
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="manual-quote-zip"
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          CEP (Busca automática)
                        </label>
                        <CepLookupField
                          id="manual-quote-zip"
                          compact
                          value={newCustomerZipCode}
                          onChange={setNewCustomerZipCode}
                          onAddressFound={(res: CepLookupResult) => {
                            setNewCustomerZipCode(res.cep);
                            if (res.address) setNewCustomerAddress(res.address);
                            if (res.neighborhood) {
                              setNewCustomerNeighborhood(res.neighborhood);
                            }
                            if (res.cityState) setNewCustomerCityState(res.cityState);
                          }}
                          dataTestId="manual-quote-cep-input"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor="manual-quote-address"
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Endereço
                        </label>
                        <input
                          id="manual-quote-address"
                          type="text"
                          value={newCustomerAddress}
                          onChange={(e) => setNewCustomerAddress(e.target.value)}
                          placeholder="Ex: Av. São Rafael, Nº 180"
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="manual-quote-neighborhood"
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Bairro
                        </label>
                        <input
                          id="manual-quote-neighborhood"
                          type="text"
                          value={newCustomerNeighborhood}
                          onChange={(e) =>
                            setNewCustomerNeighborhood(e.target.value)
                          }
                          placeholder="Ex: São Marcos"
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="manual-quote-city-state"
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Cidade / UF
                        </label>
                        <input
                          id="manual-quote-city-state"
                          type="text"
                          value={newCustomerCityState}
                          onChange={(e) =>
                            setNewCustomerCityState(e.target.value)
                          }
                          placeholder="Salvador - BA"
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="manual-quote-vehicle-engine"
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Motor
                        </label>
                        <input
                          id="manual-quote-vehicle-engine"
                          type="text"
                          value={newVehicleEngine}
                          onChange={(e) => setNewVehicleEngine(e.target.value)}
                          placeholder="Ex: 1.4 Fire Flex"
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="manual-quote-vehicle-year"
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Ano
                        </label>
                        <input
                          id="manual-quote-vehicle-year"
                          type="text"
                          value={newVehicleYear}
                          onChange={(e) => setNewVehicleYear(e.target.value)}
                          placeholder="Ex: 2013/2013"
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white outline-none"
                        />
                      </div>

                      <div className="sm:col-span-2 lg:col-span-4">
                        <label
                          htmlFor="manual-quote-vehicle-chassis"
                          className="block text-[11px] text-slate-400 mb-1"
                        >
                          Chassis
                        </label>
                        <input
                          id="manual-quote-vehicle-chassis"
                          type="text"
                          value={newVehicleChassis}
                          onChange={(e) =>
                            setNewVehicleChassis(e.target.value.toUpperCase())
                          }
                          placeholder="Ex: 9BD11960SD1123456"
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white outline-none uppercase"
                        />
                      </div>
                    </div>
                  )}

                  {onQuickSaveCustomer && (
                    <label className="mt-2.5 pt-2 border-t border-slate-800/70 flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoSaveCustomerOnManualQuote}
                        onChange={(e) =>
                          setAutoSaveCustomerOnManualQuote(e.target.checked)
                        }
                        className="w-3.5 h-3.5 rounded border-slate-600 bg-[#111827] accent-orange-500 cursor-pointer"
                      />
                      <span>
                        Salvar/atualizar este cliente e veículo automaticamente no Cadastro de Clientes ao gravar o orçamento
                      </span>
                    </label>
                  )}
                </div>
              </div>

              {/* Bloco 2: Busca Inteligente de Peças do Estoque e Serviços */}
              <div className="space-y-3">
                <UnifiedCatalogSmartSearch
                  products={catalogProducts}
                  services={catalogServices}
                  onAddProduct={handleAddManualCatalogProduct}
                  onAddService={handleAddManualCatalogService}
                />

                {/* Opção recolhível para Item Avulso (fora do cadastro) */}
                <div className="rounded-xl border border-slate-800 bg-[#0B0F17]/60 px-3.5 py-2.5">
                  <button
                    type="button"
                    data-testid="toggle-manual-adhoc-item-btn"
                    onClick={() => setShowManualAdhocForm((prev) => !prev)}
                    className="w-full flex items-center justify-between gap-2 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Plus className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      <span>
                        Item avulso (peça ou serviço ainda fora do cadastro)
                      </span>
                    </span>
                    {showManualAdhocForm ? (
                      <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {showManualAdhocForm && (
                    <div
                      data-testid="manual-adhoc-item-panel"
                      className="space-y-2.5 pt-3 mt-2 border-t border-slate-800"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <div className="sm:col-span-3">
                          <select
                            value={adhocItemType}
                            onChange={(e) =>
                              setAdhocItemType(
                                e.target.value === 'service' ? 'service' : 'part'
                              )
                            }
                            aria-label="Tipo do item avulso"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white outline-none"
                          >
                            <option value="part">
                              Peça ({getNextAdhocItemCode(manualSelectedItems, 'part')})
                            </option>
                            <option value="service">
                              Serviço ({getNextAdhocItemCode(manualSelectedItems, 'service')})
                            </option>
                          </select>
                        </div>

                        <div className="sm:col-span-5">
                          <input
                            type="text"
                            data-testid="manual-adhoc-name-input"
                            value={adhocItemName}
                            onChange={(e) => setAdhocItemName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddManualAdhocItem();
                              }
                            }}
                            placeholder={
                              adhocItemType === 'service'
                                ? 'Nome do serviço avulso...'
                                : 'Nome da peça avulsa...'
                            }
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none"
                          />
                        </div>

                        <div className="sm:col-span-4">
                          <input
                            type="text"
                            data-testid="manual-adhoc-description-input"
                            value={adhocItemDescription}
                            onChange={(e) =>
                              setAdhocItemDescription(e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddManualAdhocItem();
                              }
                            }}
                            placeholder="Descrição complementar (opcional)..."
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {adhocItemType === 'part' ? (
                          <input
                            type="text"
                            data-testid="manual-adhoc-brand-input"
                            value={adhocItemBrand}
                            onChange={(e) => setAdhocItemBrand(e.target.value)}
                            placeholder="Marca (opcional — vazio sai PEÇA no PDF)"
                            aria-label="Marca opcional da peça avulsa"
                            className="flex-1 min-w-[200px] bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none"
                          />
                        ) : (
                          <span className="text-[11px] text-cyan-300/90">
                            Código automático:{' '}
                            <strong className="font-mono text-white">
                              {getNextAdhocItemCode(manualSelectedItems, 'service')}
                            </strong>{' '}
                            &middot; Tipo no PDF: <strong className="text-white">SERVIÇO</strong>
                          </span>
                        )}

                        <div className="flex items-center gap-2 shrink-0 ml-auto">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label="Diminuir quantidade do item avulso"
                              disabled={parseFlexibleQuantity(adhocItemQty, 1) <= 1}
                              onClick={() => {
                                const current = parseFlexibleQuantity(adhocItemQty, 1);
                                setAdhocItemQty(
                                  formatDecimalForEdit(
                                    Math.max(MIN_LINE_QUANTITY, roundQuantity(current - 1, 4))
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
                              data-testid="manual-adhoc-qty-input"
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
                              className="w-16 h-8 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-1.5 text-xs font-mono text-center text-white outline-none tabular-nums"
                            />
                            <button
                              type="button"
                              aria-label="Aumentar quantidade do item avulso"
                              onClick={() => {
                                const current = parseFlexibleQuantity(adhocItemQty, 1);
                                setAdhocItemQty(
                                  formatDecimalForEdit(roundQuantity(current + 1, 4))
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
                            placeholder="Valor R$ (opc.)"
                            aria-label="Valor unitário opcional do item avulso"
                            className="w-28 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs font-mono text-white outline-none tabular-nums"
                          />
                          <button
                            type="button"
                            data-testid="add-manual-adhoc-item-btn"
                            disabled={!adhocItemName.trim()}
                            onClick={handleAddManualAdhocItem}
                            className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Incluir
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Lista dos Itens Já Selecionados no Orçamento Manual */}
                <div
                  data-testid="manual-selected-items-list"
                  className="rounded-xl border border-slate-800 bg-[#0B0F17]/70 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <span>Itens Selecionados no Orçamento *</span>
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                        &middot; {manualSelectedItems.length}{' '}
                        {manualSelectedItems.length === 1 ? 'linha' : 'linhas'}{' '}
                        ({formatQuantityBr(manualTotalUnits)} un.)
                      </span>
                    </div>
                    {manualSelectedItems.length > 0 && (
                      <span className="text-xs font-mono font-bold text-emerald-400 tabular-nums">
                        Subtotal Ref.: {formatCurrencyBRL(manualEstimatedTotal)}
                      </span>
                    )}
                  </div>

                  {manualSelectedItems.length === 0 ? (
                    <p className="text-xs text-slate-400 py-3 text-center border border-dashed border-slate-800 rounded-lg">
                      Use a busca inteligente acima para adicionar peças do estoque ou serviços, ou clique em &ldquo;Item avulso&rdquo;.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-800/80">
                      {manualSelectedItems.map((item) => {
                        const isSvc = item.itemType === 'service';
                        const linkedStockProd = !isSvc && item.catalogProductId
                          ? catalogProducts.find(
                              (p) => p.id === item.catalogProductId
                            )
                          : undefined;
                        const safeItemQty = parseFlexibleQuantity(item.quantity, 1);
                        const lineSub =
                          Math.round(
                            Math.round(Math.max(0, item.unitPrice ?? 0) * 100) *
                              safeItemQty
                          ) / 100;

                        return (
                          <div
                            key={item.lineId || item.sku}
                            data-testid={`manual-selected-item-${item.sku}`}
                            className="py-2.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono">
                                <span
                                  className={`inline-flex items-center gap-1 font-bold ${
                                    isSvc ? 'text-cyan-400' : 'text-orange-400'
                                  }`}
                                >
                                  {isSvc ? (
                                    <Wrench className="w-3 h-3 shrink-0" />
                                  ) : (
                                    <Package className="w-3 h-3 shrink-0" />
                                  )}
                                  <span>{isSvc ? 'SERVIÇO' : 'PEÇA'}</span>
                                </span>
                                <span className="text-slate-600">&middot;</span>
                                <span className="text-white font-semibold">
                                  {item.sku}
                                </span>
                                {item.brand && !isSvc && (
                                  <>
                                    <span className="text-slate-600">&middot;</span>
                                    <span className="text-slate-300">
                                      {item.brand}
                                    </span>
                                  </>
                                )}
                                {linkedStockProd ? (
                                  <>
                                    <span className="text-slate-600">&middot;</span>
                                    <span
                                      className={`tabular-nums ${
                                        linkedStockProd.madeToOrder
                                          ? 'text-cyan-400'
                                          : linkedStockProd.stock >= item.quantity
                                            ? 'text-emerald-400'
                                            : 'text-amber-400'
                                      }`}
                                    >
                                      {linkedStockProd.madeToOrder
                                        ? 'Sob Encomenda'
                                        : `Estoque: ${formatQuantityBr(linkedStockProd.stock)} ${linkedStockProd.fiscalUnit || 'un.'}`}
                                    </span>
                                  </>
                                ) : !isSvc ? (
                                  <>
                                    <span className="text-slate-600">&middot;</span>
                                    <span className="text-slate-400 font-sans">
                                      Avulso
                                    </span>
                                  </>
                                ) : null}
                              </div>
                              <div className="mt-1.5 grid grid-cols-1 md:grid-cols-2 gap-1.5">
                                <input
                                  type="text"
                                  data-testid={`manual-selected-name-${item.sku}`}
                                  aria-label={`Nome de ${item.sku}`}
                                  value={item.name}
                                  onChange={(e) =>
                                    handleUpdateManualItemName(
                                      item.lineId!,
                                      e.target.value
                                    )
                                  }
                                  placeholder="Nome da peça ou serviço"
                                  className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1 text-xs font-semibold text-white outline-none"
                                />
                                <input
                                  type="text"
                                  data-testid={`manual-selected-description-${item.sku}`}
                                  aria-label={`Descrição complementar de ${item.sku}`}
                                  value={item.description ?? ''}
                                  onChange={(e) =>
                                    handleUpdateManualItemDescription(
                                      item.lineId!,
                                      e.target.value
                                    )
                                  }
                                  placeholder="Descrição complementar (opcional)"
                                  className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1 text-xs text-slate-200 placeholder:text-slate-500 outline-none"
                                />
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                              <div className="flex items-center gap-1">
                                <span className="text-[11px] text-slate-400 mr-0.5">
                                  Qtd
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Diminuir quantidade de ${item.name}`}
                                  disabled={(item.quantity || 1) <= 1}
                                  onClick={() =>
                                    handleStepManualItemQuantity(
                                      item.lineId!,
                                      -1
                                    )
                                  }
                                  className="w-7 h-7 rounded-md bg-[#111827] hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  data-testid={`manual-selected-qty-${item.sku}`}
                                  aria-label={`Quantidade de ${item.name}`}
                                  title="Digite qualquer quantidade (ex.: 30, 100 ou 1,5)"
                                  value={
                                    item.lineId &&
                                    item.lineId in manualQtyInputsByLine
                                      ? manualQtyInputsByLine[item.lineId]
                                      : formatDecimalForEdit(item.quantity)
                                  }
                                  onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) =>
                                    handleUpdateManualItemQuantity(
                                      item.lineId!,
                                      e.target.value
                                    )
                                  }
                                  onBlur={() =>
                                    handleManualItemQuantityBlur(item.lineId!)
                                  }
                                  className="w-16 h-7 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-1.5 text-xs font-mono text-center text-white outline-none tabular-nums"
                                />
                                <button
                                  type="button"
                                  aria-label={`Aumentar quantidade de ${item.name}`}
                                  onClick={() =>
                                    handleStepManualItemQuantity(
                                      item.lineId!,
                                      1
                                    )
                                  }
                                  className="w-7 h-7 rounded-md bg-[#111827] hover:bg-slate-800 border border-slate-700 text-slate-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>

                              <div className="flex items-center gap-1">
                                <span className="text-[11px] text-slate-400">
                                  Unit. R$
                                </span>
                                <DecimalNumericInput
                                  data-testid={`manual-selected-price-${item.sku}`}
                                  aria-label={`Preço unitário de ${item.name}`}
                                  value={item.unitPrice ?? 0}
                                  min={0}
                                  maxDecimals={2}
                                  fixedDecimals={2}
                                  blankWhenZero
                                  placeholder="0,00"
                                  onValueChange={(nextPrice) =>
                                    handleUpdateManualItemUnitPrice(
                                      item.lineId!,
                                      nextPrice
                                    )
                                  }
                                  className="w-24 h-7 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-md px-2 text-xs font-mono text-right text-white placeholder:text-slate-500 outline-none tabular-nums"
                                />
                              </div>

                              <div className="text-right min-w-[84px] font-mono tabular-nums">
                                <div className="text-[10px] text-slate-500">
                                  Subtotal
                                </div>
                                <div className="text-xs font-bold text-emerald-400">
                                  {(item.unitPrice ?? 0) > 0
                                    ? formatCurrencyBRL(lineSub)
                                    : 'Sob consulta'}
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  handleRemoveManualItem(item.lineId!)
                                }
                                aria-label={`Remover ${item.name}`}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Bloco 3: Informações Complementares (PDF) */}
              <div>
                <label
                  htmlFor="manual-quote-notes"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  Informações Complementares / Observações (Opcional — Exibidas no PDF)
                </label>
                <textarea
                  id="manual-quote-notes"
                  rows={2}
                  maxLength={1000}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Ex: Garantia de 90 dias, cliente retira no balcão ou observações adicionais..."
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-500 outline-none resize-y"
                />
              </div>

              {newFormError && (
                <p role="alert" className="text-xs text-rose-400 font-medium">
                  {newFormError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  disabled={isCreatingManual}
                  onClick={() => setIsNewModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isCreatingManual}
                  data-testid="submit-manual-quote-btn"
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-60 border border-slate-600 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isCreatingManual && manualSubmitMode === 'save' && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>
                    {isCreatingManual && manualSubmitMode === 'save'
                      ? 'Salvando...'
                      : 'Salvar Orçamento'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isCreatingManual}
                  data-testid="submit-manual-quote-and-price-btn"
                  onClick={() => void submitManualQuote('save_and_price')}
                  className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-slate-950 text-xs font-bold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isCreatingManual &&
                    manualSubmitMode === 'save_and_price' && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                  <span>
                    {isCreatingManual &&
                    manualSubmitMode === 'save_and_price'
                      ? 'Salvando e abrindo...'
                      : 'Salvar e Ajustar Preço / PDF'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Confirmação de Exclusão de Orçamento (Protegido por Senha) */}
      {orderToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-order-modal-title"
          data-testid="delete-order-modal"
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleConfirmDeleteOrder();
            }}
            ref={deleteOrderDialogRef as unknown as React.RefObject<HTMLFormElement>}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-700 rounded-2xl max-w-md w-full p-6 space-y-5 shadow-2xl outline-none"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h4
                    id="delete-order-modal-title"
                    className="text-base font-bold text-white"
                  >
                    Confirmar Exclusão de Orçamento
                  </h4>
                  <p className="text-xs text-slate-400">
                    Exclusão permanente protegida por senha
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isDeletingOrder}
                onClick={closeDeleteOrderModal}
                aria-label="Fechar modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-bold text-orange-400">
                  {orderToDelete.protocol}
                </span>
                <span className="font-mono text-slate-400">
                  {orderToDelete.customerPhone}
                </span>
              </div>
              <p className="text-sm font-bold text-white">
                {orderToDelete.customerName}
              </p>
              <p className="text-slate-400">
                Veículo/Máquina: {orderToDelete.vehicleInfo}
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="delete-order-password-input"
                className="text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5"
              >
                <KeyRound className="w-3.5 h-3.5 text-rose-400" />
                <span>Senha de exclusão de orçamentos *</span>
              </label>
              <div className="relative">
                <input
                  id="delete-order-password-input"
                  data-testid="delete-order-password-input"
                  type={showDeletePassword ? 'text' : 'password'}
                  autoComplete="off"
                  value={deletePasswordInput}
                  onChange={(e) => {
                    setDeletePasswordInput(e.target.value);
                    if (deleteOrderError) setDeleteOrderError(null);
                  }}
                  placeholder="Digite a senha de exclusão"
                  className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 focus:border-rose-500 rounded-lg pl-3 pr-10 text-xs text-white placeholder:text-slate-500 outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowDeletePassword((v) => !v)}
                  aria-label={
                    showDeletePassword
                      ? 'Ocultar senha de exclusão'
                      : 'Mostrar senha de exclusão'
                  }
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                >
                  {showDeletePassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Os orçamentos ficam salvos permanentemente. Somente com a senha de exclusão é possível apagá-los do sistema.
              </p>
            </div>

            {deleteOrderError && (
              <p role="alert" className="text-xs text-rose-400 font-medium">
                {deleteOrderError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={isDeletingOrder}
                data-testid="cancel-delete-order-btn"
                onClick={closeDeleteOrderModal}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isDeletingOrder || !deletePasswordInput.trim()}
                data-testid="confirm-delete-order-btn"
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isDeletingOrder ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {isDeletingOrder
                    ? 'Verificando e excluindo...'
                    : 'Confirmar Exclusão'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal de Registro Manual Multi-Veículo (1 ou N veículos no mesmo atendimento) */}
      {onCreateManualBatch && (
        <ManualBatchQuoteModal
          isOpen={isManualBatchModalOpen}
          onClose={() => {
            setIsManualBatchModalOpen(false);
            setAppendTargetBatch(null);
            setManualQuoteInitialPlate(null);
          }}
          targetBatch={appendTargetBatch}
          initialPlate={manualQuoteInitialPlate}
          onOpenVehicleDossier={onOpenVehicleDossier}
          sellers={sellers}
          customers={customers}
          catalogProducts={catalogProducts}
          catalogServices={catalogServices}
          onQuickSaveCustomer={onQuickSaveCustomer}
          onSubmitBatch={async (payload) => {
            const res = await onCreateManualBatch(payload);
            if (res.ok && res.createdOrders && res.createdOrders.length > 0) {
              const first = res.createdOrders[0];
              if (first.batchId) {
                setExpandedBatchIds((prev) => ({
                  ...prev,
                  [first.batchId!]: true,
                }));
              }
              setManualCreatedFeedback(
                res.createdOrders.length > 1 || payload.appendToBatch
                  ? `Lote ${first.batchCode || first.protocol} atualizado com ${res.createdOrders.length} veículo(s) para ${first.customerName}.`
                  : `Orçamento ${first.protocol} registrado para ${first.customerName}.`
              );
            }
            return res;
          }}
        />
      )}

      {/* Modal Fiscal Focus NFe (NF-e Modelo 55) */}
      <FiscalEmissionModal
        isOpen={Boolean(fiscalModalOrder)}
        onClose={() => setFiscalModalOrder(null)}
        kind="nfe"
        order={fiscalModalOrder}
        catalogProducts={catalogProducts}
        customers={customers}
      />
    </div>
  );
};
