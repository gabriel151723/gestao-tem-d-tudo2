import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  ExternalLink,
  FileCheck2,
  FileText,
  History,
  Loader2,
  Plus,
  Save,
  Search,
  ShoppingCart,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  formatCurrencyBRL,
  MIN_LINE_QUANTITY,
  type Order,
  type Product,
} from '../erp/erpLogic';
import {
  parseBrazilianDecimalInput,
  parseFlexibleQuantity,
  sanitizeDecimalInputDraft,
} from '../erp/numericInputUtils';
import type { CompanyProfile, ServiceItem } from '../erp/serviceCatalog';
import {
  findCustomerVehicleByPlate,
  isCompleteBrazilLicensePlate,
  type CustomerItem,
  type CustomerType,
  type PlateVehicleMatch,
} from '../erp/customerSupplierRegistrations';
import { formatIsoDateBr, getTodayIsoDate } from '../erp/financialModule';
import { normalizeRegistrationDocId } from '../erp/auxiliaryRegistrations';
import {
  SERVICE_ORDER_STATUS_LABELS,
  SERVICE_ORDER_STATUS_ORDER,
  calculateServiceOrderFinancials,
  enrichServiceOrderDetails,
  generateNextOsNumber,
  isOpenWorkshopStatus,
  validateServiceOrderDraft,
  type ServiceOrderLine,
  type ServiceOrderRecord,
  type ServiceOrderStatus,
} from '../erp/serviceOrderModule';
import { generateServiceOrderPdf } from '../erp/serviceOrderPdfGenerator';
import { DecimalNumericInput } from './DecimalNumericInput';
import { UnifiedCatalogSmartSearch } from './UnifiedCatalogSmartSearch';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import { FiscalEmissionModal } from './FiscalEmissionModal';
import { VehiclePlateLookupInput } from './VehiclePlateLookupInput';
import { VehicleDossierPanel } from './VehicleDossierPanel';
import {
  buildVehicleDossiers,
  loadVehicleRevisionReminders,
  type VehicleDossierSummary,
} from '../erp/vehicleDossierModule';

export interface ServiceOrdersViewProps {
  serviceOrders: ServiceOrderRecord[];
  orders?: Order[];
  customers: CustomerItem[];
  products: Product[];
  services: ServiceItem[];
  companyProfile: CompanyProfile;
  onSaveServiceOrder: (os: ServiceOrderRecord) => Promise<void>;
  onUpdateServiceOrderStatus: (
    os: ServiceOrderRecord,
    nextStatus: ServiceOrderStatus
  ) => Promise<void>;
  onDeleteServiceOrder: (osId: string) => Promise<void>;
  onCreateOrderFromServiceOrder: (
    os: ServiceOrderRecord
  ) => Promise<string | null>;
  onOpenOrdersTab: (linkedOrderId?: string) => void;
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
  initialDossierPlate?: string | null;
  onClearInitialDossierPlate?: () => void;
  onOpenNewQuoteForPlate?: (plate: string) => void;
}

type WorkshopSubTab = 'orders' | 'dossier';
type WorkshopFilter = 'all' | 'open' | 'pronta' | 'entregue' | 'cancelada';

interface OsFormState {
  id: string;
  osNumber: string;
  status: ServiceOrderStatus;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerDocument: string;
  customerContact: string;
  customerAddress: string;
  customerNeighborhood: string;
  customerZipCode: string;
  cityState: string;
  vehicleModel: string;
  vehicleEngine: string;
  vehiclePlate: string;
  vehicleChassis: string;
  vehicleYear: string;
  vehicleMileage: string;
  mechanicName: string;
  reportedDefect: string;
  technicalDiagnosis: string;
  warrantyDays: string;
  entryDate: string;
  promisedDate: string;
  completedDate: string;
  items: ServiceOrderLine[];
  discountValue: string;
  notes: string;
  linkedOrderId?: string;
  createdAt?: string;
}

const STATUS_TEXT_CLASS: Record<ServiceOrderStatus, string> = {
  aberta: 'text-cyan-300',
  diagnostico: 'text-amber-300',
  aguardando_aprovacao: 'text-orange-400',
  em_execucao: 'text-blue-300',
  pronta: 'text-emerald-400',
  entregue: 'text-slate-400',
  cancelada: 'text-rose-400',
};

