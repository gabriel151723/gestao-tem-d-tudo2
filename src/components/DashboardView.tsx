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
  Database,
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
      {/* 8 Indicadores Operacionais Persistidos (sem dupla contagem e sem somar negociação como receita) */}
      <div
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
        data-testid="dashboard-kpi-grid"
      >
        {/* 1. Novos Orçamentos */}
        <button
          type="button"
          onClick={() =>
            onOpenNewQuotes ? onOpenNewQuotes() : onSwitchTab('orders')
          }
          className="text-left bg-[#111827] hover:bg-slate-900/80 border border-slate-800 hover:border-slate-700 rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer"
          data-testid="kpi-new-quotes"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Novos Orçamentos</span>
            <Inbox className="w-4 h-4 text-orange-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="mt-3">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold font-mono text-orange-400 tabular-nums">
                {metrics.newQuotesCount}
              </span>
              <span className="text-xs text-slate-400">recém-chegados</span>
            </div>
            <p className="text-xs text-slate-400 mt-1.5 tabular-nums">
              Status inicial sem análise iniciada
            </p>
          </div>
        </button>

        {/* 2. Pedidos Aguardando Atendimento */}
        <button
          type="button"
          onClick={() => onSelectQuoteStatus?.('pendente')}
          className="text-left bg-[#111827] hover:bg-slate-900/80 border border-slate-800 hover:border-slate-700 rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer"
          data-testid="kpi-pending-orders"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Aguardando Atendimento</span>
            <Clock className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="mt-3">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold font-mono text-white tabular-nums">
                {metrics.awaitingServiceCount}
              </span>
              <span className="text-xs text-slate-400">na fila interna</span>
            </div>
            <p className="text-xs text-slate-400 mt-1.5 tabular-nums">
              Novo, em análise e proposta preparada
            </p>
          </div>
        </button>

        {/* 3. Propostas em Negociação */}
        <button
          type="button"
          onClick={() => onSelectQuoteStatus?.('respondido')}
          className="text-left bg-[#111827] hover:bg-slate-900/80 border border-slate-800 hover:border-slate-700 rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer"
          data-testid="kpi-negotiating-proposals"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Propostas em Negociação</span>
            <MessageSquare className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="mt-3">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold font-mono text-sky-400 tabular-nums">
                {metrics.negotiatingProposalsCount}
              </span>
              <span className="text-xs text-slate-400">em aberto</span>
            </div>
            <p className="text-xs text-slate-400 mt-1.5 tabular-nums">
              Em cotação: {formatCurrencyBRL(metrics.pendingPipelineValue)} (não é receita)
            </p>
          </div>
        </button>

        {/* 4. Pedidos Atrasados (> 24h) */}
        <button
          type="button"
          onClick={() =>
            onOpenOverdueOrders ? onOpenOverdueOrders() : onSwitchTab('orders')
          }
          className={`text-left bg-[#111827] hover:bg-slate-900/80 border rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer ${
            metrics.overdueOrdersCount > 0
              ? 'border-rose-500/50'
              : 'border-slate-800 hover:border-slate-700'
          }`}
          data-testid="kpi-overdue-orders"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Pedidos Atrasados (+24h)</span>
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${
                metrics.overdueOrdersCount > 0
                  ? 'text-rose-400'
                  : 'text-slate-500'
              }`}
              aria-hidden="true"
            />
          </div>
          <div className="mt-3">
            <div className="flex items-baseline gap-2">
              <span
                className={`text-3xl font-bold font-mono tabular-nums ${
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
            <p className="text-xs text-slate-400 mt-1.5">
              Clique para priorizar atendimentos atrasados
            </p>
          </div>
        </button>

        {/* 5. Vendas Concluídas */}
        <button
          type="button"
          onClick={() => onSelectQuoteStatus?.('fechado')}
          className="text-left bg-[#111827] hover:bg-slate-900/80 border border-slate-800 hover:border-slate-700 rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer"
          data-testid="kpi-completed-orders"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Vendas Concluídas</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="mt-3">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold font-mono text-emerald-400 tabular-nums">
                {metrics.completedOrders}
              </span>
              <span className="text-xs text-slate-400">fechadas</span>
            </div>
            <p className="text-xs text-slate-400 mt-1.5 tabular-nums">
              De {metrics.deduplicatedOrdersCount} registro(s) único(s)
            </p>
          </div>
        </button>

        {/* 6. Pedidos Cancelados */}
        <button
          type="button"
          onClick={() =>
            onOpenCancelledOrders
              ? onOpenCancelledOrders()
              : onSwitchTab('history')
          }
          className="text-left bg-[#111827] hover:bg-slate-900/80 border border-slate-800 hover:border-slate-700 rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer"
          data-testid="kpi-cancelled-orders"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Pedidos Cancelados</span>
            <XCircle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="mt-3">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold font-mono text-slate-200 tabular-nums">
                {metrics.cancelledOrders}
              </span>
              <span className="text-xs text-slate-400">encerrados</span>
            </div>
            <p className="text-xs text-slate-400 mt-1.5">
              Histórico auditável sem impacto no faturamento
            </p>
          </div>
        </button>

        {/* 7. Faturamento Confirmado (somente vendas concluídas) */}
        <div
          className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col justify-between"
          data-testid="kpi-confirmed-revenue"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Faturamento Confirmado</span>
            <DollarSign className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="mt-3">
            <span className="text-2xl font-bold font-mono text-emerald-400 tabular-nums block">
              {formatCurrencyBRL(metrics.completedRevenue)}
            </span>
            <p className="text-xs text-slate-400 mt-1.5">
              Apenas vendas concluídas (exclui negociações e simulações)
            </p>
          </div>
        </div>

        {/* 8. Estoque Disponível */}
        <button
          type="button"
          onClick={() => onSwitchTab('catalog')}
          className="text-left bg-[#111827] hover:bg-slate-900/80 border border-slate-800 hover:border-slate-700 rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer"
          data-testid="kpi-total-stock"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Estoque Disponível</span>
            <Package className="w-4 h-4 text-orange-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="mt-3">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold font-mono text-white tabular-nums">
                {formatQuantityBr(metrics.totalUnitsInStock, 3)}
              </span>
              <span className="text-xs font-mono text-slate-400">unidades</span>
            </div>
            <p className="text-xs text-slate-400 mt-1.5 tabular-nums">
              {metrics.availableProducts} SKUs c/ saldo &middot;{' '}
              {metrics.onOrderProducts} sob encomenda
            </p>
          </div>
        </button>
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

      {/* Grid Principal: Orçamentos Recentes + Categorias */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col justify-between min-w-0">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-base font-bold text-white">
                  Fila Prioritária de Orçamentos
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Pedidos atrasados (+24h) fixados no topo em tempo real
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSwitchTab('orders')}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-orange-400 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Abrir Central de Orçamentos</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {displayedRecentOrders.length === 0 ? (
              <div
                data-testid="dashboard-empty-real-orders"
                className="py-10 px-4 text-center space-y-2.5 bg-[#0B0F17]/60 border border-slate-800/80 rounded-xl"
              >
                <Clock className="w-6 h-6 text-orange-400 mx-auto" aria-hidden="true" />
                <h4 className="text-sm font-bold text-white">
                  Aguardando Pedidos Reais
                </h4>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Assim que um cliente enviar uma solicitação na loja ou um pedido manual for registrado, ele aparecerá automaticamente aqui.
                </p>
                <div className="pt-1">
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
              <div className="divide-y divide-slate-800/80">
                {displayedRecentOrders.map((order) => {
                  const ageInfo = getOrderPendingAgeInfo(order);
                  return (
                    <div
                      key={order.id}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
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
                        <p className="text-sm font-bold text-white truncate">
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
                          className="min-h-[40px] px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Calculator className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Precificar e Responder</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-4 pt-4 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#0B0F17] p-3.5 rounded-lg border">
            <div className="text-xs text-slate-300 space-y-0.5">
              <p className="font-semibold text-white flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>
                  {firestoreConnected
                    ? 'Banco de Dados Conectado em Tempo Real'
                    : 'Conectando ao Firestore...'}
                </span>
              </p>
              <p className="text-slate-400 text-[11px]">
                Inventário estimado: {formatCurrencyBRL(metrics.estimatedInventoryValue)} ({metrics.totalProducts} SKUs).
              </p>
            </div>
            <button
              type="button"
              onClick={() => onSwitchTab('events')}
              className="min-h-[38px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <History className="w-4 h-4 text-orange-400" aria-hidden="true" />
              <span>Ver Log de Eventos</span>
            </button>
          </div>
        </div>

        {/* Coluna Direita: Distribuição por Categoria + Atalhos */}
        <div className="lg:col-span-4 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-5 min-w-0">
          <div>
            <h3 className="text-base font-bold text-white border-b border-slate-800 pb-4">
              Catálogo por Categoria
            </h3>
            <p className="text-xs text-slate-400 mt-2">
              Clique em uma categoria para filtrar o estoque:
            </p>

            <div className="space-y-3 mt-4">
              {metrics.categoryBreakdown.map(({ category, count, percentage }) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => onFilterByCategory(category)}
                  className="w-full text-left group block hover:bg-slate-800/40 p-1.5 -mx-1.5 rounded-lg transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                    <span className="font-medium text-slate-200 group-hover:text-orange-400 transition-colors truncate">
                      {category}
                    </span>
                    <span className="font-mono text-slate-400 tabular-nums shrink-0">
                      {count} {count === 1 ? 'peça' : 'peças'} ({percentage}%)
                    </span>
                  </div>
                  <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-orange-500 rounded-full transition-all"
                      style={{
                        width: `${Math.max(percentage, count > 0 ? 6 : 0)}%`,
                      }}
                    />
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800 space-y-2.5">
            <button
              type="button"
              onClick={onOpenNewProduct}
              className="w-full min-h-[40px] py-2.5 px-4 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Novo Cadastro de Produto</span>
            </button>
            <button
              type="button"
              onClick={() => onSwitchTab('catalog')}
              className="w-full min-h-[40px] py-2.5 px-4 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Layers className="w-4 h-4" aria-hidden="true" />
              <span>Abrir Catálogo &amp; Estoque</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
