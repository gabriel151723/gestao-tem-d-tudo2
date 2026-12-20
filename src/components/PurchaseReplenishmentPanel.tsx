import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileText,
  MessageCircle,
  Search,
  ShoppingCart,
  X,
} from 'lucide-react';
import {
  downloadCsvFile,
  formatCurrencyBRL,
  formatQuantityBr,
  type Order,
  type Product,
} from '../erp/erpLogic';
import type { SupplierItem } from '../erp/customerSupplierRegistrations';
import type {
  PurchaseInvoiceRecord,
  SupplierProductLink,
} from '../erp/nfeXmlImporter';
import type { ServiceOrderRecord } from '../erp/serviceOrderModule';
import type { CompanyProfile } from '../erp/serviceCatalog';
import { formatIsoDateBr, getTodayIsoDate } from '../erp/financialModule';
import {
  DEFAULT_MIN_STOCK_LEVEL,
  buildReplenishmentSuggestions,
  generateReplenishmentCsv,
  groupPurchaseOrderBySupplier,
  loadMinStockOverrides,
  saveMinStockOverrides,
  type PurchaseQuoteLineInput,
  type ReplenishmentSuggestionItem,
  type ReplenishmentUrgency,
} from '../erp/replenishmentAndCommissions';
import { downloadSupplierPurchaseOrderPdf } from '../erp/purchaseOrderPdfGenerator';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

export interface PurchaseReplenishmentPanelProps {
  products: Product[];
  orders: Order[];
  serviceOrders: ServiceOrderRecord[];
  purchaseInvoices: PurchaseInvoiceRecord[];
  supplierLinks?: SupplierProductLink[];
  suppliers: SupplierItem[];
  companyProfile: CompanyProfile;
}

type UrgencyFilter = 'urgent' | 'needed' | 'all';

const URGENCY_LABELS: Record<
  ReplenishmentUrgency,
  { label: string; className: string }
> = {
  ruptura: { label: 'Ruptura', className: 'text-rose-400 font-bold' },
  critico: { label: 'Crítico', className: 'text-amber-300 font-semibold' },
  reposicao: { label: 'Repor', className: 'text-sky-300 font-semibold' },
  saudavel: { label: 'OK', className: 'text-emerald-400' },
};

export const PurchaseReplenishmentPanel: React.FC<
  PurchaseReplenishmentPanelProps
