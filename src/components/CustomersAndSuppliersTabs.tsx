import React, { useMemo, useState } from 'react';
import {
  Building2,
  Truck,
  Plus,
  Search,
  Pencil,
  Trash2,
  CheckCircle2,
  XCircle,
  X,
  Loader2,
  AlertTriangle,
  Landmark,
  Factory,
  User,
  ChevronDown,
  ChevronUp,
  History,
} from 'lucide-react';
import {
  MAX_CUSTOMER_FLEET_ITEMS,
  findDuplicatePlateConflict,
  formatFleetVehicleSummary,
  generateFleetVehicleId,
  mergeVehicleIntoCustomerFleet,
  validateCustomerDraft,
  validateSupplierDraft,
  type CustomerFleetVehicle,
  type CustomerItem,
  type CustomerType,
  type SupplierItem,
} from '../erp/customerSupplierRegistrations';
import type { CepLookupResult, CnpjLookupResult } from '../erp/brazilLookup';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import { CepLookupField, CnpjLookupField } from './BrazilLookupInputs';
import { DeliveryLeadTimeSelect } from './DeliveryLeadTimeSelect';

// ============================================================================
// SUB-ABA: CLIENTES (+ FROTA DE VEÍCULOS E MÁQUINAS)
// ============================================================================

export interface CustomersSubTabProps {
  customers: CustomerItem[];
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
  onFeedback: (fb: { type: 'success' | 'error'; message: string } | null) => void;
  externalCreateTriggerNonce?: number;
  canEdit?: boolean;
  canDelete?: boolean;
  onOpenVehicleDossier?: (plate: string) => void;
}

