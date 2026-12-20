/**
 * Motor puro de:
 * 1) Reposição Inteligente de Estoque (Estoque Mínimo + Giro 30 dias de Pedidos e OS)
 *    com Comparador Histórico de Preços por Fornecedor (a partir das NF-es XML importadas)
 *    e geração de Cotação/Pedido de Compra agrupado por fornecedor (WhatsApp + PDF + CSV).
 * 2) Apuração de Comissões por Vendedor (% sobre vendas concluídas, configurável por vendedor)
 *    com detecção anti-duplicidade e lançamento direto no Contas a Pagar.
 */

import {
  formatCurrencyBRL,
  parseSolicitacaoItems,
  type Order,
  type Product,
} from './erpLogic';
import {
  formatQuantityBr,
  fromCents,
  roundQuantity,
  toCents,
} from './pricingAndWhatsApp';
import type { SupplierItem } from './customerSupplierRegistrations';
import {
  normalizeRegistrationDocId,
  type SellerItem,
} from './auxiliaryRegistrations';
import type {
  PurchaseInvoiceRecord,
  SupplierProductLink,
} from './nfeXmlImporter';
import type { ServiceOrderRecord } from './serviceOrderModule';
import {
  formatIsoDateBr,
  getOrderEffectiveFinalTotal,
  getTodayIsoDate,
  type FinancialEntry,
} from './financialModule';
import type { ReportDateRange } from './reportsModule';
import { onlyDigits } from './fiscalConfigService';
import { parseFlexibleQuantity } from './numericInputUtils';

export const MIN_STOCK_OVERRIDES_STORAGE_KEY =
  'tem_de_tudo_min_stock_overrides_v1';
export const DEFAULT_MIN_STOCK_LEVEL = 3;

export const SELLER_COMMISSION_RATES_STORAGE_KEY =
  'tem_de_tudo_seller_commission_rates_v1';
export const DEFAULT_SELLER_COMMISSION_PERCENT = 3;

export type ReplenishmentUrgency =
  | 'ruptura'
  | 'critico'
  | 'reposicao'
  | 'saudavel';

export interface SupplierPriceOffer {
  supplierKey: string;
  supplierId?: string;
  supplierName: string;
  supplierCnpj?: string;
  supplierPhone?: string;
  supplierCode?: string;
  lastUnitCost: number;
  minUnitCost: number;
  maxUnitCost: number;
  lastPurchaseDate: string; // YYYY-MM-DD
  lastInvoiceNumber?: string;
  purchasesCount: number;
}

export interface ReplenishmentSuggestionItem {
  product: Product;
  currentStock: number;
  minStock: number;
  hasCustomMinStock: boolean;
  turnover30d: number;
  ordersTurnover30d: number;
  workshopTurnover30d: number;
  targetStock: number;
  suggestedQty: number;
  coverageDays: number | null; // null se sem giro nos últimos 30d
  urgency: ReplenishmentUrgency;
  supplierOffers: SupplierPriceOffer[];
  bestSupplier?: SupplierPriceOffer;
  lastSupplier?: SupplierPriceOffer;
  highestUnitCost: number;
  referenceUnitCost: number; // melhor custo conhecido ou costPrice do produto
  estimatedLineCost: number;
  potentialSavingAmount: number;
  potentialSavingPercent: number;
}

export interface ReplenishmentSummaryMetrics {
  rupturaCount: number;
  criticoCount: number;
  needsPurchaseCount: number;
  totalSuggestedUnits: number;
  totalEstimatedCost: number;
  totalPotentialSaving: number;
  productsWithPriceComparison: number;
}

export interface PurchaseQuoteLineInput {
  item: ReplenishmentSuggestionItem;
  quantity: number;
  chosenSupplierKey: string; // '__sem_fornecedor__' se sem fornecedor escolhido
}

export interface SupplierPurchaseOrderGroup {
  supplierKey: string;
  supplierId?: string;
  supplierName: string;
  supplierCnpj?: string;
  supplierPhone?: string;
  lines: Array<{
    productId: string;
    sku: string;
    supplierCode?: string;
    name: string;
    brand?: string;
    unit: string;
    quantity: number;
    referenceUnitCost: number;
    estimatedSubtotal: number;
    currentStock: number;
    turnover30d: number;
  }>;
  totalUnits: number;
  estimatedTotal: number;
  whatsappMessage: string;
  whatsappUrl: string | null;
}

export interface SellerCommissionOrderDetail {
  orderId: string;
  protocol: string;
  dateIso: string;
  customerName: string;
  orderTotal: number;
  commissionAmount: number;
}

export interface SellerCommissionRow {
  sellerKey: string;
  sellerId?: string;
  sellerName: string;
  sellerPhone?: string;
  sellerEmail?: string;
  active: boolean;
  ordersCount: number;
  grossSalesTotal: number;
  averageTicket: number;
  commissionPercent: number;
  commissionAmount: number;
  orders: SellerCommissionOrderDetail[];
  existingPayableEntry?: FinancialEntry;
}

