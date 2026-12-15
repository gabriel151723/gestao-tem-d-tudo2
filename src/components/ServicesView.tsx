import React, { useMemo, useState } from 'react';
import {
  Wrench,
  Plus,
  Search,
  Pencil,
  Trash2,
  CheckCircle2,
  XCircle,
  Clock,
  Sparkles,
  X,
  Loader2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  SERVICE_CATEGORIES,
  SUGGESTED_WORKSHOP_SERVICES,
  getNextSequentialServiceCode,
  validateServiceDraft,
  type ServiceItem,
} from '../erp/serviceCatalog';
import { formatCurrencyBRL } from '../erp/erpLogic';
import {
  formatDecimalForEdit,
  parseBrazilianDecimalInput,
  sanitizeDecimalInputDraft,
} from '../erp/numericInputUtils';
import { smartSearchServices } from '../erp/smartSearch';
import { HighlightText } from './UnifiedCatalogSmartSearch';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

export interface ServicesViewProps {
  services: ServiceItem[];
  onSaveService: (
    service: Omit<ServiceItem, 'id' | 'createdAt' | 'updatedAt'>,
    editingId?: string
  ) => Promise<{ ok: boolean; message: string }>;
  onToggleServiceActive: (
    service: ServiceItem
  ) => Promise<{ ok: boolean; message: string }>;
  onDeleteService: (
    service: ServiceItem
  ) => Promise<{ ok: boolean; message: string }>;
  onSeedSuggestedServices: () => Promise<{ ok: boolean; message: string }>;
  canEdit?: boolean;
  canDelete?: boolean;
}

