import {
  formatCurrencyBRL,
  type Order,
  type Product,
} from './erpLogic';
import {
  formatQuantityBr,
  fromCents,
  roundQuantity,
  toCents,
} from './pricingAndWhatsApp';
import {
  calculateBidFinancials,
  type PublicBidItem,
} from './biddingModule';
import type { PurchaseInvoiceRecord } from './nfeXmlImporter';
import {
  formatMonthShortPtBr,
  getOrderEffectiveFinalTotal,
  type FinancialEntry,
} from './financialModule';
import { parseFlexibleQuantity } from './numericInputUtils';

export type ReportPeriodPreset =
  | 'this_month'
  | 'last_30_days'
  | 'last_90_days'
  | 'this_year'
  | 'all_time'
  | 'custom';

export interface ReportDateRange {
  startDate: string; // YYYY-MM-DD or ''
  endDate: string; // YYYY-MM-DD or ''
}

export interface DreSummary {
  grossRevenue: number;
  partsRevenue: number;
  servicesRevenue: number;
  ordersCount: number;
  averageTicket: number;
  estimatedCogs: number; // CMV (custo das peças vendidas)
  costCoveragePercent: number; // % dos itens com custo cadastrado
  grossProfit: number;
  grossMarginPercent: number;
  operatingExpenses: number; // Despesas fixas, impostos, serviços terceiros
  purchasesTotal: number; // Compras de estoque no período (XML)
  netOperatingResult: number;
  netMarginPercent: number;
}

export interface MonthlyProfitPoint {
  monthKey: string;
  label: string;
  receita: number;
  custo: number;
  lucroBruto: number;
}

export interface AbcProductRow {
  sku: string;
  name: string;
  quantitySold: number;
  revenue: number;
  estimatedCost: number;
  grossProfit: number;
  marginPercent: number;
  revenueSharePercent: number;
  cumulativeSharePercent: number;
  abcClass: 'A' | 'B' | 'C';
}

export interface CustomerRankingRow {
  customerName: string;
  document?: string;
  ordersCount: number;
  totalRevenue: number;
  averageTicket: number;
  lastOrderDate: string;
}

export interface BidProfitabilityRow {
  id: string;
  processNumber: string;
  agencyName: string;
  status: PublicBidItem['status'];
  offeredTotal: number;
  costTotal: number;
  profit: number;
  marginPercent: number;
}

