import React, { useState, useEffect, useMemo } from 'react';
import {
  Search,
  Plus,
  Edit3,
  Trash2,
  PackageSearch,
  RotateCcw,
  CheckCircle2,
  Clock,
  Minus,
  Download,
  AlertTriangle,
  X,
  Layers,
  CheckSquare,
  Loader2,
  FileCode2,
  FileSpreadsheet,
} from 'lucide-react';
import {
  Product,
  ProductFilterOptions,
  VEHICLE_CATEGORIES,
  AUTOMOTIVE_SYSTEMS,
  STOCK_STATUSES,
  getStockStatusFromQuantity,
  formatCurrencyBRL,
  formatQuantityBr,
  roundQuantity,
} from '../erp/erpLogic';
import { formatNcmCode } from '../erp/nfeXmlImporter';
import { smartSearchProducts } from '../erp/smartSearch';
import { HighlightText } from './UnifiedCatalogSmartSearch';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

type AsyncOpResult = Promise<{ ok: boolean; errorMessage?: string } | void> | void;

interface CatalogViewProps {
  products: Product[];
  filteredProducts: Product[];
  filters: ProductFilterOptions;
  onFilterChange: (next: Partial<ProductFilterOptions>) => void;
  onResetFilters: () => void;
  onEditProduct: (product: Product) => void;
  onDeleteProduct: (productId: string) => AsyncOpResult;
  onBatchDeleteProducts?: (productIds: string[]) => AsyncOpResult;
  onBatchUpdateCategory?: (
    productIds: string[],
    newCategory: string
  ) => AsyncOpResult;
  onQuickStockChange: (product: Product, nextStock: number) => AsyncOpResult;
  onOpenNewProduct: () => void;
  onOpenPurchaseXmlImport?: () => void;
  onOpenCsvImport?: () => void;
  onExportCatalogCsv: (itemsToExport: Product[]) => void;
  canEditProducts?: boolean;
  canDeleteProducts?: boolean;
  canManageStock?: boolean;
  canViewInternalCosts?: boolean;
}

