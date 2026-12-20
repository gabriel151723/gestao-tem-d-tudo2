import React, { useMemo, useState } from 'react';
import {
  Users,
  FileSpreadsheet,
  Building2,
  Factory,
  Plus,
  Search,
  Pencil,
  Trash2,
  CheckCircle2,
  XCircle,
  Sparkles,
  X,
  Loader2,
  AlertTriangle,
  Info,
  PackageSearch,
  Wrench,
} from 'lucide-react';
import {
  FISCAL_CSOSN_OPTIONS,
  NFE_PURPOSE_LABELS,
  OPERATION_DIRECTION_LABELS,
  OPERATION_NATURE_TYPE_LABELS,
  SUGGESTED_OPERATION_NATURES,
  formatCfopInput,
  inferOperationDirectionFromCfop,
  normalizeCsosnDigits,
  validateOperationNatureDraft,
  validateSellerDraft,
  type NfePurposeCode,
  type OperationNatureDirection,
  type OperationNatureItem,
  type OperationNatureType,
  type SellerItem,
} from '../erp/auxiliaryRegistrations';
import type {
  CustomerItem,
  SupplierItem,
} from '../erp/customerSupplierRegistrations';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import {
  CustomersSubTab,
  SuppliersSubTab,
} from './CustomersAndSuppliersTabs';
import {
  getCadastrosPermissions,
  type ErpRole,
} from '../erp/rbac';

export interface CadastrosViewProps {
  customers: CustomerItem[];
  suppliers: SupplierItem[];
  sellers: SellerItem[];
  operationNatures: OperationNatureItem[];
  onSaveCustomer: (
    customer: Omit<CustomerItem, 'id' | 'createdAt' | 'updatedAt'>,
    editingId?: string
  ) => Promise<{ ok: boolean; message: string }>;
  onToggleCustomerActive: (
    customer: CustomerItem
  ) => Promise<{ ok: boolean; message: string }>;
  onDeleteCustomer: (
    customer: CustomerItem
  ) => Promise<{ ok: boolean; message: string }>;
  onSaveSupplier: (
    supplier: Omit<SupplierItem, 'id' | 'createdAt' | 'updatedAt'>,
    editingId?: string
  ) => Promise<{ ok: boolean; message: string }>;
  onToggleSupplierActive: (
    supplier: SupplierItem
  ) => Promise<{ ok: boolean; message: string }>;
  onDeleteSupplier: (
    supplier: SupplierItem
  ) => Promise<{ ok: boolean; message: string }>;
  onSaveSeller: (
    seller: Omit<SellerItem, 'id' | 'createdAt' | 'updatedAt'>,
    editingId?: string
  ) => Promise<{ ok: boolean; message: string }>;
  onToggleSellerActive: (
    seller: SellerItem
  ) => Promise<{ ok: boolean; message: string }>;
  onDeleteSeller: (
    seller: SellerItem
  ) => Promise<{ ok: boolean; message: string }>;
  onSaveOperationNature: (
    nature: Omit<OperationNatureItem, 'id' | 'createdAt' | 'updatedAt'>,
    editingId?: string
  ) => Promise<{ ok: boolean; message: string }>;
  onToggleOperationNatureActive: (
    nature: OperationNatureItem
  ) => Promise<{ ok: boolean; message: string }>;
  onDeleteOperationNature: (
    nature: OperationNatureItem
  ) => Promise<{ ok: boolean; message: string }>;
  onSeedSuggestedOperationNatures: () => Promise<{ ok: boolean; message: string }>;
  initialSubTab?: CadastroSubTab;
  productsCount?: number;
  servicesCount?: number;
  productsContent?: React.ReactNode;
  servicesContent?: React.ReactNode;
  onOpenNewProduct?: () => void;
  onOpenCsvImport?: (entityType: 'products' | 'customers' | 'suppliers') => void;
  currentUserRole?: ErpRole;
  onOpenVehicleDossier?: (plate: string) => void;
}

export type CadastroSubTab =
  | 'products'
  | 'services'
  | 'customers'
  | 'suppliers'
  | 'sellers'
  | 'operation_natures';