export interface SellerCommissionsSummary {
  totalCommissionableSales: number;
  totalCommissionAmount: number;
  effectiveAverageRatePercent: number;
  sellersWithSalesCount: number;
  pendingLaunchCount: number;
  pendingLaunchAmount: number;
  unassignedOrdersCount: number;
  unassignedSalesTotal: number;
}

function normalizePhoneDigitsForBrazilWa(raw?: string): string | null {
  const digits = onlyDigits(raw);
  if (digits.length < 10 || digits.length > 13) return null;
  if (digits.startsWith('55') && digits.length >= 12) return digits;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return null;
}

function formatLocalIsoDate(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function subtractDaysIso(todayIso: string, days: number): string {
  const m = todayIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return todayIso;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - days);
  return formatLocalIsoDate(dt);
}

function extractOrderIsoDate(order: Order): string {
  if (typeof order.createdAtMs === 'number' && order.createdAtMs > 0) {
    return formatLocalIsoDate(new Date(order.createdAtMs));
  }
  const br = String(order.createdAt || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const iso = String(order.updatedAt || '').match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  return getTodayIsoDate();
}

function isConcludedRealOrder(order: Order): boolean {
  if (order.isSimulation) return false;
  return (
    order.canonicalStatus === 'venda_concluida' ||
    order.status === 'Venda Concluída'
  );
}

function normalizeTextKey(val?: string): string {
  return String(val || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

export function loadMinStockOverrides(): Record<string, number> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(MIN_STOCK_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed || {})) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) {
        out[k] = Math.round(n * 100) / 100;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveMinStockOverrides(
  overrides: Record<string, number>
): Record<string, number> {
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(overrides)) {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) {
      clean[k] = Math.round(n * 100) / 100;
    }
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(
        MIN_STOCK_OVERRIDES_STORAGE_KEY,
        JSON.stringify(clean)
      );
    } catch {
      // ignora quota
    }
  }
  return clean;
}

export function loadSellerCommissionRates(): Record<string, number> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(
      SELLER_COMMISSION_RATES_STORAGE_KEY
    );
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed || {})) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0 && n <= 100) {
        out[k] = Math.round(n * 100) / 100;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveSellerCommissionRates(
  rates: Record<string, number>
): Record<string, number> {
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(rates)) {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0 && n <= 100) {
      clean[k] = Math.round(n * 100) / 100;
    }
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(
        SELLER_COMMISSION_RATES_STORAGE_KEY,
        JSON.stringify(clean)
      );
    } catch {
      // ignora quota
    }
  }
  return clean;
}

function matchSupplierRecord(
  suppliers: SupplierItem[],
  cnpj?: string,
  name?: string
): SupplierItem | undefined {
  const digits = onlyDigits(cnpj);
  if (digits.length === 14) {
    const byDoc = suppliers.find((s) => onlyDigits(s.document) === digits);
    if (byDoc) return byDoc;
  }
  const key = normalizeTextKey(name);
  if (key.length >= 3) {
    return suppliers.find(
      (s) =>
        normalizeTextKey(s.name) === key ||
        normalizeTextKey(s.tradeName) === key
    );
  }
  return undefined;
}

/**
 * Calcula sugestões automáticas de reposição de estoque (Estoque Mínimo + Giro dos últimos 30 dias)
 * integrando vendas concluídas, OS da oficina e comparativo histórico de preços por fornecedor.
 */
