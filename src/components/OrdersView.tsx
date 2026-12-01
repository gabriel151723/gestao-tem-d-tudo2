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
} from 'lucide-react';
import {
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
  buildDirectOrderWhatsAppCtaLink,
  parseSolicitacaoItems,
  getOrderDateKey,
  matchesDateRange,
} from '../erp/erpLogic';
import { validateBrazilianWhatsAppPhone } from '../erp/pricingAndWhatsApp';
import { DateRangePicker } from './DateRangePicker';
import type { OrdersViewFilterState } from '../hooks/useErpNavigation';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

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
    orderId: string
  ) => Promise<{ ok: boolean; errorMessage?: string } | void> | void;
  onCreateCustomSolicitacao?: (data: {
    nome_cliente: string;
    whatsapp: string;
    dados_veiculo: string;
    peca_solicitada: string;
    observacoes?: string;
  }) => Promise<{ ok: boolean; errorMessage?: string } | void> | void;
  onSwitchToHistoryTab?: () => void;
  onSwitchToActiveTab?: () => void;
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
  onCreateCustomSolicitacao,
  onSwitchToHistoryTab,
  onSwitchToActiveTab,
}) => {
  const isHistoryMode = mode === 'history';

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

  // Modal de Registro Manual de Orçamento
  const [isNewModalOpen, setIsNewModalOpen] = useState<boolean>(false);
  const [newCustomerName, setNewCustomerName] = useState<string>('');
  const [newWhatsapp, setNewWhatsapp] = useState<string>('');
  const [newVehicle, setNewVehicle] = useState<string>('');
  const [newPartDescription, setNewPartDescription] = useState<string>('');
  const [newNotes, setNewNotes] = useState<string>('');
  const [newFormError, setNewFormError] = useState<string>('');
  const [isCreatingManual, setIsCreatingManual] = useState<boolean>(false);
  const [manualCreatedFeedback, setManualCreatedFeedback] = useState<
    string | null
  >(null);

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

  const deleteOrderDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(orderToDelete),
    onClose: () => {
      if (!isDeletingOrder) setOrderToDelete(null);
    },
    disableEscape: isDeletingOrder,
  });

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(intervalId);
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
      o.protocol.toLowerCase().includes(q) ||
      (o.canonicalId || '').toLowerCase().includes(q) ||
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
    const label = `${orderToDelete.protocol} — ${orderToDelete.customerName}`;
    setIsDeletingOrder(true);
    setDeleteOrderError(null);
    try {
      const res = await onDeleteOrder(orderToDelete.id);
      if (res && res.ok === false) {
        setDeleteOrderError(
          res.errorMessage ||
            'Não foi possível excluir o orçamento no Firestore.'
        );
        return;
      }
      setOrderToDelete(null);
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

  const handleCreateManualQuoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreatingManual) return;
    if (!newCustomerName.trim()) {
      setNewFormError('Informe o nome do cliente ou empresa.');
      return;
    }
    if (!newWhatsapp.trim()) {
      setNewFormError('Informe o WhatsApp do cliente.');
      return;
    }
    if (!newVehicle.trim()) {
      setNewFormError('Informe os dados do veículo ou máquina.');
      return;
    }
    if (!newPartDescription.trim()) {
      setNewFormError('Descreva a(s) peça(s) solicitada(s) pelo cliente.');
      return;
    }

    setIsCreatingManual(true);
    setNewFormError('');
    try {
      const res = await onCreateCustomSolicitacao?.({
        nome_cliente: newCustomerName.trim(),
        whatsapp: newWhatsapp.trim(),
        dados_veiculo: newVehicle.trim(),
        peca_solicitada: newPartDescription.trim(),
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
      setNewCustomerName('');
      setNewWhatsapp('');
      setNewVehicle('');
      setNewPartDescription('');
      setNewNotes('');
      setNewFormError('');
      setIsNewModalOpen(false);
      setManualCreatedFeedback(
        `Orçamento manual de "${createdCustomer}" gravado e confirmado no Firestore.`
      );
      setTimeout(() => setManualCreatedFeedback(null), 5000);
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

            {!isHistoryMode && onCreateCustomSolicitacao && (
              <button
                type="button"
                data-testid="open-new-custom-quote-modal-btn"
                onClick={() => {
                  setNewFormError('');
                  setIsNewModalOpen(true);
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
          {filteredOrders.map((order) => {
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
              itemsCount: effectiveItems.reduce(
                (acc, it) => acc + Math.max(1, it.quantity || 1),
                0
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
                  deliveryLeadTime: order.deliveryLeadTime,
                })
              : '';

            const hasLinkedCatalogParts = effectiveItems.some(
              (it) => Boolean(it.catalogProductId || it.catalogSku)
            );

            const ageInfo = getOrderPendingAgeInfo(order, nowMs);
            const isOverdue24h = !isHistoryMode && ageInfo.isOverdue24h;

            const isMarkupOpen = Boolean(openMarkupByOrderId[order.id]);
            const rawCost = costByOrderId[order.id] ?? '';
            const rawMargin = marginByOrderId[order.id] ?? '35';
            const markupCalc = calculateQuickMarkupPrice(
              rawCost || 0,
              rawMargin || 0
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

                    <h4 className="text-base font-bold text-white">
                      {order.customerName}
                    </h4>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300 pt-0.5">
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
                      <span aria-hidden="true" className="text-slate-600">
                        &middot;
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{order.cityState}</span>
                      </span>
                      <span aria-hidden="true" className="text-slate-600">
                        &middot;
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
                        <Truck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>Veículo/Máquina: {order.vehicleInfo}</span>
                      </span>
                    </div>

                    {order.notes && (
                      <p className="text-xs text-slate-400 pt-1">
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
                        <span>Ajustar Preço / Peças do Estoque</span>
                      </button>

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

                {/* Lista Vertical de Peças da Proposta */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <span className="font-semibold">
                      Peças da Proposta ({effectiveItems.length}{' '}
                      {effectiveItems.length === 1 ? 'item' : 'itens'})
                      {hasLinkedCatalogParts && (
                        <span className="ml-2 text-emerald-400 font-normal">
                          &middot; Contém peças vinculadas ao catálogo de estoque
                        </span>
                      )}
                    </span>
                    <span className="font-mono tabular-nums">
                      Subtotal Peças: {formatCurrencyBRL(totals.itemsSubtotal)}
                      {totals.discountAmount > 0 &&
                        ` · Desc: -${formatCurrencyBRL(totals.discountAmount)}`}
                      {` · Frete: ${formatCurrencyBRL(totals.freightCost)}`}
                    </span>
                  </div>

                  <div className="bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/70">
                    {effectiveItems.map((item, idx) => {
                      const unit = item.unitPrice ?? 0;
                      const lineTotal =
                        (Math.round(unit * 100) * Math.max(1, item.quantity || 1)) /
                        100;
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
                          </div>
                          <div className="flex items-center gap-4 font-mono text-slate-300 shrink-0 tabular-nums">
                            <span>
                              Qtd:{' '}
                              <strong className="text-white">
                                {item.quantity}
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
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0,00"
                        value={rawCost}
                        onChange={(e) =>
                          setCostByOrderId((prev) => ({
                            ...prev,
                            [order.id]: e.target.value,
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
                        type="number"
                        min="0"
                        step="1"
                        placeholder="35"
                        value={rawMargin}
                        onChange={(e) =>
                          setMarginByOrderId((prev) => ({
                            ...prev,
                            [order.id]: e.target.value,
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

                      {onDeleteOrder && (
                        <button
                          type="button"
                          data-testid={`delete-order-btn-${order.id}`}
                          onClick={() => setOrderToDelete(order)}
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
            className="bg-[#111827] border border-slate-700 rounded-2xl max-w-lg w-full p-6 space-y-5 shadow-2xl outline-none max-h-[90vh] overflow-y-auto"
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
                  Cadastre solicitações recebidas por telefone ou balcão. Para múltiplas peças, separe por barra (|) ou uma por linha.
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

            <form onSubmit={handleCreateManualQuoteSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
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
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="manual-quote-whatsapp"
                    className="block text-xs font-medium text-slate-300 mb-1"
                  >
                    WhatsApp do Cliente *
                  </label>
                  <input
                    id="manual-quote-whatsapp"
                    type="text"
                    value={newWhatsapp}
                    onChange={(e) => setNewWhatsapp(e.target.value)}
                    placeholder="Ex: 11999998888"
                    className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm font-mono text-white outline-none tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="manual-quote-vehicle"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  Veículo / Máquina (Modelo, Ano, Placa ou Chassi) *
                </label>
                <input
                  id="manual-quote-vehicle"
                  type="text"
                  value={newVehicle}
                  onChange={(e) => setNewVehicle(e.target.value)}
                  placeholder="Ex: Toyota Hilux 2.8 2021 · Placa ABC1D23"
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="manual-quote-parts"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  Peças Solicitadas (uma por linha ou separadas por |) *
                </label>
                <textarea
                  id="manual-quote-parts"
                  rows={3}
                  value={newPartDescription}
                  onChange={(e) => setNewPartDescription(e.target.value)}
                  placeholder="Ex: 1x Bomba de Água | 2x Correia Dentada"
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="manual-quote-notes"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  Observações (Opcional)
                </label>
                <input
                  id="manual-quote-notes"
                  type="text"
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Ex: Cliente retira no balcão"
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none"
                />
              </div>

              {newFormError && (
                <p role="alert" className="text-xs text-rose-400 font-medium">
                  {newFormError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={isCreatingManual}
                  onClick={() => setIsNewModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isCreatingManual}
                  data-testid="submit-manual-quote-btn"
                  className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-slate-950 text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isCreatingManual && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>
                    {isCreatingManual
                      ? 'Salvando no Firestore...'
                      : 'Salvar Orçamento'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Confirmação de Exclusão de Orçamento */}
      {orderToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-order-modal-title"
          data-testid="delete-order-modal"
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            ref={deleteOrderDialogRef}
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
                    Exclusão permanente no sistema e nas coleções do Firestore
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isDeletingOrder}
                onClick={() => setOrderToDelete(null)}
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
                onClick={() => {
                  setDeleteOrderError(null);
                  setOrderToDelete(null);
                }}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isDeletingOrder}
                data-testid="confirm-delete-order-btn"
                onClick={handleConfirmDeleteOrder}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isDeletingOrder ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {isDeletingOrder
                    ? 'Excluindo no Firestore...'
                    : 'Sim, Apagar Orçamento'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