export const CatalogView: React.FC<CatalogViewProps> = ({
  products,
  filteredProducts,
  filters,
  onFilterChange,
  onResetFilters,
  onEditProduct,
  onDeleteProduct,
  onBatchDeleteProducts,
  onBatchUpdateCategory,
  onQuickStockChange,
  onOpenNewProduct,
  onOpenPurchaseXmlImport,
  onOpenCsvImport,
  onExportCatalogCsv,
  canEditProducts = true,
  canDeleteProducts = true,
  canManageStock = true,
  canViewInternalCosts = true,
}) => {
  const [csvFeedbackCount, setCsvFeedbackCount] = useState<number | null>(null);
  const [productToDelete, setProductToDelete] = useState<Product | null>(null);
  const [deletedFeedback, setDeletedFeedback] = useState<{
    sku: string;
    name: string;
  } | null>(null);

  // Estados de progresso assíncrono real (evita confirmação enganosa antes do Firestore)
  const [busyStockProductId, setBusyStockProductId] = useState<string | null>(
    null
  );
  const [isDeletingSingle, setIsDeletingSingle] = useState<boolean>(false);
  const [isBatchBusy, setIsBatchBusy] = useState<boolean>(false);
  const [operationError, setOperationError] = useState<string | null>(null);

  // Estado de Seleção em Lote (Checkboxes)
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [batchTargetCategory, setBatchTargetCategory] = useState<string>(
    VEHICLE_CATEGORIES[0]
  );
  const [isBatchDeleteModalOpen, setIsBatchDeleteModalOpen] =
    useState<boolean>(false);
  const [batchFeedbackMessage, setBatchFeedbackMessage] = useState<
    string | null
  >(null);

  const singleDeleteDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: Boolean(productToDelete),
    onClose: () => {
      if (!isDeletingSingle) setProductToDelete(null);
    },
    disableEscape: isDeletingSingle,
  });

  const batchDeleteDialogRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isBatchDeleteModalOpen && selectedProductIds.length > 0,
    onClose: () => {
      if (!isBatchBusy) setIsBatchDeleteModalOpen(false);
    },
    disableEscape: isBatchBusy,
  });

  // Sincroniza seleção caso produtos sejam removidos do catálogo
  useEffect(() => {
    const validIdSet = new Set(products.map((p) => p.id));
    setSelectedProductIds((prev) => {
      const next = prev.filter((id) => validIdSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [products]);

  const selectedProducts = products.filter((p) =>
    selectedProductIds.includes(p.id)
  );

  const activeSmartQuery = filters.search.trim();

  const matchedFieldsByProductId = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!activeSmartQuery) return map;
    for (const match of smartSearchProducts(filteredProducts, activeSmartQuery)) {
      map.set(match.product.id, match.matchedFields);
    }
    return map;
  }, [filteredProducts, activeSmartQuery]);

  const allVisibleSelected =
    filteredProducts.length > 0 &&
    filteredProducts.every((p) => selectedProductIds.includes(p.id));

  const someVisibleSelected =
    filteredProducts.some((p) => selectedProductIds.includes(p.id)) &&
    !allVisibleSelected;

  const handleToggleSelectAllVisible = () => {
    const visibleIds = filteredProducts.map((p) => p.id);
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedProductIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedProductIds((prev) =>
        Array.from(new Set([...prev, ...visibleIds]))
      );
    }
  };

  const handleToggleSelectProduct = (productId: string) => {
    setSelectedProductIds((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId]
    );
  };

  const handleExportClick = () => {
    onExportCatalogCsv(filteredProducts);
    setCsvFeedbackCount(filteredProducts.length);
    setTimeout(() => setCsvFeedbackCount(null), 4000);
  };

  const handleQuickStockStep = async (product: Product, nextStock: number) => {
    setOperationError(null);
    setBusyStockProductId(product.id);
    try {
      const res = await onQuickStockChange(product, nextStock);
      if (res && res.ok === false) {
        setOperationError(
          res.errorMessage ||
            `Não foi possível persistir a alteração de estoque da peça ${product.sku}.`
        );
      }
    } catch (err) {
      setOperationError(
        err instanceof Error
          ? err.message
          : `Erro ao atualizar saldo da peça ${product.sku}.`
      );
    } finally {
      setBusyStockProductId(null);
    }
  };

  const handleConfirmDeleteProduct = async () => {
    if (!productToDelete || isDeletingSingle) return;
    const target = productToDelete;
    setIsDeletingSingle(true);
    setOperationError(null);
    try {
      const res = await onDeleteProduct(target.id);
      if (res && res.ok === false) {
        setOperationError(
          res.errorMessage ||
            `Não foi possível apagar a peça ${target.sku} no Firestore.`
        );
        return;
      }
      setProductToDelete(null);
      setSelectedProductIds((prev) => prev.filter((id) => id !== target.id));
      setDeletedFeedback({ sku: target.sku, name: target.name });
      setTimeout(() => setDeletedFeedback(null), 5000);
    } catch (err) {
      setOperationError(
        err instanceof Error
          ? err.message
          : `Falha ao excluir a peça ${target.sku}.`
      );
    } finally {
      setIsDeletingSingle(false);
    }
  };

  const handleBatchApplyCategory = async () => {
    if (selectedProducts.length === 0 || !batchTargetCategory || isBatchBusy) {
      return;
    }
    const count = selectedProducts.length;
    setIsBatchBusy(true);
    setOperationError(null);
    try {
      const res = await onBatchUpdateCategory?.(
        selectedProductIds,
        batchTargetCategory
      );
      if (res && res.ok === false) {
        setOperationError(
          res.errorMessage ||
            'Falha ao atualizar categoria em lote no Firestore.'
        );
        return;
      }
      setBatchFeedbackMessage(
        `Categoria de ${count} ${count === 1 ? 'peça atualizada' : 'peças atualizadas'} para "${batchTargetCategory}" e confirmada no Firestore!`
      );
      setSelectedProductIds([]);
      setTimeout(() => setBatchFeedbackMessage(null), 5000);
    } catch (err) {
      setOperationError(
        err instanceof Error
          ? err.message
          : 'Erro ao atualizar categoria em lote.'
      );
    } finally {
      setIsBatchBusy(false);
    }
  };

  const handleBatchExportSelected = () => {
    if (selectedProducts.length === 0) return;
    const count = selectedProducts.length;
    onExportCatalogCsv(selectedProducts);
    setBatchFeedbackMessage(
      `Exportação CSV em lote concluída (${count} ${count === 1 ? 'peça selecionada' : 'peças selecionadas'}).`
    );
    setTimeout(() => setBatchFeedbackMessage(null), 5000);
  };

  const handleConfirmBatchDelete = async () => {
    if (selectedProducts.length === 0 || isBatchBusy) return;
    const count = selectedProducts.length;
    const skuSample = selectedProducts
      .slice(0, 3)
      .map((p) => p.sku)
      .join(', ');
    setIsBatchBusy(true);
    setOperationError(null);
    try {
      if (onBatchDeleteProducts) {
        const res = await onBatchDeleteProducts(selectedProductIds);
        if (res && res.ok === false) {
          setOperationError(
            res.errorMessage ||
              'Falha ao excluir os produtos selecionados no Firestore.'
          );
          return;
        }
      } else {
        for (const id of selectedProductIds) {
          const res = await onDeleteProduct(id);
          if (res && res.ok === false) {
            setOperationError(
              res.errorMessage || `Falha ao excluir produto ${id}.`
            );
            return;
          }
        }
      }
      setIsBatchDeleteModalOpen(false);
      setSelectedProductIds([]);
      setBatchFeedbackMessage(
        `${count} ${count === 1 ? 'registro excluído' : 'registros excluídos'} em lote (${skuSample}${count > 3 ? '...' : ''}) e confirmado no Firestore!`
      );
      setTimeout(() => setBatchFeedbackMessage(null), 5000);
    } catch (err) {
      setOperationError(
        err instanceof Error
          ? err.message
          : 'Erro ao excluir registros em lote.'
      );
    } finally {
      setIsBatchBusy(false);
    }
  };

  const renderStockStatusIndicator = (product: Product) => {
    const unitLabel = product.fiscalUnit || 'un.';
    const formattedStock = formatQuantityBr(product.stock ?? 0);
    if (product.madeToOrder) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>Sob Encomenda ({formattedStock} {unitLabel} físico)</span>
        </span>
      );
    }
    const status = getStockStatusFromQuantity(product.stock);
    if (status === 'Disponível para Cotação') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Disponível ({formattedStock} {unitLabel})</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>Sob Encomenda (0 {unitLabel})</span>
      </span>
    );
  };

  const hasActiveFilters =
    filters.search.trim() !== '' ||
    (filters.plateSearch || '').trim() !== '' ||
    (filters.chassisSearch || '').trim() !== '' ||
    filters.category !== 'ALL' ||
    filters.system !== 'ALL' ||
    filters.stockStatus !== 'ALL' ||
    (filters.modelFilter && filters.modelFilter !== 'ALL') ||
    (filters.yearFilter && filters.yearFilter !== 'ALL');

  const dynamicCategories = Array.from(
    new Set([...VEHICLE_CATEGORIES, ...products.map((p) => p.category)])
  );
  const dynamicSystems = Array.from(
    new Set([...AUTOMOTIVE_SYSTEMS, ...products.map((p) => p.system)])
  );
  const dynamicModels = Array.from(
    new Set(
      products
        .map((p) => (p.vehicleModel || '').trim())
        .filter((m) => m.length > 0)
    )
  ).sort((a, b) => a.localeCompare(b));
  const dynamicYears = Array.from(
    new Set(
      products
        .map((p) => (p.vehicleYear || '').trim())
        .filter((y) => y.length > 0)
    )
  ).sort((a, b) => a.localeCompare(b));
  const dynamicPlates = Array.from(
    new Set(
      products
        .map((p) => (p.licensePlate || '').trim().toUpperCase())
        .filter((pl) => pl.length > 0)
    )
  ).sort((a, b) => a.localeCompare(b));
  const dynamicChassis = Array.from(
    new Set(
      products
        .map((p) => (p.chassis || '').trim().toUpperCase())
        .filter((ch) => ch.length > 0)
    )
  ).sort((a, b) => a.localeCompare(b));

  return (
    <div
      className={`space-y-5 ${selectedProducts.length > 0 ? 'pb-24' : ''}`}
      data-testid="catalog-view"
    >
      {/* Barra de Busca Unificada e Filtros por Placa, Chassi, Modelo, Ano, Categoria e Sistema */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-white">
              Catálogo de Peças &amp; Controle de Estoque
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Exibindo{' '}
              <span
                data-testid="catalog-filtered-count"
                className="font-mono text-white font-semibold tabular-nums"
              >
                {filteredProducts.length}
              </span>{' '}
              de{' '}
              <span className="font-mono text-slate-300 tabular-nums">
                {products.length}
              </span>{' '}
              peças cadastradas no estoque
              {selectedProducts.length > 0 && (
                <span className="ml-2 text-orange-400 font-semibold font-mono tabular-nums">
                  &middot; {selectedProducts.length}{' '}
                  {selectedProducts.length === 1
                    ? 'selecionada'
                    : 'selecionadas'}
                </span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {hasActiveFilters && (
              <button
                type="button"
                data-testid="reset-catalog-filters-btn"
                onClick={onResetFilters}
                className="px-3 py-2 rounded-lg border border-slate-700 hover:border-slate-600 text-xs font-medium text-slate-300 hover:text-white transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Limpar Filtros</span>
              </button>
            )}
            {canEditProducts && onOpenPurchaseXmlImport && (
              <button
                type="button"
                data-testid="catalog-import-xml-btn"
                onClick={onOpenPurchaseXmlImport}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                <span>Importar XML NF-e</span>
              </button>
            )}
            {canEditProducts && onOpenCsvImport && (
              <button
                type="button"
                data-testid="catalog-import-csv-btn"
                onClick={onOpenCsvImport}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>Importar CSV / Matrix</span>
              </button>
            )}
            <button
              type="button"
              data-testid="export-catalog-csv-btn"
              onClick={handleExportClick}
              disabled={filteredProducts.length === 0}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Exportar Catálogo CSV ({filteredProducts.length})</span>
            </button>
            {canEditProducts && (
              <button
                type="button"
                onClick={onOpenNewProduct}
                className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Cadastrar Nova Peça</span>
              </button>
            )}
          </div>
        </div>

        {csvFeedbackCount !== null && (
          <div
            role="status"
            data-testid="catalog-csv-feedback"
            className="bg-emerald-950/80 border border-emerald-500/40 rounded-lg px-4 py-2.5 text-xs text-emerald-100 flex items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Arquivo CSV do catálogo gerado com sucesso ({csvFeedbackCount}{' '}
                {csvFeedbackCount === 1 ? 'peça exportada' : 'peças exportadas'}
                ).
              </span>
            </span>
          </div>
        )}

        {operationError && (
          <div
            role="alert"
            data-testid="catalog-operation-error"
            className="bg-rose-950/80 border border-rose-500/50 rounded-lg px-4 py-2.5 text-xs text-rose-100 flex items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2">
              <AlertTriangle
                className="w-4 h-4 text-rose-400 shrink-0"
                aria-hidden="true"
              />
              <span>{operationError}</span>
            </span>
            <button
              type="button"
              onClick={() => setOperationError(null)}
              aria-label="Fechar mensagem de erro"
              className="text-rose-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {batchFeedbackMessage && (
          <div
            role="status"
            data-testid="catalog-batch-feedback"
            className="bg-emerald-950/80 border border-emerald-500/40 rounded-lg px-4 py-2.5 text-xs text-emerald-100 flex items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{batchFeedbackMessage}</span>
            </span>
            <button
              type="button"
              onClick={() => setBatchFeedbackMessage(null)}
              aria-label="Fechar aviso"
              className="text-emerald-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Linha 1: Busca Unificada + Busca por Placa + Busca por Número de Chassi */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2">
          <div className="md:col-span-5">
            <label
              htmlFor="catalog-search-input"
              className="block text-xs font-medium text-slate-400 mb-1.5"
            >
              Busca Inteligente (Código, Nome, Marca, OEM, Sistema, Veículo ou Aplicação)
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-orange-400/80 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="catalog-search-input"
                data-testid="catalog-search-input"
                type="text"
                value={filters.search}
                onChange={(e) => onFilterChange({ search: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && filters.search) {
                    e.preventDefault();
                    onFilterChange({ search: '' });
                  }
                }}
                placeholder="Digite palavras soltas: ex. mangueira gates doblo, oleo 5w30, OUF3136..."
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg pl-10 pr-8 py-2 text-sm text-white placeholder-slate-500 outline-none transition-colors"
              />
              {filters.search.trim() !== '' && (
                <button
                  type="button"
                  onClick={() => onFilterChange({ search: '' })}
                  aria-label="Limpar busca inteligente"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="catalog-plate-input"
              className="block text-xs font-medium text-slate-400 mb-1.5"
            >
              Buscar por Placa (Mercosul / Antiga)
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-orange-400/80 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="catalog-plate-input"
                data-testid="catalog-plate-input"
                list="catalog-plates-datalist"
                type="text"
                value={filters.plateSearch || ''}
                onChange={(e) =>
                  onFilterChange({ plateSearch: e.target.value.toUpperCase() })
                }
                placeholder="Ex: RTA4B18, FTR8H22..."
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg pl-10 pr-8 py-2 text-sm font-mono uppercase text-white placeholder-slate-500 outline-none transition-colors tabular-nums"
              />
              <datalist id="catalog-plates-datalist">
                {dynamicPlates.map((pl) => (
                  <option key={pl} value={pl} />
                ))}
              </datalist>
              {(filters.plateSearch || '').trim() !== '' && (
                <button
                  type="button"
                  data-testid="clear-plate-search-btn"
                  onClick={() => onFilterChange({ plateSearch: '' })}
                  aria-label="Limpar filtro de placa"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="md:col-span-4">
            <label
              htmlFor="catalog-chassis-input"
              className="block text-xs font-medium text-slate-400 mb-1.5"
            >
              Buscar por Número de Chassi (VIN / Série)
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-emerald-400/80 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="catalog-chassis-input"
                data-testid="catalog-chassis-input"
                list="catalog-chassis-datalist"
                type="text"
                value={filters.chassisSearch || ''}
                onChange={(e) =>
                  onFilterChange({
                    chassisSearch: e.target.value.toUpperCase(),
                  })
                }
                placeholder="Ex: 9BSR6X400E3849102, JJC0340..."
                className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg pl-10 pr-8 py-2 text-sm font-mono uppercase text-white placeholder-slate-500 outline-none transition-colors tabular-nums"
              />
              <datalist id="catalog-chassis-datalist">
                {dynamicChassis.map((ch) => (
                  <option key={ch} value={ch} />
                ))}
              </datalist>
              {(filters.chassisSearch || '').trim() !== '' && (
                <button
                  type="button"
                  data-testid="clear-chassis-search-btn"
                  onClick={() => onFilterChange({ chassisSearch: '' })}
                  aria-label="Limpar filtro de chassi"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Linha 2: Modelo + Ano + Categoria de Veículo + Sistema Automotivo + Status de Estoque */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-3">
            <label
              htmlFor="catalog-model-select"
              className="block text-xs font-medium text-slate-400 mb-1.5"
            >
              Filtrar por Modelo
            </label>
            <select
              id="catalog-model-select"
              value={filters.modelFilter || 'ALL'}
              onChange={(e) => onFilterChange({ modelFilter: e.target.value })}
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none transition-colors"
            >
              <option value="ALL">Todos os Modelos</option>
              {dynamicModels.map((mod) => (
                <option key={mod} value={mod}>
                  {mod}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="catalog-year-select"
              className="block text-xs font-medium text-slate-400 mb-1.5"
            >
              Filtrar por Ano / Faixa
            </label>
            <select
              id="catalog-year-select"
              value={filters.yearFilter || 'ALL'}
              onChange={(e) => onFilterChange({ yearFilter: e.target.value })}
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none transition-colors font-mono tabular-nums"
            >
              <option value="ALL">Todos os Anos</option>
              {dynamicYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-3">
            <label
              htmlFor="catalog-category-select"
              className="block text-xs font-medium text-slate-400 mb-1.5"
            >
              Categoria de Veículo
            </label>
            <select
              id="catalog-category-select"
              value={filters.category}
              onChange={(e) => onFilterChange({ category: e.target.value })}
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none transition-colors"
            >
              <option value="ALL">Todas as Categorias</option>
              {dynamicCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="catalog-system-select"
              className="block text-xs font-medium text-slate-400 mb-1.5"
            >
              Sistema Automotivo
            </label>
            <select
              id="catalog-system-select"
              value={filters.system}
              onChange={(e) => onFilterChange({ system: e.target.value })}
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none transition-colors"
            >
              <option value="ALL">Todos os Sistemas</option>
              {dynamicSystems.map((sys) => (
                <option key={sys} value={sys}>
                  {sys}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="catalog-stock-select"
              className="block text-xs font-medium text-slate-400 mb-1.5"
            >
              Status de Estoque
            </label>
            <select
              id="catalog-stock-select"
              value={filters.stockStatus}
              onChange={(e) => onFilterChange({ stockStatus: e.target.value })}
              className="w-full bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white outline-none transition-colors"
            >
              <option value="ALL">Todos os Status</option>
              {STOCK_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Resumo de Filtros Ativos por Placa / Chassi */}
        {((filters.plateSearch || '').trim() !== '' ||
          (filters.chassisSearch || '').trim() !== '') && (
          <div
            data-testid="active-vehicle-id-filters"
            className="pt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 border-t border-slate-800/80"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-400">
                Filtro de Identificação Veicular ativo:
              </span>
              {(filters.plateSearch || '').trim() !== '' && (
                <span className="font-mono text-orange-400 font-semibold tabular-nums">
                  Placa contém &ldquo;{filters.plateSearch}&rdquo;
                </span>
              )}
              {(filters.plateSearch || '').trim() !== '' &&
                (filters.chassisSearch || '').trim() !== '' && (
                  <span aria-hidden="true" className="text-slate-600">
                    &middot;
                  </span>
                )}
              {(filters.chassisSearch || '').trim() !== '' && (
                <span className="font-mono text-emerald-400 font-semibold tabular-nums">
                  Chassi contém &ldquo;{filters.chassisSearch}&rdquo;
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() =>
                onFilterChange({ plateSearch: '', chassisSearch: '' })
              }
              className="text-xs text-slate-400 hover:text-white underline cursor-pointer whitespace-nowrap shrink-0"
            >
              Limpar Placa e Chassi
            </button>
          </div>
        )}
      </div>

      {/* Tabela de Alta Densidade do Catálogo com Checkboxes */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        {filteredProducts.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center mx-auto text-slate-400">
              <PackageSearch className="w-6 h-6" />
            </div>
            <h4 className="text-base font-bold text-white">
              Nenhuma peça encontrada para o filtro atual
            </h4>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Ajuste os filtros de Modelo, Ano, Placa ou Número de Chassi ou
              cadastre uma nova peça no catálogo.
            </p>
            <div className="pt-2 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={onResetFilters}
                className="px-4 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Limpar Filtros
              </button>
              {canEditProducts && (
                <button
                  type="button"
                  onClick={onOpenNewProduct}
                  className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
                >
                  Cadastrar Nova Peça
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0D131F] text-xs font-semibold text-slate-400">
                  <th className="py-3.5 pl-4 pr-2 w-10">
                    <input
                      type="checkbox"
                      data-testid="catalog-select-all-checkbox"
                      checked={allVisibleSelected}
                      ref={(input) => {
                        if (input) {
                          input.indeterminate = someVisibleSelected;
                        }
                      }}
                      onChange={handleToggleSelectAllVisible}
                      aria-label="Selecionar todos os produtos visíveis"
                      className="w-4 h-4 rounded border-slate-600 bg-[#0B0F17] text-orange-500 focus:ring-orange-500 cursor-pointer accent-orange-500"
                    />
                  </th>
                  <th className="py-3.5 px-4 whitespace-nowrap">
                    Código &amp; Ref.
                  </th>
                  <th className="py-3.5 px-4">Peça &amp; Sistema Automotivo</th>
                  <th className="py-3.5 px-4">
                    Modelo, Ano, Placa &amp; Chassi
                  </th>
                  <th className="py-3.5 px-4">Aplicação Detalhada</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">
                    Saldo em Estoque
                  </th>
                  <th className="py-3.5 px-4 text-right whitespace-nowrap">
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-sm">
                {filteredProducts.map((product) => {
                  const isSelected = selectedProductIds.includes(product.id);
                  const matchedFields = matchedFieldsByProductId.get(product.id);
                  return (
                    <tr
                      key={product.id}
                      className={`transition-colors group ${
                        isSelected
                          ? 'bg-orange-500/10 hover:bg-orange-500/15'
                          : 'hover:bg-slate-800/35'
                      }`}
                      data-testid={`catalog-row-${product.sku}`}
                    >
                      <td className="py-3.5 pl-4 pr-2 align-top">
                        <input
                          type="checkbox"
                          data-testid={`catalog-row-checkbox-${product.sku}`}
                          checked={isSelected}
                          onChange={() => handleToggleSelectProduct(product.id)}
                          aria-label={`Selecionar peça ${product.sku}`}
                          className="w-4 h-4 mt-0.5 rounded border-slate-600 bg-[#0B0F17] text-orange-500 focus:ring-orange-500 cursor-pointer accent-orange-500"
                        />
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <span className="font-mono text-xs font-bold text-orange-400 tabular-nums">
                          <HighlightText
                            text={product.sku}
                            query={activeSmartQuery}
                          />
                        </span>
                        <div className="text-[11px] font-mono text-slate-400 mt-1 tabular-nums">
                          Ref.:{' '}
                          <HighlightText
                            text={product.oem}
                            query={activeSmartQuery}
                          />
                        </div>
                        {typeof product.referencePrice === 'number' &&
                        product.referencePrice > 0 ? (
                          <div className="text-[11px] font-mono text-emerald-400 mt-0.5 tabular-nums">
                            Venda: {formatCurrencyBRL(product.referencePrice)}
                          </div>
                        ) : (
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            Venda: Sob consulta
                          </div>
                        )}
                        {canViewInternalCosts &&
                          typeof product.costPrice === 'number' &&
                          product.costPrice > 0 && (
                            <div
                              title="Custo interno privado (visível apenas para cargos autorizados)"
                              className="text-[11px] font-mono text-slate-400 mt-0.5 tabular-nums"
                            >
                              Custo: {formatCurrencyBRL(product.costPrice)}
                            </div>
                          )}
                        {(product.ncm || product.defaultCsosn || product.defaultCfop) && (
                          <div className="text-[11px] font-mono text-sky-400/90 mt-0.5 tabular-nums">
                            {[
                              product.ncm ? `NCM ${formatNcmCode(product.ncm)}` : null,
                              product.defaultCsosn ? `CSOSN ${product.defaultCsosn}` : null,
                              product.defaultCfop ? `CFOP ${product.defaultCfop}` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 align-top max-w-xs">
                        <div className="font-semibold text-white leading-snug">
                          <HighlightText
                            text={product.name}
                            query={activeSmartQuery}
                          />
                        </div>
                        {product.brand && (
                          <div className="text-[11px] font-medium text-sky-300 mt-0.5">
                            Marca:{' '}
                            <span className="font-semibold">
                              <HighlightText
                                text={product.brand}
                                query={activeSmartQuery}
                              />
                            </span>
                          </div>
                        )}
                        <div className="text-xs text-slate-400 mt-1">
                          <HighlightText
                            text={product.system}
                            query={activeSmartQuery}
                          />{' '}
                          &middot;{' '}
                          <span
                            data-testid={`product-category-${product.sku}`}
                            className="text-slate-300"
                          >
                            <HighlightText
                              text={product.category}
                              query={activeSmartQuery}
                            />
                          </span>
                        </div>
                        {matchedFields && matchedFields.length > 0 && (
                          <div className="text-[11px] text-orange-300/90 mt-1">
                            Correspondência: {matchedFields.join(' · ')}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 align-top max-w-[260px]">
                        <div className="text-xs font-semibold text-white leading-snug">
                          <HighlightText
                            text={product.vehicleModel}
                            query={activeSmartQuery}
                          />
                        </div>
                        <div className="text-xs font-mono text-emerald-400 mt-0.5 tabular-nums">
                          Ano:{' '}
                          <HighlightText
                            text={product.vehicleYear}
                            query={activeSmartQuery}
                          />
                        </div>
                        {(product.licensePlate || product.chassis) && (
                          <div className="text-[11px] font-mono text-slate-400 mt-1.5 space-y-1 tabular-nums">
                            {product.licensePlate && (
                              <div>
                                <button
                                  type="button"
                                  data-testid={`filter-by-plate-${product.sku}`}
                                  onClick={() =>
                                    onFilterChange({
                                      plateSearch: product.licensePlate,
                                    })
                                  }
                                  title="Clique para filtrar por esta placa"
                                  className="text-left hover:text-orange-400 transition-colors cursor-pointer"
                                >
                                  Placa:{' '}
                                  <span className="text-slate-200 font-semibold">
                                    <HighlightText
                                      text={product.licensePlate}
                                      query={activeSmartQuery}
                                    />
                                  </span>
                                </button>
                              </div>
                            )}
                            {product.chassis && (
                              <div className="truncate" title={product.chassis}>
                                <button
                                  type="button"
                                  data-testid={`filter-by-chassis-${product.sku}`}
                                  onClick={() =>
                                    onFilterChange({
                                      chassisSearch: product.chassis,
                                    })
                                  }
                                  title={`Clique para filtrar pelo chassi ${product.chassis}`}
                                  className="text-left hover:text-emerald-400 transition-colors cursor-pointer truncate max-w-full"
                                >
                                  Chassi:{' '}
                                  <span className="text-slate-200 font-semibold">
                                    <HighlightText
                                      text={product.chassis}
                                      query={activeSmartQuery}
                                    />
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 align-top max-w-sm">
                        <p className="text-xs text-slate-300 leading-relaxed">
                          <HighlightText
                            text={product.application}
                            query={activeSmartQuery}
                          />
                        </p>
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <div className="space-y-2">
                          {renderStockStatusIndicator(product)}
                          <div className="flex items-center gap-1.5">
                            {canManageStock && (
                              <button
                                type="button"
                                disabled={
                                  busyStockProductId === product.id ||
                                  (product.stock || 0) <= 0
                                }
                                onClick={() =>
                                  handleQuickStockStep(
                                    product,
                                    roundQuantity(
                                      Math.max(0, (product.stock || 0) - 1),
                                      4
                                    )
                                  )
                                }
                                aria-label={`Reduzir estoque de ${product.sku}`}
                                className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                            )}
                            <span className="font-mono text-xs font-bold text-white min-w-[56px] text-center tabular-nums inline-flex items-center justify-center gap-1">
                              {busyStockProductId === product.id ? (
                                <Loader2
                                  className="w-3.5 h-3.5 animate-spin text-orange-400"
                                  aria-label="Sincronizando saldo"
                                />
                              ) : (
                                `${formatQuantityBr(product.stock ?? 0)} ${product.fiscalUnit || 'un'}`
                              )}
                            </span>
                            {canManageStock && (
                              <button
                                type="button"
                                disabled={busyStockProductId === product.id}
                                onClick={() =>
                                  handleQuickStockStep(
                                    product,
                                    roundQuantity((product.stock || 0) + 1, 4)
                                  )
                                }
                                aria-label={`Aumentar estoque de ${product.sku}`}
                                className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                        {canEditProducts || canDeleteProducts ? (
                          <div className="inline-flex items-center gap-1.5">
                            {canEditProducts && (
                              <button
                                type="button"
                                onClick={() => onEditProduct(product)}
                                aria-label={`Editar peça ${product.sku}`}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white text-xs font-medium transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Editar</span>
                              </button>
                            )}
                            {canDeleteProducts && (
                              <button
                                type="button"
                                data-testid={`delete-product-btn-${product.sku}`}
                                onClick={() => setProductToDelete(product)}
                                aria-label={`Excluir peça ${product.sku}`}
                                className="px-2.5 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/30 text-rose-300 hover:text-white text-xs font-medium transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Apagar Registro</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500">Consulta</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Barra Flutuante de Ações em Lote (Exibida quando há produtos selecionados) */}
      {selectedProducts.length > 0 && (
        <div
          role="region"
          aria-label="Barra flutuante de ações em lote"
          data-testid="catalog-batch-action-bar"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-5xl bg-[#0D131F]/95 backdrop-blur-md border border-orange-500/60 rounded-2xl px-4 py-3 shadow-2xl flex flex-wrap items-center justify-between gap-3"
        >
          {/* Contador de Seleção + Desmarcar */}
          <div className="flex items-center gap-3">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-white">
              <CheckSquare className="w-4 h-4 text-orange-400 shrink-0" />
              <span>
                <strong
                  data-testid="batch-selected-count"
                  className="font-mono text-orange-400 tabular-nums"
                >
                  {selectedProducts.length}
                </strong>{' '}
                {selectedProducts.length === 1
                  ? 'produto selecionado'
                  : 'produtos selecionados'}
              </span>
            </div>
            <button
              type="button"
              data-testid="batch-clear-selection-btn"
              onClick={() => setSelectedProductIds([])}
              className="text-xs text-slate-400 hover:text-white underline cursor-pointer whitespace-nowrap"
            >
              Limpar seleção
            </button>
          </div>

          {/* Controles de Ações em Lote: Alterar Categoria, Exportar CSV e Excluir */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Alterar Categoria em Lote */}
            {canEditProducts && (
              <div className="flex items-center gap-1.5 bg-[#111827] border border-slate-700 rounded-lg p-1">
                <Layers className="w-3.5 h-3.5 text-orange-400 ml-2 shrink-0" />
                <select
                  data-testid="batch-category-select"
                  aria-label="Nova categoria para os produtos selecionados"
                  value={batchTargetCategory}
                  onChange={(e) => setBatchTargetCategory(e.target.value)}
                  className="bg-transparent text-xs text-white px-2 py-1 outline-none max-w-[210px] truncate cursor-pointer"
                >
                  {dynamicCategories.map((cat) => (
                    <option key={cat} value={cat} className="bg-[#0B0F17]">
                      {cat}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="batch-apply-category-btn"
                  disabled={isBatchBusy}
                  onClick={handleBatchApplyCategory}
                  className="px-3 py-1.5 rounded-md bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isBatchBusy && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  )}
                  <span>{isBatchBusy ? 'Salvando...' : 'Aplicar Categoria'}</span>
                </button>
              </div>
            )}

            {/* Exportar Selecionados CSV */}
            <button
              type="button"
              data-testid="batch-export-csv-btn"
              disabled={isBatchBusy}
              onClick={handleBatchExportSelected}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="tabular-nums">
                Exportar CSV ({selectedProducts.length})
              </span>
            </button>

            {/* Excluir Selecionados em Lote */}
            {canDeleteProducts && (
              <button
                type="button"
                data-testid="batch-delete-btn"
                disabled={isBatchBusy}
                onClick={() => setIsBatchDeleteModalOpen(true)}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span className="tabular-nums">
                  Excluir Selecionados ({selectedProducts.length})
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Feedback de Exclusão Individual de Produto */}
      {deletedFeedback && (
        <div
          role="status"
          data-testid="catalog-delete-feedback"
          className="bg-emerald-950/80 border border-emerald-500/40 rounded-xl px-4 py-3 text-xs text-emerald-100 flex items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              Registro{' '}
              <strong className="font-mono text-white">
                {deletedFeedback.sku}
              </strong>{' '}
              ({deletedFeedback.name}) apagado com sucesso do Catálogo e do
              Firestore!
            </span>
          </span>
          <button
            type="button"
            onClick={() => setDeletedFeedback(null)}
            className="text-emerald-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Modal de Confirmação de Exclusão Individual de Produto */}
      {productToDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-product-modal-title"
          data-testid="delete-product-modal"
        >
          <div
            ref={singleDeleteDialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-700 rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl outline-none"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h4
                    id="delete-product-modal-title"
                    className="text-base font-bold text-white"
                  >
                    Confirmar Exclusão de Registro
                  </h4>
                  <p className="text-xs text-slate-400">
                    Remoção permanente do catálogo e do Firestore
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isDeletingSingle}
                onClick={() => setProductToDelete(null)}
                aria-label="Fechar confirmação de exclusão"
                className="p-1.5 text-slate-400 hover:text-white disabled:opacity-50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Código da Peça:</span>
                <span className="font-mono font-bold text-orange-400 tabular-nums">
                  {productToDelete.sku}
                </span>
              </div>
              <div className="flex items-start justify-between gap-3">
                <span className="text-slate-400 shrink-0">Peça:</span>
                <span className="font-semibold text-white text-right">
                  {productToDelete.name}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Veículo / Ano:</span>
                <span className="text-slate-200 font-medium">
                  {productToDelete.vehicleModel} ({productToDelete.vehicleYear})
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Saldo em Estoque:</span>
                <span className="font-mono text-emerald-400 tabular-nums">
                  {productToDelete.stock} un.
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Tem certeza que deseja apagar este produto? O registro será
              removido do controle de estoque e da coleção{' '}
              <code className="font-mono text-orange-400">products</code> no
              Firestore.
            </p>

            <div className="pt-2 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isDeletingSingle}
                data-testid="cancel-delete-product-btn"
                onClick={() => setProductToDelete(null)}
                className="px-4 py-2 rounded-lg border border-slate-700 hover:border-slate-600 disabled:opacity-50 text-xs font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isDeletingSingle}
                data-testid="confirm-delete-product-btn"
                onClick={handleConfirmDeleteProduct}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isDeletingSingle ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {isDeletingSingle
                    ? 'Excluindo no Firestore...'
                    : 'Sim, Apagar Produto'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmação de Exclusão em Lote */}
      {isBatchDeleteModalOpen && selectedProducts.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="batch-delete-modal-title"
          data-testid="batch-delete-modal"
        >
          <div
            ref={batchDeleteDialogRef}
            tabIndex={-1}
            className="bg-[#111827] border border-slate-700 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl outline-none"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h4
                    id="batch-delete-modal-title"
                    className="text-base font-bold text-white"
                  >
                    Confirmar Exclusão em Lote ({selectedProducts.length})
                  </h4>
                  <p className="text-xs text-slate-400">
                    Remoção permanente das peças selecionadas no estoque e no
                    Firestore
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isBatchBusy}
                onClick={() => setIsBatchDeleteModalOpen(false)}
                aria-label="Fechar confirmação de exclusão em lote"
                className="p-1.5 text-slate-400 hover:text-white disabled:opacity-50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 max-h-48 overflow-y-auto space-y-2 text-xs">
              {selectedProducts.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 border-b border-slate-800/70 last:border-b-0 pb-1.5 last:pb-0"
                >
                  <span className="font-mono font-bold text-orange-400 shrink-0 tabular-nums">
                    {item.sku}
                  </span>
                  <span className="text-slate-200 truncate flex-1">
                    {item.name}
                  </span>
                  <span className="font-mono text-slate-400 shrink-0 tabular-nums">
                    {item.stock} un.
                  </span>
                </div>
              ))}
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Tem certeza que deseja excluir permanentemente{' '}
              <strong className="text-white tabular-nums">
                {selectedProducts.length}{' '}
                {selectedProducts.length === 1
                  ? 'produto selecionado'
                  : 'produtos selecionados'}
              </strong>
              ? Todos os documentos serão removidos da coleção{' '}
              <code className="font-mono text-orange-400">products</code> no
              Firestore.
            </p>

            <div className="pt-2 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isBatchBusy}
                data-testid="cancel-batch-delete-btn"
                onClick={() => setIsBatchDeleteModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 hover:border-slate-600 disabled:opacity-50 text-xs font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isBatchBusy}
                data-testid="confirm-batch-delete-btn"
                onClick={handleConfirmBatchDelete}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isBatchBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span className="tabular-nums">
                  {isBatchBusy
                    ? 'Excluindo em lote...'
                    : `Sim, Excluir ${selectedProducts.length} ${selectedProducts.length === 1 ? 'Peça' : 'Peças'}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