export const ServiceOrdersView: React.FC<ServiceOrdersViewProps> = ({
  serviceOrders,
  orders = [],
  customers,
  products,
  services,
  companyProfile,
  onSaveServiceOrder,
  onUpdateServiceOrderStatus,
  onDeleteServiceOrder,
  onCreateOrderFromServiceOrder,
  onOpenOrdersTab,
  onQuickSaveCustomer,
  initialDossierPlate = null,
  onClearInitialDossierPlate,
  onOpenNewQuoteForPlate,
}) => {
  const [workshopSubTab, setWorkshopSubTab] = useState<WorkshopSubTab>(() =>
    initialDossierPlate ? 'dossier' : 'orders'
  );
  const [localDossierPlate, setLocalDossierPlate] = useState<string | null>(
    initialDossierPlate
  );
  const [filterTab, setFilterTab] = useState<WorkshopFilter>('open');
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [form, setForm] = useState<OsFormState | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [plateLookupFeedback, setPlateLookupFeedback] = useState<{
    type: 'success' | 'info';
    message: string;
  } | null>(null);
  const [isSavingOsCustomer, setIsSavingOsCustomer] = useState(false);
  const [osCustomerSaveFeedback, setOsCustomerSaveFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [convertingOsId, setConvertingOsId] = useState<string | null>(null);
  const [fiscalModalOs, setFiscalModalOs] = useState<ServiceOrderRecord | null>(
    null
  );
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [manualType, setManualType] = useState<'part' | 'service'>('part');
  const [manualDesc, setManualDesc] = useState('');
  const [manualQty, setManualQty] = useState('1');
  const [manualPrice, setManualPrice] = useState('');

  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isModalOpen,
    onClose: () => {
      if (!isSaving) setIsModalOpen(false);
    },
    disableEscape: isSaving,
  });

  useEffect(() => {
    if (initialDossierPlate) {
      setLocalDossierPlate(initialDossierPlate);
      setWorkshopSubTab('dossier');
    }
  }, [initialDossierPlate]);

  const dossierSummaryStats = useMemo(() => {
    const reminders = loadVehicleRevisionReminders();
    const { metrics } = buildVehicleDossiers({
      customers,
      serviceOrders,
      orders,
      revisionReminders: reminders,
      companyName: companyProfile.companyName,
    });
    return {
      totalVehicles: metrics.totalVehicles,
      alertCount:
        metrics.revisionsOverdueCount + metrics.revisionsDueSoonCount,
    };
  }, [customers, serviceOrders, orders, companyProfile.companyName, workshopSubTab]);

  const openPlateInDossier = (plate: string) => {
    const clean = plate.trim();
    if (!clean) return;
    setLocalDossierPlate(clean);
    setWorkshopSubTab('dossier');
  };

  const showTempFeedback = (
    message: string,
    type: 'success' | 'error' = 'success'
  ) => {
    setFeedback({ type, message });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, type === 'error' ? 6500 : 4500);
  };

  const kpis = useMemo(() => {
    let openCount = 0;
    let readyCount = 0;
    let deliveredCount = 0;
    let openValue = 0;

    for (const os of serviceOrders) {
      if (os.status === 'entregue') {
        deliveredCount += 1;
      } else if (os.status !== 'cancelada') {
        openCount += 1;
        if (os.status === 'pronta') readyCount += 1;
        openValue += calculateServiceOrderFinancials(
          os.items,
          os.discountValue || 0
        ).total;
      }
    }
    return { openCount, readyCount, deliveredCount, openValue };
  }, [serviceOrders]);

  const filteredOrders = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return serviceOrders
      .filter((os) => {
        if (filterTab === 'open' && !isOpenWorkshopStatus(os.status)) {
          return false;
        }
        if (filterTab === 'pronta' && os.status !== 'pronta') return false;
        if (filterTab === 'entregue' && os.status !== 'entregue') return false;
        if (filterTab === 'cancelada' && os.status !== 'cancelada') return false;
        if (!q) return true;
        return (
          os.osNumber.toLowerCase().includes(q) ||
          os.customerName.toLowerCase().includes(q) ||
          os.vehicleModel.toLowerCase().includes(q) ||
          (os.vehiclePlate || '').toLowerCase().includes(q) ||
          (os.mechanicName || '').toLowerCase().includes(q) ||
          os.reportedDefect.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [serviceOrders, filterTab, searchTerm]);

  const selectedCustomerObj = useMemo(() => {
    if (!form?.customerId) return null;
    return customers.find((c) => c.id === form.customerId) || null;
  }, [form?.customerId, customers]);

  const openNewOsModal = (prefillDossier?: VehicleDossierSummary) => {
    const nextNumber = generateNextOsNumber(serviceOrders);
    const matchedCustomer = prefillDossier?.customerId
      ? customers.find((c) => c.id === prefillDossier.customerId) || null
      : null;

    setForm({
      id: '',
      osNumber: nextNumber,
      status: 'aberta',
      customerId: matchedCustomer?.id || prefillDossier?.customerId || '',
      customerName:
        matchedCustomer?.name ||
        (prefillDossier?.customerName &&
        prefillDossier.customerName !== 'Cliente não vinculado'
          ? prefillDossier.customerName
          : ''),
      customerPhone:
        matchedCustomer?.phone || prefillDossier?.customerPhone || '',
      customerDocument:
        matchedCustomer?.document || prefillDossier?.customerDocument || '',
      customerContact: matchedCustomer?.contactName || '',
      customerAddress: matchedCustomer?.address || '',
      customerNeighborhood: matchedCustomer?.neighborhood || '',
      customerZipCode: matchedCustomer?.zipCode || '',
      cityState:
        matchedCustomer?.cityState || prefillDossier?.customerCityState || '',
      vehicleModel:
        prefillDossier?.vehicleModel &&
        prefillDossier.vehicleModel !== 'Veículo sem modelo'
          ? prefillDossier.vehicleModel
          : '',
      vehicleEngine: prefillDossier?.vehicleEngine || '',
      vehiclePlate: prefillDossier?.plateDisplay || '',
      vehicleChassis: prefillDossier?.vehicleChassis || '',
      vehicleYear: prefillDossier?.vehicleYear || '',
      vehicleMileage: prefillDossier?.lastMileage
        ? `${prefillDossier.lastMileage.toLocaleString('pt-BR')} km`
        : '',
      mechanicName: '',
      reportedDefect: '',
      technicalDiagnosis: '',
      warrantyDays: '90',
      entryDate: getTodayIsoDate(),
      promisedDate: '',
      completedDate: '',
      items: [],
      discountValue: '0',
      notes: '',
    });
    setFormErrors({});
    setPlateLookupFeedback(
      prefillDossier
        ? {
            type: 'success',
            message: `Dados da placa ${prefillDossier.plateDisplay} (${prefillDossier.vehicleModel}) pré-preenchidos a partir do Prontuário.`,
          }
        : null
    );
    setOsCustomerSaveFeedback(null);
    setManualDesc('');
    setManualPrice('');
    setManualQty('1');
    setIsModalOpen(true);
  };

  const openEditOsModal = (rawOs: ServiceOrderRecord) => {
    const os = enrichServiceOrderDetails(rawOs, customers, orders);
    setForm({
      id: os.id,
      osNumber: os.osNumber,
      status: os.status,
      customerId: os.customerId || '',
      customerName: os.customerName,
      customerPhone: os.customerPhone || '',
      customerDocument: os.customerDocument || '',
      customerContact: os.customerContact || '',
      customerAddress: os.customerAddress || '',
      customerNeighborhood: os.customerNeighborhood || '',
      customerZipCode: os.customerZipCode || '',
      cityState: os.cityState || '',
      vehicleModel: os.vehicleModel,
      vehicleEngine: os.vehicleEngine || '',
      vehiclePlate: os.vehiclePlate || '',
      vehicleChassis: os.vehicleChassis || '',
      vehicleYear: os.vehicleYear || '',
      vehicleMileage: os.vehicleMileage || '',
      mechanicName: os.mechanicName || '',
      reportedDefect: os.reportedDefect,
      technicalDiagnosis: os.technicalDiagnosis || '',
      warrantyDays: String(os.warrantyDays ?? 90),
      entryDate: os.entryDate,
      promisedDate: os.promisedDate || '',
      completedDate: os.completedDate || '',
      items: os.items.map((it) => ({ ...it })),
      discountValue: String(os.discountValue || 0),
      notes: os.notes || '',
      linkedOrderId: os.linkedOrderId,
      createdAt: os.createdAt,
    });
    setFormErrors({});
    setPlateLookupFeedback(null);
    setOsCustomerSaveFeedback(null);
    setIsModalOpen(true);
  };

  const handleApplyPlateMatchToOs = (match: PlateVehicleMatch) => {
    setForm((prev) => {
      if (!prev) return prev;
      const { customer, vehicle } = match;
      return {
        ...prev,
        customerId: customer.id,
        customerName: customer.name,
        customerPhone: customer.phone || '',
        customerDocument: customer.document || '',
        customerContact: customer.contactName || '',
        customerAddress: customer.address || '',
        customerNeighborhood: customer.neighborhood || '',
        customerZipCode: customer.zipCode || '',
        cityState: customer.cityState || '',
        vehicleModel: vehicle.model,
        vehicleEngine: vehicle.engine || '',
        vehiclePlate: (vehicle.licensePlate || match.normalizedPlate).toUpperCase(),
        vehicleChassis: vehicle.chassis || '',
        vehicleYear: vehicle.year || '',
      };
    });
    setOsCustomerSaveFeedback(null);
    setPlateLookupFeedback({
      type: 'success',
      message: `Placa ${match.vehicle.licensePlate || match.normalizedPlate} reconhecida · ${match.customer.name} (${match.vehicle.model}).`,
    });
  };

  const handleOsVehiclePlateInputChange = (rawValue: string) => {
    const upper = rawValue.toUpperCase();
    setForm((prev) => (prev ? { ...prev, vehiclePlate: upper } : prev));
    if (isCompleteBrazilLicensePlate(upper)) {
      const match = findCustomerVehicleByPlate(customers, upper, {
        preferredCustomerId: form?.customerId || undefined,
      });
      if (match) {
        handleApplyPlateMatchToOs(match);
      } else {
        setPlateLookupFeedback({
          type: 'info',
          message: `Placa ${upper.replace(/[^A-Z0-9]/g, '')} ainda não está no cadastro de Clientes. Preencha e clique em "Salvar no Cadastro".`,
        });
      }
    }
  };

  const handleSaveCustomerFromOs = async () => {
    if (!onQuickSaveCustomer || !form) return;
    if (!form.customerName.trim()) {
      setOsCustomerSaveFeedback({
        type: 'error',
        message: 'Informe ao menos o Nome do Cliente antes de salvar no cadastro.',
      });
      return;
    }
    setIsSavingOsCustomer(true);
    setOsCustomerSaveFeedback(null);
    try {
      const res = await onQuickSaveCustomer({
        selectedCustomerId: form.customerId || undefined,
        name: form.customerName.trim(),
        document: form.customerDocument.trim() || undefined,
        phone: form.customerPhone.trim() || undefined,
        contactName: form.customerContact.trim() || undefined,
        zipCode: form.customerZipCode.trim() || undefined,
        address: form.customerAddress.trim() || undefined,
        neighborhood: form.customerNeighborhood.trim() || undefined,
        cityState: form.cityState.trim() || undefined,
        vehicle: form.vehicleModel.trim()
          ? {
              model: form.vehicleModel.trim(),
              engine: form.vehicleEngine.trim() || undefined,
              year: form.vehicleYear.trim() || undefined,
              licensePlate: form.vehiclePlate.trim().toUpperCase() || undefined,
              chassis: form.vehicleChassis.trim().toUpperCase() || undefined,
            }
          : undefined,
      });
      if (res.ok && res.customer) {
        setForm((prev) =>
          prev ? { ...prev, customerId: res.customer!.id } : prev
        );
      }
      setOsCustomerSaveFeedback({
        type: res.ok ? 'success' : 'error',
        message: res.message,
      });
    } catch (err) {
      setOsCustomerSaveFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Erro ao salvar cliente e veículo no cadastro.',
      });
    } finally {
      setIsSavingOsCustomer(false);
    }
  };

  const handleSelectCustomer = (customerId: string) => {
    if (!form) return;
    if (!customerId) {
      setForm({ ...form, customerId: '' });
      return;
    }
    const cust = customers.find((c) => c.id === customerId);
    if (!cust) return;
    const firstVehicle = cust.fleet[0];
    setForm({
      ...form,
      customerId: cust.id,
      customerName: cust.name,
      customerPhone: cust.phone || form.customerPhone,
      customerDocument: cust.document || form.customerDocument,
      customerContact: cust.contactName || form.customerContact,
      customerAddress: cust.address || form.customerAddress,
      customerNeighborhood: cust.neighborhood || form.customerNeighborhood,
      customerZipCode: cust.zipCode || form.customerZipCode,
      cityState: cust.cityState || form.cityState,
      vehicleModel: form.vehicleModel || firstVehicle?.model || '',
      vehicleEngine: form.vehicleEngine || firstVehicle?.engine || '',
      vehiclePlate: form.vehiclePlate || firstVehicle?.licensePlate || '',
      vehicleChassis: form.vehicleChassis || firstVehicle?.chassis || '',
      vehicleYear: form.vehicleYear || firstVehicle?.year || '',
    });
  };

  const handleAddProductToOs = (product: Product, qty: number) => {
    setForm((prev) => {
      if (!prev) return prev;
      const existingIdx = prev.items.findIndex(
        (it) => it.itemType === 'part' && it.catalogProductId === product.id
      );
      if (existingIdx >= 0) {
        const nextItems = [...prev.items];
        nextItems[existingIdx] = {
          ...nextItems[existingIdx],
          quantity: nextItems[existingIdx].quantity + qty,
        };
        return { ...prev, items: nextItems };
      }
      const newLine: ServiceOrderLine = {
        id: `os-part-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        itemType: 'part',
        description: product.name,
        sku: product.sku,
        catalogProductId: product.id,
        brand: product.brand,
        quantity: qty,
        unitPrice:
          typeof product.referencePrice === 'number' && product.referencePrice > 0
            ? product.referencePrice
            : 0,
        unitCost:
          typeof product.costPrice === 'number' && product.costPrice > 0
            ? product.costPrice
            : undefined,
      };
      return { ...prev, items: [...prev.items, newLine] };
    });
  };

  const handleAddServiceToOs = (service: ServiceItem, qty: number) => {
    setForm((prev) => {
      if (!prev) return prev;
      const newLine: ServiceOrderLine = {
        id: `os-svc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        itemType: 'service',
        description: service.name,
        sku: service.code,
        serviceId: service.id,
        quantity: qty,
        unitPrice: service.defaultPrice || 0,
      };
      return { ...prev, items: [...prev.items, newLine] };
    });
  };

  const handleAddManualLine = () => {
    if (!form || !manualDesc.trim()) return;
    const qty = parseFlexibleQuantity(manualQty, 1);
    const parsedPrice = parseBrazilianDecimalInput(manualPrice);
    const price =
      parsedPrice !== null && parsedPrice >= 0
        ? Number(parsedPrice.toFixed(2))
        : 0;
    const newLine: ServiceOrderLine = {
      id: `os-man-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      itemType: manualType,
      description: manualDesc.trim(),
      quantity: qty,
      unitPrice: price,
    };
    setForm({ ...form, items: [...form.items, newLine] });
    setManualDesc('');
    setManualQty('1');
    setManualPrice('');
  };

  const handleUpdateLineNumericField = (
    lineId: string,
    field: 'quantity' | 'unitPrice',
    nextValue: number
  ) => {
    setForm((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((it) => {
          if (it.id !== lineId) return it;
          if (field === 'quantity') {
            return {
              ...it,
              quantity: parseFlexibleQuantity(nextValue, 1),
            };
          }
          return {
            ...it,
            unitPrice:
              Number.isFinite(nextValue) && nextValue >= 0
                ? Number(nextValue.toFixed(2))
                : 0,
          };
        }),
      };
    });
  };

  const handleRemoveLine = (lineId: string) => {
    setForm((prev) =>
      prev ? { ...prev, items: prev.items.filter((it) => it.id !== lineId) } : prev
    );
  };

  const formFinancials = useMemo(() => {
    if (!form) return null;
    return calculateServiceOrderFinancials(
      form.items,
      Number(String(form.discountValue).replace(',', '.')) || 0
    );
  }, [form]);

  const handleSubmitOs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const validation = validateServiceOrderDraft({
      customerName: form.customerName,
      vehicleModel: form.vehicleModel,
      reportedDefect: form.reportedDefect,
      entryDate: form.entryDate,
      warrantyDays: form.warrantyDays,
    });
    if (!validation.valid) {
      setFormErrors(validation.errors);
      return;
    }

    const nowIso = new Date().toISOString();
    const osId =
      form.id ||
      normalizeRegistrationDocId(
        `${form.osNumber}-${Date.now().toString(36).toUpperCase()}`,
        'OS'
      );

    const record: ServiceOrderRecord = {
      id: osId,
      osNumber: form.osNumber.trim() || generateNextOsNumber(serviceOrders),
      status: form.status,
      ...(form.customerId ? { customerId: form.customerId } : {}),
      customerName: form.customerName.trim(),
      ...(form.customerPhone.trim()
        ? { customerPhone: form.customerPhone.trim() }
        : {}),
      ...(form.customerDocument.trim()
        ? { customerDocument: form.customerDocument.trim() }
        : {}),
      ...(form.customerContact.trim()
        ? { customerContact: form.customerContact.trim() }
        : {}),
      ...(form.customerAddress.trim()
        ? { customerAddress: form.customerAddress.trim() }
        : {}),
      ...(form.customerNeighborhood.trim()
        ? { customerNeighborhood: form.customerNeighborhood.trim() }
        : {}),
      ...(form.customerZipCode.trim()
        ? { customerZipCode: form.customerZipCode.trim() }
        : {}),
      ...(form.cityState.trim() ? { cityState: form.cityState.trim() } : {}),
      vehicleModel: form.vehicleModel.trim(),
      ...(form.vehicleEngine.trim()
        ? { vehicleEngine: form.vehicleEngine.trim() }
        : {}),
      ...(form.vehiclePlate.trim()
        ? { vehiclePlate: form.vehiclePlate.trim().toUpperCase() }
        : {}),
      ...(form.vehicleChassis.trim()
        ? { vehicleChassis: form.vehicleChassis.trim().toUpperCase() }
        : {}),
      ...(form.vehicleYear.trim()
        ? { vehicleYear: form.vehicleYear.trim() }
        : {}),
      ...(form.vehicleMileage.trim()
        ? { vehicleMileage: form.vehicleMileage.trim() }
        : {}),
      ...(form.mechanicName.trim()
        ? { mechanicName: form.mechanicName.trim() }
        : {}),
      reportedDefect: form.reportedDefect.trim(),
      ...(form.technicalDiagnosis.trim()
        ? { technicalDiagnosis: form.technicalDiagnosis.trim() }
        : {}),
      warrantyDays: Math.max(0, Math.floor(Number(form.warrantyDays) || 0)),
      entryDate: form.entryDate,
      ...(form.promisedDate ? { promisedDate: form.promisedDate } : {}),
      ...(form.status === 'entregue'
        ? { completedDate: form.completedDate || getTodayIsoDate() }
        : form.completedDate
          ? { completedDate: form.completedDate }
          : {}),
      items: form.items,
      ...(Number(String(form.discountValue).replace(',', '.')) > 0
        ? {
            discountValue: Number(String(form.discountValue).replace(',', '.')),
          }
        : {}),
      ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
      ...(form.linkedOrderId ? { linkedOrderId: form.linkedOrderId } : {}),
      createdAt: form.createdAt || nowIso,
      updatedAt: nowIso,
    };

    setIsSaving(true);
    try {
      await onSaveServiceOrder(record);
      setIsModalOpen(false);
      showTempFeedback(
        form.id
          ? `Ordem de Serviço ${record.osNumber} atualizada.`
          : `Ordem de Serviço ${record.osNumber} aberta com sucesso.`
      );
    } catch (err) {
      setFormErrors({
        submit:
          err instanceof Error && err.message
            ? err.message
            : 'Falha ao salvar a Ordem de Serviço no banco de dados.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleConvertToOrder = async (os: ServiceOrderRecord) => {
    if (convertingOsId) return;
    setConvertingOsId(os.id);
    try {
      const createdId = await onCreateOrderFromServiceOrder(os);
      if (createdId) {
        showTempFeedback(
          `Pedido gerado a partir da ${os.osNumber} e vinculado ao ERP.`
        );
      } else {
        showTempFeedback(
          `Não foi possível gerar o pedido a partir da ${os.osNumber}.`,
          'error'
        );
      }
    } catch (err) {
      showTempFeedback(
        err instanceof Error && err.message
          ? err.message
          : `Erro ao gerar pedido a partir da ${os.osNumber}.`,
        'error'
      );
    } finally {
      setConvertingOsId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Cabeçalho */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white tracking-tight">
            Oficina, Ordens de Serviço &amp; Prontuário por Placa
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Acompanhe veículos da entrada à entrega, consulte histórico completo por placa, garantias automáticas e alertas de revisão preventiva.
          </p>
        </div>

        <button
          type="button"
          onClick={() => openNewOsModal()}
          className="px-4 py-2 rounded-lg text-xs font-bold bg-orange-500 hover:bg-orange-400 text-slate-950 inline-flex items-center gap-1.5 self-start lg:self-auto cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Nova Ordem de Serviço (OS)</span>
        </button>
      </div>

      {/* Sub-abas da Oficina */}
      <div
        className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#090D16] border border-slate-800"
        role="tablist"
        aria-label="Seções da oficina"
      >
        <button
          type="button"
          role="tab"
          aria-selected={workshopSubTab === 'orders'}
          data-testid="workshop-subtab-orders"
          onClick={() => setWorkshopSubTab('orders')}
          className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
            workshopSubTab === 'orders'
              ? 'bg-slate-800 text-white ring-1 ring-inset ring-slate-700/80'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/45'
          }`}
        >
          <Wrench
            className={`w-3.5 h-3.5 ${
              workshopSubTab === 'orders' ? 'text-orange-400' : 'text-slate-500'
            }`}
          />
          <span>Ordens de Serviço</span>
          <span className="font-mono text-[11px] tabular-nums text-slate-400">
            {serviceOrders.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={workshopSubTab === 'dossier'}
          data-testid="workshop-subtab-dossier"
          onClick={() => setWorkshopSubTab('dossier')}
          className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
            workshopSubTab === 'dossier'
              ? 'bg-slate-800 text-white ring-1 ring-inset ring-slate-700/80'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/45'
          }`}
        >
          <History
            className={`w-3.5 h-3.5 ${
              workshopSubTab === 'dossier' ? 'text-orange-400' : 'text-slate-500'
            }`}
          />
          <span>Prontuário por Placa &amp; Revisões</span>
          <span className="font-mono text-[11px] tabular-nums text-slate-400">
            {dossierSummaryStats.totalVehicles}
          </span>
          {dossierSummaryStats.alertCount > 0 && (
            <span className="font-mono text-[11px] font-bold text-amber-300 tabular-nums">
              · {dossierSummaryStats.alertCount} alerta(s)
            </span>
          )}
        </button>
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

      {workshopSubTab === 'dossier' ? (
        <VehicleDossierPanel
          customers={customers}
          serviceOrders={serviceOrders}
          orders={orders}
          companyProfile={companyProfile}
          initialPlate={localDossierPlate}
          onClearInitialPlate={() => {
            setLocalDossierPlate(null);
            onClearInitialDossierPlate?.();
          }}
          onOpenNewOsForVehicle={(dossier) => openNewOsModal(dossier)}
          onOpenNewQuoteForVehicle={
            onOpenNewQuoteForPlate
              ? (dossier) => onOpenNewQuoteForPlate(dossier.plateDisplay)
              : undefined
          }
        />
      ) : (
        <>
      {/* 4 KPIs da Oficina */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Veículos / Máquinas no Pátio
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
            {kpis.openCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            OS em atendimento ativo
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Prontas p/ Retirada
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
            {kpis.readyCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Aguardando cliente retirar
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Entregues / Concluídas
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-cyan-300 mt-1">
            {kpis.deliveredCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Histórico completo de manutenção
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Valor em OS Ativas
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-orange-400 mt-1">
            {formatCurrencyBRL(kpis.openValue)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Peças + mão de obra no pátio
          </div>
        </div>
      </div>

      {/* Filtros + Busca */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg self-start"
          role="tablist"
          aria-label="Filtrar ordens de serviço"
        >
          {(
            [
              { id: 'open', label: `No Pátio (${kpis.openCount})` },
              { id: 'pronta', label: `Prontas (${kpis.readyCount})` },
              { id: 'entregue', label: `Entregues (${kpis.deliveredCount})` },
              { id: 'all', label: `Todas (${serviceOrders.length})` },
              { id: 'cancelada', label: 'Canceladas' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={filterTab === t.id}
              onClick={() => setFilterTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                filterTab === t.id
                  ? 'bg-orange-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-80">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar OS, placa, cliente, veículo, mecânico..."
            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none"
          />
        </div>
      </div>

      {/* Lista de Ordens de Serviço */}
      {filteredOrders.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center space-y-2">
          <Wrench className="w-8 h-8 text-slate-600 mx-auto" />
          <p className="text-sm font-semibold text-slate-200">
            Nenhuma Ordem de Serviço encontrada neste filtro.
          </p>
          <p className="text-xs text-slate-400">
            Abra uma nova OS para registrar entrada de veículo/máquina, defeito relatado, peças e serviços executados.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredOrders.map((os) => {
            const fin = calculateServiceOrderFinancials(
              os.items,
              os.discountValue || 0
            );
            const partsCount = os.items.filter((i) => i.itemType === 'part').length;
            const servicesCount = os.items.filter(
              (i) => i.itemType === 'service'
            ).length;

            return (
              <div
                key={os.id}
                className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono">
                      <span className="font-bold text-orange-400">
                        {os.osNumber}
                      </span>
                      <span className="text-slate-600">&middot;</span>
                      <span
                        className={`font-semibold font-sans ${STATUS_TEXT_CLASS[os.status]}`}
                      >
                        {SERVICE_ORDER_STATUS_LABELS[os.status]}
                      </span>
                      <span className="text-slate-600">&middot;</span>
                      <span className="text-slate-400">
                        Entrada {formatIsoDateBr(os.entryDate)}
                      </span>
                      {os.promisedDate && (
                        <>
                          <span className="text-slate-600">&middot;</span>
                          <span className="text-slate-300">
                            Previsão {formatIsoDateBr(os.promisedDate)}
                          </span>
                        </>
                      )}
                      {os.mechanicName && (
                        <>
                          <span className="text-slate-600">&middot;</span>
                          <span className="text-slate-300 font-sans">
                            Mecânico: {os.mechanicName}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="text-sm font-bold text-white">
                      {os.vehicleModel}
                      {os.vehiclePlate ? (
                        <span className="font-mono text-orange-300 ml-2">
                          [{os.vehiclePlate}]
                        </span>
                      ) : null}
                      {os.vehicleYear ? (
                        <span className="text-slate-400 font-normal ml-2 text-xs">
                          {os.vehicleYear}
                        </span>
                      ) : null}
                    </div>

                    <div className="text-xs text-slate-300">
                      <span className="font-semibold text-slate-200">
                        {os.customerName}
                      </span>
                      {os.customerPhone && (
                        <span className="text-slate-400 font-mono ml-2">
                          · {os.customerPhone}
                        </span>
                      )}
                      {os.vehicleMileage && (
                        <span className="text-slate-400 font-mono ml-2">
                          · {os.vehicleMileage}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-400 pt-0.5">
                      <strong className="text-slate-300">Relato:</strong>{' '}
                      {os.reportedDefect}
                    </p>
                    {os.technicalDiagnosis && (
                      <p className="text-xs text-slate-400">
                        <strong className="text-slate-300">Diagnóstico:</strong>{' '}
                        {os.technicalDiagnosis}
                      </p>
                    )}
                  </div>

                  {/* Direita: Valor + Seletor rápido de fase */}
                  <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-2 shrink-0">
                    <div className="text-right">
                      <div className="text-base font-bold font-mono tabular-nums text-white">
                        {formatCurrencyBRL(fin.total)}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-400">
                        {partsCount} peça(s) · {servicesCount} serviço(s) · Garantia{' '}
                        {os.warrantyDays}d
                      </div>
                    </div>

                    <select
                      value={os.status}
                      onChange={async (e) => {
                        const nextStatus = e.target.value as ServiceOrderStatus;
                        try {
                          await onUpdateServiceOrderStatus(os, nextStatus);
                          showTempFeedback(
                            `Status da ${os.osNumber} alterado para ${SERVICE_ORDER_STATUS_LABELS[nextStatus]}.`
                          );
                        } catch (err) {
                          showTempFeedback(
                            err instanceof Error && err.message
                              ? err.message
                              : `Não foi possível atualizar o status da ${os.osNumber}.`,
                            'error'
                          );
                        }
                      }}
                      aria-label={`Alterar status da ${os.osNumber}`}
                      className="bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-orange-500"
                    >
                      {SERVICE_ORDER_STATUS_ORDER.map((st) => (
                        <option key={st} value={st}>
                          {SERVICE_ORDER_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Barra de Ações da OS */}
                <div className="pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        generateServiceOrderPdf(
                          enrichServiceOrderDetails(os, customers, orders),
                          companyProfile
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-orange-400" />
                      <span>Imprimir OS (PDF)</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`emit-nfse-os-btn-${os.id}`}
                      onClick={() =>
                        setFiscalModalOs(
                          enrichServiceOrderDetails(os, customers, orders)
                        )
                      }
                      title="Emitir ou consultar NFS-e Salvador/BA (Focus NFe / Sandbox)"
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>Emitir NFS-e</span>
                    </button>

                    {os.vehiclePlate && (
                      <button
                        type="button"
                        data-testid={`os-open-dossier-btn-${os.id}`}
                        onClick={() => openPlateInDossier(os.vehiclePlate!)}
                        title={`Consultar histórico completo, garantias e revisões da placa ${os.vehiclePlate}`}
                        className="px-3 py-1.5 rounded-lg bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-sky-300 hover:text-sky-200 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Prontuário</span>
                      </button>
                    )}

                    {os.linkedOrderId ? (
                      <button
                        type="button"
                        onClick={() => onOpenOrdersTab(os.linkedOrderId)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Pedido Gerado ({os.linkedOrderId.slice(0, 12)})</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={os.items.length === 0 || convertingOsId === os.id}
                        onClick={() => handleConvertToOrder(os)}
                        className="px-3 py-1.5 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 disabled:opacity-40 border border-orange-500/40 text-xs font-semibold text-orange-300 inline-flex items-center gap-1.5 cursor-pointer"
                        title={
                          os.items.length === 0
                            ? 'Adicione ao menos 1 peça ou serviço na OS para gerar o pedido'
                            : 'Cria um pedido no ERP com todas as peças e serviços desta OS'
                        }
                      >
                        <ShoppingCart className="w-3.5 h-3.5" />
                        <span>
                          {convertingOsId === os.id
                            ? 'Gerando Pedido...'
                            : 'Gerar Pedido / Baixar Estoque'}
                        </span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {confirmDeleteId === os.id ? (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await onDeleteServiceOrder(os.id);
                              setConfirmDeleteId(null);
                              showTempFeedback(`Ordem de Serviço ${os.osNumber} excluída.`);
                            } catch (err) {
                              showTempFeedback(
                                err instanceof Error && err.message
                                  ? err.message
                                  : `Falha ao excluir a ${os.osNumber}.`,
                                'error'
                              );
                            }
                          }}
                          className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white cursor-pointer"
                        >
                          Confirmar Exclusão
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1 rounded bg-slate-800 text-xs text-slate-300 cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditOsModal(os)}
                          className="px-2.5 py-1.5 rounded-lg hover:bg-slate-800 text-xs font-semibold text-slate-300 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Editar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(os.id)}
                          aria-label={`Excluir ${os.osNumber}`}
                          className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* Modal: Criar / Editar Ordem de Serviço */}
      {isModalOpen && form && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Cadastro de Ordem de Serviço"
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-700 rounded-xl w-full max-w-4xl max-h-[92vh] overflow-y-auto shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between sticky top-0 bg-[#111827] z-10">
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-sm text-orange-400">
                  {form.osNumber}
                </span>
                <span className="text-slate-600">&middot;</span>
                <h3 className="text-sm font-bold text-white">
                  {form.id
                    ? 'Editar Ordem de Serviço'
                    : 'Abrir Nova Ordem de Serviço'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitOs} className="p-5 space-y-5">
              {formErrors.submit && (
                <div className="bg-rose-950/60 border border-rose-700/70 rounded-lg px-3.5 py-2.5 text-xs text-rose-200">
                  {formErrors.submit}
                </div>
              )}

              {/* Busca rápida pela Placa (puxa cliente + veículo automaticamente) */}
              <div className="rounded-xl border border-slate-800 bg-[#0B0F17]/80 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Puxar Cliente &amp; Veículo pela Placa
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Digite a placa cadastrada na aba Clientes para preencher todos os dados sem duplicar.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {form.vehiclePlate.trim().length >= 5 && (
                      <button
                        type="button"
                        data-testid="os-modal-open-dossier-btn"
                        onClick={() => {
                          const targetPlate = form.vehiclePlate.trim();
                          setIsModalOpen(false);
                          openPlateInDossier(targetPlate);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-sky-300 hover:text-sky-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Ver Prontuário</span>
                      </button>
                    )}
                    {onQuickSaveCustomer && (
                      <button
                        type="button"
                        data-testid="os-quick-save-customer-btn"
                        disabled={isSavingOsCustomer || !form.customerName.trim()}
                        onClick={() => void handleSaveCustomerFromOs()}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-45 border border-slate-700 hover:border-orange-500/60 text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-not-allowed transition-colors"
                      >
                        {isSavingOsCustomer ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-400" />
                        ) : (
                          <Save className="w-3.5 h-3.5 text-emerald-400" />
                        )}
                        <span>
                          {form.customerId
                            ? 'Atualizar Cliente & Frota'
                            : 'Salvar no Cadastro de Clientes'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                <VehiclePlateLookupInput
                  customers={customers}
                  testId="os-plate-lookup-input"
                  placeholder="Digite a placa (ex.: OUK8143 ou ABC1D23)..."
                  onMatchSelected={handleApplyPlateMatchToOs}
                  onPlateNotFound={(normalizedPlate) => {
                    setForm((prev) =>
                      prev && !prev.vehiclePlate.trim()
                        ? { ...prev, vehiclePlate: normalizedPlate }
                        : prev
                    );
                    setPlateLookupFeedback({
                      type: 'info',
                      message: `Placa ${normalizedPlate} não encontrada no cadastro — preencha os dados abaixo e salve em 1 clique.`,
                    });
                  }}
                />

                {plateLookupFeedback && (
                  <div
                    role="status"
                    data-testid="os-plate-lookup-feedback"
                    className={`rounded-lg border px-3 py-2 text-xs flex items-center justify-between gap-2 ${
                      plateLookupFeedback.type === 'success'
                        ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                        : 'bg-amber-950/50 border-amber-500/40 text-amber-200'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{plateLookupFeedback.message}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setPlateLookupFeedback(null)}
                      aria-label="Fechar aviso"
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {osCustomerSaveFeedback && (
                  <div
                    role="status"
                    data-testid="os-customer-save-feedback"
                    className={`rounded-lg border px-3 py-2 text-xs flex items-center justify-between gap-2 ${
                      osCustomerSaveFeedback.type === 'success'
                        ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                        : 'bg-rose-950/60 border-rose-500/40 text-rose-200'
                    }`}
                  >
                    <span>{osCustomerSaveFeedback.message}</span>
                    <button
                      type="button"
                      onClick={() => setOsCustomerSaveFeedback(null)}
                      aria-label="Fechar aviso"
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Bloco 1: Cliente e Status */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Ou Selecionar Cliente Cadastrado na Lista
                  </label>
                  <select
                    value={form.customerId}
                    onChange={(e) => handleSelectCustomer(e.target.value)}
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  >
                    <option value="">— Informar cliente manualmente —</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.document ? ` (${c.document})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Fase da Oficina
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        status: e.target.value as ServiceOrderStatus,
                      })
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  >
                    {SERVICE_ORDER_STATUS_ORDER.map((st) => (
                      <option key={st} value={st}>
                        {SERVICE_ORDER_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Nome do Cliente *
                  </label>
                  <input
                    type="text"
                    value={form.customerName}
                    onChange={(e) =>
                      setForm({ ...form, customerName: e.target.value })
                    }
                    placeholder="Nome / Razão Social"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  />
                  {formErrors.customerName && (
                    <p className="text-[11px] text-rose-400 mt-1">
                      {formErrors.customerName}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Telefone / WhatsApp
                  </label>
                  <input
                    type="text"
                    value={form.customerPhone}
                    onChange={(e) =>
                      setForm({ ...form, customerPhone: e.target.value })
                    }
                    placeholder="(00) 99999-9999"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    CPF / CNPJ
                  </label>
                  <input
                    type="text"
                    value={form.customerDocument}
                    onChange={(e) =>
                      setForm({ ...form, customerDocument: e.target.value })
                    }
                    placeholder="Documento"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Contato (Pessoa)
                  </label>
                  <input
                    type="text"
                    value={form.customerContact}
                    onChange={(e) =>
                      setForm({ ...form, customerContact: e.target.value })
                    }
                    placeholder="Ex.: Edielson"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  />
                </div>
                <div className="sm:col-span-5">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Endereço do Cliente
                  </label>
                  <input
                    type="text"
                    value={form.customerAddress}
                    onChange={(e) =>
                      setForm({ ...form, customerAddress: e.target.value })
                    }
                    placeholder="Rua, Avenida, Número..."
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Bairro
                  </label>
                  <input
                    type="text"
                    value={form.customerNeighborhood}
                    onChange={(e) =>
                      setForm({ ...form, customerNeighborhood: e.target.value })
                    }
                    placeholder="Bairro"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    CEP
                  </label>
                  <input
                    type="text"
                    value={form.customerZipCode}
                    onChange={(e) =>
                      setForm({ ...form, customerZipCode: e.target.value })
                    }
                    placeholder="40000-000"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                </div>
                <div className="sm:col-span-8">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Cidade / UF
                  </label>
                  <input
                    type="text"
                    value={form.cityState}
                    onChange={(e) =>
                      setForm({ ...form, cityState: e.target.value })
                    }
                    placeholder="Ex.: Salvador - BA"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  />
                </div>
              </div>

              {/* Atalho de Frota do Cliente */}
              {selectedCustomerObj && selectedCustomerObj.fleet.length > 0 && (
                <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-400">
                    Veículos / Máquinas na Frota de {selectedCustomerObj.name}:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedCustomerObj.fleet.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            vehicleModel: v.model,
                            vehicleEngine: v.engine || '',
                            vehiclePlate: v.licensePlate || '',
                            vehicleChassis: v.chassis || '',
                            vehicleYear: v.year || '',
                          })
                        }
                        className="px-2.5 py-1 rounded bg-[#111827] hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 cursor-pointer"
                      >
                        {v.model}
                        {v.licensePlate ? ` (${v.licensePlate})` : ''}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Bloco 2: Veículo / Máquina + Motor + Chassis + Datas + Mecânico */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-5">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Veículo / Máquina *
                  </label>
                  <input
                    type="text"
                    value={form.vehicleModel}
                    onChange={(e) =>
                      setForm({ ...form, vehicleModel: e.target.value })
                    }
                    placeholder="Ex.: Nissan Frontier / Caminhão Mercedes Atego"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  />
                  {formErrors.vehicleModel && (
                    <p className="text-[11px] text-rose-400 mt-1">
                      {formErrors.vehicleModel}
                    </p>
                  )}
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Motor
                  </label>
                  <input
                    type="text"
                    value={form.vehicleEngine}
                    onChange={(e) =>
                      setForm({ ...form, vehicleEngine: e.target.value })
                    }
                    placeholder="Ex.: 2.5 16V"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Ano
                  </label>
                  <input
                    type="text"
                    value={form.vehicleYear}
                    onChange={(e) =>
                      setForm({ ...form, vehicleYear: e.target.value })
                    }
                    placeholder="2013/2014"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Placa / Frota
                  </label>
                  <input
                    type="text"
                    data-testid="os-vehicle-plate-input"
                    value={form.vehiclePlate}
                    onChange={(e) =>
                      handleOsVehiclePlateInputChange(e.target.value)
                    }
                    placeholder="OUK8143"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono uppercase text-white outline-none focus:border-orange-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-8">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Chassis
                  </label>
                  <input
                    type="text"
                    value={form.vehicleChassis}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        vehicleChassis: e.target.value.toUpperCase(),
                      })
                    }
                    placeholder="Ex.: 94DVCUD40EJ653973"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Km / Horímetro
                  </label>
                  <input
                    type="text"
                    value={form.vehicleMileage}
                    onChange={(e) =>
                      setForm({ ...form, vehicleMileage: e.target.value })
                    }
                    placeholder="Ex.: 142.300 km"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Mecânico Responsável
                  </label>
                  <input
                    type="text"
                    value={form.mechanicName}
                    onChange={(e) =>
                      setForm({ ...form, mechanicName: e.target.value })
                    }
                    placeholder="Nome do técnico"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Data de Entrada *
                  </label>
                  <input
                    type="date"
                    value={form.entryDate}
                    onChange={(e) =>
                      setForm({ ...form, entryDate: e.target.value })
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Previsão de Entrega
                  </label>
                  <input
                    type="date"
                    value={form.promisedDate}
                    onChange={(e) =>
                      setForm({ ...form, promisedDate: e.target.value })
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-orange-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Garantia (dias)
                  </label>
                  <DecimalNumericInput
                    value={Math.max(0, Math.round(Number(form.warrantyDays) || 0))}
                    onValueChange={(nextVal) =>
                      setForm({ ...form, warrantyDays: String(Math.round(nextVal)) })
                    }
                    min={0}
                    max={730}
                    maxDecimals={0}
                    emptyFallback={0}
                    data-testid="os-warranty-days-input"
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono tabular-nums text-white outline-none focus:border-orange-500"
                  />
                </div>
              </div>

              {/* Bloco 3: Defeito Relatado e Diagnóstico */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Defeito Relatado / Solicitação *
                  </label>
                  <textarea
                    rows={2}
                    value={form.reportedDefect}
                    onChange={(e) =>
                      setForm({ ...form, reportedDefect: e.target.value })
                    }
                    placeholder="Ex.: Vazamento na mangueira hidráulica do braço + troca de filtros..."
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  />
                  {formErrors.reportedDefect && (
                    <p className="text-[11px] text-rose-400 mt-1">
                      {formErrors.reportedDefect}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Diagnóstico Técnico / Serviço Executado
                  </label>
                  <textarea
                    rows={2}
                    value={form.technicalDiagnosis}
                    onChange={(e) =>
                      setForm({ ...form, technicalDiagnosis: e.target.value })
                    }
                    placeholder="Laudo da oficina, testes realizados e peças substituídas..."
                    className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                  />
                </div>
              </div>

              {/* Bloco 4: Busca Inteligente de Peças e Serviços */}
              <div className="space-y-3">
                <UnifiedCatalogSmartSearch
                  products={products}
                  services={services}
                  onAddProduct={handleAddProductToOs}
                  onAddService={handleAddServiceToOs}
                />

                {/* Adição Manual Rápida */}
                <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                  <div className="text-[11px] font-semibold text-slate-400 mb-2">
                    Adicionar Item Avulso (fora do catálogo)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <select
                      value={manualType}
                      onChange={(e) =>
                        setManualType(e.target.value as 'part' | 'service')
                      }
                      className="sm:col-span-2 bg-[#111827] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                    >
                      <option value="part">Peça</option>
                      <option value="service">Serviço</option>
                    </select>
                    <input
                      type="text"
                      value={manualDesc}
                      onChange={(e) => setManualDesc(e.target.value)}
                      placeholder="Descrição da peça ou mão de obra"
                      className="sm:col-span-5 bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      value={manualQty}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        setManualQty(sanitizeDecimalInputDraft(e.target.value))
                      }
                      placeholder="Qtd"
                      title="Digite qualquer quantidade (ex.: 30, 100 ou 1,5)"
                      className="sm:col-span-1 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2 py-1.5 text-xs font-mono text-white text-center outline-none"
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      value={manualPrice}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        setManualPrice(sanitizeDecimalInputDraft(e.target.value))
                      }
                      placeholder="Unit. R$"
                      className="sm:col-span-2 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2 py-1.5 text-xs font-mono text-white outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddManualLine}
                      disabled={!manualDesc.trim()}
                      className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                    >
                      + Incluir
                    </button>
                  </div>
                </div>
              </div>

              {/* Tabela de Itens da OS */}
              <div className="bg-[#0B0F17] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">
                    Peças e Serviços da OS ({form.items.length})
                  </span>
                  {formFinancials && (
                    <span className="font-mono tabular-nums text-slate-300">
                      Peças {formatCurrencyBRL(formFinancials.partsSubtotal)} ·
                      Serviços {formatCurrencyBRL(formFinancials.servicesSubtotal)}
                    </span>
                  )}
                </div>

                {form.items.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">
                    Nenhuma peça ou serviço adicionado ainda. Use a busca acima ou adicione um item avulso.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-[10px] uppercase text-slate-400">
                          <th className="py-2 px-3">Tipo</th>
                          <th className="py-2 px-3">Descrição</th>
                          <th className="py-2 px-3 w-20 text-center">Qtd</th>
                          <th className="py-2 px-3 w-28 text-right">Unit. (R$)</th>
                          <th className="py-2 px-3 w-28 text-right">Total</th>
                          <th className="py-2 px-3 w-10"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {form.items.map((it) => (
                          <tr key={it.id}>
                            <td className="py-2 px-3 font-mono text-[11px]">
                              <span
                                className={
                                  it.itemType === 'service'
                                    ? 'text-cyan-400 font-bold'
                                    : 'text-orange-400 font-bold'
                                }
                              >
                                {it.itemType === 'service' ? 'SERV' : 'PEÇA'}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-white">
                              <div>{it.description}</div>
                              {it.sku && (
                                <div className="text-[10px] font-mono text-slate-500">
                                  {it.sku}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-3">
                              <DecimalNumericInput
                                value={it.quantity}
                                min={MIN_LINE_QUANTITY}
                                maxDecimals={4}
                                emptyFallback={1}
                                placeholder="1"
                                title="Digite qualquer quantidade (ex.: 30, 100 ou 1,5)"
                                onValueChange={(nextQty) =>
                                  handleUpdateLineNumericField(
                                    it.id,
                                    'quantity',
                                    nextQty
                                  )
                                }
                                className="w-16 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded px-1.5 py-1 text-xs font-mono text-white text-center outline-none"
                              />
                            </td>
                            <td className="py-2 px-3">
                              <DecimalNumericInput
                                value={it.unitPrice}
                                min={0}
                                maxDecimals={2}
                                fixedDecimals={2}
                                blankWhenZero
                                placeholder="0,00"
                                onValueChange={(nextPrice) =>
                                  handleUpdateLineNumericField(
                                    it.id,
                                    'unitPrice',
                                    nextPrice
                                  )
                                }
                                className="w-24 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded px-1.5 py-1 text-xs font-mono text-white placeholder:text-slate-500 text-right outline-none"
                              />
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-300 font-semibold">
                              {formatCurrencyBRL(
                                Math.round(
                                  Math.round(it.unitPrice * 100) * it.quantity
                                ) / 100
                              )}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => handleRemoveLine(it.id)}
                                className="text-slate-500 hover:text-rose-400 cursor-pointer"
                                aria-label="Remover item"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Rodapé Financeiro da OS */}
                <div className="px-4 py-3 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs">
                    <label
                      htmlFor="os-discount"
                      className="text-slate-400 whitespace-nowrap"
                    >
                      Desconto (R$):
                    </label>
                    <input
                      id="os-discount"
                      type="text"
                      inputMode="decimal"
                      placeholder="0,00"
                      value={form.discountValue}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          discountValue: sanitizeDecimalInputDraft(e.target.value),
                        })
                      }
                      className="w-28 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded px-2 py-1 text-xs font-mono text-white text-right outline-none"
                    />
                  </div>

                  {formFinancials && (
                    <div className="text-right font-mono tabular-nums">
                      <span className="text-xs text-slate-400 mr-2">
                        TOTAL DA OS:
                      </span>
                      <span className="text-lg font-bold text-orange-400">
                        {formatCurrencyBRL(formFinancials.total)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Observações */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  Observações da OS (aparecem no PDF impresso)
                </label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Condições de pagamento, itens deixados no veículo, recomendações de retorno..."
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold border border-slate-700 text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 rounded-lg text-xs font-bold bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-slate-950 cursor-pointer"
                >
                  {isSaving ? 'Salvando OS...' : 'Salvar Ordem de Serviço'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Fiscal Focus NFe (NFS-e Salvador/BA) */}
      <FiscalEmissionModal
        isOpen={Boolean(fiscalModalOs)}
        onClose={() => setFiscalModalOs(null)}
        kind="nfse"
        serviceOrder={fiscalModalOs}
        catalogProducts={products}
        customers={customers}
      />
    </div>
  );
};

export default ServiceOrdersView;