export const ServicesView: React.FC<ServicesViewProps> = ({
  services,
  onSaveService,
  onToggleServiceActive,
  onDeleteService,
  onSeedSuggestedServices,
  canEdit = true,
  canDelete = true,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingService, setEditingService] = useState<ServiceItem | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>(SERVICE_CATEGORIES[0]);
  const [defaultPrice, setDefaultPrice] = useState<string>('150');
  const [estimatedDuration, setEstimatedDuration] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [active, setActive] = useState<boolean>(true);
  const [showServiceDetails, setShowServiceDetails] = useState<boolean>(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [isSeeding, setIsSeeding] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ServiceItem | null>(null);
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const dialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isModalOpen,
    onClose: () => {
      if (!isSubmitting) setIsModalOpen(false);
    },
  });

  const activeSmartQuery = search.trim();

  const filteredServiceMatches = useMemo(() => {
    const preFiltered = services.filter((svc) => {
      if (categoryFilter !== 'ALL' && svc.category !== categoryFilter) {
        return false;
      }
      if (statusFilter === 'ACTIVE' && !svc.active) return false;
      if (statusFilter === 'INACTIVE' && svc.active) return false;
      return true;
    });

    if (!activeSmartQuery) {
      return preFiltered.map((service) => ({
        service,
        matchedFields: [] as string[],
      }));
    }

    return smartSearchServices(preFiltered, activeSmartQuery).map((m) => ({
      service: m.service,
      matchedFields: m.matchedFields,
    }));
  }, [services, activeSmartQuery, categoryFilter, statusFilter]);

  const hasActiveFilters =
    activeSmartQuery.length > 0 ||
    categoryFilter !== 'ALL' ||
    statusFilter !== 'ALL';

  const metrics = useMemo(() => {
    const total = services.length;
    const activeCount = services.filter((s) => s.active).length;
    const avgPrice =
      total > 0
        ? services.reduce((acc, s) => acc + (Number(s.defaultPrice) || 0), 0) /
          total
        : 0;
    return { total, activeCount, avgPrice };
  }, [services]);

  const openCreateModal = () => {
    setEditingService(null);
    setCode(getNextSequentialServiceCode(services));
    setName('');
    setCategory(SERVICE_CATEGORIES[0]);
    setDefaultPrice('150');
    setEstimatedDuration('1h');
    setDescription('');
    setActive(true);
    setShowServiceDetails(false);
    setFormErrors({});
    setIsModalOpen(true);
  };

  const openEditModal = (svc: ServiceItem) => {
    setEditingService(svc);
    setCode(svc.code);
    setName(svc.name);
    setCategory(svc.category || SERVICE_CATEGORIES[0]);
    setDefaultPrice(
      formatDecimalForEdit(svc.defaultPrice, { fixedDecimals: 2 })
    );
    setEstimatedDuration(svc.estimatedDuration || '');
    setDescription(svc.description || '');
    setActive(svc.active);
    setShowServiceDetails(false);
    setFormErrors({});
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPrice = parseBrazilianDecimalInput(defaultPrice);
    const draft = {
      code: code.trim().toUpperCase(),
      name: name.trim(),
      category: category.trim(),
      defaultPrice:
        parsedPrice !== null && Number.isFinite(parsedPrice) ? parsedPrice : -1,
      estimatedDuration: estimatedDuration.trim() || undefined,
      description: description.trim() || undefined,
      active,
    };

    const validation = validateServiceDraft(draft);
    if (!validation.valid) {
      if (validation.errors.code) {
        setShowServiceDetails(true);
      }
      setFormErrors(validation.errors);
      return;
    }

    setIsSubmitting(true);
    setFormErrors({});
    try {
      const result = await onSaveService(draft, editingService?.id);
      setFeedback({
        type: result.ok ? 'success' : 'error',
        message: result.message,
      });
      if (result.ok) {
        setIsModalOpen(false);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleActive = async (svc: ServiceItem) => {
    setTogglingId(svc.id);
    try {
      const result = await onToggleServiceActive(svc);
      setFeedback({
        type: result.ok ? 'success' : 'error',
        message: result.message,
      });
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeletingId(pendingDelete.id);
    try {
      const result = await onDeleteService(pendingDelete);
      setFeedback({
        type: result.ok ? 'success' : 'error',
        message: result.message,
      });
      setPendingDelete(null);
    } finally {
      setIsDeletingId(null);
    }
  };

  const handleLoadTemplates = async () => {
    setIsSeeding(true);
    setFeedback(null);
    try {
      const result = await onSeedSuggestedServices();
      setFeedback({
        type: result.ok ? 'success' : 'error',
        message: result.message,
      });
    } finally {
      setIsSeeding(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="services-view">
      {/* Cabeçalho e Ação Principal */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#111827] border border-slate-800 rounded-xl p-4 sm:p-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <Wrench className="w-5 h-5 text-orange-500 shrink-0" aria-hidden="true" />
            <h3 className="text-base sm:text-lg font-bold text-white">
              Cadastro de Serviços e Mão de Obra
            </h3>
          </div>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Cadastre os serviços da oficina com valores padrão para incluir opcionalmente nos orçamentos, no PDF do cliente e na conferência de NF-e/NFS-e.
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {services.length === 0 && (
              <button
                type="button"
                onClick={handleLoadTemplates}
                disabled={isSeeding}
                data-testid="seed-workshop-services-btn"
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
              >
                {isSeeding ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                )}
                <span>Carregar {SUGGESTED_WORKSHOP_SERVICES.length} Modelos de Oficina</span>
              </button>
            )}

            <button
              type="button"
              onClick={openCreateModal}
              data-testid="new-service-btn"
              className="min-h-[40px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Novo Serviço</span>
            </button>
          </div>
        )}
      </div>

      {/* Feedback de Ação */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`px-4 py-3 rounded-xl border text-xs sm:text-sm flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-100'
              : 'bg-rose-950/60 border-rose-500/40 text-rose-100'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
            )}
            <span>{feedback.message}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fechar aviso"
            className="p-1 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* KPIs Compactos */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-400">Serviços Cadastrados</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-white mt-1">
            {metrics.total}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-400">Disponíveis p/ Orçamento</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
            {metrics.activeCount}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-400">Ticket Médio de Serviço</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-orange-400 mt-1">
            {formatCurrencyBRL(metrics.avgPrice)}
          </p>
        </div>
      </div>

      {/* Barra de Busca Inteligente e Filtros */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-2.5">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-orange-400/80 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              data-testid="services-smart-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && search) {
                  e.preventDefault();
                  setSearch('');
                }
              }}
              placeholder="Busca inteligente por código, nome, categoria, tempo ou descrição (ex: troca oleo, acd, higienizacao)..."
              aria-label="Busca inteligente de serviços cadastrados"
              className="w-full min-h-[40px] pl-9 pr-8 py-2 rounded-lg bg-[#0B0F17] border border-slate-700 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-orange-500"
            />
            {search.trim() !== '' && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Limpar busca de serviços"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filtrar por categoria de serviço"
            className="min-h-[40px] px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-orange-500"
          >
            <option value="ALL">Todas as Categorias</option>
            {SERVICE_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')
            }
            aria-label="Filtrar por status do serviço"
            className="min-h-[40px] px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-orange-500"
          >
            <option value="ALL">Todos os Status</option>
            <option value="ACTIVE">Somente Ativos</option>
            <option value="INACTIVE">Somente Inativos</option>
          </select>
        </div>

        {activeSmartQuery && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              <strong className="text-white font-mono tabular-nums">
                {filteredServiceMatches.length}
              </strong>{' '}
              {filteredServiceMatches.length === 1
                ? 'serviço encontrado'
                : 'serviços encontrados'}{' '}
              para &ldquo;{activeSmartQuery}&rdquo; (ordenado por relevância)
            </span>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setCategoryFilter('ALL');
                setStatusFilter('ALL');
              }}
              className="text-orange-400 hover:text-orange-300 font-medium cursor-pointer"
            >
              Limpar filtros
            </button>
          </div>
        )}
      </div>

      {/* Tabela de Serviços */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        {filteredServiceMatches.length === 0 ? (
          <div className="p-8 sm:p-12 text-center space-y-3">
            <Wrench className="w-8 h-8 text-slate-600 mx-auto" aria-hidden="true" />
            <p className="text-sm font-semibold text-slate-200">
              {services.length === 0
                ? 'Nenhum serviço cadastrado ainda'
                : 'Nenhum serviço encontrado com esses filtros'}
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              {services.length === 0
                ? 'Cadastre os serviços da oficina ou carregue os modelos prontos para começar a incluir mão de obra nos orçamentos.'
                : 'Tente limpar a busca ou trocar a categoria selecionada.'}
            </p>
            {services.length === 0 ? (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Cadastrar Primeiro Serviço</span>
                </button>
                <button
                  type="button"
                  onClick={handleLoadTemplates}
                  disabled={isSeeding}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-amber-400" aria-hidden="true" />
                  <span>Carregar Modelos de Oficina</span>
                </button>
              </div>
            ) : (
              hasActiveFilters && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setCategoryFilter('ALL');
                      setStatusFilter('ALL');
                    }}
                    className="min-h-[38px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs cursor-pointer"
                  >
                    Limpar Busca e Filtros
                  </button>
                </div>
              )
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#0D131F] border-b border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-3 px-4">Código</th>
                  <th className="py-3 px-4">Serviço / Descrição</th>
                  <th className="py-3 px-4">Categoria</th>
                  <th className="py-3 px-4">Tempo Est.</th>
                  <th className="py-3 px-4 text-right">Valor Padrão</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-sm">
                {filteredServiceMatches.map(({ service: svc, matchedFields }) => (
                  <tr
                    key={svc.id}
                    className={`hover:bg-slate-800/40 transition-colors ${
                      !svc.active ? 'opacity-60' : ''
                    }`}
                  >
                    <td className="py-3 px-4 font-mono text-xs font-bold text-orange-400 whitespace-nowrap">
                      <HighlightText text={svc.code} query={activeSmartQuery} />
                    </td>
                    <td className="py-3 px-4 min-w-[240px]">
                      <p className="font-semibold text-white">
                        <HighlightText text={svc.name} query={activeSmartQuery} />
                      </p>
                      {svc.description && (
                        <p className="text-xs text-slate-400 mt-0.5 line-clamp-2">
                          <HighlightText
                            text={svc.description}
                            query={activeSmartQuery}
                          />
                        </p>
                      )}
                      {matchedFields.length > 0 && (
                        <p className="text-[11px] text-orange-300/90 mt-1">
                          Correspondência: {matchedFields.join(' · ')}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-300 whitespace-nowrap">
                      <HighlightText
                        text={svc.category}
                        query={activeSmartQuery}
                      />
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-400 font-mono whitespace-nowrap">
                      {svc.estimatedDuration ? (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                          <HighlightText
                            text={svc.estimatedDuration}
                            query={activeSmartQuery}
                          />
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-emerald-400 whitespace-nowrap">
                      {formatCurrencyBRL(svc.defaultPrice)}
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold whitespace-nowrap">
                      {svc.active ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Ativo
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-slate-400">
                          <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          Inativo
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {canEdit || canDelete ? (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canEdit && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(svc)}
                                title="Editar serviço"
                                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Editar</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleActive(svc)}
                                disabled={togglingId === svc.id}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-medium cursor-pointer disabled:opacity-50"
                              >
                                {svc.active ? 'Desativar' : 'Ativar'}
                              </button>
                            </>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setPendingDelete(svc)}
                              title="Excluir serviço"
                              aria-label={`Excluir serviço ${svc.name}`}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/80 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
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

      {/* Modal de Cadastro / Edição de Serviço */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="service-modal-title"
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="w-full max-w-lg bg-[#111827] border border-slate-700 rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Wrench className="w-5 h-5 text-orange-500" aria-hidden="true" />
                <h4 id="service-modal-title" className="text-base font-bold text-white">
                  {editingService ? `Editar Serviço (${editingService.code})` : 'Cadastrar Novo Serviço'}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => !isSubmitting && setIsModalOpen(false)}
                aria-label="Fechar janela de serviço"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              className="flex flex-col max-h-[82vh] overflow-hidden"
            >
              <div className="p-5 space-y-4 overflow-y-auto flex-1">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Nome do Serviço *
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex.: SERVIÇO DE TROCA DE CORREIA DENTADA"
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-700 text-sm text-white focus:outline-none focus:border-orange-500"
                  />
                  {formErrors.name && (
                    <p className="text-xs text-rose-400 mt-1">{formErrors.name}</p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">
                      Categoria *
                    </label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-700 text-sm text-white focus:outline-none focus:border-orange-500"
                    >
                      {SERVICE_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">
                      Valor Padrão (R$) *
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={defaultPrice}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        setDefaultPrice(sanitizeDecimalInputDraft(e.target.value))
                      }
                      placeholder="150,00"
                      className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-700 text-sm font-mono tabular-nums text-white focus:outline-none focus:border-orange-500"
                    />
                    {formErrors.defaultPrice && (
                      <p className="text-xs text-rose-400 mt-1">
                        {formErrors.defaultPrice}
                      </p>
                    )}
                  </div>
                </div>

                {/* Mais detalhes em 1 clique: Código, Tempo Estimado, Descrição e Status */}
                <div className="rounded-lg border border-slate-800 bg-[#0B0F17]/70 px-3.5 py-2.5 space-y-3">
                  <button
                    type="button"
                    data-testid="toggle-service-details-btn"
                    onClick={() => setShowServiceDetails((prev) => !prev)}
                    className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-medium text-slate-300">
                        Mais detalhes (código, duração, descrição)
                      </span>
                      <span className="text-[11px] font-mono text-orange-400">
                        · {code || 'AUTO'}
                        {estimatedDuration.trim() ? ` · ${estimatedDuration.trim()}` : ''}
                      </span>
                    </div>
                    {showServiceDetails ? (
                      <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {showServiceDetails && (
                    <div className="space-y-3 pt-2.5 border-t border-slate-800">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-300 mb-1">
                            Código *
                          </label>
                          <input
                            type="text"
                            value={code}
                            onChange={(e) => setCode(e.target.value.toUpperCase())}
                            placeholder="SRV-001"
                            className="w-full min-h-[38px] px-3 py-2 rounded-lg bg-[#111827] border border-slate-700 text-sm font-mono text-white focus:outline-none focus:border-orange-500"
                          />
                          {formErrors.code && (
                            <p className="text-xs text-rose-400 mt-1">{formErrors.code}</p>
                          )}
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-300 mb-1">
                            Tempo Estimado
                          </label>
                          <input
                            type="text"
                            value={estimatedDuration}
                            onChange={(e) => setEstimatedDuration(e.target.value)}
                            placeholder="Ex.: 1h 30min"
                            className="w-full min-h-[38px] px-3 py-2 rounded-lg bg-[#111827] border border-slate-700 text-sm text-white focus:outline-none focus:border-orange-500"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1">
                          Descrição / Observação Técnica
                        </label>
                        <textarea
                          rows={2}
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="Detalhes do que está incluso na mão de obra..."
                          className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-slate-700 text-sm text-white focus:outline-none focus:border-orange-500"
                        />
                      </div>

                      <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={(e) => setActive(e.target.checked)}
                          className="w-4 h-4 rounded accent-orange-500"
                        />
                        <span>Serviço ativo e disponível para inclusão em orçamentos</span>
                      </label>
                    </div>
                  )}
                </div>
              </div>

              <div className="shrink-0 px-5 py-3 border-t border-slate-800 bg-[#0B0F17]/95 backdrop-blur-md flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  disabled={isSubmitting}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  data-testid="save-service-submit-btn"
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  )}
                  <span>{editingService ? 'Salvar Alterações' : 'Cadastrar Serviço'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmação de Exclusão */}
      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar exclusão de serviço"
        >
          <div className="w-full max-w-md bg-[#111827] border border-rose-500/40 rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h4 className="text-sm font-bold text-white">
                  Excluir serviço cadastrado?
                </h4>
                <p className="text-xs text-slate-300 mt-1">
                  O serviço <strong className="text-white">{pendingDelete.code} — {pendingDelete.name}</strong> será removido do catálogo de serviços. Orçamentos já salvos não serão alterados.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                disabled={Boolean(isDeletingId)}
                className="min-h-[38px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={Boolean(isDeletingId)}
                className="min-h-[38px] px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isDeletingId && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                <span>Excluir Serviço</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
