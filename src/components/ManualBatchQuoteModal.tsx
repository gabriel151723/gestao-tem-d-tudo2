import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Plus,
  Minus,
  Trash2,
  Copy,
  Check,
  CheckCircle2,
  AlertTriangle,
  Truck,
  Wrench,
  Package,
  Search,
  ChevronDown,
  ChevronUp,
  Save,
  Loader2,
  SlidersHorizontal,
  History,
} from 'lucide-react';
import { getNextAdhocItemCode } from '../erp/canonicalContract';
import {
  calculateQuoteTotals,
  formatCurrencyBRL,
  formatQuantityBr,
  MIN_LINE_QUANTITY,
  roundQuantity,
  type Order,
  type OrderItem,
  type Product,
} from '../erp/erpLogic';
import {
  parseBrazilianDecimalInput,
  parseFlexibleQuantity,
  sanitizeDecimalInputDraft,
} from '../erp/numericInputUtils';
import { generateQuoteLineId } from '../erp/pricingAndWhatsApp';
import {
  cloneOrderItemsForAnotherVehicle,
  type QuoteBatchGroup,
} from '../erp/quoteBatchEngine';
import { sanitizePdfItemDescription } from '../erp/quotePdfGenerator';
import type { SellerItem } from '../erp/auxiliaryRegistrations';
import {
  CUSTOMER_TYPE_LABELS,
  findCustomerVehicleByPlate,
  formatFleetVehicleSummary,
  isCompleteBrazilLicensePlate,
  normalizeLicensePlateKey,
  type CustomerFleetVehicle,
  type CustomerItem,
  type CustomerType,
  type PlateVehicleMatch,
} from '../erp/customerSupplierRegistrations';
import {
  DEFAULT_DELIVERY_LEAD_TIME,
  DEFAULT_QUOTE_VALIDITY_DAYS,
  formatDefaultValidityPtBr,
  formatValidityDatePtBr,
  type ServiceItem,
} from '../erp/serviceCatalog';
import type { CepLookupResult, CnpjLookupResult } from '../erp/brazilLookup';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import { CepLookupField, CnpjLookupField } from './BrazilLookupInputs';
import { DecimalNumericInput } from './DecimalNumericInput';
import { DeliveryLeadTimeSelect } from './DeliveryLeadTimeSelect';
import { UnifiedCatalogSmartSearch } from './UnifiedCatalogSmartSearch';
import { VehiclePlateLookupInput } from './VehiclePlateLookupInput';

export interface ManualBatchVehicleInput {
  model: string;
  engine?: string;
  year?: string;
  licensePlate?: string;
  chassis?: string;
  vehicleSummary: string;
  items: OrderItem[];
  rawPartsText: string;
  notes?: string;
  overrideTerms?: boolean;
  paymentTerms?: string;
  deliveryLeadTime?: string;
  freightCost?: number;
  discountPercent?: number;
  validityDate?: string;
}

export interface ManualBatchSubmissionPayload {
  customer: {
    selectedCustomerId?: string;
    name: string;
    whatsapp: string;
    document?: string;
    contactName?: string;
    address?: string;
    neighborhood?: string;
    zipCode?: string;
    cityState?: string;
  };
  batchLabel?: string;
  defaults: {
    sellerName?: string;
    paymentTerms?: string;
    deliveryLeadTime?: string;
    freightCost: number;
    discountPercent: number;
    validityDate?: string;
  };
  vehicles: ManualBatchVehicleInput[];
  /** Quando preenchido, adiciona os veículos a um lote já existente */
  appendToBatch?: {
    batchId: string;
    batchCode: string;
    nextVehicleIndex: number;
    existingCount: number;
  };
  openFirstInPricingModal?: boolean;
}

interface VehicleDraft {
  draftId: string;
  fleetVehicleId?: string;
  model: string;
  engine: string;
  year: string;
  licensePlate: string;
  chassis: string;
  items: OrderItem[];
  rawNotes: string;
  overrideTerms: boolean;
  paymentTerms: string;
  deliveryLeadTime: string;
  freightCost: string;
  discountPercent: string;
  validityDate: string;
}

interface ManualBatchQuoteModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Quando passado, o modal abre pré-preenchido para adicionar veículo(s) ao lote existente */
  targetBatch?: QuoteBatchGroup | null;
  sellers: SellerItem[];
  customers: CustomerItem[];
  catalogProducts: Product[];
  catalogServices: ServiceItem[];
  onSubmitBatch: (
    payload: ManualBatchSubmissionPayload
  ) => Promise<{
    ok: boolean;
    createdOrders?: Order[];
    errorMessage?: string;
  }>;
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
  /** Quando passado, pré-preenche cliente e veículo pela placa ao abrir o orçamento manual */
  initialPlate?: string | null;
  onOpenVehicleDossier?: (plate: string) => void;
}