export function buildReplenishmentSuggestions(params: {
  products: Product[];
  orders: Order[];
  serviceOrders: ServiceOrderRecord[];
  purchaseInvoices: PurchaseInvoiceRecord[];
  supplierLinks?: SupplierProductLink[];
  suppliers: SupplierItem[];
  minStockOverrides?: Record<string, number>;
  defaultMinStock?: number;
  turnoverDays?: number;
  todayIso?: string;
}): {
  items: ReplenishmentSuggestionItem[];
  summary: ReplenishmentSummaryMetrics;
} {
  const todayIso = params.todayIso || getTodayIsoDate();
  const turnoverDays = Math.max(7, params.turnoverDays ?? 30);
  const startIso = subtractDaysIso(todayIso, turnoverDays - 1);
  const defaultMinStock = Math.max(
    0,
    params.defaultMinStock ?? DEFAULT_MIN_STOCK_LEVEL
  );
  const overrides = params.minStockOverrides || {};

  // Indexação rápida dos produtos por ID e SKU
  const prodIdBySku = new Map<string, string>();
  for (const p of params.products) {
    prodIdBySku.set(p.sku.trim().toUpperCase(), p.id);
  }

  // 1) Giro nos últimos N dias — Pedidos concluídos
  const ordersTurnoverById = new Map<string, number>();
  const includedOrderIds = new Set<string>();
  for (const order of params.orders) {
    if (!isConcludedRealOrder(order)) continue;
    const orderDate = extractOrderIsoDate(order);
    if (orderDate < startIso || orderDate > todayIso) continue;

    if (order.canonicalId) includedOrderIds.add(order.canonicalId);
    if (order.id) includedOrderIds.add(order.id);

    const lines =
      order.items.length === 1 && order.items[0].name.includes('|')
        ? parseSolicitacaoItems(
            order.items[0].name,
            undefined,
            order.items[0].unitPrice ?? 0
          )
        : order.items;

    for (const line of lines) {
      if (line.itemType === 'service') continue;
      const qty = parseFlexibleQuantity(line.quantity, 0);
      if (qty <= 0) continue;
      const skuKey = String(line.catalogSku || line.sku || '')
        .trim()
        .toUpperCase();
      const targetId =
        line.catalogProductId || (skuKey ? prodIdBySku.get(skuKey) : undefined);
      if (!targetId) continue;
      ordersTurnoverById.set(
        targetId,
        roundQuantity((ordersTurnoverById.get(targetId) || 0) + qty)
      );
    }
  }

  // 2) Giro nos últimos N dias — OS prontas/entregues não duplicadas com pedido
  const workshopTurnoverById = new Map<string, number>();
  for (const os of params.serviceOrders) {
    if (os.status !== 'pronta' && os.status !== 'entregue') continue;
    if (os.linkedOrderId && includedOrderIds.has(os.linkedOrderId)) continue;
    const refDate = os.completedDate || os.entryDate || '';
    if (refDate && (refDate < startIso || refDate > todayIso)) continue;

    for (const it of os.items || []) {
      if (it.itemType !== 'part') continue;
      const qty = parseFlexibleQuantity(it.quantity, 0);
      if (qty <= 0) continue;
      const skuKey = String(it.sku || '').trim().toUpperCase();
      const targetId =
        it.catalogProductId || (skuKey ? prodIdBySku.get(skuKey) : undefined);
      if (!targetId) continue;
      workshopTurnoverById.set(
        targetId,
        roundQuantity((workshopTurnoverById.get(targetId) || 0) + qty)
      );
    }
  }

  // 3) Histórico comparativo de preços por produto x fornecedor (XMLs + Vínculos)
  const offersByProductId = new Map<string, Map<string, SupplierPriceOffer>>();

  const registerOffer = (entry: {
    productId: string;
    supplierName: string;
    supplierCnpj?: string;
    supplierCode?: string;
    unitCost: number;
    purchaseDate: string;
    invoiceNumber?: string;
    incrementCount: boolean;
  }) => {
    if (!entry.productId || !Number.isFinite(entry.unitCost) || entry.unitCost <= 0) {
      return;
    }
    const cnpjDigits = onlyDigits(entry.supplierCnpj);
    const matchedSup = matchSupplierRecord(
      params.suppliers,
      cnpjDigits,
      entry.supplierName
    );
    const supplierKey =
      cnpjDigits.length === 14
        ? cnpjDigits
        : normalizeTextKey(matchedSup?.name || entry.supplierName) ||
          'FORNECEDOR';

    let prodMap = offersByProductId.get(entry.productId);
    if (!prodMap) {
      prodMap = new Map<string, SupplierPriceOffer>();
      offersByProductId.set(entry.productId, prodMap);
    }

    const existing = prodMap.get(supplierKey);
    const cleanCost = fromCents(toCents(entry.unitCost));
    if (!existing) {
      prodMap.set(supplierKey, {
        supplierKey,
        supplierId: matchedSup?.id,
        supplierName: matchedSup?.tradeName || matchedSup?.name || entry.supplierName,
        supplierCnpj: matchedSup?.document || entry.supplierCnpj,
        supplierPhone: matchedSup?.phone,
        supplierCode: entry.supplierCode,
        lastUnitCost: cleanCost,
        minUnitCost: cleanCost,
        maxUnitCost: cleanCost,
        lastPurchaseDate: entry.purchaseDate,
        lastInvoiceNumber: entry.invoiceNumber,
        purchasesCount: entry.incrementCount ? 1 : 0,
      });
    } else {
      const isNewer =
        entry.purchaseDate >= existing.lastPurchaseDate &&
        Boolean(entry.purchaseDate);
      prodMap.set(supplierKey, {
        ...existing,
        supplierId: existing.supplierId || matchedSup?.id,
        supplierPhone: existing.supplierPhone || matchedSup?.phone,
        supplierCode:
          (isNewer && entry.supplierCode) || existing.supplierCode,
        lastUnitCost: isNewer ? cleanCost : existing.lastUnitCost,
        minUnitCost: Math.min(existing.minUnitCost, cleanCost),
        maxUnitCost: Math.max(existing.maxUnitCost, cleanCost),
        lastPurchaseDate: isNewer
          ? entry.purchaseDate
          : existing.lastPurchaseDate,
        lastInvoiceNumber:
          (isNewer && entry.invoiceNumber) || existing.lastInvoiceNumber,
        purchasesCount:
          existing.purchasesCount + (entry.incrementCount ? 1 : 0),
      });
    }
  };

  for (const inv of params.purchaseInvoices) {
    const issueDate = String(inv.issueDate || inv.importedAt || '').slice(0, 10);
    for (const item of inv.items || []) {
      if (item.action === 'ignore') continue;
      const skuKey = String(item.productSku || '').trim().toUpperCase();
      const productId =
        item.productId || (skuKey ? prodIdBySku.get(skuKey) : undefined);
      if (!productId) continue;
      const cost =
        Number(item.effectiveUnitCost) > 0
          ? Number(item.effectiveUnitCost)
          : Number(item.unitPrice) || 0;
      registerOffer({
        productId,
        supplierName: inv.supplierName || 'Fornecedor XML',
        supplierCnpj: inv.supplierCnpj,
        supplierCode: item.supplierCode,
        unitCost: cost,
        purchaseDate: issueDate,
        invoiceNumber: inv.invoiceNumber,
        incrementCount: true,
      });
    }
  }

  for (const link of params.supplierLinks || []) {
    const skuKey = String(link.productSku || '').trim().toUpperCase();
    const productId =
      link.productId || (skuKey ? prodIdBySku.get(skuKey) : undefined);
    if (!productId || !link.lastUnitCost || link.lastUnitCost <= 0) continue;
    registerOffer({
      productId,
      supplierName: link.supplierName || 'Fornecedor Vinculado',
      supplierCnpj: link.supplierCnpjDigits,
      supplierCode: link.supplierCode,
      unitCost: link.lastUnitCost,
      purchaseDate: String(link.updatedAt || '').slice(0, 10),
      incrementCount: false,
    });
  }

  // 4) Consolida cada produto
  const items: ReplenishmentSuggestionItem[] = [];
  let rupturaCount = 0;
  let criticoCount = 0;
  let needsPurchaseCount = 0;
  let totalSuggestedUnits = 0;
  let totalEstimatedCostCents = 0;
  let totalPotentialSavingCents = 0;
  let productsWithPriceComparison = 0;

  for (const product of params.products) {
    if (product.demo) continue;
    const currentStock = Math.max(0, Number(product.stock) || 0);
    const hasCustomMinStock = Object.prototype.hasOwnProperty.call(
      overrides,
      product.id
    );
    const minStock = hasCustomMinStock
      ? Math.max(0, Number(overrides[product.id]) || 0)
      : product.madeToOrder
        ? 0
        : defaultMinStock;

    const ordersTurnover30d = ordersTurnoverById.get(product.id) || 0;
    const workshopTurnover30d = workshopTurnoverById.get(product.id) || 0;
    const turnover30d = roundQuantity(ordersTurnover30d + workshopTurnover30d);

    // Regra escolhida pelo usuário: Estoque Mínimo + Giro dos últimos 30 dias
    const targetStock = roundQuantity(minStock + turnover30d);
    const deficit = Math.max(0, targetStock - currentStock);
    const suggestedQty = deficit > 0 ? Math.ceil(deficit) : 0;

    const dailyRate = turnover30d > 0 ? turnover30d / turnoverDays : 0;
    const coverageDays =
      dailyRate > 0 ? Math.floor(currentStock / dailyRate) : null;

    let urgency: ReplenishmentUrgency = 'saudavel';
    if (suggestedQty > 0) {
      if (currentStock <= 0) {
        urgency = 'ruptura';
        rupturaCount += 1;
      } else if (
        currentStock <= minStock ||
        (coverageDays !== null && coverageDays <= 7)
      ) {
        urgency = 'critico';
        criticoCount += 1;
      } else {
        urgency = 'reposicao';
      }
      needsPurchaseCount += 1;
      totalSuggestedUnits += suggestedQty;
    }

    const offerMap = offersByProductId.get(product.id);
    const supplierOffers = offerMap
      ? Array.from(offerMap.values()).sort(
          (a, b) => a.lastUnitCost - b.lastUnitCost
        )
      : [];
    if (supplierOffers.length >= 2) {
      productsWithPriceComparison += 1;
    }

    const bestSupplier = supplierOffers[0];
    const lastSupplier =
      supplierOffers.length > 0
        ? [...supplierOffers].sort((a, b) =>
            b.lastPurchaseDate.localeCompare(a.lastPurchaseDate)
          )[0]
        : undefined;
    const highestUnitCost =
      supplierOffers.length > 0
        ? Math.max(...supplierOffers.map((o) => o.lastUnitCost))
        : Number(product.costPrice) || 0;

    const referenceUnitCost =
      bestSupplier?.lastUnitCost ??
      (Number(product.costPrice) > 0 ? Number(product.costPrice) : 0);

    const estimatedLineCents = Math.round(
      toCents(referenceUnitCost) * suggestedQty
    );
    const highestLineCents = Math.round(
      toCents(highestUnitCost) * suggestedQty
    );
    const savingCents =
      supplierOffers.length >= 2 && highestLineCents > estimatedLineCents
        ? highestLineCents - estimatedLineCents
        : 0;
    const potentialSavingPercent =
      supplierOffers.length >= 2 && highestUnitCost > 0 && referenceUnitCost > 0
        ? Number(
            (
              ((highestUnitCost - referenceUnitCost) / highestUnitCost) *
              100
            ).toFixed(1)
          )
        : 0;

    if (suggestedQty > 0) {
      totalEstimatedCostCents += estimatedLineCents;
      totalPotentialSavingCents += savingCents;
    }

    items.push({
      product,
      currentStock,
      minStock,
      hasCustomMinStock,
      turnover30d,
      ordersTurnover30d,
      workshopTurnover30d,
      targetStock,
      suggestedQty,
      coverageDays,
      urgency,
      supplierOffers,
      bestSupplier,
      lastSupplier,
      highestUnitCost,
      referenceUnitCost,
      estimatedLineCost: fromCents(estimatedLineCents),
      potentialSavingAmount: fromCents(savingCents),
      potentialSavingPercent,
    });
  }

  const urgencyRank: Record<ReplenishmentUrgency, number> = {
    ruptura: 0,
    critico: 1,
    reposicao: 2,
    saudavel: 3,
  };

  items.sort((a, b) => {
    if (urgencyRank[a.urgency] !== urgencyRank[b.urgency]) {
      return urgencyRank[a.urgency] - urgencyRank[b.urgency];
    }
    if (a.turnover30d !== b.turnover30d) {
      return b.turnover30d - a.turnover30d;
    }
    return b.suggestedQty - a.suggestedQty;
  });

  return {
    items,
    summary: {
      rupturaCount,
      criticoCount,
      needsPurchaseCount,
      totalSuggestedUnits,
      totalEstimatedCost: fromCents(totalEstimatedCostCents),
      totalPotentialSaving: fromCents(totalPotentialSavingCents),
      productsWithPriceComparison,
    },
  };
}

