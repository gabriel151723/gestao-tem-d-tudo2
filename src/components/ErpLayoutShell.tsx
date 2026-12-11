import React from 'react';
import {
  Wrench,
  LayoutDashboard,
  ClipboardList,
  ClipboardCheck,
  BookUser,
  Archive,
  PackageSearch,
  PlusSquare,
  History,
  GitCompareArrows,
  Settings,
  Database,
  MessageSquare,
  ShieldCheck,
  LogOut,
  Volume2,
  VolumeX,
  Plus,
  Menu,
  X,
  ArrowLeft,
  ArrowRight,
  AlertTriangle,
  BellRing,
  Landmark,
  FileCode2,
  Wallet,
  BarChart3,
} from 'lucide-react';
import type { User } from '../firebase';
import type { UserSoundSettings } from '../erp/erpLogic';
import type { ActiveTab } from '../hooks/useErpNavigation';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import { PWAInstallButton, OfflineIndicator } from './PWAInstallButton';

export interface ErpLayoutShellProps {
  activeTab: ActiveTab;
  viewTitle: string;
  currentUser: User;
  firestoreConnected: boolean;
  lastSyncTime: string;
  activeOrdersCount: number;
  historyOrdersCount: number;
  overdue24hCount: number;
  biddingCount?: number;
  biddingAlertsCount?: number;
  purchaseInvoicesCount?: number;
  financialOverdueCount?: number;
  openServiceOrdersCount?: number;
  productsCount: number;
  servicesCount: number;
  cadastrosCount?: number;
  eventsCount: number;
  migrationPendingCount: number;
  cloudBackupsCount: number;
  editingProductSku: string | null;
  canGoBack: boolean;
  canGoForward: boolean;
  isMobileMenuOpen: boolean;
  soundSettings: UserSoundSettings;
  firestoreErrorBanner: string | null;
  incomingOrderAlert: {
    visible: boolean;
    protocol: string;
    customerName: string;
  };
  onNavigateTab: (tab: ActiveTab) => void;
  onNavigateBack: () => void;
  onNavigateForward: () => void;
  onToggleMobileMenu: (open: boolean) => void;
  onOpenNewProduct: () => void;
  onOpenQuickNewQuote?: () => void;
  onToggleSound: () => void;
  onSignOut: () => void;
  onDismissFirestoreError: () => void;
  onOpenIncomingOrder: () => void;
  onDismissIncomingOrder: () => void;
  children: React.ReactNode;
}

