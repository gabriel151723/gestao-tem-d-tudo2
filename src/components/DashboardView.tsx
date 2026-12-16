import React from 'react';
import {
  Package,
  Clock,
  DollarSign,
  Plus,
  Layers,
  Calculator,
  ArrowRight,
  History,
  AlertTriangle,
  Inbox,
  MessageSquare,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import {
  DashboardMetrics,
  Order,
  QuoteStatusKey,
  formatCurrencyBRL,
  formatQuantityBr,
  isCanonicalActiveStatus,
  getEffectiveCanonicalStatus,
  sortActiveOrdersWithOverdueFirst,
  getOrderPendingAgeInfo,
  parseOrderTimestampMs,
  deduplicateOrdersForMetrics,
} from '../erp/erpLogic';
import type { ActiveTab } from '../hooks/useErpNavigation';
import { StockByCategoryChart } from './StockByCategoryChart';
import { QuoteStatusDonutChart } from './QuoteStatusDonutChart';

interface DashboardViewProps {
  metrics: DashboardMetrics;
  recentOrders: Order[];
  firestoreConnected: boolean;
  onSwitchTab: (tab: ActiveTab) => void;
  onFilterByCategory: (category: string) => void;
  onSelectQuoteStatus?: (statusKey: QuoteStatusKey) => void;
  onOpenOverdueOrders?: () => void;
  onOpenCancelledOrders?: () => void;
  onOpenNewQuotes?: () => void;
  onOpenQuoteModal: (order: Order) => void;
  onOpenNewProduct: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  metrics,
  recentOrders,
  firestoreConnected,
  onSwitchTab,
  onFilterByCategory,
  onSelectQuoteStatus,
  onOpenOverdueOrders,
  onOpenCancelledOrders,
  onOpenNewQuotes,
  onOpenQuoteModal,
  onOpenNewProduct,
}) => {
  const uniqueOrders = deduplicateOrdersForMetrics(recentOrders);
  const activeRecentOrders = sortActiveOrdersWithOverdueFirst(
    uniqueOrders.filter((o) =>
      isCanonicalActiveStatus(getEffectiveCanonicalStatus(o))
    )
  );
  const displayedRecentOrders =
    activeRecentOrders.length > 0
      ? activeRecentOrders.slice(0, 4)
      : [...uniqueOrders]
          .filter((o) => getEffectiveCanonicalStatus(o) !== 'cancelado')
          .sort(
            (a, b) =>
              (parseOrderTimestampMs(b) ?? 0) - (parseOrderTimestampMs(a) ?? 0)
          )
          .slice(0, 4);

  return (
    <div className="space-y-6" data-testid="dashboard-view">
      {/* Cabeçalho Operacional Compacto */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg sm:text-xl font-bold text-white tracking-tight">
            Resumo Operacional
          </h3>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5 tabular-nums">
            Indicadores consolidados em tempo real &middot;{' '}
            {metrics.totalProducts} SKUs ativos &middot; Inventário estimado de{' '}
            <span className="font-mono text-slate-300">
              {formatCurrencyBRL(metrics.estimatedInventoryValue)}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenNewProduct}
            className="h-9 px-3.5 rounded-lg bg-[#101624] hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 text-slate-200 hover:text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
            <span>Novo Produto</span>
          </button>
          <button
            type="button"
            onClick={() => onSwitchTab('orders')}
            className="h-9 px-3.5 rounded-lg bg-[#101624] hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 text-slate-200 hover:text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Central de Orçamentos</span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Camada 1: 4 Indicadores Principais (Hierarquia Executiva) */}
      <div className="space-y-4" data-testid="dashboard-kpi-grid">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* 1. Faturamento Confirmado (Hero) */}
          <div
            className="bg-[#101624] border border-slate-800/85 rounded-xl p-5 flex flex-col justify-between"
            data-testid="kpi-confirmed-revenue"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400">
                Faturamento Confirmado
              </span>
              <span className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0">
                <DollarSign className="w-4 h-4" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-4">
              <span className="text-2xl sm:text-[26px] font-bold font-mono text-emerald-400 tabular-nums tracking-tight block leading-none">
                {formatCurrencyBRL(metrics.completedRevenue)}
              </span>
              <p className="text-xs text-slate-400 mt-2">
                Apenas vendas concluídas (exclui negociações)
              </p>
            </div>
          </div>

          {/* 2. Novos Orçamentos */}
          <button
            type="button"
            onClick={() =>
              onOpenNewQuotes ? onOpenNewQuotes() : onSwitchTab('orders')
            }
            className="text-left bg-[#101624] hover:bg-[#141C2E] border border-slate-800/85 hover:border-slate-700/90 rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer group"
            data-testid="kpi-new-quotes"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400 group-hover:text-slate-300 transition-colors">
                Novos Orçamentos
              </span>
              <span className="w-8 h-8 rounded-lg bg-orange-500/10 border border-orange-500/20 flex items-center justify-center text-orange-400 shrink-0">
                <Inbox className="w-4 h-4" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-4">
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold font-mono text-orange-400 tabular-nums leading-none">
                  {metrics.newQuotesCount}
                </span>
                <span className="text-xs text-slate-400">recém-chegados</span>
              </div>
              <p className="text-xs text-slate-400 mt-2">
                Aguardando primeira análise comercial
              </p>
            </div>
          </button>

          {/* 3. Pedidos Atrasados (+24h) */}
          <button
            type="button"
            onClick={() =>
              onOpenOverdueOrders ? onOpenOverdueOrders() : onSwitchTab('orders')
            }
            className={`text-left rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer group border ${
              metrics.overdueOrdersCount > 0
                ? 'bg-rose-950/20 hover:bg-rose-950/30 border-rose-500/40'
                : 'bg-[#101624] hover:bg-[#141C2E] border-slate-800/85 hover:border-slate-700/90'
            }`}
            data-testid="kpi-overdue-orders"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400 group-hover:text-slate-300 transition-colors">
                Pedidos Atrasados (+24h)
              </span>
              <span
                className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                  metrics.overdueOrdersCount > 0
                    ? 'bg-rose-500/15 border-rose-500/30 text-rose-400'
                    : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                }`}
              >
                <AlertTriangle className="w-4 h-4" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-4">
              <div className="flex items-baseline gap-2">
                <span
                  className={`text-3xl font-bold font-mono tabular-nums leading-none ${
                    metrics.overdueOrdersCount > 0
                      ? 'text-rose-400'
                      : 'text-emerald-400'
                  }`}
                >
                  {metrics.overdueOrdersCount}
                </span>
                <span className="text-xs text-slate-400">
                  {metrics.overdueOrdersCount > 0
                    ? 'sem resposta > 24h'
                    : 'dentro do SLA 24h'}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-2">
                {metrics.overdueOrdersCount > 0
                  ? 'Clique para priorizar atendimentos'
                  : 'Todos os pedidos respondidos no prazo'}
              </p>
            </div>
          </button>

          {/* 4. Estoque Disponível */}
          <button
            type="button"
            onClick={() => onSwitchTab('catalog')}
            className="text-left bg-[#101624] hover:bg-[#141C2E] border border-slate-800/85 hover:border-slate-700/90 rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer group"
            data-testid="kpi-total-stock"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400 group-hover:text-slate-300 transition-colors">
                Estoque Disponível
              </span>
              <span className="w-8 h-8 rounded-lg bg-slate-800/90 border border-slate-700/80 flex items-center justify-center text-slate-300 shrink-0">
                <Package className="w-4 h-4" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-4">
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold font-mono text-white tabular-nums leading-none">
                  {formatQuantityBr(metrics.totalUnitsInStock, 3)}
                </span>
                <span className="text-xs font-mono text-slate-400">
                  unidades
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-2 tabular-nums">
                {metrics.availableProducts} SKUs c/ saldo &middot;{' '}
                {metrics.onOrderProducts} sob encomenda
              </p>
            </div>
          </button>
        </div>

        {/* Camada 2: Faixa Consolidada do Funil Comercial (sem excesso de cards) */}
        <div className="bg-[#101624] border border-slate-800/85 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 lg:divide-x divide-slate-800/80 overflow-hidden">
          {/* Aguardando Atendimento */}
          <button
            type="button"
            onClick={() => onSelectQuoteStatus?.('pendente')}
            className="text-left px-5 py-4 hover:bg-slate-800/35 transition-colors cursor-pointer group"
            data-testid="kpi-pending-orders"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
              <span className="font-medium group-hover:text-slate-200 transition-colors">
                Aguardando Atendimento
              </span>
              <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold font-mono text-white tabular-nums">
                {metrics.awaitingServiceCount}
              </span>
              <span className="text-xs text-slate-500">na fila interna</span>
            </div>
          </button>

          {/* Propostas em Negociação */}
          <button
            type="button"
            onClick={() => onSelectQuoteStatus?.('respondido')}
            className="text-left px-5 py-4 hover:bg-slate-800/35 transition-colors cursor-pointer group sm:border-l sm:border-slate-800/80 lg:border-l-0"
            data-testid="kpi-negotiating-proposals"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
              <span className="font-medium group-hover:text-slate-200 transition-colors">
                Propostas em Negociação
              </span>
              <MessageSquare className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
            </div>
            <div className="mt-2 flex items-baseline gap-2 flex-wrap">
              <span className="text-2xl font-bold font-mono text-sky-400 tabular-nums">
                {metrics.negotiatingProposalsCount}
              </span>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                &middot; {formatCurrencyBRL(metrics.pendingPipelineValue)}
              </span>
            </div>
          </button>

          {/* Vendas Concluídas */}
          <button
            type="button"
            onClick={() => onSelectQuoteStatus?.('fechado')}
            className="text-left px-5 py-4 hover:bg-slate-800/35 transition-colors cursor-pointer group sm:border-t sm:border-slate-800/80 lg:border-t-0"
            data-testid="kpi-completed-orders"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
              <span className="font-medium group-hover:text-slate-200 transition-colors">
                Vendas Concluídas
              </span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold font-mono text-emerald-400 tabular-nums">
                {metrics.completedOrders}
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                de {metrics.deduplicatedOrdersCount} único(s)
              </span>
            </div>
          </button>

          {/* Pedidos Cancelados */}
          <button
            type="button"
            onClick={() =>
              onOpenCancelledOrders
                ? onOpenCancelledOrders()
                : onSwitchTab('history')
            }
            className="text-left px-5 py-4 hover:bg-slate-800/35 transition-colors cursor-pointer group sm:border-t sm:border-l sm:border-slate-800/80 lg:border-t-0 lg:border-l-0"
            data-testid="kpi-cancelled-orders"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
              <span className="font-medium group-hover:text-slate-200 transition-colors">
                Pedidos Cancelados
              </span>
              <XCircle className="w-3.5 h-3.5 text-rose-400/80 shrink-0" aria-hidden="true" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold font-mono text-slate-300 tabular-nums">
                {metrics.cancelledOrders}
              </span>
              <span className="text-xs text-slate-500">encerrados</span>
            </div>
          </button>
        </div>
      </div>

      {/* Gráficos: Estoque por Categoria + Distribuição Canônica de Orçamentos */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 min-w-0">
          <StockByCategoryChart
            data={metrics.categoryBreakdown}
            totalUnitsInStock={metrics.totalUnitsInStock}
            onSelectCategory={onFilterByCategory}
          />
        </div>
        <div className="lg:col-span-5 min-w-0">
          <QuoteStatusDonutChart
            orders={uniqueOrders}
            onSelectStatus={onSelectQuoteStatus}
          />
        </div>
      </div>

      {/* Grid Inferior: Fila Prioritária + Categorias */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8 bg-[#101624] border border-slate-800/85 rounded-xl p-5 flex flex-col justify-between min-w-0">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-white tracking-tight">
                  Fila Prioritária de Orçamentos
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Pedidos atrasados (+24h) fixados automaticamente no topo
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSwitchTab('orders')}
                className="px-3 py-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 border border-slate-700/70 text-orange-400 hover:text-orange-300 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Ver todos</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {displayedRecentOrders.length === 0 ? (
              <div
                data-testid="dashboard-empty-real-orders"
                className="py-10 px-4 text-center space-y-2.5"
              >
                <div className="w-10 h-10 rounded-xl bg-orange-500/10 border border-orange-500/20 flex items-center justify-center text-orange-400 mx-auto">
                  <Clock className="w-5 h-5" aria-hidden="true" />
                </div>
                <h4 className="text-sm font-bold text-white">
                  Aguardando Pedidos Reais
                </h4>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Assim que um cliente enviar uma solicitação ou um pedido manual for registrado, ele aparecerá automaticamente aqui.
                </p>
                <div className="pt-1.5">
                  <button
                    type="button"
                    onClick={() => onSwitchTab('orders')}
                    className="px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Registrar Pedido Manual</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {displayedRecentOrders.map((order) => {
                  const ageInfo = getOrderPendingAgeInfo(order);
                  return (
                    <div
                      key={order.id}
                      className="py-3.5 -mx-2 px-2 rounded-lg hover:bg-slate-800/35 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-orange-400 tabular-nums">
                            {order.protocol}
                          </span>
                          <span className="text-slate-600" aria-hidden="true">
                            &middot;
                          </span>
                          <span className="font-mono text-slate-400 tabular-nums">
                            {order.createdAt}
                          </span>
                          <span className="text-slate-600" aria-hidden="true">
                            &middot;
                          </span>
                          <span className="text-slate-300 font-medium">
                            {order.status}
                          </span>
                          {ageInfo.isOverdue24h && (
                            <>
                              <span
                                className="text-slate-600"
                                aria-hidden="true"
                              >
                                &middot;
                              </span>
                              <span className="inline-flex items-center gap-1 font-mono font-bold text-rose-400 tabular-nums">
                                <AlertTriangle
                                  className="w-3.5 h-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>{ageInfo.badgeLabel24h}</span>
                              </span>
                            </>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-white truncate">
                          {order.customerName}
                        </p>
                        <p className="text-xs text-slate-400 truncate">
                          {order.vehicleInfo} &middot; {order.cityState} &middot;{' '}
                          <span className="text-slate-300 font-mono tabular-nums">
                            {order.itemsCount}{' '}
                            {order.itemsCount === 1
                              ? 'un. solicitada'
                              : 'un. solicitadas'}
                          </span>
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onOpenQuoteModal(order)}
                          className="h-9 px-3.5 rounded-lg bg-slate-800/90 hover:bg-orange-500 text-slate-100 hover:text-slate-950 border border-slate-700/80 hover:border-orange-500 font-semibold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Calculator className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Precificar</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Rodapé plano com linha divisória sutil (sem card dentro de card) */}
          <div className="mt-4 pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  firestoreConnected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span>
                {firestoreConnected
                  ? 'Sincronização em tempo real ativa'
                  : 'Conectando ao servidor...'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onSwitchTab('events')}
              className="h-8 px-3 rounded-lg hover:bg-slate-800/70 text-slate-300 hover:text-white text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
              <span>Ver Log de Eventos</span>
            </button>
          </div>
        </div>

        {/* Coluna Direita: Distribuição por Categoria */}
        <div className="lg:col-span-4 bg-[#101624] border border-slate-800/85 rounded-xl p-5 flex flex-col justify-between space-y-5 min-w-0">
          <div>
            <div className="border-b border-slate-800/80 pb-4">
              <h3 className="text-sm sm:text-base font-bold text-white tracking-tight">
                Catálogo por Categoria
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Selecione uma categoria para filtrar o estoque
              </p>
            </div>

            <div className="space-y-2.5 mt-4">
              {metrics.categoryBreakdown.map(({ category, count, percentage }) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => onFilterByCategory(category)}
                  className="w-full text-left group block hover:bg-slate-800/40 p-2 -mx-2 rounded-lg transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                    <span className="font-medium text-slate-200 group-hover:text-orange-400 transition-colors truncate">
                      {category}
                    </span>
                    <span className="font-mono text-slate-400 tabular-nums shrink-0 text-[11px]">
                      {count} {count === 1 ? 'peça' : 'peças'} &middot; {percentage}%
                    </span>
                  </div>
                  <div className="h-1.5 bg-slate-800/90 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-orange-500/90 group-hover:bg-orange-400 rounded-full transition-all"
                      style={{
                        width: `${Math.max(percentage, count > 0 ? 6 : 0)}%`,
                      }}
                    />
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => onSwitchTab('catalog')}
              className="w-full h-9 px-4 rounded-lg bg-slate-800/75 hover:bg-slate-800 border border-slate-700/75 text-slate-200 hover:text-white font-semibold text-xs transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
              <span>Abrir Catálogo Completo</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