/**
 * Monta texto pronto de Cotação / Pedido de Compra para envio ao fornecedor no WhatsApp.
 */
export function buildSupplierPurchaseWhatsAppMessage(params: {
  supplierName: string;
  companyName?: string;
  companyCnpj?: string;
  lines: SupplierPurchaseOrderGroup['lines'];
  notes?: string;
}): string {
  const company =
    params.companyName?.trim() || 'Tem de Tudo Auto Peças e Serviços';
  const headerLines = [
    `Olá, equipe *${params.supplierName}*! Tudo bem?`,
    `Aqui é do setor de compras da *${company}*${
      params.companyCnpj ? ` (CNPJ ${params.companyCnpj})` : ''
    }.`,
    `Segue nossa solicitação de cotação / pedido de reposição:`,
    '',
  ];

  const itemLines = params.lines.map((line, idx) => {
    const codePart = line.supplierCode
      ? ` [Cód. Forn.: ${line.supplierCode}]`
      : ` [SKU: ${line.sku}]`;
    const brandPart = line.brand ? ` (${line.brand})` : '';
    return `${idx + 1}. *${formatQuantityBr(line.quantity)} ${line.unit}* — ${line.name}${brandPart}${codePart}`;
  });

  const footer = [
    '',
    ...(params.notes?.trim() ? [`*Observações:* ${params.notes.trim()}`] : []),
    `Podem confirmar disponibilidade, preço atualizado e prazo de entrega/faturamento? Muito obrigado!`,
  ];

  return [...headerLines, ...itemLines, ...footer].join('\n');
}

