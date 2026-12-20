import React from 'react';
import {
  Wrench,
  LayoutDashboard,
  ClipboardList,
  ClipboardCheck,
  BookUser,
  Archive,
  Settings,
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
  FileCheck2,
  FileCode2,
  Wallet,
  BarChart3,
  ShoppingCart,
} from 'lucide-react';
import type { User } from '../firebase';
import type { UserSoundSettings } from '../erp/erpLogic';
import type { ActiveTab } from '../hooks/useErpNavigation';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';
import { PWAInstallButton, OfflineIndicator } from './PWAInstallButton';
import {
  canAccessTab,
  ERP_ROLES_METADATA,
  type ErpRole,
} from '../erp/rbac';

export interface ErpLayoutShellProps {
  activeTab: ActiveTab;
  viewTitle: string;
  currentUser: User;
  currentUserRole?: ErpRole;
  firestoreConnected: boolean;
  lastSyncTime: string;
  activeOrdersCount: number;
  historyOrdersCount: number;
  overdue24hCount: number;
  biddingCount?: number;
  biddingAlertsCount?: number;
  purchaseInvoicesCount?: number;
  pendingFiscalBillingCount?: number;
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

function getSectionLabelForTab(tab: ActiveTab): string {
  switch (tab) {
    case 'dashboard':
    case 'pdv':
    case 'orders':
    case 'history':
    case 'workshop':
      return 'Operação & Vendas';
    case 'fiscal':
    case 'finance':
    case 'reports':
    case 'bidding':
      return 'Financeiro & Licitações';
    case 'purchases':
    case 'cadastros':
    case 'catalog':
    case 'services':
    case 'form':
      return 'Estoque & Suprimentos';
    case 'settings':
    case 'events':
    case 'contract':
      return 'Sistema';
    default:
      return 'Gestão ERP';
  }
}

function getUserInitials(user: User, fallbackLabel: string): string {
  const source = (user.displayName || user.email || fallbackLabel).trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export const ErpLayoutShell: React.FC<ErpLayoutShellProps> = ({
  activeTab,
  viewTitle,
  currentUser,
  currentUserRole = 'proprietario',
  firestoreConnected,
  lastSyncTime,
  activeOrdersCount,
  historyOrdersCount,
  overdue24hCount,
  biddingCount = 0,
  biddingAlertsCount = 0,
  purchaseInvoicesCount = 0,
  pendingFiscalBillingCount = 0,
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

  const isSettingsSection =
    activeTab === 'settings' ||
    activeTab === 'events' ||
    activeTab === 'contract';

  const roleMeta = ERP_ROLES_METADATA[currentUserRole];
  const allowTab = (tab: ActiveTab) => canAccessTab(currentUserRole, tab);
  const currentSectionLabel = getSectionLabelForTab(activeTab);
  const userInitials = getUserInitials(currentUser, roleMeta.shortLabel);

  const hasFinanceGroup =
    allowTab('fiscal') ||
    allowTab('finance') ||
    allowTab('reports') ||
    allowTab('bidding');
  const hasSupplyGroup = allowTab('purchases') || allowTab('cadastros');
  const hasSystemGroup = allowTab('settings');

  const mobileDrawerRef = useAccessibleDialog<HTMLDivElement>({
    isOpen: isMobileMenuOpen,
    onClose: () => onToggleMobileMenu(false),
  });

  const navItemClass = (isActive: boolean) =>
    `group flex items-center justify-between gap-2.5 px-3 py-2 min-h-[40px] rounded-lg text-[13px] transition-colors whitespace-nowrap shrink-0 w-full text-left cursor-pointer ${
      isActive
        ? 'bg-orange-500/12 text-orange-200 ring-1 ring-inset ring-orange-500/25 font-semibold'
        : 'text-slate-300 hover:bg-slate-800/55 hover:text-white font-medium'
    }`;

  const navIconClass = (isActive: boolean) =>
    `w-4 h-4 shrink-0 transition-colors ${
      isActive ? 'text-orange-400' : 'text-slate-400 group-hover:text-slate-200'
    }`;

  const renderNavItems = (isMobileDrawer = false) => (
    <nav
      className="px-3 py-3 flex flex-col gap-4 flex-1 overflow-y-auto"
      aria-label={
        isMobileDrawer
          ? 'Menu de navegação móvel do ERP'
          : 'Navegação principal do ERP'
      }
    >
      {/* Grupo 1: Operação & Vendas */}
      <div className="space-y-1">
        <p className="px-3 pb-1 text-[11px] font-semibold tracking-wide text-slate-500">
          Operação &amp; Vendas
        </p>

        <button
          type="button"
          onClick={() => onNavigateTab('dashboard')}
          aria-current={activeTab === 'dashboard' ? 'page' : undefined}
          data-testid={
            isMobileDrawer ? 'mobile-nav-dashboard' : 'nav-dashboard'
          }
          className={navItemClass(activeTab === 'dashboard')}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <LayoutDashboard
              className={navIconClass(activeTab === 'dashboard')}
              aria-hidden="true"
            />
            <span className="truncate">Visão Geral</span>
          </span>
        </button>

        {allowTab('pdv') && (
          <button
            type="button"
            onClick={() => onNavigateTab('pdv')}
            aria-current={activeTab === 'pdv' ? 'page' : undefined}
            data-testid={isMobileDrawer ? 'mobile-nav-pdv' : 'nav-pdv'}
            className={navItemClass(activeTab === 'pdv')}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <ShoppingCart
                className={navIconClass(activeTab === 'pdv')}
                aria-hidden="true"
              />
              <span className="truncate">Balcão Rápido (PDV)</span>
            </span>
          </button>
        )}

        {allowTab('orders') && (
          <button
            type="button"
            onClick={() => onNavigateTab('orders')}
            aria-current={activeTab === 'orders' ? 'page' : undefined}
            data-testid={
              isMobileDrawer ? 'mobile-nav-orders' : 'nav-orders-unified'
            }
            className={navItemClass(activeTab === 'orders')}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <ClipboardList
                className={navIconClass(activeTab === 'orders')}
                aria-hidden="true"
              />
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
                  className="inline-flex items-center gap-0.5 text-[11px] font-mono font-bold tabular-nums text-rose-400"
                >
                  <AlertTriangle
                    className="w-3 h-3 shrink-0"
                    aria-hidden="true"
                  />
                  <span>+24h</span>
                </span>
              )}
              <span
                data-testid={
                  isMobileDrawer
                    ? 'mobile-orders-badge'
                    : 'sidebar-orders-badge'
                }
                className={`text-xs font-mono tabular-nums font-semibold ${
                  activeTab === 'orders' ? 'text-orange-300' : 'text-orange-400'
                }`}
              >
                {activeOrdersCount}
              </span>
            </span>
          </button>
        )}

        {allowTab('history') && (
          <button
            type="button"
            onClick={() => onNavigateTab('history')}
            aria-current={activeTab === 'history' ? 'page' : undefined}
            data-testid={
              isMobileDrawer ? 'mobile-nav-history' : 'nav-orders-history'
            }
            className={navItemClass(activeTab === 'history')}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Archive
                className={navIconClass(activeTab === 'history')}
                aria-hidden="true"
              />
              <span className="truncate">Concluídos &amp; Cancelados</span>
            </span>
            <span
              data-testid={
                isMobileDrawer
                  ? 'mobile-history-badge'
                  : 'sidebar-history-badge'
              }
              className={`text-xs font-mono tabular-nums shrink-0 ${
                activeTab === 'history'
                  ? 'text-orange-300 font-semibold'
                  : 'text-slate-400'
              }`}
            >
              {historyOrdersCount}
            </span>
          </button>
        )}

        {allowTab('workshop') && (
          <button
            type="button"
            onClick={() => onNavigateTab('workshop')}
            aria-current={activeTab === 'workshop' ? 'page' : undefined}
            data-testid={
              isMobileDrawer ? 'mobile-nav-workshop' : 'nav-workshop'
            }
            className={navItemClass(activeTab === 'workshop')}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <ClipboardCheck
                className={navIconClass(activeTab === 'workshop')}
                aria-hidden="true"
              />
              <span className="truncate">Ordens de Serviço (OS)</span>
            </span>
            <span
              className={`text-xs font-mono tabular-nums shrink-0 ${
                activeTab === 'workshop'
                  ? 'text-orange-300 font-semibold'
                  : 'text-sky-400'
              }`}
            >
              {openServiceOrdersCount}
            </span>
          </button>
        )}
      </div>

      {/* Grupo 2: Financeiro & Licitações */}
      {hasFinanceGroup && (
        <div className="space-y-1">
          <p className="px-3 pb-1 text-[11px] font-semibold tracking-wide text-slate-500">
            Financeiro &amp; Licitações
          </p>

          {allowTab('fiscal') && (
            <button
              type="button"
              onClick={() => onNavigateTab('fiscal')}
              aria-current={activeTab === 'fiscal' ? 'page' : undefined}
              data-testid={
                isMobileDrawer ? 'mobile-nav-fiscal' : 'nav-fiscal'
              }
              className={navItemClass(activeTab === 'fiscal')}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <FileCheck2
                  className={navIconClass(activeTab === 'fiscal')}
                  aria-hidden="true"
                />
                <span className="truncate">Central Fiscal &amp; Notas</span>
              </span>
              {pendingFiscalBillingCount > 0 && (
                <span
                  title={`${pendingFiscalBillingCount} pedido(s)/OS pendente(s) de faturamento fiscal`}
                  className={`text-xs font-mono tabular-nums shrink-0 font-semibold ${
                    activeTab === 'fiscal'
                      ? 'text-orange-300'
                      : 'text-emerald-400'
                  }`}
                >
                  {pendingFiscalBillingCount}
                </span>
              )}
            </button>
          )}

          {allowTab('finance') && (
            <button
              type="button"
              onClick={() => onNavigateTab('finance')}
              aria-current={activeTab === 'finance' ? 'page' : undefined}
              data-testid={
                isMobileDrawer ? 'mobile-nav-finance' : 'nav-finance'
              }
              className={navItemClass(activeTab === 'finance')}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Wallet
                  className={navIconClass(activeTab === 'finance')}
                  aria-hidden="true"
                />
                <span className="truncate">Financeiro &amp; Caixa</span>
              </span>
              {financialOverdueCount > 0 && (
                <span
                  title={`${financialOverdueCount} título(s) financeiro(s) vencido(s)`}
                  className="inline-flex items-center gap-0.5 text-[11px] font-mono font-bold tabular-nums shrink-0 text-rose-400"
                >
                  <AlertTriangle
                    className="w-3 h-3 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{financialOverdueCount}</span>
                </span>
              )}
            </button>
          )}

          {allowTab('reports') && (
            <button
              type="button"
              onClick={() => onNavigateTab('reports')}
              aria-current={activeTab === 'reports' ? 'page' : undefined}
              data-testid={
                isMobileDrawer ? 'mobile-nav-reports' : 'nav-reports'
              }
              className={navItemClass(activeTab === 'reports')}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <BarChart3
                  className={navIconClass(activeTab === 'reports')}
                  aria-hidden="true"
                />
                <span className="truncate">Relatórios &amp; Lucro</span>
              </span>
            </button>
          )}

          {allowTab('bidding') && (
            <button
              type="button"
              onClick={() => onNavigateTab('bidding')}
              aria-current={activeTab === 'bidding' ? 'page' : undefined}
              data-testid={
                isMobileDrawer ? 'mobile-nav-bidding' : 'nav-bidding'
              }
              className={navItemClass(activeTab === 'bidding')}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Landmark
                  className={navIconClass(activeTab === 'bidding')}
                  aria-hidden="true"
                />
                <span className="truncate">Licitações &amp; Empenhos</span>
              </span>
              <span className="inline-flex items-center gap-1.5 shrink-0">
                {biddingAlertsCount > 0 && (
                  <span
                    title={`${biddingAlertsCount} alerta(s) de certidão vencida/próxima ou prazo de entrega`}
                    className="inline-flex items-center gap-0.5 text-[11px] font-mono font-bold tabular-nums text-amber-400"
                  >
                    <AlertTriangle
                      className="w-3 h-3 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{biddingAlertsCount}</span>
                  </span>
                )}
                <span
                  className={`text-xs font-mono tabular-nums ${
                    activeTab === 'bidding'
                      ? 'text-orange-300 font-semibold'
                      : 'text-slate-400'
                  }`}
                >
                  {biddingCount}
                </span>
              </span>
            </button>
          )}
        </div>
      )}

      {/* Grupo 3: Estoque & Suprimentos */}
      {hasSupplyGroup && (
        <div className="space-y-1">
          <p className="px-3 pb-1 text-[11px] font-semibold tracking-wide text-slate-500">
            Estoque &amp; Suprimentos
          </p>

          {allowTab('purchases') && (
            <button
              type="button"
              onClick={() => onNavigateTab('purchases')}
              aria-current={activeTab === 'purchases' ? 'page' : undefined}
              data-testid={
                isMobileDrawer ? 'mobile-nav-purchases' : 'nav-purchases'
              }
              className={navItemClass(activeTab === 'purchases')}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <FileCode2
                  className={navIconClass(activeTab === 'purchases')}
                  aria-hidden="true"
                />
                <span className="truncate">Entradas XML (NF-e)</span>
              </span>
              <span
                className={`text-xs font-mono tabular-nums shrink-0 ${
                  activeTab === 'purchases'
                    ? 'text-orange-300 font-semibold'
                    : 'text-slate-400'
                }`}
              >
                {purchaseInvoicesCount}
              </span>
            </button>
          )}

          {allowTab('cadastros') && (
            <button
              type="button"
              onClick={() => onNavigateTab('cadastros')}
              aria-current={isCadastrosSection ? 'page' : undefined}
              data-testid={
                isMobileDrawer ? 'mobile-nav-cadastros' : 'nav-cadastros'
              }
              className={navItemClass(isCadastrosSection)}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <BookUser
                  className={navIconClass(isCadastrosSection)}
                  aria-hidden="true"
                />
                <span className="truncate">
                  {activeTab === 'form' && editingProductSku
                    ? `Cadastros · ${editingProductSku}`
                    : 'Cadastros'}
                </span>
              </span>
              <span
                className={`text-xs font-mono tabular-nums shrink-0 ${
                  isCadastrosSection
                    ? 'text-orange-300 font-semibold'
                    : 'text-slate-400'
                }`}
              >
                {productsCount + servicesCount + cadastrosCount}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Grupo 4: Sistema */}
      {hasSystemGroup && (
        <div className="space-y-1">
          <p className="px-3 pb-1 text-[11px] font-semibold tracking-wide text-slate-500">
            Sistema
          </p>

          <button
            type="button"
            onClick={() => onNavigateTab('settings')}
            aria-current={isSettingsSection ? 'page' : undefined}
            data-testid={
              isMobileDrawer ? 'mobile-nav-settings' : 'nav-settings-backups'
            }
            className={navItemClass(isSettingsSection)}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Settings
                className={navIconClass(isSettingsSection)}
                aria-hidden="true"
              />
              <span className="truncate">Configurações &amp; Backups</span>
            </span>
            <span className="inline-flex items-center gap-1.5 shrink-0">
              {migrationPendingCount > 0 && (
                <span
                  title={`${migrationPendingCount} registro(s) pendente(s) em Contrato & Migração (dentro de Configurações)`}
                  className="inline-flex items-center gap-0.5 text-[11px] font-mono font-bold tabular-nums text-amber-400"
                >
                  <AlertTriangle
                    className="w-3 h-3 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{migrationPendingCount}</span>
                </span>
              )}
              <span
                className={`text-xs font-mono tabular-nums ${
                  isSettingsSection
                    ? 'text-orange-300 font-semibold'
                    : 'text-slate-400'
                }`}
                title={`${cloudBackupsCount} snapshot(s) ativos na nuvem · ${eventsCount} evento(s) no log`}
              >
                {cloudBackupsCount}
              </span>
            </span>
          </button>
        </div>
      )}
    </nav>
  );

  const renderSidebarFooter = (isMobileDrawer = false) => (
    <div className="mt-auto px-3.5 py-3 border-t border-slate-800/85 bg-[#0C121E] shrink-0 space-y-2.5">
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            aria-hidden="true"
            className="w-8 h-8 rounded-lg bg-orange-500/12 border border-orange-500/25 text-orange-300 text-xs font-bold flex items-center justify-center shrink-0"
          >
            {userInitials}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <p className="text-xs font-semibold text-slate-100 truncate">
                {currentUser.displayName || roleMeta.shortLabel}
              </p>
              <span className="text-slate-600 text-[10px]" aria-hidden="true">
                &middot;
              </span>
              <span
                data-testid={
                  isMobileDrawer
                    ? 'mobile-user-role-badge'
                    : 'sidebar-user-role-badge'
                }
                className="text-[11px] font-medium text-orange-300/90 shrink-0"
              >
                {roleMeta.shortLabel}
              </span>
            </div>
            <p className="text-[11px] font-mono text-slate-400 truncate">
              {currentUser.email}
            </p>
          </div>
        </div>

        <button
          type="button"
          data-testid={isMobileDrawer ? 'mobile-signout-btn' : 'signout-btn'}
          onClick={onSignOut}
          title="Sair da conta administrativa"
          aria-label="Sair da conta administrativa"
          className="w-8 h-8 rounded-lg hover:bg-rose-950/70 border border-transparent hover:border-rose-500/35 text-slate-400 hover:text-rose-300 transition-colors inline-flex items-center justify-center shrink-0 cursor-pointer"
        >
          <LogOut className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex items-center justify-between text-[11px] text-slate-400 pt-2 border-t border-slate-800/70">
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={`w-1.5 h-1.5 rounded-full ${
              firestoreConnected ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          <span>{firestoreConnected ? 'Nuvem ativa' : 'Conectando...'}</span>
        </span>
        <span className="font-mono tabular-nums text-slate-400">
          {lastSyncTime}
        </span>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#090D16] text-slate-100 overflow-x-clip">
      <a
        href="#erp-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-orange-500 focus:text-slate-950 focus:font-bold focus:text-xs"
      >
        Pular para o conteúdo principal
      </a>

      {/* Sidebar Fixa em Desktop (>= 1024px) */}
      <aside className="hidden lg:flex lg:w-[268px] bg-[#101624] border-r border-slate-800/85 flex-col shrink-0 lg:sticky lg:top-0 lg:h-screen">
        <div className="h-16 px-4 border-b border-slate-800/85 flex items-center shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-orange-500/15 border border-orange-500/35 flex items-center justify-center text-orange-400 shrink-0">
              <Wrench className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[13px] font-bold tracking-tight text-white truncate leading-tight">
                Tem de Tudo Auto Peças
              </h1>
              <p className="text-[11px] text-slate-400 truncate leading-tight mt-0.5">
                Gestão Comercial &amp; Oficina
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
            className="relative z-10 w-[min(86vw,312px)] max-w-full bg-[#101624] border-r border-slate-800/85 h-full flex flex-col shadow-2xl"
          >
            <div className="h-16 px-4 border-b border-slate-800/85 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-orange-500/15 border border-orange-500/35 flex items-center justify-center text-orange-400 shrink-0">
                  <Wrench className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-[13px] font-bold text-white truncate leading-tight">
                    Tem de Tudo Auto Peças
                  </p>
                  <p className="text-[11px] text-slate-400 truncate leading-tight mt-0.5">
                    Gestão Comercial &amp; Oficina
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="close-mobile-menu-btn"
                onClick={() => onToggleMobileMenu(false)}
                aria-label="Fechar menu de navegação"
                className="w-10 h-10 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 flex items-center justify-center shrink-0 cursor-pointer"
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
        {/* Top Bar Limpa, Sticky e Responsiva */}
        <header className="sticky top-0 z-30 h-16 px-3 sm:px-6 bg-[#101624]/95 backdrop-blur-md border-b border-slate-800/85 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {/* Botão Menu Mobile (< lg) */}
            <button
              type="button"
              data-testid="open-mobile-menu-btn"
              onClick={() => onToggleMobileMenu(true)}
              aria-label="Abrir menu de navegação"
              aria-expanded={isMobileMenuOpen}
              className="lg:hidden w-10 h-10 rounded-lg bg-slate-800/80 hover:bg-slate-700 border border-slate-700/80 text-slate-100 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>

            {/* Controles de Histórico (Voltar / Avançar) */}
            <div
              className="inline-flex items-center rounded-lg border border-slate-800 bg-[#090D16] p-0.5 shrink-0"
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
                className="w-8 h-8 rounded-md text-slate-400 hover:text-white hover:bg-slate-800/80 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition-colors cursor-pointer"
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
                className="w-8 h-8 rounded-md text-slate-400 hover:text-white hover:bg-slate-800/80 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition-colors cursor-pointer"
              >
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-medium text-slate-500 hidden xl:inline whitespace-nowrap">
                {currentSectionLabel}
              </span>
              <span
                className="text-slate-700 hidden xl:inline"
                aria-hidden="true"
              >
                /
              </span>
              <h2
                className="text-sm sm:text-[15px] font-bold text-white tracking-tight truncate"
                data-testid="active-view-title"
              >
                {viewTitle}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Botão de Instalação do App (PWA) */}
            <PWAInstallButton />

            {/* Atalho Rápido de Som (compacto e silencioso visualmente) */}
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
              className={`w-9 h-9 rounded-lg border transition-colors inline-flex items-center justify-center shrink-0 cursor-pointer ${
                soundSettings.enabled
                  ? 'bg-[#090D16] hover:bg-slate-800/80 border-slate-800 text-emerald-400'
                  : 'bg-[#090D16] hover:bg-slate-800/80 border-slate-800 text-slate-500 hover:text-slate-300'
              }`}
            >
              {soundSettings.enabled ? (
                <Volume2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <VolumeX className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
            </button>

            {/* Atalho Compacto de Configurações */}
            {allowTab('settings') && (
              <button
                type="button"
                data-testid="open-user-settings-btn"
                onClick={() => onNavigateTab('settings')}
                aria-label="Abrir configurações e backups"
                title="Configurações & Backups"
                className={`w-9 h-9 rounded-lg border transition-colors inline-flex items-center justify-center shrink-0 cursor-pointer ${
                  isSettingsSection
                    ? 'bg-orange-500/15 border-orange-500/40 text-orange-300'
                    : 'bg-[#090D16] hover:bg-slate-800/80 border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>
            )}

            {/* Único CTA Primário da Barra Superior */}
            {(allowTab('orders') || allowTab('form')) && (
              <button
                type="button"
                data-testid="header-new-product-btn"
                onClick={
                  allowTab('orders') && onOpenQuickNewQuote
                    ? onOpenQuickNewQuote
                    : onOpenNewProduct
                }
                aria-label={
                  allowTab('orders') && onOpenQuickNewQuote
                    ? 'Registrar novo orçamento'
                    : 'Cadastrar nova peça'
                }
                className="h-9 px-3 sm:px-3.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer shadow-xs shadow-orange-500/15"
              >
                <Plus className="w-4 h-4 shrink-0 stroke-[2.25]" aria-hidden="true" />
                <span className="hidden sm:inline">
                  {allowTab('orders') && onOpenQuickNewQuote
                    ? 'Novo Orçamento'
                    : 'Nova Peça'}
                </span>
              </button>
            )}
          </div>
        </header>

        {/* Banner de Erro do Firestore com Ação de Recuperação */}
        {firestoreErrorBanner && (
          <div
            role="alert"
            data-testid="firestore-error-banner"
            className="bg-rose-950/90 border-b border-rose-500/40 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3"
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
            className="bg-emerald-950/90 border-b border-emerald-500/35 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3"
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
          className="flex-1 p-3 sm:p-6 pb-24 lg:pb-8 max-w-[1440px] w-full mx-auto min-w-0 outline-none"
        >
          {children}
        </main>
      </div>

      {/* Barra Fixa de Atalhos Rápidos no Celular */}
      <nav
        aria-label="Atalhos rápidos móveis"
        data-testid="mobile-bottom-shortcut-bar"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#090D16]/95 backdrop-blur-md border-t border-slate-800/85 px-1.5 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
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
            className="flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-[48px] rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 text-[10px] font-bold transition-colors cursor-pointer shadow-md shadow-orange-500/20"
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