export const CadastrosView: React.FC<CadastrosViewProps> = ({
  customers,
  suppliers,
  sellers,
  operationNatures,
  onSaveCustomer,
  onToggleCustomerActive,
  onDeleteCustomer,
  onSaveSupplier,
  onToggleSupplierActive,
  onDeleteSupplier,
  onSaveSeller,
  onToggleSellerActive,
  onDeleteSeller,
  onSaveOperationNature,
  onToggleOperationNatureActive,
  onDeleteOperationNature,
  onSeedSuggestedOperationNatures,
  initialSubTab,
  productsCount = 0,
  servicesCount = 0,
  productsContent,
  servicesContent,
  onOpenNewProduct,
  onOpenCsvImport,
  currentUserRole = 'proprietario',
  onOpenVehicleDossier,
}) => {
  const perms = useMemo(
    () => getCadastrosPermissions(currentUserRole),
    [currentUserRole]
  );

  const availableSubTabs = useMemo<CadastroSubTab[]>(() => {
    const list: CadastroSubTab[] = [];
    if (productsContent && perms.canViewProductsTab) list.push('products');
    if (servicesContent && perms.canViewServicesTab) list.push('services');
    if (perms.canViewCustomersTab) list.push('customers');
    if (perms.canViewSuppliersTab) list.push('suppliers');
    if (perms.canViewSellersTab) list.push('sellers');
    if (perms.canViewOperationNaturesTab) list.push('operation_natures');
    return list;
  }, [productsContent, servicesContent, perms]);

  const resolveAllowedSubTab = (preferred?: CadastroSubTab): CadastroSubTab => {
    if (preferred && availableSubTabs.includes(preferred)) return preferred;
    return availableSubTabs[0] || 'products';
  };

  const [subTab, setSubTab] = useState<CadastroSubTab>(() =>
    resolveAllowedSubTab(
      initialSubTab || (productsContent ? 'products' : 'customers')
    )
  );

  React.useEffect(() => {
    if (initialSubTab && availableSubTabs.includes(initialSubTab)) {
      setSubTab(initialSubTab);
    } else if (!availableSubTabs.includes(subTab)) {
      setSubTab(availableSubTabs[0] || 'products');
    }
  }, [initialSubTab, availableSubTabs, subTab]);
  const [customerCreateNonce, setCustomerCreateNonce] = useState(0);
  const [supplierCreateNonce, setSupplierCreateNonce] = useState(0);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Estado de busca e filtro — Vendedores
  const [sellerSearch, setSellerSearch] = useState('');
  const [sellerStatusFilter, setSellerStatusFilter] = useState<
    'ALL' | 'ACTIVE' | 'INACTIVE'
  >('ALL');

  // Modal de Vendedor
  const [isSellerModalOpen, setIsSellerModalOpen] = useState(false);
  const [editingSeller, setEditingSeller] = useState<SellerItem | null>(null);
  const [sellerName, setSellerName] = useState('');
  const [sellerPhone, setSellerPhone] = useState('');
  const [sellerEmail, setSellerEmail] = useState('');
  const [sellerActive, setSellerActive] = useState(true);
  const [sellerErrors, setSellerErrors] = useState<Record<string, string>>({});
  const [isSavingSeller, setIsSavingSeller] = useState(false);
  const [togglingSellerId, setTogglingSellerId] = useState<string | null>(null);
  const [pendingDeleteSeller, setPendingDeleteSeller] = useState<SellerItem | null>(
    null
  );
  const [isDeletingSellerId, setIsDeletingSellerId] = useState<string | null>(null);

  // Estado de busca e filtro — Naturezas de Operação
  const [natureSearch, setNatureSearch] = useState('');
  const [natureDirectionFilter, setNatureDirectionFilter] = useState<
    'ALL' | OperationNatureDirection
  >('ALL');
  const [natureTypeFilter, setNatureTypeFilter] = useState<
    'ALL' | OperationNatureType
  >('ALL');
  const [natureStatusFilter, setNatureStatusFilter] = useState<
    'ALL' | 'ACTIVE' | 'INACTIVE'
  >('ALL');

  // Modal de Natureza de Operação
  const [isNatureModalOpen, setIsNatureModalOpen] = useState(false);
  const [editingNature, setEditingNature] = useState<OperationNatureItem | null>(
    null
  );
  const [natureDescription, setNatureDescription] = useState('');
  const [natureCfop, setNatureCfop] = useState('');
  const [natureType, setNatureType] = useState<OperationNatureType>('peca');
  const [natureDirection, setNatureDirection] =
    useState<OperationNatureDirection>('saida');
  const [naturePurpose, setNaturePurpose] = useState<NfePurposeCode>('normal');
  const [natureDefaultCsosn, setNatureDefaultCsosn] = useState('102');
  const [natureMovesStock, setNatureMovesStock] = useState(true);
  const [natureGeneratesFinancial, setNatureGeneratesFinancial] = useState(true);
  const [natureNotes, setNatureNotes] = useState('');
  const [natureActive, setNatureActive] = useState(true);
  const [natureErrors, setNatureErrors] = useState<Record<string, string>>({});
  const [isSavingNature, setIsSavingNature] = useState(false);
  const [togglingNatureId, setTogglingNatureId] = useState<string | null>(null);
  const [pendingDeleteNature, setPendingDeleteNature] =
    useState<OperationNatureItem | null>(null);
  const [isDeletingNatureId, setIsDeletingNatureId] = useState<string | null>(null);
  const [isSeedingNatures, setIsSeedingNatures] = useState(false);

  const sellerDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isSellerModalOpen,
    onClose: () => {
      if (!isSavingSeller) setIsSellerModalOpen(false);
    },
  });

  const natureDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isNatureModalOpen,
    onClose: () => {
      if (!isSavingNature) setIsNatureModalOpen(false);
    },
  });

  const filteredSellers = useMemo(() => {
    const q = sellerSearch.trim().toLowerCase();
    return sellers.filter((s) => {
      if (sellerStatusFilter === 'ACTIVE' && !s.active) return false;
      if (sellerStatusFilter === 'INACTIVE' && s.active) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.phone || '').toLowerCase().includes(q) ||
        (s.email || '').toLowerCase().includes(q)
      );
    });
  }, [sellers, sellerSearch, sellerStatusFilter]);

  const filteredNatures = useMemo(() => {
    const q = natureSearch.trim().toLowerCase();
    return operationNatures.filter((n) => {
      const resolvedDir = n.direction || inferOperationDirectionFromCfop(n.cfop);
      if (natureDirectionFilter !== 'ALL' && resolvedDir !== natureDirectionFilter)
        return false;
      if (natureTypeFilter !== 'ALL' && n.type !== natureTypeFilter) return false;
      if (natureStatusFilter === 'ACTIVE' && !n.active) return false;
      if (natureStatusFilter === 'INACTIVE' && n.active) return false;
      if (!q) return true;
      return (
        n.description.toLowerCase().includes(q) ||
        n.cfop.toLowerCase().includes(q) ||
        (n.defaultCsosn || '').toLowerCase().includes(q) ||
        OPERATION_DIRECTION_LABELS[resolvedDir].toLowerCase().includes(q) ||
        OPERATION_NATURE_TYPE_LABELS[n.type].toLowerCase().includes(q)
      );
    });
  }, [
    operationNatures,
    natureSearch,
    natureDirectionFilter,
    natureTypeFilter,
    natureStatusFilter,
  ]);

  const activeCustomersCount = useMemo(
    () => customers.filter((c) => c.active).length,
    [customers]
  );
  const activeSuppliersCount = useMemo(
    () => suppliers.filter((s) => s.active).length,
    [suppliers]
  );
  const activeSellersCount = useMemo(
    () => sellers.filter((s) => s.active).length,
    [sellers]
  );
  const activeNaturesCount = useMemo(
    () => operationNatures.filter((n) => n.active).length,
    [operationNatures]
  );

  // Handlers Vendedor
  const openCreateSellerModal = () => {
    setEditingSeller(null);
    setSellerName('');
    setSellerPhone('');
    setSellerEmail('');
    setSellerActive(true);
    setSellerErrors({});
    setIsSellerModalOpen(true);
  };

  const openEditSellerModal = (seller: SellerItem) => {
    setEditingSeller(seller);
    setSellerName(seller.name);
    setSellerPhone(seller.phone || '');
    setSellerEmail(seller.email || '');
    setSellerActive(seller.active);
    setSellerErrors({});
    setIsSellerModalOpen(true);
  };

  const handleSubmitSeller = async (e: React.FormEvent) => {
    e.preventDefault();
    const draft = {
      name: sellerName.trim(),
      phone: sellerPhone.trim() || undefined,
      email: sellerEmail.trim() || undefined,
      active: sellerActive,
    };
    const validation = validateSellerDraft(draft);
    if (!validation.valid) {
      setSellerErrors(validation.errors);
      return;
    }

    setIsSavingSeller(true);
    setSellerErrors({});
    try {
      const res = await onSaveSeller(draft, editingSeller?.id);
      setFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
      if (res.ok) setIsSellerModalOpen(false);
    } finally {
      setIsSavingSeller(false);
    }
  };

  const handleToggleSeller = async (seller: SellerItem) => {
    setTogglingSellerId(seller.id);
    try {
      const res = await onToggleSellerActive(seller);
      setFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
    } finally {
      setTogglingSellerId(null);
    }
  };

  const handleConfirmDeleteSeller = async () => {
    if (!pendingDeleteSeller) return;
    setIsDeletingSellerId(pendingDeleteSeller.id);
    try {
      const res = await onDeleteSeller(pendingDeleteSeller);
      setFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
      setPendingDeleteSeller(null);
    } finally {
      setIsDeletingSellerId(null);
    }
  };

  // Handlers Natureza de Operação
  const openCreateNatureModal = () => {
    setEditingNature(null);
    setNatureDescription('');
    setNatureCfop('5102');
    setNatureType('peca');
    setNatureDirection('saida');
    setNaturePurpose('normal');
    setNatureDefaultCsosn('102');
    setNatureMovesStock(true);
    setNatureGeneratesFinancial(true);
    setNatureNotes('');
    setNatureActive(true);
    setNatureErrors({});
    setIsNatureModalOpen(true);
  };

  const openEditNatureModal = (nature: OperationNatureItem) => {
    setEditingNature(nature);
    setNatureDescription(nature.description);
    setNatureCfop(nature.cfop);
    setNatureType(nature.type);
    setNatureDirection(
      nature.direction || inferOperationDirectionFromCfop(nature.cfop)
    );
    setNaturePurpose(nature.nfePurpose || 'normal');
    setNatureDefaultCsosn(nature.defaultCsosn || '');
    setNatureMovesStock(
      typeof nature.movesStock === 'boolean'
        ? nature.movesStock
        : nature.type !== 'servico'
    );
    setNatureGeneratesFinancial(
      typeof nature.generatesFinancial === 'boolean'
        ? nature.generatesFinancial
        : true
    );
    setNatureNotes(nature.notes || '');
    setNatureActive(nature.active);
    setNatureErrors({});
    setIsNatureModalOpen(true);
  };

  const handleSubmitNature = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCsosn = normalizeCsosnDigits(natureDefaultCsosn);
    const cleanNotes = natureNotes.trim().slice(0, 400);
    const draft: Omit<OperationNatureItem, 'id' | 'createdAt' | 'updatedAt'> = {
      description: natureDescription.trim().toUpperCase(),
      cfop: formatCfopInput(natureCfop),
      type: natureType,
      direction: natureDirection,
      nfePurpose: naturePurpose,
      ...(cleanCsosn ? { defaultCsosn: cleanCsosn } : {}),
      movesStock: natureMovesStock,
      generatesFinancial: natureGeneratesFinancial,
      ...(cleanNotes ? { notes: cleanNotes } : {}),
      active: natureActive,
    };
    const validation = validateOperationNatureDraft(draft);
    if (!validation.valid) {
      setNatureErrors(validation.errors);
      return;
    }

    setIsSavingNature(true);
    setNatureErrors({});
    try {
      const res = await onSaveOperationNature(draft, editingNature?.id);
      setFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
      if (res.ok) setIsNatureModalOpen(false);
    } finally {
      setIsSavingNature(false);
    }
  };

  const handleToggleNature = async (nature: OperationNatureItem) => {
    setTogglingNatureId(nature.id);
    try {
      const res = await onToggleOperationNatureActive(nature);
      setFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
    } finally {
      setTogglingNatureId(null);
    }
  };

  const handleConfirmDeleteNature = async () => {
    if (!pendingDeleteNature) return;
    setIsDeletingNatureId(pendingDeleteNature.id);
    try {
      const res = await onDeleteOperationNature(pendingDeleteNature);
      setFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
      setPendingDeleteNature(null);
    } finally {
      setIsDeletingNatureId(null);
    }
  };

  const handleSeedSuggestedNatures = async () => {
    setIsSeedingNatures(true);
    setFeedback(null);
    try {
      const res = await onSeedSuggestedOperationNatures();
      setFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
    } finally {
      setIsSeedingNatures(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="cadastros-view">
      {/* Cabeçalho + Seletor Segmentado */}
      <div className="bg-[#101624] border border-slate-800/85 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-bold text-white tracking-tight">
              Central de Cadastros
            </h3>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              Produtos, Serviços, Clientes, Fornecedores, Vendedores e Fiscal (CFOP) reunidos em um só lugar.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {subTab === 'products' ? (
              perms.canCreateEditProducts ? (
                <>
                  {onOpenCsvImport && (
                    <button
                      type="button"
                      onClick={() => onOpenCsvImport('products')}
                      data-testid="cadastros-import-csv-products-btn"
                      className="h-9 px-3.5 rounded-lg bg-[#090D16] hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
                      <span>Importar CSV</span>
                    </button>
                  )}
                  {onOpenNewProduct ? (
                    <button
                      type="button"
                      onClick={onOpenNewProduct}
                      data-testid="new-product-from-cadastros-btn"
                      className="h-9 px-4 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                    >
                      <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Novo Produto</span>
                    </button>
                  ) : null}
                </>
              ) : null
            ) : subTab === 'services' ? null : subTab === 'customers' ? (
              perms.canCreateEditCustomers ? (
                <>
                  {onOpenCsvImport && (
                    <button
                      type="button"
                      onClick={() => onOpenCsvImport('customers')}
                      data-testid="cadastros-import-csv-customers-btn"
                      className="h-9 px-3.5 rounded-lg bg-[#090D16] hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
                      <span>Importar CSV</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCustomerCreateNonce((n) => n + 1)}
                    data-testid="new-customer-btn"
                    className="h-9 px-4 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Novo Cliente</span>
                  </button>
                </>
              ) : null
            ) : subTab === 'suppliers' ? (
              perms.canCreateEditSuppliers ? (
                <>
                  {onOpenCsvImport && (
                    <button
                      type="button"
                      onClick={() => onOpenCsvImport('suppliers')}
                      data-testid="cadastros-import-csv-suppliers-btn"
                      className="h-9 px-3.5 rounded-lg bg-[#090D16] hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
                      <span>Importar CSV</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSupplierCreateNonce((n) => n + 1)}
                    data-testid="new-supplier-btn"
                    className="h-9 px-4 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Novo Fornecedor</span>
                  </button>
                </>
              ) : null
            ) : subTab === 'sellers' ? (
              perms.canCreateEditSellers ? (
                <button
                  type="button"
                  onClick={openCreateSellerModal}
                  data-testid="new-seller-btn"
                  className="h-9 px-4 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Novo Vendedor</span>
                </button>
              ) : null
            ) : perms.canCreateEditOperationNatures ? (
              <>
                {operationNatures.length === 0 && (
                  <button
                    type="button"
                    onClick={handleSeedSuggestedNatures}
                    disabled={isSeedingNatures}
                    data-testid="seed-operation-natures-btn"
                    className="h-9 px-3.5 rounded-lg bg-[#090D16] hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {isSeedingNatures ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    ) : (
                      <Sparkles className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      Carregar {SUGGESTED_OPERATION_NATURES.length} CFOPs Padrão
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={openCreateNatureModal}
                  data-testid="new-operation-nature-btn"
                  className="h-9 px-4 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Nova Natureza de Operação</span>
                </button>
              </>
            ) : null}
          </div>
        </div>

        {/* Sub-abas Segmentadas (rolagem horizontal suave no celular) */}
        <div
          className="flex items-center gap-1 p-1 rounded-lg bg-[#090D16] border border-slate-800/85 overflow-x-auto max-w-full"
          role="tablist"
          aria-label="Seções de cadastros"
        >
          {productsContent && perms.canViewProductsTab && (
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'products'}
              data-testid="tab-cadastros-products"
              onClick={() => {
                setSubTab('products');
                setFeedback(null);
              }}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'products'
                  ? 'bg-slate-800 text-white ring-1 ring-inset ring-slate-700/80'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/45'
              }`}
            >
              <PackageSearch
                className={`w-4 h-4 shrink-0 ${subTab === 'products' ? 'text-orange-400' : 'text-slate-500'}`}
                aria-hidden="true"
              />
              <span>Produtos</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  subTab === 'products' ? 'text-orange-300' : 'text-slate-500'
                }`}
              >
                {productsCount}
              </span>
            </button>
          )}

          {servicesContent && perms.canViewServicesTab && (
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'services'}
              data-testid="tab-cadastros-services"
              onClick={() => {
                setSubTab('services');
                setFeedback(null);
              }}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'services'
                  ? 'bg-slate-800 text-white ring-1 ring-inset ring-slate-700/80'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/45'
              }`}
            >
              <Wrench
                className={`w-4 h-4 shrink-0 ${subTab === 'services' ? 'text-orange-400' : 'text-slate-500'}`}
                aria-hidden="true"
              />
              <span>Serviços</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  subTab === 'services' ? 'text-orange-300' : 'text-slate-500'
                }`}
              >
                {servicesCount}
              </span>
            </button>
          )}

          {perms.canViewCustomersTab && (
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'customers'}
              data-testid="tab-cadastros-customers"
              onClick={() => {
                setSubTab('customers');
                setFeedback(null);
              }}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'customers'
                  ? 'bg-slate-800 text-white ring-1 ring-inset ring-slate-700/80'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/45'
              }`}
            >
              <Building2
                className={`w-4 h-4 shrink-0 ${subTab === 'customers' ? 'text-orange-400' : 'text-slate-500'}`}
                aria-hidden="true"
              />
              <span>Clientes</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  subTab === 'customers' ? 'text-orange-300' : 'text-slate-500'
                }`}
              >
                {activeCustomersCount}/{customers.length}
              </span>
            </button>
          )}

          {perms.canViewSuppliersTab && (
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'suppliers'}
              data-testid="tab-cadastros-suppliers"
              onClick={() => {
                setSubTab('suppliers');
                setFeedback(null);
              }}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'suppliers'
                  ? 'bg-slate-800 text-white ring-1 ring-inset ring-slate-700/80'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/45'
              }`}
            >
              <Factory
                className={`w-4 h-4 shrink-0 ${subTab === 'suppliers' ? 'text-orange-400' : 'text-slate-500'}`}
                aria-hidden="true"
              />
              <span>Fornecedores</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  subTab === 'suppliers' ? 'text-orange-300' : 'text-slate-500'
                }`}
              >
                {activeSuppliersCount}/{suppliers.length}
              </span>
            </button>
          )}

          {perms.canViewSellersTab && (
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'sellers'}
              data-testid="tab-cadastros-sellers"
              onClick={() => {
                setSubTab('sellers');
                setFeedback(null);
              }}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'sellers'
                  ? 'bg-slate-800 text-white ring-1 ring-inset ring-slate-700/80'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/45'
              }`}
            >
              <Users
                className={`w-4 h-4 shrink-0 ${subTab === 'sellers' ? 'text-orange-400' : 'text-slate-500'}`}
                aria-hidden="true"
              />
              <span>Vendedores</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  subTab === 'sellers' ? 'text-orange-300' : 'text-slate-500'
                }`}
              >
                {activeSellersCount}/{sellers.length}
              </span>
            </button>
          )}

          {perms.canViewOperationNaturesTab && (
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'operation_natures'}
              data-testid="tab-cadastros-operation-natures"
              onClick={() => {
                setSubTab('operation_natures');
                setFeedback(null);
              }}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'operation_natures'
                  ? 'bg-slate-800 text-white ring-1 ring-inset ring-slate-700/80'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/45'
              }`}
            >
              <FileSpreadsheet
                className={`w-4 h-4 shrink-0 ${subTab === 'operation_natures' ? 'text-orange-400' : 'text-slate-500'}`}
                aria-hidden="true"
              />
              <span>Natureza de Operação (NF-e)</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  subTab === 'operation_natures' ? 'text-orange-300' : 'text-slate-500'
                }`}
              >
                {activeNaturesCount}/{operationNatures.length}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback */}
      {feedback && (
        <div
          role="status"
          className={`rounded-xl px-4 py-3 border text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-100'
              : 'bg-rose-950/70 border-rose-500/40 text-rose-100'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 hover:text-white cursor-pointer"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-ABA: PRODUTOS & ESTOQUE                                         */}
      {/* =================================================================== */}
      {subTab === 'products' && productsContent}

      {/* =================================================================== */}
      {/* SUB-ABA: SERVIÇOS                                                   */}
      {/* =================================================================== */}
      {subTab === 'services' && servicesContent}

      {/* =================================================================== */}
      {/* SUB-ABA: CLIENTES (+ FROTA)                                         */}
      {/* =================================================================== */}
      {subTab === 'customers' && perms.canViewCustomersTab && (
        <CustomersSubTab
          customers={customers}
          onSaveCustomer={onSaveCustomer}
          onToggleCustomerActive={onToggleCustomerActive}
          onDeleteCustomer={onDeleteCustomer}
          onFeedback={setFeedback}
          externalCreateTriggerNonce={customerCreateNonce}
          canEdit={perms.canCreateEditCustomers}
          canDelete={perms.canDeleteCustomers}
          onOpenVehicleDossier={onOpenVehicleDossier}
        />
      )}

      {/* =================================================================== */}
      {/* SUB-ABA: FORNECEDORES                                               */}
      {/* =================================================================== */}
      {subTab === 'suppliers' && perms.canViewSuppliersTab && (
        <SuppliersSubTab
          suppliers={suppliers}
          onSaveSupplier={onSaveSupplier}
          onToggleSupplierActive={onToggleSupplierActive}
          onDeleteSupplier={onDeleteSupplier}
          onFeedback={setFeedback}
          externalCreateTriggerNonce={supplierCreateNonce}
          canEdit={perms.canCreateEditSuppliers}
          canDelete={perms.canDeleteSuppliers}
        />
      )}

      {/* =================================================================== */}
      {/* SUB-ABA: VENDEDORES (EXCLUSIVO PROPRIETÁRIO E GERENTE)              */}
      {/* =================================================================== */}
      {subTab === 'sellers' && perms.canViewSellersTab && (
        <div className="space-y-4">
          <div className="bg-amber-950/30 border border-amber-500/30 rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs text-amber-100">
            <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              <strong>Acesso restrito a Proprietário e Gerente:</strong> usuários cadastrados com o cargo <strong>Vendedor</strong> em Configurações são sincronizados automaticamente nesta lista para seleção em Orçamentos e PDFs. Use esta aba para complementar telefone/WhatsApp, inativar ou incluir vendedores de balcão sem login próprio.
            </span>
          </div>
          {/* Barra de Filtros */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={sellerSearch}
                onChange={(e) => setSellerSearch(e.target.value)}
                placeholder="Buscar vendedor por nome, telefone ou e-mail..."
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
              />
            </div>

            <select
              value={sellerStatusFilter}
              onChange={(e) =>
                setSellerStatusFilter(
                  e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE'
                )
              }
              aria-label="Filtrar vendedores por status"
              className="bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
            >
              <option value="ALL">Todos os status</option>
              <option value="ACTIVE">Somente Ativos</option>
              <option value="INACTIVE">Somente Inativos</option>
            </select>
          </div>

          {/* Tabela / Estado Vazio */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            {filteredSellers.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <div className="w-11 h-11 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center mx-auto text-slate-400">
                  <Users className="w-5 h-5" />
                </div>
                <h4 className="text-sm font-bold text-white">
                  {sellers.length === 0
                    ? 'Nenhum vendedor cadastrado ainda'
                    : 'Nenhum vendedor encontrado para este filtro'}
                </h4>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Cadastre os vendedores da equipe para selecioná-los rapidamente no Orçamento Manual, na edição de propostas e no PDF entregue ao cliente.
                </p>
                {sellers.length === 0 && (
                  <button
                    type="button"
                    onClick={openCreateSellerModal}
                    className="mt-1 px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Cadastrar Primeiro Vendedor</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#0D131F] text-xs font-semibold text-slate-400">
                      <th className="py-3 px-4">Nome do Vendedor</th>
                      <th className="py-3 px-4 whitespace-nowrap">
                        Telefone / WhatsApp
                      </th>
                      <th className="py-3 px-4">E-mail</th>
                      <th className="py-3 px-4 whitespace-nowrap">Status</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">
                        Ações
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 text-xs">
                    {filteredSellers.map((seller) => (
                      <tr
                        key={seller.id}
                        className="hover:bg-slate-800/35 transition-colors"
                      >
                        <td className="py-3 px-4 font-semibold text-white">
                          {seller.name}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-300 tabular-nums whitespace-nowrap">
                          {seller.phone || '—'}
                        </td>
                        <td className="py-3 px-4 text-slate-300">
                          {seller.email || '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={togglingSellerId === seller.id}
                            onClick={() => handleToggleSeller(seller)}
                            className={`inline-flex items-center gap-1.5 font-semibold cursor-pointer disabled:opacity-50 ${
                              seller.active
                                ? 'text-emerald-400 hover:text-emerald-300'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                            title="Clique para alternar entre Ativo e Inativo"
                          >
                            {seller.active ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5" />
                            )}
                            <span>{seller.active ? 'Ativo' : 'Inativo'}</span>
                          </button>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditSellerModal(seller)}
                              className="p-1.5 rounded-lg border border-slate-700 hover:border-orange-500 text-slate-300 hover:text-orange-400 transition-colors cursor-pointer"
                              title="Editar vendedor"
                              aria-label={`Editar vendedor ${seller.name}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {perms.canDeleteSellers && (
                              <button
                                type="button"
                                onClick={() => setPendingDeleteSeller(seller)}
                                className="p-1.5 rounded-lg border border-slate-700 hover:border-rose-500 text-slate-300 hover:text-rose-400 transition-colors cursor-pointer"
                                title="Excluir vendedor"
                                aria-label={`Excluir vendedor ${seller.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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

      {/* =================================================================== */}
      {/* SUB-ABA 2: NATUREZA DE OPERAÇÃO (EXCLUSIVO NF-e)                    */}
      {/* =================================================================== */}
      {subTab === 'operation_natures' && perms.canViewOperationNaturesTab && (
        <div className="space-y-4">
          <div className="bg-sky-950/35 border border-sky-500/30 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-sky-100">
            <div className="flex items-start gap-2.5">
              <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>Matriz Fiscal NF-e / NFS-e / Entrada XML:</strong> as naturezas configuradas aqui definem CFOP, Entrada/Saída, finalidade da NF-e, CSOSN/CST padrão e regras de estoque/financeiro para Orçamentos, Licitações e Importação de XML — <strong>nunca</strong> são impressas no PDF do cliente.
              </span>
            </div>
            {operationNatures.length > 0 && operationNatures.length < SUGGESTED_OPERATION_NATURES.length && (
              <button
                type="button"
                onClick={handleSeedSuggestedNatures}
                disabled={isSeedingNatures}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                <span>Completar CFOPs Padrão ({SUGGESTED_OPERATION_NATURES.length})</span>
              </button>
            )}
          </div>

          {/* Barra de Filtros */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={natureSearch}
                onChange={(e) => setNatureSearch(e.target.value)}
                placeholder="Buscar por descrição, CFOP (5102, 5405, 1102) ou CSOSN..."
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
              />
            </div>

            <select
              value={natureDirectionFilter}
              onChange={(e) =>
                setNatureDirectionFilter(
                  e.target.value as 'ALL' | OperationNatureDirection
                )
              }
              aria-label="Filtrar por direção da operação"
              className="bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
            >
              <option value="ALL">Entradas e Saídas</option>
              <option value="saida">Somente Saída (Vendas / Empenhos)</option>
              <option value="entrada">Somente Entrada (XML Compras)</option>
            </select>

            <select
              value={natureTypeFilter}
              onChange={(e) =>
                setNatureTypeFilter(e.target.value as 'ALL' | OperationNatureType)
              }
              aria-label="Filtrar por tipo fiscal"
              className="bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
            >
              <option value="ALL">Todos os tipos</option>
              <option value="peca">Peça (NF-e)</option>
              <option value="servico">Serviço (NFS-e)</option>
              <option value="ambos">Peça e Serviço</option>
            </select>

            <select
              value={natureStatusFilter}
              onChange={(e) =>
                setNatureStatusFilter(
                  e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE'
                )
              }
              aria-label="Filtrar naturezas por status"
              className="bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
            >
              <option value="ALL">Todos os status</option>
              <option value="ACTIVE">Somente Ativas</option>
              <option value="INACTIVE">Somente Inativas</option>
            </select>
          </div>

          {/* Tabela / Estado Vazio */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            {filteredNatures.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <div className="w-11 h-11 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center mx-auto text-slate-400">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <h4 className="text-sm font-bold text-white">
                  {operationNatures.length === 0
                    ? 'Nenhuma natureza de operação cadastrada ainda'
                    : 'Nenhuma natureza encontrada para este filtro'}
                </h4>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Cadastre as naturezas fiscais com CFOP padrão (como 5102, 5405, 1102 e 1403) para agilizar a emissão da NF-e e a entrada de XMLs.
                </p>
                {operationNatures.length === 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleSeedSuggestedNatures}
                      disabled={isSeedingNatures}
                      className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      <span>Carregar {SUGGESTED_OPERATION_NATURES.length} CFOPs Padrão</span>
                    </button>
                    <button
                      type="button"
                      onClick={openCreateNatureModal}
                      className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Cadastrar Primeira Natureza</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 bg-[#0D131F] text-xs font-semibold text-slate-400">
                      <th className="py-3 px-4 whitespace-nowrap">CFOP / Direção</th>
                      <th className="py-3 px-4">Descrição e Regra Fiscal</th>
                      <th className="py-3 px-4 whitespace-nowrap">Tipo / CSOSN</th>
                      <th className="py-3 px-4 whitespace-nowrap">Status</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">
                        Ações
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 text-xs">
                    {filteredNatures.map((nature) => {
                      const resolvedDir =
                        nature.direction || inferOperationDirectionFromCfop(nature.cfop);
                      const resolvedPurpose = nature.nfePurpose || 'normal';
                      const movesStock =
                        typeof nature.movesStock === 'boolean'
                          ? nature.movesStock
                          : nature.type !== 'servico';
                      const generatesFin =
                        typeof nature.generatesFinancial === 'boolean'
                          ? nature.generatesFinancial
                          : true;
                      return (
                      <tr
                        key={nature.id}
                        className="hover:bg-slate-800/35 transition-colors"
                      >
                        <td className="py-3 px-4 whitespace-nowrap align-top">
                          <div className="font-mono font-bold text-orange-400 tabular-nums">
                            {nature.cfop}
                          </div>
                          <div
                            className={`text-[11px] font-medium mt-0.5 ${
                              resolvedDir === 'entrada'
                                ? 'text-cyan-400'
                                : 'text-emerald-400'
                            }`}
                          >
                            {OPERATION_DIRECTION_LABELS[resolvedDir]}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top">
                          <div className="font-semibold text-white">
                            {nature.description}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <span>{NFE_PURPOSE_LABELS[resolvedPurpose]}</span>
                            <span aria-hidden="true">&middot;</span>
                            <span>{movesStock ? 'Movimenta estoque' : 'Sem estoque'}</span>
                            <span aria-hidden="true">&middot;</span>
                            <span>{generatesFin ? 'Gera financeiro' : 'Sem financeiro'}</span>
                          </div>
                          {nature.notes && (
                            <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">
                              Obs. NF-e: {nature.notes}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-300 whitespace-nowrap align-top">
                          <div>{OPERATION_NATURE_TYPE_LABELS[nature.type]}</div>
                          {nature.defaultCsosn && (
                            <div className="text-[11px] font-mono text-sky-400 tabular-nums mt-0.5">
                              CSOSN/CST {nature.defaultCsosn}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap align-top">
                          <button
                            type="button"
                            disabled={togglingNatureId === nature.id}
                            onClick={() => handleToggleNature(nature)}
                            className={`inline-flex items-center gap-1.5 font-semibold cursor-pointer disabled:opacity-50 ${
                              nature.active
                                ? 'text-emerald-400 hover:text-emerald-300'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                            title="Clique para alternar entre Ativa e Inativa"
                          >
                            {nature.active ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5" />
                            )}
                            <span>{nature.active ? 'Ativa' : 'Inativa'}</span>
                          </button>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditNatureModal(nature)}
                              className="p-1.5 rounded-lg border border-slate-700 hover:border-orange-500 text-slate-300 hover:text-orange-400 transition-colors cursor-pointer"
                              title="Editar natureza de operação"
                              aria-label={`Editar natureza ${nature.cfop}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {perms.canDeleteOperationNatures && (
                              <button
                                type="button"
                                onClick={() => setPendingDeleteNature(nature)}
                                className="p-1.5 rounded-lg border border-slate-700 hover:border-rose-500 text-slate-300 hover:text-rose-400 transition-colors cursor-pointer"
                                title="Excluir natureza de operação"
                                aria-label={`Excluir natureza ${nature.cfop}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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

      {/* =================================================================== */}
      {/* MODAL: CRIAR / EDITAR VENDEDOR                                      */}
      {/* =================================================================== */}
      {isSellerModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingSeller ? 'Editar Vendedor' : 'Novo Vendedor'}
        >
          <div
            ref={sellerDialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-800 rounded-xl w-full max-w-md shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h4 className="text-sm font-bold text-white">
                {editingSeller ? 'Editar Vendedor' : 'Cadastrar Novo Vendedor'}
              </h4>
              <button
                type="button"
                onClick={() => !isSavingSeller && setIsSellerModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Fechar modal de vendedor"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitSeller} className="p-5 space-y-4" noValidate>
              <div>
                <label
                  htmlFor="seller-name-input"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Nome do Vendedor *
                </label>
                <input
                  id="seller-name-input"
                  type="text"
                  maxLength={120}
                  value={sellerName}
                  onChange={(e) => {
                    setSellerName(e.target.value);
                    if (sellerErrors.name)
                      setSellerErrors((p) => ({ ...p, name: '' }));
                  }}
                  placeholder="Ex: PAULO, CARLOS HENRIQUE"
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                />
                {sellerErrors.name && (
                  <p className="text-xs text-rose-400 mt-1">{sellerErrors.name}</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="seller-phone-input"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Telefone / WhatsApp (Opcional)
                  </label>
                  <input
                    id="seller-phone-input"
                    type="text"
                    maxLength={40}
                    value={sellerPhone}
                    onChange={(e) => setSellerPhone(e.target.value)}
                    placeholder="Ex: (71) 98749-1709"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs font-mono text-white placeholder-slate-500 outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="seller-email-input"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    E-mail (Opcional)
                  </label>
                  <input
                    id="seller-email-input"
                    type="email"
                    maxLength={200}
                    value={sellerEmail}
                    onChange={(e) => {
                      setSellerEmail(e.target.value);
                      if (sellerErrors.email)
                        setSellerErrors((p) => ({ ...p, email: '' }));
                    }}
                    placeholder="vendedor@empresa.com"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                  />
                  {sellerErrors.email && (
                    <p className="text-xs text-rose-400 mt-1">
                      {sellerErrors.email}
                    </p>
                  )}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sellerActive}
                  onChange={(e) => setSellerActive(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-600 bg-[#0B0F17] accent-orange-500 cursor-pointer"
                />
                <span>Vendedor ativo para seleção em novos orçamentos</span>
              </label>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isSavingSeller}
                  onClick={() => setIsSellerModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingSeller}
                  data-testid="save-seller-submit-btn"
                  className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSavingSeller && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>
                    {editingSeller ? 'Salvar Alterações' : 'Cadastrar Vendedor'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: CRIAR / EDITAR NATUREZA DE OPERAÇÃO                          */}
      {/* =================================================================== */}
      {isNatureModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={
            editingNature
              ? 'Editar Natureza de Operação'
              : 'Nova Natureza de Operação'
          }
        >
          <div
            ref={natureDialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-800 rounded-xl w-full max-w-lg shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h4 className="text-sm font-bold text-white">
                {editingNature
                  ? 'Editar Natureza de Operação (NF-e)'
                  : 'Cadastrar Natureza de Operação (NF-e)'}
              </h4>
              <button
                type="button"
                onClick={() => !isSavingNature && setIsNatureModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Fechar modal de natureza de operação"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitNature} className="p-5 space-y-4" noValidate>
              <div>
                <label
                  htmlFor="nature-description-input"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Descrição da Natureza de Operação *
                </label>
                <input
                  id="nature-description-input"
                  type="text"
                  maxLength={200}
                  value={natureDescription}
                  onChange={(e) => {
                    setNatureDescription(e.target.value);
                    if (natureErrors.description)
                      setNatureErrors((p) => ({ ...p, description: '' }));
                  }}
                  placeholder="Ex: VENDA DE MERCADORIA ADQUIRIDA DE TERCEIROS"
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                />
                {natureErrors.description && (
                  <p className="text-xs text-rose-400 mt-1">
                    {natureErrors.description}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="nature-cfop-input"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    CFOP Padrão (4 dígitos) *
                  </label>
                  <input
                    id="nature-cfop-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={natureCfop}
                    onChange={(e) => {
                      const nextCfop = formatCfopInput(e.target.value);
                      setNatureCfop(nextCfop);
                      if (nextCfop.length >= 1) {
                        setNatureDirection(inferOperationDirectionFromCfop(nextCfop));
                      }
                      if (natureErrors.cfop)
                        setNatureErrors((p) => ({ ...p, cfop: '' }));
                    }}
                    placeholder="Ex: 5102"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs font-mono font-bold text-orange-400 placeholder-slate-500 outline-none tabular-nums"
                  />
                  {natureErrors.cfop && (
                    <p className="text-xs text-rose-400 mt-1">
                      {natureErrors.cfop}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="nature-direction-select"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Direção *
                  </label>
                  <select
                    id="nature-direction-select"
                    value={natureDirection}
                    onChange={(e) =>
                      setNatureDirection(e.target.value as OperationNatureDirection)
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                  >
                    <option value="saida">Saída (Venda / Empenho)</option>
                    <option value="entrada">Entrada (Compra / XML)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="nature-type-select"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Tipo Fiscal *
                  </label>
                  <select
                    id="nature-type-select"
                    value={natureType}
                    onChange={(e) =>
                      setNatureType(e.target.value as OperationNatureType)
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                  >
                    <option value="peca">Peça (NF-e)</option>
                    <option value="servico">Serviço (NFS-e)</option>
                    <option value="ambos">Peça e Serviço</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="nature-purpose-select"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Finalidade da NF-e (SEFAZ)
                  </label>
                  <select
                    id="nature-purpose-select"
                    value={naturePurpose}
                    onChange={(e) =>
                      setNaturePurpose(e.target.value as NfePurposeCode)
                    }
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                  >
                    {(Object.keys(NFE_PURPOSE_LABELS) as NfePurposeCode[]).map(
                      (code) => (
                        <option key={code} value={code}>
                          {NFE_PURPOSE_LABELS[code]}
                        </option>
                      )
                    )}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="nature-csosn-select"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    CSOSN / CST Padrão (Opcional)
                  </label>
                  <select
                    id="nature-csosn-select"
                    value={natureDefaultCsosn}
                    onChange={(e) => setNatureDefaultCsosn(e.target.value)}
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                  >
                    <option value="">Usar CSOSN/CST de cada produto</option>
                    {FISCAL_CSOSN_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  {natureErrors.defaultCsosn && (
                    <p className="text-xs text-rose-400 mt-1">
                      {natureErrors.defaultCsosn}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label
                  htmlFor="nature-notes-input"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Informações Complementares Padrão da NF-e (Opcional)
                </label>
                <input
                  id="nature-notes-input"
                  type="text"
                  maxLength={400}
                  value={natureNotes}
                  onChange={(e) => setNatureNotes(e.target.value)}
                  placeholder="Ex: Documento emitido por ME ou EPP optante pelo Simples Nacional..."
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={natureMovesStock}
                    onChange={(e) => setNatureMovesStock(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-600 bg-[#0B0F17] accent-orange-500 cursor-pointer"
                  />
                  <span>Movimenta estoque</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={natureGeneratesFinancial}
                    onChange={(e) => setNatureGeneratesFinancial(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-600 bg-[#0B0F17] accent-orange-500 cursor-pointer"
                  />
                  <span>Gera lançamento financeiro</span>
                </label>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={natureActive}
                  onChange={(e) => setNatureActive(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-600 bg-[#0B0F17] accent-orange-500 cursor-pointer"
                />
                <span>Natureza ativa para seleção na seção NF-e</span>
              </label>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isSavingNature}
                  onClick={() => setIsNatureModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingNature}
                  data-testid="save-operation-nature-submit-btn"
                  className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSavingNature && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>
                    {editingNature ? 'Salvar Alterações' : 'Cadastrar Natureza'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmação de Exclusão — Vendedor */}
      {pendingDeleteSeller && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#111827] border border-slate-800 rounded-xl w-full max-w-sm p-5 space-y-4">
            <h4 className="text-sm font-bold text-white">Excluir Vendedor?</h4>
            <p className="text-xs text-slate-300">
              Deseja remover <strong>{pendingDeleteSeller.name}</strong> do cadastro de vendedores? Orçamentos anteriores continuarão preservando o nome gravado.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(isDeletingSellerId)}
                onClick={() => setPendingDeleteSeller(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={Boolean(isDeletingSellerId)}
                onClick={handleConfirmDeleteSeller}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isDeletingSellerId && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Excluir</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmação de Exclusão — Natureza de Operação */}
      {pendingDeleteNature && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#111827] border border-slate-800 rounded-xl w-full max-w-sm p-5 space-y-4">
            <h4 className="text-sm font-bold text-white">
              Excluir Natureza de Operação?
            </h4>
            <p className="text-xs text-slate-300">
              Deseja remover{' '}
              <strong className="font-mono text-orange-400">
                {pendingDeleteNature.cfop}
              </strong>{' '}
              — <strong>{pendingDeleteNature.description}</strong>?
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(isDeletingNatureId)}
                onClick={() => setPendingDeleteNature(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={Boolean(isDeletingNatureId)}
                onClick={handleConfirmDeleteNature}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isDeletingNatureId && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Excluir</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