/**
 * Agrupa os itens selecionados para compra por fornecedor escolhido,
 * gerando mensagem + link seguro de WhatsApp e totais estimados por fornecedor.
 */
export function groupPurchaseOrderBySupplier(params: {
  selectedLines: PurchaseQuoteLineInput[];
  suppliers: SupplierItem[];
  companyName?: string;
  companyCnpj?: string;
  notes?: string;
}): SupplierPurchaseOrderGroup[] {
  const map = new Map<string, SupplierPurchaseOrderGroup>();

  for (const sel of params.selectedLines) {
    const qty = Math.max(0, Number(sel.quantity) || 0);
    if (qty <= 0) continue;

    const chosenOffer = sel.item.supplierOffers.find(
      (o) => o.supplierKey === sel.chosenSupplierKey
    );
    const chosenSupplierRecord = !chosenOffer
      ? params.suppliers.find(
          (s) =>
            onlyDigits(s.document) === sel.chosenSupplierKey ||
            s.id === sel.chosenSupplierKey
        )
      : params.suppliers.find((s) => s.id === chosenOffer.supplierId);

    const supplierKey =
      chosenOffer?.supplierKey ||
      chosenSupplierRecord?.id ||
      '__sem_fornecedor__';
    const supplierName =
      chosenOffer?.supplierName ||
      chosenSupplierRecord?.tradeName ||
      chosenSupplierRecord?.name ||
      'Fornecedor a Definir (Cotação Livre)';
    const supplierCnpj =
      chosenOffer?.supplierCnpj || chosenSupplierRecord?.document;
    const supplierPhone =
      chosenOffer?.supplierPhone || chosenSupplierRecord?.phone;

    const unitCost =
      chosenOffer?.lastUnitCost ?? sel.item.referenceUnitCost ?? 0;
    const estSubtotal = fromCents(Math.round(toCents(unitCost) * qty));

    let group = map.get(supplierKey);
    if (!group) {
      group = {
        supplierKey,
        supplierId: chosenOffer?.supplierId || chosenSupplierRecord?.id,
        supplierName,
        supplierCnpj,
        supplierPhone,
        lines: [],
        totalUnits: 0,
        estimatedTotal: 0,
        whatsappMessage: '',
        whatsappUrl: null,
      };
      map.set(supplierKey, group);
    }

    group.lines.push({
      productId: sel.item.product.id,
      sku: sel.item.product.sku,
      supplierCode: chosenOffer?.supplierCode,
      name: sel.item.product.name,
      brand: sel.item.product.brand,
      unit: sel.item.product.fiscalUnit || 'UN',
      quantity: qty,
      referenceUnitCost: unitCost,
      estimatedSubtotal: estSubtotal,
      currentStock: sel.item.currentStock,
      turnover30d: sel.item.turnover30d,
    });
    group.totalUnits = roundQuantity(group.totalUnits + qty);
    group.estimatedTotal = fromCents(
      toCents(group.estimatedTotal) + toCents(estSubtotal)
    );
  }

  return Array.from(map.values())
    .map((group) => {
      const whatsappMessage = buildSupplierPurchaseWhatsAppMessage({
        supplierName: group.supplierName,
        companyName: params.companyName,
        companyCnpj: params.companyCnpj,
        lines: group.lines,
        notes: params.notes,
      });
      const waDigits = normalizePhoneDigitsForBrazilWa(group.supplierPhone);
      const whatsappUrl = waDigits
        ? `https://wa.me/${waDigits}?text=${encodeURIComponent(whatsappMessage)}`
        : null;
      return {
        ...group,
        whatsappMessage,
        whatsappUrl,
      };
    })
    .sort((a, b) => b.estimatedTotal - a.estimatedTotal);
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (s.includes(';') || s.includes('"')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function generateReplenishmentCsv(
  items: ReplenishmentSuggestionItem[]
): string {
  const headers = [
    'Urgencia',
    'SKU',
    'Produto',
    'Categoria',
    'Estoque Atual',
    'Estoque Minimo',
    'Giro 30d',
    'Sugestao Compra',
    'Melhor Fornecedor',
    'Melhor Custo Unit (R$)',
    'Custo Estimado Total (R$)',
    'Qtd Fornecedores Comparados',
    'Economia Potencial (R$)',
  ];
  const rows = items.map((i) => [
    i.urgency.toUpperCase(),
    i.product.sku,
    i.product.name,
    i.product.category,
    formatQuantityBr(i.currentStock),
    formatQuantityBr(i.minStock),
    formatQuantityBr(i.turnover30d),
    formatQuantityBr(i.suggestedQty),
    i.bestSupplier?.supplierName || 'Sem histórico XML',
    i.referenceUnitCost.toFixed(2).replace('.', ','),
    i.estimatedLineCost.toFixed(2).replace('.', ','),
    String(i.supplierOffers.length),
    i.potentialSavingAmount.toFixed(2).replace('.', ','),
  ]);
  return [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(';'))
    .join('\n');
}

// =============================================================================
// APURAÇÃO DE COMISSÕES DE VENDEDORES (% SOBRE VENDAS CONCLUÍDAS)
// =============================================================================

export function buildCommissionPeriodKey(dateRange: ReportDateRange): string {
  if (dateRange.startDate && dateRange.endDate) {
    return `${dateRange.startDate}_${dateRange.endDate}`;
  }
  if (dateRange.startDate) return `FROM_${dateRange.startDate}`;
  if (dateRange.endDate) return `UNTIL_${dateRange.endDate}`;
  return 'ALL_TIME';
}

export function buildCommissionPayableDocId(
  sellerName: string,
  periodKey: string
): string {
  const cleanSeller = normalizeTextKey(sellerName)
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const cleanPeriod = periodKey.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
  return normalizeRegistrationDocId(
    `FIN-COM-${cleanSeller || 'VENDEDOR'}-${cleanPeriod}`,
    'FIN'
  );
}

/**
 * Calcula comissões de vendedores sobre vendas concluídas no período selecionado,
 * com taxa % configurável por vendedor e detecção de lançamentos já criados no Contas a Pagar.
 */
export function computeSellerCommissions(params: {
  orders: Order[];
  sellers: SellerItem[];
  financialEntries: FinancialEntry[];
  dateRange: ReportDateRange;
  commissionRates: Record<string, number>;
  defaultRatePercent?: number;
}): {
  rows: SellerCommissionRow[];
  summary: SellerCommissionsSummary;
  periodKey: string;
} {
  const defaultRate = Math.max(
    0,
    Math.min(100, params.defaultRatePercent ?? DEFAULT_SELLER_COMMISSION_PERCENT)
  );
  const periodKey = buildCommissionPeriodKey(params.dateRange);

  const sellersByNormName = new Map<string, SellerItem>();
  for (const s of params.sellers) {
    sellersByNormName.set(normalizeTextKey(s.name), s);
  }

  // Inicializa todos os vendedores cadastrados ativos (mesmo com 0 vendas no período)
  const buckets = new Map<
    string,
    {
      sellerId?: string;
      sellerName: string;
      sellerPhone?: string;
      sellerEmail?: string;
      active: boolean;
      orders: SellerCommissionOrderDetail[];
      salesCents: number;
    }
  >();

  for (const s of params.sellers) {
    const key = normalizeTextKey(s.name);
    if (!key) continue;
    buckets.set(key, {
      sellerId: s.id,
      sellerName: s.name,
      sellerPhone: s.phone,
      sellerEmail: s.email,
      active: s.active,
      orders: [],
      salesCents: 0,
    });
  }

  let unassignedOrdersCount = 0;
  let unassignedSalesCents = 0;

  for (const order of params.orders) {
    if (!isConcludedRealOrder(order)) continue;
    const orderIso = extractOrderIsoDate(order);
    if (params.dateRange.startDate && orderIso < params.dateRange.startDate) {
      continue;
    }
    if (params.dateRange.endDate && orderIso > params.dateRange.endDate) {
      continue;
    }

    const total = getOrderEffectiveFinalTotal(order);
    const totalCents = toCents(total);
    if (totalCents <= 0) continue;

    const rawSeller = String(order.sellerName || '').trim();
    const normKey = normalizeTextKey(rawSeller);
    if (!normKey) {
      unassignedOrdersCount += 1;
      unassignedSalesCents += totalCents;
      continue;
    }

    let bucket = buckets.get(normKey);
    if (!bucket) {
      const reg = sellersByNormName.get(normKey);
      bucket = {
        sellerId: reg?.id,
        sellerName: reg?.name || rawSeller,
        sellerPhone: reg?.phone,
        sellerEmail: reg?.email,
        active: reg?.active ?? true,
        orders: [],
        salesCents: 0,
      };
      buckets.set(normKey, bucket);
    }

    bucket.salesCents += totalCents;
    bucket.orders.push({
      orderId: order.canonicalId || order.id,
      protocol: order.protocol || order.id,
      dateIso: orderIso,
      customerName: order.customerName || 'Cliente',
      orderTotal: total,
      commissionAmount: 0, // calculado abaixo com taxa do vendedor
    });
  }

  const rows: SellerCommissionRow[] = [];
  let totalSalesCents = 0;
  let totalCommissionCents = 0;
  let sellersWithSalesCount = 0;
  let pendingLaunchCount = 0;
  let pendingLaunchCents = 0;

  for (const [sellerKey, b] of buckets.entries()) {
    const rate =
      b.sellerId && Object.prototype.hasOwnProperty.call(params.commissionRates, b.sellerId)
        ? params.commissionRates[b.sellerId]
        : Object.prototype.hasOwnProperty.call(params.commissionRates, sellerKey)
          ? params.commissionRates[sellerKey]
          : defaultRate;

    const safeRate = Math.max(0, Math.min(100, Number(rate) || 0));
    const commissionCents = Math.round((b.salesCents * safeRate) / 100);

    const detailedOrders = b.orders
      .map((o) => ({
        ...o,
        commissionAmount: fromCents(
          Math.round((toCents(o.orderTotal) * safeRate) / 100)
        ),
      }))
      .sort((a, bOrd) => bOrd.dateIso.localeCompare(a.dateIso));

    const expectedPayableId = buildCommissionPayableDocId(
      b.sellerName,
      periodKey
    );
    const existingPayableEntry = params.financialEntries.find(
      (fe) =>
        fe.type === 'payable' &&
        fe.status !== 'canceled' &&
        fe.id === expectedPayableId
    );

    if (b.orders.length > 0) {
      sellersWithSalesCount += 1;
      totalSalesCents += b.salesCents;
      totalCommissionCents += commissionCents;
      if (!existingPayableEntry && commissionCents > 0) {
        pendingLaunchCount += 1;
        pendingLaunchCents += commissionCents;
      }
    }

    rows.push({
      sellerKey,
      sellerId: b.sellerId,
      sellerName: b.sellerName,
      sellerPhone: b.sellerPhone,
      sellerEmail: b.sellerEmail,
      active: b.active,
      ordersCount: b.orders.length,
      grossSalesTotal: fromCents(b.salesCents),
      averageTicket:
        b.orders.length > 0
          ? fromCents(Math.round(b.salesCents / b.orders.length))
          : 0,
      commissionPercent: safeRate,
      commissionAmount: fromCents(commissionCents),
      orders: detailedOrders,
      existingPayableEntry,
    });
  }

  rows.sort((a, b) => {
    if (a.grossSalesTotal !== b.grossSalesTotal) {
      return b.grossSalesTotal - a.grossSalesTotal;
    }
    return a.sellerName.localeCompare(b.sellerName);
  });

  const effectiveAverageRatePercent =
    totalSalesCents > 0
      ? Number(((totalCommissionCents / totalSalesCents) * 100).toFixed(2))
      : 0;

  return {
    rows,
    periodKey,
    summary: {
      totalCommissionableSales: fromCents(totalSalesCents),
      totalCommissionAmount: fromCents(totalCommissionCents),
      effectiveAverageRatePercent,
      sellersWithSalesCount,
      pendingLaunchCount,
      pendingLaunchAmount: fromCents(pendingLaunchCents),
      unassignedOrdersCount,
      unassignedSalesTotal: fromCents(unassignedSalesCents),
    },
  };
}

/**
 * Monta o lançamento de Contas a Pagar pronto para gravação no Firestore (`/financial_entries`)
 * respeitando integralmente o contrato `isValidFinancialEntry` em `firestore.rules`.
 */
export function buildCommissionPayableEntry(params: {
  sellerRow: SellerCommissionRow;
  periodLabel: string;
  periodKey: string;
  dueDate: string;
  paymentMethod?: string;
  todayIso?: string;
  nowIso?: string;
}): FinancialEntry {
  const issueDate = params.todayIso || getTodayIsoDate();
  const nowIso = params.nowIso || new Date().toISOString();
  const id = buildCommissionPayableDocId(
    params.sellerRow.sellerName,
    params.periodKey
  );
  const safeAmount = fromCents(toCents(params.sellerRow.commissionAmount));
  const description = `Comissão Vendas · ${params.sellerRow.sellerName} (${params.periodLabel})`.slice(
    0,
    200
  );
  const notes = `${params.sellerRow.ordersCount} venda(s) concluída(s) · Faturamento ${formatCurrencyBRL(
    params.sellerRow.grossSalesTotal
  )} · Taxa ${params.sellerRow.commissionPercent}% · Período ${params.periodLabel}`.slice(
    0,
    500
  );

  return {
    id,
    type: 'payable',
    status: 'pending',
    category: 'outros',
    description,
    counterpartyName: params.sellerRow.sellerName.slice(0, 160),
    issueDate,
    dueDate: params.dueDate,
    amount: safeAmount,
    paidAmount: 0,
    paymentMethod: (params.paymentMethod || 'PIX').slice(0, 60),
    sourceType: 'manual',
    sourceLabel: `COM-${params.periodKey}`.slice(0, 120),
    notes,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function generateSellerCommissionsCsv(params: {
  rows: SellerCommissionRow[];
  periodLabel: string;
}): string {
  const headers = [
    'Periodo',
    'Vendedor',
    'Qtd Vendas Concluidas',
    'Faturamento Bruto (R$)',
    'Ticket Medio (R$)',
    'Taxa Comissao (%)',
    'Comissao Apurada (R$)',
    'Status Financeiro',
  ];
  const dataRows = params.rows.map((r) => [
    params.periodLabel,
    r.sellerName,
    String(r.ordersCount),
    r.grossSalesTotal.toFixed(2).replace('.', ','),
    r.averageTicket.toFixed(2).replace('.', ','),
    r.commissionPercent.toFixed(2).replace('.', ','),
    r.commissionAmount.toFixed(2).replace('.', ','),
    r.existingPayableEntry
      ? r.existingPayableEntry.status === 'paid'
        ? `Pago em ${formatIsoDateBr(r.existingPayableEntry.paidDate || r.existingPayableEntry.dueDate)}`
        : `Lançado (Venc. ${formatIsoDateBr(r.existingPayableEntry.dueDate)})`
      : r.commissionAmount > 0
        ? 'Pendente de lançamento'
        : 'Sem comissão',
  ]);
  return [headers, ...dataRows]
    .map((row) => row.map(escapeCsvCell).join(';'))
    .join('\n');
}
