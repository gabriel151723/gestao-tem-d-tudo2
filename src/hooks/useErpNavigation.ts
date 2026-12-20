import { useState, useEffect, useCallback, useRef } from 'react';
import {
  type EventCategory,
  type ProductFilterOptions,
} from '../erp/erpLogic';

/**
 * Rotas canônicas ativas do ERP (sem estados obsoletos como `mural`).
 */
export type ActiveTab =
  | 'dashboard'
  | 'pdv'
  | 'orders'
  | 'history'
  | 'workshop'
  | 'fiscal'
  | 'finance'
  | 'reports'
  | 'bidding'
  | 'purchases'
  | 'catalog'
  | 'services'
  | 'cadastros'
  | 'form'
  | 'events'
  | 'contract'
  | 'settings';

export const VALID_ACTIVE_TABS: readonly ActiveTab[] = [
  'dashboard',
  'pdv',
  'orders',
  'history',
  'workshop',
  'fiscal',
  'finance',
  'reports',
  'bidding',
  'purchases',
  'catalog',
  'services',
  'cadastros',
  'form',
  'events',
  'contract',
  'settings',
];

export interface OrdersViewFilterState {
  status: string;
  search: string;
  startDate: string;
  endDate: string;
  overdueOnly: boolean;
}

export interface EventLogFilterState {
  category: 'ALL' | EventCategory;
  search: string;
}

export interface ErpNavHistoryState {
  entries: ActiveTab[];
  index: number;
}

export const DEFAULT_CATALOG_FILTERS: ProductFilterOptions = {
  search: '',
  category: 'ALL',
  system: 'ALL',
  stockStatus: 'ALL',
  modelFilter: 'ALL',
  yearFilter: 'ALL',
  plateSearch: '',
  chassisSearch: '',
};

export const DEFAULT_ACTIVE_ORDERS_FILTERS: OrdersViewFilterState = {
  status: 'ALL',
  search: '',
  startDate: '',
  endDate: '',
  overdueOnly: false,
};

export const DEFAULT_HISTORY_ORDERS_FILTERS: OrdersViewFilterState = {
  status: 'ALL',
  search: '',
  startDate: '',
  endDate: '',
  overdueOnly: false,
};

export const DEFAULT_EVENT_LOG_FILTERS: EventLogFilterState = {
  category: 'ALL',
  search: '',
};

/**
 * Normaliza qualquer rota/string (incluindo links legados como `#/mural`) para uma aba canônica válida.
 */
