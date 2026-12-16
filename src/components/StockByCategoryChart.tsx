import React from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import { CategoryStockItem, formatQuantityBr } from '../erp/erpLogic';

interface StockByCategoryChartProps {
  data: CategoryStockItem[];
  totalUnitsInStock: number;
  onSelectCategory?: (category: string) => void;
}

export const StockByCategoryChart: React.FC<StockByCategoryChartProps> = ({
  data,
  totalUnitsInStock,
  onSelectCategory,
}) => {
  return (
    <div
      className="bg-[#101624] border border-slate-800/85 rounded-xl p-5 space-y-4 h-full flex flex-col justify-between"
      data-testid="stock-by-category-chart"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/80 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-orange-400 shrink-0" aria-hidden="true" />
            <h3 className="text-sm sm:text-base font-bold text-white tracking-tight">
              Nível de Estoque por Categoria
            </h3>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Saldo físico de unidades comparado aos SKUs cadastrados
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3.5 text-[11px] font-mono tabular-nums">
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-orange-500 inline-block" />
            <span>Estoque ({formatQuantityBr(totalUnitsInStock, 3)} un.)</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
            <span>SKUs</span>
          </span>
        </div>
      </div>

      <div className="h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 10, right: 12, left: -8, bottom: 6 }}
            barGap={6}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="rgba(30, 41, 59, 0.7)"
              vertical={false}
            />
            <XAxis
              dataKey="shortLabel"
              tick={{ fill: '#94A3B8', fontSize: 11 }}
              axisLine={{ stroke: '#1E293B' }}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
            />
            <Tooltip
              cursor={{ fill: 'rgba(30, 41, 59, 0.35)' }}
              contentStyle={{
                backgroundColor: '#090D16',
                borderColor: '#334155',
                borderRadius: '0.625rem',
                color: '#F8FAFC',
                fontSize: '12px',
                fontFamily: 'Plus Jakarta Sans, sans-serif',
                boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.5)',
              }}
              formatter={(value, name) => {
                const safeVal = Number(value ?? 0);
                if (name === 'totalStock') {
                  return [`${formatQuantityBr(safeVal, 3)} unidades`, 'Saldo em Estoque'];
                }
                return [`${safeVal} peças`, 'SKUs Cadastrados'];
              }}
              labelFormatter={(_label, payload) => {
                const item = payload?.[0]?.payload as CategoryStockItem | undefined;
                return item?.category || String(_label);
              }}
            />
            <Bar
              dataKey="totalStock"
              name="totalStock"
              radius={[5, 5, 0, 0]}
              maxBarSize={40}
              onClick={(entry) => {
                const payload = (entry as unknown as { payload?: CategoryStockItem; category?: string });
                const cat = payload?.category || payload?.payload?.category;
                if (onSelectCategory && cat) {
                  onSelectCategory(cat);
                }
              }}
              className="cursor-pointer"
            >
              {data.map((entry) => (
                <Cell
                  key={`cell-stock-${entry.category}`}
                  fill={entry.totalStock > 0 ? '#F97316' : '#334155'}
                />
              ))}
            </Bar>
            <Bar
              dataKey="count"
              name="count"
              fill="#10B981"
              radius={[5, 5, 0, 0]}
              maxBarSize={28}
              onClick={(entry) => {
                const payload = (entry as unknown as { payload?: CategoryStockItem; category?: string });
                const cat = payload?.category || payload?.payload?.category;
                if (onSelectCategory && cat) {
                  onSelectCategory(cat);
                }
              }}
              className="cursor-pointer"
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};
