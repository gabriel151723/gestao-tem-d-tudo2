import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
} from 'recharts';
import { PieChart as PieChartIcon } from 'lucide-react';
import {
  Order,
  QuoteStatusSlice,
  QuoteStatusKey,
  calculateQuoteStatusDistribution,
  deduplicateOrdersForMetrics,
  getEffectiveCanonicalStatus,
} from '../erp/erpLogic';

interface QuoteStatusDonutChartProps {
  orders: Order[];
  onSelectStatus?: (statusKey: QuoteStatusKey) => void;
}

export const QuoteStatusDonutChart: React.FC<QuoteStatusDonutChartProps> = ({
  orders,
  onSelectStatus,
}) => {
  const uniqueOrders = useMemo(
    () => deduplicateOrdersForMetrics(orders),
    [orders]
  );

  // Calcula distribuição exclusivamente sobre o conjunto canônico deduplicado (sem dupla contagem de espelhos)
  const distribution = useMemo(
    () => calculateQuoteStatusDistribution(uniqueOrders, [], 'orders'),
    [uniqueOrders]
  );

  const cancelledCount = useMemo(
    () =>
      uniqueOrders.filter(
        (o) => getEffectiveCanonicalStatus(o) === 'cancelado'
      ).length,
    [uniqueOrders]
  );

  const chartData = useMemo(() => {
    if (distribution.totalActiveQuotes === 0) {
      return [
        {
          key: 'pendente' as QuoteStatusKey,
          label: 'Sem registros',
          fullStatusLabel: 'Nenhum orçamento registrado',
          count: 1,
          percentage: 0,
          color: '#1E293B',
          isEmptyPlaceholder: true,
        },
      ];
    }
    return distribution.slices.map((s) => ({
      ...s,
      isEmptyPlaceholder: false,
    }));
  }, [distribution]);

  return (
    <div
      className="bg-[#101624] border border-slate-800/85 rounded-xl p-5 flex flex-col justify-between space-y-4 h-full"
      data-testid="quote-status-donut-chart"
    >
      {/* Cabeçalho do Card */}
      <div className="border-b border-slate-800/80 pb-4">
        <div className="flex items-center gap-2">
          <PieChartIcon
            className="w-4 h-4 text-orange-400 shrink-0"
            aria-hidden="true"
          />
          <h3 className="text-sm sm:text-base font-bold text-white tracking-tight">
            Orçamentos por Etapa
          </h3>
        </div>
        <p className="text-xs text-slate-400 mt-0.5">
          Clique em uma etapa para filtrar o funil comercial
        </p>
      </div>

      {/* Área do Gráfico de Rosca + Legenda Interativa Plana */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center my-auto">
        <div className="sm:col-span-6 relative h-52 w-full flex items-center justify-center">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Tooltip
                contentStyle={{
                  backgroundColor: '#090D16',
                  borderColor: '#334155',
                  borderRadius: '0.625rem',
                  color: '#F8FAFC',
                  fontSize: '12px',
                  fontFamily: 'Plus Jakarta Sans, sans-serif',
                  boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.5)',
                }}
                itemStyle={{ color: '#F8FAFC' }}
                formatter={(value, _name, itemPayload) => {
                  const payloadObj = itemPayload?.payload as
                    | (QuoteStatusSlice & { isEmptyPlaceholder?: boolean })
                    | undefined;
                  if (payloadObj?.isEmptyPlaceholder) {
                    return ['0 orçamentos (0%)', 'Sem registros'];
                  }
                  const safeVal = Number(value ?? 0);
                  const pct = payloadObj?.percentage ?? 0;
                  return [
                    `${safeVal} ${safeVal === 1 ? 'orçamento' : 'orçamentos'} (${pct}%)`,
                    payloadObj?.label || 'Status',
                  ];
                }}
              />
              <Pie
                data={chartData}
                dataKey="count"
                nameKey="label"
                cx="50%"
                cy="50%"
                innerRadius={58}
                outerRadius={80}
                paddingAngle={distribution.totalActiveQuotes > 0 ? 4 : 0}
                stroke="#101624"
                strokeWidth={2}
                onClick={(entry) => {
                  const payload = entry as unknown as QuoteStatusSlice & {
                    isEmptyPlaceholder?: boolean;
                  };
                  if (
                    !payload?.isEmptyPlaceholder &&
                    payload?.key &&
                    onSelectStatus
                  ) {
                    onSelectStatus(payload.key);
                  }
                }}
                className="cursor-pointer focus:outline-none"
              >
                {chartData.map((entry) => (
                  <Cell key={`donut-cell-${entry.key}`} fill={entry.color} />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>

          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span
              className="text-2xl font-bold font-mono text-white tabular-nums leading-none"
              data-testid="donut-total-count"
            >
              {distribution.totalActiveQuotes}
            </span>
            <span className="text-[11px] font-medium text-slate-400 mt-1">
              {distribution.totalActiveQuotes === 1
                ? 'orçamento'
                : 'orçamentos'}
            </span>
          </div>
        </div>

        <div className="sm:col-span-6 divide-y divide-slate-800/70">
          {distribution.slices.map((slice) => (
            <button
              key={slice.key}
              type="button"
              onClick={() => onSelectStatus?.(slice.key)}
              data-testid={`donut-status-${slice.key}`}
              className="w-full text-left px-2.5 py-2.5 first:pt-1.5 last:pb-1.5 rounded-lg hover:bg-slate-800/45 transition-colors flex items-center justify-between gap-2 cursor-pointer group"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: slice.color }}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-200 group-hover:text-white whitespace-nowrap">
                    {slice.key === 'pendente'
                      ? 'Aguardando'
                      : slice.key === 'respondido'
                        ? 'Em Negociação'
                        : 'Concluídos'}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 tabular-nums whitespace-nowrap">
                    {slice.percentage}% do total
                  </p>
                </div>
              </div>

              <span className="text-sm font-bold font-mono text-white tabular-nums shrink-0">
                {slice.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Rodapé Explicativo */}
      <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>Cancelados fora do gráfico: {cancelledCount}</span>
        <span className="font-mono text-slate-400 tabular-nums">
          {distribution.pendenteCount} aguard. &middot;{' '}
          {distribution.respondidoCount} negoc. &middot;{' '}
          {distribution.fechadoCount} concl.
        </span>
      </div>
    </div>
  );
};
