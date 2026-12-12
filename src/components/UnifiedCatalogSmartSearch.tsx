import React, { useMemo, useState } from 'react';
import {
  Search,
  X,
  Plus,
  Minus,
  Check,
  Package,
  Wrench,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  formatCurrencyBRL,
  formatQuantityBr,
  MIN_LINE_QUANTITY,
  roundQuantity,
  type Product,
} from '../erp/erpLogic';
import {
  formatDecimalForEdit,
  parseFlexibleQuantity,
  sanitizeDecimalInputDraft,
} from '../erp/numericInputUtils';
import type { ServiceItem } from '../erp/serviceCatalog';
import {
  getHighlightSegments,
  smartSearchCatalogUnified,
  type UnifiedSearchScope,
} from '../erp/smartSearch';

export interface UnifiedCatalogSmartSearchProps {
  products: Product[];
  services: ServiceItem[];
  onAddProduct: (product: Product, quantity: number) => void;
  onAddService: (service: ServiceItem, quantity: number) => void;
}

export const HighlightText: React.FC<{
  text: string;
  query: string;
  className?: string;
}> = ({ text, query, className }) => {
  const segments = useMemo(() => getHighlightSegments(text, query), [text, query]);
  if (segments.length === 0) return null;
  return (
    <span className={className}>
      {segments.map((seg, idx) =>
        seg.highlight ? (
          <mark
            key={idx}
            className="bg-orange-500/25 text-orange-200 rounded-xs px-0.5"
          >
            {seg.text}
          </mark>
        ) : (
          <React.Fragment key={idx}>{seg.text}</React.Fragment>
        )
      )}
    </span>
  );
};

export const UnifiedCatalogSmartSearch: React.FC<
  UnifiedCatalogSmartSearchProps