> = ({
  products,
  orders,
  serviceOrders,
  purchaseInvoices,
  supplierLinks = [],
  suppliers,
  companyProfile,
}) => {
  const [urgencyFilter, setUrgencyFilter] = useState<UrgencyFilter>('needed');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [defaultMinStock, setDefaultMinStock] = useState<number>(
    DEFAULT_MIN_STOCK_LEVEL
  );
  const [minStockOverrides, setMinStockOverrides] = useState<
    Record<string, number>
  >(() => loadMinStockOverrides());

  // Carrinho de cotação / pedido de compra
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(
    () => new Set()
  );
  const [customQtyByProduct, setCustomQtyByProduct] = useState<
    Record<string, number>
  >({});
  const [chosenSupplierByProduct, setChosenSupplierByProduct] = useState<
    Record<string, string>
  >({});
  const [expandedProductId, setExpandedProductId] = useState<string | null>(
    null
  );

  // Modal de Envio por Fornecedor (WhatsApp + PDF)
  const [isOrdersModalOpen, setIsOrdersModalOpen] = useState(false);
  const [buyerNotes, setBuyerNotes] = useState('');
  const [copiedSupplierKey, setCopiedSupplierKey] = useState<string | null>(
    null
  );
  const [feedback, setFeedback] = useState<string | null>(null);

  const { items, summary } = useMemo(
    () =>
      buildReplenishmentSuggestions({
        products,
        orders,
        serviceOrders,
        purchaseInvoices,
        supplierLinks,
        suppliers,
        minStockOverrides,
        defaultMinStock,
        turnoverDays: 30,
      }),
    [
      products,
      orders,
      serviceOrders,
      purchaseInvoices,
      supplierLinks,
      suppliers,
      minStockOverrides,
      defaultMinStock,
    ]
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const i of items) {
      if (i.product.category) set.add(i.product.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return items.filter((item) => {
      if (urgencyFilter === 'urgent') {
        if (item.urgency !== 'ruptura' && item.urgency !== 'critico') {
          return false;
        }
      } else if (urgencyFilter === 'needed') {
        if (item.suggestedQty <= 0) return false;
      }
      if (categoryFilter !== 'ALL' && item.product.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.product.sku.toLowerCase().includes(q) ||
        item.product.name.toLowerCase().includes(q) ||
        (item.product.brand || '').toLowerCase().includes(q) ||
        (item.bestSupplier?.supplierName || '').toLowerCase().includes(q)
      );
    });
  }, [items, urgencyFilter, categoryFilter, searchTerm]);

  const selectedLines: PurchaseQuoteLineInput[] = useMemo(() => {
    const out: PurchaseQuoteLineInput[] = [];
    for (const item of items) {
      if (!selectedProductIds.has(item.product.id)) continue;
      const qty =
        customQtyByProduct[item.product.id] ??
        (item.suggestedQty > 0 ? item.suggestedQty : 1);
      if (qty <= 0) continue;
      const chosenSupplierKey =
        chosenSupplierByProduct[item.product.id] ??
        item.bestSupplier?.supplierKey ??
        '__sem_fornecedor__';
      out.push({ item, quantity: qty, chosenSupplierKey });
    }
    return out;
  }, [items, selectedProductIds, customQtyByProduct, chosenSupplierByProduct]);

  const supplierGroups = useMemo(
    () =>
      groupPurchaseOrderBySupplier({
        selectedLines,
        suppliers,
        companyName: companyProfile.companyName,
        companyCnpj: companyProfile.cnpj,
        notes: buyerNotes,
      }),
    [selectedLines, suppliers, companyProfile, buyerNotes]
  );

  const selectedEstimatedTotal = useMemo(
    () => supplierGroups.reduce((acc, g) => acc + g.estimatedTotal, 0),
    [supplierGroups]
  );

  const ordersDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isOrdersModalOpen,
    onClose: () => setIsOrdersModalOpen(false),
  });

  const handleToggleProduct = (productId: string) => {
    setSelectedProductIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  };

  const handleSelectUrgent = () => {
    const urgentIds = items
      .filter((i) => i.urgency === 'ruptura' || i.urgency === 'critico')
      .map((i) => i.product.id);
    setSelectedProductIds(new Set(urgentIds));
    if (urgentIds.length > 0) {
      setFeedback(
        `${urgentIds.length} item(ns) em ruptura ou estoque crítico selecionado(s) para cotação.`
      );
      window.setTimeout(() => setFeedback(null), 4000);
    }
  };

  const handleUpdateMinStock = (productId: string, raw: string) => {
    const num = Number(raw.replace(',', '.'));
    if (!Number.isFinite(num) || num < 0) return;
    const next = saveMinStockOverrides({
      ...minStockOverrides,
      [productId]: num,
    });
    setMinStockOverrides(next);
  };

  const handleUpdateOrderQty = (productId: string, raw: string) => {
    const num = Math.max(0, Math.floor(Number(raw) || 0));
    setCustomQtyByProduct((prev) => ({ ...prev, [productId]: num }));
    if (num > 0) {
      setSelectedProductIds((prev) => {
        if (prev.has(productId)) return prev;
        const next = new Set(prev);
        next.add(productId);
        return next;
      });
    }
  };

  const handleSelectSupplierForItem = (
    item: ReplenishmentSuggestionItem,
    supplierKey: string
  ) => {
    setChosenSupplierByProduct((prev) => ({
      ...prev,
      [item.product.id]: supplierKey,
    }));
  };

  const handleCopyWhatsApp = async (supplierKey: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSupplierKey(supplierKey);
      window.setTimeout(() => {
        setCopiedSupplierKey((prev) => (prev === supplierKey ? null : prev));
      }, 2200);
    } catch {
      // ignora erro de clipboard
    }
  };

  const handleExportCsv = () => {
    const csv = generateReplenishmentCsv(filteredItems);
    downloadCsvFile(csv, `reposicao_estoque_tem_de_tudo_${getTodayIsoDate()}.csv`);
  };

  return (
    <div className="space-y-4" data-testid="purchase-replenishment-panel">
      {/* 4 KPIs de Reposição e Comparativo */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setUrgencyFilter('urgent')}
          className="text-left bg-[#111827] hover:border-slate-700 border border-slate-800 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Ruptura (Estoque Zerado)
          </div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              summary.rupturaCount > 0 ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            {summary.rupturaCount} peça(s)
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
            {summary.criticoCount} em nível crítico (&le; mínimo ou &le; 7d)
          </div>
        </button>

        <button
          type="button"
          onClick={() => setUrgencyFilter('needed')}
          className="text-left bg-[#111827] hover:border-slate-700 border border-slate-800 rounded-xl p-4 transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Sugestão Total de Reposição
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-white mt-1">
            {formatCurrencyBRL(summary.totalEstimatedCost)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
            {summary.needsPurchaseCount} SKU(s) &middot;{' '}
            {formatQuantityBr(summary.totalSuggestedUnits)} un. (Mín. + Giro 30d)
          </div>
        </button>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Economia Comparando Fornecedores
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
            {formatCurrencyBRL(summary.totalPotentialSaving)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
            {summary.productsWithPriceComparison} item(ns) com 2+ fornecedores no histórico XML
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Carrinho de Cotação Atual
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-orange-300 mt-1">
            {formatCurrencyBRL(selectedEstimatedTotal)}
          </div>
          <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-1">
            {selectedLines.length} item(ns) &middot; {supplierGroups.length}{' '}
            fornecedor(es)
          </div>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className="rounded-lg px-4 py-2.5 text-xs bg-emerald-950/50 border border-emerald-800/70 text-emerald-200 flex items-center justify-between"
        >
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fechar aviso"
            className="text-emerald-300 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Barra de Filtros, Estoque Mínimo Padrão e Ações do Carrinho */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg"
            role="group"
            aria-label="Filtrar urgência de reposição"
          >
            {(
              [
                {
                  id: 'urgent',
                  label: `Urgentes (${summary.rupturaCount + summary.criticoCount})`,
                },
                {
                  id: 'needed',
                  label: `Para Repor (${summary.needsPurchaseCount})`,
                },
                { id: 'all', label: `Catálogo (${items.length})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setUrgencyFilter(f.id)}
                className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                  urgencyFilter === f.id
                    ? 'bg-orange-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filtrar por categoria"
            className="bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none"
          >
            <option value="ALL">Todas Categorias</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <label className="inline-flex items-center gap-1.5 bg-[#111827] border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-300">
            <span>Mín. padrão:</span>
            <input
              type="number"
              min={0}
              max={999}
              value={defaultMinStock}
              onChange={(e) =>
                setDefaultMinStock(Math.max(0, Math.floor(Number(e.target.value) || 0)))
              }
              aria-label="Estoque mínimo padrão global"
              className="w-12 bg-[#0B0F17] border border-slate-700 rounded px-1.5 py-0.5 text-xs font-mono text-white text-right outline-none focus:border-orange-500"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1 xl:w-64">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar SKU, peça ou fornecedor..."
              className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none"
            />
          </div>

          <button
            type="button"
            onClick={handleSelectUrgent}
            disabled={summary.rupturaCount + summary.criticoCount === 0}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#111827] hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 cursor-pointer"
          >
            Selecionar Urgentes
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredItems.length === 0}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#111827] hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>CSV</span>
          </button>

          <button
            type="button"
            onClick={() => setIsOrdersModalOpen(true)}
            disabled={selectedLines.length === 0}
            data-testid="open-purchase-orders-modal-btn"
            className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ShoppingCart className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              Cotar / Pedir ({selectedLines.length})
            </span>
          </button>
        </div>
      </div>

      {/* Tabela de Reposição e Comparativo de Fornecedores */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        {filteredItems.length === 0 ? (
          <div className="p-8 text-center space-y-1.5">
            <p className="text-sm font-semibold text-slate-200">
              Nenhum item encontrado neste filtro de reposição.
            </p>
            <p className="text-xs text-slate-400">
              Ajuste o estoque mínimo padrão ou alterne para &ldquo;Catálogo&rdquo; para revisar todos os produtos e comparar fornecedores.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-[#0B0F17]/60">
                  <th className="py-2.5 px-3 w-8">
                    <span className="sr-only">Selecionar</span>
                  </th>
                  <th className="py-2.5 px-3">Peça / Urgência</th>
                  <th className="py-2.5 px-3 text-right">Estoque / Mín.</th>
                  <th className="py-2.5 px-3 text-right">Giro 30d</th>
                  <th className="py-2.5 px-3 text-right">Qtd Comprar</th>
                  <th className="py-2.5 px-3">Fornecedor &amp; Comparativo XML</th>
                  <th className="py-2.5 px-3 text-right">Custo Est.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {filteredItems.map((item) => {
                  const isSelected = selectedProductIds.has(item.product.id);
                  const urgMeta = URGENCY_LABELS[item.urgency];
                  const orderQty =
                    customQtyByProduct[item.product.id] ??
                    (item.suggestedQty > 0 ? item.suggestedQty : 1);
                  const chosenKey =
                    chosenSupplierByProduct[item.product.id] ??
                    item.bestSupplier?.supplierKey ??
                    '__sem_fornecedor__';
                  const chosenOffer = item.supplierOffers.find(
                    (o) => o.supplierKey === chosenKey
                  );
                  const activeUnitCost =
                    chosenOffer?.lastUnitCost ?? item.referenceUnitCost;
                  const activeLineEst = activeUnitCost * orderQty;
                  const isExpanded = expandedProductId === item.product.id;

                  return (
                    <React.Fragment key={item.product.id}>
                      <tr
                        className={`transition-colors ${
                          isSelected
                            ? 'bg-orange-500/8 hover:bg-orange-500/12'
                            : 'hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="py-3 px-3">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() =>
                              handleToggleProduct(item.product.id)
                            }
                            aria-label={`Selecionar ${item.product.name} para compra`}
                            className="rounded border-slate-600 bg-[#0B0F17] text-orange-500 focus:ring-orange-500 cursor-pointer"
                          />
                        </td>

                        <td className="py-3 px-3 min-w-[230px]">
                          <div className="font-semibold text-white">
                            {item.product.name}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            <span className={urgMeta.className}>
                              {urgMeta.label}
                            </span>
                            <span className="mx-1.5 text-slate-600">&middot;</span>
                            <span className="font-mono">{item.product.sku}</span>
                            {item.product.brand && (
                              <>
                                <span className="mx-1.5 text-slate-600">&middot;</span>
                                <span>{item.product.brand}</span>
                              </>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                          <div
                            className={
                              item.currentStock <= 0
                                ? 'text-rose-400 font-bold'
                                : item.currentStock <= item.minStock
                                  ? 'text-amber-300 font-semibold'
                                  : 'text-slate-100'
                            }
                          >
                            {formatQuantityBr(item.currentStock)} un.
                          </div>
                          <div className="inline-flex items-center justify-end gap-1 mt-0.5 text-[11px] text-slate-400">
                            <span>Mín:</span>
                            <input
                              type="number"
                              min={0}
                              max={9999}
                              value={item.minStock}
                              onChange={(e) =>
                                handleUpdateMinStock(
                                  item.product.id,
                                  e.target.value
                                )
                              }
                              aria-label={`Estoque mínimo de ${item.product.name}`}
                              className="w-12 bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded px-1 py-0.5 text-[11px] font-mono text-slate-200 text-right outline-none"
                            />
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                          <div className="text-slate-100 font-semibold">
                            {formatQuantityBr(item.turnover30d)} un.
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {item.coverageDays !== null
                              ? `Cobre ~${item.coverageDays}d`
                              : 'Sem giro 30d'}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <input
                            type="number"
                            min={0}
                            max={99999}
                            value={orderQty}
                            onChange={(e) =>
                              handleUpdateOrderQty(
                                item.product.id,
                                e.target.value
                              )
                            }
                            aria-label={`Quantidade para comprar de ${item.product.name}`}
                            className="w-16 bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1 text-xs font-mono text-white text-right outline-none"
                          />
                        </td>

                        <td className="py-3 px-3 min-w-[260px]">
                          <div className="flex items-center gap-1.5">
                            <select
                              value={chosenKey}
                              onChange={(e) =>
                                handleSelectSupplierForItem(
                                  item,
                                  e.target.value
                                )
                              }
                              aria-label={`Fornecedor para ${item.product.name}`}
                              className="flex-1 min-w-0 bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-md px-2 py-1 text-xs text-slate-100 outline-none"
                            >
                              {item.supplierOffers.length > 0 && (
                                <optgroup label="Histórico de Compras (XML)">
                                  {item.supplierOffers.map((off, idx) => (
                                    <option
                                      key={off.supplierKey}
                                      value={off.supplierKey}
                                    >
                                      {idx === 0 ? '★ ' : ''}
                                      {off.supplierName} —{' '}
                                      {formatCurrencyBRL(off.lastUnitCost)}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              <optgroup label="Outros Fornecedores Cadastrados">
                                <option value="__sem_fornecedor__">
                                  Fornecedor a definir (Cotação livre)
                                </option>
                                {suppliers
                                  .filter(
                                    (s) =>
                                      !item.supplierOffers.some(
                                        (o) => o.supplierId === s.id
                                      )
                                  )
                                  .map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.tradeName || s.name}
                                    </option>
                                  ))}
                              </optgroup>
                            </select>

                            {item.supplierOffers.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedProductId(
                                    isExpanded ? null : item.product.id
                                  )
                                }
                                title="Ver comparativo histórico de preços por fornecedor"
                                className="px-2 py-1 rounded-md bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-slate-300 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                              >
                                <span>
                                  {item.supplierOffers.length}x
                                </span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3 h-3" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="w-3 h-3" aria-hidden="true" />
                                )}
                              </button>
                            )}
                          </div>

                          {item.potentialSavingPercent > 0 && (
                            <div className="text-[11px] text-emerald-400 mt-0.5 font-mono tabular-nums">
                              Melhor preço {item.potentialSavingPercent}% abaixo do maior histórico
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                          <div className="font-bold text-white">
                            {activeLineEst > 0
                              ? formatCurrencyBRL(activeLineEst)
                              : 'A cotar'}
                          </div>
                          {activeUnitCost > 0 && (
                            <div className="text-[10px] text-slate-400 mt-0.5">
                              {formatCurrencyBRL(activeUnitCost)}/un.
                            </div>
                          )}
                        </td>
                      </tr>

                      {isExpanded && item.supplierOffers.length > 0 && (
                        <tr className="bg-[#0B0F17]/80">
                          <td colSpan={7} className="px-6 py-3">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                              Comparativo Histórico de Fornecedores ({item.product.sku})
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                              {item.supplierOffers.map((off, idx) => (
                                <div
                                  key={off.supplierKey}
                                  className="bg-[#111827] border border-slate-800 rounded-lg p-3 flex items-start justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold text-white truncate">
                                      {off.supplierName}
                                    </div>
                                    <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                                      {idx === 0 ? (
                                        <span className="text-emerald-400 font-semibold">
                                          Menor preço
                                        </span>
                                      ) : (
                                        <span className="text-amber-300">
                                          +
                                          {(
                                            ((off.lastUnitCost -
                                              item.supplierOffers[0]
                                                .lastUnitCost) /
                                              item.supplierOffers[0]
                                                .lastUnitCost) *
                                            100
                                          ).toFixed(1)}
                                          % vs melhor
                                        </span>
                                      )}
                                      {off.lastPurchaseDate && (
                                        <>
                                          {' · '}
                                          {formatIsoDateBr(off.lastPurchaseDate)}
                                        </>
                                      )}
                                      {off.lastInvoiceNumber && (
                                        <>
                                          {' · '}NF {off.lastInvoiceNumber}
                                        </>
                                      )}
                                    </div>
                                    {off.supplierCode && (
                                      <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                                        Cód. Forn.: {off.supplierCode}
                                      </div>
                                    )}
                                  </div>
                                  <div className="text-right font-mono tabular-nums shrink-0">
                                    <div className="font-bold text-white">
                                      {formatCurrencyBRL(off.lastUnitCost)}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        handleSelectSupplierForItem(
                                          item,
                                          off.supplierKey
                                        );
                                        setSelectedProductIds((prev) => {
                                          const next = new Set(prev);
                                          next.add(item.product.id);
                                          return next;
                                        });
                                      }}
                                      className="text-[11px] text-orange-300 hover:text-orange-200 font-semibold mt-1 cursor-pointer"
                                    >
                                      Escolher
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal: Pedidos / Cotações Agrupados por Fornecedor (WhatsApp + PDF) */}
      {isOrdersModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="purchase-orders-modal-title"
        >
          <div
            ref={ordersDialogRef}
            tabIndex={-1}
            data-testid="purchase-orders-modal"
            className="bg-[#111827] border border-slate-700 rounded-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between sticky top-0 bg-[#111827] z-10">
              <div>
                <h3
                  id="purchase-orders-modal-title"
                  className="text-sm font-bold text-white"
                >
                  Cotações &amp; Pedidos de Compra por Fornecedor (
                  {supplierGroups.length})
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Envie o pedido pronto por WhatsApp ou baixe o PDF corporativo separado para cada fornecedor.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOrdersModalOpen(false)}
                aria-label="Fechar modal de pedidos de compra"
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label
                  htmlFor="purchase-buyer-notes"
                  className="block text-xs font-semibold text-slate-300 mb-1"
                >
                  Observações gerais para os fornecedores (opcional)
                </label>
                <input
                  id="purchase-buyer-notes"
                  type="text"
                  value={buyerNotes}
                  onChange={(e) => setBuyerNotes(e.target.value)}
                  placeholder="Ex.: Entrega em Salvador/BA · Faturamento boleto 28/56 dias · Urgente para oficina"
                  className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none"
                />
              </div>

              <div className="space-y-3">
                {supplierGroups.map((group) => {
                  const isCopied = copiedSupplierKey === group.supplierKey;
                  return (
                    <div
                      key={group.supplierKey}
                      className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-bold text-white">
                            {group.supplierName}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                            {group.lines.length} item(ns) &middot;{' '}
                            {formatQuantityBr(group.totalUnits)} un.
                            {group.supplierCnpj && (
                              <>
                                {' · '}CNPJ {group.supplierCnpj}
                              </>
                            )}
                            {group.supplierPhone && (
                              <>
                                {' · '}
                                {group.supplierPhone}
                              </>
                            )}
                          </div>
                        </div>

                        <div className="text-right font-mono tabular-nums">
                          <div className="text-[10px] uppercase tracking-wider text-slate-400">
                            Total Estimado
                          </div>
                          <div className="text-sm font-bold text-emerald-400">
                            {group.estimatedTotal > 0
                              ? formatCurrencyBRL(group.estimatedTotal)
                              : 'Sob Cotação'}
                          </div>
                        </div>
                      </div>

                      <div className="border-t border-slate-800/80 pt-2 space-y-1 text-xs">
                        {group.lines.map((line) => (
                          <div
                            key={line.productId}
                            className="flex items-center justify-between gap-2 text-slate-300"
                          >
                            <span className="truncate">
                              <strong className="font-mono text-white">
                                {formatQuantityBr(line.quantity)} {line.unit}
                              </strong>{' '}
                              &middot; {line.name}{' '}
                              <span className="text-slate-500 font-mono text-[11px]">
                                ({line.supplierCode || line.sku})
                              </span>
                            </span>
                            <span className="font-mono tabular-nums text-slate-400 shrink-0">
                              {line.estimatedSubtotal > 0
                                ? formatCurrencyBRL(line.estimatedSubtotal)
                                : 'A cotar'}
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-800/80">
                        {group.whatsappUrl ? (
                          <a
                            href={group.whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                          >
                            <MessageCircle
                              className="w-3.5 h-3.5"
                              aria-hidden="true"
                            />
                            <span>Enviar no WhatsApp</span>
                          </a>
                        ) : (
                          <span className="text-[11px] text-slate-500 mr-auto">
                            Cadastre o WhatsApp deste fornecedor para envio direto.
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyWhatsApp(
                              group.supplierKey,
                              group.whatsappMessage
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-[#111827] hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {isCopied ? (
                            <Check
                              className="w-3.5 h-3.5 text-emerald-400"
                              aria-hidden="true"
                            />
                          ) : (
                            <Copy
                              className="w-3.5 h-3.5 text-slate-400"
                              aria-hidden="true"
                            />
                          )}
                          <span>{isCopied ? 'Copiado' : 'Copiar Texto'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            downloadSupplierPurchaseOrderPdf({
                              group,
                              companyProfile,
                              notes: buyerNotes,
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <FileText
                            className="w-3.5 h-3.5"
                            aria-hidden="true"
                          />
                          <span>Baixar Pedido PDF</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
