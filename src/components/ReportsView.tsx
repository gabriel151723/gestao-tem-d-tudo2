import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  downloadCsvFile,
  formatCurrencyBRL,
  formatQuantityBr,
  type Order,
  type Product,
} from '../erp/erpLogic';
import {
  BID_STATUS_LABELS,
  type PublicBidItem,
} from '../erp/biddingModule';
import type { PurchaseInvoiceRecord } from '../erp/nfeXmlImporter';
import {
  formatIsoDateBr,
  getTodayIsoDate,
  type FinancialEntry,
} from '../erp/financialModule';
import {
  computeAbcProducts,
  computeBidProfitability,
  computeCustomerRanking,
  computeManagementDre,
  computeMonthlyProfitSeries,
  generateManagementReportCsv,
  resolveReportDateRange,
  type ReportPeriodPreset,
} from '../erp/reportsModule';
import type { SellerItem } from '../erp/auxiliaryRegistrations';
import { SellerCommissionsPanel } from './SellerCommissionsPanel';

export interface ReportsViewProps {
  orders: Order[];
  products: Product[];
  purchaseInvoices: PurchaseInvoiceRecord[];
  bids: PublicBidItem[];
  financialEntries: FinancialEntry[];
  sellers?: SellerItem[];
  onSaveFinancialEntry?: (entry: FinancialEntry) => Promise<void>;
}

type ReportSubTab = 'dre' | 'abc' | 'customers' | 'bids' | 'commissions';

const PERIOD_PRESETS: Array<{ id: ReportPeriodPreset; label: string }> = [
  { id: 'this_month', label: 'Este Mês' },
  { id: 'last_30_days', label: 'Últimos 30 dias' },
  { id: 'last_90_days', label: 'Últimos 90 dias' },
  { id: 'this_year', label: 'Este Ano' },
  { id: 'all_time', label: 'Todo o Período' },
  { id: 'custom', label: 'Personalizado' },
];