> = ({ products, services, onAddProduct, onAddService }) => {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<UnifiedSearchScope>('all');
  const [showAllWhenEmpty, setShowAllWhenEmpty] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(12);
  const [qtyInputByKey, setQtyInputByKey] = useState<Record<string, string>>({});
  const [recentlyAddedKey, setRecentlyAddedKey] = useState<string | null>(null);

  const activeServices = useMemo(
    () => services.filter((s) => s.active),
    [services]
  );

  const allMatchesForQuery = useMemo(
    () =>
      smartSearchCatalogUnified(products, activeServices, query, 'all', {
        activeServicesOnly: true,
      }),
    [products, activeServices, query]
  );

  const partsMatchCount = useMemo(
    () => allMatchesForQuery.filter((r) => r.type === 'part').length,
    [allMatchesForQuery]
  );
  const servicesMatchCount = useMemo(
    () => allMatchesForQuery.filter((r) => r.type === 'service').length,
    [allMatchesForQuery]
  );

  const scopedResults = useMemo(() => {
    if (scope === 'all') return allMatchesForQuery;
    return allMatchesForQuery.filter((r) => r.type === scope);
  }, [allMatchesForQuery, scope]);

  const hasQuery = query.trim().length > 0;
  const shouldShowResultsList = hasQuery || showAllWhenEmpty;
  const displayedResults = useMemo(
    () => (shouldShowResultsList ? scopedResults.slice(0, visibleLimit) : []),
    [shouldShowResultsList, scopedResults, visibleLimit]
  );

  const getQtyInput = (key: string): string =>
    key in qtyInputByKey ? qtyInputByKey[key] : '1';

  const getQty = (key: string): number =>
    parseFlexibleQuantity(qtyInputByKey[key], 1);

  const handleQtyChange = (key: string, raw: string) => {
    const sanitized = sanitizeDecimalInputDraft(raw);
    setQtyInputByKey((prev) => ({ ...prev, [key]: sanitized }));
  };

  const handleQtyBlur = (key: string) => {
    setQtyInputByKey((prev) => ({
      ...prev,
      [key]: formatDecimalForEdit(getQty(key)),
    }));
  };

  const stepQty = (key: string, delta: number) => {
    const current = getQty(key);
    const next = roundQuantity(
      Math.max(MIN_LINE_QUANTITY, current + delta),
      4
    );
    setQtyInputByKey((prev) => ({
      ...prev,
      [key]: formatDecimalForEdit(next),
    }));
  };

  const triggerAddedFeedback = (key: string) => {
    setRecentlyAddedKey(key);
    window.setTimeout(() => {
      setRecentlyAddedKey((curr) => (curr === key ? null : curr));
    }, 1400);
  };

  const handleAddPartClick = (product: Product) => {
    const key = `part:${product.id}`;
    onAddProduct(product, getQty(key));
    triggerAddedFeedback(key);
  };

  const handleAddServiceClick = (service: ServiceItem) => {
    const key = `service:${service.id}`;
    onAddService(service, getQty(key));
    triggerAddedFeedback(key);
  };

  const totalCatalogItems = products.length + activeServices.length;

  return (
    <div
      className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-3"
      data-testid="unified-smart-search-panel"
    >
      {/* Cabeçalho da Busca Inteligente + Filtro Segmentado */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-bold text-white">
            <Search className="w-4 h-4 text-orange-400 shrink-0" aria-hidden="true" />
            <span>Busca Inteligente de Peças e Serviços</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Digite qualquer combinação de palavras (nome, código, OEM, marca, veículo, placa ou serviço) — aceita sem acento, fora de ordem e com erros leves.
          </p>
        </div>

        {/* Controle Segmentado Interativo (Todos | Peças | Serviços) */}
        <div
          className="inline-flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg shrink-0 self-start sm:self-auto"
          role="tablist"
          aria-label="Filtrar busca por tipo"
        >
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'all'}
            data-testid="smart-search-scope-all"
            onClick={() => {
              setScope('all');
              setVisibleLimit(12);
            }}
            className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              scope === 'all'
                ? 'bg-orange-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Todos ({allMatchesForQuery.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'part'}
            data-testid="smart-search-scope-part"
            onClick={() => {
              setScope('part');
              setVisibleLimit(12);
            }}
            className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              scope === 'part'
                ? 'bg-orange-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Peças ({partsMatchCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'service'}
            data-testid="smart-search-scope-service"
            onClick={() => {
              setScope('service');
              setVisibleLimit(12);
            }}
            className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              scope === 'service'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Serviços ({servicesMatchCount})
          </button>
        </div>
      </div>

      {/* Campo de Busca Principal */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            data-testid="unified-smart-search-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleLimit(12);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              }
            }}
            placeholder="Ex.: filtro oleo doblo, mangera gates, troca freio, 5W30, SRV-01, OUF3136..."
            aria-label="Buscar peças e serviços cadastrados"
            className="w-full bg-[#111827] border border-slate-700 focus:border-orange-500 rounded-lg pl-9 pr-9 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Limpar busca"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {!hasQuery && totalCatalogItems > 0 && (
          <button
            type="button"
            data-testid="toggle-browse-all-catalog-btn"
            onClick={() => setShowAllWhenEmpty((prev) => !prev)}
            className="px-3.5 py-2.5 rounded-lg bg-[#111827] hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showAllWhenEmpty ? (
              <>
                <ChevronUp className="w-3.5 h-3.5 text-orange-400" />
                <span>Ocultar Lista</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5 text-orange-400" />
                <span>Explorar Catálogo ({totalCatalogItems})</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Estado Inicial Orientado */}
      {!shouldShowResultsList && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 pt-0.5">
          <span>
            {totalCatalogItems === 0
              ? 'Nenhuma peça ou serviço cadastrado ainda — cadastre nas abas Catálogo de Peças ou Cadastro de Serviços.'
              : `${products.length} peça(s) e ${activeServices.length} serviço(s) ativos prontos para busca instantânea.`}
          </span>
        </div>
      )}

      {/* Resultados Encontrados (Cards Completos com Todos os Dados + Qtd + Adicionar) */}
      {shouldShowResultsList && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>
              {hasQuery ? (
                <>
                  <strong className="text-white font-mono tabular-nums">
                    {scopedResults.length}
                  </strong>{' '}
                  {scopedResults.length === 1
                    ? 'item encontrado'
                    : 'itens encontrados'}{' '}
                  para &ldquo;<span className="text-orange-300">{query.trim()}</span>&rdquo;
                </>
              ) : (
                <>
                  Exibindo{' '}
                  <strong className="text-white font-mono tabular-nums">
                    {displayedResults.length}
                  </strong>{' '}
                  de{' '}
                  <strong className="text-white font-mono tabular-nums">
                    {scopedResults.length}
                  </strong>{' '}
                  itens cadastrados
                </>
              )}
            </span>

            {hasQuery && scope !== 'all' && allMatchesForQuery.length > scopedResults.length && (
              <button
                type="button"
                onClick={() => setScope('all')}
                className="text-orange-400 hover:text-orange-300 font-semibold cursor-pointer"
              >
                Ver todos os {allMatchesForQuery.length} resultados (Peças + Serviços)
              </button>
            )}
          </div>

          {displayedResults.length === 0 ? (
            <div
              className="bg-[#111827] border border-slate-800 rounded-lg p-4 text-center space-y-2"
              data-testid="unified-smart-search-empty"
            >
              <p className="text-xs font-semibold text-slate-200">
                Nenhuma peça ou serviço encontrado para &ldquo;{query.trim()}&rdquo;.
              </p>
              <p className="text-[11px] text-slate-400">
                Tente buscar por menos palavras, apenas pelo nome do veículo, marca, código OEM ou troque o filtro acima.
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                {scope !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setScope('all')}
                    className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
                  >
                    Buscar em Peças e Serviços
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="px-3 py-1.5 rounded-md border border-slate-700 hover:bg-slate-800 text-xs font-semibold text-slate-300 cursor-pointer"
                >
                  Limpar Pesquisa
                </button>
              </div>
            </div>
          ) : (
            <div
              className="space-y-2 max-h-96 overflow-y-auto pr-1"
              data-testid="unified-smart-search-results"
            >
              {displayedResults.map((entry) => {
                if (entry.type === 'part') {
                  const prod = entry.product;
                  const itemKey = `part:${prod.id}`;
                  const isAdded = recentlyAddedKey === itemKey;
                  const vehicleMeta = [
                    prod.vehicleModel ? `Modelo: ${prod.vehicleModel}` : '',
                    prod.vehicleYear ? `Ano: ${prod.vehicleYear}` : '',
                    prod.licensePlate ? `Placa: ${prod.licensePlate}` : '',
                    prod.chassis ? `Chassi: ${prod.chassis}` : '',
                  ].filter(Boolean);

                  return (
                    <div
                      key={itemKey}
                      data-testid={`smart-result-part-${prod.id}`}
                      className="bg-[#111827] border border-slate-800 hover:border-orange-500/50 rounded-lg p-3.5 transition-colors"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          {/* Kicker limpo sem pills */}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono">
                            <span className="inline-flex items-center gap-1 font-bold text-orange-400">
                              <Package className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>PEÇA</span>
                            </span>
                            <span className="text-slate-600" aria-hidden="true">&middot;</span>
                            <HighlightText
                              text={prod.sku}
                              query={query}
                              className="font-bold text-white"
                            />
                            {prod.brand && (
                              <>
                                <span className="text-slate-600" aria-hidden="true">&middot;</span>
                                <span className="text-slate-300">
                                  Marca:{' '}
                                  <HighlightText
                                    text={prod.brand}
                                    query={query}
                                    className="font-semibold text-white"
                                  />
                                </span>
                              </>
                            )}
                            {prod.oem && (
                              <>
                                <span className="text-slate-600" aria-hidden="true">&middot;</span>
                                <span className="text-slate-400">
                                  OEM:{' '}
                                  <HighlightText
                                    text={prod.oem}
                                    query={query}
                                    className="text-slate-200"
                                  />
                                </span>
                              </>
                            )}
                            <span className="text-slate-600" aria-hidden="true">&middot;</span>
                            <span
                              className={`font-semibold tabular-nums ${
                                prod.madeToOrder
                                  ? 'text-cyan-400'
                                  : prod.stock > 0
                                    ? 'text-emerald-400'
                                    : 'text-rose-400'
                              }`}
                            >
                              {prod.madeToOrder
                                ? 'Sob Encomenda'
                                : prod.stock > 0
                                  ? `Estoque: ${formatQuantityBr(prod.stock)} ${prod.fiscalUnit || 'un.'}`
                                  : `Sem estoque (0 ${prod.fiscalUnit || 'un.'})`}
                            </span>
                          </div>

                          {/* Nome Principal */}
                          <h5 className="text-sm font-bold text-white leading-snug break-words">
                            <HighlightText text={prod.name} query={query} />
                          </h5>

                          {/* Todas as informações técnicas cadastradas */}
                          <div className="space-y-1 text-xs text-slate-300">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                              <span>
                                Categoria:{' '}
                                <HighlightText
                                  text={prod.category}
                                  query={query}
                                  className="text-slate-200"
                                />
                              </span>
                              <span aria-hidden="true">&middot;</span>
                              <span>
                                Sistema:{' '}
                                <HighlightText
                                  text={prod.system}
                                  query={query}
                                  className="text-slate-200"
                                />
                              </span>
                            </div>

                            {prod.application && (
                              <p className="text-xs text-slate-300 break-words">
                                <span className="text-slate-500">Aplicação: </span>
                                <HighlightText text={prod.application} query={query} />
                              </p>
                            )}

                            {vehicleMeta.length > 0 && (
                              <p className="text-[11px] text-slate-400 font-mono break-words">
                                <HighlightText
                                  text={vehicleMeta.join(' · ')}
                                  query={query}
                                />
                              </p>
                            )}
                          </div>

                          {/* Preços cadastrados + Campos encontrados */}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px] font-mono tabular-nums">
                            <span className="text-slate-300">
                              Venda Ref.:{' '}
                              <strong className="text-emerald-400">
                                {typeof prod.referencePrice === 'number' && prod.referencePrice > 0
                                  ? formatCurrencyBRL(prod.referencePrice)
                                  : 'Sob consulta'}
                              </strong>
                            </span>
                            {typeof prod.costPrice === 'number' && prod.costPrice > 0 && (
                              <>
                                <span className="text-slate-600" aria-hidden="true">&middot;</span>
                                <span className="text-slate-400">
                                  Custo Int.:{' '}
                                  <span className="text-slate-200">
                                    {formatCurrencyBRL(prod.costPrice)}
                                  </span>
                                </span>
                              </>
                            )}
                            {entry.matchedFields.length > 0 && (
                              <>
                                <span className="text-slate-600" aria-hidden="true">&middot;</span>
                                <span className="text-orange-300/90 font-sans">
                                  Correspondência: {entry.matchedFields.join(' · ')}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Controles: Quantidade + Adicionar */}
                        <div className="flex items-center gap-2 shrink-0 self-end lg:self-center">
                          <div className="flex items-center gap-1">
                            <label
                              htmlFor={`smart-qty-${itemKey}`}
                              className="text-[11px] text-slate-400 mr-0.5"
                            >
                              Qtd
                            </label>
                            <button
                              type="button"
                              aria-label={`Diminuir quantidade de ${prod.name}`}
                              disabled={getQty(itemKey) <= 1}
                              onClick={() => stepQty(itemKey, -1)}
                              className="w-7 h-8 rounded-md bg-[#0B0F17] hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <input
                              id={`smart-qty-${itemKey}`}
                              data-testid={`smart-qty-part-${prod.id}`}
                              type="text"
                              inputMode="decimal"
                              value={getQtyInput(itemKey)}
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) =>
                                handleQtyChange(itemKey, e.target.value)
                              }
                              onBlur={() => handleQtyBlur(itemKey)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleAddPartClick(prod);
                                }
                              }}
                              title="Digite qualquer quantidade (ex.: 30, 100 ou 1,5)"
                              className="w-16 h-8 bg-[#0B0F17] border border-slate-700 focus:border-orange-500 rounded-md px-1.5 text-xs font-mono text-white text-center outline-none tabular-nums"
                            />
                            <button
                              type="button"
                              aria-label={`Aumentar quantidade de ${prod.name}`}
                              onClick={() => stepQty(itemKey, 1)}
                              className="w-7 h-8 rounded-md bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-slate-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>

                          <button
                            type="button"
                            data-testid={`smart-add-part-${prod.id}`}
                            onClick={() => handleAddPartClick(prod)}
                            className={`min-h-[36px] px-3.5 py-1.5 rounded-lg font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                              isAdded
                                ? 'bg-emerald-500 text-slate-950'
                                : 'bg-orange-500 hover:bg-orange-400 text-slate-950'
                            }`}
                          >
                            {isAdded ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                <span>Adicionado</span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5" />
                                <span>Adicionar</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                }

                // Card de SERVIÇO
                const svc = entry.service;
                const itemKey = `service:${svc.id}`;
                const isAdded = recentlyAddedKey === itemKey;

                return (
                  <div
                    key={itemKey}
                    data-testid={`smart-result-service-${svc.id}`}
                    className="bg-[#111827] border border-slate-800 hover:border-cyan-500/50 rounded-lg p-3.5 transition-colors"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        {/* Kicker limpo sem pills */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono">
                          <span className="inline-flex items-center gap-1 font-bold text-cyan-400">
                            <Wrench className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>SERVIÇO</span>
                          </span>
                          <span className="text-slate-600" aria-hidden="true">&middot;</span>
                          <HighlightText
                            text={svc.code}
                            query={query}
                            className="font-bold text-white"
                          />
                          <span className="text-slate-600" aria-hidden="true">&middot;</span>
                          <HighlightText
                            text={svc.category}
                            query={query}
                            className="text-slate-300 font-sans"
                          />
                          {svc.estimatedDuration && (
                            <>
                              <span className="text-slate-600" aria-hidden="true">&middot;</span>
                              <span className="text-slate-400">
                                Duração:{' '}
                                <HighlightText
                                  text={svc.estimatedDuration}
                                  query={query}
                                  className="text-slate-200"
                                />
                              </span>
                            </>
                          )}
                        </div>

                        {/* Nome do Serviço */}
                        <h5 className="text-sm font-bold text-white leading-snug break-words">
                          <HighlightText text={svc.name} query={query} />
                        </h5>

                        {/* Descrição completa */}
                        {svc.description && (
                          <p className="text-xs text-slate-300 break-words">
                            <HighlightText text={svc.description} query={query} />
                          </p>
                        )}

                        {/* Valor Padrão + Correspondência */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px] font-mono tabular-nums">
                          <span className="text-slate-300">
                            Valor Padrão:{' '}
                            <strong className="text-cyan-300">
                              {formatCurrencyBRL(svc.defaultPrice)}
                            </strong>
                          </span>
                          <span className="text-slate-600" aria-hidden="true">&middot;</span>
                          <span className="text-slate-400 font-sans">
                            Mão de obra (sem baixa de estoque)
                          </span>
                          {entry.matchedFields.length > 0 && (
                            <>
                              <span className="text-slate-600" aria-hidden="true">&middot;</span>
                              <span className="text-cyan-300/90 font-sans">
                                Correspondência: {entry.matchedFields.join(' · ')}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Controles: Quantidade + Adicionar */}
                      <div className="flex items-center gap-2 shrink-0 self-end lg:self-center">
                        <div className="flex items-center gap-1">
                          <label
                            htmlFor={`smart-qty-${itemKey}`}
                            className="text-[11px] text-slate-400 mr-0.5"
                          >
                            Qtd
                          </label>
                          <button
                            type="button"
                            aria-label={`Diminuir quantidade de ${svc.name}`}
                            disabled={getQty(itemKey) <= 1}
                            onClick={() => stepQty(itemKey, -1)}
                            className="w-7 h-8 rounded-md bg-[#0B0F17] hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            id={`smart-qty-${itemKey}`}
                            data-testid={`smart-qty-service-${svc.id}`}
                            type="text"
                            inputMode="decimal"
                            value={getQtyInput(itemKey)}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) =>
                              handleQtyChange(itemKey, e.target.value)
                            }
                            onBlur={() => handleQtyBlur(itemKey)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddServiceClick(svc);
                              }
                            }}
                            title="Digite qualquer quantidade (ex.: 1, 2,5 ou 10)"
                            className="w-16 h-8 bg-[#0B0F17] border border-slate-700 focus:border-cyan-500 rounded-md px-1.5 text-xs font-mono text-white text-center outline-none tabular-nums"
                          />
                          <button
                            type="button"
                            aria-label={`Aumentar quantidade de ${svc.name}`}
                            onClick={() => stepQty(itemKey, 1)}
                            className="w-7 h-8 rounded-md bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-slate-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>

                        <button
                          type="button"
                          data-testid={`smart-add-service-${svc.id}`}
                          onClick={() => handleAddServiceClick(svc)}
                          className={`min-h-[36px] px-3.5 py-1.5 rounded-lg font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                            isAdded
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
                          }`}
                        >
                          {isAdded ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Adicionado</span>
                            </>
                          ) : (
                            <>
                              <Plus className="w-3.5 h-3.5" />
                              <span>Adicionar</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {scopedResults.length > visibleLimit && (
                <div className="pt-1 text-center">
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((prev) => prev + 15)}
                    className="px-4 py-2 rounded-lg bg-[#111827] hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                  >
                    Carregar mais ({scopedResults.length - visibleLimit} restante
                    {scopedResults.length - visibleLimit === 1 ? '' : 's'})
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