export function normalizeActiveTab(raw: string | null | undefined): ActiveTab {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^#\/?/, '')
    .split(/[?#]/)[0];

  if (cleaned === 'mural') return 'orders';
  if ((VALID_ACTIVE_TABS as readonly string[]).includes(cleaned)) {
    return cleaned as ActiveTab;
  }
  return 'dashboard';
}

export function formatTabHash(tab: ActiveTab): string {
  return `#/${tab}`;
}

export function createInitialNavHistory(initialTab: ActiveTab): ErpNavHistoryState {
  return {
    entries: [initialTab],
    index: 0,
  };
}

export function pushNavTab(
  state: ErpNavHistoryState,
  nextTab: ActiveTab
): ErpNavHistoryState {
  const current = state.entries[state.index];
  if (current === nextTab) return state;
  const trimmed = state.entries.slice(0, state.index + 1);
  const entries = [...trimmed, nextTab].slice(-50);
  return {
    entries,
    index: entries.length - 1,
  };
}

export function goBackNav(state: ErpNavHistoryState): ErpNavHistoryState {
  if (state.index <= 0) return state;
  return {
    ...state,
    index: state.index - 1,
  };
}

export function goForwardNav(state: ErpNavHistoryState): ErpNavHistoryState {
  if (state.index >= state.entries.length - 1) return state;
  return {
    ...state,
    index: state.index + 1,
  };
}

/**
 * Hook principal de navegação, histórico integrado ao navegador (`window.location.hash`)
 * e preservação de filtros entre todas as telas do ERP.
 */
export function useErpNavigation() {
  const initialTab: ActiveTab =
    typeof window !== 'undefined' && window.location.hash
      ? normalizeActiveTab(window.location.hash)
      : 'dashboard';

  const [historyState, setHistoryState] = useState<ErpNavHistoryState>(() =>
    createInitialNavHistory(initialTab)
  );
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState<boolean>(false);

  // Filtros preservados por tela (sobrevivem a trocas de aba e Voltar/Avançar)
  const [catalogFilters, setCatalogFilters] = useState<ProductFilterOptions>({
    ...DEFAULT_CATALOG_FILTERS,
  });
  const [activeOrdersFilters, setActiveOrdersFilters] =
    useState<OrdersViewFilterState>({ ...DEFAULT_ACTIVE_ORDERS_FILTERS });
  const [historyOrdersFilters, setHistoryOrdersFilters] =
    useState<OrdersViewFilterState>({ ...DEFAULT_HISTORY_ORDERS_FILTERS });
  const [eventLogFilters, setEventLogFilters] = useState<EventLogFilterState>({
    ...DEFAULT_EVENT_LOG_FILTERS,
  });

  const activeTab: ActiveTab =
    historyState.entries[historyState.index] ?? 'dashboard';
  const canGoBack = historyState.index > 0;
  const canGoForward = historyState.index < historyState.entries.length - 1;

  const suppressHashListenerRef = useRef<boolean>(false);

  const syncBrowserHash = useCallback((tab: ActiveTab, replace = false) => {
    if (typeof window === 'undefined') return;
    const targetHash = formatTabHash(tab);
    if (window.location.hash === targetHash) return;
    suppressHashListenerRef.current = true;
    try {
      if (replace && window.history?.replaceState) {
        window.history.replaceState({ tab }, '', targetHash);
      } else if (window.history?.pushState) {
        window.history.pushState({ tab }, '', targetHash);
      } else {
        window.location.hash = targetHash;
      }
    } catch {
      window.location.hash = targetHash;
    } finally {
      window.setTimeout(() => {
        suppressHashListenerRef.current = false;
      }, 0);
    }
  }, []);

  // Garante hash inicial válido na barra de endereço
  useEffect(() => {
    syncBrowserHash(initialTab, true);
  }, [initialTab, syncBrowserHash]);

  // Escuta botões Voltar/Avançar nativos do navegador (`popstate` / `hashchange`)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleBrowserNavigation = () => {
      if (suppressHashListenerRef.current) return;
      const hashTab = normalizeActiveTab(window.location.hash);
      setHistoryState((prev) => {
        const current = prev.entries[prev.index];
        if (current === hashTab) return prev;
        if (prev.index > 0 && prev.entries[prev.index - 1] === hashTab) {
          return { ...prev, index: prev.index - 1 };
        }
        if (
          prev.index < prev.entries.length - 1 &&
          prev.entries[prev.index + 1] === hashTab
        ) {
          return { ...prev, index: prev.index + 1 };
        }
        return pushNavTab(prev, hashTab);
      });
      setIsMobileMenuOpen(false);
    };

    window.addEventListener('hashchange', handleBrowserNavigation);
    window.addEventListener('popstate', handleBrowserNavigation);
    return () => {
      window.removeEventListener('hashchange', handleBrowserNavigation);
      window.removeEventListener('popstate', handleBrowserNavigation);
    };
  }, []);

  const navigateToTab = useCallback(
    (tab: ActiveTab | string) => {
      const normalized = normalizeActiveTab(tab);
      setHistoryState((prev) => pushNavTab(prev, normalized));
      syncBrowserHash(normalized, false);
      setIsMobileMenuOpen(false);
    },
    [syncBrowserHash]
  );

  const navigateBack = useCallback(() => {
    setHistoryState((prev) => {
      if (prev.index <= 0) return prev;
      const next = goBackNav(prev);
      const targetTab = next.entries[next.index];
      syncBrowserHash(targetTab, false);
      return next;
    });
    setIsMobileMenuOpen(false);
  }, [syncBrowserHash]);

  const navigateForward = useCallback(() => {
    setHistoryState((prev) => {
      if (prev.index >= prev.entries.length - 1) return prev;
      const next = goForwardNav(prev);
      const targetTab = next.entries[next.index];
      syncBrowserHash(targetTab, false);
      return next;
    });
    setIsMobileMenuOpen(false);
  }, [syncBrowserHash]);

  return {
    activeTab,
    canGoBack,
    canGoForward,
    historyLength: historyState.entries.length,
    isMobileMenuOpen,
    setIsMobileMenuOpen,
    navigateToTab,
    navigateBack,
    navigateForward,
    catalogFilters,
    setCatalogFilters,
    activeOrdersFilters,
    setActiveOrdersFilters,
    historyOrdersFilters,
    setHistoryOrdersFilters,
    eventLogFilters,
    setEventLogFilters,
  };
}