function createEmptyVehicleDraft(fleetVehicle?: CustomerFleetVehicle): VehicleDraft {
  return {
    draftId: `vdraft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    fleetVehicleId: fleetVehicle?.id,
    model: fleetVehicle?.model || '',
    engine: fleetVehicle?.engine || '',
    year: fleetVehicle?.year || '',
    licensePlate: (fleetVehicle?.licensePlate || '').toUpperCase(),
    chassis: (fleetVehicle?.chassis || '').toUpperCase(),
    items: [],
    rawNotes: '',
    overrideTerms: false,
    paymentTerms: '',
    deliveryLeadTime: '',
    freightCost: '',
    discountPercent: '',
    validityDate: '',
  };
}

function buildVehicleSummaryString(v: Pick<VehicleDraft, 'model' | 'engine' | 'year' | 'licensePlate' | 'chassis'>): string {
  return [
    v.model.trim(),
    v.engine.trim() ? `Motor ${v.engine.trim()}` : '',
    v.year.trim() ? `Ano ${v.year.trim()}` : '',
    v.licensePlate.trim() ? `Placa ${v.licensePlate.trim().toUpperCase()}` : '',
    v.chassis.trim() ? `Chassi ${v.chassis.trim().toUpperCase()}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export const ManualBatchQuoteModal: React.FC<ManualBatchQuoteModalProps> = ({
  isOpen,
  onClose,
  targetBatch = null,
  sellers,
  customers,
  catalogProducts,
  catalogServices,
  onSubmitBatch,
  onQuickSaveCustomer,
  initialPlate = null,
  onOpenVehicleDossier,
}) => {
  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen,
    onClose,
  });

  const isAppendMode = Boolean(targetBatch);

  // Cliente
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [document, setDocument] = useState('');
  const [contactName, setContactName] = useState('');
  const [zipCode, setZipCode] = useState('');
  const [address, setAddress] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [cityState, setCityState] = useState('');
  const [showAddressFields, setShowAddressFields] = useState(false);

  // Condições padrão do lote
  const [batchLabel, setBatchLabel] = useState('');
  const [sellerName, setSellerName] = useState('');
  const [defaultPaymentTerms, setDefaultPaymentTerms] = useState(
    'PIX à vista ou Faturado conforme cadastro'
  );
  const [defaultDeliveryLeadTime, setDefaultDeliveryLeadTime] = useState(
    DEFAULT_DELIVERY_LEAD_TIME
  );
  const [defaultFreightCost, setDefaultFreightCost] = useState('0');
  const [defaultDiscountPercent, setDefaultDiscountPercent] = useState('0');
  const [defaultValidityDate, setDefaultValidityDate] = useState(() =>
    formatDefaultValidityPtBr(DEFAULT_QUOTE_VALIDITY_DAYS)
  );
  const [showBatchDefaultsPanel, setShowBatchDefaultsPanel] = useState(false);
  const [showVehicleExtraFields, setShowVehicleExtraFields] = useState(false);

  // Veículos do atendimento
  const [vehicles, setVehicles] = useState<VehicleDraft[]>([
    createEmptyVehicleDraft(),
  ]);
  const [activeVehicleIdx, setActiveVehicleIdx] = useState(0);
  const [plateActionFeedback, setPlateActionFeedback] = useState<{
    type: 'success' | 'info' | 'warning';
    message: string;
  } | null>(null);
  const [foreignPlateConflict, setForeignPlateConflict] =
    useState<PlateVehicleMatch | null>(null);

  // Entrada de item avulso na aba ativa
  const [adhocType, setAdhocType] = useState<'part' | 'service'>('part');
  const [adhocName, setAdhocName] = useState('');
  const [adhocQty, setAdhocQty] = useState('1');
  const [adhocPrice, setAdhocPrice] = useState('');

  // Copiar itens entre veículos
  const [copyTargetDraftId, setCopyTargetDraftId] = useState('ALL_OTHERS');
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  // Salvar cliente / frota
  const [isSavingCustomer, setIsSavingCustomer] = useState(false);
  const [customerSaveFeedback, setCustomerSaveFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Envio
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const wasOpenRef = useRef(false);
  const prevTargetBatchIdRef = useRef<string | null>(null);
  const customerNameInputRef = useRef<HTMLInputElement | null>(null);
  const whatsappInputRef = useRef<HTMLInputElement | null>(null);
  const vehicleModelInputRef = useRef<HTMLInputElement | null>(null);
  const adhocNameInputRef = useRef<HTMLInputElement | null>(null);

  // Inicialização SOMENTE ao abrir o modal ou trocar o lote-alvo (nunca reseta durante snapshots do Firestore!)
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      prevTargetBatchIdRef.current = null;
      return;
    }

    const currentTargetId = targetBatch?.batchId ?? null;
    const shouldInitialize =
      !wasOpenRef.current || prevTargetBatchIdRef.current !== currentTargetId;
    if (!shouldInitialize) {
      return;
    }

    wasOpenRef.current = true;
    prevTargetBatchIdRef.current = currentTargetId;

    setFormError('');
    setCustomerSaveFeedback(null);
    setCopyFeedback(null);
    setAdhocName('');
    setAdhocQty('1');
    setAdhocPrice('');
    setActiveVehicleIdx(0);

    if (targetBatch) {
      const refOrder = targetBatch.orders[0];
      const matchedCustomer = customers.find(
        (c) =>
          (refOrder?.customerDocument &&
            c.document &&
            c.document.replace(/\D/g, '') ===
              refOrder.customerDocument.replace(/\D/g, '')) ||
          c.name.trim().toLowerCase() ===
            targetBatch.customerName.trim().toLowerCase()
      );
      setSelectedCustomerId(matchedCustomer?.id || '');
      setCustomerSearch('');
      setCustomerName(targetBatch.customerName || '');
      setWhatsapp(targetBatch.customerPhone || '');
      setDocument(refOrder?.customerDocument || matchedCustomer?.document || '');
      setContactName(refOrder?.customerContact || matchedCustomer?.contactName || '');
      setZipCode(refOrder?.customerZipCode || matchedCustomer?.zipCode || '');
      setAddress(refOrder?.customerAddress || matchedCustomer?.address || '');
      setNeighborhood(
        refOrder?.customerNeighborhood || matchedCustomer?.neighborhood || ''
      );
      setCityState(targetBatch.cityState || matchedCustomer?.cityState || '');
      setBatchLabel(targetBatch.batchLabel || '');
      setSellerName(targetBatch.sellerName || refOrder?.sellerName || '');
      setDefaultPaymentTerms(
        refOrder?.paymentTerms || 'PIX à vista ou Faturado conforme cadastro'
      );
      setDefaultDeliveryLeadTime(
        refOrder?.deliveryLeadTime || DEFAULT_DELIVERY_LEAD_TIME
      );
      setDefaultFreightCost(String(refOrder?.freightCost ?? 0));
      setDefaultDiscountPercent(String(refOrder?.discountPercent ?? 0));
      setDefaultValidityDate(
        formatValidityDatePtBr(
          refOrder?.validityDate,
          DEFAULT_QUOTE_VALIDITY_DAYS
        )
      );
      setShowBatchDefaultsPanel(false);
      setShowVehicleExtraFields(false);
      setPlateActionFeedback(null);
      setForeignPlateConflict(null);
      setVehicles([createEmptyVehicleDraft()]);
    } else {
      setSelectedCustomerId('');
      setCustomerSearch('');
      setCustomerName('');
      setWhatsapp('');
      setDocument('');
      setContactName('');
      setZipCode('');
      setAddress('');
      setNeighborhood('');
      setCityState('');
      setShowAddressFields(false);
      setBatchLabel('');
      setSellerName(sellers.find((s) => s.active)?.name || '');
      setDefaultPaymentTerms('PIX à vista ou Faturado conforme cadastro');
      setDefaultDeliveryLeadTime(DEFAULT_DELIVERY_LEAD_TIME);
      setDefaultFreightCost('0');
      setDefaultDiscountPercent('0');
      setDefaultValidityDate(
        formatDefaultValidityPtBr(DEFAULT_QUOTE_VALIDITY_DAYS)
      );
      setShowBatchDefaultsPanel(false);
      setShowVehicleExtraFields(false);
      setPlateActionFeedback(null);
      setForeignPlateConflict(null);

      const cleanInitPlate = (initialPlate || '').trim().toUpperCase();
      if (cleanInitPlate) {
        const match = findCustomerVehicleByPlate(customers, cleanInitPlate);
        if (match) {
          setSelectedCustomerId(match.customer.id);
          setCustomerName(match.customer.name || match.customer.tradeName || '');
          setWhatsapp(match.customer.phone || '');
          setDocument(match.customer.document || '');
          setContactName(match.customer.contactName || '');
          setZipCode(match.customer.zipCode || '');
          setAddress(match.customer.address || '');
          setNeighborhood(match.customer.neighborhood || '');
          setCityState(match.customer.cityState || '');
          setVehicles([createEmptyVehicleDraft(match.vehicle)]);
          setPlateActionFeedback({
            type: 'success',
            message: `Placa ${match.vehicle.licensePlate || cleanInitPlate} pré-preenchida a partir do Prontuário (${match.customer.name} · ${match.vehicle.model}).`,
          });
        } else {
          const draft = createEmptyVehicleDraft();
          draft.licensePlate = cleanInitPlate;
          setVehicles([draft]);
          setPlateActionFeedback({
            type: 'info',
            message: `Placa ${cleanInitPlate} preenchida — complete os dados do cliente e veículo abaixo.`,
          });
        }
      } else {
        setVehicles([createEmptyVehicleDraft()]);
      }
    }
  }, [isOpen, targetBatch, initialPlate, customers, sellers]);

  // Se os vendedores carregarem logo após abrir o modal, preenche vendedor padrão sem apagar nenhum campo
  useEffect(() => {
    if (!isOpen || targetBatch || sellerName) return;
    const defaultActiveSeller = sellers.find((s) => s.active)?.name || '';
    if (defaultActiveSeller) {
      setSellerName(defaultActiveSeller);
    }
  }, [isOpen, targetBatch, sellerName, sellers]);

  const activeCustomerObj = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    const qPlate = normalizeLicensePlateKey(customerSearch);
    const list = customers.filter((c) => c.active !== false);
    if (!q) return list.slice(0, 8);
    return list
      .filter((c) => {
        const hay = [c.name, c.tradeName, c.document, c.phone, c.cityState]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (hay.includes(q)) return true;
        if (qPlate.length >= 2) {
          return (c.fleet || []).some(
            (v) =>
              normalizeLicensePlateKey(v.licensePlate).includes(qPlate) ||
              v.model.toLowerCase().includes(q)
          );
        }
        return false;
      })
      .slice(0, 8);
  }, [customers, customerSearch]);

  const safeActiveIdx = Math.min(activeVehicleIdx, Math.max(0, vehicles.length - 1));
  const activeVehicle = vehicles[safeActiveIdx] || vehicles[0];

  const applyCustomerFields = (customer: CustomerItem) => {
    setSelectedCustomerId(customer.id);
    setCustomerName(customer.name || customer.tradeName || '');
    setWhatsapp(customer.phone || '');
    setDocument(customer.document || '');
    setContactName(customer.contactName || '');
    setZipCode(customer.zipCode || '');
    setAddress(customer.address || '');
    setNeighborhood(customer.neighborhood || '');
    setCityState(customer.cityState || '');
    setCustomerSearch('');
    setShowCustomerDropdown(false);
    setForeignPlateConflict(null);
  };

  const handleSelectCustomer = (customer: CustomerItem) => {
    applyCustomerFields(customer);

    // Se o único veículo atual estiver completamente vazio e o cliente tiver 1 veículo na frota, já pré-preenche
    if (
      vehicles.length === 1 &&
      !vehicles[0].model.trim() &&
      vehicles[0].items.length === 0 &&
      customer.fleet.length === 1
    ) {
      setVehicles([createEmptyVehicleDraft(customer.fleet[0])]);
      setActiveVehicleIdx(0);
    }
  };

  /**
   * Adiciona ou foca um veículo puxado pela placa sem duplicar abas nem misturar clientes.
   */
  const applyMatchedVehicleToQuote = (
    match: PlateVehicleMatch,
    options?: { targetTabIdx?: number; forceSwitchCustomer?: boolean }
  ) => {
    const { customer, vehicle, normalizedPlate } = match;
    const plateDisplay = (vehicle.licensePlate || normalizedPlate).toUpperCase();

    // Proteção contra mistura acidental de clientes
    if (
      selectedCustomerId &&
      selectedCustomerId !== customer.id &&
      !options?.forceSwitchCustomer
    ) {
      setForeignPlateConflict(match);
      setPlateActionFeedback({
        type: 'warning',
        message: `A placa ${plateDisplay} está cadastrada em outro cliente (${customer.name}). Confirme se deseja trocar o cliente ou manter o atual.`,
      });
      return;
    }

    const switchingCustomer =
      Boolean(options?.forceSwitchCustomer) && selectedCustomerId !== customer.id;

    if (!selectedCustomerId || switchingCustomer) {
      applyCustomerFields(customer);
    } else {
      setForeignPlateConflict(null);
    }

    if (switchingCustomer) {
      setVehicles([createEmptyVehicleDraft(vehicle)]);
      setActiveVehicleIdx(0);
      setPlateActionFeedback({
        type: 'success',
        message: `Cliente trocado para ${customer.name} · Veículo ${vehicle.model} (${plateDisplay}) preenchido.`,
      });
      return;
    }

    // Verifica se essa placa ou fleetVehicleId JÁ existe em alguma aba (evita duplicação)
    const duplicateIdx = vehicles.findIndex((v, idx) => {
      if (options?.targetTabIdx !== undefined && idx === options.targetTabIdx) {
        return false;
      }
      if (v.fleetVehicleId && v.fleetVehicleId === vehicle.id) return true;
      const existingPlateKey = normalizeLicensePlateKey(v.licensePlate);
      return Boolean(existingPlateKey && existingPlateKey === normalizedPlate);
    });

    if (duplicateIdx >= 0) {
      // Se o usuário estava digitando numa aba vazia extra, remove a aba em branco e foca a existente
      if (
        options?.targetTabIdx !== undefined &&
        options.targetTabIdx !== duplicateIdx &&
        vehicles.length > 1 &&
        !vehicles[options.targetTabIdx]?.model.trim() &&
        vehicles[options.targetTabIdx]?.items.length === 0
      ) {
        const nextList = vehicles.filter((_, i) => i !== options.targetTabIdx);
        const adjustedIdx =
          duplicateIdx > options.targetTabIdx ? duplicateIdx - 1 : duplicateIdx;
        setVehicles(nextList);
        setActiveVehicleIdx(adjustedIdx);
        setPlateActionFeedback({
          type: 'info',
          message: `Placa ${plateDisplay} já está na aba V${adjustedIdx + 1} (${vehicle.model}) — aba focada sem duplicar.`,
        });
        return;
      }
      setActiveVehicleIdx(duplicateIdx);
      setPlateActionFeedback({
        type: 'info',
        message: `Placa ${plateDisplay} já está na aba V${duplicateIdx + 1} (${vehicle.model}) — evitamos duplicação.`,
      });
      return;
    }

    // Se há uma aba alvo específica (ex.: usuário digitou a placa direto na aba V2), preenche essa aba
    if (options?.targetTabIdx !== undefined) {
      setVehicles((prev) =>
        prev.map((v, idx) =>
          idx === options.targetTabIdx
            ? {
                ...v,
                fleetVehicleId: vehicle.id,
                model: vehicle.model,
                engine: vehicle.engine || '',
                year: vehicle.year || '',
                licensePlate: plateDisplay,
                chassis: (vehicle.chassis || '').toUpperCase(),
              }
            : v
        )
      );
      setPlateActionFeedback({
        type: 'success',
        message: `Veículo ${vehicle.model} (${plateDisplay}) preenchido em V${options.targetTabIdx + 1} · Cliente ${customer.name}.`,
      });
      return;
    }

    // Se a aba ativa (ou única aba) está completamente vazia, reutiliza ela sem criar aba sobrando
    const currentTab = vehicles[safeActiveIdx];
    const currentIsBlank =
      Boolean(currentTab) &&
      !currentTab.fleetVehicleId &&
      !currentTab.model.trim() &&
      !currentTab.engine.trim() &&
      currentTab.items.length === 0;

    if (currentIsBlank) {
      setVehicles((prev) =>
        prev.map((v, idx) =>
          idx === safeActiveIdx ? createEmptyVehicleDraft(vehicle) : v
        )
      );
      setPlateActionFeedback({
        type: 'success',
        message: `Placa ${plateDisplay} puxada · ${customer.name} · ${vehicle.model}.`,
      });
      return;
    }

    // Caso contrário, adiciona uma nova aba (V2, V3...) já preenchida!
    const nextVehicles = [...vehicles, createEmptyVehicleDraft(vehicle)];
    setVehicles(nextVehicles);
    setActiveVehicleIdx(nextVehicles.length - 1);
    setPlateActionFeedback({
      type: 'success',
      message: `Veículo V${nextVehicles.length} adicionado pela placa ${plateDisplay}: ${vehicle.model}.`,
    });
  };

  const handleActiveVehiclePlateInputChange = (rawPlate: string) => {
    const upper = rawPlate.toUpperCase();
    updateActiveVehicle({ licensePlate: upper });

    if (!isCompleteBrazilLicensePlate(upper)) return;
    const norm = normalizeLicensePlateKey(upper);

    // Primeiro verifica duplicidade em outra aba do mesmo orçamento
    const dupIdx = vehicles.findIndex(
      (v, idx) =>
        idx !== safeActiveIdx && normalizeLicensePlateKey(v.licensePlate) === norm
    );
    if (dupIdx >= 0) {
      const existingMatch = findCustomerVehicleByPlate(customers, upper, {
        preferredCustomerId: selectedCustomerId || undefined,
      });
      if (existingMatch) {
        applyMatchedVehicleToQuote(existingMatch, { targetTabIdx: safeActiveIdx });
      } else {
        setActiveVehicleIdx(dupIdx);
        setPlateActionFeedback({
          type: 'info',
          message: `A placa ${norm} já foi informada na aba V${dupIdx + 1} — focamos a aba existente sem duplicar.`,
        });
      }
      return;
    }

    const match = findCustomerVehicleByPlate(customers, upper, {
      preferredCustomerId: selectedCustomerId || undefined,
    });
    if (match) {
      applyMatchedVehicleToQuote(match, { targetTabIdx: safeActiveIdx });
    } else {
      setPlateActionFeedback({
        type: 'info',
        message: `Placa ${norm} ainda não cadastrada em Clientes — informe o modelo e clique em "Salvar cliente" para gravar na frota.`,
      });
    }
  };

  const handleAddUnregisteredPlateVehicle = (normalizedPlate: string) => {
    const existingIdx = vehicles.findIndex(
      (v) => normalizeLicensePlateKey(v.licensePlate) === normalizedPlate
    );
    if (existingIdx >= 0) {
      setActiveVehicleIdx(existingIdx);
      setPlateActionFeedback({
        type: 'info',
        message: `A placa ${normalizedPlate} já está aberta na aba V${existingIdx + 1}.`,
      });
      return;
    }
    const currentTab = vehicles[safeActiveIdx];
    const currentIsBlank =
      Boolean(currentTab) &&
      !currentTab.model.trim() &&
      !currentTab.licensePlate.trim() &&
      currentTab.items.length === 0;
    if (currentIsBlank) {
      updateActiveVehicle({ licensePlate: normalizedPlate });
    } else {
      const blank = createEmptyVehicleDraft();
      blank.licensePlate = normalizedPlate;
      const next = [...vehicles, blank];
      setVehicles(next);
      setActiveVehicleIdx(next.length - 1);
    }
    setPlateActionFeedback({
      type: 'info',
      message: `Placa ${normalizedPlate} não encontrada no cadastro — preencha o modelo e clique em "Salvar cliente" para adicionar à frota.`,
    });
  };

  const handleCnpjFound = (result: CnpjLookupResult) => {
    const resolvedName = (result.nomeFantasia || result.razaoSocial || '').trim();
    if (resolvedName && !customerName.trim()) setCustomerName(resolvedName);
    if (result.phone && !whatsapp.trim()) setWhatsapp(result.phone);
    if (result.zipCode) setZipCode(result.zipCode);
    if (result.address) setAddress(result.address);
    if (result.neighborhood) setNeighborhood(result.neighborhood);
    if (result.cityState) setCityState(result.cityState);
    setShowAddressFields(true);
  };

  const handleCepFound = (result: CepLookupResult) => {
    if (result.address) setAddress(result.address);
    if (result.neighborhood) setNeighborhood(result.neighborhood);
    if (result.cityState) setCityState(result.cityState);
  };

  const isFleetVehicleSelected = (fleetId: string) =>
    vehicles.some((v) => v.fleetVehicleId === fleetId);

  const handleToggleFleetVehicle = (fleetVehicle: CustomerFleetVehicle) => {
    const existingIdx = vehicles.findIndex((v) => v.fleetVehicleId === fleetVehicle.id);
    if (existingIdx >= 0) {
      if (vehicles.length === 1) {
        setVehicles([createEmptyVehicleDraft()]);
        setActiveVehicleIdx(0);
      } else {
        const next = vehicles.filter((_, i) => i !== existingIdx);
        setVehicles(next);
        setActiveVehicleIdx((prev) => Math.min(prev, next.length - 1));
      }
      return;
    }

    // Se há apenas 1 aba vazia sem modelo nem itens, substitui ela em vez de criar uma aba em branco sobrando
    if (
      vehicles.length === 1 &&
      !vehicles[0].fleetVehicleId &&
      !vehicles[0].model.trim() &&
      !vehicles[0].engine.trim() &&
      vehicles[0].items.length === 0
    ) {
      setVehicles([createEmptyVehicleDraft(fleetVehicle)]);
      setActiveVehicleIdx(0);
      return;
    }

    const next = [...vehicles, createEmptyVehicleDraft(fleetVehicle)];
    setVehicles(next);
    setActiveVehicleIdx(next.length - 1);
  };

  const handleSelectAllFleet = () => {
    if (!activeCustomerObj || activeCustomerObj.fleet.length === 0) return;
    const selectedIds = new Set(vehicles.map((v) => v.fleetVehicleId).filter(Boolean));
    const missing = activeCustomerObj.fleet.filter((fv) => !selectedIds.has(fv.id));
    if (missing.length === 0) return;

    const base =
      vehicles.length === 1 &&
      !vehicles[0].fleetVehicleId &&
      !vehicles[0].model.trim() &&
      vehicles[0].items.length === 0
        ? []
        : vehicles;
    const next = [...base, ...missing.map((fv) => createEmptyVehicleDraft(fv))];
    setVehicles(next);
    setActiveVehicleIdx(base.length);
  };

  const handleAddBlankVehicle = () => {
    const next = [...vehicles, createEmptyVehicleDraft()];
    setVehicles(next);
    setActiveVehicleIdx(next.length - 1);
  };

  const handleRemoveVehicle = (indexToRemove: number) => {
    if (vehicles.length <= 1) return;
    const next = vehicles.filter((_, i) => i !== indexToRemove);
    setVehicles(next);
    setActiveVehicleIdx((prev) => {
      if (prev > indexToRemove) return prev - 1;
      return Math.min(prev, next.length - 1);
    });
  };

  const updateActiveVehicle = (patch: Partial<VehicleDraft>) => {
    setVehicles((prev) =>
      prev.map((v, idx) => (idx === safeActiveIdx ? { ...v, ...patch } : v))
    );
  };

  const handleAddCatalogProduct = (product: Product, qty: number) => {
    const safeQty = parseFlexibleQuantity(qty, 1);
    setVehicles((prev) =>
      prev.map((v, idx) => {
        if (idx !== safeActiveIdx) return v;
        const existingIdx = v.items.findIndex(
          (it) =>
            it.itemType !== 'service' &&
            (it.catalogProductId === product.id || it.sku === product.sku)
        );
        if (existingIdx >= 0) {
          const updated = [...v.items];
          updated[existingIdx] = {
            ...updated[existingIdx],
            quantity: roundQuantity(updated[existingIdx].quantity + safeQty, 4),
          };
          return { ...v, items: updated };
        }
        const cleanApplication = sanitizePdfItemDescription(product.application);
        const newItem: OrderItem = {
          lineId: generateQuoteLineId(v.items.length),
          sku: product.sku,
          catalogProductId: product.id,
          catalogSku: product.sku,
          name: product.name,
          ...(cleanApplication ? { description: cleanApplication } : {}),
          ...(product.brand ? { brand: product.brand } : {}),
          quantity: safeQty,
          unitPrice: product.referencePrice ?? 0,
          ...(typeof product.costPrice === 'number' && product.costPrice > 0
            ? { unitCost: product.costPrice }
            : {}),
          itemType: 'part',
          madeToOrder: (product.stock ?? 0) <= 0,
        };
        return { ...v, items: [...v.items, newItem] };
      })
    );
  };

  const handleAddCatalogService = (service: ServiceItem, qty: number) => {
    const safeQty = parseFlexibleQuantity(qty, 1);
    setVehicles((prev) =>
      prev.map((v, idx) => {
        if (idx !== safeActiveIdx) return v;
        const newItem: OrderItem = {
          lineId: generateQuoteLineId(v.items.length),
          sku: service.code || `SRV-${v.items.length + 1}`,
          serviceId: service.id,
          name: service.name,
          ...(service.description ? { description: service.description } : {}),
          quantity: safeQty,
          unitPrice: service.defaultPrice ?? 0,
          itemType: 'service',
          madeToOrder: true,
        };
        return { ...v, items: [...v.items, newItem] };
      })
    );
  };

  const buildPendingAdhocItemForVehicle = (
    existingItems: OrderItem[]
  ): OrderItem | null => {
    const name = adhocName.trim();
    if (!name) return null;
    const qty = parseFlexibleQuantity(adhocQty, 1);
    const parsedPrice = parseBrazilianDecimalInput(adhocPrice);
    const unitPrice =
      parsedPrice !== null && parsedPrice > 0
        ? Number(parsedPrice.toFixed(2))
        : 0;
    const nextCode = getNextAdhocItemCode(existingItems, adhocType);
    return {
      lineId: generateQuoteLineId(existingItems.length),
      sku: nextCode,
      name,
      quantity: qty,
      unitPrice,
      itemType: adhocType,
      madeToOrder: true,
    };
  };

  const handleAddAdhocItem = () => {
    if (!adhocName.trim()) return;
    setVehicles((prev) =>
      prev.map((v, idx) => {
        if (idx !== safeActiveIdx) return v;
        const newItem = buildPendingAdhocItemForVehicle(v.items);
        if (!newItem) return v;
        return { ...v, items: [...v.items, newItem] };
      })
    );
    setAdhocName('');
    setAdhocQty('1');
    setAdhocPrice('');
  };

  const handleUpdateVehicleItem = (
    lineId: string,
    patch: Partial<OrderItem>
  ) => {
    setVehicles((prev) =>
      prev.map((v, idx) => {
        if (idx !== safeActiveIdx) return v;
        return {
          ...v,
          items: v.items.map((it) =>
            it.lineId === lineId ? { ...it, ...patch } : it
          ),
        };
      })
    );
  };

  const handleRemoveVehicleItem = (lineId: string) => {
    setVehicles((prev) =>
      prev.map((v, idx) => {
        if (idx !== safeActiveIdx) return v;
        return {
          ...v,
          items: v.items.filter((it) => it.lineId !== lineId),
        };
      })
    );
  };

  const handleCopyItemsToOtherVehicles = () => {
    if (!activeVehicle || activeVehicle.items.length === 0 || vehicles.length < 2) {
      return;
    }
    let copiedCount = 0;
    setVehicles((prev) =>
      prev.map((v, idx) => {
        if (idx === safeActiveIdx) return v;
        if (copyTargetDraftId !== 'ALL_OTHERS' && v.draftId !== copyTargetDraftId) {
          return v;
        }
        copiedCount += 1;
        return {
          ...v,
          items: [
            ...v.items,
            ...cloneOrderItemsForAnotherVehicle(activeVehicle.items),
          ],
        };
      })
    );
    setCopyFeedback(
      copiedCount === 1
        ? `${activeVehicle.items.length} item(ns) copiado(s) para o veículo escolhido.`
        : `${activeVehicle.items.length} item(ns) copiado(s) para ${copiedCount} veículos do lote.`
    );
    setTimeout(() => setCopyFeedback(null), 3500);
  };

  const handleSaveCustomerAndFleet = async () => {
    if (!onQuickSaveCustomer) return;
    if (!customerName.trim()) {
      setCustomerSaveFeedback({
        type: 'error',
        message: 'Informe o nome do cliente antes de salvar no cadastro.',
      });
      return;
    }
    setIsSavingCustomer(true);
    setCustomerSaveFeedback(null);
    try {
      let currentCustId = selectedCustomerId || undefined;
      let lastMessage = 'Cliente salvo no cadastro.';
      const vehiclesWithModel = vehicles.filter((v) => v.model.trim());

      if (vehiclesWithModel.length === 0) {
        const res = await onQuickSaveCustomer({
          selectedCustomerId: currentCustId,
          name: customerName.trim(),
          document: document.trim() || undefined,
          phone: whatsapp.trim() || undefined,
          contactName: contactName.trim() || undefined,
          zipCode: zipCode.trim() || undefined,
          address: address.trim() || undefined,
          neighborhood: neighborhood.trim() || undefined,
          cityState: cityState.trim() || undefined,
        });
        if (res.customer) setSelectedCustomerId(res.customer.id);
        setCustomerSaveFeedback({
          type: res.ok ? 'success' : 'error',
          message: res.message,
        });
      } else {
        for (const v of vehiclesWithModel) {
          const res = await onQuickSaveCustomer({
            selectedCustomerId: currentCustId,
            name: customerName.trim(),
            document: document.trim() || undefined,
            phone: whatsapp.trim() || undefined,
            contactName: contactName.trim() || undefined,
            zipCode: zipCode.trim() || undefined,
            address: address.trim() || undefined,
            neighborhood: neighborhood.trim() || undefined,
            cityState: cityState.trim() || undefined,
            vehicle: {
              model: v.model.trim(),
              engine: v.engine.trim() || undefined,
              year: v.year.trim() || undefined,
              licensePlate: v.licensePlate.trim().toUpperCase() || undefined,
              chassis: v.chassis.trim().toUpperCase() || undefined,
            },
          });
          if (res.customer) {
            currentCustId = res.customer.id;
            setSelectedCustomerId(res.customer.id);
          }
          lastMessage = res.message;
        }
        setCustomerSaveFeedback({
          type: 'success',
          message:
            vehiclesWithModel.length > 1
              ? `Cliente e ${vehiclesWithModel.length} veículos sincronizados na frota.`
              : lastMessage,
        });
      }
    } catch (err) {
      setCustomerSaveFeedback({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'Erro ao salvar cadastro do cliente.',
      });
    } finally {
      setIsSavingCustomer(false);
    }
  };

  const computeVehicleEstimatedTotal = (v: VehicleDraft): number => {
    const priceMap: Record<string, number> = {};
    for (const it of v.items) {
      priceMap[it.lineId || it.sku] = it.unitPrice ?? 0;
    }
    const freight = Number(
      (v.overrideTerms ? v.freightCost : defaultFreightCost).replace(',', '.')
    );
    const discount = Number(
      (v.overrideTerms ? v.discountPercent : defaultDiscountPercent).replace(',', '.')
    );
    return calculateQuoteTotals(
      v.items,
      priceMap,
      Number.isFinite(discount) ? discount : 0,
      Number.isFinite(freight) ? freight : 0
    ).finalTotal;
  };

  const batchEstimatedTotal = useMemo(
    () =>
      vehicles.reduce((sum, v) => sum + computeVehicleEstimatedTotal(v), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vehicles, defaultFreightCost, defaultDiscountPercent]
  );

  const focusAndScrollInput = (el: HTMLInputElement | null) => {
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus();
  };

  const handleSubmit = async (openFirstInPricingModal: boolean) => {
    setFormError('');
    if (!customerName.trim()) {
      setFormError('Informe o nome do cliente ou empresa.');
      focusAndScrollInput(customerNameInputRef.current);
      return;
    }
    if (!whatsapp.trim()) {
      setFormError('Informe o WhatsApp ou telefone de contato do cliente.');
      focusAndScrollInput(whatsappInputRef.current);
      return;
    }

    // Se o operador digitou um item avulso mas clicou direto em Criar/Salvar sem clicar em "+ Incluir", incorpora automaticamente no veículo ativo sem itens
    let workingVehicles = vehicles;
    if (
      adhocName.trim() &&
      workingVehicles[safeActiveIdx] &&
      workingVehicles[safeActiveIdx].items.length === 0
    ) {
      const autoItem = buildPendingAdhocItemForVehicle(
        workingVehicles[safeActiveIdx].items
      );
      if (autoItem) {
        workingVehicles = workingVehicles.map((v, idx) =>
          idx === safeActiveIdx ? { ...v, items: [...v.items, autoItem] } : v
        );
        setVehicles(workingVehicles);
        setAdhocName('');
        setAdhocQty('1');
        setAdhocPrice('');
      }
    }

    for (let i = 0; i < workingVehicles.length; i += 1) {
      const v = workingVehicles[i];
      if (!v.model.trim()) {
        setActiveVehicleIdx(i);
        setFormError(
          `Informe o Modelo do Veículo ${i + 1} antes de salvar o atendimento.`
        );
        window.setTimeout(() => focusAndScrollInput(vehicleModelInputRef.current), 40);
        return;
      }
      if (v.items.length === 0) {
        setActiveVehicleIdx(i);
        setFormError(
          `Adicione pelo menos 1 peça ou serviço no Veículo ${i + 1} (${v.model.trim()}).`
        );
        window.setTimeout(() => focusAndScrollInput(adhocNameInputRef.current), 40);
        return;
      }
    }

    const baseFreight = Math.max(
      0,
      Number(defaultFreightCost.replace(',', '.')) || 0
    );
    const baseDiscount = Math.min(
      100,
      Math.max(0, Number(defaultDiscountPercent.replace(',', '.')) || 0)
    );

    const payloadVehicles: ManualBatchVehicleInput[] = workingVehicles.map((v) => {
      const summary = buildVehicleSummaryString(v);
      const rawPartsText = v.items
        .map((it) => `${formatQuantityBr(it.quantity)}x ${it.name}`)
        .join(' | ');
      const vFreight = v.overrideTerms
        ? Math.max(0, Number(v.freightCost.replace(',', '.')) || 0)
        : baseFreight;
      const vDiscount = v.overrideTerms
        ? Math.min(100, Math.max(0, Number(v.discountPercent.replace(',', '.')) || 0))
        : baseDiscount;

      return {
        model: v.model.trim(),
        engine: v.engine.trim() || undefined,
        year: v.year.trim() || undefined,
        licensePlate: v.licensePlate.trim().toUpperCase() || undefined,
        chassis: v.chassis.trim().toUpperCase() || undefined,
        vehicleSummary: summary || v.model.trim(),
        items: v.items,
        rawPartsText,
        notes: v.rawNotes.trim() || undefined,
        overrideTerms: v.overrideTerms,
        paymentTerms:
          (v.overrideTerms ? v.paymentTerms : defaultPaymentTerms).trim() || undefined,
        deliveryLeadTime:
          (v.overrideTerms ? v.deliveryLeadTime : defaultDeliveryLeadTime).trim() ||
          undefined,
        freightCost: vFreight,
        discountPercent: vDiscount,
        validityDate: formatValidityDatePtBr(
          v.overrideTerms ? v.validityDate : defaultValidityDate,
          DEFAULT_QUOTE_VALIDITY_DAYS
        ),
      };
    });

    const nextIdx = targetBatch
      ? Math.max(
          ...targetBatch.orders.map((o) => o.batchIndex || 0),
          targetBatch.orders.length
        ) + 1
      : 1;

    setIsSubmitting(true);
    try {
      const res = await onSubmitBatch({
        customer: {
          selectedCustomerId: selectedCustomerId || undefined,
          name: customerName.trim(),
          whatsapp: whatsapp.trim(),
          document: document.trim() || undefined,
          contactName: contactName.trim() || undefined,
          address: address.trim() || undefined,
          neighborhood: neighborhood.trim() || undefined,
          zipCode: zipCode.trim() || undefined,
          cityState: cityState.trim() || undefined,
        },
        batchLabel: batchLabel.trim() || undefined,
        defaults: {
          sellerName: sellerName.trim() || undefined,
          paymentTerms: defaultPaymentTerms.trim() || undefined,
          deliveryLeadTime: defaultDeliveryLeadTime.trim() || undefined,
          freightCost: baseFreight,
          discountPercent: baseDiscount,
          validityDate: formatValidityDatePtBr(
            defaultValidityDate,
            DEFAULT_QUOTE_VALIDITY_DAYS
          ),
        },
        vehicles: payloadVehicles,
        ...(targetBatch
          ? {
              appendToBatch: {
                batchId: targetBatch.batchId,
                batchCode: targetBatch.batchCode,
                nextVehicleIndex: nextIdx,
                existingCount: targetBatch.orders.length,
              },
            }
          : {}),
        openFirstInPricingModal,
      });

      if (!res.ok) {
        setFormError(
          res.errorMessage || 'Falha ao gravar orçamento manual no Firestore.'
        );
        return;
      }

      onClose();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Erro inesperado ao salvar orçamento.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const extraCustomerSummary = [document, contactName, cityState]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(' · ');

  const batchDefaultsSummary = [
    sellerName.trim() || 'Sem vendedor',
    defaultPaymentTerms.trim() || 'Pagamento a combinar',
    Number(defaultFreightCost.replace(',', '.')) > 0
      ? `Frete ${formatCurrencyBRL(Number(defaultFreightCost.replace(',', '.')))}`
      : 'Frete R$ 0,00',
    Number(defaultDiscountPercent.replace(',', '.')) > 0
      ? `Desc. ${defaultDiscountPercent}%`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const activeVehicleExtraSummary = activeVehicle
    ? [
        activeVehicle.licensePlate.trim()
          ? `Placa ${activeVehicle.licensePlate.trim().toUpperCase()}`
          : null,
        activeVehicle.chassis.trim()
          ? `Chassi ${activeVehicle.chassis.trim().toUpperCase()}`
          : null,
        activeVehicle.overrideTerms ? 'Condições personalizadas' : null,
        activeVehicle.rawNotes.trim() ? 'Com obs.' : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-5 overflow-y-auto"
      role="presentation"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-batch-modal-title"
        data-testid="manual-batch-quote-modal"
        className="w-full max-w-5xl bg-[#111827] border border-slate-800 rounded-xl shadow-2xl flex flex-col max-h-[94vh] sm:max-h-[92vh] overflow-hidden"
      >
        {/* Cabeçalho */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-800 flex items-center justify-between gap-3 bg-[#0B0F17] shrink-0">
          <div className="min-w-0">
            <h3
              id="manual-batch-modal-title"
              className="text-sm sm:text-base font-bold text-white truncate"
            >
              {isAppendMode
                ? `Adicionar Veículo ao Atendimento ${targetBatch?.batchCode}`
                : vehicles.length > 1
                  ? `Novo Atendimento Multi-Veículo (${vehicles.length} veículos)`
                  : 'Registrar Novo Orçamento Manual'}
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5 truncate sm:whitespace-normal">
              {isAppendMode
                ? `Cliente: ${targetBatch?.customerName} · Cada veículo gera 1 PDF individual.`
                : 'Preencha cliente, veículo e itens — dados extras e condições ficam em 1 clique.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo rolável */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {formError && (
            <div
              role="alert"
              className="px-4 py-3 rounded-lg bg-rose-950/70 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* 1. Dados do Cliente */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <span>1. Cliente</span>
                {activeCustomerObj && (
                  <span className="text-slate-400 font-normal">
                    · {CUSTOMER_TYPE_LABELS[activeCustomerObj.customerType]} ·{' '}
                    {activeCustomerObj.fleet.length}{' '}
                    {activeCustomerObj.fleet.length === 1
                      ? 'veículo na frota'
                      : 'veículos na frota'}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onOpenVehicleDossier &&
                  activeVehicle?.licensePlate?.trim().length >= 5 && (
                    <button
                      type="button"
                      data-testid="manual-quote-open-dossier-btn"
                      onClick={() => {
                        const targetPlate = activeVehicle.licensePlate.trim();
                        onClose();
                        onOpenVehicleDossier(targetPlate);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-sky-300 hover:text-sky-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>Ver Prontuário</span>
                    </button>
                  )}
                {onQuickSaveCustomer && !isAppendMode && (
                  <button
                    type="button"
                    onClick={handleSaveCustomerAndFleet}
                    disabled={isSavingCustomer}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isSavingCustomer ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5 text-emerald-400" />
                    )}
                    <span>Salvar cliente</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="manual-toggle-customer-extra-btn"
                  onClick={() => setShowAddressFields((prev) => !prev)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>
                    {showAddressFields
                      ? 'Ocultar extras'
                      : extraCustomerSummary
                        ? 'CNPJ / Endereço (preenchido)'
                        : 'CNPJ, Contato e Endereço'}
                  </span>
                  {showAddressFields ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {customerSaveFeedback && (
              <div
                className={`px-3 py-2 rounded-lg border text-xs flex items-center gap-2 ${
                  customerSaveFeedback.type === 'success'
                    ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                    : 'bg-rose-950/60 border-rose-500/40 text-rose-200'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{customerSaveFeedback.message}</span>
              </div>
            )}

            {/* Busca rápida pela Placa (puxa Cliente + Veículo automaticamente) */}
            {!isAppendMode && customers.length > 0 && (
              <div className="rounded-lg border border-slate-800 bg-[#0B0F17]/70 p-3 space-y-2">
                <VehiclePlateLookupInput
                  customers={customers}
                  filterCustomerId={selectedCustomerId || undefined}
                  testId="manual-top-plate-lookup-input"
                  label="Buscar Cliente & Veículo pela Placa"
                  placeholder="Digite a placa (ex.: OUK8143 ou ABC1D23) para preencher cliente e veículo automaticamente..."
                  onMatchSelected={(match) => applyMatchedVehicleToQuote(match)}
                  onForeignPlateDetected={(match) =>
                    applyMatchedVehicleToQuote(match)
                  }
                  onPlateNotFound={handleAddUnregisteredPlateVehicle}
                />
              </div>
            )}

            {/* Alerta de conflito entre clientes (placa pertence a outro cliente) */}
            {foreignPlateConflict && (
              <div
                role="alert"
                data-testid="manual-foreign-plate-conflict"
                className="px-3.5 py-2.5 rounded-lg bg-amber-950/60 border border-amber-500/50 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    A placa{' '}
                    <strong className="font-mono">
                      {foreignPlateConflict.vehicle.licensePlate ||
                        foreignPlateConflict.normalizedPlate}
                    </strong>{' '}
                    pertence a{' '}
                    <strong>{foreignPlateConflict.customer.name}</strong> (
                    {foreignPlateConflict.vehicle.model}).
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!isAppendMode && (
                    <button
                      type="button"
                      onClick={() =>
                        applyMatchedVehicleToQuote(foreignPlateConflict, {
                          forceSwitchCustomer: true,
                        })
                      }
                      className="px-2.5 py-1 rounded-md bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-[11px] cursor-pointer"
                    >
                      Trocar para {foreignPlateConflict.customer.name.slice(0, 24)}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setForeignPlateConflict(null)}
                    className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] cursor-pointer"
                  >
                    Manter cliente atual
                  </button>
                </div>
              </div>
            )}

            {plateActionFeedback && !foreignPlateConflict && (
              <div
                role="status"
                data-testid="manual-plate-feedback"
                className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                  plateActionFeedback.type === 'success'
                    ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                    : plateActionFeedback.type === 'warning'
                      ? 'bg-amber-950/60 border-amber-500/40 text-amber-200'
                      : 'bg-slate-900 border-slate-700 text-slate-200'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{plateActionFeedback.message}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setPlateActionFeedback(null)}
                  aria-label="Fechar aviso"
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Busca de cliente cadastrado */}
            {!isAppendMode && customers.length > 0 && (
              <div className="relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={customerSearch}
                  onFocus={() => setShowCustomerDropdown(true)}
                  onBlur={() => setTimeout(() => setShowCustomerDropdown(false), 160)}
                  onChange={(e) => {
                    setCustomerSearch(e.target.value);
                    setShowCustomerDropdown(true);
                  }}
                  placeholder="Ou buscar cliente cadastrado por nome, CNPJ, telefone ou placa..."
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:border-orange-500 outline-none"
                />
                {showCustomerDropdown && filteredCustomers.length > 0 && (
                  <div className="absolute z-20 mt-1 w-full bg-[#0B0F17] border border-slate-700 rounded-lg shadow-xl max-h-56 overflow-y-auto divide-y divide-slate-800">
                    {filteredCustomers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onMouseDown={() => handleSelectCustomer(c)}
                        className="w-full px-3 py-2 text-left hover:bg-slate-800/80 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {c.name}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {[c.document, c.phone, c.cityState]
                              .filter(Boolean)
                              .join(' · ') || 'Sem detalhes adicionais'}
                          </div>
                        </div>
                        <span className="text-[11px] text-orange-400 font-mono whitespace-nowrap shrink-0">
                          {c.fleet.length} veíc.
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Nome do Cliente / Empresa *
                </label>
                <input
                  ref={customerNameInputRef}
                  type="text"
                  value={customerName}
                  disabled={isAppendMode}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Ex: Transportadora Alfa Ltda / Prefeitura Municipal"
                  className="w-full px-3 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none disabled:opacity-65"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  WhatsApp / Telefone *
                </label>
                <input
                  ref={whatsappInputRef}
                  type="text"
                  value={whatsapp}
                  disabled={isAppendMode}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  placeholder="(71) 99999-9999"
                  className="w-full px-3 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none font-mono disabled:opacity-65"
                />
              </div>
            </div>

            {!showAddressFields && extraCustomerSummary && (
              <p className="text-[11px] text-slate-400 truncate">
                Extras carregados: <span className="text-slate-300">{extraCustomerSummary}</span>
              </p>
            )}

            {showAddressFields && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1 p-3 rounded-lg bg-[#0B0F17]/70 border border-slate-800">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    CPF / CNPJ
                  </label>
                  <CnpjLookupField
                    value={document}
                    onChange={setDocument}
                    onCnpjFound={handleCnpjFound}
                    disabled={isAppendMode}
                    compact
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Contato / Solicitante
                  </label>
                  <input
                    type="text"
                    value={contactName}
                    disabled={isAppendMode}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="Ex: Carlos (Compras)"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none disabled:opacity-65"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    CEP
                  </label>
                  <CepLookupField
                    value={zipCode}
                    onChange={setZipCode}
                    onAddressFound={handleCepFound}
                    disabled={isAppendMode}
                    compact
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Cidade / UF
                  </label>
                  <input
                    type="text"
                    value={cityState}
                    disabled={isAppendMode}
                    onChange={(e) => setCityState(e.target.value)}
                    placeholder="Salvador / BA"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none"
                  />
                </div>
                <div className="sm:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Endereço
                  </label>
                  <input
                    type="text"
                    value={address}
                    disabled={isAppendMode}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Rua, número e complemento"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none"
                  />
                </div>
                <div className="sm:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Bairro
                  </label>
                  <input
                    type="text"
                    value={neighborhood}
                    disabled={isAppendMode}
                    onChange={(e) => setNeighborhood(e.target.value)}
                    placeholder="Bairro"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none"
                  />
                </div>
              </div>
            )}
          </section>

          {/* 2. Condições Comerciais Padrão do Lote (Recolhido por padrão com resumo em 1 linha) */}
          <section className="rounded-lg border border-slate-800 bg-[#0B0F17]/60 px-3.5 py-2.5 space-y-3">
            <button
              type="button"
              data-testid="manual-toggle-batch-defaults-btn"
              onClick={() => setShowBatchDefaultsPanel((prev) => !prev)}
              className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200 shrink-0">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-orange-400" />
                  <span>Condições do Lote</span>
                </span>
                <span className="text-[11px] text-slate-400 truncate">
                  {batchDefaultsSummary}
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 shrink-0">
                <span>{showBatchDefaultsPanel ? 'Ocultar' : 'Editar'}</span>
                {showBatchDefaultsPanel ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </span>
            </button>

            {showBatchDefaultsPanel && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2 border-t border-slate-800">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Vendedor Responsável
                  </label>
                  <select
                    value={sellerName}
                    onChange={(e) => setSellerName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-white focus:border-orange-500 outline-none"
                  >
                    <option value="">Selecionar vendedor</option>
                    {sellers
                      .filter((s) => s.active)
                      .map((s) => (
                        <option key={s.id} value={s.name}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Condição de Pagamento (Padrão)
                  </label>
                  <input
                    type="text"
                    value={defaultPaymentTerms}
                    onChange={(e) => setDefaultPaymentTerms(e.target.value)}
                    placeholder="Ex: PIX à vista ou Boleto 28 DDL"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Prazo de Entrega (Padrão)
                  </label>
                  <DeliveryLeadTimeSelect
                    dataTestId="batch-default-leadtime-select"
                    size="xs"
                    value={defaultDeliveryLeadTime}
                    onChange={setDefaultDeliveryLeadTime}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Validade (10 dias corridos · DD/MM/AAAA)
                  </label>
                  <input
                    type="text"
                    data-testid="batch-default-validity-input"
                    value={defaultValidityDate}
                    onChange={(e) => setDefaultValidityDate(e.target.value)}
                    onBlur={() =>
                      setDefaultValidityDate((prev) =>
                        formatValidityDatePtBr(prev, DEFAULT_QUOTE_VALIDITY_DAYS)
                      )
                    }
                    placeholder="DD/MM/AAAA"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-white font-mono placeholder:text-slate-500 focus:border-orange-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Frete Padrão por Veículo (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={defaultFreightCost}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) =>
                      setDefaultFreightCost(sanitizeDecimalInputDraft(e.target.value))
                    }
                    placeholder="0,00"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-white font-mono tabular-nums focus:border-orange-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Desconto Padrão (%)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={defaultDiscountPercent}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) =>
                      setDefaultDiscountPercent(sanitizeDecimalInputDraft(e.target.value))
                    }
                    placeholder="0"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-white font-mono tabular-nums focus:border-orange-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Referência do Lote (Opcional)
                  </label>
                  <input
                    type="text"
                    value={batchLabel}
                    disabled={isAppendMode}
                    onChange={(e) => setBatchLabel(e.target.value)}
                    placeholder="Ex: Manutenção Preventiva Frota"
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none disabled:opacity-65"
                  />
                </div>
              </div>
            )}
          </section>

          <hr className="border-slate-800" />

          {/* 3. Seleção Rápida da Frota Cadastrada (quando houver) */}
          {activeCustomerObj && activeCustomerObj.fleet.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-orange-400" />
                  <span>Frota Cadastrada de {activeCustomerObj.name}</span>
                  <span className="text-slate-400 font-normal">
                    · Marque os veículos que entram neste orçamento
                  </span>
                </span>
                <button
                  type="button"
                  onClick={handleSelectAllFleet}
                  className="text-xs text-orange-400 hover:text-orange-300 font-medium cursor-pointer"
                >
                  Selecionar toda a frota ({activeCustomerObj.fleet.length})
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {activeCustomerObj.fleet.map((fv) => {
                  const checked = isFleetVehicleSelected(fv.id);
                  return (
                    <button
                      key={fv.id}
                      type="button"
                      onClick={() => handleToggleFleetVehicle(fv)}
                      className={`px-3 py-2 rounded-lg border text-left transition-colors flex items-start gap-2.5 cursor-pointer ${
                        checked
                          ? 'bg-orange-500/15 border-orange-500/60 text-white'
                          : 'bg-[#0B0F17] border-slate-800 hover:border-slate-700 text-slate-300'
                      }`}
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                          checked
                            ? 'bg-orange-500 border-orange-500 text-slate-950'
                            : 'border-slate-600'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold truncate">
                          {fv.model}
                        </span>
                        <span className="block text-[11px] text-slate-400 truncate">
                          {formatFleetVehicleSummary(fv)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* 4. Abas dos Veículos do Atendimento */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {vehicles.map((v, idx) => {
                  const isActive = idx === safeActiveIdx;
                  const platePart = v.licensePlate.trim()
                    ? ` · ${v.licensePlate.trim().toUpperCase()}`
                    : '';
                  const label = v.model.trim()
                    ? `V${idx + 1} · ${v.model.trim()}${platePart}`
                    : v.licensePlate.trim()
                      ? `V${idx + 1}${platePart}`
                      : `Veículo ${idx + 1}`;
                  return (
                    <button
                      key={v.draftId}
                      type="button"
                      onClick={() => setActiveVehicleIdx(idx)}
                      data-testid={`manual-batch-vehicle-tab-${idx}`}
                      className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-2 cursor-pointer max-w-[260px] ${
                        isActive
                          ? 'bg-orange-500 text-slate-950'
                          : 'bg-[#0B0F17] border border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                      }`}
                    >
                      <span className="truncate">{label}</span>
                      <span
                        className={`font-mono text-[11px] ${
                          isActive ? 'text-slate-900' : 'text-slate-500'
                        }`}
                      >
                        ({v.items.length})
                      </span>
                    </button>
                  );
                })}

                <button
                  type="button"
                  data-testid="manual-batch-add-vehicle-btn"
                  onClick={handleAddBlankVehicle}
                  className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-orange-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar outro veículo</span>
                </button>
              </div>

              {vehicles.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleRemoveVehicle(safeActiveIdx)}
                  className="px-2.5 py-1.5 rounded-lg text-xs text-rose-400 hover:text-rose-300 hover:bg-rose-950/40 inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remover Veículo {safeActiveIdx + 1}</span>
                </button>
              )}
            </div>

            {/* Atalho rápido: Adicionar próximo veículo deste cliente pela Placa (sem duplicar) */}
            {customers.length > 0 && (
              <div className="rounded-lg border border-slate-800 bg-[#0B0F17]/60 px-3 py-2.5">
                <VehiclePlateLookupInput
                  customers={customers}
                  filterCustomerId={selectedCustomerId || undefined}
                  clearAfterSelect
                  compact
                  testId="manual-add-vehicle-by-plate-input"
                  placeholder={
                    activeCustomerObj
                      ? `Adicionar outro veículo de ${activeCustomerObj.name} pela placa (sem duplicar)...`
                      : 'Adicionar veículo pela placa cadastrada...'
                  }
                  onMatchSelected={(match) => applyMatchedVehicleToQuote(match)}
                  onForeignPlateDetected={(match) =>
                    applyMatchedVehicleToQuote(match)
                  }
                  onPlateNotFound={handleAddUnregisteredPlateVehicle}
                />
              </div>
            )}

            {/* Ficha Técnica do Veículo Ativo (Placa + Modelo + Motor + Ano sempre visíveis) */}
            {activeVehicle && (
              <div className="p-3.5 sm:p-4 rounded-xl bg-[#0B0F17] border border-slate-800 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-orange-300 mb-1">
                      Placa (puxa automático)
                    </label>
                    <input
                      type="text"
                      data-testid="manual-vehicle-plate-input"
                      value={activeVehicle.licensePlate}
                      onChange={(e) =>
                        handleActiveVehiclePlateInputChange(e.target.value)
                      }
                      placeholder="ABC1D23"
                      className="w-full px-3 py-2.5 rounded-lg bg-[#111827] border border-orange-500/40 focus:border-orange-500 text-xs text-white placeholder:text-slate-500 outline-none font-mono uppercase"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Veículo / Máquina (Modelo) *
                    </label>
                    <input
                      ref={vehicleModelInputRef}
                      type="text"
                      data-testid="manual-vehicle-model-input"
                      value={activeVehicle.model}
                      onChange={(e) => updateActiveVehicle({ model: e.target.value })}
                      placeholder="Ex: Scania R450, Hilux, JCB 3CX"
                      className="w-full px-3 py-2.5 rounded-lg bg-[#111827] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-300 mb-1">
                      Motor / Versão
                    </label>
                    <input
                      type="text"
                      data-testid="manual-vehicle-engine-input"
                      value={activeVehicle.engine}
                      onChange={(e) => updateActiveVehicle({ engine: e.target.value })}
                      placeholder="Ex: DC13 450cv, 2.8 Diesel"
                      className="w-full px-3 py-2.5 rounded-lg bg-[#111827] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Ano
                    </label>
                    <input
                      type="text"
                      value={activeVehicle.year}
                      onChange={(e) => updateActiveVehicle({ year: e.target.value })}
                      placeholder="2021"
                      className="w-full px-3 py-2.5 rounded-lg bg-[#111827] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none font-mono"
                    />
                  </div>
                </div>

                {/* Dados opcionais do veículo em 1 clique */}
                <div className="rounded-lg border border-slate-800/80 bg-[#111827]/50 px-3 py-2 space-y-3">
                  <button
                    type="button"
                    data-testid="manual-toggle-vehicle-extra-btn"
                    onClick={() => setShowVehicleExtraFields((prev) => !prev)}
                    className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                      <span className="font-medium text-slate-300 shrink-0">
                        Chassi, Obs. e Condições deste veículo
                      </span>
                      {!showVehicleExtraFields && activeVehicleExtraSummary && (
                        <span className="text-orange-300 font-mono truncate">
                          · {activeVehicleExtraSummary}
                        </span>
                      )}
                    </div>
                    {showVehicleExtraFields ? (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {showVehicleExtraFields && (
                    <div className="space-y-3 pt-2 border-t border-slate-800">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">
                          Chassi / Número de Série
                        </label>
                        <input
                          type="text"
                          value={activeVehicle.chassis}
                          onChange={(e) =>
                            updateActiveVehicle({ chassis: e.target.value.toUpperCase() })
                          }
                          placeholder="Opcional — aparece no cabeçalho do PDF"
                          className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 outline-none font-mono uppercase"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Observações específicas deste veículo (opcional)
                        </label>
                        <input
                          type="text"
                          value={activeVehicle.rawNotes}
                          onChange={(e) =>
                            updateActiveVehicle({ rawNotes: e.target.value })
                          }
                          placeholder="Ex: Urgente — máquina parada em obra / Verificar amostra da mangueira"
                          className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white placeholder:text-slate-500 outline-none focus:border-orange-500"
                        />
                      </div>

                      <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
                        <input
                          type="checkbox"
                          checked={activeVehicle.overrideTerms}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            updateActiveVehicle({
                              overrideTerms: checked,
                              ...(checked && !activeVehicle.paymentTerms
                                ? {
                                    paymentTerms: defaultPaymentTerms,
                                    deliveryLeadTime: defaultDeliveryLeadTime,
                                    freightCost: defaultFreightCost,
                                    discountPercent: defaultDiscountPercent,
                                    validityDate: defaultValidityDate,
                                  }
                                : {}),
                            });
                          }}
                          className="rounded border-slate-600 accent-orange-500"
                        />
                        <span>
                          Personalizar pagamento, prazo ou frete só para este veículo
                        </span>
                      </label>

                      {activeVehicle.overrideTerms && (
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-800">
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] text-slate-400 mb-1">
                              Pagamento (só este veículo)
                            </label>
                            <input
                              type="text"
                              value={activeVehicle.paymentTerms}
                              onChange={(e) =>
                                updateActiveVehicle({ paymentTerms: e.target.value })
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white outline-none focus:border-orange-500"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">
                              Prazo de Entrega
                            </label>
                            <DeliveryLeadTimeSelect
                              dataTestId="batch-vehicle-leadtime-select"
                              size="xs"
                              value={activeVehicle.deliveryLeadTime}
                              onChange={(nextValue) =>
                                updateActiveVehicle({
                                  deliveryLeadTime: nextValue,
                                })
                              }
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[11px] text-slate-400 mb-1">
                                Frete (R$)
                              </label>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={activeVehicle.freightCost}
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) =>
                                  updateActiveVehicle({
                                    freightCost: sanitizeDecimalInputDraft(e.target.value),
                                  })
                                }
                                placeholder="0,00"
                                className="w-full px-2 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white font-mono outline-none focus:border-orange-500"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400 mb-1">
                                Desc. (%)
                              </label>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={activeVehicle.discountPercent}
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) =>
                                  updateActiveVehicle({
                                    discountPercent: sanitizeDecimalInputDraft(e.target.value),
                                  })
                                }
                                placeholder="0"
                                className="w-full px-2 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white font-mono outline-none focus:border-orange-500"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Busca Unificada de Peças & Serviços */}
                <div className="pt-2 border-t border-slate-800 space-y-3">
                  <div className="text-xs font-semibold text-slate-200">
                    Peças e Serviços do Veículo {safeActiveIdx + 1}
                  </div>

                  <UnifiedCatalogSmartSearch
                    products={catalogProducts}
                    services={catalogServices}
                    onAddProduct={handleAddCatalogProduct}
                    onAddService={handleAddCatalogService}
                  />

                  {/* Adicionar item avulso */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end pt-1">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Tipo Avulso
                      </label>
                      <select
                        value={adhocType}
                        onChange={(e) =>
                          setAdhocType(e.target.value as 'part' | 'service')
                        }
                        className="w-full px-2.5 py-2 rounded-lg bg-[#111827] border border-slate-700 text-xs text-white outline-none focus:border-orange-500"
                      >
                        <option value="part">Peça</option>
                        <option value="service">Serviço</option>
                      </select>
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Descrição da Peça ou Serviço Avulso
                      </label>
                      <input
                        ref={adhocNameInputRef}
                        type="text"
                        data-testid="manual-adhoc-item-name"
                        value={adhocName}
                        onChange={(e) => setAdhocName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddAdhocItem();
                          }
                        }}
                        placeholder="Ex: Mangueira alta pressão 1/2 ou Mão de obra troca"
                        className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-700 text-xs text-white placeholder:text-slate-500 outline-none focus:border-orange-500"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Qtd.
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={adhocQty}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) =>
                          setAdhocQty(sanitizeDecimalInputDraft(e.target.value))
                        }
                        placeholder="1"
                        title="Digite qualquer quantidade (ex.: 30, 100 ou 1,5)"
                        className="w-full px-2.5 py-2 rounded-lg bg-[#111827] border border-slate-700 text-xs text-white font-mono outline-none focus:border-orange-500"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Unit. (R$)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={adhocPrice}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) =>
                          setAdhocPrice(sanitizeDecimalInputDraft(e.target.value))
                        }
                        placeholder="0,00"
                        className="w-full px-2.5 py-2 rounded-lg bg-[#111827] border border-slate-700 text-xs text-white font-mono outline-none focus:border-orange-500"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <button
                        type="button"
                        data-testid="manual-add-adhoc-item-btn"
                        onClick={handleAddAdhocItem}
                        disabled={!adhocName.trim()}
                        className="w-full h-[34px] px-2.5 rounded-lg bg-slate-800 hover:bg-orange-500 hover:text-slate-950 disabled:opacity-40 text-slate-100 text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer"
                        title="Adicionar item avulso na lista"
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span>Incluir</span>
                      </button>
                    </div>
                  </div>

                  {/* Lista de itens do veículo ativo */}
                  {activeVehicle.items.length === 0 ? (
                    <div className="py-5 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                      Nenhum item lançado neste veículo ainda. Busque no catálogo acima ou adicione um item avulso.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg overflow-hidden">
                      {activeVehicle.items.map((item) => {
                        const lineId = item.lineId || item.sku;
                        const isService = item.itemType === 'service';
                        return (
                          <div
                            key={lineId}
                            className="px-3 py-2.5 bg-[#111827]/70 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 text-xs font-medium text-white">
                                {isService ? (
                                  <Wrench className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                ) : (
                                  <Package className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                                )}
                                <span className="truncate">{item.name}</span>
                              </div>
                              <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                                {item.sku} · {isService ? 'Serviço' : 'Peça'}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <div className="inline-flex items-center border border-slate-700 rounded-md overflow-hidden bg-[#0B0F17]">
                                <button
                                  type="button"
                                  disabled={item.quantity <= 1}
                                  onClick={() =>
                                    handleUpdateVehicleItem(lineId, {
                                      quantity: roundQuantity(
                                        Math.max(MIN_LINE_QUANTITY, item.quantity - 1),
                                        4
                                      ),
                                    })
                                  }
                                  className="px-2 py-1.5 text-slate-300 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                                  aria-label="Diminuir quantidade"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <DecimalNumericInput
                                  data-testid={`batch-item-qty-${item.sku}`}
                                  aria-label={`Quantidade de ${item.name}`}
                                  title="Digite qualquer quantidade (ex.: 30, 100 ou 1,5)"
                                  value={item.quantity}
                                  min={MIN_LINE_QUANTITY}
                                  maxDecimals={4}
                                  emptyFallback={1}
                                  onValueChange={(nextQty) =>
                                    handleUpdateVehicleItem(lineId, {
                                      quantity: nextQty,
                                    })
                                  }
                                  className="w-16 px-1.5 py-1 text-xs font-mono tabular-nums text-center text-white bg-[#0B0F17] border-x border-slate-700 focus:bg-[#111827] outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateVehicleItem(lineId, {
                                      quantity: roundQuantity(item.quantity + 1, 4),
                                    })
                                  }
                                  className="px-2 py-1.5 text-slate-300 hover:bg-slate-800 cursor-pointer"
                                  aria-label="Aumentar quantidade"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>

                              <DecimalNumericInput
                                data-testid={`batch-item-price-${item.sku}`}
                                value={item.unitPrice ?? 0}
                                min={0}
                                maxDecimals={2}
                                fixedDecimals={2}
                                blankWhenZero
                                placeholder="0,00"
                                onValueChange={(nextPrice) =>
                                  handleUpdateVehicleItem(lineId, {
                                    unitPrice: nextPrice,
                                  })
                                }
                                aria-label={`Preço unitário de ${item.name}`}
                                className="w-24 px-2 py-1 rounded-md bg-[#0B0F17] border border-slate-700 text-xs font-mono tabular-nums text-right text-white placeholder:text-slate-500 outline-none focus:border-orange-500"
                              />

                              <span className="w-24 text-right text-xs font-mono tabular-nums font-semibold text-emerald-400">
                                {formatCurrencyBRL(
                                  Math.round(
                                    Math.round((item.unitPrice ?? 0) * 100) *
                                      item.quantity
                                  ) / 100
                                )}
                              </span>

                              <button
                                type="button"
                                onClick={() => handleRemoveVehicleItem(lineId)}
                                className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-rose-950/40 cursor-pointer"
                                aria-label="Remover item"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Copiar itens para outros veículos do lote */}
                  {vehicles.length > 1 && activeVehicle.items.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-slate-400">
                          Replicar itens deste veículo:
                        </span>
                        <select
                          value={copyTargetDraftId}
                          onChange={(e) => setCopyTargetDraftId(e.target.value)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#111827] border border-slate-700 text-xs text-slate-200 outline-none"
                        >
                          <option value="ALL_OTHERS">
                            Para todos os outros veículos ({vehicles.length - 1})
                          </option>
                          {vehicles.map((v, idx) =>
                            idx === safeActiveIdx ? null : (
                              <option key={v.draftId} value={v.draftId}>
                                V{idx + 1} · {v.model.trim() || `Veículo ${idx + 1}`}
                              </option>
                            )
                          )}
                        </select>
                        <button
                          type="button"
                          onClick={handleCopyItemsToOtherVehicles}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5 text-orange-400" />
                          <span>Copiar itens</span>
                        </button>
                      </div>
                      {copyFeedback && (
                        <span className="text-xs text-emerald-400 font-medium">
                          {copyFeedback}
                        </span>
                      )}
                    </div>
                  )}

                </div>
              </div>
            )}
          </section>
        </div>

        {/* Rodapé fixo com alerta sempre visível, resumo consolidado e botões */}
        <div
          data-testid="manual-batch-sticky-footer"
          className="shrink-0 px-4 sm:px-5 py-3 border-t border-slate-800 bg-[#0B0F17]/95 backdrop-blur-md space-y-2.5"
        >
          {formError && (
            <div
              role="alert"
              data-testid="manual-batch-footer-error"
              className="px-3.5 py-2 rounded-lg bg-rose-950/80 border border-rose-500/50 text-xs text-rose-100 flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{formError}</span>
              </div>
              <button
                type="button"
                onClick={() => setFormError('')}
                aria-label="Dispensar aviso"
                className="text-rose-300 hover:text-white p-0.5 shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="text-xs text-slate-400 flex flex-wrap items-center justify-between sm:justify-start gap-2">
              <div className="flex items-center gap-2">
                <span>
                  <strong className="text-white font-mono tabular-nums">
                    {vehicles.length}
                  </strong>{' '}
                  {vehicles.length === 1 ? 'veículo' : 'veículos'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  <strong className="text-white font-mono tabular-nums">
                    {vehicles.reduce((acc, v) => acc + v.items.length, 0)}
                  </strong>{' '}
                  {vehicles.reduce((acc, v) => acc + v.items.length, 0) === 1
                    ? 'item'
                    : 'itens'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="hidden sm:inline" aria-hidden="true">
                  ·
                </span>
                <span>Total:</span>
                <strong className="text-emerald-400 font-mono tabular-nums text-sm">
                  {formatCurrencyBRL(batchEstimatedTotal)}
                </strong>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
              >
                Cancelar
              </button>

              <button
                type="button"
                data-testid="manual-batch-save-and-price-btn"
                onClick={() => void handleSubmit(true)}
                disabled={isSubmitting}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-orange-500/40 text-xs font-semibold text-orange-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Salvar e Precificar</span>
              </button>

              <button
                type="button"
                data-testid="manual-batch-submit-btn"
                onClick={() => void handleSubmit(false)}
                disabled={isSubmitting}
                className="flex-1 sm:flex-initial justify-center px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {isAppendMode
                    ? `Adicionar (${vehicles.length})`
                    : vehicles.length > 1
                      ? `Criar Lote (${vehicles.length})`
                      : 'Criar Orçamento'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