export const ReportsView: React.FC<ReportsViewProps> = ({
  orders,
  products,
  purchaseInvoices,
  bids,
  financialEntries,
  sellers = [],
  onSaveFinancialEntry,
}) => {
  const [subTab, setSubTab] = useState<ReportSubTab>('dre');
  const [periodPreset, setPeriodPreset] =
    useState<ReportPeriodPreset>('all_time');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState(getTodayIsoDate());

  const dateRange = useMemo(
    () =>
      resolveReportDateRange(periodPreset, {
        startDate: customStart,
        endDate: customEnd,
      }),
    [periodPreset, customStart, customEnd]
  );

  const periodLabel = useMemo(() => {
    if (periodPreset === 'all_time') return 'Todo o Período';
    if (dateRange.startDate && dateRange.endDate) {
      return `${formatIsoDateBr(dateRange.startDate)} a ${formatIsoDateBr(dateRange.endDate)}`;
    }
    return (
      PERIOD_PRESETS.find((p) => p.id === periodPreset)?.label || 'Período'
    );
  }, [periodPreset, dateRange]);

  const dre = useMemo(
    () =>
      computeManagementDre({
        orders,
        products,
        purchaseInvoices,
        financialEntries,
        dateRange,
      }),
    [orders, products, purchaseInvoices, financialEntries, dateRange]
  );

  const monthlyProfit = useMemo(
    () => computeMonthlyProfitSeries(orders, products, 6),
    [orders, products]
  );

  const abcRows = useMemo(
    () => computeAbcProducts({ orders, products, dateRange }),
    [orders, products, dateRange]
  );

  const customerRows = useMemo(
    () => computeCustomerRanking({ orders, dateRange }),
    [orders, dateRange]
  );

  const bidRows = useMemo(() => computeBidProfitability(bids), [bids]);

  const handleExportCsv = () => {
    const csv = generateManagementReportCsv({
      dre,
      abcRows,
      periodLabel,
    });
    downloadCsvFile(
      csv,
      `relatorio_gerencial_dre_abc_${getTodayIsoDate()}.csv`
    );
  };

  return (
    <div className="space-y-5">
      {/* Cabeçalho + Seletor de Período */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white tracking-tight">
            Relatórios Gerenciais · Lucratividade, DRE e Curva ABC
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Análise real baseada em vendas concluídas, custos de estoque, XMLs de compra, despesas do financeiro e licitações.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={periodPreset}
            onChange={(e) =>
              setPeriodPreset(e.target.value as ReportPeriodPreset)
            }
            aria-label="Período do relatório"
            className="bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-orange-500"
          >
            {PERIOD_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          {periodPreset === 'custom' && (
            <>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                aria-label="Data inicial"
                className="bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono text-white outline-none"
              />
              <span className="text-xs text-slate-500">até</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                aria-label="Data final"
                className="bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono text-white outline-none"
              />
            </>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#111827] hover:bg-slate-800 border border-slate-700 text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar DRE / ABC (CSV)</span>
          </button>
        </div>
      </div>

      {/* 4 KPIs Executivos */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Faturamento Bruto
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
            {formatCurrencyBRL(dre.grossRevenue)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1.5">
            {dre.ordersCount} venda(s) · Ticket {formatCurrencyBRL(dre.averageTicket)}
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Lucro Bruto (Pós-CMV)
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
            {formatCurrencyBRL(dre.grossProfit)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1.5">
            Margem {dre.grossMarginPercent}% · Cobertura custo {dre.costCoveragePercent}%
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Despesas Operacionais
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-rose-300 mt-1">
            {formatCurrencyBRL(dre.operatingExpenses)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1.5">
            Compras XML estoque: {formatCurrencyBRL(dre.purchasesTotal)}
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Resultado Operacional Líquido
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              dre.netOperatingResult >= 0 ? 'text-cyan-300' : 'text-rose-400'
            }`}
          >
            {formatCurrencyBRL(dre.netOperatingResult)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1.5">
            Margem líquida: {dre.netMarginPercent}% · {periodLabel}
          </div>
        </div>
      </div>

      {/* Sub-navegação dos Relatórios */}
      <div
        className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg"
        role="tablist"
        aria-label="Tipo de relatório gerencial"
      >
        {(
          [
            { id: 'dre', label: 'DRE & Lucratividade' },
            { id: 'abc', label: `Curva ABC (${abcRows.length})` },
            { id: 'customers', label: `Ranking de Clientes (${customerRows.length})` },
            { id: 'bids', label: `Margem em Licitações (${bidRows.length})` },
            { id: 'commissions', label: 'Comissões de Vendedores' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            data-testid={`reports-subtab-${tab.id}`}
            aria-selected={subTab === tab.id}
            onClick={() => setSubTab(tab.id)}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              subTab === tab.id
                ? 'bg-orange-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* ABA 1: DRE & Evolução Mensal */}
      {subTab === 'dre' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Demonstrativo DRE */}
          <div className="xl:col-span-5 bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white">
                DRE Gerencial Simplificada
              </h3>
              <p className="text-[11px] text-slate-400">
                Período: {periodLabel}
              </p>
            </div>
            <div className="divide-y divide-slate-800/70 text-xs">
              <div className="px-4 py-2.5 flex items-center justify-between">
                <span className="font-semibold text-white">
                  (+) Receita Bruta de Vendas
                </span>
                <span className="font-mono tabular-nums font-bold text-white">
                  {formatCurrencyBRL(dre.grossRevenue)}
                </span>
              </div>
              <div className="px-4 py-2 flex items-center justify-between text-slate-400 pl-7">
                <span>Receita de Peças</span>
                <span className="font-mono tabular-nums text-slate-300">
                  {formatCurrencyBRL(dre.partsRevenue)}
                </span>
              </div>
              <div className="px-4 py-2 flex items-center justify-between text-slate-400 pl-7">
                <span>Receita de Serviços / Mão de Obra</span>
                <span className="font-mono tabular-nums text-slate-300">
                  {formatCurrencyBRL(dre.servicesRevenue)}
                </span>
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between">
                <span className="text-rose-300">
                  (-) Custo Estimado das Peças (CMV)
                </span>
                <span className="font-mono tabular-nums text-rose-300">
                  -{formatCurrencyBRL(dre.estimatedCogs)}
                </span>
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between bg-[#0B0F17]/60">
                <span className="font-bold text-emerald-400">
                  (=) Lucro Bruto ({dre.grossMarginPercent}%)
                </span>
                <span className="font-mono tabular-nums font-bold text-emerald-400">
                  {formatCurrencyBRL(dre.grossProfit)}
                </span>
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between">
                <span className="text-rose-300">
                  (-) Despesas Operacionais (Financeiro)
                </span>
                <span className="font-mono tabular-nums text-rose-300">
                  -{formatCurrencyBRL(dre.operatingExpenses)}
                </span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between bg-[#0B0F17]">
                <span className="font-bold text-white">
                  (=) Resultado Operacional Líquido ({dre.netMarginPercent}%)
                </span>
                <span
                  className={`font-mono tabular-nums font-bold text-sm ${
                    dre.netOperatingResult >= 0
                      ? 'text-cyan-300'
                      : 'text-rose-400'
                  }`}
                >
                  {formatCurrencyBRL(dre.netOperatingResult)}
                </span>
              </div>
            </div>
            {dre.costCoveragePercent < 100 && dre.ordersCount > 0 && (
              <div className="px-4 py-2.5 border-t border-slate-800 text-[11px] text-amber-300 bg-amber-950/20">
                Atenção: {dre.costCoveragePercent}% das linhas de peças vendidas possuem preço de custo cadastrado. Cadastre o custo nas peças (ou importe XMLs de compra) para precisão total do CMV.
              </div>
            )}
          </div>

          {/* Gráfico Mensal Receita x Custo x Lucro */}
          <div className="xl:col-span-7 bg-[#111827] border border-slate-800 rounded-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Evolução Mensal · Receita vs. Custo vs. Lucro Bruto
                </h3>
                <p className="text-[11px] text-slate-400">
                  Últimos 6 meses de pedidos concluídos no ERP.
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-mono">
                <span className="text-orange-400">■ Receita</span>
                <span className="text-slate-400">■ Custo</span>
                <span className="text-emerald-400">■ Lucro Bruto</span>
              </div>
            </div>

            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={monthlyProfit}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="#1e293b"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    axisLine={{ stroke: '#334155' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) =>
                      v >= 1000 ? `R$${(v / 1000).toFixed(0)}k` : `R$${v}`
                    }
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0B0F17',
                      borderColor: '#334155',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    formatter={(value: unknown, name: unknown) => [
                      formatCurrencyBRL(Number(value) || 0),
                      name === 'receita'
                        ? 'Receita'
                        : name === 'custo'
                          ? 'Custo (CMV)'
                          : 'Lucro Bruto',
                    ]}
                  />
                  <Bar
                    dataKey="receita"
                    fill="#f97316"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={24}
                  />
                  <Bar
                    dataKey="custo"
                    fill="#64748b"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={24}
                  />
                  <Bar
                    dataKey="lucroBruto"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={24}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* ABA 2: Curva ABC */}
      {subTab === 'abc' && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-white">
              Curva ABC de Peças e Serviços Vendidos
            </span>
            <span className="text-[11px] text-slate-400">
              Classe A: até 80% do faturamento · Classe B: 80%–95% · Classe C: últimos 5%
            </span>
          </div>

          {abcRows.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              Nenhuma venda concluída encontrada no período selecionado para montar a Curva ABC.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-[#0B0F17]/60">
                    <th className="py-2.5 px-3 text-center">ABC</th>
                    <th className="py-2.5 px-3">SKU</th>
                    <th className="py-2.5 px-3">Peça / Serviço</th>
                    <th className="py-2.5 px-3 text-right">Qtd</th>
                    <th className="py-2.5 px-3 text-right">Receita</th>
                    <th className="py-2.5 px-3 text-right">Custo Est.</th>
                    <th className="py-2.5 px-3 text-right">Lucro Bruto</th>
                    <th className="py-2.5 px-3 text-right">Margem</th>
                    <th className="py-2.5 px-3 text-right">Partic.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {abcRows.map((row) => (
                    <tr
                      key={`${row.sku}-${row.name}`}
                      className="hover:bg-slate-800/40"
                    >
                      <td className="py-2.5 px-3 text-center font-mono font-bold">
                        <span
                          className={
                            row.abcClass === 'A'
                              ? 'text-emerald-400'
                              : row.abcClass === 'B'
                                ? 'text-amber-300'
                                : 'text-slate-400'
                          }
                        >
                          {row.abcClass}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-300">
                        {row.sku}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-white">
                        {row.name}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">
                        {formatQuantityBr(row.quantitySold, 3)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-white">
                        {formatCurrencyBRL(row.revenue)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-400">
                        {formatCurrencyBRL(row.estimatedCost)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-400">
                        {formatCurrencyBRL(row.grossProfit)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">
                        {row.marginPercent}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-400">
                        {row.revenueSharePercent}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ABA 3: Ranking de Clientes */}
      {subTab === 'customers' && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 text-xs font-semibold text-white">
            Ranking de Clientes e Órgãos Públicos por Volume Comprado
          </div>
          {customerRows.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              Nenhuma venda concluída no período selecionado.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-[#0B0F17]/60">
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Cliente / Órgão</th>
                    <th className="py-2.5 px-3">CPF / CNPJ</th>
                    <th className="py-2.5 px-3 text-right">Pedidos</th>
                    <th className="py-2.5 px-3 text-right">Ticket Médio</th>
                    <th className="py-2.5 px-3 text-right">Última Compra</th>
                    <th className="py-2.5 px-3 text-right">Total Comprado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {customerRows.map((row, idx) => (
                    <tr
                      key={`${row.customerName}-${idx}`}
                      className="hover:bg-slate-800/40"
                    >
                      <td className="py-2.5 px-3 font-mono text-slate-500">
                        {String(idx + 1).padStart(2, '0')}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-white">
                        {row.customerName}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-400">
                        {row.document || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">
                        {row.ordersCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                        {formatCurrencyBRL(row.averageTicket)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-400">
                        {formatIsoDateBr(row.lastOrderDate)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-emerald-400">
                        {formatCurrencyBRL(row.totalRevenue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ABA 4: Margem em Licitações */}
      {subTab === 'bids' && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 text-xs font-semibold text-white">
            Rentabilidade por Processo Licitatório / Empenho
          </div>
          {bidRows.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              Nenhuma licitação ativa com itens precificados encontrada.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-[#0B0F17]/60">
                    <th className="py-2.5 px-3">Processo</th>
                    <th className="py-2.5 px-3">Órgão Público</th>
                    <th className="py-2.5 px-3">Fase</th>
                    <th className="py-2.5 px-3 text-right">Valor Ofertado</th>
                    <th className="py-2.5 px-3 text-right">Custo Total</th>
                    <th className="py-2.5 px-3 text-right">Lucro Estimado</th>
                    <th className="py-2.5 px-3 text-right">Margem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {bidRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-800/40">
                      <td className="py-2.5 px-3 font-mono font-semibold text-orange-300">
                        {row.processNumber}
                      </td>
                      <td className="py-2.5 px-3 text-white font-medium">
                        {row.agencyName}
                      </td>
                      <td className="py-2.5 px-3 text-slate-300">
                        {BID_STATUS_LABELS[row.status]}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-white font-semibold">
                        {formatCurrencyBRL(row.offeredTotal)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-400">
                        {formatCurrencyBRL(row.costTotal)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold ${
                          row.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatCurrencyBRL(row.profit)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold ${
                          row.marginPercent >= 20
                            ? 'text-emerald-400'
                            : row.marginPercent >= 10
                              ? 'text-amber-300'
                              : 'text-rose-400'
                        }`}
                      >
                        {row.marginPercent}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ABA 5: Comissões por Vendedor */}
      {subTab === 'commissions' && (
        <SellerCommissionsPanel
          orders={orders}
          sellers={sellers}
          financialEntries={financialEntries}
          dateRange={dateRange}
          periodLabel={periodLabel}
          onSaveFinancialEntry={onSaveFinancialEntry}
        />
      )}
    </div>
  );
};

export default ReportsView;