export const ErpLayoutShell: React.FC<ErpLayoutShellProps> = ({
  activeTab,
  viewTitle,
  currentUser,
  firestoreConnected,
  lastSyncTime,
  activeOrdersCount,
  historyOrdersCount,
  overdue24hCount,
  biddingCount = 0,
  biddingAlertsCount = 0,
  purchaseInvoicesCount = 0,
  financialOverdueCount = 0,
  openServiceOrdersCount = 0,
  productsCount,
  servicesCount,
  cadastrosCount = 0,
  eventsCount,
  migrationPendingCount,
  cloudBackupsCount,
  editingProductSku,
  canGoBack,
  canGoForward,
  isMobileMenuOpen,
  soundSettings,
  firestoreErrorBanner,
  incomingOrderAlert,
  onNavigateTab,
  onNavigateBack,
  onNavigateForward,
  onToggleMobileMenu,
  onOpenNewProduct,
  onOpenQuickNewQuote,
  onToggleSound,
  onSignOut,
  onDismissFirestoreError,
  onOpenIncomingOrder,
  onDismissIncomingOrder,
  children,
}) => {
  const isCadastrosSection =
    activeTab === 'cadastros' ||
    activeTab === 'catalog' ||
    activeTab === 'services' ||
    activeTab === 'form';

  const mobileDrawerRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isMobileMenuOpen,
    onClose: () => onToggleMobileMenu(false),
  });

  const renderNavItems = (isMobileDrawer = false) => (
    <nav
      className="p-3 flex flex-col gap-1.5 flex-1 overflow-y-auto"
      aria-label={
        isMobileDrawer
          ? 'Menu de navegação móvel do ERP'
          : 'Navegação principal do ERP'
      }
    >
      <button
        type="button"
        onClick={() => onNavigateTab('dashboard')}
        aria-current={activeTab === 'dashboard' ? 'page' : undefined}
        data-testid={isMobileDrawer ? 'mobile-nav-dashboard' : 'nav-dashboard'}
        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
          activeTab === 'dashboard'
            ? 'bg-orange-500 text-slate-950 font-bold'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <LayoutDashboard className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Visão Geral / Dashboard</span>
        </span>
      </button>

      <button
        type="button"
        onClick={() => onNavigateTab('orders')}
        aria-current={activeTab === 'orders' ? 'page' : undefined}
        data-testid={
          isMobileDrawer ? 'mobile-nav-orders' : 'nav-orders-unified'
        }
        className={`flex items-center justify-between gap-2 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
          activeTab === 'orders'
            ? 'bg-orange-500 text-slate-950 font-bold'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <ClipboardList className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Orçamentos &amp; Pedidos</span>
        </span>
        <span className="inline-flex items-center gap-1.5 shrink-0">
          {overdue24hCount > 0 && (
            <span
              data-testid={
                isMobileDrawer
                  ? 'mobile-overdue-indicator'
                  : 'sidebar-overdue-indicator'
              }
              title={`${overdue24hCount} pedido(s) ativo(s) sem resposta há mais de 24h`}
              className={`inline-flex items-center gap-0.5 text-[11px] font-mono font-bold tabular-nums ${
                activeTab === 'orders' ? 'text-rose-950' : 'text-rose-400'
              }`}
            >
              <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>+24h</span>
            </span>
          )}
          <span
            data-testid={
              isMobileDrawer ? 'mobile-orders-badge' : 'sidebar-orders-badge'
            }
            className={`text-xs font-mono tabular-nums ${
              activeTab === 'orders'
                ? 'text-slate-950 font-bold'
                : 'text-orange-400 font-bold'
            }`}
          >
            {activeOrdersCount}
          </span>
        </span>
      </button>

      <button
        type="button"
        onClick={() => onNavigateTab('history')}
        aria-current={activeTab === 'history' ? 'page' : undefined}
        data-testid={
          isMobileDrawer ? 'mobile-nav-history' : 'nav-orders-history'
        }
        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
          activeTab === 'history'
            ? 'bg-orange-500 text-slate-950 font-bold'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <Archive className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Concluídos &amp; Cancelados</span>
        </span>
        <span
          data-testid={
            isMobileDrawer ? 'mobile-history-badge' : 'sidebar-history-badge'
          }
          className={`text-xs font-mono tabular-nums shrink-0 ${
            activeTab === 'history'
              ? 'text-slate-950 font-bold'
              : 'text-emerald-400 font-bold'
          }`}
        >
          {historyOrdersCount}
        </span>
      </button>

      <button
        type="button"
        onClick={() => onNavigateTab('workshop')}
        aria-current={activeTab === 'workshop' ? 'page' : undefined}
        data-testid={isMobileDrawer ? 'mobile-nav-workshop' : 'nav-workshop'}
        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
          activeTab === 'workshop'
            ? 'bg-orange-500 text-slate-950 font-bold'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Ordens de Serviço (OS)</span>
        </span>
        <span
          className={`text-xs font-mono tabular-nums shrink-0 ${
            activeTab === 'workshop'
              ? 'text-slate-950 font-bold'
              : 'text-cyan-400 font-bold'
          }`}
        >
          {openServiceOrdersCount}
        </span>
      </button>

      <button
        type="button"
        onClick={() => onNavigateTab('finance')}
        aria-current={activeTab === 'finance' ? 'page' : undefined}
        data-testid={isMobileDrawer ? 'mobile-nav-finance' : 'nav-finance'}
        className={`flex items-center justify-between gap-2 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
          activeTab === 'finance'
            ? 'bg-orange-500 text-slate-950 font-bold'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <Wallet className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Financeiro &amp; Caixa</span>
        </span>
        {financialOverdueCount > 0 && (
          <span
            title={`${financialOverdueCount} título(s) financeiro(s) vencido(s)`}
            className={`inline-flex items-center gap-0.5 text-[11px] font-mono font-bold tabular-nums shrink-0 ${
              activeTab === 'finance' ? 'text-rose-950' : 'text-rose-400'
            }`}
          >
            <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>{financialOverdueCount}</span>
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={() => onNavigateTab('reports')}
        aria-current={activeTab === 'reports' ? 'page' : undefined}
        data-testid={isMobileDrawer ? 'mobile-nav-reports' : 'nav-reports'}
        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
          activeTab === 'reports'
            ? 'bg-orange-500 text-slate-950 font-bold'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Relatórios &amp; Lucro</span>
        </span>
      </button>

      <button
        type="button"
        onClick={() => onNavigateTab('bidding')}
        aria-current={activeTab === 'bidding' ? 'page' : undefined}
        data-testid={
          isMobileDrawer ? 'mobile-nav-bidding' : 'nav-bidding'
        }
        className={`flex items-center justify-between gap-2 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
          activeTab === 'bidding'
            ? 'bg-orange-500 text-slate-950 font-bold'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <Landmark className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Licitações &amp; Empenhos</span>
        </span>
        <span className="inline-flex items-center gap-1.5 shrink-0">
          {biddingAlertsCount > 0 && (
            <span
              title={`${biddingAlertsCount} alerta(s) de certidão vencida/próxima ou prazo de entrega`}
              className={`inline-flex items-center gap-0.5 text-[11px] font-mono font-bold tabular-nums ${
                activeTab === 'bidding' ? 'text-rose-950' : 'text-amber-400'
              }`}
            >
              <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>{biddingAlertsCount}</span>
            </span>
          )}
          <span
            className={`text-xs font-mono tabular-nums ${
              activeTab === 'bidding'
                ? 'text-slate-950 font-bold'
                : 'text-slate-400 font-bold'
            }`}
          >
            {biddingCount}
          </span>
        </span>
      </button>

      <button
        type="button"
        onClick={() => onNavigateTab('purchases')}
        aria-current={activeTab === 'purchases' ? 'page' : undefined}
        data-testid={
          isMobileDrawer ? 'mobile-nav-purchases' : 'nav-purchases'
        }
        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
          activeTab === 'purchases'
            ? 'bg-orange-500 text-slate-950 font-bold'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <FileCode2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Entradas XML (NF-e)</span>
        </span>
        <span
          className={`text-xs font-mono tabular-nums shrink-0 ${
            activeTab === 'purchases'
              ? 'text-slate-950 font-bold'
              : 'text-slate-400'
          }`}
        >
          {purchaseInvoicesCount}
        </span>
      </button>

      <button
        type="button"
        onClick={() => onNavigateTab('cadastros')}
        aria-current={isCadastrosSection ? 'page' : undefined}
        data-testid={isMobileDrawer ? 'mobile-nav-cadastros' : 'nav-cadastros'}
        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
          isCadastrosSection
            ? 'bg-orange-500 text-slate-950 font-bold'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <BookUser className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">
            {activeTab === 'form' && editingProductSku
              ? `Cadastros · ${editingProductSku}`
              : 'Cadastros'}
          </span>
        </span>
        <span
          className={`text-xs font-mono tabular-nums shrink-0 ${
            isCadastrosSection
              ? 'text-slate-950 font-bold'
              : 'text-slate-400'
          }`}
        >
          {productsCount + servicesCount + cadastrosCount}
        </span>
      </button>

      <button
        type="button"
        onClick={() => onNavigateTab('events')}
        aria-current={activeTab === 'events' ? 'page' : undefined}
        data-testid={isMobileDrawer ? 'mobile-nav-events' : 'nav-event-log'}
        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
          activeTab === 'events'
            ? 'bg-orange-500 text-slate-950 font-bold'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <History className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Log de Eventos</span>
        </span>
        <span
          className={`text-xs font-mono tabular-nums shrink-0 ${
            activeTab === 'events'
              ? 'text-slate-950 font-bold'
              : 'text-slate-400'
          }`}
        >
          {eventsCount}
        </span>
      </button>

      <button
        type="button"
        onClick={() => onNavigateTab('contract')}
        aria-current={activeTab === 'contract' ? 'page' : undefined}
        data-testid={
          isMobileDrawer ? 'mobile-nav-contract' : 'nav-contract-migration'
        }
        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
          activeTab === 'contract'
            ? 'bg-orange-500 text-slate-950 font-bold'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <GitCompareArrows className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Contrato &amp; Migração</span>
        </span>
        {migrationPendingCount > 0 && (
          <span
            className={`text-xs font-mono tabular-nums shrink-0 ${
              activeTab === 'contract'
                ? 'text-slate-950 font-bold'
                : 'text-amber-400 font-bold'
            }`}
          >
            {migrationPendingCount}
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={() => onNavigateTab('settings')}
        aria-current={activeTab === 'settings' ? 'page' : undefined}
        data-testid={
          isMobileDrawer ? 'mobile-nav-settings' : 'nav-settings-backups'
        }
        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
          activeTab === 'settings'
            ? 'bg-orange-500 text-slate-950 font-bold'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Configurações &amp; Backups</span>
        </span>
        <span
          className={`text-xs font-mono tabular-nums shrink-0 ${
            activeTab === 'settings'
              ? 'text-slate-950 font-bold'
              : 'text-sky-400 font-bold'
          }`}
          title={`${cloudBackupsCount} snapshot(s) ativos na nuvem`}
        >
          {cloudBackupsCount}
        </span>
      </button>
    </nav>
  );

  const renderSidebarFooter = (isMobileDrawer = false) => (
    <div className="flex flex-col gap-3 mt-auto p-4 border-t border-slate-800 bg-[#0D131F] shrink-0">
      <div className="text-xs text-slate-400 space-y-1">
        <p className="font-semibold text-emerald-400 flex items-center gap-1.5">
          <Database className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>
            {firestoreConnected
              ? 'Banco de Dados Conectado'
              : 'Conectando ao Banco...'}
          </span>
        </p>
        <p className="text-[11px] text-slate-400 font-mono tabular-nums">
          Sincronizado às {lastSyncTime}
        </p>
      </div>

      <button
        type="button"
        data-testid={
          isMobileDrawer ? 'mobile-open-orders-btn' : 'sidebar-open-orders-btn'
        }
        onClick={() => onNavigateTab('orders')}
        className="w-full py-2.5 px-3 min-h-[40px] rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
      >
        <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>Orçamentos em Aberto ({activeOrdersCount})</span>
      </button>

      <button
        type="button"
        data-testid={
          isMobileDrawer ? 'mobile-backup-btn' : 'sidebar-backup-btn'
        }
        onClick={() => onNavigateTab('settings')}
        className="w-full py-2 px-3 min-h-[40px] rounded-lg bg-slate-800/80 hover:bg-slate-800 border border-slate-700 text-slate-200 hover:text-white text-xs font-medium transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
      >
        <ShieldCheck className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
        <span>Backups em Nuvem (14d)</span>
      </button>

      <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold text-slate-200 truncate">
            {currentUser.displayName || 'Administrador'}
          </p>
          <p className="text-[10px] font-mono text-slate-400 truncate">
            {currentUser.email}
          </p>
        </div>
        <button
          type="button"
          data-testid={isMobileDrawer ? 'mobile-signout-btn' : 'signout-btn'}
          onClick={onSignOut}
          title="Sair da conta administrativa"
          className="px-2.5 py-2 min-h-[36px] rounded-lg bg-slate-800/80 hover:bg-rose-950/70 border border-slate-700 hover:border-rose-500/40 text-slate-300 hover:text-rose-200 text-xs font-medium transition-colors inline-flex items-center gap-1 shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Sair</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#0B0F17] text-slate-100 overflow-x-clip">
      <a
        href="#erp-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-orange-500 focus:text-slate-950 focus:font-bold focus:text-xs"
      >
        Pular para o conteúdo principal
      </a>

      {/* Sidebar Fixa em Desktop (>= 1024px) */}
      <aside className="hidden lg:flex lg:w-72 bg-[#111827] border-r border-slate-800 flex-col shrink-0">
        <div className="p-5 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-orange-500/15 border border-orange-500/40 flex items-center justify-center text-orange-500 shrink-0">
              <Wrench className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold tracking-normal text-white truncate">
                TEM DE TUDO AUTO PEÇAS
              </h1>
              <p className="text-xs text-slate-400 truncate">
                Tem de Tudo Auto Peças e Serviços LTDA
              </p>
            </div>
          </div>
        </div>

        {renderNavItems(false)}
        {renderSidebarFooter(false)}
      </aside>

      {/* Mobile Navigation Drawer (< 1024px) com Focus Trap e Escape */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Menu principal do ERP"
          data-testid="mobile-nav-drawer"
        >
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={() => onToggleMobileMenu(false)}
            aria-hidden="true"
          />
          <div
            ref={mobileDrawerRef}
            tabIndex={-1}
            className="relative z-10 w-[min(86vw,320px)] max-w-full bg-[#111827] border-r border-slate-800 h-full flex flex-col shadow-2xl"
          >
            <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-orange-500/15 border border-orange-500/40 flex items-center justify-center text-orange-500 shrink-0">
                  <Wrench className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate">
                    TEM DE TUDO AUTO PEÇAS
                  </p>
                  <p className="text-[11px] text-slate-400 truncate">
                    Menu Administrativo
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="close-mobile-menu-btn"
                onClick={() => onToggleMobileMenu(false)}
                aria-label="Fechar menu de navegação"
                className="w-11 h-11 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {renderNavItems(true)}
            {renderSidebarFooter(true)}
          </div>
        </div>
      )}

      {/* Área Principal */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Compacta e Responsiva (320px a 1920px sem cortes ou scroll horizontal) */}
        <header className="min-h-16 px-3 sm:px-6 py-2 bg-[#111827] border-b border-slate-800 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {/* Botão Menu Mobile (< lg) */}
            <button
              type="button"
              data-testid="open-mobile-menu-btn"
              onClick={() => onToggleMobileMenu(true)}
              aria-label="Abrir menu de navegação"
              aria-expanded={isMobileMenuOpen}
              className="lg:hidden w-11 h-11 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-slate-100 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>

            {/* Controles de Histórico (Voltar / Avançar) */}
            <div
              className="inline-flex items-center rounded-lg border border-slate-800 bg-[#0B0F17] p-0.5 shrink-0"
              role="group"
              aria-label="Histórico de navegação"
            >
              <button
                type="button"
                data-testid="nav-history-back-btn"
                onClick={onNavigateBack}
                disabled={!canGoBack}
                title="Voltar para a tela anterior"
                aria-label="Voltar para a tela anterior"
                className="w-8 h-8 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                data-testid="nav-history-forward-btn"
                onClick={onNavigateForward}
                disabled={!canGoForward}
                title="Avançar para a próxima tela"
                aria-label="Avançar para a próxima tela"
                className="w-8 h-8 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition-colors cursor-pointer"
              >
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-medium text-slate-400 hidden xl:inline whitespace-nowrap">
                Tem de Tudo Auto Peças
              </span>
              <span
                className="text-slate-700 hidden xl:inline"
                aria-hidden="true"
              >
                /
              </span>
              <h2
                className="text-sm sm:text-base font-bold text-white truncate"
                data-testid="active-view-title"
              >
                {viewTitle}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <span className="text-xs font-mono text-slate-400 hidden 2xl:inline tabular-nums whitespace-nowrap">
              Sync às {lastSyncTime}
            </span>

            {/* Botão de Instalação do App (PWA) */}
            <PWAInstallButton />

            {/* Atalho Rápido de Som */}
            <button
              type="button"
              data-testid="quick-toggle-sound-btn"
              onClick={onToggleSound}
              aria-label={
                soundSettings.enabled
                  ? 'Silenciar notificações sonoras'
                  : 'Ativar notificações sonoras'
              }
              title={
                soundSettings.enabled
                  ? 'Notificações sonoras ativadas (clique para silenciar)'
                  : 'Notificações sonoras desativadas (clique para ativar)'
              }
              className={`min-h-[40px] px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                soundSettings.enabled
                  ? 'bg-slate-800/90 hover:bg-slate-700 border-slate-700 text-emerald-400'
                  : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-400'
              }`}
            >
              {soundSettings.enabled ? (
                <Volume2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <VolumeX className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span className="hidden md:inline">
                {soundSettings.enabled ? 'Som Ativo' : 'Som Mudo'}
              </span>
            </button>

            {/* Atalho para Aba de Configurações & Backups */}
            <button
              type="button"
              data-testid="open-user-settings-btn"
              onClick={() => onNavigateTab('settings')}
              aria-label="Abrir configurações e backups"
              className={`min-h-[40px] px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-orange-500/20 border-orange-500/50 text-orange-300'
                  : 'bg-slate-800/90 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
            >
              <Settings
                className="w-4 h-4 text-orange-400 shrink-0"
                aria-hidden="true"
              />
              <span className="hidden md:inline">Configurações</span>
            </button>

            <button
              type="button"
              data-testid="header-new-product-btn"
              onClick={onOpenQuickNewQuote || onOpenNewProduct}
              aria-label={
                onOpenQuickNewQuote
                  ? 'Registrar novo orçamento'
                  : 'Cadastrar nova peça'
              }
              className="min-h-[40px] px-3 sm:px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">
                {onOpenQuickNewQuote ? 'Novo Orçamento' : 'Nova Peça'}
              </span>
            </button>
          </div>
        </header>

        {/* Banner de Erro do Firestore com Ação de Recuperação */}
        {firestoreErrorBanner && (
          <div
            role="alert"
            data-testid="firestore-error-banner"
            className="bg-rose-950/90 border-b border-rose-500/50 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              <AlertTriangle
                className="w-5 h-5 text-rose-400 shrink-0"
                aria-hidden="true"
              />
              <p className="text-xs sm:text-sm font-medium text-rose-100">
                {firestoreErrorBanner}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onSignOut}
                className="px-2.5 py-1.5 rounded-lg bg-rose-900/80 hover:bg-rose-800 border border-rose-500/40 text-rose-100 text-xs font-semibold transition-colors cursor-pointer"
              >
                Trocar Conta
              </button>
              <button
                type="button"
                onClick={onDismissFirestoreError}
                aria-label="Fechar aviso de erro do banco de dados"
                className="p-1.5 text-rose-300 hover:text-white shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Banner de Novo Orçamento Recebido */}
        {incomingOrderAlert.visible && (
          <div
            role="status"
            aria-live="polite"
            className="bg-emerald-950/90 border-b border-emerald-500/40 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              <BellRing
                className="w-5 h-5 text-emerald-400 shrink-0"
                aria-hidden="true"
              />
              <p className="text-xs sm:text-sm font-medium text-emerald-100">
                Nova solicitação de cotação{' '}
                <strong className="font-mono text-white">
                  {incomingOrderAlert.protocol}
                </strong>{' '}
                enviada por <strong>{incomingOrderAlert.customerName}</strong>!
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenIncomingOrder}
                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
              >
                Abrir Cotação Agora
              </button>
              <button
                type="button"
                onClick={onDismissIncomingOrder}
                aria-label="Fechar alerta de novo orçamento"
                className="p-1.5 text-emerald-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Conteúdo Principal */}
        <main
          id="erp-main-content"
          tabIndex={-1}
          className="flex-1 p-3 sm:p-6 pb-24 lg:pb-6 max-w-[1440px] w-full mx-auto min-w-0 outline-none"
        >
          {children}
        </main>
      </div>

      {/* Barra Fixa de Atalhos Rápidos no Celular */}
      <nav
        aria-label="Atalhos rápidos móveis"
        data-testid="mobile-bottom-shortcut-bar"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0B0F17]/95 backdrop-blur-md border-t border-slate-800 px-1.5 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="grid grid-cols-5 items-center gap-1 max-w-md mx-auto">
          <button
            type="button"
            onClick={() => onNavigateTab('dashboard')}
            aria-current={activeTab === 'dashboard' ? 'page' : undefined}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-[48px] rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
              activeTab === 'dashboard'
                ? 'text-orange-400'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
            <span>Início</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('orders')}
            aria-current={activeTab === 'orders' ? 'page' : undefined}
            className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-[48px] rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
              activeTab === 'orders'
                ? 'text-orange-400'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <span className="relative">
              <ClipboardList className="w-4 h-4" aria-hidden="true" />
              {activeOrdersCount > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-orange-500 text-slate-950 font-mono text-[9px] font-bold flex items-center justify-center tabular-nums">
                  {activeOrdersCount > 99 ? '99+' : activeOrdersCount}
                </span>
              )}
            </span>
            <span>Orçamentos</span>
          </button>

          <button
            type="button"
            data-testid="mobile-bottom-new-quote-btn"
            onClick={onOpenQuickNewQuote || (() => onNavigateTab('orders'))}
            className="flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-[48px] rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 text-[10px] font-bold transition-colors cursor-pointer shadow-lg shadow-orange-500/20"
          >
            <Plus className="w-5 h-5 stroke-[2.5]" aria-hidden="true" />
            <span>Novo</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('cadastros')}
            aria-current={isCadastrosSection ? 'page' : undefined}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-[48px] rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
              isCadastrosSection
                ? 'text-orange-400'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <BookUser className="w-4 h-4" aria-hidden="true" />
            <span>Cadastros</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleMobileMenu(true)}
            aria-expanded={isMobileMenuOpen}
            className="flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-[48px] rounded-lg text-[10px] font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer"
          >
            <Menu className="w-4 h-4" aria-hidden="true" />
            <span>Menu</span>
          </button>
        </div>
      </nav>

      <OfflineIndicator />
    </div>
  );
};
