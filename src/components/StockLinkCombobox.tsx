import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Link2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { Product } from '../erp/erpLogic';
import { formatCurrencyBRL } from '../erp/erpLogic';
import { smartSearchProducts } from '../erp/smartSearch';
import type { StockMatchCandidate } from '../erp/quoteStockMatcher';

export interface StockLinkComboboxProps {
  id: string;
  testId?: string;
  products: Product[];
  selectedProductId: string;
  autoMatchInfo?: { reason: string; score: number } | null;
  suggestedCandidates?: StockMatchCandidate[];
  onSelectProduct: (productId: string) => void;
  onConfirmAutoMatch?: () => void;
}

export const StockLinkCombobox: React.FC<StockLinkComboboxProps> = ({
  id,
  testId,
  products,
  selectedProductId,
  autoMatchInfo = null,
  suggestedCandidates = [],
  onSelectProduct,
  onConfirmAutoMatch,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || null,
    [products, selectedProductId]
  );

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);

    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen]);

  const filteredProducts = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      return products.slice(0, 30);
    }
    return smartSearchProducts(products, trimmed)
      .slice(0, 30)
      .map((res) => res.product);
  }, [products, query]);

  const visibleSuggestions = useMemo(() => {
    if (query.trim().length > 0) return [];
    return suggestedCandidates.slice(0, 4);
  }, [query, suggestedCandidates]);

  const handleChoose = (productId: string) => {
    onSelectProduct(productId);
    setIsOpen(false);
    setQuery('');
  };

  return (
    <div
      ref={containerRef}
      className="relative flex flex-col items-stretch sm:items-end gap-1.5 min-w-0 w-full sm:w-auto sm:min-w-[280px] sm:max-w-[380px]"
    >
      {/* Linha principal do seletor + badge Auto — conferir */}
      <div className="flex items-center gap-1.5 w-full">
        <Link2 className="w-3.5 h-3.5 text-orange-400 shrink-0" aria-hidden="true" />

        <div className="relative flex-1 min-w-0">
          <button
            type="button"
            id={id}
            data-testid={testId}
            aria-haspopup="listbox"
            aria-expanded={isOpen}
            onClick={() => setIsOpen((prev) => !prev)}
            className={`w-full flex items-center justify-between gap-2 bg-[#111827] border rounded-md px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
              autoMatchInfo && selectedProduct
                ? 'border-amber-500/70 text-amber-100 hover:border-amber-400'
                : selectedProduct
                  ? 'border-emerald-500/50 text-slate-100 hover:border-emerald-400'
                  : 'border-slate-700 text-slate-300 hover:border-orange-500'
            }`}
          >
            <span className="truncate">
              {selectedProduct ? (
                <>
                  <span className="font-mono text-orange-300">
                    [{selectedProduct.sku}]
                  </span>{' '}
                  {selectedProduct.name}
                  {' — '}
                  <span
                    className={
                      selectedProduct.madeToOrder
                        ? 'text-amber-300'
                        : selectedProduct.stock > 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                    }
                  >
                    {selectedProduct.madeToOrder
                      ? 'Sob Encomenda'
                      : `Saldo: ${selectedProduct.stock} un.`}
                  </span>
                </>
              ) : products.length === 0 ? (
                'Nenhuma peça no catálogo (gera PC-AV)'
              ) : (
                'Pesquisar peça no estoque (vazio = PC-AV)...'
              )}
            </span>

            <span className="inline-flex items-center gap-1 shrink-0">
              {!selectedProduct && suggestedCandidates.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-[10px] font-semibold text-sky-300 whitespace-nowrap">
                  {suggestedCandidates.length}{' '}
                  {suggestedCandidates.length === 1 ? 'sugestão' : 'sugestões'}
                </span>
              )}
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                  isOpen ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </span>
          </button>
        </div>

        {selectedProduct && (
          <button
            type="button"
            onClick={() => handleChoose('')}
            title="Desvincular do estoque (deixar avulso com código PC-AV no PDF)"
            aria-label="Desvincular peça do estoque"
            className="p-1.5 rounded-md bg-slate-800 hover:bg-rose-950/70 border border-slate-700 hover:border-rose-500/50 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Selo "Auto — conferir" quando pré-selecionado automaticamente */}
      {autoMatchInfo && selectedProduct && (
        <div
          data-testid="auto-match-badge"
          className="flex flex-wrap items-center justify-end gap-1.5 text-[11px]"
        >
          <span
            title={autoMatchInfo.reason}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/45 text-amber-200 font-semibold"
          >
            <Sparkles className="w-3 h-3 text-amber-400 shrink-0" aria-hidden="true" />
            <span>Auto — conferir</span>
          </span>
          <span className="text-slate-400 truncate max-w-[190px]" title={autoMatchInfo.reason}>
            {autoMatchInfo.reason}
          </span>
          {onConfirmAutoMatch && (
            <button
              type="button"
              onClick={onConfirmAutoMatch}
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-semibold cursor-pointer"
              title="Confirmar que esta peça do estoque está correta"
            >
              <Check className="w-3 h-3" aria-hidden="true" />
              <span>OK</span>
            </button>
          )}
        </div>
      )}

      {/* Dropdown pesquisável */}
      {isOpen && (
        <div
          role="listbox"
          aria-label="Pesquisar peça no estoque para vincular"
          className="absolute right-0 top-full mt-1.5 z-50 w-full sm:w-[430px] max-w-[calc(100vw-2rem)] bg-[#0D131F] border border-orange-500/50 rounded-xl shadow-2xl overflow-hidden"
        >
          {/* Campo de busca em tempo real */}
          <div className="p-2.5 border-b border-slate-800 bg-[#0B0F17]">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-orange-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Pesquisar por nome, SKU, código OEM, marca ou veículo..."
                data-testid={testId ? `${testId}-search` : undefined}
                className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg pl-8 pr-8 py-1.5 text-xs text-white placeholder-slate-500 outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Limpar busca"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/70">
            {/* Opção 1: Sempre permitir deixar sem vínculo (PC-AV) */}
            <button
              type="button"
              onClick={() => handleChoose('')}
              className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-slate-800/70 transition-colors cursor-pointer ${
                !selectedProductId
                  ? 'bg-orange-500/10 text-orange-200 font-semibold'
                  : 'text-slate-300'
              }`}
            >
              <span>— Não vinculado ao estoque (gera PC-AV no PDF) —</span>
              {!selectedProductId && (
                <Check className="w-3.5 h-3.5 text-orange-400 shrink-0" />
              )}
            </button>

            {/* Sugestões automáticas compatíveis com peça + veículo */}
            {visibleSuggestions.length > 0 && (
              <div className="bg-amber-950/20">
                <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5 border-b border-amber-500/20">
                  <Sparkles className="w-3 h-3" aria-hidden="true" />
                  <span>Sugestões compatíveis com a peça e veículo</span>
                </div>
                {visibleSuggestions.map((cand) => {
                  const prod = cand.product;
                  const isSelected = prod.id === selectedProductId;
                  return (
                    <button
                      key={`sug-${prod.id}`}
                      type="button"
                      onClick={() => handleChoose(prod.id)}
                      className={`w-full px-3 py-2 text-left text-xs hover:bg-amber-500/10 transition-colors flex items-start justify-between gap-2 cursor-pointer ${
                        isSelected ? 'bg-emerald-500/10' : ''
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-semibold text-white truncate">
                          <span className="font-mono text-orange-300">
                            [{prod.sku}]
                          </span>{' '}
                          {prod.name}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {prod.vehicleModel}
                          {prod.vehicleYear ? ` (${prod.vehicleYear})` : ''}
                          {prod.oem ? ` · OEM ${prod.oem}` : ''}
                          {' · '}
                          <span className="text-amber-300">{cand.reason}</span>
                        </p>
                      </div>
                      <div className="text-right shrink-0 space-y-0.5">
                        <span
                          className={`block text-[11px] font-semibold tabular-nums ${
                            prod.madeToOrder
                              ? 'text-amber-300'
                              : prod.stock > 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {prod.madeToOrder
                            ? 'Sob Encomenda'
                            : `Saldo: ${prod.stock}`}
                        </span>
                        {typeof prod.referencePrice === 'number' &&
                          prod.referencePrice > 0 && (
                            <span className="block text-[10px] font-mono text-slate-400 tabular-nums">
                              {formatCurrencyBRL(prod.referencePrice)}
                            </span>
                          )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Lista filtrada do estoque */}
            {filteredProducts.length === 0 ? (
              <div className="px-4 py-6 text-center space-y-1">
                <p className="text-xs font-semibold text-slate-300">
                  Nenhuma peça encontrada no estoque para &ldquo;{query.trim()}&rdquo;
                </p>
                <p className="text-[11px] text-slate-500">
                  Você pode deixar sem vínculo acima para emitir com código{' '}
                  <code className="font-mono text-slate-300">PC-AV</code> no PDF.
                </p>
              </div>
            ) : (
              <div>
                <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-[#0B0F17]/70">
                  {query.trim()
                    ? `Resultados no estoque (${filteredProducts.length})`
                    : `Catálogo em estoque (${filteredProducts.length}${
                        products.length > filteredProducts.length
                          ? ` de ${products.length} — digite para filtrar`
                          : ''
                      })`}
                </div>
                {filteredProducts.map((prod) => {
                  const isSelected = prod.id === selectedProductId;
                  return (
                    <button
                      key={prod.id}
                      type="button"
                      onClick={() => handleChoose(prod.id)}
                      className={`w-full px-3 py-2 text-left text-xs hover:bg-slate-800/70 transition-colors flex items-start justify-between gap-2 cursor-pointer border-t border-slate-800/50 ${
                        isSelected ? 'bg-emerald-500/10' : ''
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-medium text-slate-100 truncate">
                          <span className="font-mono text-orange-300">
                            [{prod.sku}]
                          </span>{' '}
                          {prod.name}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {prod.vehicleModel}
                          {prod.vehicleYear ? ` (${prod.vehicleYear})` : ''}
                          {prod.brand ? ` · ${prod.brand}` : ''}
                          {prod.oem ? ` · OEM ${prod.oem}` : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0 space-y-0.5">
                        <span
                          className={`block text-[11px] font-semibold tabular-nums ${
                            prod.madeToOrder
                              ? 'text-amber-300'
                              : prod.stock > 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {prod.madeToOrder
                            ? 'Sob Encomenda'
                            : `Saldo: ${prod.stock}`}
                        </span>
                        {typeof prod.referencePrice === 'number' &&
                          prod.referencePrice > 0 && (
                            <span className="block text-[10px] font-mono text-slate-400 tabular-nums">
                              {formatCurrencyBRL(prod.referencePrice)}
                            </span>
                          )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