function formatLocalDateIso(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getOrderIsoDate(order: Order): string {
  if (typeof order.createdAtMs === 'number' && order.createdAtMs > 0) {
    return formatLocalDateIso(new Date(order.createdAtMs));
  }
  const m = String(order.createdAt || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return formatLocalDateIso(new Date());
}

export function resolveReportDateRange(
  preset: ReportPeriodPreset,
  customRange?: ReportDateRange,
  now = new Date()
): ReportDateRange {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const todayIso = formatLocalDateIso(now);

  if (preset === 'this_month') {
    return { startDate: `${yyyy}-${mm}-01`, endDate: todayIso };
  }
  if (preset === 'last_30_days') {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    return { startDate: formatLocalDateIso(dt), endDate: todayIso };
  }
  if (preset === 'last_90_days') {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89);
    return { startDate: formatLocalDateIso(dt), endDate: todayIso };
  }
  if (preset === 'this_year') {
    return { startDate: `${yyyy}-01-01`, endDate: todayIso };
  }
  if (preset === 'custom' && customRange) {
    return {
      startDate: customRange.startDate || '',
      endDate: customRange.endDate || '',
    };
  }
  return { startDate: '', endDate: '' };
}

function isDateWithinRange(isoDate: string, range: ReportDateRange): boolean {
  if (!isoDate) return true;
  if (range.startDate && isoDate < range.startDate) return false;
  if (range.endDate && isoDate > range.endDate) return false;
  return true;
}

function isConcludedRealOrder(order: Order): boolean {
  if (order.isSimulation) return false;
  return (
    order.canonicalStatus === 'venda_concluida' ||
    order.status === 'Venda Concluída'
  );
}

/**
 * Calcula DRE Gerencial Simplificada com base nos pedidos concluídos, custos de peças,
 * XMLs de compra e despesas registradas no Financeiro dentro do período selecionado.
 */
export function computeManagementDre(params: {
  orders: Order[];
  products: Product[];
  purchaseInvoices: PurchaseInvoiceRecord[];
  financialEntries: FinancialEntry[];
  dateRange: ReportDateRange;
}): DreSummary {
  const productsById = new Map<string, Product>();
  const productsBySku = new Map<string, Product>();
  for (const p of params.products) {
    productsById.set(p.id, p);
    productsBySku.set(p.sku.toUpperCase(), p);
  }

  const periodOrders = params.orders.filter(
    (o) =>
      isConcludedRealOrder(o) &&
      isDateWithinRange(getOrderIsoDate(o), params.dateRange)
  );

  let grossRevenueCents = 0;
  let partsRevenueCents = 0;
  let servicesRevenueCents = 0;
  let cogsCents = 0;
  let totalPartLines = 0;
  let partLinesWithCost = 0;

  for (const order of periodOrders) {
    const orderTotalCents = toCents(getOrderEffectiveFinalTotal(order));
    grossRevenueCents += orderTotalCents;

    if (order.items && order.items.length > 0) {
      let linePartsSum = 0;
      let lineServicesSum = 0;
      for (const item of order.items) {
        const qty = parseFlexibleQuantity(item.quantity, 1);
        const unitPriceCents = toCents(Math.max(0, Number(item.unitPrice) || 0));
        const lineRevCents = Math.round(unitPriceCents * qty);
        if (item.itemType === 'service') {
          lineServicesSum += lineRevCents;
        } else {
          linePartsSum += lineRevCents;
          totalPartLines += 1;
          let unitCost =
            typeof item.unitCost === 'number' && item.unitCost > 0
              ? item.unitCost
              : 0;
          if (unitCost <= 0) {
            const matched =
              (item.catalogProductId
                ? productsById.get(item.catalogProductId)
                : undefined) ||
              productsBySku.get(String(item.sku || '').toUpperCase());
            if (matched && typeof matched.costPrice === 'number' && matched.costPrice > 0) {
              unitCost = matched.costPrice;
            }
          }
          if (unitCost > 0) {
            partLinesWithCost += 1;
            cogsCents += Math.round(toCents(unitCost) * qty);
          }
        }
      }
      const lineSum = linePartsSum + lineServicesSum;
      if (lineSum > 0 && orderTotalCents > 0) {
        // Proporciona desconto/frete entre peças e serviços
        const partsRatio = linePartsSum / lineSum;
        const adjParts = Math.round(orderTotalCents * partsRatio);
        partsRevenueCents += adjParts;
        servicesRevenueCents += orderTotalCents - adjParts;
      } else {
        partsRevenueCents += orderTotalCents;
      }
    } else {
      partsRevenueCents += orderTotalCents;
    }
  }

  let purchasesCents = 0;
  for (const inv of params.purchaseInvoices) {
    if (isDateWithinRange(inv.issueDate, params.dateRange)) {
      purchasesCents += toCents(inv.totalAmount || 0);
    }
  }

  let operatingExpensesCents = 0;
  const opExCategories = new Set([
    'despesa_fixa',
    'imposto_taxa',
    'fornecedor_servico',
    'outros',
  ]);
  for (const fin of params.financialEntries) {
    if (fin.status === 'canceled' || fin.type !== 'payable') continue;
    if (!opExCategories.has(fin.category)) continue;
    const refDate = fin.paidDate || fin.dueDate;
    if (isDateWithinRange(refDate, params.dateRange)) {
      operatingExpensesCents += toCents(fin.amount || 0);
    }
  }

  const grossProfitCents = grossRevenueCents - cogsCents;
  const netResultCents = grossProfitCents - operatingExpensesCents;
  const ordersCount = periodOrders.length;

  return {
    grossRevenue: fromCents(grossRevenueCents),
    partsRevenue: fromCents(partsRevenueCents),
    servicesRevenue: fromCents(servicesRevenueCents),
    ordersCount,
    averageTicket:
      ordersCount > 0 ? fromCents(Math.round(grossRevenueCents / ordersCount)) : 0,
    estimatedCogs: fromCents(cogsCents),
    costCoveragePercent:
      totalPartLines > 0
        ? Math.round((partLinesWithCost / totalPartLines) * 100)
        : 100,
    grossProfit: fromCents(grossProfitCents),
    grossMarginPercent:
      grossRevenueCents > 0
        ? Number(((grossProfitCents / grossRevenueCents) * 100).toFixed(1))
        : 0,
    operatingExpenses: fromCents(operatingExpensesCents),
    purchasesTotal: fromCents(purchasesCents),
    netOperatingResult: fromCents(netResultCents),
    netMarginPercent:
      grossRevenueCents > 0
        ? Number(((netResultCents / grossRevenueCents) * 100).toFixed(1))
        : 0,
  };
}

/**
 * Série mensal de Receita vs. Custo Estimado vs. Lucro Bruto (últimos N meses).
 */
export function computeMonthlyProfitSeries(
  orders: Order[],
  products: Product[],
  monthsCount = 6
): MonthlyProfitPoint[] {
  const productsById = new Map(products.map((p) => [p.id, p]));
  const productsBySku = new Map(
    products.map((p) => [p.sku.toUpperCase(), p])
  );
  const now = new Date();
  const buckets = new Map<string, { revCents: number; costCents: number }>();

  for (let i = monthsCount - 1; i >= 0; i--) {
    const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    buckets.set(key, { revCents: 0, costCents: 0 });
  }

  for (const order of orders) {
    if (!isConcludedRealOrder(order)) continue;
    const monthKey = getOrderIsoDate(order).slice(0, 7);
    const bucket = buckets.get(monthKey);
    if (!bucket) continue;
    bucket.revCents += toCents(getOrderEffectiveFinalTotal(order));

    for (const item of order.items || []) {
      if (item.itemType === 'service') continue;
      const qty = parseFlexibleQuantity(item.quantity, 1);
      let unitCost =
        typeof item.unitCost === 'number' && item.unitCost > 0
          ? item.unitCost
          : 0;
      if (unitCost <= 0) {
        const matched =
          (item.catalogProductId
            ? productsById.get(item.catalogProductId)
            : undefined) ||
          productsBySku.get(String(item.sku || '').toUpperCase());
        if (matched && typeof matched.costPrice === 'number') {
          unitCost = matched.costPrice;
        }
      }
      if (unitCost > 0) {
        bucket.costCents += Math.round(toCents(unitCost) * qty);
      }
    }
  }

  return Array.from(buckets.entries()).map(([monthKey, val]) => ({
    monthKey,
    label: formatMonthShortPtBr(monthKey),
    receita: fromCents(val.revCents),
    custo: fromCents(val.costCents),
    lucroBruto: fromCents(val.revCents - val.costCents),
  }));
}

/**
 * Curva ABC das peças e serviços mais vendidos no período.
 */
export function computeAbcProducts(params: {
  orders: Order[];
  products: Product[];
  dateRange: ReportDateRange;
}): AbcProductRow[] {
  const productsById = new Map(params.products.map((p) => [p.id, p]));
  const productsBySku = new Map(
    params.products.map((p) => [p.sku.toUpperCase(), p])
  );
  const map = new Map<
    string,
    { sku: string; name: string; qty: number; revCents: number; costCents: number }
  >();

  for (const order of params.orders) {
    if (!isConcludedRealOrder(order)) continue;
    if (!isDateWithinRange(getOrderIsoDate(order), params.dateRange)) continue;
    for (const item of order.items || []) {
      const key = (item.sku || item.name).trim().toUpperCase();
      const qty = parseFlexibleQuantity(item.quantity, 1);
      const revCents = Math.round(
        toCents(Math.max(0, Number(item.unitPrice) || 0)) * qty
      );
      let unitCost =
        typeof item.unitCost === 'number' && item.unitCost > 0
          ? item.unitCost
          : 0;
      if (unitCost <= 0 && item.itemType !== 'service') {
        const matched =
          (item.catalogProductId
            ? productsById.get(item.catalogProductId)
            : undefined) ||
          productsBySku.get(String(item.sku || '').toUpperCase());
        if (matched && typeof matched.costPrice === 'number') {
          unitCost = matched.costPrice;
        }
      }
      const costCents = Math.round(toCents(unitCost) * qty);

      const existing = map.get(key);
      if (existing) {
        existing.qty = roundQuantity(existing.qty + qty, 4);
        existing.revCents += revCents;
        existing.costCents += costCents;
      } else {
        map.set(key, {
          sku: item.sku || 'AVULSO',
          name: item.name,
          qty: roundQuantity(qty, 4),
          revCents,
          costCents,
        });
      }
    }
  }

  const sorted = Array.from(map.values()).sort(
    (a, b) => b.revCents - a.revCents
  );
  const totalRevCents = sorted.reduce((acc, row) => acc + row.revCents, 0);

  let cumulative = 0;
  return sorted.map((row) => {
    const share =
      totalRevCents > 0 ? (row.revCents / totalRevCents) * 100 : 0;
    const prevCumulative = cumulative;
    cumulative = Math.min(100, cumulative + share);
    const abcClass: 'A' | 'B' | 'C' =
      prevCumulative < 80 ? 'A' : prevCumulative < 95 ? 'B' : 'C';
    const profitCents = row.revCents - row.costCents;
    const marginPercent =
      row.revCents > 0
        ? Number(((profitCents / row.revCents) * 100).toFixed(1))
        : 0;

    return {
      sku: row.sku,
      name: row.name,
      quantitySold: row.qty,
      revenue: fromCents(row.revCents),
      estimatedCost: fromCents(row.costCents),
      grossProfit: fromCents(profitCents),
      marginPercent,
      revenueSharePercent: Number(share.toFixed(1)),
      cumulativeSharePercent: Number(cumulative.toFixed(1)),
      abcClass,
    };
  });
}

/**
 * Ranking de clientes e órgãos públicos por volume comprado.
 */
export function computeCustomerRanking(params: {
  orders: Order[];
  dateRange: ReportDateRange;
}): CustomerRankingRow[] {
  const map = new Map<
    string,
    {
      customerName: string;
      document?: string;
      ordersCount: number;
      revCents: number;
      lastOrderDate: string;
    }
  >();

  for (const order of params.orders) {
    if (!isConcludedRealOrder(order)) continue;
    const orderDate = getOrderIsoDate(order);
    if (!isDateWithinRange(orderDate, params.dateRange)) continue;
    const key = (
      order.customerDocument?.replace(/\D/g, '') ||
      order.customerName ||
      'Cliente'
    )
      .trim()
      .toLowerCase();
    const revCents = toCents(getOrderEffectiveFinalTotal(order));
    const existing = map.get(key);
    if (existing) {
      existing.ordersCount += 1;
      existing.revCents += revCents;
      if (orderDate > existing.lastOrderDate) {
        existing.lastOrderDate = orderDate;
      }
    } else {
      map.set(key, {
        customerName: order.customerName || 'Cliente',
        ...(order.customerDocument ? { document: order.customerDocument } : {}),
        ordersCount: 1,
        revCents,
        lastOrderDate: orderDate,
      });
    }
  }

  return Array.from(map.values())
    .sort((a, b) => b.revCents - a.revCents)
    .map((r) => ({
      customerName: r.customerName,
      ...(r.document ? { document: r.document } : {}),
      ordersCount: r.ordersCount,
      totalRevenue: fromCents(r.revCents),
      averageTicket:
        r.ordersCount > 0
          ? fromCents(Math.round(r.revCents / r.ordersCount))
          : 0,
      lastOrderDate: r.lastOrderDate,
    }));
}

/**
 * Rentabilidade consolidada das licitações / empenhos.
 */
export function computeBidProfitability(
  bids: PublicBidItem[]
): BidProfitabilityRow[] {
  return bids
    .filter(
      (b) =>
        b.status !== 'cancelado' &&
        b.status !== 'perdido_desclassificado' &&
        b.items.length > 0
    )
    .map((bid) => {
      const fin = calculateBidFinancials(bid.items);
      return {
        id: bid.id,
        processNumber: bid.processNumber,
        agencyName: bid.agencyName,
        status: bid.status,
        offeredTotal: fin.offeredTotal,
        costTotal: fin.costTotal,
        profit: fin.grossProfit,
        marginPercent: fin.marginPercent,
      };
    })
    .sort((a, b) => b.offeredTotal - a.offeredTotal);
}

function escapeCell(v: string | number): string {
  return `"${String(v ?? '').replace(/"/g, '""')}"`;
}

export function generateManagementReportCsv(params: {
  dre: DreSummary;
  abcRows: AbcProductRow[];
  periodLabel: string;
}): string {
  const lines: Array<Array<string | number>> = [
    ['RELATÓRIO GERENCIAL DE LUCRATIVIDADE E CURVA ABC', params.periodLabel],
    [],
    ['INDICADOR DRE', 'VALOR'],
    ['Receita Bruta (Vendas Concluídas)', formatCurrencyBRL(params.dre.grossRevenue)],
    ['Receita de Peças', formatCurrencyBRL(params.dre.partsRevenue)],
    ['Receita de Serviços', formatCurrencyBRL(params.dre.servicesRevenue)],
    ['Custo Estimado das Peças (CMV)', formatCurrencyBRL(params.dre.estimatedCogs)],
    ['Lucro Bruto', formatCurrencyBRL(params.dre.grossProfit)],
    ['Margem Bruta (%)', `${params.dre.grossMarginPercent}%`],
    ['Despesas Operacionais (Financeiro)', formatCurrencyBRL(params.dre.operatingExpenses)],
    ['Resultado Operacional Líquido', formatCurrencyBRL(params.dre.netOperatingResult)],
    ['Compras de Estoque (XML no período)', formatCurrencyBRL(params.dre.purchasesTotal)],
    [],
    [
      'Classe ABC',
      'Código / SKU',
      'Peça / Serviço',
      'Qtd. Vendida',
      'Receita (R$)',
      'Custo Estimado (R$)',
      'Lucro Bruto (R$)',
      'Margem (%)',
      'Participação (%)',
    ],
    ...params.abcRows.map((row) => [
      row.abcClass,
      row.sku,
      row.name,
      formatQuantityBr(row.quantitySold, 3),
      formatCurrencyBRL(row.revenue),
      formatCurrencyBRL(row.estimatedCost),
      formatCurrencyBRL(row.grossProfit),
      `${row.marginPercent}%`,
      `${row.revenueSharePercent}%`,
    ]),
  ];

  return (
    '\uFEFF' + lines.map((row) => row.map(escapeCell).join(';')).join('\n')
  );
}