export const CustomersSubTab: React.FC<CustomersSubTabProps> = ({
  customers,
  onSaveCustomer,
  onToggleCustomerActive,
  onDeleteCustomer,
  onFeedback,
  externalCreateTriggerNonce = 0,
  canEdit = true,
  canDelete = true,
  onOpenVehicleDossier,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | CustomerType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>(
    'ALL'
  );

  // Modal Cliente
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerItem | null>(null);
  const [customerType, setCustomerType] = useState<CustomerType>('empresa_privada');
  const [name, setName] = useState('');
  const [tradeName, setTradeName] = useState('');
  const [document, setDocument] = useState('');
  const [stateRegistration, setStateRegistration] = useState('');
  const [phone, setPhone] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [zipCode, setZipCode] = useState('');
  const [address, setAddress] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [cityState, setCityState] = useState('');
  const [notes, setNotes] = useState('');
  const [active, setActive] = useState(true);
  const [fleet, setFleet] = useState<CustomerFleetVehicle[]>([]);

  // Campos de adição rápida de veículo/máquina na frota
  const [vehModel, setVehModel] = useState('');
  const [vehEngine, setVehEngine] = useState('');
  const [vehYear, setVehYear] = useState('');
  const [vehPlate, setVehPlate] = useState('');
  const [vehChassis, setVehChassis] = useState('');
  const [vehFleetCode, setVehFleetCode] = useState('');
  const [fleetError, setFleetError] = useState<string | null>(null);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showCustomerExtra, setShowCustomerExtra] = useState(false);
  const [showCustomerFleet, setShowCustomerFleet] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CustomerItem | null>(null);
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);

  const openCreateModal = () => {
    setEditingCustomer(null);
    setCustomerType('empresa_privada');
    setName('');
    setTradeName('');
    setDocument('');
    setStateRegistration('');
    setPhone('');
    setContactName('');
    setEmail('');
    setZipCode('');
    setAddress('');
    setNeighborhood('');
    setCityState('');
    setNotes('');
    setActive(true);
    setFleet([]);
    setVehModel('');
    setVehEngine('');
    setVehYear('');
    setVehPlate('');
    setVehChassis('');
    setVehFleetCode('');
    setFleetError(null);
    setShowCustomerExtra(false);
    setShowCustomerFleet(false);
    setErrors({});
    setIsModalOpen(true);
  };

  // Dispara abertura via botão do cabeçalho da aba Cadastros
  const prevTriggerRef = React.useRef(externalCreateTriggerNonce);
  React.useEffect(() => {
    if (externalCreateTriggerNonce !== prevTriggerRef.current) {
      prevTriggerRef.current = externalCreateTriggerNonce;
      openCreateModal();
    }
  }, [externalCreateTriggerNonce]);

  const openEditModal = (customer: CustomerItem) => {
    setEditingCustomer(customer);
    setCustomerType(customer.customerType);
    setName(customer.name);
    setTradeName(customer.tradeName || '');
    setDocument(customer.document || '');
    setStateRegistration(customer.stateRegistration || '');
    setPhone(customer.phone || '');
    setContactName(customer.contactName || '');
    setEmail(customer.email || '');
    setZipCode(customer.zipCode || '');
    setAddress(customer.address || '');
    setNeighborhood(customer.neighborhood || '');
    setCityState(customer.cityState || '');
    setNotes(customer.notes || '');
    setActive(customer.active);
    setFleet(customer.fleet || []);
    setVehModel('');
    setVehEngine('');
    setVehYear('');
    setVehPlate('');
    setVehChassis('');
    setVehFleetCode('');
    setFleetError(null);
    setShowCustomerExtra(false);
    setShowCustomerFleet((customer.fleet?.length || 0) > 0);
    setErrors({});
    setIsModalOpen(true);
  };

  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isModalOpen,
    onClose: () => {
      if (!isSaving) setIsModalOpen(false);
    },
  });

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (typeFilter !== 'ALL' && c.customerType !== typeFilter) return false;
      if (statusFilter === 'ACTIVE' && !c.active) return false;
      if (statusFilter === 'INACTIVE' && c.active) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.tradeName || '').toLowerCase().includes(q) ||
        (c.document || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.cityState || '').toLowerCase().includes(q) ||
        c.fleet.some(
          (v) =>
            v.model.toLowerCase().includes(q) ||
            (v.licensePlate || '').toLowerCase().includes(q) ||
            (v.chassis || '').toLowerCase().includes(q)
        )
      );
    });
  }, [customers, search, typeFilter, statusFilter]);

  const handleCnpjFound = (res: CnpjLookupResult) => {
    setDocument(res.cnpj);
    if (res.razaoSocial) setName(res.razaoSocial);
    if (res.nomeFantasia) setTradeName(res.nomeFantasia);
    if (res.isPublicAgency) {
      setCustomerType('orgao_publico');
      if (!stateRegistration.trim()) setStateRegistration('ISENTO');
    } else if (customerType === 'consumidor_pf') {
      setCustomerType('empresa_privada');
    }
    if (res.phone && !phone.trim()) setPhone(res.phone);
    if (res.email && !email.trim()) setEmail(res.email);
    if (res.zipCode) setZipCode(res.zipCode);
    if (res.address) setAddress(res.address);
    if (res.neighborhood) setNeighborhood(res.neighborhood);
    if (res.cityState) setCityState(res.cityState);
  };

  const handleCepFound = (res: CepLookupResult) => {
    setZipCode(res.cep);
    if (res.address) setAddress(res.address);
    if (res.neighborhood) setNeighborhood(res.neighborhood);
    if (res.cityState) setCityState(res.cityState);
  };

  const livePlateConflict = useMemo(() => {
    if (!vehPlate.trim()) return null;
    return findDuplicatePlateConflict(customers, vehPlate, {
      currentCustomerId: editingCustomer?.id,
      currentFleet: fleet,
    });
  }, [customers, vehPlate, editingCustomer?.id, fleet]);

  const handleAddFleetVehicle = () => {
    const model = vehModel.trim();
    if (!model) {
      setFleetError('Informe o modelo do veículo ou máquina antes de adicionar.');
      return;
    }
    if (vehPlate.trim()) {
      const conflict = findDuplicatePlateConflict(customers, vehPlate, {
        currentCustomerId: editingCustomer?.id,
        currentFleet: fleet,
      });
      if (conflict?.scope === 'same_customer') {
        setFleetError(
          `A placa ${vehPlate.trim().toUpperCase()} já está na frota deste cliente (${conflict.vehicle.model}).`
        );
        return;
      }
    }
    if (fleet.length >= MAX_CUSTOMER_FLEET_ITEMS) {
      setFleetError(`Limite máximo de ${MAX_CUSTOMER_FLEET_ITEMS} veículos por cliente atingido.`);
      return;
    }
    const newItem: CustomerFleetVehicle = {
      id: generateFleetVehicleId(),
      model: model.slice(0, 140),
      ...(vehEngine.trim() ? { engine: vehEngine.trim().slice(0, 80) } : {}),
      ...(vehYear.trim() ? { year: vehYear.trim().slice(0, 20) } : {}),
      ...(vehPlate.trim()
        ? { licensePlate: vehPlate.trim().toUpperCase().slice(0, 24) }
        : {}),
      ...(vehChassis.trim()
        ? { chassis: vehChassis.trim().toUpperCase().slice(0, 60) }
        : {}),
      ...(vehFleetCode.trim()
        ? { fleetCode: vehFleetCode.trim().toUpperCase().slice(0, 40) }
        : {}),
    };
    setFleet((prev) => [...prev, newItem]);
    setVehModel('');
    setVehEngine('');
    setVehYear('');
    setVehPlate('');
    setVehChassis('');
    setVehFleetCode('');
    setFleetError(null);
  };

  const handleRemoveFleetVehicle = (vehId: string) => {
    setFleet((prev) => prev.filter((v) => v.id !== vehId));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Se o usuário digitou um veículo nos campos mas esqueceu de clicar em "+ Adicionar",
    // mescla automaticamente na frota sem duplicar por placa normalizada.
    let finalFleet = fleet;
    if (vehModel.trim()) {
      finalFleet = mergeVehicleIntoCustomerFleet(fleet, {
        model: vehModel.trim(),
        engine: vehEngine.trim() || undefined,
        year: vehYear.trim() || undefined,
        licensePlate: vehPlate.trim().toUpperCase() || undefined,
        chassis: vehChassis.trim().toUpperCase() || undefined,
        fleetCode: vehFleetCode.trim().toUpperCase() || undefined,
      }).fleet;
    }

    const draft = {
      customerType,
      name: name.trim(),
      tradeName: tradeName.trim() || undefined,
      document: document.trim() || undefined,
      stateRegistration: stateRegistration.trim() || undefined,
      phone: phone.trim() || undefined,
      contactName: contactName.trim() || undefined,
      email: email.trim() || undefined,
      zipCode: zipCode.trim() || undefined,
      address: address.trim() || undefined,
      neighborhood: neighborhood.trim() || undefined,
      cityState: cityState.trim() || undefined,
      fleet: finalFleet,
      notes: notes.trim() || undefined,
      active,
    };

    const validation = validateCustomerDraft(draft);
    if (!validation.valid) {
      if (validation.errors.email) {
        setShowCustomerExtra(true);
      }
      setErrors(validation.errors);
      return;
    }

    setIsSaving(true);
    setErrors({});
    try {
      const res = await onSaveCustomer(draft, editingCustomer?.id);
      onFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
      if (res.ok) setIsModalOpen(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggle = async (customer: CustomerItem) => {
    setTogglingId(customer.id);
    try {
      const res = await onToggleCustomerActive(customer);
      onFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeletingId(pendingDelete.id);
    try {
      const res = await onDeleteCustomer(pendingDelete);
      onFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
      setPendingDelete(null);
    } finally {
      setIsDeletingId(null);
    }
  };

  const renderTypeLabel = (type: CustomerType) => {
    if (type === 'orgao_publico') {
      return (
        <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
          <Landmark className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Órgão Público</span>
        </span>
      );
    }
    if (type === 'empresa_privada') {
      return (
        <span className="inline-flex items-center gap-1 text-sky-300 font-medium">
          <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Empresa Privada</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-slate-300 font-medium">
        <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Consumidor PF</span>
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Barra de Filtros */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar cliente por nome, CNPJ/CPF, cidade, telefone ou placa da frota..."
            data-testid="customers-search-input"
            className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
          />
        </div>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'ALL' | CustomerType)}
          aria-label="Filtrar clientes por perfil"
          className="bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
        >
          <option value="ALL">Todos os perfis</option>
          <option value="orgao_publico">Órgãos Públicos</option>
          <option value="empresa_privada">Empresas Privadas (PJ)</option>
          <option value="consumidor_pf">Consumidores (PF)</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')
          }
          aria-label="Filtrar clientes por status"
          className="bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
        >
          <option value="ALL">Todos os status</option>
          <option value="ACTIVE">Somente Ativos</option>
          <option value="INACTIVE">Somente Inativos</option>
        </select>
      </div>

      {/* Tabela / Estado Vazio */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        {filteredCustomers.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="w-11 h-11 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center mx-auto text-slate-400">
              <Building2 className="w-5 h-5" />
            </div>
            <h4 className="text-sm font-bold text-white">
              {customers.length === 0
                ? 'Nenhum cliente ou órgão público cadastrado ainda'
                : 'Nenhum cliente encontrado para este filtro'}
            </h4>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Cadastre clientes privados, consumidores e órgãos públicos com preenchimento automático de CNPJ e CEP, e guarde a frota de veículos e máquinas para puxar em 1 clique nos orçamentos.
            </p>
            {customers.length === 0 && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-1 px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Cadastrar Primeiro Cliente</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0D131F] text-xs font-semibold text-slate-400">
                  <th className="py-3 px-4">Cliente / Razão Social</th>
                  <th className="py-3 px-4 whitespace-nowrap">Perfil &amp; Documento</th>
                  <th className="py-3 px-4">Contato &amp; Cidade</th>
                  <th className="py-3 px-4 whitespace-nowrap">Frota / Máquinas</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-xs">
                {filteredCustomers.map((customer) => (
                  <tr
                    key={customer.id}
                    className="hover:bg-slate-800/35 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <p className="font-semibold text-white">{customer.name}</p>
                      {customer.tradeName &&
                        customer.tradeName.toLowerCase() !==
                          customer.name.toLowerCase() && (
                          <p className="text-[11px] text-slate-400">
                            {customer.tradeName}
                          </p>
                        )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="space-y-0.5">
                        <div>{renderTypeLabel(customer.customerType)}</div>
                        <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                          {customer.document || 'Sem documento'}
                        </p>
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <p className="text-slate-200 font-mono tabular-nums">
                        {customer.phone || '—'}
                        {customer.contactName ? ` · ${customer.contactName}` : ''}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {customer.cityState || customer.address || 'Endereço não informado'}
                      </p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {customer.fleet.length > 0 ? (
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <p className="font-mono font-semibold text-orange-400 tabular-nums">
                              {customer.fleet.length} veículo
                              {customer.fleet.length === 1 ? '' : 's'}
                            </p>
                            {onOpenVehicleDossier &&
                              customer.fleet.find((v) => v.licensePlate)?.licensePlate && (
                                <button
                                  type="button"
                                  data-testid={`customer-row-dossier-btn-${customer.id}`}
                                  onClick={() => {
                                    const plate = customer.fleet.find(
                                      (v) => v.licensePlate
                                    )?.licensePlate;
                                    if (plate) onOpenVehicleDossier(plate);
                                  }}
                                  title="Abrir Prontuário da Placa na Oficina"
                                  className="text-[11px] font-semibold text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <History className="w-3 h-3" />
                                  <span>Prontuário</span>
                                </button>
                              )}
                          </div>
                          <p className="text-[11px] text-slate-400 max-w-[200px] truncate">
                            {customer.fleet[0].model}
                            {customer.fleet[0].licensePlate
                              ? ` (${customer.fleet[0].licensePlate})`
                              : ''}
                          </p>
                        </div>
                      ) : (
                        <span className="text-slate-500">Sem frota</span>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {canEdit ? (
                        <button
                          type="button"
                          disabled={togglingId === customer.id}
                          onClick={() => void handleToggle(customer)}
                          className={`inline-flex items-center gap-1.5 font-semibold cursor-pointer disabled:opacity-50 ${
                            customer.active
                              ? 'text-emerald-400 hover:text-emerald-300'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {customer.active ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5" />
                          )}
                          <span>{customer.active ? 'Ativo' : 'Inativo'}</span>
                        </button>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1.5 font-semibold ${
                            customer.active ? 'text-emerald-400' : 'text-slate-400'
                          }`}
                        >
                          {customer.active ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5" />
                          )}
                          <span>{customer.active ? 'Ativo' : 'Inativo'}</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {canEdit || canDelete ? (
                        <div className="inline-flex items-center gap-1.5">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openEditModal(customer)}
                              className="p-1.5 rounded-lg border border-slate-700 hover:border-orange-500 text-slate-300 hover:text-orange-400 transition-colors cursor-pointer"
                              title="Editar cliente e frota"
                              aria-label={`Editar cliente ${customer.name}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setPendingDelete(customer)}
                              className="p-1.5 rounded-lg border border-slate-700 hover:border-rose-500 text-slate-300 hover:text-rose-400 transition-colors cursor-pointer"
                              title="Excluir cliente"
                              aria-label={`Excluir cliente ${customer.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-500">Somente leitura</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* MODAL CRIAR / EDITAR CLIENTE + FROTA */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingCustomer ? 'Editar Cliente' : 'Novo Cliente'}
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-800 rounded-xl w-full max-w-3xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between shrink-0">
              <div>
                <h4 className="text-sm font-bold text-white">
                  {editingCustomer
                    ? 'Editar Cliente & Frota'
                    : 'Cadastrar Novo Cliente ou Órgão Público'}
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Digite o CNPJ (14 dígitos) ou CEP (8 dígitos) para preenchimento automático.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isSaving && setIsModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Fechar modal de cliente"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              className="flex flex-col flex-1 overflow-hidden"
              noValidate
            >
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                {/* Essencial: Perfil, CNPJ (auto-preenchimento), Nome e Telefone */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-5">
                    <label
                      htmlFor="cust-type-select"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Perfil *
                    </label>
                    <select
                      id="cust-type-select"
                      value={customerType}
                      onChange={(e) => {
                        const next = e.target.value as CustomerType;
                        setCustomerType(next);
                        if (next === 'orgao_publico' && !stateRegistration.trim()) {
                          setStateRegistration('ISENTO');
                        }
                      }}
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                    >
                      <option value="orgao_publico">Órgão Público (Estado / Prefeitura)</option>
                      <option value="empresa_privada">Empresa Privada (PJ)</option>
                      <option value="consumidor_pf">Consumidor (Pessoa Física)</option>
                    </select>
                  </div>

                  <div className="sm:col-span-7">
                    <label
                      htmlFor="cust-doc-input"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      CPF / CNPJ (Busca automática)
                    </label>
                    <CnpjLookupField
                      id="cust-doc-input"
                      value={document}
                      onChange={setDocument}
                      onCnpjFound={handleCnpjFound}
                      dataTestId="customer-cnpj-input"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-8">
                    <label
                      htmlFor="cust-name-input"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Razão Social / Nome Completo *
                    </label>
                    <input
                      id="cust-name-input"
                      type="text"
                      maxLength={160}
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        if (errors.name) setErrors((p) => ({ ...p, name: '' }));
                      }}
                      placeholder="Ex: TRANSPORTADORA SILVA LTDA"
                      data-testid="customer-name-input"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                    />
                    {errors.name && (
                      <p className="text-xs text-rose-400 mt-1">{errors.name}</p>
                    )}
                  </div>

                  <div className="sm:col-span-4">
                    <label
                      htmlFor="cust-phone-input"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      WhatsApp / Telefone
                    </label>
                    <input
                      id="cust-phone-input"
                      type="text"
                      maxLength={40}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="(71) 99999-0000"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs font-mono text-white placeholder-slate-500 outline-none"
                    />
                  </div>
                </div>

                {/* Bloco 1-clique: Endereço, Contato, IE e Observações */}
                <div className="rounded-lg border border-slate-800 bg-[#0B0F17]/60 px-3.5 py-2.5 space-y-3">
                  <button
                    type="button"
                    data-testid="toggle-customer-extra-btn"
                    onClick={() => setShowCustomerExtra((prev) => !prev)}
                    className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-semibold text-slate-200 shrink-0">
                        Endereço, Contato, Fantasia e Obs.
                      </span>
                      {!showCustomerExtra &&
                        [cityState, contactName, email].filter((x) => x.trim()).length > 0 && (
                          <span className="text-[11px] text-orange-300 truncate">
                            · {[cityState, contactName, email].filter((x) => x.trim()).join(' · ')}
                          </span>
                        )}
                    </div>
                    {showCustomerExtra ? (
                      <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {showCustomerExtra && (
                    <div className="space-y-3 pt-2.5 border-t border-slate-800">
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-7">
                          <label
                            htmlFor="cust-trade-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Nome Fantasia / Secretaria
                          </label>
                          <input
                            id="cust-trade-input"
                            type="text"
                            maxLength={160}
                            value={tradeName}
                            onChange={(e) => setTradeName(e.target.value)}
                            placeholder="Ex: Secretaria de Infraestrutura"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                        <div className="sm:col-span-5">
                          <label
                            htmlFor="cust-ie-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Inscrição Estadual
                          </label>
                          <input
                            id="cust-ie-input"
                            type="text"
                            maxLength={40}
                            value={stateRegistration}
                            onChange={(e) => setStateRegistration(e.target.value)}
                            placeholder="ISENTO"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs font-mono text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="cust-contact-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Responsável / Compras
                          </label>
                          <input
                            id="cust-contact-input"
                            type="text"
                            maxLength={120}
                            value={contactName}
                            onChange={(e) => setContactName(e.target.value)}
                            placeholder="Ex: João — Setor de Compras"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="cust-email-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            E-mail
                          </label>
                          <input
                            id="cust-email-input"
                            type="email"
                            maxLength={200}
                            value={email}
                            onChange={(e) => {
                              setEmail(e.target.value);
                              if (errors.email) setErrors((p) => ({ ...p, email: '' }));
                            }}
                            placeholder="compras@empresa.com.br"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                          {errors.email && (
                            <p className="text-xs text-rose-400 mt-1">{errors.email}</p>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-4">
                          <label
                            htmlFor="cust-cep-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            CEP (Auto)
                          </label>
                          <CepLookupField
                            id="cust-cep-input"
                            value={zipCode}
                            onChange={setZipCode}
                            onAddressFound={handleCepFound}
                            dataTestId="customer-cep-input"
                          />
                        </div>
                        <div className="sm:col-span-8">
                          <label
                            htmlFor="cust-address-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Logradouro, Número e Complemento
                          </label>
                          <input
                            id="cust-address-input"
                            type="text"
                            maxLength={200}
                            value={address}
                            onChange={(e) => setAddress(e.target.value)}
                            placeholder="Rua, Avenida, Número..."
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="cust-neighborhood-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Bairro
                          </label>
                          <input
                            id="cust-neighborhood-input"
                            type="text"
                            maxLength={120}
                            value={neighborhood}
                            onChange={(e) => setNeighborhood(e.target.value)}
                            placeholder="Bairro"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="cust-citystate-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Cidade / UF
                          </label>
                          <input
                            id="cust-citystate-input"
                            type="text"
                            maxLength={120}
                            value={cityState}
                            onChange={(e) => setCityState(e.target.value)}
                            placeholder="Ex: Salvador - BA"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="cust-notes-input"
                          className="block text-xs font-medium text-slate-300 mb-1"
                        >
                          Observações Internas
                        </label>
                        <textarea
                          id="cust-notes-input"
                          rows={2}
                          maxLength={600}
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          placeholder="Condições de entrega, setor responsável, horários..."
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none resize-none"
                        />
                      </div>

                      <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={(e) => setActive(e.target.checked)}
                          className="w-4 h-4 rounded border-slate-600 bg-[#0B0F17] accent-orange-500 cursor-pointer"
                        />
                        <span>Cliente ativo para busca rápida nos orçamentos</span>
                      </label>
                    </div>
                  )}
                </div>

                {/* Bloco 1-clique: Frota de Veículos e Máquinas */}
                <div className="rounded-lg border border-slate-800 bg-[#0B0F17]/60 px-3.5 py-2.5 space-y-3">
                  <button
                    type="button"
                    data-testid="toggle-customer-fleet-btn"
                    onClick={() => setShowCustomerFleet((prev) => !prev)}
                    className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2 text-xs">
                      <Truck className="w-4 h-4 text-orange-400 shrink-0" aria-hidden="true" />
                      <span className="font-semibold text-slate-200">
                        Frota de Veículos e Máquinas
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                        · {fleet.length}/{MAX_CUSTOMER_FLEET_ITEMS}
                      </span>
                    </div>
                    {showCustomerFleet ? (
                      <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {showCustomerFleet && (
                    <div className="space-y-3 pt-2.5 border-t border-slate-800">
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <input
                          type="text"
                          maxLength={140}
                          value={vehModel}
                          onChange={(e) => {
                            setVehModel(e.target.value);
                            if (fleetError) setFleetError(null);
                          }}
                          placeholder="Modelo / Máquina (ex: JCB 3CX)"
                          data-testid="fleet-model-input"
                          className="sm:col-span-4 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white placeholder-slate-500 outline-none"
                        />
                        <input
                          type="text"
                          maxLength={80}
                          value={vehEngine}
                          onChange={(e) => setVehEngine(e.target.value)}
                          placeholder="Motor"
                          className="sm:col-span-2 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs text-white placeholder-slate-500 outline-none"
                        />
                        <input
                          type="text"
                          maxLength={24}
                          value={vehPlate}
                          onChange={(e) => setVehPlate(e.target.value.toUpperCase())}
                          placeholder="Placa"
                          data-testid="fleet-plate-input"
                          className="sm:col-span-2 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs font-mono text-white placeholder-slate-500 outline-none"
                        />
                        <input
                          type="text"
                          maxLength={60}
                          value={vehChassis}
                          onChange={(e) => setVehChassis(e.target.value.toUpperCase())}
                          placeholder="Chassi / Série"
                          className="sm:col-span-2 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2.5 py-2 text-xs font-mono text-white placeholder-slate-500 outline-none"
                        />
                        <input
                          type="text"
                          maxLength={20}
                          value={vehYear}
                          onChange={(e) => setVehYear(e.target.value)}
                          placeholder="Ano"
                          className="sm:col-span-1 bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-2 py-2 text-xs font-mono text-white placeholder-slate-500 outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleAddFleetVehicle}
                          data-testid="add-fleet-vehicle-btn"
                          className="sm:col-span-1 px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-orange-500 text-slate-200 hover:text-slate-950 border border-slate-700 hover:border-orange-500 font-bold text-xs inline-flex items-center justify-center cursor-pointer transition-colors"
                          title="Adicionar veículo/máquina à frota"
                          aria-label="Adicionar veículo à frota"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>

                      {fleetError && (
                        <p className="text-[11px] text-rose-400">{fleetError}</p>
                      )}

                      {!fleetError && livePlateConflict && (
                        <p
                          data-testid="fleet-plate-conflict-warning"
                          className={`text-[11px] flex items-center gap-1.5 ${
                            livePlateConflict.scope === 'same_customer'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                          }`}
                        >
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {livePlateConflict.scope === 'same_customer'
                              ? `A placa ${vehPlate.trim().toUpperCase()} já existe na frota deste cliente (${livePlateConflict.vehicle.model}).`
                              : `Atenção: a placa ${vehPlate.trim().toUpperCase()} já está cadastrada no cliente "${livePlateConflict.customerName}" (${livePlateConflict.vehicle.model}).`}
                          </span>
                        </p>
                      )}

                      {fleet.length > 0 ? (
                        <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-[#111827]">
                          {fleet.map((vehicle) => (
                            <div
                              key={vehicle.id}
                              className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-white truncate">
                                  {vehicle.model}
                                </p>
                                <p className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
                                  {formatFleetVehicleSummary(vehicle)}
                                  {vehicle.engine ? ` · Motor ${vehicle.engine}` : ''}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {onOpenVehicleDossier && vehicle.licensePlate && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setIsModalOpen(false);
                                      onOpenVehicleDossier(vehicle.licensePlate!);
                                    }}
                                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-sky-300 hover:text-sky-200 inline-flex items-center gap-1 cursor-pointer"
                                    title={`Ver prontuário da placa ${vehicle.licensePlate}`}
                                  >
                                    <History className="w-3 h-3" />
                                    <span>Prontuário</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleRemoveFleetVehicle(vehicle.id)}
                                  className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer shrink-0"
                                  title="Remover da frota"
                                  aria-label={`Remover ${vehicle.model} da frota`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-500">
                          Nenhum veículo adicionado. Você também pode salvar veículos direto pelo orçamento.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-slate-800 bg-[#0B0F17]/95 backdrop-blur-md flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setIsModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  data-testid="save-customer-submit-btn"
                  className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {editingCustomer ? 'Salvar Alterações' : 'Cadastrar Cliente'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONFIRMAÇÃO EXCLUSÃO CLIENTE */}
      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar exclusão de cliente"
        >
          <div className="bg-[#111827] border border-slate-800 rounded-xl w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-white">Excluir cliente?</h4>
                <p className="text-xs text-slate-300">
                  Deseja remover <strong>{pendingDelete.name}</strong> e seus{' '}
                  {pendingDelete.fleet.length} veículo(s) cadastrados? Os orçamentos
                  antigos já emitidos não serão apagados.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={Boolean(isDeletingId)}
                onClick={() => setPendingDelete(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={Boolean(isDeletingId)}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isDeletingId && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Excluir Cliente</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// SUB-ABA: FORNECEDORES
// ============================================================================

export interface SuppliersSubTabProps {
  suppliers: SupplierItem[];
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
  onFeedback: (fb: { type: 'success' | 'error'; message: string } | null) => void;
  externalCreateTriggerNonce?: number;
  canEdit?: boolean;
  canDelete?: boolean;
}

export const SuppliersSubTab: React.FC<SuppliersSubTabProps> = ({
  suppliers,
  onSaveSupplier,
  onToggleSupplierActive,
  onDeleteSupplier,
  onFeedback,
  externalCreateTriggerNonce = 0,
  canEdit = true,
  canDelete = true,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>(
    'ALL'
  );

  // Modal Fornecedor
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<SupplierItem | null>(null);
  const [name, setName] = useState('');
  const [tradeName, setTradeName] = useState('');
  const [document, setDocument] = useState('');
  const [stateRegistration, setStateRegistration] = useState('');
  const [phone, setPhone] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [zipCode, setZipCode] = useState('');
  const [address, setAddress] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [cityState, setCityState] = useState('');
  const [categories, setCategories] = useState('');
  const [deliveryLeadTime, setDeliveryLeadTime] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('');
  const [notes, setNotes] = useState('');
  const [active, setActive] = useState(true);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showSupplierExtra, setShowSupplierExtra] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<SupplierItem | null>(null);
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);

  const openCreateModal = () => {
    setEditingSupplier(null);
    setName('');
    setTradeName('');
    setDocument('');
    setStateRegistration('');
    setPhone('');
    setContactName('');
    setEmail('');
    setZipCode('');
    setAddress('');
    setNeighborhood('');
    setCityState('');
    setCategories('');
    setDeliveryLeadTime('');
    setPaymentTerms('');
    setNotes('');
    setActive(true);
    setShowSupplierExtra(false);
    setErrors({});
    setIsModalOpen(true);
  };

  const prevTriggerRef = React.useRef(externalCreateTriggerNonce);
  React.useEffect(() => {
    if (externalCreateTriggerNonce !== prevTriggerRef.current) {
      prevTriggerRef.current = externalCreateTriggerNonce;
      openCreateModal();
    }
  }, [externalCreateTriggerNonce]);

  const openEditModal = (supplier: SupplierItem) => {
    setEditingSupplier(supplier);
    setName(supplier.name);
    setTradeName(supplier.tradeName || '');
    setDocument(supplier.document || '');
    setStateRegistration(supplier.stateRegistration || '');
    setPhone(supplier.phone || '');
    setContactName(supplier.contactName || '');
    setEmail(supplier.email || '');
    setZipCode(supplier.zipCode || '');
    setAddress(supplier.address || '');
    setNeighborhood(supplier.neighborhood || '');
    setCityState(supplier.cityState || '');
    setCategories(supplier.categories || '');
    setDeliveryLeadTime(supplier.deliveryLeadTime || '');
    setPaymentTerms(supplier.paymentTerms || '');
    setNotes(supplier.notes || '');
    setActive(supplier.active);
    setShowSupplierExtra(false);
    setErrors({});
    setIsModalOpen(true);
  };

  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isModalOpen,
    onClose: () => {
      if (!isSaving) setIsModalOpen(false);
    },
  });

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (statusFilter === 'ACTIVE' && !s.active) return false;
      if (statusFilter === 'INACTIVE' && s.active) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.tradeName || '').toLowerCase().includes(q) ||
        (s.document || '').toLowerCase().includes(q) ||
        (s.phone || '').toLowerCase().includes(q) ||
        (s.categories || '').toLowerCase().includes(q) ||
        (s.cityState || '').toLowerCase().includes(q)
      );
    });
  }, [suppliers, search, statusFilter]);

  const handleCnpjFound = (res: CnpjLookupResult) => {
    setDocument(res.cnpj);
    if (res.razaoSocial) setName(res.razaoSocial);
    if (res.nomeFantasia) setTradeName(res.nomeFantasia);
    if (res.phone && !phone.trim()) setPhone(res.phone);
    if (res.email && !email.trim()) setEmail(res.email);
    if (res.zipCode) setZipCode(res.zipCode);
    if (res.address) setAddress(res.address);
    if (res.neighborhood) setNeighborhood(res.neighborhood);
    if (res.cityState) setCityState(res.cityState);
  };

  const handleCepFound = (res: CepLookupResult) => {
    setZipCode(res.cep);
    if (res.address) setAddress(res.address);
    if (res.neighborhood) setNeighborhood(res.neighborhood);
    if (res.cityState) setCityState(res.cityState);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const draft = {
      name: name.trim(),
      tradeName: tradeName.trim() || undefined,
      document: document.trim() || undefined,
      stateRegistration: stateRegistration.trim() || undefined,
      phone: phone.trim() || undefined,
      contactName: contactName.trim() || undefined,
      email: email.trim() || undefined,
      zipCode: zipCode.trim() || undefined,
      address: address.trim() || undefined,
      neighborhood: neighborhood.trim() || undefined,
      cityState: cityState.trim() || undefined,
      categories: categories.trim() || undefined,
      deliveryLeadTime: deliveryLeadTime.trim() || undefined,
      paymentTerms: paymentTerms.trim() || undefined,
      notes: notes.trim() || undefined,
      active,
    };

    const validation = validateSupplierDraft(draft);
    if (!validation.valid) {
      if (validation.errors.email) {
        setShowSupplierExtra(true);
      }
      setErrors(validation.errors);
      return;
    }

    setIsSaving(true);
    setErrors({});
    try {
      const res = await onSaveSupplier(draft, editingSupplier?.id);
      onFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
      if (res.ok) setIsModalOpen(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggle = async (supplier: SupplierItem) => {
    setTogglingId(supplier.id);
    try {
      const res = await onToggleSupplierActive(supplier);
      onFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeletingId(pendingDelete.id);
    try {
      const res = await onDeleteSupplier(pendingDelete);
      onFeedback({ type: res.ok ? 'success' : 'error', message: res.message });
      setPendingDelete(null);
    } finally {
      setIsDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Barra de Filtros */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar fornecedor por nome, CNPJ, linha/marca fornecida ou cidade..."
            data-testid="suppliers-search-input"
            className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')
          }
          aria-label="Filtrar fornecedores por status"
          className="bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
        >
          <option value="ALL">Todos os status</option>
          <option value="ACTIVE">Somente Ativos</option>
          <option value="INACTIVE">Somente Inativos</option>
        </select>
      </div>

      {/* Tabela / Estado Vazio */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        {filteredSuppliers.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="w-11 h-11 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center mx-auto text-slate-400">
              <Factory className="w-5 h-5" />
            </div>
            <h4 className="text-sm font-bold text-white">
              {suppliers.length === 0
                ? 'Nenhum fornecedor cadastrado ainda'
                : 'Nenhum fornecedor encontrado para este filtro'}
            </h4>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Cadastre distribuidores, fabricantes e parceiros com consulta automática de CNPJ e CEP, prazos de entrega e marcas atendidas para agilizar cotações e compras.
            </p>
            {suppliers.length === 0 && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-1 px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Cadastrar Primeiro Fornecedor</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0D131F] text-xs font-semibold text-slate-400">
                  <th className="py-3 px-4">Fornecedor / CNPJ</th>
                  <th className="py-3 px-4">Contato &amp; Cidade</th>
                  <th className="py-3 px-4">Linhas / Marcas &amp; Prazo</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-xs">
                {filteredSuppliers.map((supplier) => (
                  <tr
                    key={supplier.id}
                    className="hover:bg-slate-800/35 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <p className="font-semibold text-white">{supplier.name}</p>
                      <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {supplier.document || 'Sem CNPJ'}
                        {supplier.tradeName ? ` · ${supplier.tradeName}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="text-slate-200 font-mono tabular-nums">
                        {supplier.phone || '—'}
                        {supplier.contactName ? ` · ${supplier.contactName}` : ''}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {supplier.cityState || supplier.email || '—'}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="text-slate-200">
                        {supplier.categories || 'Geral'}
                      </p>
                      {(supplier.deliveryLeadTime || supplier.paymentTerms) && (
                        <p className="text-[11px] text-slate-400">
                          {[supplier.deliveryLeadTime, supplier.paymentTerms]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {canEdit ? (
                        <button
                          type="button"
                          disabled={togglingId === supplier.id}
                          onClick={() => void handleToggle(supplier)}
                          className={`inline-flex items-center gap-1.5 font-semibold cursor-pointer disabled:opacity-50 ${
                            supplier.active
                              ? 'text-emerald-400 hover:text-emerald-300'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {supplier.active ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5" />
                          )}
                          <span>{supplier.active ? 'Ativo' : 'Inativo'}</span>
                        </button>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1.5 font-semibold ${
                            supplier.active ? 'text-emerald-400' : 'text-slate-400'
                          }`}
                        >
                          {supplier.active ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5" />
                          )}
                          <span>{supplier.active ? 'Ativo' : 'Inativo'}</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {canEdit || canDelete ? (
                        <div className="inline-flex items-center gap-1.5">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openEditModal(supplier)}
                              className="p-1.5 rounded-lg border border-slate-700 hover:border-orange-500 text-slate-300 hover:text-orange-400 transition-colors cursor-pointer"
                              title="Editar fornecedor"
                              aria-label={`Editar fornecedor ${supplier.name}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setPendingDelete(supplier)}
                              className="p-1.5 rounded-lg border border-slate-700 hover:border-rose-500 text-slate-300 hover:text-rose-400 transition-colors cursor-pointer"
                              title="Excluir fornecedor"
                              aria-label={`Excluir fornecedor ${supplier.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-500">Somente leitura</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* MODAL CRIAR / EDITAR FORNECEDOR */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingSupplier ? 'Editar Fornecedor' : 'Novo Fornecedor'}
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-800 rounded-xl w-full max-w-2xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between shrink-0">
              <div>
                <h4 className="text-sm font-bold text-white">
                  {editingSupplier ? 'Editar Fornecedor' : 'Cadastrar Novo Fornecedor'}
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Digite o CNPJ ou CEP para preencher os dados automaticamente.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isSaving && setIsModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Fechar modal de fornecedor"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              className="flex flex-col flex-1 overflow-hidden"
              noValidate
            >
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                {/* Essencial: CNPJ (auto), Razão Social, Telefone e Linhas/Marcas */}
                <div>
                  <label
                    htmlFor="sup-doc-input"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    CNPJ / CPF (Busca automática na Receita)
                  </label>
                  <CnpjLookupField
                    id="sup-doc-input"
                    value={document}
                    onChange={setDocument}
                    onCnpjFound={handleCnpjFound}
                    dataTestId="supplier-cnpj-input"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-8">
                    <label
                      htmlFor="sup-name-input"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Razão Social / Nome *
                    </label>
                    <input
                      id="sup-name-input"
                      type="text"
                      maxLength={160}
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        if (errors.name) setErrors((p) => ({ ...p, name: '' }));
                      }}
                      placeholder="Ex: DISTRIBUIDORA HIDRÁULICA BRASIL LTDA"
                      data-testid="supplier-name-input"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                    />
                    {errors.name && (
                      <p className="text-xs text-rose-400 mt-1">{errors.name}</p>
                    )}
                  </div>

                  <div className="sm:col-span-4">
                    <label
                      htmlFor="sup-phone-input"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Telefone / WhatsApp
                    </label>
                    <input
                      id="sup-phone-input"
                      type="text"
                      maxLength={40}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="(11) 99999-0000"
                      className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs font-mono text-white placeholder-slate-500 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="sup-categories-input"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Linhas / Marcas Atendidas
                  </label>
                  <input
                    id="sup-categories-input"
                    type="text"
                    maxLength={240}
                    value={categories}
                    onChange={(e) => setCategories(e.target.value)}
                    placeholder="Ex: Parker, Gates, Filtros, Freios"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                  />
                </div>

                {/* Bloco 1-clique: Endereço, Contato, Condições Comerciais e Obs. */}
                <div className="rounded-lg border border-slate-800 bg-[#0B0F17]/60 px-3.5 py-2.5 space-y-3">
                  <button
                    type="button"
                    data-testid="toggle-supplier-extra-btn"
                    onClick={() => setShowSupplierExtra((prev) => !prev)}
                    className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-semibold text-slate-200 shrink-0">
                        Fantasia, Endereço, Contato e Condições de Compra
                      </span>
                      {!showSupplierExtra &&
                        [cityState, deliveryLeadTime, paymentTerms].filter((x) => x.trim())
                          .length > 0 && (
                          <span className="text-[11px] text-orange-300 truncate">
                            ·{' '}
                            {[cityState, deliveryLeadTime, paymentTerms]
                              .filter((x) => x.trim())
                              .join(' · ')}
                          </span>
                        )}
                    </div>
                    {showSupplierExtra ? (
                      <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {showSupplierExtra && (
                    <div className="space-y-3 pt-2.5 border-t border-slate-800">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="sup-trade-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Nome Fantasia
                          </label>
                          <input
                            id="sup-trade-input"
                            type="text"
                            maxLength={160}
                            value={tradeName}
                            onChange={(e) => setTradeName(e.target.value)}
                            placeholder="Nome comercial"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="sup-ie-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Inscrição Estadual
                          </label>
                          <input
                            id="sup-ie-input"
                            type="text"
                            maxLength={40}
                            value={stateRegistration}
                            onChange={(e) => setStateRegistration(e.target.value)}
                            placeholder="Opcional"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs font-mono text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="sup-contact-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Vendedor / Representante
                          </label>
                          <input
                            id="sup-contact-input"
                            type="text"
                            maxLength={120}
                            value={contactName}
                            onChange={(e) => setContactName(e.target.value)}
                            placeholder="Nome do contato"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="sup-email-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            E-mail Comercial
                          </label>
                          <input
                            id="sup-email-input"
                            type="email"
                            maxLength={200}
                            value={email}
                            onChange={(e) => {
                              setEmail(e.target.value);
                              if (errors.email) setErrors((p) => ({ ...p, email: '' }));
                            }}
                            placeholder="vendas@fornecedor.com.br"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                          {errors.email && (
                            <p className="text-xs text-rose-400 mt-1">{errors.email}</p>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-5">
                          <label
                            htmlFor="sup-cep-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            CEP (Auto)
                          </label>
                          <CepLookupField
                            id="sup-cep-input"
                            value={zipCode}
                            onChange={setZipCode}
                            onAddressFound={handleCepFound}
                            dataTestId="supplier-cep-input"
                          />
                        </div>
                        <div className="sm:col-span-7">
                          <label
                            htmlFor="sup-address-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Endereço
                          </label>
                          <input
                            id="sup-address-input"
                            type="text"
                            maxLength={200}
                            value={address}
                            onChange={(e) => setAddress(e.target.value)}
                            placeholder="Rua, Avenida, Número"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="sup-neighborhood-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Bairro
                          </label>
                          <input
                            id="sup-neighborhood-input"
                            type="text"
                            maxLength={120}
                            value={neighborhood}
                            onChange={(e) => setNeighborhood(e.target.value)}
                            placeholder="Bairro"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="sup-citystate-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Cidade / UF
                          </label>
                          <input
                            id="sup-citystate-input"
                            type="text"
                            maxLength={120}
                            value={cityState}
                            onChange={(e) => setCityState(e.target.value)}
                            placeholder="Ex: São Paulo - SP"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="sup-leadtime-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Prazo Médio de Entrega
                          </label>
                          <DeliveryLeadTimeSelect
                            id="sup-leadtime-input"
                            dataTestId="sup-leadtime-select"
                            allowEmpty
                            emptyLabel="Selecione o prazo médio..."
                            surface="card"
                            size="xs"
                            value={deliveryLeadTime}
                            onChange={setDeliveryLeadTime}
                            placeholder="Ex: 2 a 4 dias úteis"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="sup-payment-input"
                            className="block text-xs font-medium text-slate-300 mb-1"
                          >
                            Condição Usual de Compra
                          </label>
                          <input
                            id="sup-payment-input"
                            type="text"
                            maxLength={160}
                            value={paymentTerms}
                            onChange={(e) => setPaymentTerms(e.target.value)}
                            placeholder="Ex: Boleto 28/56 dias"
                            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="sup-notes-input"
                          className="block text-xs font-medium text-slate-300 mb-1"
                        >
                          Observações
                        </label>
                        <textarea
                          id="sup-notes-input"
                          rows={2}
                          maxLength={600}
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          placeholder="Pedido mínimo, transportadora preferencial..."
                          className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 outline-none resize-none"
                        />
                      </div>

                      <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={(e) => setActive(e.target.checked)}
                          className="w-4 h-4 rounded border-slate-600 bg-[#0B0F17] accent-orange-500 cursor-pointer"
                        />
                        <span>Fornecedor ativo</span>
                      </label>
                    </div>
                  )}
                </div>
              </div>

              <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-slate-800 bg-[#0B0F17]/95 backdrop-blur-md flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setIsModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  data-testid="save-supplier-submit-btn"
                  className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {editingSupplier ? 'Salvar Alterações' : 'Cadastrar Fornecedor'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONFIRMAÇÃO EXCLUSÃO FORNECEDOR */}
      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar exclusão de fornecedor"
        >
          <div className="bg-[#111827] border border-slate-800 rounded-xl w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-white">Excluir fornecedor?</h4>
                <p className="text-xs text-slate-300">
                  Deseja remover <strong>{pendingDelete.name}</strong> do cadastro de
                  fornecedores?
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={Boolean(isDeletingId)}
                onClick={() => setPendingDelete(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={Boolean(isDeletingId)}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isDeletingId && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Excluir Fornecedor</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
