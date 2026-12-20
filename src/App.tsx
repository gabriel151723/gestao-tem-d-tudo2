/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  Suspense,
  lazy,
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from 'react';
import { Loader2 } from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  limit,
  setDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  PRIMARY_ADMIN_EMAIL,
  onIdTokenChanged,
  signInWithGoogle,
  signInWithEmailPassword,
  sendResetPasswordEmail,
  resendUserEmailVerification,
  ensureFreshVerifiedSession,
  linkOrUpdateOwnPassword,
  provisionSecondaryAdminAuthUser,
  signOutFromFirebase,
  handleFirestoreError,
  OperationType,
  type User,
} from './firebase';
import {
  createPdfEmissionEventPayload,
  type CanonicalProposalSaveOutcome,
  type QuotePdfEmissionRecord,
  type ServerConfirmedQuoteFetchOutcome,
} from './erp/quotePdfIntegrity';
import {
  PRODUCTS_STORAGE_KEY,
  DELETED_PRODUCTS_STORAGE_KEY,
  PRODUCT_CODE_COUNTER_STORAGE_KEY,
  ORDERS_STORAGE_KEY,
  EVENTS_STORAGE_KEY,
  SOLICITACOES_STORAGE_KEY,
  INITIAL_EVENTS,
  Product,
  Order,
  OrderItem,
  OrderStatus,
  CanonicalQuoteStatus,
  CANONICAL_STATUS_METADATA,
  canonicalQuoteToOrder,
  getEffectiveCanonicalStatus,
  isCanonicalActiveStatus,
  isCanonicalTerminalStatus,
  SystemEvent,
  EventCategory,
  SolicitacaoOrcamento,
  filterProducts,
  calculateDashboardMetrics,
  createSystemEvent,
  toFirestoreProductPayload,
  toFirestoreProductInternalCostPayload,
  normalizeFirestoreProduct,
  mergeProductsWithPrivateCosts,
  stripCostPriceFromProductsCache,
  normalizeFirestoreOrder,
  normalizeSolicitacaoOrcamento,
  convertSolicitacaoToOrderForPricing,
  getStockStatusFromQuantity,
  formatCurrencyBRL,
  formatQuantityBr,
  roundQuantity,
  MIN_LINE_QUANTITY,
  getLocalDateKeyYYYYMMDD,
  generateProductsCsv,
  generateOrdersCsv,
  downloadCsvFile,
  SOUND_SETTINGS_STORAGE_KEY,
  UserSoundSettings,
  DEFAULT_SOUND_SETTINGS,
  normalizeSoundSettings,
  playNotificationPing,
  MAX_EVENT_LOG_ENTRIES,
  pruneEventLog,
  REAL_ORDERS_CLEANUP_STORAGE_KEY,
  isHypotheticalOrder,
  isHypotheticalSolicitacao,
  filterOutHypotheticalOrders,
  filterOutHypotheticalSolicitacoes,
  applyBatchCategoryUpdate,
  applyBatchDeleteProducts,
  DEMO_PRODUCTS_CLEANUP_STORAGE_KEY,
  isDemoSeedProduct,
  filterOutDemoProducts,
  getOrderPendingAgeInfo,
  areOrdersDuplicateLandingPagePair,
  deduplicateAndMergeOrders,
  deduplicateOrdersForMetrics,
  getHighestSequentialProductCode,
  getNextSequentialProductCode,
  formatSequentialProductCode,
  compareProductCodes,
} from './erp/erpLogic';
import {
  buildMigrationInventory,
  detectDuplicateOrderLinks,
  generateCanonicalQuoteId,
  getHighestSequentialQuoteNumber,
  normalizeRawToCanonicalQuote,
  type CanonicalItem,
  type CanonicalQuoteRecord,
  type MigrationInventoryItem,
} from './erp/canonicalContract';
import {
  allocateNextSequentialQuoteCode,
  appendAuthDiagnosticToErrorMessage,
  createFirestoreCanonicalAdapter,
  executeCanonicalApplyBatchCommercialTerms,
  executeCanonicalCreateQuote,
  executeCanonicalProposalSave,
  executeCanonicalStatusTransition,
  executeMigrationRollback,
  executeMirrorRecovery,
  executeReversibleMigration,
  isFirestorePermissionDeniedText,
  reconcileIncomingSnapshotWithActiveDraft,
  reconcileQuoteCounterWithHighestKnown,
  type ActiveDraftState,
  type BatchCommercialTermsPayload,
  type ConcurrencyConflictInfo,
  type ProposalSaveAuthDiagnostic,
} from './erp/canonicalSyncEngine';
import {
  buildBatchIdFromBaseCode,
  buildDuplicateQuotePayload,
  formatBatchVehicleProtocol,
  formatBatchVehicleQuoteId,
  getBatchSiblingOrders,
  type QuoteBatchGroup,
} from './erp/quoteBatchEngine';
import type { ManualBatchSubmissionPayload } from './components/ManualBatchQuoteModal';
import {
  createSecuritySettingsPayload,
  normalizeSecuritySettingsDoc,
  validateNewDeletePassword,
  verifyQuoteDeletePassword,
  type SecuritySettingsDoc,
} from './erp/securitySettings';
import {
  analyzeBackupRestorePlan,
  buildErpBackupDocument,
  downloadBackupSnapshotJson,
  executeRestoreRollback,
  executeSafeRestoreWithAdapter,
  getBackupTotalRecordsCount,
  type BackupExtraModules,
  type ErpCloudBackupDocument,
  type RestoreExecutionReport,
  type RestorePreviewPlan,
  type RestoreProgressEvent,
} from './erp/backupEngine';
import {
  createFirestoreBackupRestoreAdapter,
  deleteCloudBackupSnapshot,
  hydrateCloudBackupSnapshot,
  listCloudBackupSnapshots,
  persistCloudBackupSnapshot,
  pruneExpiredCloudBackups,
} from './erp/backupFirestoreService';
import {
  useErpNavigation,
  DEFAULT_CATALOG_FILTERS,
  type ActiveTab,
} from './hooks/useErpNavigation';
import { ErpLayoutShell } from './components/ErpLayoutShell';
import { AuthGateView } from './components/AuthGateView';

const CHUNK_RELOAD_GUARD_KEY = 'tem_de_tudo_chunk_reload_at';

function isDynamicImportError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    /failed to fetch dynamically imported module/i.test(msg) ||
    /importing a module script failed/i.test(msg) ||
    /loading chunk [\w-]+ failed/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg)
  );
}

function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await factory();
    } catch (firstErr) {
      if (!isDynamicImportError(firstErr)) {
        throw firstErr;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 600));
      try {
        return await factory();
      } catch (secondErr) {
        if (typeof window !== 'undefined' && isDynamicImportError(secondErr)) {
          try {
            const lastReload = Number(
              window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) || '0'
            );
            const now = Date.now();
            if (!Number.isFinite(lastReload) || now - lastReload > 15_000) {
              window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(now));
              window.location.reload();
              return await new Promise<never>(() => {});
            }
          } catch {
            // segue para ErrorBoundary amigável
          }
        }
        throw secondErr;
      }
    }
  });
}

const DashboardView = lazyWithRetry(() =>
  import('./components/DashboardView').then((m) => ({
    default: m.DashboardView,
  }))
);
const CatalogView = lazyWithRetry(() =>
  import('./components/CatalogView').then((m) => ({ default: m.CatalogView }))
);
const OrdersView = lazyWithRetry(() =>
  import('./components/OrdersView').then((m) => ({ default: m.OrdersView }))
);
const ProductFormView = lazyWithRetry(() =>
  import('./components/ProductFormView').then((m) => ({
    default: m.ProductFormView,
  }))
);
const EventLogView = lazyWithRetry(() =>
  import('./components/EventLogView').then((m) => ({
    default: m.EventLogView,
  }))
);
const QuotePricingModal = lazyWithRetry(() =>
  import('./components/QuotePricingModal').then((m) => ({
    default: m.QuotePricingModal,
  }))
);
const ContractMigrationView = lazyWithRetry(() =>
  import('./components/ContractMigrationView').then((m) => ({
    default: m.ContractMigrationView,
  }))
);
import {
  COMPANY_PROFILE_STORAGE_KEY,
  DEFAULT_COMPANY_PROFILE,
  SERVICES_STORAGE_KEY,
  SUGGESTED_WORKSHOP_SERVICES,
  normalizeCompanyProfile,
  normalizeFirestoreService,
  normalizeServiceId,
  toFirestoreCompanyProfilePayload,
  toFirestoreServicePayload,
  type CompanyProfile,
  type NfeStatus,
  type ServiceItem,
} from './erp/serviceCatalog';
const ServicesView = lazyWithRetry(() =>
  import('./components/ServicesView').then((m) => ({
    default: m.ServicesView,
  }))
);
const CadastrosView = lazyWithRetry(() =>
  import('./components/CadastrosView').then((m) => ({
    default: m.CadastrosView,
  }))
);
const BiddingView = lazyWithRetry(() =>
  import('./components/BiddingView').then((m) => ({
    default: m.BiddingView,
  }))
);
const PurchaseXmlImportView = lazyWithRetry(() =>
  import('./components/PurchaseXmlImportView').then((m) => ({
    default: m.PurchaseXmlImportView,
  }))
);
const FinancialView = lazyWithRetry(() =>
  import('./components/FinancialView').then((m) => ({
    default: m.FinancialView,
  }))
);
const FiscalCenterView = lazyWithRetry(() =>
  import('./components/FiscalCenterView').then((m) => ({
    default: m.FiscalCenterView,
  }))
);
const ReportsView = lazyWithRetry(() =>
  import('./components/ReportsView').then((m) => ({
    default: m.ReportsView,
  }))
);
const ServiceOrdersView = lazyWithRetry(() =>
  import('./components/ServiceOrdersView').then((m) => ({
    default: m.ServiceOrdersView,
  }))
);
const CsvSpreadsheetImportModal = lazyWithRetry(() =>
  import('./components/CsvSpreadsheetImportModal').then((m) => ({
    default: m.CsvSpreadsheetImportModal,
  }))
);
const PosCashRegisterView = lazyWithRetry(() =>
  import('./components/PosCashRegisterView').then((m) => ({
    default: m.PosCashRegisterView,
  }))
);
import type { PosSaleSubmissionPayload } from './components/PosCashRegisterView';
import {
  buildFinancialEntriesFromPosSale,
  convertPosCartItemsToOrderItems,
  formatPosPaymentSummaryText,
  type PosSaleRecord,
} from './erp/posCashRegisterModule';
import {
  buildProductImportFirestoreWrites,
  CSV_ENTITY_LABELS,
  type CsvImportEntityType,
  type CsvImportExecutionResult,
  type CsvImportPlan,
} from './erp/csvSpreadsheetImporter';
import {
  FINANCIAL_ENTRIES_STORAGE_KEY,
  getTodayIsoDate,
  isFinancialEntryOverdue,
  normalizeFirestoreFinancialEntry,
  planBidFinancialSync,
  planOrderFinancialSync,
  planPurchaseInvoiceFinancialSync,
  planServiceOrderFinancialSync,
  toFirestoreFinancialEntryPayload,
  type FinancialEntry,
  type FinancialSyncPlan,
} from './erp/financialModule';
import {
  SERVICE_ORDERS_STORAGE_KEY,
  isOpenWorkshopStatus,
  normalizeFirestoreServiceOrder,
  toFirestoreServiceOrderPayload,
  type ServiceOrderRecord,
  type ServiceOrderStatus,
} from './erp/serviceOrderModule';
import {
  findLinkedOrderById,
  planLinkedBidsSyncFromOrderStatus,
  planLinkedOrderTransitionFromBidStatus,
  planLinkedOrderTransitionFromServiceOrderStatus,
  planLinkedServiceOrdersSyncFromOrderStatus,
} from './erp/crossModuleStatusSync';
import type {
  ConfirmPurchaseXmlPayload,
  ConfirmPurchaseXmlResult,
} from './components/PurchaseXmlImportView';
import {
  PURCHASE_INVOICES_STORAGE_KEY,
  SUPPLIER_PRODUCT_LINKS_STORAGE_KEY,
  buildPurchaseInvoiceDocId,
  buildSupplierProductLinkId,
  computeEffectiveUnitCost,
  computeStockUnitsAdded,
  normalizeFirestorePurchaseInvoice,
  normalizeFirestoreSupplierProductLink,
  planPurchaseInvoiceStockReversal,
  toFirestorePurchaseInvoicePayload,
  toFirestoreSupplierProductLinkPayload,
  type PurchaseInvoiceItemRecord,
  type PurchaseInvoiceRecord,
  type SupplierProductLink,
} from './erp/nfeXmlImporter';
import {
  CERTIFICATES_STORAGE_KEY,
  PUBLIC_BIDS_STORAGE_KEY,
  SUGGESTED_CERTIFICATES,
  isTerminalBidStatus,
  normalizeFirestoreCertificate,
  normalizeFirestorePublicBid,
  toFirestoreCertificatePayload,
  toFirestorePublicBidPayload,
  type BidStatus,
  type CompanyCertificateItem,
  type PublicBidItem,
} from './erp/biddingModule';
import {
  BROWSER_NOTIFICATION_SETTINGS_STORAGE_KEY,
  DEFAULT_BROWSER_NOTIFICATION_SETTINGS,
  dispatchBiddingAndCertificateNotifications,
  evaluateBiddingAndCertificateAlerts,
  normalizeBrowserNotificationSettings,
  showIncomingQuoteBrowserNotification,
  type BrowserNotificationSettings,
} from './erp/browserNotifications';
import {
  OPERATION_NATURES_STORAGE_KEY,
  SELLERS_STORAGE_KEY,
  SUGGESTED_OPERATION_NATURES,
  formatCfopInput,
  inferOperationDirectionFromCfop,
  normalizeFirestoreOperationNature,
  normalizeFirestoreSeller,
  normalizeRegistrationDocId,
  suggestProductSaleFiscalDefaults,
  toFirestoreOperationNaturePayload,
  toFirestoreSellerPayload,
  type OperationNatureItem,
  type OperationNatureType,
  type SellerItem,
} from './erp/auxiliaryRegistrations';
import {
  CUSTOMERS_STORAGE_KEY,
  SUPPLIERS_STORAGE_KEY,
  buildCustomerDraftFromQuoteInput,
  findMatchingCustomer,
  normalizeFirestoreCustomer,
  normalizeFirestoreSupplier,
  toFirestoreCustomerPayload,
  toFirestoreSupplierPayload,
  type CustomerItem,
  type CustomerType,
  type SupplierItem,
} from './erp/customerSupplierRegistrations';
const SettingsBackupsView = lazy(() =>
  import('./components/SettingsBackupsView').then((m) => ({
    default: m.SettingsBackupsView,
  }))
);
import {
  ADMINS_COLLECTION,
  authorizeAdminInFirestore,
  isPrimaryAdminEmail,
  listAuthorizedAdmins,
  revokeAdminInFirestore,
  translateFirebaseAuthError,
  updateAdminRoleInFirestore,
  validateAdminRegistrationInput,
  verifyUserAdminAuthorization,
  type AdminUserRecord,
} from './erp/adminAccessService';
import {
  ERP_ROLES_METADATA,
  canAccessFinance,
  canAccessTab,
  canEditInternalCosts,
  canManageBackups,
  canManageUsers,
  canViewAuditLogs,
  canViewInternalCosts,
  getAllowedFirestoreSubscriptions,
  getCadastrosPermissions,
  getDefaultTabForRole,
  shouldSyncAdminUserToSellers,
  type ErpRole,
} from './erp/rbac';
import {
  auditLogRecordToSystemEvent,
  subscribeImmutableAuditLogs,
  writeImmutableAuditLog,
  type AuditOperation,
} from './erp/auditLogService';
import type { EnrichedAuditEvent } from './components/EventLogView';
import { buildFiscalBillingQueue } from './erp/fiscalBillingCenter';
import { loadFiscalHistory } from './erp/fiscalApiClient';

export default function App() {
  const {
    activeTab,
    canGoBack,
    canGoForward,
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
  } = useErpNavigation();

  const [authReady, setAuthReady] = useState<boolean>(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authAccessState, setAuthAccessState] = useState<
    'signed_out' | 'verifying' | 'authorized' | 'unverified_email' | 'unauthorized'
  >('signed_out');
  const [isPrimaryAdmin, setIsPrimaryAdmin] = useState<boolean>(false);
  const [currentUserRole, setCurrentUserRole] = useState<ErpRole>('vendedor');
  const [cloudAuditEvents, setCloudAuditEvents] = useState<EnrichedAuditEvent[]>(
    []
  );
  const [cloudAuditConnected, setCloudAuditConnected] =
    useState<boolean>(false);
  const currentUserRef = useRef<User | null>(null);
  const currentUserRoleRef = useRef<ErpRole>('vendedor');
  const authAccessStateRef = useRef<
    'signed_out' | 'verifying' | 'authorized' | 'unverified_email' | 'unauthorized'
  >('signed_out');
  const [rememberDevice, setRememberDevice] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tem_de_tudo_remember_device') !== 'false';
    } catch {
      return true;
    }
  });
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSuccessMessage, setAuthSuccessMessage] = useState<string | null>(null);
  const [adminsList, setAdminsList] = useState<AdminUserRecord[]>([]);
  const [isLoadingAdmins, setIsLoadingAdmins] = useState<boolean>(false);
  const [adminsError, setAdminsError] = useState<string | null>(null);
  const [securitySettingsDoc, setSecuritySettingsDoc] =
    useState<SecuritySettingsDoc | null>(null);
  const [isUpdatingAuthCredential, setIsUpdatingAuthCredential] =
    useState<boolean>(false);
  const lastAuthIdentityKeyRef = useRef<string>('');
  const isAuthActionInFlightRef = useRef<boolean>(false);
  const [firestoreConnected, setFirestoreConnected] = useState<boolean>(false);
  const [firestoreErrorBanner, setFirestoreErrorBanner] = useState<
    string | null
  >(null);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    currentUserRoleRef.current = currentUserRole;
  }, [currentUserRole]);

  useEffect(() => {
    authAccessStateRef.current = authAccessState;
  }, [authAccessState]);

  useEffect(() => {
    if (authAccessState !== 'authorized') return;
    if (!canAccessTab(currentUserRole, activeTab)) {
      navigateToTab(getDefaultTabForRole(currentUserRole));
    }
  }, [authAccessState, currentUserRole, activeTab, navigateToTab]);

  const handleChangeRememberDevice = (next: boolean) => {
    setRememberDevice(next);
    try {
      localStorage.setItem('tem_de_tudo_remember_device', String(next));
    } catch {
      // Ignore storage error
    }
  };

  const evaluateUserAuthorization = useCallback(
    async (user: User, forceTokenRefresh: boolean = false) => {
      setAuthAccessState('verifying');
      try {
        const session = await ensureFreshVerifiedSession(
          user,
          forceTokenRefresh
        );
        const activeUser = session.user;
        lastAuthIdentityKeyRef.current = `${activeUser.uid}|${
          session.tokenEmailVerified ? '1' : '0'
        }`;
        setCurrentUser(activeUser);

        const check = await verifyUserAdminAuthorization(
          db,
          activeUser,
          session.tokenEmailVerified
        );
        const resolvedRole: ErpRole =
          check.role ||
          (check.isPrimaryAdmin ? 'proprietario' : 'vendedor');
        setIsPrimaryAdmin(check.isPrimaryAdmin);
        setCurrentUserRole(resolvedRole);
        setAuthAccessState(check.status);
        return {
          status: check.status,
          tokenEmailVerified: session.tokenEmailVerified,
          user: activeUser,
        };
      } catch (error) {
        console.error('Erro ao verificar autorização administrativa:', error);
        const fallbackVerified = Boolean(user.emailVerified);
        if (isPrimaryAdminEmail(user.email) && fallbackVerified) {
          setIsPrimaryAdmin(true);
          setCurrentUserRole('proprietario');
          setAuthAccessState('authorized');
          return {
            status: 'authorized' as const,
            tokenEmailVerified: true,
            user,
          };
        } else {
          setIsPrimaryAdmin(false);
          setCurrentUserRole('vendedor');
          const nextStatus =
            isPrimaryAdminEmail(user.email) && !fallbackVerified
              ? ('unverified_email' as const)
              : ('unauthorized' as const);
          setAuthAccessState(nextStatus);
          return {
            status: nextStatus,
            tokenEmailVerified: fallbackVerified,
            user,
          };
        }
      }
    },
    []
  );

  useEffect(() => {
    const unsubscribeAuth = onIdTokenChanged(auth, (user) => {
      if (isAuthActionInFlightRef.current) {
        return;
      }
      setCurrentUser(user);
      setAuthReady(true);
      const nextKey = user
        ? `${user.uid}|${user.emailVerified ? '1' : '0'}`
        : 'signed_out';
      if (nextKey === lastAuthIdentityKeyRef.current) {
        return;
      }
      lastAuthIdentityKeyRef.current = nextKey;

      if (!user) {
        setAuthAccessState('signed_out');
        setIsPrimaryAdmin(false);
        setCurrentUserRole('vendedor');
        setAdminsList([]);
        setCloudAuditEvents([]);
        setCloudAuditConnected(false);
        setPrivateProductCosts({});
        setSecuritySettingsDoc(null);
        setFirestoreConnected(false);
        setFirestoreErrorBanner(null);
      } else {
        setFirestoreErrorBanner(null);
        void evaluateUserAuthorization(user, false);
      }
    });
    return () => unsubscribeAuth();
  }, [evaluateUserAuthorization]);

  const handleEmailPasswordSignIn = async (
    emailInput: string,
    passwordInput: string
  ) => {
    setAuthLoading(true);
    setAuthError(null);
    setAuthSuccessMessage(null);
    isAuthActionInFlightRef.current = true;
    try {
      const cred = await signInWithEmailPassword(
        emailInput,
        passwordInput,
        rememberDevice
      );
      setFirestoreErrorBanner(null);
      await evaluateUserAuthorization(cred.user, true);
    } catch (error) {
      setAuthError(translateFirebaseAuthError(error));
    } finally {
      isAuthActionInFlightRef.current = false;
      setAuthLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    setAuthSuccessMessage(null);
    isAuthActionInFlightRef.current = true;
    try {
      const cred = await signInWithGoogle(rememberDevice);
      setFirestoreErrorBanner(null);
      await evaluateUserAuthorization(cred.user, true);
    } catch (error) {
      setAuthError(translateFirebaseAuthError(error));
    } finally {
      isAuthActionInFlightRef.current = false;
      setAuthLoading(false);
    }
  };

  const handleSendPasswordReset = async (emailInput: string): Promise<boolean> => {
    const cleanEmail = emailInput.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setAuthError('Informe um e-mail válido para receber o link de recuperação.');
      return false;
    }
    setAuthLoading(true);
    setAuthError(null);
    setAuthSuccessMessage(null);
    try {
      await sendResetPasswordEmail(cleanEmail);
      setAuthSuccessMessage(
        `Link de redefinição enviado para ${cleanEmail}. Verifique sua caixa de entrada e spam.`
      );
      return true;
    } catch (error) {
      setAuthError(translateFirebaseAuthError(error));
      return false;
    } finally {
      setAuthLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (!currentUser) return;
    setAuthLoading(true);
    setAuthError(null);
    setAuthSuccessMessage(null);
    try {
      await resendUserEmailVerification(currentUser);
      setAuthSuccessMessage(
        `Novo link de confirmação enviado para ${currentUser.email}. Confira sua caixa de entrada e spam.`
      );
    } catch (error) {
      setAuthError(translateFirebaseAuthError(error));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleRefreshAuthorization = async () => {
    if (!currentUser) return;
    setAuthLoading(true);
    setAuthError(null);
    setAuthSuccessMessage(null);
    isAuthActionInFlightRef.current = true;
    try {
      setFirestoreErrorBanner(null);
      const result = await evaluateUserAuthorization(currentUser, true);
      if (result.status === 'unverified_email') {
        setAuthError(
          'Seu e-mail ainda consta como não verificado no token de acesso. Clique no link enviado ao seu e-mail (ou use "Confirmar agora com Google") e tente novamente.'
        );
      }
    } catch (error) {
      setAuthError(translateFirebaseAuthError(error));
    } finally {
      isAuthActionInFlightRef.current = false;
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutFromFirebase();
      setCurrentUserRole('vendedor');
      setPrivateProductCosts({});
      setCloudAuditEvents([]);
      setCloudAuditConnected(false);
      setFirestoreConnected(false);
      setFirestoreErrorBanner(null);
      setAuthError(null);
      setAuthSuccessMessage(null);
    } catch (error) {
      console.error('Erro ao sair:', error);
    }
  };

  // Cache local apenas para leitura rápida inicial (sempre sem costPrice); fonte oficial é sempre o Firestore
  const [rawProducts, setRawProducts] = useState<Product[]>(() => {
    try {
      const saved = localStorage.getItem(PRODUCTS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const realProducts = stripCostPriceFromProductsCache(
            filterOutDemoProducts(parsed)
          );
          if (realProducts.length !== parsed.length) {
            localStorage.setItem(
              PRODUCTS_STORAGE_KEY,
              JSON.stringify(realProducts)
            );
          }
          localStorage.setItem(DEMO_PRODUCTS_CLEANUP_STORAGE_KEY, 'done');
          return realProducts;
        }
      }
      localStorage.setItem(PRODUCTS_STORAGE_KEY, JSON.stringify([]));
      localStorage.setItem(DEMO_PRODUCTS_CLEANUP_STORAGE_KEY, 'done');
      return [];
    } catch {
      return [];
    }
  });

  // Custos internos de compra mantidos exclusivamente na coleção privada `product_internal_costs` (somente admin)
  const [privateProductCosts, setPrivateProductCosts] = useState<
    Record<string, number>
  >({});

  // Hidrata `costPrice` EXCLUSIVAMENTE a partir da coleção privada `product_internal_costs`
  // e somente para cargos com permissão RBAC de leitura de custos internos.
  const products = useMemo<Product[]>(
    () =>
      mergeProductsWithPrivateCosts(
        rawProducts,
        canViewInternalCosts(currentUserRole) ? privateProductCosts : {}
      ),
    [rawProducts, privateProductCosts, currentUserRole]
  );

  const [productCodeLastNumber, setProductCodeLastNumber] = useState<number>(
    () => {
      try {
        const rawCounter = localStorage.getItem(
          PRODUCT_CODE_COUNTER_STORAGE_KEY
        );
        const parsedCounter = rawCounter ? Number.parseInt(rawCounter, 10) : 0;
        const safeCounter =
          Number.isFinite(parsedCounter) && parsedCounter > 0
            ? parsedCounter
            : 0;
        return getHighestSequentialProductCode(rawProducts, safeCounter);
      } catch {
        return getHighestSequentialProductCode(rawProducts, 0);
      }
    }
  );

  const [orders, setOrders] = useState<Order[]>(() => {
    try {
      const cleanupDone = localStorage.getItem(REAL_ORDERS_CLEANUP_STORAGE_KEY);
      if (!cleanupDone) {
        localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify([]));
        return [];
      }
      const saved = localStorage.getItem(ORDERS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const realOrders = filterOutHypotheticalOrders(parsed);
          const cotOrders = realOrders.filter(
            (o) =>
              Boolean(o.solicitacaoId) ||
              o.id.startsWith('ord-from-') ||
              o.protocol.toUpperCase().startsWith('#COT')
          );
          const pedOrders = realOrders.filter(
            (o) =>
              !o.solicitacaoId &&
              !o.id.startsWith('ord-from-') &&
              !o.protocol.toUpperCase().startsWith('#COT')
          );
          return deduplicateAndMergeOrders(cotOrders, pedOrders, []);
        }
      }
      return [];
    } catch {
      return [];
    }
  });

  const [solicitacoes, setSolicitacoes] = useState<SolicitacaoOrcamento[]>(
    () => {
      try {
        const cleanupDone = localStorage.getItem(
          REAL_ORDERS_CLEANUP_STORAGE_KEY
        );
        if (!cleanupDone) {
          localStorage.setItem(SOLICITACOES_STORAGE_KEY, JSON.stringify([]));
          localStorage.setItem(REAL_ORDERS_CLEANUP_STORAGE_KEY, 'done');
          return [];
        }
        const saved = localStorage.getItem(SOLICITACOES_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            return filterOutHypotheticalSolicitacoes(parsed);
          }
        }
        return [];
      } catch {
        return [];
      }
    }
  );

  const [events, setEvents] = useState<SystemEvent[]>(() => {
    try {
      const saved = localStorage.getItem(EVENTS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const { prunedEvents } = pruneEventLog(parsed, MAX_EVENT_LOG_ENTRIES);
          return prunedEvents.length > 0 ? prunedEvents : INITIAL_EVENTS;
        }
      }
      return INITIAL_EVENTS;
    } catch {
      return INITIAL_EVENTS;
    }
  });

  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isSavingProduct, setIsSavingProduct] = useState<boolean>(false);
  const [productSaveError, setProductSaveError] = useState<string | null>(null);

  const [services, setServices] = useState<ServiceItem[]>(() => {
    try {
      const saved = localStorage.getItem(SERVICES_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
      return [];
    } catch {
      return [];
    }
  });

  const [customers, setCustomers] = useState<CustomerItem[]>(() => {
    try {
      const saved = localStorage.getItem(CUSTOMERS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
      return [];
    } catch {
      return [];
    }
  });

  const [suppliers, setSuppliers] = useState<SupplierItem[]>(() => {
    try {
      const saved = localStorage.getItem(SUPPLIERS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
      return [];
    } catch {
      return [];
    }
  });

  const [sellers, setSellers] = useState<SellerItem[]>(() => {
    try {
      const saved = localStorage.getItem(SELLERS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
      return [];
    } catch {
      return [];
    }
  });

  const [operationNatures, setOperationNatures] = useState<
    OperationNatureItem[]
  >(() => {
    try {
      const saved = localStorage.getItem(OPERATION_NATURES_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
      return [];
    } catch {
      return [];
    }
  });

  const [publicBids, setPublicBids] = useState<PublicBidItem[]>(() => {
    try {
      const saved = localStorage.getItem(PUBLIC_BIDS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
      return [];
    } catch {
      return [];
    }
  });

  const [purchaseInvoices, setPurchaseInvoices] = useState<
    PurchaseInvoiceRecord[]
  >(() => {
    try {
      const saved = localStorage.getItem(PURCHASE_INVOICES_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
      return [];
    } catch {
      return [];
    }
  });

  const [supplierLinks, setSupplierLinks] = useState<SupplierProductLink[]>(
    () => {
      try {
        const saved = localStorage.getItem(SUPPLIER_PRODUCT_LINKS_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) return parsed;
        }
        return [];
      } catch {
        return [];
      }
    }
  );

  const [financialEntries, setFinancialEntries] = useState<FinancialEntry[]>(
    () => {
      try {
        const saved = localStorage.getItem(FINANCIAL_ENTRIES_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) return parsed;
        }
        return [];
      } catch {
        return [];
      }
    }
  );
  const latestFinancialEntriesRef = useRef<FinancialEntry[]>(financialEntries);
  useEffect(() => {
    latestFinancialEntriesRef.current = financialEntries;
  }, [financialEntries]);

  const [serviceOrders, setServiceOrders] = useState<ServiceOrderRecord[]>(
    () => {
      try {
        const saved = localStorage.getItem(SERVICE_ORDERS_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) return parsed;
        }
        return [];
      } catch {
        return [];
      }
    }
  );

  const [certificates, setCertificates] = useState<CompanyCertificateItem[]>(
    () => {
      try {
        const saved = localStorage.getItem(CERTIFICATES_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) return parsed;
        }
        return [];
      } catch {
        return [];
      }
    }
  );

  const [companyProfile, setCompanyProfile] = useState<CompanyProfile>(() => {
    try {
      const saved = localStorage.getItem(COMPANY_PROFILE_STORAGE_KEY);
      if (saved) {
        return normalizeCompanyProfile(JSON.parse(saved));
      }
      return DEFAULT_COMPANY_PROFILE;
    } catch {
      return DEFAULT_COMPANY_PROFILE;
    }
  });

  const [activeQuoteOrder, setActiveQuoteOrder] = useState<Order | null>(null);
  const [csvImportModal, setCsvImportModal] = useState<{
    open: boolean;
    entityType: CsvImportEntityType;
  }>({ open: false, entityType: 'products' });
  const [quickNewQuoteNonce, setQuickNewQuoteNonce] = useState<number>(0);
  const [dossierTargetPlate, setDossierTargetPlate] = useState<string | null>(
    null
  );
  const [manualQuotePrefillPlate, setManualQuotePrefillPlate] = useState<
    string | null
  >(null);
  const [incomingOrderAlert, setIncomingOrderAlert] = useState<{
    visible: boolean;
    protocol: string;
    customerName: string;
  }>({ visible: false, protocol: '', customerName: '' });
  const [lastSyncTime, setLastSyncTime] = useState<string>(() =>
    new Date().toLocaleTimeString('pt-BR')
  );

  const [soundSettings, setSoundSettings] = useState<UserSoundSettings>(() => {
    try {
      const saved = localStorage.getItem(SOUND_SETTINGS_STORAGE_KEY);
      if (saved) {
        return normalizeSoundSettings(JSON.parse(saved));
      }
      return DEFAULT_SOUND_SETTINGS;
    } catch {
      return DEFAULT_SOUND_SETTINGS;
    }
  });

  const soundSettingsRef = useRef<UserSoundSettings>(soundSettings);
  useEffect(() => {
    soundSettingsRef.current = soundSettings;
  }, [soundSettings]);

  const handleUpdateSoundSettings = (next: UserSoundSettings) => {
    const normalized = normalizeSoundSettings(next);
    setSoundSettings(normalized);
    soundSettingsRef.current = normalized;
    try {
      localStorage.setItem(
        SOUND_SETTINGS_STORAGE_KEY,
        JSON.stringify(normalized)
      );
    } catch {
      // Ignore storage quota
    }
  };

  const [browserNotificationSettings, setBrowserNotificationSettings] =
    useState<BrowserNotificationSettings>(() => {
      try {
        const saved = localStorage.getItem(
          BROWSER_NOTIFICATION_SETTINGS_STORAGE_KEY
        );
        if (saved) {
          return normalizeBrowserNotificationSettings(JSON.parse(saved));
        }
        return DEFAULT_BROWSER_NOTIFICATION_SETTINGS;
      } catch {
        return DEFAULT_BROWSER_NOTIFICATION_SETTINGS;
      }
    });

  const browserNotificationSettingsRef = useRef<BrowserNotificationSettings>(
    browserNotificationSettings
  );
  useEffect(() => {
    browserNotificationSettingsRef.current = browserNotificationSettings;
  }, [browserNotificationSettings]);

  const handleUpdateBrowserNotificationSettings = (
    next: BrowserNotificationSettings
  ) => {
    const normalized = normalizeBrowserNotificationSettings(next);
    setBrowserNotificationSettings(normalized);
    browserNotificationSettingsRef.current = normalized;
    try {
      localStorage.setItem(
        BROWSER_NOTIFICATION_SETTINGS_STORAGE_KEY,
        JSON.stringify(normalized)
      );
    } catch {
      // Ignore storage quota
    }
  };

  const triggerIncomingQuoteAlert = (params: {
    protocol: string;
    customerName: string;
    vehicleInfo?: string;
    partSummary?: string;
    origin?: string;
  }) => {
    setIncomingOrderAlert({
      visible: true,
      protocol: params.protocol,
      customerName: params.customerName,
    });
    playNotificationPing(soundSettingsRef.current);
    void showIncomingQuoteBrowserNotification(
      {
        protocol: params.protocol,
        customerName: params.customerName,
        vehicleInfo: params.vehicleInfo,
        partSummary: params.partSummary,
        origin: params.origin,
      },
      browserNotificationSettingsRef.current,
      {
        onClick: () => {
          navigateToTab('orders');
          setIncomingOrderAlert((prev) => ({ ...prev, visible: false }));
        },
      }
    );
  };

  const [rawSolicitacoesDocs, setRawSolicitacoesDocs] = useState<
    Array<{ docId: string; raw: Record<string, unknown> }>
  >([]);
  const [rawOrdersDocs, setRawOrdersDocs] = useState<
    Array<{ docId: string; raw: Record<string, unknown> }>
  >([]);
  const [activeQuoteConflict, setActiveQuoteConflict] =
    useState<ConcurrencyConflictInfo | null>(null);
  const [quoteReloadNonce, setQuoteReloadNonce] = useState<number>(0);
  const [isSavingProposal, setIsSavingProposal] = useState<boolean>(false);
  const [proposalSaveError, setProposalSaveError] = useState<string | null>(
    null
  );
  const [ordersOperationFeedback, setOrdersOperationFeedback] = useState<{
    type: 'success' | 'error' | 'conflict';
    message: string;
  } | null>(null);
  const [migrationBusyDocId, setMigrationBusyDocId] = useState<string | null>(
    null
  );
  const [migrationFeedback, setMigrationFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  // Estado dos Backups Corporativos em Nuvem (`erp_backups`, retenção 14 dias)
  const [cloudSnapshots, setCloudSnapshots] = useState<
    ErpCloudBackupDocument[]
  >([]);
  const [isLoadingSnapshots, setIsLoadingSnapshots] = useState<boolean>(false);
  const [snapshotsError, setSnapshotsError] = useState<string | null>(null);

  const canonicalAdapter = useMemo(
    () => createFirestoreCanonicalAdapter(db),
    []
  );
  const backupRestoreAdapter = useMemo(
    () => createFirestoreBackupRestoreAdapter(db, () => currentUser?.uid || ''),
    [currentUser?.uid]
  );

  const currentBackupModules = useMemo<BackupExtraModules>(
    () => ({
      customers,
      suppliers,
      services,
      sellers,
      operationNatures,
      companyProfile,
      serviceOrders,
      publicBids,
      certificates,
      financialEntries,
      purchaseInvoices,
      supplierProductLinks: supplierLinks,
    }),
    [
      customers,
      suppliers,
      services,
      sellers,
      operationNatures,
      companyProfile,
      serviceOrders,
      publicBids,
      certificates,
      financialEntries,
      purchaseInvoices,
      supplierLinks,
    ]
  );

  const migrationInventory = useMemo(
    () => buildMigrationInventory(rawSolicitacoesDocs, rawOrdersDocs),
    [rawSolicitacoesDocs, rawOrdersDocs]
  );

  const activeDraftRef = useRef<ActiveDraftState | null>(null);
  const knownFirestoreOrderIdsRef = useRef<Set<string>>(new Set());
  const initialOrdersLoadedRef = useRef<boolean>(false);
  const knownSolicitacaoIdsRef = useRef<Set<string>>(new Set());
  const initialSolicitacoesLoadedRef = useRef<boolean>(false);
  const initialProductsLoadedRef = useRef<boolean>(false);
  const lastSyncedQuoteCounterRef = useRef<number>(-1);
  const cloudSnapshotsLoadedRef = useRef<boolean>(false);
  const dailyBackupAttemptedRef = useRef<boolean>(false);
  const latestFirestoreOrdersRef = useRef<Order[]>([]);
  const latestRawOrdersRef = useRef<
    Array<{ docId: string; raw: Record<string, unknown> }>
  >([]);
  const latestSolicitacoesRef = useRef<SolicitacaoOrcamento[]>(solicitacoes);
  const deletedProductIdsRef = useRef<Set<string>>(
    (() => {
      try {
        const raw = localStorage.getItem(DELETED_PRODUCTS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            return new Set<string>(parsed.map(String));
          }
        }
      } catch {
        // Ignore
      }
      return new Set<string>();
    })()
  );

  const reportFirestoreError = useCallback(
    (
      error: unknown,
      operationType: OperationType,
      path: string | null
    ): string => {
      let friendly = `Erro de sincronização com o Firestore (${operationType} em ${path || 'banco'}).`;
      try {
        handleFirestoreError(error, operationType, path);
      } catch (wrappedError) {
        const rawMsg =
          wrappedError instanceof Error
            ? wrappedError.message
            : String(wrappedError);
        try {
          const parsed = JSON.parse(rawMsg) as { error?: string };
          const errText = String(parsed.error || '');
          const lower = errText.toLowerCase();
          if (
            lower.includes('quota exceeded') ||
            lower.includes('resource-exhausted')
          ) {
            friendly =
              'Limite gratuito diário do Firestore atingido. Aguarde a renovação da cota para persistir novas alterações.';
          } else if (
            lower.includes('permission-denied') ||
            lower.includes('insufficient permissions')
          ) {
            friendly = `Permissão negada no Firestore ao executar "${operationType}" em "${path || 'coleção'}".`;
          } else if (errText) {
            friendly = `Erro no Firestore (${operationType} em ${path || 'coleção'}): ${errText}`;
          }
        } catch {
          // Keep fallback message
        }
        setFirestoreErrorBanner(friendly);
      }
      return friendly;
    },
    []
  );

  const appendEvent = useCallback(
    (params: {
      category: EventCategory;
      action: string;
      description: string;
      reference?: string;
      delta?: string;
      operation?: AuditOperation | string;
      entity?: string;
      recordId?: string;
      previousValue?: unknown;
      newValue?: unknown;
      reason?: string;
    }) => {
      const newEvt = createSystemEvent(params);
      setEvents((prev) => {
        const { prunedEvents } = pruneEventLog(
          [newEvt, ...prev],
          MAX_EVENT_LOG_ENTRIES
        );
        try {
          localStorage.setItem(
            EVENTS_STORAGE_KEY,
            JSON.stringify(prunedEvents)
          );
        } catch {
          // Ignore storage quota
        }
        return prunedEvents;
      });

      const actorUser = currentUserRef.current;
      const actorRole = currentUserRoleRef.current;
      if (actorUser && authAccessStateRef.current === 'authorized') {
        const inferredEntity =
          params.entity ||
          (params.category === 'Produtos'
            ? 'products'
            : params.category === 'Estoque'
              ? 'stock'
              : params.category === 'Orçamentos'
                ? 'solicitacoes_orcamento'
                : 'system');
        const inferredOperation =
          params.operation ||
          params.action
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 64) ||
          'system_event';

        void writeImmutableAuditLog(db, {
          actorUid: actorUser.uid,
          actorEmail: actorUser.email || 'usuario@temdetudo.local',
          actorRole,
          category: params.category,
          operation: inferredOperation,
          entity: inferredEntity,
          recordId: params.recordId || params.reference || newEvt.id,
          action: params.action,
          description: params.description,
          ...(params.previousValue !== undefined
            ? { previousValue: params.previousValue }
            : {}),
          ...(params.newValue !== undefined
            ? { newValue: params.newValue }
            : {}),
          ...(params.reason ? { reason: params.reason } : {}),
          ...(params.reference ? { reference: params.reference } : {}),
          ...(params.delta ? { delta: params.delta } : {}),
        }).catch((auditErr) => {
          console.warn(
            'Aviso: falha ao gravar trilha imutável em /audit_logs:',
            auditErr
          );
        });
      }
    },
    []
  );

  const handlePruneEvents = (): number => {
    let removedTotal = 0;
    setEvents((prev) => {
      const { prunedEvents, removedCount } = pruneEventLog(
        prev,
        MAX_EVENT_LOG_ENTRIES
      );
      removedTotal = removedCount;
      try {
        localStorage.setItem(EVENTS_STORAGE_KEY, JSON.stringify(prunedEvents));
      } catch {
        // Ignore storage quota
      }
      return prunedEvents;
    });
    return removedTotal;
  };

  const persistProductCodeCounter = async (
    nextLastCode: number,
    syncToFirestore: boolean
  ) => {
    const safeNext = Math.max(0, Math.floor(Number(nextLastCode) || 0));
    let resolvedHighWater = safeNext;
    setProductCodeLastNumber((prev) => {
      resolvedHighWater = Math.max(prev, safeNext);
      try {
        localStorage.setItem(
          PRODUCT_CODE_COUNTER_STORAGE_KEY,
          String(resolvedHighWater)
        );
      } catch {
        // Ignore storage quota
      }
      return resolvedHighWater;
    });

    if (syncToFirestore && currentUser && resolvedHighWater > 0) {
      try {
        await setDoc(doc(db, 'erp_metadata', 'product_counter'), {
          lastCode: resolvedHighWater,
          updatedAt: new Date().toISOString(),
        });
      } catch (error) {
        reportFirestoreError(
          error,
          OperationType.WRITE,
          'erp_metadata/product_counter'
        );
      }
    }
  };

  // ===========================================================================
  // BACKUPS CORPORATIVOS INDEPENDENTES DO DISPOSITIVO (FIRESTORE `erp_backups`)
  // ===========================================================================
  const getBackupActor = useCallback(
    () => ({
      uid: currentUser?.uid || 'admin',
      email: currentUser?.email || 'admin@temdetudo.local',
    }),
    [currentUser]
  );

  const refreshAuthorizedAdmins = useCallback(async () => {
    if (
      !currentUser ||
      authAccessState !== 'authorized' ||
      !canManageUsers(currentUserRole) ||
      isUpdatingAuthCredential
    ) {
      setAdminsList([]);
      return;
    }
    setIsLoadingAdmins(true);
    setAdminsError(null);
    try {
      const list = await listAuthorizedAdmins(db);
      setAdminsList(list);
    } catch (error) {
      const msg = reportFirestoreError(
        error,
        OperationType.LIST,
        'admins'
      );
      setAdminsError(msg);
    } finally {
      setIsLoadingAdmins(false);
    }
  }, [
    currentUser,
    authAccessState,
    currentUserRole,
    isUpdatingAuthCredential,
    reportFirestoreError,
  ]);

  useEffect(() => {
    if (
      !authReady ||
      !currentUser ||
      authAccessState !== 'authorized' ||
      !canManageUsers(currentUserRole) ||
      isUpdatingAuthCredential
    ) {
      setAdminsList([]);
      return;
    }
    if (activeTab === 'settings') {
      void refreshAuthorizedAdmins();
    }
  }, [
    authReady,
    currentUser,
    authAccessState,
    currentUserRole,
    isUpdatingAuthCredential,
    activeTab,
    refreshAuthorizedAdmins,
  ]);

  const handleSaveOwnPassword = async (
    newPassword: string
  ): Promise<{ ok: boolean; message: string }> => {
    if (!currentUser) {
      return { ok: false, message: 'Sessão não encontrada.' };
    }
    setIsUpdatingAuthCredential(true);
    isAuthActionInFlightRef.current = true;
    try {
      // Desconecta listeners ativos antes de vincular credencial de senha para evitar
      // erro de permissão transitório caso o Firebase redefina email_verified no token.
      await new Promise((resolve) => window.setTimeout(resolve, 60));

      const outcome = await linkOrUpdateOwnPassword(currentUser, newPassword);
      const session = await ensureFreshVerifiedSession(currentUser, true);
      const activeUser = session.user;

      appendEvent({
        category: 'Sistema',
        action:
          outcome === 'linked'
            ? 'Senha de E-mail Vinculada à Conta'
            : 'Senha de Acesso Atualizada',
        description: `Credencial de e-mail e senha atualizada para ${activeUser.email}.`,
        reference: activeUser.email || activeUser.uid,
      });

      if (
        isPrimaryAdminEmail(activeUser.email) &&
        (!activeUser.emailVerified || !session.tokenEmailVerified)
      ) {
        try {
          await resendUserEmailVerification(activeUser);
        } catch {
          // Non-fatal: user can also re-verify instantly via Google button
        }
        lastAuthIdentityKeyRef.current = `${activeUser.uid}|0`;
        setCurrentUser(activeUser);
        setFirestoreErrorBanner(null);
        setAuthError(null);
        setAuthSuccessMessage(
          'Senha cadastrada com sucesso! Por segurança do Firebase, toque em "Confirmar agora com Google" abaixo (ou no link enviado ao seu e-mail) para revalidar o acesso.'
        );
        setAuthAccessState('unverified_email');
        return {
          ok: true,
          message:
            'Senha cadastrada! Confirme seu e-mail para liberar a sincronização.',
        };
      }

      lastAuthIdentityKeyRef.current = `${activeUser.uid}|${
        session.tokenEmailVerified ? '1' : '0'
      }`;
      setCurrentUser(activeUser);
      return {
        ok: true,
        message:
          outcome === 'linked'
            ? 'Senha cadastrada com sucesso! Agora você já pode entrar usando seu e-mail e senha ou o botão Google.'
            : 'Sua senha de acesso foi atualizada com sucesso.',
      };
    } catch (error) {
      return {
        ok: false,
        message: translateFirebaseAuthError(error),
      };
    } finally {
      isAuthActionInFlightRef.current = false;
      setIsUpdatingAuthCredential(false);
    }
  };

  const handleRegisterNewAdmin = async (params: {
    displayName: string;
    email: string;
    password: string;
    role: ErpRole;
  }): Promise<{ ok: boolean; message: string }> => {
    if (!currentUser || !canManageUsers(currentUserRole)) {
      return {
        ok: false,
        message: 'Apenas o Proprietário pode cadastrar novos usuários e atribuir cargos.',
      };
    }
    const validation = validateAdminRegistrationInput({
      displayName: params.displayName,
      email: params.email,
      password: params.password,
      requirePassword: true,
      role: params.role,
    });
    if (!validation.valid) {
      return { ok: false, message: validation.error || 'Dados inválidos.' };
    }

    try {
      const created = await provisionSecondaryAdminAuthUser({
        email: params.email,
        password: params.password,
        displayName: params.displayName,
      });
      const roleLabel = ERP_ROLES_METADATA[params.role].label;
      await authorizeAdminInFirestore(db, {
        uid: created.uid,
        email: created.email,
        role: params.role,
        displayName: params.displayName.trim(),
        addedAt: new Date().toISOString(),
        addedByEmail: currentUser.email || undefined,
      });
      await refreshAuthorizedAdmins();
      let sellerSynced = false;
      if (shouldSyncAdminUserToSellers(params.role)) {
        sellerSynced = await syncSellerRecordFromAdminUser({
          displayName: params.displayName.trim(),
          email: created.email,
        });
      }
      appendEvent({
        category: 'Sistema',
        operation: 'user_authorized',
        entity: 'admins',
        recordId: created.uid,
        action: `Novo Usuário Autorizado (${roleLabel})`,
        description: `Acesso ao ERP liberado para ${params.displayName.trim()} (${created.email}) no cargo ${roleLabel}.${sellerSynced ? ' Vendedor sincronizado automaticamente na lista comercial.' : ''}`,
        newValue: { email: created.email, role: params.role },
        reference: created.email,
        delta: `Cargo: ${roleLabel}`,
      });
      return {
        ok: true,
        message: `Acesso liberado imediatamente para ${created.email} como ${roleLabel}! O usuário já pode entrar usando E-mail e Senha (inclusive Hotmail/Outlook), sem precisar esperar e-mail de confirmação.${sellerSynced ? ' Também sincronizado automaticamente em Cadastros > Vendedores.' : ''}`,
      };
    } catch (error) {
      return {
        ok: false,
        message: translateFirebaseAuthError(error),
      };
    }
  };

  const syncSellerRecordFromAdminUser = async (params: {
    displayName?: string;
    email: string;
  }): Promise<boolean> => {
    try {
      const normalizedEmail = params.email.trim().toLowerCase();
      const resolvedName =
        (params.displayName || '').trim() ||
        normalizedEmail.split('@')[0] ||
        'Vendedor';
      const existingByEmail = sellers.find(
        (s) => (s.email || '').trim().toLowerCase() === normalizedEmail
      );
      const existingByName =
        existingByEmail ||
        sellers.find(
          (s) => s.name.trim().toLowerCase() === resolvedName.toLowerCase()
        );
      if (existingByName && existingByName.active) {
        return false;
      }
      const nowIso = new Date().toISOString();
      const targetId =
        existingByName?.id ||
        normalizeRegistrationDocId(`VEND-${resolvedName}`, 'VEND');
      const sellerRecord: SellerItem = {
        id: targetId,
        name: existingByName?.name || resolvedName,
        ...(existingByName?.phone ? { phone: existingByName.phone } : {}),
        email: normalizedEmail,
        active: true,
        createdAt: existingByName?.createdAt || nowIso,
        updatedAt: nowIso,
      };
      await setDoc(doc(db, 'sellers', targetId), toFirestoreSellerPayload(sellerRecord));
      return true;
    } catch {
      return false;
    }
  };

  const handleAuthorizeExistingByUid = async (params: {
    displayName: string;
    email: string;
    uid: string;
    role: ErpRole;
  }): Promise<{ ok: boolean; message: string }> => {
    if (!currentUser || !canManageUsers(currentUserRole)) {
      return {
        ok: false,
        message: 'Apenas o Proprietário pode autorizar novos acessos.',
      };
    }
    const validation = validateAdminRegistrationInput({
      displayName: params.displayName,
      email: params.email,
      password: '',
      requirePassword: false,
      uid: params.uid,
      role: params.role,
    });
    if (!validation.valid) {
      return { ok: false, message: validation.error || 'Dados inválidos.' };
    }
    try {
      const cleanEmail = params.email.trim().toLowerCase();
      const roleLabel = ERP_ROLES_METADATA[params.role].label;
      await authorizeAdminInFirestore(db, {
        uid: params.uid.trim(),
        email: cleanEmail,
        role: params.role,
        displayName: params.displayName.trim(),
        addedAt: new Date().toISOString(),
        addedByEmail: currentUser.email || undefined,
      });
      await refreshAuthorizedAdmins();
      let sellerSynced = false;
      if (shouldSyncAdminUserToSellers(params.role)) {
        sellerSynced = await syncSellerRecordFromAdminUser({
          displayName: params.displayName.trim(),
          email: cleanEmail,
        });
      }
      appendEvent({
        category: 'Sistema',
        operation: 'user_authorized',
        entity: 'admins',
        recordId: params.uid.trim(),
        action: `Conta Existente Autorizada (${roleLabel})`,
        description: `UID ${params.uid.trim()} (${cleanEmail}) adicionado à equipe no cargo ${roleLabel}.${sellerSynced ? ' Vendedor sincronizado automaticamente na lista comercial.' : ''}`,
        newValue: { email: cleanEmail, role: params.role },
        reference: cleanEmail,
        delta: `Cargo: ${roleLabel}`,
      });
      return {
        ok: true,
        message: `Conta ${cleanEmail} autorizada como ${roleLabel}! O usuário já pode atualizar a tela ou entrar novamente.${sellerSynced ? ' Também sincronizado em Cadastros > Vendedores.' : ''}`,
      };
    } catch (error) {
      const msg = reportFirestoreError(error, OperationType.WRITE, 'admins');
      return { ok: false, message: msg };
    }
  };

  const handleUpdateUserRole = async (params: {
    uid: string;
    email: string;
    newRole: ErpRole;
    reason?: string;
    displayName?: string;
  }): Promise<{ ok: boolean; message: string }> => {
    if (!currentUser || !canManageUsers(currentUserRole)) {
      return {
        ok: false,
        message: 'Apenas o Proprietário pode alterar cargos de usuários.',
      };
    }
    try {
      const result = await updateAdminRoleInFirestore(db, {
        actorUid: currentUser.uid,
        actorRole: currentUserRole,
        actorEmail: currentUser.email || PRIMARY_ADMIN_EMAIL,
        targetUid: params.uid,
        targetEmail: params.email,
        newRole: params.newRole,
        displayName: params.displayName,
      });
      await refreshAuthorizedAdmins();
      let sellerSynced = false;
      if (shouldSyncAdminUserToSellers(result.newRole)) {
        sellerSynced = await syncSellerRecordFromAdminUser({
          displayName: params.displayName,
          email: params.email,
        });
      }
      const prevLabel =
        !result.previousRole
          ? 'Sem cargo anterior'
          : result.previousRole === 'admin'
            ? 'Admin Legado'
            : ERP_ROLES_METADATA[result.previousRole].label;
      const nextLabel = ERP_ROLES_METADATA[result.newRole].label;
      appendEvent({
        category: 'Sistema',
        operation: 'role_changed',
        entity: 'admins',
        recordId: params.uid,
        action: `Cargo Alterado: ${prevLabel} → ${nextLabel}`,
        description: `Cargo de ${params.email} alterado de ${prevLabel} para ${nextLabel}.${sellerSynced ? ' Vendedor sincronizado automaticamente em Cadastros > Vendedores.' : ''}`,
        previousValue: { email: params.email, role: result.previousRole },
        newValue: { email: params.email, role: result.newRole },
        reason: params.reason || 'Atualização administrativa de cargo RBAC',
        reference: params.email,
        delta: `${prevLabel} → ${nextLabel}`,
      });
      return {
        ok: true,
        message: `Cargo de ${params.email} atualizado para ${nextLabel} com registro na trilha de auditoria.${sellerSynced ? ' Também sincronizado em Cadastros > Vendedores.' : ''}`,
      };
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : reportFirestoreError(error, OperationType.UPDATE, `admins/${params.uid}`);
      return { ok: false, message: msg };
    }
  };

  const handleRevokeAdmin = async (
    uid: string,
    email: string
  ): Promise<{ ok: boolean; message: string }> => {
    if (!currentUser || !canManageUsers(currentUserRole)) {
      return {
        ok: false,
        message: 'Apenas o Proprietário pode remover acessos.',
      };
    }
    try {
      const existingMember = adminsList.find((m) => m.uid === uid);
      await revokeAdminInFirestore(db, uid, email, currentUser.uid);
      await refreshAuthorizedAdmins();
      appendEvent({
        category: 'Sistema',
        operation: 'user_revoked',
        entity: 'admins',
        recordId: uid,
        action: 'Acesso de Usuário Revogado',
        description: `Permissão de acesso removida para ${email}.`,
        previousValue: existingMember
          ? { email, role: existingMember.role }
          : { email },
        newValue: null,
        reference: email,
        delta: 'Acesso revogado',
      });
      return {
        ok: true,
        message: `Acesso removido para ${email}.`,
      };
    } catch (error) {
      return {
        ok: false,
        message:
          error instanceof Error ? error.message : 'Falha ao remover acesso.',
      };
    }
  };

  const handleSaveDeletePassword = async (
    newPassword: string,
    confirmPassword: string
  ): Promise<{ ok: boolean; message: string }> => {
    if (!currentUser || !canManageUsers(currentUserRole)) {
      return {
        ok: false,
        message:
          'Apenas o Proprietário pode alterar a senha de exclusão de orçamentos.',
      };
    }
    const validation = validateNewDeletePassword(newPassword, confirmPassword);
    if (!validation.ok) {
      return {
        ok: false,
        message: validation.error || 'Senha de exclusão inválida.',
      };
    }
    try {
      const payload = await createSecuritySettingsPayload(
        newPassword,
        currentUser.email || PRIMARY_ADMIN_EMAIL
      );
      await setDoc(doc(db, 'erp_metadata', 'security_settings'), payload);
      setSecuritySettingsDoc(payload);
      appendEvent({
        category: 'Sistema',
        operation: 'security_settings_updated',
        entity: 'erp_metadata/security_settings',
        recordId: 'security_settings',
        action: 'Senha de Exclusão de Orçamentos Atualizada',
        description: `O proprietário (${payload.updatedByEmail}) atualizou a senha necessária para apagar orçamentos.`,
        reference: 'erp_metadata/security_settings',
      });
      return {
        ok: true,
        message:
          'Senha de exclusão de orçamentos atualizada com sucesso! A nova senha já está em vigor.',
      };
    } catch (error) {
      const msg = reportFirestoreError(
        error,
        OperationType.WRITE,
        'erp_metadata/security_settings'
      );
      return { ok: false, message: msg };
    }
  };

  const refreshCloudSnapshots = useCallback(async () => {
    if (
      !currentUser ||
      authAccessState !== 'authorized' ||
      !canManageBackups(currentUserRole) ||
      isUpdatingAuthCredential
    ) {
      return;
    }
    setIsLoadingSnapshots(true);
    setSnapshotsError(null);
    try {
      const list = await listCloudBackupSnapshots(db);
      const { prunedIds } = await pruneExpiredCloudBackups(db, list);
      const remaining =
        prunedIds.length > 0
          ? list.filter((snap) => !prunedIds.includes(snap.id))
          : list;
      setCloudSnapshots(remaining);
      cloudSnapshotsLoadedRef.current = true;

      if (prunedIds.length > 0) {
        appendEvent({
          category: 'Sistema',
          action: 'Retenção de Backups (14 dias) Aplicada',
          description: `${prunedIds.length} snapshot(s) expirado(s) removido(s) automaticamente da coleção erp_backups.`,
          reference: 'erp_backups',
          delta: `-${prunedIds.length} expirado(s)`,
        });
      }
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.LIST,
        'erp_backups'
      );
      setSnapshotsError(friendly);
    } finally {
      setIsLoadingSnapshots(false);
    }
  }, [
    currentUser,
    authAccessState,
    currentUserRole,
    isUpdatingAuthCredential,
    appendEvent,
    reportFirestoreError,
  ]);

  useEffect(() => {
    if (
      !authReady ||
      !currentUser ||
      authAccessState !== 'authorized' ||
      !canManageBackups(currentUserRole) ||
      isUpdatingAuthCredential
    ) {
      setCloudSnapshots([]);
      cloudSnapshotsLoadedRef.current = false;
      dailyBackupAttemptedRef.current = false;
      return;
    }
    void refreshCloudSnapshots();
  }, [
    authReady,
    currentUser,
    authAccessState,
    currentUserRole,
    isUpdatingAuthCredential,
    refreshCloudSnapshots,
  ]);

  const handleHydrateCloudSnapshot = useCallback(
    async (snap: ErpCloudBackupDocument): Promise<ErpCloudBackupDocument> => {
      return hydrateCloudBackupSnapshot(db, snap);
    },
    []
  );

  const handleCreateCloudSnapshot = useCallback(
    async (
      kind: 'manual' | 'daily'
    ): Promise<{
      ok: boolean;
      message: string;
      snapshot?: ErpCloudBackupDocument;
    }> => {
      try {
        const snapshot = buildErpBackupDocument({
          products,
          solicitacoes,
          orders,
          modules: currentBackupModules,
          kind,
          actor: getBackupActor(),
        });
        await persistCloudBackupSnapshot(db, snapshot);
        const totalRecords = getBackupTotalRecordsCount(snapshot);
        setCloudSnapshots((prev) =>
          [snapshot, ...prev.filter((s) => s.id !== snapshot.id)].sort(
            (a, b) => b.createdAtMs - a.createdAtMs
          )
        );
        appendEvent({
          category: 'Sistema',
          action:
            kind === 'daily'
              ? 'Snapshot Diário Gravado no Firestore'
              : 'Snapshot Manual Gravado no Firestore',
          description: `Backup "${snapshot.label}" persistido na nuvem (erp_backups) com ${snapshot.summary.productsCount} produto(s), ${snapshot.summary.quotesCount} orçamento(s) e ${totalRecords} registro(s) totais no ERP. Checksum ${snapshot.checksum}.`,
          reference: snapshot.id,
          delta: `${totalRecords} registro(s) · Checksum ${snapshot.checksum}`,
        });
        setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
        return {
          ok: true,
          message: `Snapshot "${snapshot.label}" persistido com sucesso na nuvem (${totalRecords} registro(s) em todos os módulos · ${snapshot.checksum}).`,
          snapshot,
        };
      } catch (error) {
        const msg =
          error instanceof Error
            ? error.message
            : 'Falha ao gravar snapshot no Firestore.';
        reportFirestoreError(error, OperationType.WRITE, 'erp_backups');
        return { ok: false, message: msg };
      }
    },
    [
      products,
      solicitacoes,
      orders,
      currentBackupModules,
      getBackupActor,
      appendEvent,
      reportFirestoreError,
    ]
  );

  // Gera automaticamente 1 snapshot diário na nuvem por dia quando os dados reais carregam
  useEffect(() => {
    if (
      !authReady ||
      !currentUser ||
      authAccessState !== 'authorized' ||
      !canManageBackups(currentUserRole) ||
      !firestoreConnected ||
      !initialProductsLoadedRef.current ||
      !initialSolicitacoesLoadedRef.current ||
      !cloudSnapshotsLoadedRef.current ||
      dailyBackupAttemptedRef.current
    ) {
      return;
    }
    if (products.length === 0 && orders.length === 0) {
      return;
    }

    const todayKey = getLocalDateKeyYYYYMMDD(new Date());
    const alreadyHasDailyToday = cloudSnapshots.some(
      (snap) => snap.kind === 'daily' && snap.backupDateKey === todayKey
    );

    dailyBackupAttemptedRef.current = true;
    if (!alreadyHasDailyToday) {
      void handleCreateCloudSnapshot('daily');
    }
  }, [
    authReady,
    currentUser,
    authAccessState,
    currentUserRole,
    firestoreConnected,
    products.length,
    orders.length,
    cloudSnapshots,
    handleCreateCloudSnapshot,
  ]);

  const handleDeleteCloudSnapshot = async (
    snapshotId: string
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      await deleteCloudBackupSnapshot(db, snapshotId);
      setCloudSnapshots((prev) => prev.filter((s) => s.id !== snapshotId));
      appendEvent({
        category: 'Sistema',
        action: 'Snapshot de Backup Excluído',
        description: `Snapshot ${snapshotId} removido da coleção erp_backups no Firestore.`,
        reference: snapshotId,
        delta: 'Removido',
      });
      return {
        ok: true,
        message: `Snapshot ${snapshotId} excluído do Firestore com sucesso.`,
      };
    } catch (error) {
      const msg = reportFirestoreError(
        error,
        OperationType.DELETE,
        `erp_backups/${snapshotId}`
      );
      return { ok: false, message: msg };
    }
  };

  const handleExportCurrentJsonBackup = async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    try {
      const snapshot = buildErpBackupDocument({
        products,
        solicitacoes,
        orders,
        modules: currentBackupModules,
        kind: 'manual',
        actor: getBackupActor(),
        label: `Exportação JSON v2 (${getLocalDateKeyYYYYMMDD(new Date())})`,
      });
      const totalRecords = getBackupTotalRecordsCount(snapshot);
      const filename = downloadBackupSnapshotJson(snapshot);
      appendEvent({
        category: 'Sistema',
        action: 'Backup Completo Exportado (.JSON v2)',
        description: `Arquivo "${filename}" exportado com checksum ${snapshot.checksum} (${totalRecords} registro(s) totais entre catálogo, orçamentos e módulos).`,
        reference: filename,
        delta: `${totalRecords} registro(s) totais`,
      });
      return {
        ok: true,
        message: `Arquivo "${filename}" baixado com integridade verificável (${totalRecords} registro(s) · ${snapshot.checksum}).`,
      };
    } catch (error) {
      return {
        ok: false,
        message:
          error instanceof Error
            ? error.message
            : 'Falha ao gerar arquivo JSON de backup.',
      };
    }
  };

  const handleBuildRestorePreview = (
    snapshot: ErpCloudBackupDocument,
    meta?: { isLegacyV1?: boolean; checksumVerified?: boolean }
  ): RestorePreviewPlan => {
    return analyzeBackupRestorePlan(
      snapshot,
      { products, solicitacoes, orders, modules: currentBackupModules },
      meta
    );
  };

  const handleExecuteRestorePlan = async (params: {
    plan: RestorePreviewPlan;
    overwriteNewerRecords: boolean;
    explicitOverwriteConfirmed: boolean;
    onProgress: (event: RestoreProgressEvent) => void;
  }): Promise<RestoreExecutionReport> => {
    // Libera IDs que possam estar na lista local de exclusão antes de restaurar no Firestore
    for (const prodEntry of params.plan.snapshot.products) {
      deletedProductIdsRef.current.delete(prodEntry.id);
      deletedProductIdsRef.current.delete(prodEntry.data.sku);
    }
    try {
      localStorage.setItem(
        DELETED_PRODUCTS_STORAGE_KEY,
        JSON.stringify(Array.from(deletedProductIdsRef.current))
      );
    } catch {
      // Ignore
    }

    const report = await executeSafeRestoreWithAdapter({
      plan: params.plan,
      currentState: {
        products,
        solicitacoes,
        orders,
        modules: currentBackupModules,
      },
      adapter: backupRestoreAdapter,
      actor: getBackupActor(),
      overwriteNewerRecords: params.overwriteNewerRecords,
      explicitOverwriteConfirmed: params.explicitOverwriteConfirmed,
      onProgress: params.onProgress,
    });

    const restoredHighWater = getHighestSequentialProductCode(
      params.plan.snapshot.products.map((p) => p.data),
      productCodeLastNumber
    );
    if (restoredHighWater > productCodeLastNumber) {
      void persistProductCodeCounter(restoredHighWater, true);
    }

    appendEvent({
      category: 'Sistema',
      action: 'Restauração Segura de Backup Executada',
      description: `Restauração a partir de "${params.plan.snapshotLabel}": ${report.summary.restoredCount} restaurado(s), ${report.summary.overwrittenNewerCount} sobrescrito(s), ${report.summary.preservedNewerCount} preservado(s), ${report.summary.failedCount} falha(s).`,
      reference: params.plan.snapshotId,
      delta: `${report.summary.restoredCount + report.summary.overwrittenNewerCount} aplicados`,
    });

    setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
    void refreshCloudSnapshots();
    return report;
  };

  const handleRollbackRestore = async (params: {
    rollbackSnapshot: ErpCloudBackupDocument;
    onProgress: (event: RestoreProgressEvent) => void;
  }): Promise<RestoreExecutionReport> => {
    const report = await executeRestoreRollback({
      rollbackSnapshot: params.rollbackSnapshot,
      currentState: {
        products,
        solicitacoes,
        orders,
        modules: currentBackupModules,
      },
      adapter: backupRestoreAdapter,
      actor: getBackupActor(),
      onProgress: params.onProgress,
    });

    appendEvent({
      category: 'Sistema',
      action: 'Reversão (Rollback) de Restauração Executada',
      description: `Estado anterior restaurado via "${params.rollbackSnapshot.label}": ${report.summary.restoredCount + report.summary.overwrittenNewerCount} registro(s) revertido(s), ${report.summary.failedCount} falha(s).`,
      reference: params.rollbackSnapshot.id,
      delta: 'Rollback concluído',
    });

    setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
    void refreshCloudSnapshots();
    return report;
  };

  // ===========================================================================
  // 1. SINCRONIZAÇÃO EM TEMPO REAL COM O FIREBASE FIRESTORE
  // ===========================================================================
  useEffect(() => {
    if (
      !authReady ||
      !currentUser ||
      authAccessState !== 'authorized' ||
      isUpdatingAuthCredential
    ) {
      return;
    }

    const allowedSubs = getAllowedFirestoreSubscriptions(currentUserRole);
    const noopUnsub = () => {};

    const unsubscribeProductCounter = onSnapshot(
      doc(db, 'erp_metadata', 'product_counter'),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data() as { lastCode?: unknown };
          const remoteLast = Number(data?.lastCode ?? 0);
          if (Number.isFinite(remoteLast) && remoteLast >= 0) {
            setProductCodeLastNumber((prev) => {
              const merged = Math.max(prev, Math.floor(remoteLast));
              try {
                localStorage.setItem(
                  PRODUCT_CODE_COUNTER_STORAGE_KEY,
                  String(merged)
                );
              } catch {
                // Ignore
              }
              return merged;
            });
          }
        }
      },
      (error) => {
        reportFirestoreError(
          error,
          OperationType.GET,
          'erp_metadata/product_counter'
        );
      }
    );

    const unsubscribeCompanyProfile = onSnapshot(
      doc(db, 'erp_metadata', 'company_profile'),
      (docSnap) => {
        if (docSnap.exists()) {
          const normalized = normalizeCompanyProfile(
            docSnap.data() as Record<string, unknown>
          );
          setCompanyProfile(normalized);
          try {
            localStorage.setItem(
              COMPANY_PROFILE_STORAGE_KEY,
              JSON.stringify(normalized)
            );
          } catch {
            // Ignore storage quota
          }
        }
      },
      (error) => {
        reportFirestoreError(
          error,
          OperationType.GET,
          'erp_metadata/company_profile'
        );
      }
    );

    const unsubscribeSecuritySettings = allowedSubs.security_settings
      ? onSnapshot(
          doc(db, 'erp_metadata', 'security_settings'),
          (docSnap) => {
            if (docSnap.exists()) {
              setSecuritySettingsDoc(
                normalizeSecuritySettingsDoc(
                  docSnap.data() as Record<string, unknown>
                )
              );
            } else {
              setSecuritySettingsDoc(null);
            }
          },
          (error) => {
            reportFirestoreError(
              error,
              OperationType.GET,
              'erp_metadata/security_settings'
            );
          }
        )
      : (setSecuritySettingsDoc(null), noopUnsub);

    const servicesQuery = query(
      collection(db, 'services'),
      where('defaultPrice', '>=', 0),
      limit(500)
    );

    const unsubscribeServices = onSnapshot(
      servicesQuery,
      (snapshot) => {
        const loaded: ServiceItem[] = [];
        snapshot.forEach((docSnap) => {
          loaded.push(
            normalizeFirestoreService(
              docSnap.id,
              docSnap.data() as Record<string, unknown>
            )
          );
        });
        loaded.sort((a, b) => a.code.localeCompare(b.code, 'pt-BR'));
        setServices(loaded);
        try {
          localStorage.setItem(SERVICES_STORAGE_KEY, JSON.stringify(loaded));
        } catch {
          // Ignore storage quota
        }
      },
      (error) => {
        reportFirestoreError(error, OperationType.LIST, 'services');
      }
    );

    const customersQuery = query(
      collection(db, 'customers'),
      where('active', 'in', [true, false]),
      limit(2000)
    );

    const unsubscribeCustomers = onSnapshot(
      customersQuery,
      (snapshot) => {
        const loaded: CustomerItem[] = [];
        snapshot.forEach((docSnap) => {
          loaded.push(
            normalizeFirestoreCustomer(
              docSnap.id,
              docSnap.data() as Record<string, unknown>
            )
          );
        });
        loaded.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        setCustomers(loaded);
        try {
          localStorage.setItem(CUSTOMERS_STORAGE_KEY, JSON.stringify(loaded));
        } catch {
          // Ignore storage quota
        }
      },
      (error) => {
        reportFirestoreError(error, OperationType.LIST, 'customers');
      }
    );

    const suppliersQuery = query(
      collection(db, 'suppliers'),
      where('active', 'in', [true, false]),
      limit(1500)
    );

    const unsubscribeSuppliers = allowedSubs.suppliers
      ? onSnapshot(
          suppliersQuery,
          (snapshot) => {
            const loaded: SupplierItem[] = [];
            snapshot.forEach((docSnap) => {
              loaded.push(
                normalizeFirestoreSupplier(
                  docSnap.id,
                  docSnap.data() as Record<string, unknown>
                )
              );
            });
            loaded.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
            setSuppliers(loaded);
            try {
              localStorage.setItem(SUPPLIERS_STORAGE_KEY, JSON.stringify(loaded));
            } catch {
              // Ignore storage quota
            }
          },
          (error) => {
            reportFirestoreError(error, OperationType.LIST, 'suppliers');
          }
        )
      : (setSuppliers([]), noopUnsub);

    const publicBidsQuery = query(
      collection(db, 'public_bids'),
      where('modality', 'in', [
        'pregao_eletronico',
        'dispensa_eletronica',
        'inexigibilidade',
        'ata_registro_precos',
        'cotacao_direta',
      ]),
      limit(200)
    );

    const unsubscribePublicBids = allowedSubs.public_bids
      ? onSnapshot(
          publicBidsQuery,
          (snapshot) => {
            const loaded: PublicBidItem[] = [];
            snapshot.forEach((docSnap) => {
              loaded.push(
                normalizeFirestorePublicBid(
                  docSnap.id,
                  docSnap.data() as Record<string, unknown>
                )
              );
            });
            loaded.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
            setPublicBids(loaded);
            try {
              localStorage.setItem(PUBLIC_BIDS_STORAGE_KEY, JSON.stringify(loaded));
            } catch {
              // Ignore storage quota
            }
          },
          (error) => {
            reportFirestoreError(error, OperationType.LIST, 'public_bids');
          }
        )
      : (setPublicBids([]), noopUnsub);

    const certificatesQuery = query(
      collection(db, 'company_certificates'),
      where('active', 'in', [true, false]),
      limit(100)
    );

    const unsubscribeCertificates = allowedSubs.company_certificates
      ? onSnapshot(
          certificatesQuery,
          (snapshot) => {
            const loaded: CompanyCertificateItem[] = [];
            snapshot.forEach((docSnap) => {
              loaded.push(
                normalizeFirestoreCertificate(
                  docSnap.id,
                  docSnap.data() as Record<string, unknown>
                )
              );
            });
            loaded.sort((a, b) => (a.expiryDate || '').localeCompare(b.expiryDate || ''));
            setCertificates(loaded);
            try {
              localStorage.setItem(CERTIFICATES_STORAGE_KEY, JSON.stringify(loaded));
            } catch {
              // Ignore storage quota
            }
          },
          (error) => {
            reportFirestoreError(error, OperationType.LIST, 'company_certificates');
          }
        )
      : (setCertificates([]), noopUnsub);

    const purchaseInvoicesQuery = query(
      collection(db, 'purchase_invoices'),
      where('totalAmount', '>=', 0),
      limit(200)
    );

    const unsubscribePurchaseInvoices = allowedSubs.purchase_invoices
      ? onSnapshot(
          purchaseInvoicesQuery,
          (snapshot) => {
            const loaded: PurchaseInvoiceRecord[] = [];
            snapshot.forEach((docSnap) => {
              loaded.push(
                normalizeFirestorePurchaseInvoice(
                  docSnap.id,
                  docSnap.data() as Record<string, unknown>
                )
              );
            });
            loaded.sort((a, b) =>
              (b.issueDate || b.importedAt || '').localeCompare(
                a.issueDate || a.importedAt || ''
              )
            );
            setPurchaseInvoices(loaded);
            try {
              localStorage.setItem(
                PURCHASE_INVOICES_STORAGE_KEY,
                JSON.stringify(loaded.map(({ rawXml: _omit, ...summary }) => summary))
              );
            } catch {
              // Ignore storage quota
            }
          },
          (error) => {
            reportFirestoreError(error, OperationType.LIST, 'purchase_invoices');
          }
        )
      : (setPurchaseInvoices([]), noopUnsub);

    const supplierLinksQuery = query(
      collection(db, 'supplier_product_links'),
      where('conversionFactor', '>', 0),
      limit(500)
    );

    const unsubscribeSupplierLinks = allowedSubs.supplier_product_links
      ? onSnapshot(
          supplierLinksQuery,
          (snapshot) => {
            const loaded: SupplierProductLink[] = [];
            snapshot.forEach((docSnap) => {
              const parsed = normalizeFirestoreSupplierProductLink(
                docSnap.id,
                docSnap.data() as Record<string, unknown>
              );
              if (parsed) loaded.push(parsed);
            });
            setSupplierLinks(loaded);
            try {
              localStorage.setItem(
                SUPPLIER_PRODUCT_LINKS_STORAGE_KEY,
                JSON.stringify(loaded)
              );
            } catch {
              // Ignore storage quota
            }
          },
          (error) => {
            reportFirestoreError(
              error,
              OperationType.LIST,
              'supplier_product_links'
            );
          }
        )
      : (setSupplierLinks([]), noopUnsub);

    const financialEntriesQuery = query(
      collection(db, 'financial_entries'),
      where('type', 'in', ['receivable', 'payable']),
      limit(2000)
    );

    const unsubscribeFinancialEntries = allowedSubs.financial_entries
      ? onSnapshot(
          financialEntriesQuery,
          (snapshot) => {
            const loaded: FinancialEntry[] = [];
            snapshot.forEach((docSnap) => {
              const parsed = normalizeFirestoreFinancialEntry(
                docSnap.id,
                docSnap.data() as Record<string, unknown>
              );
              if (parsed) loaded.push(parsed);
            });
            loaded.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
            setFinancialEntries(loaded);
            try {
              localStorage.setItem(
                FINANCIAL_ENTRIES_STORAGE_KEY,
                JSON.stringify(loaded)
              );
            } catch {
              // Ignore storage quota
            }
          },
          (error) => {
            reportFirestoreError(error, OperationType.LIST, 'financial_entries');
          }
        )
      : (setFinancialEntries([]), noopUnsub);

    const serviceOrdersQuery = query(
      collection(db, 'service_orders'),
      where('status', 'in', [
        'aberta',
        'diagnostico',
        'aguardando_aprovacao',
        'em_execucao',
        'pronta',
        'entregue',
        'cancelada',
      ]),
      limit(500)
    );

    const unsubscribeServiceOrders = allowedSubs.service_orders
      ? onSnapshot(
          serviceOrdersQuery,
          (snapshot) => {
            const loaded: ServiceOrderRecord[] = [];
            snapshot.forEach((docSnap) => {
              const parsed = normalizeFirestoreServiceOrder(
                docSnap.id,
                docSnap.data() as Record<string, unknown>
              );
              if (parsed) loaded.push(parsed);
            });
            loaded.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            setServiceOrders(loaded);
            try {
              localStorage.setItem(
                SERVICE_ORDERS_STORAGE_KEY,
                JSON.stringify(loaded)
              );
            } catch {
              // Ignore storage quota
            }
          },
          (error) => {
            reportFirestoreError(error, OperationType.LIST, 'service_orders');
          }
        )
      : (setServiceOrders([]), noopUnsub);

    const sellersQuery = query(
      collection(db, 'sellers'),
      where('active', 'in', [true, false]),
      limit(200)
    );

    const unsubscribeSellers = onSnapshot(
      sellersQuery,
      (snapshot) => {
        const loaded: SellerItem[] = [];
        snapshot.forEach((docSnap) => {
          loaded.push(
            normalizeFirestoreSeller(
              docSnap.id,
              docSnap.data() as Record<string, unknown>
            )
          );
        });
        loaded.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        setSellers(loaded);
        try {
          localStorage.setItem(SELLERS_STORAGE_KEY, JSON.stringify(loaded));
        } catch {
          // Ignore storage quota
        }
      },
      (error) => {
        reportFirestoreError(error, OperationType.LIST, 'sellers');
      }
    );

    const operationNaturesQuery = query(
      collection(db, 'operation_natures'),
      where('type', 'in', ['peca', 'servico', 'ambos']),
      limit(200)
    );

    const unsubscribeOperationNatures = onSnapshot(
      operationNaturesQuery,
      (snapshot) => {
        const loaded: OperationNatureItem[] = [];
        snapshot.forEach((docSnap) => {
          loaded.push(
            normalizeFirestoreOperationNature(
              docSnap.id,
              docSnap.data() as Record<string, unknown>
            )
          );
        });
        loaded.sort((a, b) => a.cfop.localeCompare(b.cfop, 'pt-BR'));
        setOperationNatures(loaded);
        try {
          localStorage.setItem(
            OPERATION_NATURES_STORAGE_KEY,
            JSON.stringify(loaded)
          );
        } catch {
          // Ignore storage quota
        }
      },
      (error) => {
        reportFirestoreError(error, OperationType.LIST, 'operation_natures');
      }
    );

    const productsQuery = query(
      collection(db, 'products'),
      where('stock', '>=', 0),
      limit(5000)
    );

    const unsubscribeProducts = onSnapshot(
      productsQuery,
      async (snapshot) => {
        setFirestoreConnected(true);
        initialProductsLoadedRef.current = true;
        if (snapshot.empty) {
          setRawProducts([]);
          try {
            localStorage.setItem(PRODUCTS_STORAGE_KEY, JSON.stringify([]));
          } catch {
            // Ignore
          }
          setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
          return;
        }

        const rawProductDocs = snapshot.docs.map((docSnap) => ({
          docId: docSnap.id,
          product: normalizeFirestoreProduct(
            docSnap.id,
            docSnap.data() as Record<string, unknown>
          ),
        }));

        const demoDocs = rawProductDocs.filter(({ product }) =>
          isDemoSeedProduct(product)
        );
        for (const item of demoDocs) {
          try {
            await deleteDoc(doc(db, 'products', item.docId));
          } catch {
            // Ignore
          }
        }

        const loadedProducts = rawProductDocs
          .filter(({ product }) => !isDemoSeedProduct(product))
          .map(({ product }) => product)
          .filter(
            (prod) =>
              !deletedProductIdsRef.current.has(prod.id) &&
              !deletedProductIdsRef.current.has(prod.sku)
          )
          .sort(compareProductCodes);

        const maxLoadedCode = getHighestSequentialProductCode(
          loadedProducts,
          0
        );
        if (maxLoadedCode > 0) {
          setProductCodeLastNumber((prev) => {
            const merged = Math.max(prev, maxLoadedCode);
            try {
              localStorage.setItem(
                PRODUCT_CODE_COUNTER_STORAGE_KEY,
                String(merged)
              );
            } catch {
              // Ignore
            }
            return merged;
          });
        }

        const cleanPublicProducts = stripCostPriceFromProductsCache(loadedProducts);
        setRawProducts(cleanPublicProducts);
        try {
          localStorage.setItem(
            PRODUCTS_STORAGE_KEY,
            JSON.stringify(cleanPublicProducts)
          );
        } catch {
          // Ignore storage quota
        }
        setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
      },
      (error) => {
        reportFirestoreError(error, OperationType.LIST, 'products');
      }
    );

    // Consulta SEM filtro `costPrice >= 0` para nunca omitir registros legados/inválidos;
    // assinada exclusivamente para cargos autorizados pelo RBAC.
    const productInternalCostsQuery = query(
      collection(db, 'product_internal_costs'),
      limit(5000)
    );

    const unsubscribeProductInternalCosts = allowedSubs.product_internal_costs
      ? onSnapshot(
          productInternalCostsQuery,
          (snapshot) => {
            const nextCosts: Record<string, number> = {};
            for (const docSnap of snapshot.docs) {
              const data = docSnap.data() as Record<string, unknown>;
              const val = Number(data.costPrice);
              const pid = String(data.productId || docSnap.id).trim();
              if (pid && Number.isFinite(val) && val >= 0) {
                nextCosts[pid] = Math.round(val * 100) / 100;
              }
            }
            setPrivateProductCosts(nextCosts);
          },
          (error) => {
            reportFirestoreError(
              error,
              OperationType.LIST,
              'product_internal_costs'
            );
          }
        )
      : (setPrivateProductCosts({}), noopUnsub);

    const unsubscribeAuditLogs = allowedSubs.audit_logs
      ? subscribeImmutableAuditLogs(
          db,
          (records) => {
            setCloudAuditConnected(true);
            setCloudAuditEvents(records.map(auditLogRecordToSystemEvent));
          },
          (error) => {
            setCloudAuditConnected(false);
            reportFirestoreError(error, OperationType.LIST, 'audit_logs');
          },
          200
        )
      : (setCloudAuditConnected(false), setCloudAuditEvents([]), noopUnsub);

    const ordersQuery = query(
      collection(db, 'orders'),
      where('itemsCount', '>=', 1),
      limit(500)
    );

    const unsubscribeOrders = allowedSubs.orders
      ? onSnapshot(
          ordersQuery,
          (snapshot) => {
            setFirestoreConnected(true);
        const rawOrderEntries = snapshot.docs.map((docSnap) => ({
          docId: docSnap.id,
          raw: docSnap.data() as Record<string, unknown>,
        }));
        latestRawOrdersRef.current = rawOrderEntries;
        setRawOrdersDocs(rawOrderEntries);

        const firestoreOrders = rawOrderEntries
          .map(({ docId, raw }) => normalizeFirestoreOrder(docId, raw))
          .filter((order) => !isHypotheticalOrder(order));

        latestFirestoreOrdersRef.current = firestoreOrders;

        const currentCotFromSolicitacoes = latestSolicitacoesRef.current.map(
          (sol) => convertSolicitacaoToOrderForPricing(sol)
        );

        if (initialOrdersLoadedRef.current) {
          for (const ord of firestoreOrders) {
            if (!knownFirestoreOrderIdsRef.current.has(ord.id)) {
              const hasMatchingCot = currentCotFromSolicitacoes.some(
                (cot) =>
                  cot.canonicalId === ord.canonicalId ||
                  cot.solicitacaoId === ord.id ||
                  areOrdersDuplicateLandingPagePair(cot, ord)
              );
              if (!hasMatchingCot) {
                triggerIncomingQuoteAlert({
                  protocol: ord.protocol,
                  customerName: ord.customerName,
                  vehicleInfo: ord.vehicleInfo,
                  partSummary: ord.items
                    .map((i) => `${i.quantity}x ${i.name}`)
                    .join(', '),
                  origin: ord.origin || 'site_landing',
                });
                appendEvent({
                  category: 'Orçamentos',
                  action: 'Novo Orçamento Recebido da Loja',
                  description: `${ord.customerName} enviou solicitação para ${ord.vehicleInfo}.`,
                  reference: ord.protocol,
                  delta: `${ord.itemsCount} un. solicitadas`,
                });
              }
            }
          }
        }
        knownFirestoreOrderIdsRef.current = new Set(
          firestoreOrders.map((o) => o.id)
        );
        initialOrdersLoadedRef.current = true;

        setOrders((prevOrders) => {
          const cleanPrevOrders = filterOutHypotheticalOrders(prevOrders);
          const currentCotOrders = cleanPrevOrders.filter(
            (o) =>
              Boolean(o.solicitacaoId) ||
              Boolean(o.canonicalId) ||
              o.id.startsWith('ord-from-') ||
              o.protocol.toUpperCase().startsWith('#COT')
          );

          const cotIdSet = new Set(
            currentCotOrders.map(
              (c) => c.canonicalId || c.solicitacaoId || c.id
            )
          );
          const standaloneOrders = firestoreOrders.filter(
            (o) => !cotIdSet.has(o.id) && !cotIdSet.has(o.canonicalId || '')
          );

          const combined = deduplicateAndMergeOrders(
            currentCotOrders,
            standaloneOrders,
            []
          );
          try {
            localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(combined));
          } catch {
            // Ignore
          }
          return combined;
        });

        setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
      },
      (error) => {
        reportFirestoreError(error, OperationType.LIST, 'orders');
      }
        )
      : (setOrders([]), noopUnsub);

    const solicitacoesQuery = query(
      collection(db, 'solicitacoes_orcamento'),
      where('status', 'in', ['pendente', 'respondido', 'fechado', 'cancelado']),
      limit(500)
    );

    const unsubscribeSolicitacoes = allowedSubs.solicitacoes_orcamento
      ? onSnapshot(
          solicitacoesQuery,
          (snapshot) => {
            setFirestoreConnected(true);
        const rawSolEntries = snapshot.docs.map((docSnap) => ({
          docId: docSnap.id,
          raw: docSnap.data() as Record<string, unknown>,
        }));
        setRawSolicitacoesDocs(rawSolEntries);

        if (snapshot.empty) {
          knownSolicitacaoIdsRef.current = new Set();
          initialSolicitacoesLoadedRef.current = true;
          latestSolicitacoesRef.current = [];
          setSolicitacoes([]);
          setOrders((prevOrders) => {
            const remaining = filterOutHypotheticalOrders(prevOrders).filter(
              (o) =>
                !o.solicitacaoId &&
                !o.id.startsWith('ord-from-') &&
                !o.protocol.toUpperCase().startsWith('#COT')
            );
            try {
              localStorage.setItem(
                ORDERS_STORAGE_KEY,
                JSON.stringify(remaining)
              );
            } catch {
              // Ignore
            }
            return remaining;
          });
          try {
            localStorage.setItem(SOLICITACOES_STORAGE_KEY, JSON.stringify([]));
          } catch {
            // Ignore
          }
          setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
          return;
        }

        const loadedSolicitacoes = rawSolEntries
          .map(({ docId, raw }) => normalizeSolicitacaoOrcamento(docId, raw))
          .filter((sol) => !isHypotheticalSolicitacao(sol))
          .sort((a, b) => b.timestamp_ms - a.timestamp_ms);

        latestSolicitacoesRef.current = loadedSolicitacoes;

        const canonicalRecords = rawSolEntries
          .map(({ docId, raw }) =>
            normalizeRawToCanonicalQuote(docId, raw, 'solicitacoes_orcamento')
          )
          .filter((rec) => !isHypotheticalOrder(canonicalQuoteToOrder(rec)))
          .sort((a, b) => b.createdAtMs - a.createdAtMs);

        const activeDraft = activeDraftRef.current;
        if (activeDraft) {
          const matchingRemote = canonicalRecords.find(
            (r) => r.canonicalId === activeDraft.canonicalId
          );
          if (matchingRemote) {
            const reconciliation = reconcileIncomingSnapshotWithActiveDraft(
              matchingRemote,
              activeDraft
            );
            if (reconciliation.conflictDetected) {
              setActiveQuoteConflict({
                canonicalId: matchingRemote.canonicalId,
                expectedVersion: activeDraft.baseVersion,
                remoteVersion: matchingRemote.version,
                remoteStatus: matchingRemote.canonicalStatus,
                remoteUpdatedAt: matchingRemote.updatedAt,
                remoteRecord: matchingRemote,
              });
            }
          }
        }

        const dupRecognition = detectDuplicateOrderLinks(
          canonicalRecords,
          latestRawOrdersRef.current
        );

        const canonicalOrdersList: Order[] = canonicalRecords.map((rec) => {
          const mergedDups = Array.from(
            new Set([
              ...rec.recognizedDuplicateIds,
              ...(dupRecognition.duplicatesByCanonicalId[rec.canonicalId] ||
                []),
            ])
          );
          return canonicalQuoteToOrder({
            ...rec,
            recognizedDuplicateIds: mergedDups,
          });
        });

        if (initialSolicitacoesLoadedRef.current) {
          for (const sol of loadedSolicitacoes) {
            if (!knownSolicitacaoIdsRef.current.has(sol.id)) {
              const matchedCanonical = canonicalRecords.find(
                (r) => r.canonicalId === sol.id
              );
              triggerIncomingQuoteAlert({
                protocol: sol.protocolo,
                customerName: sol.nome_cliente,
                vehicleInfo: sol.dados_veiculo,
                partSummary: sol.peca_solicitada,
                origin: matchedCanonical?.origin || 'site_landing',
              });
            }
          }
        }

        knownSolicitacaoIdsRef.current = new Set(
          loadedSolicitacoes.map((s) => s.id)
        );
        initialSolicitacoesLoadedRef.current = true;

        setSolicitacoes(loadedSolicitacoes);
        try {
          localStorage.setItem(
            SOLICITACOES_STORAGE_KEY,
            JSON.stringify(loadedSolicitacoes)
          );
        } catch {
          // Ignore storage quota
        }

        setOrders(() => {
          const standaloneOrderIdSet = new Set(
            dupRecognition.standaloneOrderIds
          );
          const standaloneLegacyOrders =
            latestFirestoreOrdersRef.current.filter((ord) =>
              standaloneOrderIdSet.has(ord.id)
            );
          const combined = deduplicateAndMergeOrders(
            canonicalOrdersList,
            standaloneLegacyOrders,
            []
          );
          try {
            localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(combined));
          } catch {
            // Ignore
          }
          return combined;
        });

        setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
      },
      (error) => {
        reportFirestoreError(
          error,
          OperationType.LIST,
          'solicitacoes_orcamento'
        );
      }
        )
      : (setSolicitacoes([]), noopUnsub);

    return () => {
      unsubscribeProductCounter();
      unsubscribeCompanyProfile();
      unsubscribeSecuritySettings();
      unsubscribeServices();
      unsubscribeCustomers();
      unsubscribeSuppliers();
      unsubscribePublicBids();
      unsubscribeCertificates();
      unsubscribePurchaseInvoices();
      unsubscribeSupplierLinks();
      unsubscribeFinancialEntries();
      unsubscribeServiceOrders();
      unsubscribeSellers();
      unsubscribeOperationNatures();
      unsubscribeProducts();
      unsubscribeProductInternalCosts();
      unsubscribeAuditLogs();
      unsubscribeOrders();
      unsubscribeSolicitacoes();
    };
  }, [
    authReady,
    currentUser,
    authAccessState,
    currentUserRole,
    isUpdatingAuthCredential,
    appendEvent,
    reportFirestoreError,
  ]);

  useEffect(() => {
    if (
      !authReady ||
      !currentUser ||
      authAccessState !== 'authorized' ||
      isUpdatingAuthCredential ||
      !initialOrdersLoadedRef.current ||
      !initialSolicitacoesLoadedRef.current
    ) {
      return;
    }

    const combinedQuotes = [
      ...orders.map((o) => ({
        id: o.id,
        canonicalId: o.canonicalId,
        protocol: o.protocol,
      })),
      ...solicitacoes.map((s) => ({
        id: s.id,
        protocolo: s.protocolo,
      })),
    ];
    const highestLocal = getHighestSequentialQuoteNumber(combinedQuotes, 0);

    if (
      lastSyncedQuoteCounterRef.current >= 0 &&
      highestLocal === lastSyncedQuoteCounterRef.current
    ) {
      return;
    }

    lastSyncedQuoteCounterRef.current = highestLocal;
    void reconcileQuoteCounterWithHighestKnown(db, combinedQuotes)
      .then((syncedCode) => {
        lastSyncedQuoteCounterRef.current = syncedCode;
      })
      .catch(() => {
        // Permite nova tentativa no próximo snapshot caso haja falha transitória de rede
        lastSyncedQuoteCounterRef.current = -1;
      });
  }, [
    authReady,
    currentUser,
    authAccessState,
    isUpdatingAuthCredential,
    orders,
    solicitacoes,
  ]);

  const persistAndBroadcastOrders = (nextOrders: Order[]) => {
    setOrders(nextOrders);
    try {
      localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(nextOrders));
    } catch {
      // Ignore storage quota errors
    }
    setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
  };

  const filteredProducts = useMemo(
    () => filterProducts(products, catalogFilters),
    [products, catalogFilters]
  );

  const deduplicatedOrders = useMemo(
    () => deduplicateOrdersForMetrics(orders),
    [orders]
  );

  const metrics = useMemo(
    () => calculateDashboardMetrics(products, deduplicatedOrders),
    [products, deduplicatedOrders]
  );

  // ===========================================================================
  // HANDLERS DE PRODUTOS E ESTOQUE (CONFIRMAÇÃO SOMENTE APÓS FIRESTORE REAL)
  // ===========================================================================
  const handleOpenNewProduct = () => {
    setEditingProduct(null);
    setProductSaveError(null);
    navigateToTab('form');
  };

  const handleEditProduct = (product: Product) => {
    setEditingProduct(product);
    setProductSaveError(null);
    navigateToTab('form');
  };

  const persistPrivateProductCost = useCallback(
    async (
      productId: string,
      costPrice: number | undefined,
      notes?: string
    ): Promise<void> => {
      if (!currentUser || !canEditInternalCosts(currentUserRole)) return;
      if (
        typeof costPrice === 'number' &&
        Number.isFinite(costPrice) &&
        costPrice >= 0
      ) {
        const costPayload = toFirestoreProductInternalCostPayload({
          productId,
          costPrice,
          updatedByUid: currentUser.uid,
          ...(currentUser.email ? { updatedByEmail: currentUser.email } : {}),
          ...(notes ? { notes } : {}),
        });
        await setDoc(
          doc(db, 'product_internal_costs', costPayload.productId),
          costPayload
        );
        setPrivateProductCosts((prev) => ({
          ...prev,
          [costPayload.productId]: costPayload.costPrice,
        }));
      } else {
        try {
          await deleteDoc(doc(db, 'product_internal_costs', productId));
        } catch {
          // Documento pode não existir ainda
        }
        setPrivateProductCosts((prev) => {
          if (!(productId in prev)) return prev;
          const next = { ...prev };
          delete next[productId];
          return next;
        });
      }
    },
    [currentUser, currentUserRole]
  );

  const handleSaveProduct = async (productData: {
    id: string;
    sku: string;
    name: string;
    brand?: string;
    ncm?: string;
    cest?: string;
    fiscalOrigin?: string;
    defaultCsosn?: string;
    defaultCfop?: string;
    fiscalUnit?: string;
    oem: string;
    category: string;
    system: string;
    vehicleModel: string;
    vehicleYear: string;
    licensePlate: string;
    chassis: string;
    application: string;
    stock: number;
    demo: boolean;
    madeToOrder?: boolean;
    costPrice?: number;
    referencePrice?: number;
  }): Promise<{ ok: boolean; errorMessage?: string }> => {
    setIsSavingProduct(true);
    setProductSaveError(null);

    const isEditing =
      Boolean(editingProduct) || products.some((p) => p.id === productData.id);
    const previousProduct = products.find((p) => p.id === productData.id);

    const nextSeq = !isEditing
      ? getNextSequentialProductCode(products, productCodeLastNumber)
      : null;

    const resolvedProductData = nextSeq
      ? {
          ...productData,
          id: nextSeq.formattedCode,
          sku: nextSeq.formattedCode,
        }
      : productData;

    const payload = toFirestoreProductPayload(resolvedProductData);

    try {
      // 1. Persiste dados públicos (incluindo referencePrice real, SEM costPrice) em `products`
      await setDoc(doc(db, 'products', payload.id), payload);

      // 2. Persiste (ou remove) o custo interno na coleção privada `product_internal_costs`
      await persistPrivateProductCost(
        payload.id,
        resolvedProductData.costPrice,
        isEditing
          ? 'Atualizado no cadastro de produto'
          : 'Cadastrado na criação do produto'
      );

      deletedProductIdsRef.current.delete(payload.id);
      deletedProductIdsRef.current.delete(payload.sku);
      try {
        localStorage.setItem(
          DELETED_PRODUCTS_STORAGE_KEY,
          JSON.stringify(Array.from(deletedProductIdsRef.current))
        );
      } catch {
        // Ignore
      }

      const savedPublicProduct: Product = {
        ...payload,
        application: resolvedProductData.application,
        vehicleModel: resolvedProductData.vehicleModel,
        vehicleYear: resolvedProductData.vehicleYear,
        licensePlate: resolvedProductData.licensePlate,
        chassis: resolvedProductData.chassis,
        stockStatus: resolvedProductData.madeToOrder
          ? 'Sob Encomenda'
          : getStockStatusFromQuantity(payload.stock),
        madeToOrder: Boolean(resolvedProductData.madeToOrder),
        ...(typeof payload.referencePrice === 'number'
          ? { referencePrice: payload.referencePrice }
          : {}),
      };

      setRawProducts((prev) => {
        const exists = prev.some((p) => p.id === payload.id);
        const next = stripCostPriceFromProductsCache(
          (exists
            ? prev.map((p) => (p.id === payload.id ? savedPublicProduct : p))
            : [savedPublicProduct, ...prev]
          ).sort(compareProductCodes)
        );
        try {
          localStorage.setItem(PRODUCTS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore
        }
        return next;
      });

      if (nextSeq) {
        void persistProductCodeCounter(nextSeq.codeNumber, true);
      }

      const vehicleSummary = `${resolvedProductData.vehicleModel} (${resolvedProductData.vehicleYear})${
        resolvedProductData.licensePlate
          ? ` · Placa ${resolvedProductData.licensePlate}`
          : ''
      }`;
      const unitLabel = payload.fiscalUnit || 'un.';

      appendEvent({
        category: 'Produtos',
        action: isEditing
          ? 'Cadastro de Produto Atualizado'
          : 'Novo Produto Cadastrado',
        description: isEditing
          ? `Peça "${payload.name}" atualizada para ${vehicleSummary}.`
          : `Peça "${payload.name}" cadastrada com código automático ${payload.sku} para ${vehicleSummary}.`,
        reference: payload.sku,
        delta:
          isEditing && previousProduct
            ? `Estoque: ${formatQuantityBr(previousProduct.stock)} ${unitLabel} → ${formatQuantityBr(payload.stock)} ${unitLabel}`
            : `Saldo inicial: ${formatQuantityBr(payload.stock)} ${unitLabel}`,
      });

      setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
      setEditingProduct(null);
      navigateToTab('catalog');
      return { ok: true };
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.WRITE,
        `products/${payload.id}`
      );
      setProductSaveError(friendly);
      return { ok: false, errorMessage: friendly };
    } finally {
      setIsSavingProduct(false);
    }
  };

  const handleDeleteProduct = async (
    productId: string
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    const removedProduct = products.find(
      (p) => p.id === productId || p.sku === productId
    );
    const highWaterBeforeDelete = getHighestSequentialProductCode(
      removedProduct ? [removedProduct, ...products] : products,
      productCodeLastNumber
    );

    try {
      await deleteDoc(doc(db, 'products', productId));
      // Remove também eventual documento privado de custo interno
      await persistPrivateProductCost(productId, undefined);

      if (highWaterBeforeDelete > 0) {
        void persistProductCodeCounter(highWaterBeforeDelete, true);
      }

      deletedProductIdsRef.current.add(productId);
      if (removedProduct?.sku) {
        deletedProductIdsRef.current.add(removedProduct.sku);
      }
      try {
        localStorage.setItem(
          DELETED_PRODUCTS_STORAGE_KEY,
          JSON.stringify(Array.from(deletedProductIdsRef.current))
        );
      } catch {
        // Ignore
      }

      setRawProducts((prev) => {
        const next = stripCostPriceFromProductsCache(
          prev.filter((p) => p.id !== productId && p.sku !== productId)
        );
        try {
          localStorage.setItem(PRODUCTS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore
        }
        return next;
      });

      appendEvent({
        category: 'Produtos',
        action: 'Produto Removido do Catálogo',
        description: removedProduct
          ? `A peça "${removedProduct.name}" foi excluída do catálogo e do Firestore.`
          : `A peça de código ${productId} foi excluída do catálogo e do Firestore.`,
        reference: removedProduct?.sku || productId,
        delta: 'Removido',
      });

      setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
      return { ok: true };
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.DELETE,
        `products/${productId}`
      );
      return { ok: false, errorMessage: friendly };
    }
  };

  const handleQuickStockChange = async (
    product: Product,
    nextStock: number
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    const previousStock = roundQuantity(product.stock ?? 0, 4);
    const safeStock = Math.min(
      1000000,
      Math.max(0, roundQuantity(Number(nextStock) || 0, 4))
    );
    if (previousStock === safeStock) return { ok: true };

    const payload = toFirestoreProductPayload({
      ...product,
      stock: safeStock,
    });

    try {
      // Migra silenciosamente eventual custo legado antes de gravar payload público sem costPrice
      if (
        typeof product.costPrice === 'number' &&
        Number.isFinite(product.costPrice) &&
        product.costPrice >= 0 &&
        privateProductCosts[product.id] === undefined
      ) {
        await persistPrivateProductCost(
          product.id,
          product.costPrice,
          'Migração automática de custo interno para coleção privada'
        );
      }

      await setDoc(doc(db, 'products', payload.id), payload);

      setRawProducts((prev) =>
        prev.map((p) =>
          p.id === payload.id
            ? {
                ...p,
                stock: safeStock,
                stockStatus: p.madeToOrder
                  ? 'Sob Encomenda'
                  : getStockStatusFromQuantity(safeStock),
              }
            : p
        )
      );

      const unitLabel = product.fiscalUnit || 'un.';
      appendEvent({
        category: 'Estoque',
        action:
          safeStock > previousStock
            ? 'Entrada / Aumento de Saldo em Estoque'
            : 'Baixa / Redução de Saldo em Estoque',
        description: `Ajuste de saldo físico para "${product.name}" (${product.category}).`,
        reference: product.sku,
        delta: `${formatQuantityBr(previousStock)} ${unitLabel} → ${formatQuantityBr(safeStock)} ${unitLabel}`,
      });

      setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
      return { ok: true };
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.UPDATE,
        `products/${payload.id}`
      );
      return { ok: false, errorMessage: friendly };
    }
  };

  const handleBatchDeleteProducts = async (
    productIds: string[]
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    const { deletedProducts } = applyBatchDeleteProducts(products, productIds);
    if (deletedProducts.length === 0) return { ok: true };

    const highWaterBeforeBatchDelete = getHighestSequentialProductCode(
      products,
      productCodeLastNumber
    );
    if (highWaterBeforeBatchDelete > 0) {
      void persistProductCodeCounter(highWaterBeforeBatchDelete, true);
    }

    const succeededIds = new Set<string>();
    const failedSkus: string[] = [];

    for (const prod of deletedProducts) {
      try {
        await deleteDoc(doc(db, 'products', prod.id));
        await persistPrivateProductCost(prod.id, undefined);
        succeededIds.add(prod.id);
        deletedProductIdsRef.current.add(prod.id);
        deletedProductIdsRef.current.add(prod.sku);
      } catch (error) {
        failedSkus.push(prod.sku);
        reportFirestoreError(
          error,
          OperationType.DELETE,
          `products/${prod.id}`
        );
      }
    }

    if (succeededIds.size > 0) {
      setRawProducts((prev) => {
        const remaining = stripCostPriceFromProductsCache(
          prev.filter((p) => !succeededIds.has(p.id))
        );
        try {
          localStorage.setItem(
            DELETED_PRODUCTS_STORAGE_KEY,
            JSON.stringify(Array.from(deletedProductIdsRef.current))
          );
          localStorage.setItem(
            PRODUCTS_STORAGE_KEY,
            JSON.stringify(remaining)
          );
        } catch {
          // Ignore
        }
        return remaining;
      });

      const deletedList = deletedProducts.filter((p) => succeededIds.has(p.id));
      const skuPreview = deletedList
        .slice(0, 4)
        .map((p) => p.sku)
        .join(', ');

      appendEvent({
        category: 'Produtos',
        action: 'Exclusão em Lote de Produtos no Catálogo',
        description: `${deletedList.length} peça(s) excluída(s) em lote no Firestore (${skuPreview}${deletedList.length > 4 ? '...' : ''}).`,
        reference: `${deletedList.length} SKUs`,
        delta: `-${deletedList.length} registro(s)`,
      });
      setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
    }

    if (failedSkus.length > 0) {
      return {
        ok: false,
        errorMessage: `Falha ao excluir ${failedSkus.length} peça(s) no Firestore (${failedSkus.slice(0, 4).join(', ')}).`,
      };
    }
    return { ok: true };
  };

  const handleBatchUpdateCategory = async (
    productIds: string[],
    newCategory: string
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    const { affectedProducts } = applyBatchCategoryUpdate(
      products,
      productIds,
      newCategory
    );
    if (affectedProducts.length === 0) return { ok: true };

    const succeededMap = new Map<string, Product>();
    const failedSkus: string[] = [];

    for (const prod of affectedProducts) {
      const payload = toFirestoreProductPayload(prod);
      try {
        if (
          typeof prod.costPrice === 'number' &&
          Number.isFinite(prod.costPrice) &&
          prod.costPrice >= 0 &&
          privateProductCosts[prod.id] === undefined
        ) {
          await persistPrivateProductCost(
            prod.id,
            prod.costPrice,
            'Migração automática de custo interno para coleção privada'
          );
        }
        await setDoc(doc(db, 'products', payload.id), payload);
        succeededMap.set(prod.id, prod);
      } catch (error) {
        failedSkus.push(prod.sku);
        reportFirestoreError(
          error,
          OperationType.UPDATE,
          `products/${payload.id}`
        );
      }
    }

    if (succeededMap.size > 0) {
      setRawProducts((prev) => {
        const next = stripCostPriceFromProductsCache(
          prev.map((p) => succeededMap.get(p.id) ?? p)
        );
        try {
          localStorage.setItem(PRODUCTS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore
        }
        return next;
      });

      appendEvent({
        category: 'Produtos',
        action: 'Categoria Alterada em Lote no Catálogo',
        description: `${succeededMap.size} peça(s) movida(s) em lote para a categoria "${newCategory}" no Firestore.`,
        reference: `${succeededMap.size} SKUs`,
        delta: newCategory,
      });
      setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
    }

    if (failedSkus.length > 0) {
      return {
        ok: false,
        errorMessage: `Falha ao atualizar categoria de ${failedSkus.length} peça(s) (${failedSkus.slice(0, 4).join(', ')}).`,
      };
    }
    return { ok: true };
  };

  const applyFinancialSyncPlan = async (
    plan: FinancialSyncPlan,
    auditContext: { action: string; reference: string; description?: string }
  ): Promise<{ upsertedCount: number; canceledCount: number }> => {
    const combined = [...plan.upsert, ...plan.cancel];
    if (combined.length === 0) {
      return { upsertedCount: 0, canceledCount: 0 };
    }
    try {
      const CHUNK = 400;
      for (let i = 0; i < combined.length; i += CHUNK) {
        const slice = combined.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        for (const item of slice) {
          const safeId = normalizeRegistrationDocId(item.id, 'FIN');
          batch.set(
            doc(db, 'financial_entries', safeId),
            toFirestoreFinancialEntryPayload({ ...item, id: safeId })
          );
        }
        await batch.commit();
      }

      const byId = new Map<string, FinancialEntry>();
      for (const existing of latestFinancialEntriesRef.current) {
        byId.set(existing.id, existing);
      }
      for (const item of combined) {
        const safeId = normalizeRegistrationDocId(item.id, 'FIN');
        byId.set(safeId, { ...item, id: safeId });
      }
      const nextEntries = Array.from(byId.values());
      latestFinancialEntriesRef.current = nextEntries;
      setFinancialEntries(nextEntries);

      const summaryParts: string[] = [];
      if (plan.upsert.length > 0) {
        summaryParts.push(
          `${plan.upsert.length} lançamento(s) criado(s)/atualizado(s)`
        );
      }
      if (plan.cancel.length > 0) {
        summaryParts.push(`${plan.cancel.length} lançamento(s) cancelado(s)`);
      }

      appendEvent({
        category: 'Orçamentos',
        action: auditContext.action,
        reference: auditContext.reference,
        description:
          auditContext.description ||
          `Sincronização financeira automática: ${summaryParts.join(' · ')}.`,
        delta: summaryParts.join(' · '),
      });

      return {
        upsertedCount: plan.upsert.length,
        canceledCount: plan.cancel.length,
      };
    } catch (error) {
      reportFirestoreError(error, OperationType.WRITE, 'financial_entries');
      return { upsertedCount: 0, canceledCount: 0 };
    }
  };

  // ===========================================================================
  // HANDLERS TRANSACIONAIS CANÔNICOS (MÁQUINA DE ESTADOS, PROPOSTA, MIGRAÇÃO)
  // ===========================================================================
  const getCurrentActorContext = (options?: {
    reason?: string;
    authorizedByAdmin?: boolean;
  }) => ({
    uid: currentUser?.uid || 'admin',
    email: currentUser?.email || 'admin@temdetudo',
    role: 'admin' as const,
    reason: options?.reason,
    authorizedByAdmin: options?.authorizedByAdmin,
  });

  const handleTransitionOrderStatus = async (
    order: Order,
    targetStatus: CanonicalQuoteStatus,
    options?: {
      reason?: string;
      authorizedByAdmin?: boolean;
      skipCrossModuleSync?: boolean;
    }
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    const canonicalId =
      order.canonicalId ||
      order.solicitacaoId ||
      order.id.replace(/^ord-from-/, '');
    const previousOrderStatus = getEffectiveCanonicalStatus(order);
    const expectedVersion = Math.max(1, Number(order.version ?? 1) || 1);

    setOrdersOperationFeedback(null);

    try {
      const result = await executeCanonicalStatusTransition(canonicalAdapter, {
        canonicalId,
        targetStatus,
        expectedVersion,
        actor: getCurrentActorContext(options),
      });

      if (!result.ok) {
        const type =
          result.errorCode === 'CONCURRENCY_CONFLICT' ? 'conflict' : 'error';
        const message =
          result.message || 'Falha ao executar transição de status.';
        setOrdersOperationFeedback({ type, message });
        if (result.errorCode === 'INSUFFICIENT_STOCK') {
          appendEvent({
            category: 'Estoque',
            action: 'Venda Bloqueada por Estoque Insuficiente',
            description: message,
            reference: order.protocol,
            delta: 'Bloqueio transacional',
          });
        }
        return { ok: false, errorMessage: message };
      }

      const effectiveOrderForFinancial = result.record
        ? canonicalQuoteToOrder(result.record)
        : order;

      if (result.record) {
        setOrders((prev) =>
          prev.map((o) =>
            (o.canonicalId || o.solicitacaoId || o.id) === canonicalId
              ? {
                  ...effectiveOrderForFinancial,
                  recognizedDuplicateIds:
                    o.recognizedDuplicateIds ||
                    effectiveOrderForFinancial.recognizedDuplicateIds,
                }
              : o
          )
        );
      }

      const orderFinancialPlan = planOrderFinancialSync({
        order: effectiveOrderForFinancial,
        action: 'status_changed',
        targetStatus,
        existingEntries: latestFinancialEntriesRef.current,
        linkedBids: publicBids,
        linkedServiceOrders: serviceOrders,
        reason: options?.reason,
        saleDateIso: getTodayIsoDate(),
      });
      await applyFinancialSyncPlan(orderFinancialPlan, {
        action:
          targetStatus === 'venda_concluida'
            ? 'Financeiro Sincronizado (Venda Concluída)'
            : 'Financeiro Estornado/Cancelado (Mudança de Status)',
        reference: effectiveOrderForFinancial.protocol || canonicalId,
      });

      // Sincronização bidirecional automática Pedido -> Licitações e OS vinculadas
      if (!options?.skipCrossModuleSync) {
        const syncNowIso = new Date().toISOString();
        const bidSyncPlans = planLinkedBidsSyncFromOrderStatus({
          order: effectiveOrderForFinancial,
          targetOrderStatus: targetStatus,
          previousOrderStatus,
          bids: publicBids,
          nowIso: syncNowIso,
        });
        for (const plan of bidSyncPlans) {
          try {
            await setDoc(
              doc(db, 'public_bids', plan.bid.id),
              toFirestorePublicBidPayload(plan.updatedBid)
            );
            appendEvent({
              category: 'Sistema',
              action: 'Licitação Sincronizada pelo Pedido',
              description: plan.reason,
              reference: plan.bid.processNumber || plan.bid.id,
              delta: `${plan.previousStatus} → ${plan.nextStatus}`,
            });
          } catch (syncErr) {
            reportFirestoreError(
              syncErr,
              OperationType.WRITE,
              `public_bids/${plan.bid.id}`
            );
          }
        }

        const osSyncPlans = planLinkedServiceOrdersSyncFromOrderStatus({
          order: effectiveOrderForFinancial,
          targetOrderStatus: targetStatus,
          previousOrderStatus,
          serviceOrders,
          nowIso: syncNowIso,
        });
        for (const plan of osSyncPlans) {
          try {
            await setDoc(
              doc(db, 'service_orders', plan.serviceOrder.id),
              toFirestoreServiceOrderPayload(plan.updatedServiceOrder)
            );
            appendEvent({
              category: 'Orçamentos',
              action: 'OS Sincronizada pelo Pedido',
              description: plan.reason,
              reference: plan.serviceOrder.osNumber || plan.serviceOrder.id,
              delta: `${plan.previousStatus} → ${plan.nextStatus}`,
            });
          } catch (syncErr) {
            reportFirestoreError(
              syncErr,
              OperationType.WRITE,
              `service_orders/${plan.serviceOrder.id}`
            );
          }
        }
      }

      appendEvent({
        category: 'Orçamentos',
        action: options?.authorizedByAdmin
          ? 'Transição Crítica Autorizada por Administrador'
          : 'Status Comercial Atualizado (Máquina de Estados)',
        description: `${order.customerName} (${order.protocol}) avançou para "${CANONICAL_STATUS_METADATA[targetStatus].label}"${
          options?.reason ? ` — Motivo: ${options.reason}` : ''
        }.`,
        reference: order.protocol,
        delta: `${CANONICAL_STATUS_METADATA[previousOrderStatus].shortLabel} → ${CANONICAL_STATUS_METADATA[targetStatus].shortLabel}`,
      });

      if (
        result.deductedStockSummary &&
        result.deductedStockSummary.length > 0
      ) {
        const summaryText = result.deductedStockSummary
          .map(
            (d) =>
              `${d.sku}: ${d.previousStock} un. → ${d.newStock} un. (-${d.deductedQuantity} un.)`
          )
          .join(' · ');
        appendEvent({
          category: 'Estoque',
          action: 'Baixa Transacional Idempotente de Estoque',
          description: `Venda concluída para ${order.protocol} (${order.customerName})${
            result.stockOperationId ? ` [${result.stockOperationId}]` : ''
          }: ${summaryText}.`,
          reference: result.stockOperationId || order.protocol,
          delta: summaryText,
        });
      }

      if (
        result.reversedStockSummary &&
        result.reversedStockSummary.length > 0
      ) {
        const reversalText = result.reversedStockSummary
          .map(
            (r) =>
              `${r.sku}: ${r.previousStock} un. → ${r.newStock} un. (+${Math.abs(r.deductedQuantity)} un.)`
          )
          .join(' · ');
        appendEvent({
          category: 'Estoque',
          action: 'Estorno Transacional de Estoque por Cancelamento',
          description: `Cancelamento de venda concluída ${order.protocol} (${order.customerName})${
            result.stockOperationId ? ` [${result.stockOperationId}]` : ''
          }: ${reversalText}.`,
          reference: result.stockOperationId || order.protocol,
          delta: reversalText,
        });
        setOrdersOperationFeedback({
          type: 'success',
          message: `Venda cancelada com estorno atômico de estoque (${result.stockOperationId || 'estorno gravado'}): ${reversalText}.`,
        });
      }

      if (result.partialMirrorFailure) {
        setOrdersOperationFeedback({
          type: 'conflict',
          message: `Status salvo em solicitacoes_orcamento/${canonicalId}, porém o espelho em orders ficou pendente de recuperação. Use "Reconciliar Espelho" para concluir.`,
        });
      } else {
        setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
      }

      return { ok: true };
    } catch (error) {
      const message = reportFirestoreError(
        error,
        OperationType.UPDATE,
        `solicitacoes_orcamento/${canonicalId}`
      );
      setOrdersOperationFeedback({ type: 'error', message });
      return { ok: false, errorMessage: message };
    }
  };

  const handleSaveService = async (
    draft: Omit<ServiceItem, 'id' | 'createdAt' | 'updatedAt'>,
    editingId?: string
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      const nowIso = new Date().toISOString();
      const targetId = editingId || normalizeServiceId(draft.code);
      const existing = services.find((s) => s.id === targetId);
      const serviceRecord: ServiceItem = {
        id: targetId,
        code: draft.code.trim().toUpperCase(),
        name: draft.name.trim(),
        category: draft.category.trim(),
        defaultPrice: Math.max(0, Number(draft.defaultPrice) || 0),
        ...(draft.estimatedDuration?.trim()
          ? { estimatedDuration: draft.estimatedDuration.trim() }
          : {}),
        ...(draft.description?.trim()
          ? { description: draft.description.trim() }
          : {}),
        active: draft.active,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      const payload = toFirestoreServicePayload(serviceRecord);
      await setDoc(doc(db, 'services', targetId), payload);
      appendEvent({
        category: 'Sistema',
        action: editingId ? 'Serviço Atualizado' : 'Serviço Cadastrado',
        description: `${serviceRecord.code} — ${serviceRecord.name} (${formatCurrencyBRL(serviceRecord.defaultPrice)}).`,
        reference: targetId,
      });
      return {
        ok: true,
        message: editingId
          ? `Serviço "${serviceRecord.name}" atualizado no banco de dados.`
          : `Serviço "${serviceRecord.name}" cadastrado com sucesso.`,
      };
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, 'services');
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao salvar serviço: ${err.message}`
            : 'Não foi possível salvar o serviço no Firestore.',
      };
    }
  };

  const handleToggleServiceActive = async (
    svc: ServiceItem
  ): Promise<{ ok: boolean; message: string }> => {
    return handleSaveService(
      {
        code: svc.code,
        name: svc.name,
        category: svc.category,
        defaultPrice: svc.defaultPrice,
        estimatedDuration: svc.estimatedDuration,
        description: svc.description,
        active: !svc.active,
      },
      svc.id
    );
  };

  const handleDeleteService = async (
    svc: ServiceItem
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      await deleteDoc(doc(db, 'services', svc.id));
      appendEvent({
        category: 'Sistema',
        action: 'Serviço Removido',
        description: `Serviço ${svc.code} — ${svc.name} removido do catálogo de serviços.`,
        reference: svc.id,
      });
      return {
        ok: true,
        message: `Serviço "${svc.name}" excluído do cadastro.`,
      };
    } catch (err) {
      reportFirestoreError(err, OperationType.DELETE, `services/${svc.id}`);
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao excluir serviço: ${err.message}`
            : 'Não foi possível excluir o serviço.',
      };
    }
  };

  const handleSeedSuggestedServices = async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    try {
      const nowIso = new Date().toISOString();
      const batch = writeBatch(db);
      SUGGESTED_WORKSHOP_SERVICES.forEach((tpl, idx) => {
        const code = `SRV-${String(idx + 1).padStart(2, '0')}`;
        const id = normalizeServiceId(code);
        const record: ServiceItem = {
          id,
          code,
          ...tpl,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        batch.set(doc(db, 'services', id), toFirestoreServicePayload(record));
      });
      await batch.commit();
      appendEvent({
        category: 'Sistema',
        action: 'Modelos de Serviços Carregados',
        description: `${SUGGESTED_WORKSHOP_SERVICES.length} serviços padrão de oficina adicionados pelo operador.`,
      });
      return {
        ok: true,
        message: `${SUGGESTED_WORKSHOP_SERVICES.length} modelos de serviços de oficina carregados com sucesso!`,
      };
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, 'services');
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao carregar modelos: ${err.message}`
            : 'Não foi possível carregar os modelos de serviços.',
      };
    }
  };

  const handleExecuteCsvSpreadsheetImport = async (
    plan: CsvImportPlan,
    onProgress: (info: { processed: number; total: number; phase: string }) => void
  ): Promise<CsvImportExecutionResult> => {
    const actionableRows = plan.rows.filter(
      (r) => (r.status === 'create' || r.status === 'update') && r.payload
    );
    const total = actionableRows.length;
    if (total === 0) {
      return {
        ok: true,
        createdCount: 0,
        updatedCount: 0,
        skippedCount: plan.stats.skipCount,
        failedCount: plan.stats.errorCount,
      };
    }

    const CHUNK_SIZE = 150;
    let createdCount = 0;
    let updatedCount = 0;
    let failedCount = plan.stats.errorCount;
    let processed = 0;
    let deletedIdsChanged = false;
    const nowIso = new Date().toISOString();
    const actorUid = currentUser?.uid || 'admin';
    const actorEmail = currentUser?.email || undefined;
    const allowInternalCosts = canEditInternalCosts(currentUserRole);

    try {
      if (plan.entityType === 'products') {
        const { publicProductWrites, privateCostWrites } =
          buildProductImportFirestoreWrites(plan, {
            actorUid,
            actorEmail,
            canWriteInternalCosts: allowInternalCosts,
            nowIso,
            notes: 'Importado via planilha CSV/XLSX · Matrix',
          });

        const costWriteByDocId = new Map(
          privateCostWrites.map((entry) => [entry.docId, entry])
        );
        const totalOps = publicProductWrites.length;
        const totalBatches = Math.max(1, Math.ceil(totalOps / CHUNK_SIZE));

        for (let i = 0; i < publicProductWrites.length; i += CHUNK_SIZE) {
          const slice = publicProductWrites.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          const batchNum = Math.floor(i / CHUNK_SIZE) + 1;

          onProgress({
            processed,
            total: totalOps,
            phase: `Gravando lote ${batchNum} de ${totalBatches} no Firestore...`,
          });

          for (const item of slice) {
            // /products nunca recebe costPrice; custo é isolado em /product_internal_costs
            batch.set(doc(db, 'products', item.docId), item.data);
            const costEntry = costWriteByDocId.get(item.docId);
            if (costEntry && allowInternalCosts) {
              batch.set(
                doc(db, 'product_internal_costs', costEntry.docId),
                costEntry.data
              );
            }
            if (deletedProductIdsRef.current.delete(item.docId)) {
              deletedIdsChanged = true;
            }
            if (deletedProductIdsRef.current.delete(item.data.sku)) {
              deletedIdsChanged = true;
            }
          }

          await batch.commit();
          processed += slice.length;
          onProgress({
            processed,
            total: totalOps,
            phase:
              processed >= totalOps
                ? 'Finalizando sincronização...'
                : `Gravado ${processed} de ${totalOps} produto(s)...`,
          });
        }

        createdCount = plan.stats.createCount;
        updatedCount = plan.stats.updateCount;
      } else {
        // Deduplica por ID dentro do lote (última linha prevalece) evitando escritas duplicadas
        const dedupedRowsMap = new Map<string, (typeof actionableRows)[number]>();
        for (const row of actionableRows) {
          const recId = (row.payload as { id: string }).id;
          dedupedRowsMap.set(recId, row);
        }
        const dedupedRows = Array.from(dedupedRowsMap.values());
        const totalDeduped = dedupedRows.length;

        for (let i = 0; i < dedupedRows.length; i += CHUNK_SIZE) {
          const slice = dedupedRows.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          const batchNum = Math.floor(i / CHUNK_SIZE) + 1;
          const totalBatches = Math.max(1, Math.ceil(totalDeduped / CHUNK_SIZE));

          onProgress({
            processed,
            total: totalDeduped,
            phase: `Gravando lote ${batchNum} de ${totalBatches} no Firestore...`,
          });

          for (const row of slice) {
            if (plan.entityType === 'customers') {
              const cRecord = row.payload as CustomerItem;
              batch.set(
                doc(db, 'customers', cRecord.id),
                toFirestoreCustomerPayload(cRecord)
              );
            } else if (plan.entityType === 'suppliers') {
              const sRecord = row.payload as SupplierItem;
              batch.set(
                doc(db, 'suppliers', sRecord.id),
                toFirestoreSupplierPayload(sRecord)
              );
            } else {
              const fRecord = row.payload as FinancialEntry;
              batch.set(
                doc(db, 'financial_entries', fRecord.id),
                toFirestoreFinancialEntryPayload(fRecord)
              );
            }
          }

          await batch.commit();
          processed += slice.length;
          onProgress({
            processed,
            total: totalDeduped,
            phase:
              processed >= totalDeduped
                ? 'Finalizando sincronização...'
                : `Gravado ${processed} de ${totalDeduped} registro(s)...`,
          });
        }

        createdCount = plan.stats.createCount;
        updatedCount = plan.stats.updateCount;
      }

      if (deletedIdsChanged) {
        try {
          localStorage.setItem(
            DELETED_PRODUCTS_STORAGE_KEY,
            JSON.stringify(Array.from(deletedProductIdsRef.current))
          );
        } catch {
          // Ignore storage quota
        }
      }

      if (
        plan.entityType === 'products' &&
        plan.highestAllocatedSeqNumber > productCodeLastNumber
      ) {
        void persistProductCodeCounter(plan.highestAllocatedSeqNumber, true);
      }

      appendEvent({
        category: plan.entityType === 'products' ? 'Produtos' : 'Sistema',
        action: `Importação CSV / Matrix (${CSV_ENTITY_LABELS[plan.entityType]})`,
        description: `${createdCount} cadastrado(s), ${updatedCount} atualizado(s), ${plan.stats.skipCount} ignorado(s) e ${failedCount} erro(s) via planilha CSV.`,
        reference: `${createdCount + updatedCount} aplicados`,
      });

      setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));

      return {
        ok: true,
        createdCount,
        updatedCount,
        skippedCount: plan.stats.skipCount,
        failedCount,
      };
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.WRITE,
        `csv_import/${plan.entityType}`
      );
      return {
        ok: false,
        createdCount,
        updatedCount,
        skippedCount: plan.stats.skipCount,
        failedCount: failedCount + Math.max(0, total - processed),
        errorMessage: friendly,
      };
    }
  };

  const handleSaveCustomer = async (
    draft: Omit<CustomerItem, 'id' | 'createdAt' | 'updatedAt'>,
    editingId?: string
  ): Promise<{ ok: boolean; message: string; customer?: CustomerItem }> => {
    try {
      const nowIso = new Date().toISOString();
      const targetId =
        editingId ||
        normalizeRegistrationDocId(
          `CLI-${draft.document || draft.name}-${Date.now().toString(36)}`,
          'CLI'
        );
      const existing = customers.find((c) => c.id === targetId);
      const customerRecord: CustomerItem = {
        id: targetId,
        customerType: draft.customerType,
        name: draft.name.trim(),
        ...(draft.tradeName?.trim() ? { tradeName: draft.tradeName.trim() } : {}),
        ...(draft.document?.trim() ? { document: draft.document.trim() } : {}),
        ...(draft.stateRegistration?.trim()
          ? { stateRegistration: draft.stateRegistration.trim() }
          : {}),
        ...(draft.phone?.trim() ? { phone: draft.phone.trim() } : {}),
        ...(draft.contactName?.trim()
          ? { contactName: draft.contactName.trim() }
          : {}),
        ...(draft.email?.trim() ? { email: draft.email.trim() } : {}),
        ...(draft.zipCode?.trim() ? { zipCode: draft.zipCode.trim() } : {}),
        ...(draft.address?.trim() ? { address: draft.address.trim() } : {}),
        ...(draft.neighborhood?.trim()
          ? { neighborhood: draft.neighborhood.trim() }
          : {}),
        ...(draft.cityState?.trim() ? { cityState: draft.cityState.trim() } : {}),
        fleet: Array.isArray(draft.fleet) ? draft.fleet : [],
        ...(draft.notes?.trim() ? { notes: draft.notes.trim() } : {}),
        active: draft.active,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };
      const payload = toFirestoreCustomerPayload(customerRecord);
      await setDoc(doc(db, 'customers', targetId), payload);
      appendEvent({
        category: 'Sistema',
        action: editingId ? 'Cliente Atualizado' : 'Cliente Cadastrado',
        description: `Cliente "${customerRecord.name}" (${customerRecord.fleet.length} veículo(s) na frota) ${editingId ? 'atualizado' : 'cadastrado'} no ERP.`,
        reference: targetId,
      });
      return {
        ok: true,
        customer: customerRecord,
        message: editingId
          ? `Cliente "${customerRecord.name}" atualizado com sucesso.`
          : `Cliente "${customerRecord.name}" cadastrado com sucesso.`,
      };
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, 'customers');
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao salvar cliente: ${err.message}`
            : 'Não foi possível salvar o cliente no Firestore.',
      };
    }
  };

  const handleToggleCustomerActive = async (
    customer: CustomerItem
  ): Promise<{ ok: boolean; message: string }> => {
    return handleSaveCustomer(
      {
        customerType: customer.customerType,
        name: customer.name,
        tradeName: customer.tradeName,
        document: customer.document,
        stateRegistration: customer.stateRegistration,
        phone: customer.phone,
        contactName: customer.contactName,
        email: customer.email,
        zipCode: customer.zipCode,
        address: customer.address,
        neighborhood: customer.neighborhood,
        cityState: customer.cityState,
        fleet: customer.fleet,
        notes: customer.notes,
        active: !customer.active,
      },
      customer.id
    );
  };

  const handleDeleteCustomer = async (
    customer: CustomerItem
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      await deleteDoc(doc(db, 'customers', customer.id));
      appendEvent({
        category: 'Sistema',
        action: 'Cliente Removido',
        description: `Cliente "${customer.name}" removido do cadastro.`,
        reference: customer.id,
      });
      return {
        ok: true,
        message: `Cliente "${customer.name}" excluído do cadastro.`,
      };
    } catch (err) {
      reportFirestoreError(err, OperationType.DELETE, `customers/${customer.id}`);
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao excluir cliente: ${err.message}`
            : 'Não foi possível excluir o cliente.',
      };
    }
  };

  const handleQuickSaveCustomerFromQuote = async (input: {
    selectedCustomerId?: string;
    name: string;
    document?: string;
    phone?: string;
    contactName?: string;
    zipCode?: string;
    address?: string;
    neighborhood?: string;
    cityState?: string;
    customerType?: CustomerType;
    vehicle?: {
      model?: string;
      engine?: string;
      year?: string;
      licensePlate?: string;
      chassis?: string;
    };
  }): Promise<{ ok: boolean; message: string; customer?: CustomerItem }> => {
    const trimmedName = input.name.trim();
    if (trimmedName.length < 2) {
      return {
        ok: false,
        message: 'Informe o nome do cliente antes de salvar no cadastro.',
      };
    }

    const existing = findMatchingCustomer(customers, {
      id: input.selectedCustomerId,
      document: input.document,
      name: trimmedName,
      licensePlate: input.vehicle?.licensePlate,
    });

    const draft = buildCustomerDraftFromQuoteInput({
      existing,
      name: trimmedName,
      document: input.document,
      phone: input.phone,
      contactName: input.contactName,
      zipCode: input.zipCode,
      address: input.address,
      neighborhood: input.neighborhood,
      cityState: input.cityState,
      customerType: input.customerType,
      vehicle: input.vehicle,
    });

    const result = await handleSaveCustomer(draft, existing?.id);
    if (!result.ok) return result;
    const fleetCount = result.customer?.fleet.length ?? draft.fleet.length;
    return {
      ...result,
      message: existing
        ? `Cliente "${draft.name}" atualizado no cadastro (${fleetCount} veículo(s) na frota).`
        : `Cliente "${draft.name}" salvo no cadastro (${fleetCount} veículo(s) na frota).`,
    };
  };

  const handleSaveSupplier = async (
    draft: Omit<SupplierItem, 'id' | 'createdAt' | 'updatedAt'>,
    editingId?: string
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      const nowIso = new Date().toISOString();
      const targetId =
        editingId ||
        normalizeRegistrationDocId(
          `FORN-${draft.document || draft.name}-${Date.now().toString(36)}`,
          'FORN'
        );
      const existing = suppliers.find((s) => s.id === targetId);
      const supplierRecord: SupplierItem = {
        id: targetId,
        name: draft.name.trim(),
        ...(draft.tradeName?.trim() ? { tradeName: draft.tradeName.trim() } : {}),
        ...(draft.document?.trim() ? { document: draft.document.trim() } : {}),
        ...(draft.stateRegistration?.trim()
          ? { stateRegistration: draft.stateRegistration.trim() }
          : {}),
        ...(draft.phone?.trim() ? { phone: draft.phone.trim() } : {}),
        ...(draft.contactName?.trim()
          ? { contactName: draft.contactName.trim() }
          : {}),
        ...(draft.email?.trim() ? { email: draft.email.trim() } : {}),
        ...(draft.zipCode?.trim() ? { zipCode: draft.zipCode.trim() } : {}),
        ...(draft.address?.trim() ? { address: draft.address.trim() } : {}),
        ...(draft.neighborhood?.trim()
          ? { neighborhood: draft.neighborhood.trim() }
          : {}),
        ...(draft.cityState?.trim() ? { cityState: draft.cityState.trim() } : {}),
        ...(draft.categories?.trim()
          ? { categories: draft.categories.trim() }
          : {}),
        ...(draft.deliveryLeadTime?.trim()
          ? { deliveryLeadTime: draft.deliveryLeadTime.trim() }
          : {}),
        ...(draft.paymentTerms?.trim()
          ? { paymentTerms: draft.paymentTerms.trim() }
          : {}),
        ...(draft.notes?.trim() ? { notes: draft.notes.trim() } : {}),
        active: draft.active,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };
      const payload = toFirestoreSupplierPayload(supplierRecord);
      await setDoc(doc(db, 'suppliers', targetId), payload);
      appendEvent({
        category: 'Sistema',
        action: editingId ? 'Fornecedor Atualizado' : 'Fornecedor Cadastrado',
        description: `Fornecedor "${supplierRecord.name}" ${editingId ? 'atualizado' : 'cadastrado'} no ERP.`,
        reference: targetId,
      });
      return {
        ok: true,
        message: editingId
          ? `Fornecedor "${supplierRecord.name}" atualizado com sucesso.`
          : `Fornecedor "${supplierRecord.name}" cadastrado com sucesso.`,
      };
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, 'suppliers');
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao salvar fornecedor: ${err.message}`
            : 'Não foi possível salvar o fornecedor no Firestore.',
      };
    }
  };

  const handleToggleSupplierActive = async (
    supplier: SupplierItem
  ): Promise<{ ok: boolean; message: string }> => {
    return handleSaveSupplier(
      {
        name: supplier.name,
        tradeName: supplier.tradeName,
        document: supplier.document,
        stateRegistration: supplier.stateRegistration,
        phone: supplier.phone,
        contactName: supplier.contactName,
        email: supplier.email,
        zipCode: supplier.zipCode,
        address: supplier.address,
        neighborhood: supplier.neighborhood,
        cityState: supplier.cityState,
        categories: supplier.categories,
        deliveryLeadTime: supplier.deliveryLeadTime,
        paymentTerms: supplier.paymentTerms,
        notes: supplier.notes,
        active: !supplier.active,
      },
      supplier.id
    );
  };

  const handleDeleteSupplier = async (
    supplier: SupplierItem
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      await deleteDoc(doc(db, 'suppliers', supplier.id));
      appendEvent({
        category: 'Sistema',
        action: 'Fornecedor Removido',
        description: `Fornecedor "${supplier.name}" removido do cadastro.`,
        reference: supplier.id,
      });
      return {
        ok: true,
        message: `Fornecedor "${supplier.name}" excluído do cadastro.`,
      };
    } catch (err) {
      reportFirestoreError(err, OperationType.DELETE, `suppliers/${supplier.id}`);
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao excluir fornecedor: ${err.message}`
            : 'Não foi possível excluir o fornecedor.',
      };
    }
  };

  const handleSaveSeller = async (
    draft: Omit<SellerItem, 'id' | 'createdAt' | 'updatedAt'>,
    editingId?: string
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      const nowIso = new Date().toISOString();
      const targetId =
        editingId ||
        normalizeRegistrationDocId(`VEND-${draft.name}`, 'VEND');
      const existing = sellers.find((s) => s.id === targetId);
      const sellerRecord: SellerItem = {
        id: targetId,
        name: draft.name.trim(),
        ...(draft.phone?.trim() ? { phone: draft.phone.trim() } : {}),
        ...(draft.email?.trim() ? { email: draft.email.trim() } : {}),
        active: draft.active,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };
      const payload = toFirestoreSellerPayload(sellerRecord);
      await setDoc(doc(db, 'sellers', targetId), payload);
      appendEvent({
        category: 'Sistema',
        action: editingId ? 'Vendedor Atualizado' : 'Vendedor Cadastrado',
        description: `Vendedor "${sellerRecord.name}" ${editingId ? 'atualizado' : 'cadastrado'} no ERP.`,
        reference: targetId,
      });
      return {
        ok: true,
        message: editingId
          ? `Vendedor "${sellerRecord.name}" atualizado com sucesso.`
          : `Vendedor "${sellerRecord.name}" cadastrado com sucesso.`,
      };
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, 'sellers');
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao salvar vendedor: ${err.message}`
            : 'Não foi possível salvar o vendedor no Firestore.',
      };
    }
  };

  const handleToggleSellerActive = async (
    seller: SellerItem
  ): Promise<{ ok: boolean; message: string }> => {
    return handleSaveSeller(
      {
        name: seller.name,
        phone: seller.phone,
        email: seller.email,
        active: !seller.active,
      },
      seller.id
    );
  };

  const handleDeleteSeller = async (
    seller: SellerItem
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      await deleteDoc(doc(db, 'sellers', seller.id));
      appendEvent({
        category: 'Sistema',
        action: 'Vendedor Removido',
        description: `Vendedor "${seller.name}" removido do cadastro.`,
        reference: seller.id,
      });
      return {
        ok: true,
        message: `Vendedor "${seller.name}" excluído do cadastro.`,
      };
    } catch (err) {
      reportFirestoreError(err, OperationType.DELETE, `sellers/${seller.id}`);
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao excluir vendedor: ${err.message}`
            : 'Não foi possível excluir o vendedor.',
      };
    }
  };

  const handleSaveOperationNature = async (
    draft: Omit<OperationNatureItem, 'id' | 'createdAt' | 'updatedAt'>,
    editingId?: string
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      const nowIso = new Date().toISOString();
      const cfopClean = formatCfopInput(draft.cfop);
      const targetId =
        editingId ||
        normalizeRegistrationDocId(`NAT-${cfopClean}-${draft.description}`, 'NAT');
      const existing = operationNatures.find((n) => n.id === targetId);
      const natureRecord: OperationNatureItem = {
        id: targetId,
        description: draft.description.trim(),
        cfop: cfopClean,
        type: draft.type,
        direction:
          draft.direction || inferOperationDirectionFromCfop(cfopClean),
        ...(draft.nfePurpose ? { nfePurpose: draft.nfePurpose } : {}),
        ...(draft.defaultCsosn ? { defaultCsosn: draft.defaultCsosn } : {}),
        ...(typeof draft.movesStock === 'boolean'
          ? { movesStock: draft.movesStock }
          : {}),
        ...(typeof draft.generatesFinancial === 'boolean'
          ? { generatesFinancial: draft.generatesFinancial }
          : {}),
        ...(draft.notes?.trim() ? { notes: draft.notes.trim() } : {}),
        active: draft.active,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };
      const payload = toFirestoreOperationNaturePayload(natureRecord);
      await setDoc(doc(db, 'operation_natures', targetId), payload);
      appendEvent({
        category: 'Sistema',
        action: editingId
          ? 'Natureza de Operação Atualizada'
          : 'Natureza de Operação Cadastrada',
        description: `${natureRecord.description} (CFOP ${natureRecord.cfop}) salva para NF-e.`,
        reference: targetId,
      });
      return {
        ok: true,
        message: editingId
          ? `Natureza "${natureRecord.description}" atualizada com sucesso.`
          : `Natureza "${natureRecord.description}" (CFOP ${natureRecord.cfop}) cadastrada com sucesso.`,
      };
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, 'operation_natures');
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao salvar natureza de operação: ${err.message}`
            : 'Não foi possível salvar a natureza de operação no Firestore.',
      };
    }
  };

  const handleToggleOperationNatureActive = async (
    nature: OperationNatureItem
  ): Promise<{ ok: boolean; message: string }> => {
    return handleSaveOperationNature(
      {
        description: nature.description,
        cfop: nature.cfop,
        type: nature.type,
        direction: nature.direction,
        nfePurpose: nature.nfePurpose,
        defaultCsosn: nature.defaultCsosn,
        movesStock: nature.movesStock,
        generatesFinancial: nature.generatesFinancial,
        notes: nature.notes,
        active: !nature.active,
      },
      nature.id
    );
  };

  const handleDeleteOperationNature = async (
    nature: OperationNatureItem
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      await deleteDoc(doc(db, 'operation_natures', nature.id));
      appendEvent({
        category: 'Sistema',
        action: 'Natureza de Operação Removida',
        description: `Natureza "${nature.description}" (CFOP ${nature.cfop}) removida do cadastro fiscal.`,
        reference: nature.id,
      });
      return {
        ok: true,
        message: `Natureza "${nature.description}" excluída do cadastro.`,
      };
    } catch (err) {
      reportFirestoreError(
        err,
        OperationType.DELETE,
        `operation_natures/${nature.id}`
      );
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao excluir natureza de operação: ${err.message}`
            : 'Não foi possível excluir a natureza de operação.',
      };
    }
  };

  const handleSeedSuggestedOperationNatures = async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    try {
      const nowIso = new Date().toISOString();
      const batch = writeBatch(db);
      const existingByCfopDesc = new Set(
        operationNatures.map(
          (n) => `${n.cfop}|${n.description.trim().toLowerCase()}`
        )
      );
      let addedCount = 0;
      SUGGESTED_OPERATION_NATURES.forEach((tpl, idx) => {
        const key = `${tpl.cfop}|${tpl.description.trim().toLowerCase()}`;
        if (existingByCfopDesc.has(key)) return;
        const id = normalizeRegistrationDocId(
          `NAT-${tpl.cfop}-${idx + 1}-${tpl.description}`,
          'NAT'
        );
        const record: OperationNatureItem = {
          id,
          description: tpl.description,
          cfop: tpl.cfop,
          type: tpl.type,
          direction: tpl.direction,
          nfePurpose: tpl.nfePurpose,
          defaultCsosn: tpl.defaultCsosn,
          movesStock: tpl.movesStock,
          generatesFinancial: tpl.generatesFinancial,
          notes: tpl.notes,
          active: tpl.active,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        batch.set(
          doc(db, 'operation_natures', id),
          toFirestoreOperationNaturePayload(record)
        );
        addedCount += 1;
      });
      if (addedCount === 0) {
        return {
          ok: true,
          message:
            'Todas as 12 naturezas de operação padrão (Saída e Entrada) já estão cadastradas.',
        };
      }
      await batch.commit();
      appendEvent({
        category: 'Sistema',
        action: 'Naturezas Padrão Carregadas',
        description: `${addedCount} natureza(s) de operação padrão de autopeças adicionada(s) para NF-e.`,
      });
      return {
        ok: true,
        message: `${addedCount} natureza(s) de operação padrão (Saída e Entrada) carregada(s) com sucesso!`,
      };
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, 'operation_natures');
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao carregar naturezas padrão: ${err.message}`
            : 'Não foi possível carregar as naturezas padrão.',
      };
    }
  };

  const handleSaveCompanyProfile = async (
    profile: CompanyProfile
  ): Promise<{ ok: boolean; message: string }> => {
    try {
      const payload = toFirestoreCompanyProfilePayload(profile);
      await setDoc(doc(db, 'erp_metadata', 'company_profile'), payload);
      const normalized = normalizeCompanyProfile(payload);
      setCompanyProfile(normalized);
      try {
        localStorage.setItem(
          COMPANY_PROFILE_STORAGE_KEY,
          JSON.stringify(normalized)
        );
      } catch {
        // Ignore storage quota
      }
      appendEvent({
        category: 'Sistema',
        action: 'Dados da Empresa Atualizados',
        description: `Cabeçalho do PDF e padrões de NF-e atualizados para "${normalized.companyName}".`,
      });
      return {
        ok: true,
        message: 'Dados da empresa salvos e prontos para os próximos PDFs de orçamento.',
      };
    } catch (err) {
      reportFirestoreError(
        err,
        OperationType.WRITE,
        'erp_metadata/company_profile'
      );
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao salvar dados da empresa: ${err.message}`
            : 'Não foi possível salvar os dados da empresa.',
      };
    }
  };

  const handleSaveCanonicalProposal = async (params: {
    canonicalId: string;
    expectedVersion: number;
    targetStatus:
      | 'proposta_preparada'
      | 'proposta_disponibilizada'
      | 'proposta_enviada_confirmada';
    items: OrderItem[];
    discountPercent: number;
    freightCost: number;
    paymentTerms: string;
    deliveryLeadTime: string;
    notes?: string;
    customerDetails?: {
      name?: string;
      phone?: string;
      document?: string;
      contactName?: string;
      address?: string;
      neighborhood?: string;
      zipCode?: string;
      cityState?: string;
    };
    vehicleDetails?: {
      model?: string;
      engine?: string;
      year?: string;
      licensePlate?: string;
      chassis?: string;
    };
    invoiceDetails?: {
      sellerName?: string;
      validityDate?: string;
      invoicePaymentType?: string;
      paymentInstallments?: number;
      paymentCardBrand?: string;
      invoiceDescription?: string;
      nfeNumber?: string;
      nfeStatus?: NfeStatus;
      operationNatureId?: string;
      operationNatureDescription?: string;
      operationCfop?: string;
      operationNatureType?: OperationNatureType;
    };
  }): Promise<CanonicalProposalSaveOutcome> => {
    setIsSavingProposal(true);
    setProposalSaveError(null);
    try {
      const canonicalItems: CanonicalItem[] = params.items.map((it) => {
        const isService = it.itemType === 'service';
        return {
          ...(it.lineId ? { lineId: it.lineId } : {}),
          sku: it.sku,
          name: it.name,
          ...(it.description?.trim()
            ? { description: it.description.trim() }
            : {}),
          quantity:
            Number.isFinite(Number(it.quantity)) && Number(it.quantity) > 0
              ? Math.max(MIN_LINE_QUANTITY, roundQuantity(Number(it.quantity), 4))
              : 1,
          unitPrice: Math.max(0, Number(it.unitPrice ?? 0) || 0),
          ...(typeof it.unitCost === 'number' && Number.isFinite(it.unitCost)
            ? { unitCost: Math.max(0, it.unitCost) }
            : {}),
          ...(isService || it.madeToOrder ? { madeToOrder: true } : {}),
          ...(isService ? { itemType: 'service' as const } : {}),
          ...(it.brand ? { brand: it.brand } : isService ? { brand: 'SERVIÇO' } : {}),
          ...(it.serviceId ? { serviceId: it.serviceId } : {}),
          ...(!isService && it.catalogProductId
            ? { catalogProductId: it.catalogProductId }
            : {}),
          ...(!isService && it.catalogSku ? { catalogSku: it.catalogSku } : {}),
        };
      });

      const collectLiveAuthDiagnostic = async (
        sessionUser: User | null,
        tokenEmailVerified?: boolean
      ): Promise<ProposalSaveAuthDiagnostic | undefined> => {
        if (!sessionUser) return undefined;
        const primary = isPrimaryAdminEmail(sessionUser.email);
        let adminDocExists: boolean | null = primary ? true : null;
        if (!primary) {
          try {
            const snap = await getDoc(
              doc(db, ADMINS_COLLECTION, sessionUser.uid)
            );
            adminDocExists = snap.exists();
          } catch {
            adminDocExists = null;
          }
        }
        return {
          email: sessionUser.email,
          uid: sessionUser.uid,
          tokenEmailVerified:
            typeof tokenEmailVerified === 'boolean'
              ? tokenEmailVerified
              : sessionUser.emailVerified,
          isPrimaryAdmin: primary,
          adminDocExists,
        };
      };

      const proposalSavePayload = {
        canonicalId: params.canonicalId,
        expectedVersion: params.expectedVersion,
        targetStatus: params.targetStatus,
        items: canonicalItems,
        discountPercent: params.discountPercent,
        freightCost: params.freightCost,
        paymentTerms: params.paymentTerms,
        deliveryLeadTime: params.deliveryLeadTime,
        notes: params.notes,
        customerDetails: params.customerDetails,
        vehicleDetails: params.vehicleDetails,
        invoiceDetails: params.invoiceDetails,
        actor: getCurrentActorContext(),
      };

      let result = await executeCanonicalProposalSave(
        canonicalAdapter,
        proposalSavePayload
      );

      let liveAuthDiag: ProposalSaveAuthDiagnostic | undefined;
      if (
        !result.ok &&
        result.errorCode === 'WRITE_ERROR' &&
        isFirestorePermissionDeniedText(result.message)
      ) {
        const activeUser = auth.currentUser || currentUser;
        if (activeUser) {
          try {
            const refreshedSession = await ensureFreshVerifiedSession(
              activeUser,
              true
            );
            result = await executeCanonicalProposalSave(
              canonicalAdapter,
              proposalSavePayload
            );
            if (!result.ok && isFirestorePermissionDeniedText(result.message)) {
              liveAuthDiag = await collectLiveAuthDiagnostic(
                refreshedSession.user,
                refreshedSession.tokenEmailVerified
              );
            }
          } catch {
            liveAuthDiag = await collectLiveAuthDiagnostic(activeUser);
          }
        }
      }

      if (!result.ok) {
        if (result.errorCode === 'CONCURRENCY_CONFLICT' && result.conflict) {
          setActiveQuoteConflict(result.conflict);
        }
        const baseMsg = result.message || 'Não foi possível salvar a proposta.';
        const msg = liveAuthDiag
          ? appendAuthDiagnosticToErrorMessage(baseMsg, liveAuthDiag)
          : baseMsg;
        setProposalSaveError(msg);
        return {
          ok: false,
          errorMessage: msg,
          errorCode: result.errorCode,
          conflict: result.conflict,
        };
      }

      if (result.record) {
        const updatedOrder = canonicalQuoteToOrder(result.record);
        setActiveQuoteConflict(null);
        setActiveQuoteOrder(updatedOrder);
        setOrders((prev) =>
          prev.map((o) =>
            (o.canonicalId || o.solicitacaoId || o.id) === params.canonicalId
              ? updatedOrder
              : o
          )
        );
        const partialMirrorNote = result.partialMirrorFailure
          ? ' (Atenção: salvo na coleção canônica, mas houve falha no espelhamento "orders" — pendente de recuperação)'
          : '';
        appendEvent({
          category: 'Orçamentos',
          action: result.partialMirrorFailure
            ? `Proposta Comercial Salva (${CANONICAL_STATUS_METADATA[params.targetStatus].shortLabel} · Espelho Pendente)`
            : `Proposta Comercial Salva (${CANONICAL_STATUS_METADATA[params.targetStatus].shortLabel})`,
          description: `Proposta de ${updatedOrder.customerName} gravada na versão v${result.record.version}${
            result.record.proposal.proposalVersionNumber
              ? ` (Proposta #${result.record.proposal.proposalVersionNumber})`
              : ''
          }.${partialMirrorNote}`,
          reference: updatedOrder.protocol,
          delta: `Total: ${formatCurrencyBRL(result.record.proposal.finalTotal)}`,
        });
      }

      setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
      return {
        ok: true,
        savedRecord: result.record,
        partialMirrorFailure: Boolean(result.partialMirrorFailure),
      };
    } catch (error) {
      const msg = reportFirestoreError(
        error,
        OperationType.UPDATE,
        `solicitacoes_orcamento/${params.canonicalId}`
      );
      setProposalSaveError(msg);
      return { ok: false, errorMessage: msg };
    } finally {
      setIsSavingProposal(false);
    }
  };

  const handleFetchConfirmedProposalFromServer = async (
    canonicalId: string
  ): Promise<ServerConfirmedQuoteFetchOutcome> => {
    const cleanId = canonicalId.trim();
    if (!cleanId) {
      return {
        ok: false,
        record: null,
        errorCode: 'NOT_FOUND',
        errorMessage: 'Identidade canônica ausente para confirmação no servidor Firestore.',
      };
    }
    try {
      const snap = await getDocFromServer(
        doc(db, 'solicitacoes_orcamento', cleanId)
      );
      if (!snap.exists()) {
        return {
          ok: false,
          record: null,
          errorCode: 'NOT_FOUND',
          errorMessage: `A proposta "${cleanId}" não existe no servidor Firestore.`,
        };
      }
      const raw = snap.data() as Record<string, unknown>;
      const confirmedRecord = normalizeRawToCanonicalQuote(
        cleanId,
        raw,
        'solicitacoes_orcamento'
      );
      return { ok: true, record: confirmedRecord };
    } catch (error) {
      const rawMsg = error instanceof Error ? error.message : String(error);
      const isUnavailable =
        /offline|unavailable|network|failed to get document from server|client is offline|timeout/i.test(
          rawMsg
        );
      return {
        ok: false,
        errorCode: isUnavailable ? 'SERVER_UNAVAILABLE' : 'READ_ERROR',
        errorMessage: isUnavailable
          ? 'Servidor Firestore indisponível ou sem conexão no momento. Não foi possível confirmar a versão oficial da proposta.'
          : `Falha ao confirmar leitura no servidor Firestore: ${rawMsg}`,
      };
    }
  };

  const handleReloadLatestQuoteVersion = (
    latestRecord: CanonicalQuoteRecord
  ) => {
    const updatedOrder = canonicalQuoteToOrder(latestRecord);
    setActiveQuoteOrder(updatedOrder);
    setActiveQuoteConflict(null);
    setProposalSaveError(null);
    setQuoteReloadNonce((n) => n + 1);
  };

  const handleRecoverMirror = async (canonicalId: string) => {
    setMigrationBusyDocId(canonicalId);
    setMigrationFeedback(null);
    try {
      const res = await executeMirrorRecovery(canonicalAdapter, canonicalId);
      if (res.ok) {
        const msg = `Espelho orders/${canonicalId} reconciliado com sucesso (v${res.record?.version ?? 1}).`;
        setMigrationFeedback({ type: 'success', message: msg });
        setOrdersOperationFeedback({ type: 'success', message: msg });
        appendEvent({
          category: 'Sistema',
          action: 'Espelho orders Reconciliado',
          description: msg,
          reference: canonicalId,
          delta: 'Sincronizado',
        });
      } else {
        const msg = res.message || 'Falha ao reconciliar espelho.';
        setMigrationFeedback({ type: 'error', message: msg });
        setOrdersOperationFeedback({ type: 'error', message: msg });
      }
    } catch (error) {
      reportFirestoreError(error, OperationType.WRITE, `orders/${canonicalId}`);
      setMigrationFeedback({
        type: 'error',
        message: 'Erro ao reconciliar espelho no Firestore.',
      });
    } finally {
      setMigrationBusyDocId(null);
    }
  };

  const handleMigrateSingle = async (item: MigrationInventoryItem) => {
    setMigrationBusyDocId(item.docId);
    setMigrationFeedback(null);
    try {
      const res = await executeReversibleMigration(canonicalAdapter, {
        docId: item.docId,
        sourceCollection: item.sourceCollection,
        actor: getBackupActor(),
        recognizedDuplicateIds: item.recognizedDuplicateIds,
      });
      if (res.ok && res.record) {
        const msg = `Documento ${item.protocol} migrado para Contrato Canônico v2 com snapshot de rollback preservado.`;
        setMigrationFeedback({ type: 'success', message: msg });
        appendEvent({
          category: 'Sistema',
          action: 'Migração Reversível para Contrato Canônico v2',
          description: msg,
          reference: item.protocol,
          delta: 'schema v2 · Rollback ativo',
        });
      } else {
        setMigrationFeedback({
          type: 'error',
          message: res.message || 'Falha ao migrar documento.',
        });
      }
    } catch (error) {
      reportFirestoreError(
        error,
        OperationType.WRITE,
        `${item.sourceCollection}/${item.docId}`
      );
      setMigrationFeedback({
        type: 'error',
        message: 'Erro ao gravar migração no Firestore.',
      });
    } finally {
      setMigrationBusyDocId(null);
    }
  };

  const handleMigrateAllLegacy = async () => {
    const targets = migrationInventory.items.filter((it) => it.canMigrate);
    if (targets.length === 0) return;

    setMigrationBusyDocId('__BATCH__');
    setMigrationFeedback(null);
    let migratedOk = 0;
    let failedCount = 0;

    for (const item of targets) {
      try {
        const res = await executeReversibleMigration(canonicalAdapter, {
          docId: item.docId,
          sourceCollection: item.sourceCollection,
          actor: getBackupActor(),
          recognizedDuplicateIds: item.recognizedDuplicateIds,
        });
        if (res.ok) migratedOk += 1;
        else failedCount += 1;
      } catch {
        failedCount += 1;
      }
    }

    setMigrationBusyDocId(null);
    const msg =
      failedCount === 0
        ? `Migração em lote concluída: ${migratedOk} documento(s) convertidos para Contrato Canônico v2 com snapshot de rollback salvo.`
        : `Migração concluída parcialmente: ${migratedOk} migrado(s), ${failedCount} com erro.`;
    setMigrationFeedback({
      type: failedCount === 0 ? 'success' : 'error',
      message: msg,
    });
    appendEvent({
      category: 'Sistema',
      action: 'Migração Reversível em Lote Executada',
      description: msg,
      reference: `${migratedOk} docs`,
      delta: 'schema v2',
    });
  };

  const handleRollbackSingle = async (canonicalId: string) => {
    setMigrationBusyDocId(canonicalId);
    setMigrationFeedback(null);
    try {
      const res = await executeMigrationRollback(canonicalAdapter, canonicalId);
      if (res.ok) {
        const msg = `Rollback concluído para ${canonicalId}: estrutura original restaurada integralmente a partir do snapshot.`;
        setMigrationFeedback({ type: 'success', message: msg });
        appendEvent({
          category: 'Sistema',
          action: 'Rollback de Migração Executado',
          description: msg,
          reference: canonicalId,
          delta: 'Snapshot restaurado',
        });
      } else {
        setMigrationFeedback({
          type: 'error',
          message: res.message || 'Rollback indisponível para este registro.',
        });
      }
    } catch (error) {
      reportFirestoreError(
        error,
        OperationType.WRITE,
        `solicitacoes_orcamento/${canonicalId}`
      );
      setMigrationFeedback({
        type: 'error',
        message: 'Erro ao executar rollback no Firestore.',
      });
    } finally {
      setMigrationBusyDocId(null);
    }
  };

  const handleCreateCustomSolicitacao = async (data: {
    nome_cliente: string;
    whatsapp: string;
    cpf_cnpj?: string;
    contato?: string;
    endereco?: string;
    bairro?: string;
    cep?: string;
    cidade_uf?: string;
    vendedor?: string;
    dados_veiculo: string;
    modelo_veiculo?: string;
    motor_veiculo?: string;
    ano_veiculo?: string;
    placa_veiculo?: string;
    chassi_veiculo?: string;
    peca_solicitada: string;
    items?: OrderItem[];
    observacoes?: string;
    operationNatureId?: string;
    operationNatureDescription?: string;
    operationCfop?: string;
    operationNatureType?: OperationNatureType;
  }): Promise<{ ok: boolean; createdOrder?: Order; errorMessage?: string }> => {
    let canonicalId: string;
    let allocatedProtocol: string;
    try {
      const allocated = await allocateNextSequentialQuoteCode(db, [
        ...orders.map((o) => ({
          canonicalId: o.canonicalId || o.id,
          protocol: o.protocol,
        })),
        ...solicitacoes.map((s) => ({
          canonicalId: s.id,
          protocol: s.protocolo,
        })),
      ]);
      canonicalId = allocated.canonicalId;
      allocatedProtocol = allocated.protocol;
    } catch {
      canonicalId = generateCanonicalQuoteId();
      allocatedProtocol = `#${canonicalId}`;
    }
    knownSolicitacaoIdsRef.current.add(canonicalId);
    knownFirestoreOrderIdsRef.current.add(canonicalId);

    const structuredItems: CanonicalItem[] | undefined =
      data.items && data.items.length > 0
        ? data.items.map((it, idx) => ({
            lineId: it.lineId || `line-${idx + 1}`,
            sku: it.sku,
            name: it.name,
            ...(it.description?.trim()
              ? { description: it.description.trim() }
              : {}),
            quantity:
              Number.isFinite(Number(it.quantity)) && Number(it.quantity) > 0
                ? Math.max(MIN_LINE_QUANTITY, roundQuantity(Number(it.quantity), 4))
                : 1,
            unitPrice: Math.max(0, Number(it.unitPrice ?? 0) || 0),
            ...(typeof it.unitCost === 'number' &&
            Number.isFinite(it.unitCost) &&
            it.unitCost > 0
              ? { unitCost: Number(it.unitCost.toFixed(2)) }
              : {}),
            ...(it.itemType ? { itemType: it.itemType } : {}),
            ...(typeof it.madeToOrder === 'boolean'
              ? { madeToOrder: it.madeToOrder }
              : {}),
            ...(it.brand ? { brand: it.brand } : {}),
            ...(it.serviceId ? { serviceId: it.serviceId } : {}),
            ...(it.catalogProductId
              ? { catalogProductId: it.catalogProductId }
              : {}),
            ...(it.catalogSku ? { catalogSku: it.catalogSku } : {}),
          }))
        : undefined;

    const summaryText =
      data.peca_solicitada.trim() ||
      (structuredItems
        ? structuredItems.map((it) => `${it.quantity}x ${it.name}`).join(' | ')
        : '');

    try {
      const createPayload = {
        canonicalId,
        protocol: allocatedProtocol,
        origin: 'erp_manual' as const,
        customerName: data.nome_cliente.trim(),
        customerPhone: data.whatsapp.trim(),
        customerDocument: data.cpf_cnpj?.trim() || undefined,
        customerContact: data.contato?.trim() || undefined,
        customerAddress: data.endereco?.trim() || undefined,
        customerNeighborhood: data.bairro?.trim() || undefined,
        customerZipCode: data.cep?.trim() || undefined,
        cityState: data.cidade_uf?.trim() || undefined,
        sellerName: data.vendedor?.trim() || undefined,
        vehicleSummary: data.dados_veiculo.trim(),
        vehicleModel: data.modelo_veiculo?.trim() || undefined,
        vehicleEngine: data.motor_veiculo?.trim() || undefined,
        vehicleYear: data.ano_veiculo?.trim() || undefined,
        licensePlate: data.placa_veiculo?.trim().toUpperCase() || undefined,
        chassis: data.chassi_veiculo?.trim().toUpperCase() || undefined,
        rawPartsText: summaryText,
        items: structuredItems,
        notes: data.observacoes?.trim() || '',
        operationNatureId: data.operationNatureId?.trim() || undefined,
        operationNatureDescription:
          data.operationNatureDescription?.trim() || undefined,
        operationCfop: data.operationCfop?.trim() || undefined,
        operationNatureType: data.operationNatureType || undefined,
      };

      let created = await executeCanonicalCreateQuote(
        canonicalAdapter,
        createPayload,
        getBackupActor()
      );

      let createAuthDiag: ProposalSaveAuthDiagnostic | undefined;
      if (!created.ok && isFirestorePermissionDeniedText(created.message)) {
        const activeUser = auth.currentUser || currentUser;
        if (activeUser) {
          try {
            const refreshedSession = await ensureFreshVerifiedSession(
              activeUser,
              true
            );
            created = await executeCanonicalCreateQuote(
              canonicalAdapter,
              createPayload,
              getBackupActor()
            );
            if (!created.ok && isFirestorePermissionDeniedText(created.message)) {
              const primary = isPrimaryAdminEmail(refreshedSession.user.email);
              let adminDocExists: boolean | null = primary ? true : null;
              if (!primary) {
                try {
                  const snap = await getDoc(
                    doc(db, ADMINS_COLLECTION, refreshedSession.user.uid)
                  );
                  adminDocExists = snap.exists();
                } catch {
                  adminDocExists = null;
                }
              }
              createAuthDiag = {
                email: refreshedSession.user.email,
                uid: refreshedSession.user.uid,
                tokenEmailVerified: refreshedSession.tokenEmailVerified,
                isPrimaryAdmin: primary,
                adminDocExists,
              };
            }
          } catch {
            // Keep original error message if refresh fails
          }
        }
      }

      if (created.ok && created.record) {
        const newOrder = canonicalQuoteToOrder(created.record);
        persistAndBroadcastOrders([newOrder, ...orders]);
        appendEvent({
          category: 'Orçamentos',
          action: 'Novo Orçamento Canônico Registrado Manualmente',
          description: `${newOrder.customerName} solicitou "${summaryText}" para ${newOrder.vehicleInfo}.`,
          reference: newOrder.protocol,
          delta: 'schema v2 · Espelho synced',
        });
        setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
        return { ok: true, createdOrder: newOrder };
      }

      knownSolicitacaoIdsRef.current.delete(canonicalId);
      knownFirestoreOrderIdsRef.current.delete(canonicalId);
      const baseErr =
        created.message || 'Falha ao gravar o pedido manual no Firestore.';
      return {
        ok: false,
        errorMessage: createAuthDiag
          ? appendAuthDiagnosticToErrorMessage(baseErr, createAuthDiag)
          : baseErr,
      };
    } catch (error) {
      knownSolicitacaoIdsRef.current.delete(canonicalId);
      knownFirestoreOrderIdsRef.current.delete(canonicalId);
      const friendly = reportFirestoreError(
        error,
        OperationType.CREATE,
        `solicitacoes_orcamento/${canonicalId}`
      );
      return { ok: false, errorMessage: friendly };
    }
  };

  const handleCreateManualBatch = async (
    payload: ManualBatchSubmissionPayload
  ): Promise<{
    ok: boolean;
    createdOrders?: Order[];
    errorMessage?: string;
  }> => {
    if (!payload.vehicles || payload.vehicles.length === 0) {
      return {
        ok: false,
        errorMessage: 'Adicione pelo menos 1 veículo ao orçamento.',
      };
    }

    const isAppend = Boolean(payload.appendToBatch);
    const isMultiBatch = isAppend || payload.vehicles.length > 1;

    let baseCanonicalId: string;
    let baseProtocol: string;
    let batchId: string | undefined;
    let batchCode: string | undefined;
    let startIndex = 1;
    let totalBatchCount = payload.vehicles.length;

    if (payload.appendToBatch) {
      batchId = payload.appendToBatch.batchId;
      batchCode = payload.appendToBatch.batchCode;
      baseCanonicalId = payload.appendToBatch.batchCode.replace(/^#/, '');
      baseProtocol = payload.appendToBatch.batchCode.startsWith('#')
        ? payload.appendToBatch.batchCode
        : `#${payload.appendToBatch.batchCode}`;
      startIndex = payload.appendToBatch.nextVehicleIndex;
      totalBatchCount =
        payload.appendToBatch.existingCount + payload.vehicles.length;
    } else {
      try {
        const allocated = await allocateNextSequentialQuoteCode(db, [
          ...orders.map((o) => ({
            canonicalId: o.canonicalId || o.id,
            protocol: o.protocol,
          })),
          ...solicitacoes.map((s) => ({
            canonicalId: s.id,
            protocol: s.protocolo,
          })),
        ]);
        baseCanonicalId = allocated.canonicalId;
        baseProtocol = allocated.protocol;
      } catch {
        baseCanonicalId = generateCanonicalQuoteId();
        baseProtocol = `#${baseCanonicalId}`;
      }
      if (isMultiBatch) {
        batchId = buildBatchIdFromBaseCode(baseCanonicalId);
        batchCode = baseProtocol;
      }
    }

    const createdOrders: Order[] = [];
    const failedVehicles: string[] = [];

    for (let i = 0; i < payload.vehicles.length; i += 1) {
      const v = payload.vehicles[i];
      const vehicleIndex = startIndex + i;
      const canonicalId = isMultiBatch
        ? formatBatchVehicleQuoteId(baseCanonicalId, vehicleIndex)
        : baseCanonicalId;
      const allocatedProtocol = isMultiBatch
        ? formatBatchVehicleProtocol(baseProtocol, vehicleIndex)
        : baseProtocol;

      knownSolicitacaoIdsRef.current.add(canonicalId);
      knownFirestoreOrderIdsRef.current.add(canonicalId);

      const structuredItems: CanonicalItem[] | undefined =
        v.items && v.items.length > 0
          ? v.items.map((it, idx) => ({
              lineId: it.lineId || `line-${idx + 1}`,
              sku: it.sku,
              name: it.name,
              ...(it.description?.trim()
                ? { description: it.description.trim() }
                : {}),
              quantity:
                Number.isFinite(Number(it.quantity)) && Number(it.quantity) > 0
                  ? Math.max(MIN_LINE_QUANTITY, roundQuantity(Number(it.quantity), 4))
                  : 1,
              unitPrice: Math.max(0, Number(it.unitPrice ?? 0) || 0),
              ...(typeof it.unitCost === 'number' &&
              Number.isFinite(it.unitCost) &&
              it.unitCost > 0
                ? { unitCost: Number(it.unitCost.toFixed(2)) }
                : {}),
              ...(it.itemType ? { itemType: it.itemType } : {}),
              ...(typeof it.madeToOrder === 'boolean'
                ? { madeToOrder: it.madeToOrder }
                : {}),
              ...(it.brand ? { brand: it.brand } : {}),
              ...(it.serviceId ? { serviceId: it.serviceId } : {}),
              ...(it.catalogProductId
                ? { catalogProductId: it.catalogProductId }
                : {}),
              ...(it.catalogSku ? { catalogSku: it.catalogSku } : {}),
            }))
          : undefined;

      const summaryText =
        v.rawPartsText.trim() ||
        (structuredItems
          ? structuredItems.map((it) => `${it.quantity}x ${it.name}`).join(' | ')
          : '');

      const resolvedPaymentTerms = v.overrideTerms
        ? v.paymentTerms?.trim() || undefined
        : payload.defaults.paymentTerms?.trim() || undefined;
      const resolvedDeliveryLeadTime = v.overrideTerms
        ? v.deliveryLeadTime?.trim() || undefined
        : payload.defaults.deliveryLeadTime?.trim() || undefined;
      const resolvedFreightCost = v.overrideTerms
        ? Math.max(0, Number(v.freightCost ?? 0) || 0)
        : Math.max(0, Number(payload.defaults.freightCost ?? 0) || 0);
      const resolvedDiscountPercent = v.overrideTerms
        ? Math.min(100, Math.max(0, Number(v.discountPercent ?? 0) || 0))
        : Math.min(
            100,
            Math.max(0, Number(payload.defaults.discountPercent ?? 0) || 0)
          );
      const resolvedValidityDate = v.overrideTerms
        ? v.validityDate?.trim() || undefined
        : payload.defaults.validityDate?.trim() || undefined;

      try {
        const created = await executeCanonicalCreateQuote(
          canonicalAdapter,
          {
            canonicalId,
            protocol: allocatedProtocol,
            origin: 'erp_manual',
            ...(isMultiBatch
              ? {
                  batchId,
                  batchCode,
                  batchIndex: vehicleIndex,
                  batchTotal: totalBatchCount,
                  ...(payload.batchLabel?.trim()
                    ? { batchLabel: payload.batchLabel.trim() }
                    : {}),
                }
              : {}),
            customerName: payload.customer.name.trim(),
            customerPhone: payload.customer.whatsapp.trim(),
            customerDocument: payload.customer.document?.trim() || undefined,
            customerContact: payload.customer.contactName?.trim() || undefined,
            customerAddress: payload.customer.address?.trim() || undefined,
            customerNeighborhood:
              payload.customer.neighborhood?.trim() || undefined,
            customerZipCode: payload.customer.zipCode?.trim() || undefined,
            cityState: payload.customer.cityState?.trim() || undefined,
            sellerName: payload.defaults.sellerName?.trim() || undefined,
            vehicleSummary: v.vehicleSummary.trim(),
            vehicleModel: v.model.trim() || undefined,
            vehicleEngine: v.engine?.trim() || undefined,
            vehicleYear: v.year?.trim() || undefined,
            licensePlate: v.licensePlate?.trim().toUpperCase() || undefined,
            chassis: v.chassis?.trim().toUpperCase() || undefined,
            rawPartsText: summaryText,
            items: structuredItems,
            notes: v.notes?.trim() || '',
            paymentTerms: resolvedPaymentTerms,
            deliveryLeadTime: resolvedDeliveryLeadTime,
            freightCost: resolvedFreightCost,
            discountPercent: resolvedDiscountPercent,
            validityDate: resolvedValidityDate,
          },
          getBackupActor()
        );

        if (created.ok && created.record) {
          createdOrders.push(canonicalQuoteToOrder(created.record));
        } else {
          knownSolicitacaoIdsRef.current.delete(canonicalId);
          knownFirestoreOrderIdsRef.current.delete(canonicalId);
          failedVehicles.push(
            `${v.model || v.vehicleSummary} (${created.message || 'erro ao salvar'})`
          );
        }
      } catch (error) {
        knownSolicitacaoIdsRef.current.delete(canonicalId);
        knownFirestoreOrderIdsRef.current.delete(canonicalId);
        const friendly = reportFirestoreError(
          error,
          OperationType.CREATE,
          `solicitacoes_orcamento/${canonicalId}`
        );
        failedVehicles.push(`${v.model || v.vehicleSummary} (${friendly})`);
      }
    }

    if (createdOrders.length > 0) {
      persistAndBroadcastOrders([...createdOrders, ...orders]);
      appendEvent({
        category: 'Orçamentos',
        action: isMultiBatch
          ? isAppend
            ? 'Veículo(s) Adicionados ao Lote Multi-Veículo'
            : 'Novo Lote Multi-Veículo Registrado Manualmente'
          : 'Novo Orçamento Canônico Registrado Manualmente',
        description: isMultiBatch
          ? `${payload.customer.name.trim()} — ${createdOrders.length} veículo(s) vinculados ao lote ${batchCode || baseProtocol}.`
          : `${createdOrders[0].customerName} solicitou itens para ${createdOrders[0].vehicleInfo}.`,
        reference: isMultiBatch
          ? batchCode || baseProtocol
          : createdOrders[0].protocol,
        delta: isMultiBatch
          ? `${createdOrders.length} veículo(s) · schema v2`
          : 'schema v2 · Espelho synced',
      });
      setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));

      if (payload.openFirstInPricingModal) {
        activeDraftRef.current = null;
        setActiveQuoteConflict(null);
        setProposalSaveError(null);
        setActiveQuoteOrder(createdOrders[0]);
      }
    }

    if (failedVehicles.length > 0) {
      return {
        ok: createdOrders.length > 0,
        createdOrders,
        errorMessage: `Falha ao registrar ${failedVehicles.length} veículo(s): ${failedVehicles.join('; ')}`,
      };
    }

    return { ok: true, createdOrders };
  };

  const handleCompletePosSale = async (
    payload: PosSaleSubmissionPayload
  ): Promise<{
    ok: boolean;
    saleRecord?: PosSaleRecord;
    errorMessage?: string;
  }> => {
    if (!payload.items || payload.items.length === 0) {
      return {
        ok: false,
        errorMessage: 'Adicione pelo menos um item ao carrinho antes de finalizar.',
      };
    }

    // Pré-validação de estoque para itens de catálogo (evita criar pedido órfão)
    const requestedByProductId = new Map<string, number>();
    for (const item of payload.items) {
      if (item.itemType === 'part' && item.catalogProductId) {
        const prev = requestedByProductId.get(item.catalogProductId) || 0;
        requestedByProductId.set(
          item.catalogProductId,
          roundQuantity(prev + Number(item.quantity || 0), 4)
        );
      }
    }
    for (const [productId, requestedQty] of requestedByProductId.entries()) {
      const product = products.find((p) => p.id === productId);
      if (
        product &&
        !product.madeToOrder &&
        requestedQty > Number(product.stock ?? 0) + 1e-6
      ) {
        return {
          ok: false,
          errorMessage: `Estoque insuficiente para ${product.name} (${product.sku}): disponível ${product.stock}, solicitado ${requestedQty}.`,
        };
      }
    }

    let canonicalId: string;
    let allocatedProtocol: string;
    try {
      const allocated = await allocateNextSequentialQuoteCode(db, [
        ...orders.map((o) => ({
          canonicalId: o.canonicalId || o.id,
          protocol: o.protocol,
        })),
        ...solicitacoes.map((s) => ({
          canonicalId: s.id,
          protocol: s.protocolo,
        })),
      ]);
      canonicalId = allocated.canonicalId;
      allocatedProtocol = allocated.protocol;
    } catch {
      canonicalId = generateCanonicalQuoteId();
      allocatedProtocol = `#${canonicalId}`;
    }

    knownSolicitacaoIdsRef.current.add(canonicalId);
    knownFirestoreOrderIdsRef.current.add(canonicalId);

    const orderItems = convertPosCartItemsToOrderItems(payload.items);
    const structuredItems: CanonicalItem[] = orderItems.map((it, idx) => ({
      lineId: it.lineId || `pdv-line-${idx + 1}`,
      sku: it.sku,
      name: it.name,
      quantity:
        Number.isFinite(Number(it.quantity)) && Number(it.quantity) > 0
          ? Math.max(MIN_LINE_QUANTITY, roundQuantity(Number(it.quantity), 4))
          : 1,
      unitPrice: Math.max(0, Number(it.unitPrice ?? 0) || 0),
      ...(typeof it.unitCost === 'number' &&
      Number.isFinite(it.unitCost) &&
      it.unitCost > 0
        ? { unitCost: Number(it.unitCost.toFixed(2)) }
        : {}),
      ...(it.itemType ? { itemType: it.itemType } : {}),
      ...(it.brand ? { brand: it.brand } : {}),
      ...(it.serviceId ? { serviceId: it.serviceId } : {}),
      ...(it.catalogProductId ? { catalogProductId: it.catalogProductId } : {}),
      ...(it.catalogSku ? { catalogSku: it.catalogSku } : {}),
    }));

    const paymentSummaryText = formatPosPaymentSummaryText(
      payload.appliedByMethod
    );
    const discountPercent =
      payload.discountValue > 0 && payload.subtotal > 0
        ? Math.min(
            100,
            Number(((payload.discountValue / payload.subtotal) * 100).toFixed(4))
          )
        : 0;

    const vehicleSummaryText =
      [payload.vehicleModel, payload.vehiclePlate].filter(Boolean).join(' · ') ||
      'Venda Balcão (PDV)';
    const rawPartsText = structuredItems
      .map((it) => `${it.quantity}x ${it.name}`)
      .join(' | ');

    try {
      const created = await executeCanonicalCreateQuote(
        canonicalAdapter,
        {
          canonicalId,
          protocol: allocatedProtocol,
          origin: 'erp_manual',
          customerName: (payload.customerName || 'Consumidor Balcão').trim(),
          customerPhone: payload.customerPhone?.trim() || 'Balcão',
          customerDocument: payload.customerDocument?.trim() || undefined,
          sellerName: payload.sellerName?.trim() || undefined,
          vehicleSummary: vehicleSummaryText,
          vehicleModel: payload.vehicleModel?.trim() || undefined,
          licensePlate: payload.vehiclePlate?.trim().toUpperCase() || undefined,
          rawPartsText,
          items: structuredItems,
          notes: [
            `Venda Balcão PDV · Turno ${payload.shiftCode}`,
            `Pagamento: ${paymentSummaryText}`,
            payload.cashChange > 0
              ? `Troco entregue: R$ ${payload.cashChange.toFixed(2)}`
              : '',
            payload.notes?.trim() || '',
          ]
            .filter(Boolean)
            .join(' | '),
          paymentTerms: paymentSummaryText,
          freightCost: 0,
          discountPercent,
        },
        getBackupActor()
      );

      if (!created.ok || !created.record) {
        knownSolicitacaoIdsRef.current.delete(canonicalId);
        knownFirestoreOrderIdsRef.current.delete(canonicalId);
        return {
          ok: false,
          errorMessage:
            created.message || 'Não foi possível registrar o pedido da venda PDV.',
        };
      }

      const transitionResult = await executeCanonicalStatusTransition(
        canonicalAdapter,
        {
          canonicalId,
          targetStatus: 'venda_concluida',
          expectedVersion: Math.max(1, Number(created.record.version ?? 1) || 1),
          actor: getCurrentActorContext({
            authorizedByAdmin: true,
            reason: `Venda direta concluída no Balcão Rápido (PDV · ${payload.shiftCode})`,
          }),
        }
      );

      if (!transitionResult.ok) {
        // Evita deixar orçamento órfão em aberto caso haja bloqueio de estoque concorrente
        try {
          await executeCanonicalStatusTransition(canonicalAdapter, {
            canonicalId,
            targetStatus: 'cancelado',
            expectedVersion: Math.max(1, Number(created.record.version ?? 1) || 1),
            actor: getCurrentActorContext({
              authorizedByAdmin: true,
              reason: 'Cancelamento automático após bloqueio na conclusão do PDV',
            }),
          });
        } catch {
          // Best-effort cleanup
        }
        return {
          ok: false,
          errorMessage:
            transitionResult.message ||
            'Falha ao baixar estoque e concluir a venda no PDV.',
        };
      }

      const concludedOrder = canonicalQuoteToOrder(
        transitionResult.record || created.record
      );
      persistAndBroadcastOrders([
        concludedOrder,
        ...orders.filter(
          (o) => (o.canonicalId || o.solicitacaoId || o.id) !== canonicalId
        ),
      ]);

      const nowIso = new Date().toISOString();
      const saleRecord: PosSaleRecord = {
        id: `pdv_${canonicalId}`,
        orderId: canonicalId,
        protocol: concludedOrder.protocol || allocatedProtocol,
        shiftId: payload.shiftId,
        createdAtIso: nowIso,
        customerId: payload.customerId,
        customerName: (payload.customerName || 'Consumidor Balcão').trim(),
        customerDocument: payload.customerDocument,
        customerPhone: payload.customerPhone,
        vehiclePlate: payload.vehiclePlate,
        vehicleModel: payload.vehicleModel,
        sellerName: payload.sellerName,
        items: payload.items,
        subtotal: payload.subtotal,
        discountValue: payload.discountValue,
        total: payload.total,
        payments: payload.payments,
        appliedByMethod: payload.appliedByMethod,
        cashTendered: payload.cashTendered,
        cashChange: payload.cashChange,
        notes: payload.notes,
        stockDeducted: true,
        financialSynced: false,
      };

      if (canAccessFinance(currentUserRole)) {
        try {
          const finEntries = buildFinancialEntriesFromPosSale({
            sale: saleRecord,
            saleDateIso: getTodayIsoDate(),
            nowIso,
          });
          if (finEntries.length > 0) {
            await handleBatchCreateFinancialEntries(finEntries);
            saleRecord.financialSynced = true;
          }
        } catch {
          // Mantém venda concluída mesmo se houver indisponibilidade momentânea no financeiro
        }
      }

      appendEvent({
        category: 'Orçamentos',
        action: 'Venda Concluída no Balcão Rápido (PDV)',
        description: `${saleRecord.customerName} · ${payload.items.length} item(ns) · ${paymentSummaryText} · Total R$ ${payload.total.toFixed(2)}`,
        reference: saleRecord.protocol,
        delta: saleRecord.financialSynced
          ? 'Estoque baixado · Financeiro lançado'
          : 'Estoque baixado · Turno de caixa',
      });
      setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));

      return { ok: true, saleRecord };
    } catch (error) {
      knownSolicitacaoIdsRef.current.delete(canonicalId);
      knownFirestoreOrderIdsRef.current.delete(canonicalId);
      const friendly = reportFirestoreError(
        error,
        OperationType.CREATE,
        `solicitacoes_orcamento/${canonicalId}`
      );
      return { ok: false, errorMessage: friendly };
    }
  };

  const handleDuplicateOrder = async (
    sourceOrder: Order
  ): Promise<{ ok: boolean; createdOrder?: Order; errorMessage?: string }> => {
    const duplicatePayload = buildDuplicateQuotePayload(sourceOrder);
    const result = await handleCreateManualBatch(duplicatePayload);
    if (result.ok && result.createdOrders && result.createdOrders.length > 0) {
      const created = result.createdOrders[0];
      if (activeTab === 'history') {
        navigateToTab('orders');
      }
      setOrdersOperationFeedback({
        type: 'success',
        message: `Orçamento ${created.protocol} duplicado a partir de ${sourceOrder.protocol} (${sourceOrder.customerName}) e aberto para ajustes.`,
      });
      appendEvent({
        category: 'Orçamentos',
        action: 'Orçamento Duplicado',
        description: `Novo orçamento ${created.protocol} criado a partir de ${sourceOrder.protocol} (${sourceOrder.customerName}).`,
        reference: created.protocol,
        delta: `Cópia de ${sourceOrder.protocol}`,
      });
      return { ok: true, createdOrder: created };
    }
    const errMsg =
      result.errorMessage || 'Não foi possível duplicar este orçamento.';
    setOrdersOperationFeedback({
      type: 'error',
      message: errMsg,
    });
    return { ok: false, errorMessage: errMsg };
  };

  const handleSaveBatchVehiclesToFleet = async (
    batch: QuoteBatchGroup
  ): Promise<{ ok: boolean; message: string }> => {
    const first = batch.orders[0];
    if (!first) {
      return { ok: false, message: 'Lote sem veículos para salvar na frota.' };
    }

    const existing = findMatchingCustomer(customers, {
      document: first.customerDocument,
      name: first.customerName,
    });

    let draft = buildCustomerDraftFromQuoteInput({
      existing,
      name: first.customerName,
      document: first.customerDocument,
      phone: first.customerPhone,
      contactName: first.customerContact,
      zipCode: first.customerZipCode,
      address: first.customerAddress,
      neighborhood: first.customerNeighborhood,
      cityState: first.cityState,
      vehicle:
        first.vehicleModel || first.vehicleInfo
          ? {
              model: first.vehicleModel || first.vehicleInfo,
              engine: first.vehicleEngine,
              year: first.vehicleYear,
              licensePlate: first.licensePlate,
              chassis: first.chassis,
            }
          : undefined,
    });

    for (const ord of batch.orders.slice(1)) {
      const simulatedExisting: CustomerItem = {
        id: existing?.id || 'temp-batch-customer',
        createdAt: existing?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ...draft,
      };
      draft = buildCustomerDraftFromQuoteInput({
        existing: simulatedExisting,
        name: draft.name,
        document: draft.document,
        phone: draft.phone,
        contactName: draft.contactName,
        zipCode: draft.zipCode,
        address: draft.address,
        neighborhood: draft.neighborhood,
        cityState: draft.cityState,
        customerType: draft.customerType,
        vehicle:
          ord.vehicleModel || ord.vehicleInfo
            ? {
                model: ord.vehicleModel || ord.vehicleInfo,
                engine: ord.vehicleEngine,
                year: ord.vehicleYear,
                licensePlate: ord.licensePlate,
                chassis: ord.chassis,
              }
            : undefined,
      });
    }

    const result = await handleSaveCustomer(draft, existing?.id);
    if (!result.ok) {
      return { ok: false, message: result.message };
    }
    const fleetCount = result.customer?.fleet.length ?? draft.fleet.length;
    return {
      ok: true,
      message: `Veículos do lote salvos na frota de "${draft.name}" (${fleetCount} veículo(s) no cadastro).`,
    };
  };

  const handleApplyBatchCommercialTerms = async (
    batchId: string,
    terms: BatchCommercialTermsPayload
  ): Promise<{ ok: boolean; updatedCount: number; message: string }> => {
    const siblings = deduplicatedOrders.filter(
      (o) =>
        o.batchId === batchId &&
        getEffectiveCanonicalStatus(o) !== 'cancelado' &&
        getEffectiveCanonicalStatus(o) !== 'venda_concluida'
    );
    if (siblings.length === 0) {
      return {
        ok: false,
        updatedCount: 0,
        message: 'Nenhum veículo em aberto neste lote para atualizar.',
      };
    }

    const canonicalIds = siblings.map(
      (o) => o.canonicalId || o.solicitacaoId || o.id
    );
    const result = await executeCanonicalApplyBatchCommercialTerms(
      canonicalAdapter,
      canonicalIds,
      terms,
      getBackupActor()
    );

    if (result.updatedRecords.length > 0) {
      const updatedMap = new Map<string, Order>();
      for (const rec of result.updatedRecords) {
        const mapped = canonicalQuoteToOrder(rec);
        updatedMap.set(mapped.canonicalId || mapped.id, mapped);
      }

      const nextOrders = orders.map((existingOrd) => {
        const key = existingOrd.canonicalId || existingOrd.id;
        return updatedMap.get(key) || existingOrd;
      });
      persistAndBroadcastOrders(nextOrders);

      if (activeQuoteOrder) {
        const activeKey = activeQuoteOrder.canonicalId || activeQuoteOrder.id;
        const refreshed = updatedMap.get(activeKey);
        if (refreshed) {
          setActiveQuoteOrder(refreshed);
        }
      }

      appendEvent({
        category: 'Orçamentos',
        action: 'Condições Comerciais Aplicadas ao Lote',
        description: `Condições comerciais replicadas para ${result.updatedRecords.length} veículo(s) do lote ${siblings[0]?.batchCode || batchId}.`,
        reference: siblings[0]?.batchCode || batchId,
        delta: `${result.updatedRecords.length} veículo(s) atualizados`,
      });
      setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
    }

    if (!result.ok) {
      return {
        ok: result.updatedRecords.length > 0,
        updatedCount: result.updatedRecords.length,
        message: `Atualizados ${result.updatedRecords.length} veículo(s); falha em ${result.failedIds.length} veículo(s).`,
      };
    }

    return {
      ok: true,
      updatedCount: result.updatedRecords.length,
      message: `Condições comerciais aplicadas aos ${result.updatedRecords.length} veículos em aberto do lote.`,
    };
  };

  const handleDeleteOrder = async (
    orderId: string,
    deletePassword?: string
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    let activeSecuritySettings = securitySettingsDoc;
    try {
      const freshSnap = await getDoc(
        doc(db, 'erp_metadata', 'security_settings')
      );
      if (freshSnap.exists()) {
        activeSecuritySettings = normalizeSecuritySettingsDoc(
          freshSnap.data() as Record<string, unknown>
        );
      } else {
        activeSecuritySettings = null;
      }
    } catch {
      // Usa cache em memória se leitura pontual falhar
    }

    const passwordValid = await verifyQuoteDeletePassword(
      deletePassword || '',
      activeSecuritySettings
    );
    if (!passwordValid) {
      return {
        ok: false,
        errorMessage:
          'Senha de exclusão incorreta. O orçamento foi preservado e não foi apagado.',
      };
    }

    const removed = orders.find((o) => o.id === orderId);
    const canonicalId =
      removed?.canonicalId ||
      removed?.solicitacaoId ||
      (orderId.startsWith('ord-from-')
        ? orderId.replace(/^ord-from-/, '')
        : orderId);

    try {
      await deleteDoc(doc(db, 'solicitacoes_orcamento', canonicalId));
      try {
        await deleteDoc(doc(db, 'orders', canonicalId));
      } catch {
        // Espelho pode não existir para documentos legados v1
      }

      const nextOrders = orders.filter((o) => o.id !== orderId);
      persistAndBroadcastOrders(nextOrders);

      setSolicitacoes((prev) => {
        const nextSol = prev.filter((s) => s.id !== canonicalId);
        latestSolicitacoesRef.current = nextSol;
        try {
          localStorage.setItem(
            SOLICITACOES_STORAGE_KEY,
            JSON.stringify(nextSol)
          );
        } catch {
          // Ignore
        }
        return nextSol;
      });

      if (removed) {
        const deleteFinPlan = planOrderFinancialSync({
          order: removed,
          action: 'deleted',
          existingEntries: latestFinancialEntriesRef.current,
        });
        await applyFinancialSyncPlan(deleteFinPlan, {
          action: 'Financeiro Cancelado (Pedido Excluído)',
          reference: removed.protocol || orderId,
        });
      }

      appendEvent({
        category: 'Orçamentos',
        action: 'Orçamento Excluído Manualmente pelo Administrador',
        description: removed
          ? `Registro de orçamento de ${removed.customerName} (${removed.vehicleInfo}) foi excluído do Firestore.`
          : `Orçamento ${orderId} foi excluído do Firestore.`,
        reference: removed?.protocol || orderId,
        delta: 'Removido',
      });

      setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));
      return { ok: true };
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.DELETE,
        `solicitacoes_orcamento/${canonicalId}`
      );
      return { ok: false, errorMessage: friendly };
    }
  };

  const handleUpdateOrderStatus = async (
    orderId: string,
    newStatus: OrderStatus
  ) => {
    const targetOrder = orders.find((o) => o.id === orderId);
    if (!targetOrder) return;
    const mappedTarget: CanonicalQuoteStatus =
      newStatus === 'Cancelado'
        ? 'cancelado'
        : newStatus === 'Venda Concluída'
          ? 'venda_concluida'
          : newStatus === 'Orçamento Respondido no WhatsApp'
            ? 'proposta_enviada_confirmada'
            : 'em_analise';

    await handleTransitionOrderStatus(targetOrder, mappedTarget, {
      authorizedByAdmin: true,
      reason: 'Alteração de status solicitada pelo painel administrativo.',
    });
  };

  const handleSaveQuoteAndReply = async (
    orderId: string,
    updatedPrices: Record<string, number>,
    discountPercent: number,
    freightCost: number,
    paymentTerms: string,
    deliveryLeadTime: string,
    updatedItems?: OrderItem[]
  ) => {
    const targetOrder =
      orders.find((o) => o.id === orderId) ||
      (activeQuoteOrder?.id === orderId ? activeQuoteOrder : undefined);
    if (!targetOrder) return;

    const baseItems =
      updatedItems && updatedItems.length > 0
        ? updatedItems
        : targetOrder.items;
    const finalItems: OrderItem[] = baseItems.map((it) => ({
      ...it,
      unitPrice:
        (it.lineId !== undefined ? updatedPrices[it.lineId] : undefined) ??
        updatedPrices[it.sku] ??
        it.unitPrice ??
        0,
    }));

    const canonicalId =
      targetOrder.canonicalId ||
      targetOrder.solicitacaoId ||
      targetOrder.id.replace(/^ord-from-/, '');

    await handleSaveCanonicalProposal({
      canonicalId,
      expectedVersion: Math.max(1, Number(targetOrder.version ?? 1) || 1),
      targetStatus: 'proposta_enviada_confirmada',
      items: finalItems,
      discountPercent,
      freightCost,
      paymentTerms,
      deliveryLeadTime,
    });
  };

  const handleResetEvents = () => {
    setEvents(INITIAL_EVENTS);
    try {
      localStorage.setItem(EVENTS_STORAGE_KEY, JSON.stringify(INITIAL_EVENTS));
    } catch {
      // Ignore
    }
  };

  const handleExportCatalogCsv = (itemsToExport: Product[]) => {
    const dateStamp = getTodayIsoDate();
    const filename = `tem-de-tudo-catalogo-produtos-${dateStamp}.csv`;
    const csvContent = generateProductsCsv(itemsToExport);
    downloadCsvFile(csvContent, filename);

    appendEvent({
      category: 'Produtos',
      action: 'Catálogo de Produtos Exportado para CSV',
      description: `Planilha CSV gerada com ${itemsToExport.length} peça(s) do catálogo e estoque atual.`,
      reference: filename,
      delta: `${itemsToExport.length} registro(s)`,
    });
  };

  const handleExportOrdersCsv = (ordersToExport: Order[]) => {
    const dateStamp = getTodayIsoDate();
    const filename = `tem-de-tudo-orcamentos-pedidos-${dateStamp}.csv`;
    const csvContent = generateOrdersCsv(ordersToExport);
    downloadCsvFile(csvContent, filename);

    appendEvent({
      category: 'Orçamentos',
      action: 'Lista de Orçamentos Exportada para CSV',
      description: `Planilha CSV gerada com ${ordersToExport.length} orçamento(s) / pedido(s) da gestão comercial.`,
      reference: filename,
      delta: `${ordersToExport.length} orçamento(s)`,
    });
  };

  const activeOrdersCount = useMemo(
    () =>
      deduplicatedOrders.filter((o) =>
        isCanonicalActiveStatus(getEffectiveCanonicalStatus(o))
      ).length,
    [deduplicatedOrders]
  );

  const historyOrdersCount = useMemo(
    () =>
      deduplicatedOrders.filter((o) =>
        isCanonicalTerminalStatus(getEffectiveCanonicalStatus(o))
      ).length,
    [deduplicatedOrders]
  );

  const overdue24hCount = useMemo(
    () =>
      deduplicatedOrders.filter(
        (o) =>
          isCanonicalActiveStatus(getEffectiveCanonicalStatus(o)) &&
          getOrderPendingAgeInfo(o).isOverdue24h
      ).length,
    [deduplicatedOrders]
  );

  const migrationPendingCount = useMemo(
    () =>
      migrationInventory.summary.legacyV1Count +
      migrationInventory.summary.standaloneLegacyOrdersCount +
      migrationInventory.summary.pendingRecoveryCount,
    [migrationInventory]
  );

  const nextAutoProductCode = useMemo(
    () => getNextSequentialProductCode(products, productCodeLastNumber),
    [products, productCodeLastNumber]
  );

  const handleSavePublicBid = async (bid: PublicBidItem, isNew: boolean) => {
    const safeId = normalizeRegistrationDocId(bid.id, 'LIC');
    const normalizedBid: PublicBidItem = { ...bid, id: safeId };
    const payload = toFirestorePublicBidPayload(normalizedBid);
    try {
      await setDoc(doc(db, 'public_bids', safeId), payload);
      const bidFinPlan = planBidFinancialSync({
        bid: normalizedBid,
        action: 'saved',
        existingEntries: latestFinancialEntriesRef.current,
      });
      await applyFinancialSyncPlan(bidFinPlan, {
        action: 'Financeiro Sincronizado (Licitação)',
        reference: bid.processNumber || safeId,
      });
      const orderSyncPlan = planLinkedOrderTransitionFromBidStatus({
        bid: normalizedBid,
        nextBidStatus: normalizedBid.status,
        orders: deduplicatedOrders,
      });
      if (orderSyncPlan) {
        await handleTransitionOrderStatus(
          orderSyncPlan.order,
          orderSyncPlan.targetStatus,
          {
            reason: orderSyncPlan.reason,
            authorizedByAdmin: orderSyncPlan.authorizedByAdmin,
            skipCrossModuleSync: true,
          }
        );
      }
      appendEvent({
        category: 'Sistema',
        action: isNew ? 'Licitação Cadastrada' : 'Licitação Atualizada',
        description: `Processo ${bid.processNumber} (${bid.agencyName}) ${isNew ? 'cadastrado' : 'atualizado'}.`,
        reference: safeId,
      });
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, 'public_bids');
      throw err;
    }
  };

  const handleUpdateBidStatus = async (bidId: string, nextStatus: BidStatus) => {
    const existing = publicBids.find((b) => b.id === bidId);
    if (!existing) return;
    const updated: PublicBidItem = {
      ...existing,
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    };
    try {
      await setDoc(doc(db, 'public_bids', bidId), toFirestorePublicBidPayload(updated));
      const bidFinPlan = planBidFinancialSync({
        bid: updated,
        action: 'saved',
        existingEntries: latestFinancialEntriesRef.current,
      });
      await applyFinancialSyncPlan(bidFinPlan, {
        action: 'Financeiro Atualizado (Etapa de Licitação)',
        reference: existing.processNumber || bidId,
      });
      const orderSyncPlan = planLinkedOrderTransitionFromBidStatus({
        bid: updated,
        nextBidStatus: nextStatus,
        orders: deduplicatedOrders,
      });
      if (orderSyncPlan) {
        await handleTransitionOrderStatus(
          orderSyncPlan.order,
          orderSyncPlan.targetStatus,
          {
            reason: orderSyncPlan.reason,
            authorizedByAdmin: orderSyncPlan.authorizedByAdmin,
            skipCrossModuleSync: true,
          }
        );
      }
      appendEvent({
        category: 'Sistema',
        action: 'Etapa de Licitação Alterada',
        description: `Processo ${existing.processNumber} movido para "${nextStatus}".`,
        reference: bidId,
      });
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, `public_bids/${bidId}`);
    }
  };

  const handleDeletePublicBid = async (bidId: string) => {
    const existing = publicBids.find((b) => b.id === bidId);
    try {
      await deleteDoc(doc(db, 'public_bids', bidId));
      if (existing) {
        const bidFinPlan = planBidFinancialSync({
          bid: existing,
          action: 'deleted',
          existingEntries: latestFinancialEntriesRef.current,
        });
        await applyFinancialSyncPlan(bidFinPlan, {
          action: 'Financeiro Cancelado (Licitação Excluída)',
          reference: existing.processNumber || bidId,
        });
      }
      appendEvent({
        category: 'Sistema',
        action: 'Licitação Excluída',
        description: `Processo ${existing?.processNumber || bidId} removido.`,
        reference: bidId,
      });
    } catch (err) {
      reportFirestoreError(err, OperationType.DELETE, `public_bids/${bidId}`);
    }
  };

  const handleCreateOrderFromBid = async (
    bid: PublicBidItem
  ): Promise<{ ok: boolean; orderId?: string; message?: string }> => {
    const mappedItems: OrderItem[] = bid.items.map((item, idx) => ({
      lineId: item.id || `bid-line-${idx + 1}`,
      sku:
        item.catalogSku ||
        (item.itemType === 'service'
          ? `SVR-AV-${String(idx + 1).padStart(2, '0')}`
          : `PC-AV-${String(idx + 1).padStart(2, '0')}`),
      name: item.description,
      quantity:
        Number.isFinite(Number(item.quantity)) && Number(item.quantity) > 0
          ? Math.max(MIN_LINE_QUANTITY, roundQuantity(Number(item.quantity), 4))
          : 1,
      unitPrice: Math.max(0, Number(item.bidUnitPrice) || 0),
      unitCost: Math.max(0, Number(item.costUnitPrice) || 0),
      itemType: item.itemType,
      ...(item.brandModel ? { brand: item.brandModel } : {}),
      ...(item.catalogProductId ? { catalogProductId: item.catalogProductId } : {}),
      ...(item.catalogSku ? { catalogSku: item.catalogSku } : {}),
      ...(item.serviceId ? { serviceId: item.serviceId } : {}),
    }));

    const summary =
      mappedItems.length > 0
        ? mappedItems.map((it) => `${it.quantity}x ${it.name}`).join(' | ')
        : bid.objectSummary;

    const obsParts = [
      `ORIGEM LICITAÇÃO: ${bid.processNumber}`,
      bid.commitmentNumber ? `NOTA DE EMPENHO (NE): ${bid.commitmentNumber}` : '',
      bid.contractNumber ? `CONTRATO/ARP: ${bid.contractNumber}` : '',
      bid.uasgOrPortal ? `PORTAL/UASG: ${bid.uasgOrPortal}` : '',
      bid.notes || '',
    ].filter(Boolean);

    const res = await handleCreateCustomSolicitacao({
      nome_cliente: bid.agencyName,
      whatsapp: bid.agencyPhone || '',
      cpf_cnpj: bid.agencyCnpj || '',
      contato: bid.agencyContact || '',
      cidade_uf: bid.agencyCityState || '',
      dados_veiculo: `Licitação ${bid.processNumber}${bid.commitmentNumber ? ` · NE ${bid.commitmentNumber}` : ''}`,
      peca_solicitada: summary,
      items: mappedItems,
      observacoes: obsParts.join(' | '),
      ...(bid.operationNatureId
        ? { operationNatureId: bid.operationNatureId }
        : {}),
      ...(bid.operationNatureDescription
        ? { operationNatureDescription: bid.operationNatureDescription }
        : {}),
      ...(bid.operationCfop ? { operationCfop: bid.operationCfop } : {}),
      ...(bid.operationNatureType
        ? { operationNatureType: bid.operationNatureType }
        : {}),
    });

    if (!res.ok || !res.createdOrder) {
      return {
        ok: false,
        message: res.errorMessage || 'Falha ao gerar pedido a partir da licitação.',
      };
    }

    const createdProtocol = res.createdOrder.protocol || res.createdOrder.id;
    const updatedBid: PublicBidItem = {
      ...bid,
      linkedOrderId: createdProtocol,
      updatedAt: new Date().toISOString(),
    };
    try {
      await setDoc(doc(db, 'public_bids', bid.id), toFirestorePublicBidPayload(updatedBid));
      const bidLinkFinPlan = planBidFinancialSync({
        bid: updatedBid,
        action: 'linked_to_order',
        linkedOrderProtocol: createdProtocol,
        existingEntries: latestFinancialEntriesRef.current,
      });
      await applyFinancialSyncPlan(bidLinkFinPlan, {
        action: 'Financeiro Reconciliado (Licitação Vinculada a Pedido)',
        reference: createdProtocol,
      });
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, `public_bids/${bid.id}`);
    }

    return {
      ok: true,
      orderId: createdProtocol,
      message: `Pedido ${createdProtocol} gerado em Orçamentos & Pedidos com ${mappedItems.length} item(ns) para baixa de estoque.`,
    };
  };

  const handleSaveCertificate = async (
    cert: CompanyCertificateItem,
    isNew: boolean
  ) => {
    const safeId = normalizeRegistrationDocId(cert.id, 'CERT');
    const payload = toFirestoreCertificatePayload({ ...cert, id: safeId });
    try {
      await setDoc(doc(db, 'company_certificates', safeId), payload);
      appendEvent({
        category: 'Sistema',
        action: isNew ? 'Certidão Cadastrada' : 'Certidão Atualizada',
        description: `Certidão "${cert.name}" (validade ${cert.expiryDate}) ${isNew ? 'cadastrada' : 'atualizada'}.`,
        reference: safeId,
      });
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, 'company_certificates');
      throw err;
    }
  };

  const handleToggleCertificateActive = async (certId: string) => {
    const existing = certificates.find((c) => c.id === certId);
    if (!existing) return;
    const updated: CompanyCertificateItem = {
      ...existing,
      active: !existing.active,
      updatedAt: new Date().toISOString(),
    };
    try {
      await setDoc(
        doc(db, 'company_certificates', certId),
        toFirestoreCertificatePayload(updated)
      );
    } catch (err) {
      reportFirestoreError(
        err,
        OperationType.WRITE,
        `company_certificates/${certId}`
      );
    }
  };

  const handleDeleteCertificate = async (certId: string) => {
    try {
      await deleteDoc(doc(db, 'company_certificates', certId));
    } catch (err) {
      reportFirestoreError(
        err,
        OperationType.DELETE,
        `company_certificates/${certId}`
      );
    }
  };

  const handleSeedSuggestedCertificates = async (): Promise<number> => {
    const existingNames = new Set(
      certificates.map((c) => c.name.trim().toLowerCase())
    );
    let added = 0;
    const now = new Date();
    const nowIso = now.toISOString();
    const issueIso = nowIso.slice(0, 10);

    for (let i = 0; i < SUGGESTED_CERTIFICATES.length; i++) {
      const tpl = SUGGESTED_CERTIFICATES[i];
      if (existingNames.has(tpl.name.trim().toLowerCase())) continue;
      const expiryDate = new Date(
        now.getTime() + tpl.defaultDaysValid * 24 * 60 * 60 * 1000
      )
        .toISOString()
        .slice(0, 10);
      const id = normalizeRegistrationDocId(
        `CERT-L14133-${String(i + 1).padStart(2, '0')}`,
        'CERT'
      );
      const item: CompanyCertificateItem = {
        id,
        name: tpl.name,
        issuer: tpl.issuer,
        issueDate: issueIso,
        expiryDate,
        ...(tpl.portalUrl ? { portalUrl: tpl.portalUrl } : {}),
        notes: tpl.notes,
        active: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      try {
        await setDoc(
          doc(db, 'company_certificates', id),
          toFirestoreCertificatePayload(item)
        );
        added += 1;
      } catch (err) {
        reportFirestoreError(err, OperationType.WRITE, 'company_certificates');
      }
    }
    return added;
  };

  const activeBidsCount = useMemo(
    () => publicBids.filter((b) => !isTerminalBidStatus(b.status)).length,
    [publicBids]
  );

  const biddingAlertsCount = useMemo(
    () => evaluateBiddingAndCertificateAlerts(publicBids, certificates).length,
    [certificates, publicBids]
  );

  // Disparo automático diário (sem repetição) de alertas nativos de certidões (15d, 5d, vencidas),
  // pregões no dia da sessão e entregas urgentes de empenho
  useEffect(() => {
    if (!authReady || !currentUser || authAccessState !== 'authorized') return;
    if (!browserNotificationSettings.enabled) return;
    if (publicBids.length === 0 && certificates.length === 0) return;

    void dispatchBiddingAndCertificateNotifications({
      bids: publicBids,
      certificates,
      settings: browserNotificationSettings,
      forceManual: false,
      onNavigateToBidding: () => navigateToTab('bidding'),
    });
  }, [
    authReady,
    currentUser,
    authAccessState,
    browserNotificationSettings,
    publicBids,
    certificates,
  ]);

  const handleConfirmPurchaseXmlImport = async (
    payloadInput: ConfirmPurchaseXmlPayload
  ): Promise<ConfirmPurchaseXmlResult> => {
    if (!currentUser) {
      return {
        ok: false,
        message: 'Sessão administrativa expirada. Faça login novamente.',
      };
    }

    const {
      invoice,
      matchedSupplier,
      autoCreateSupplier,
      reviewLines,
      entryOperationNatureId,
      entryOperationNatureDescription,
      entryCfop,
    } = payloadInput;
    const invoiceDocId = buildPurchaseInvoiceDocId(invoice.accessKey);

    if (
      purchaseInvoices.some(
        (existing) =>
          existing.accessKey === invoice.accessKey || existing.id === invoiceDocId
      )
    ) {
      return {
        ok: false,
        message: `A NF-e nº ${invoice.invoiceNumber} já foi importada anteriormente.`,
      };
    }

    const nowIso = new Date().toISOString();
    let resolvedSupplierId = matchedSupplier?.id;

    try {
      // 1. Auto-cadastro de fornecedor se solicitado
      if (!matchedSupplier && autoCreateSupplier) {
        const newSupplierId = normalizeRegistrationDocId(
          `FORN-${invoice.supplier.cnpjDigits || invoice.supplier.name}-${Date.now().toString(36)}`,
          'FORN'
        );
        const supplierRecord: SupplierItem = {
          id: newSupplierId,
          name: invoice.supplier.name,
          ...(invoice.supplier.tradeName
            ? { tradeName: invoice.supplier.tradeName }
            : {}),
          ...(invoice.supplier.cnpj ? { document: invoice.supplier.cnpj } : {}),
          ...(invoice.supplier.stateRegistration
            ? { stateRegistration: invoice.supplier.stateRegistration }
            : {}),
          ...(invoice.supplier.phone ? { phone: invoice.supplier.phone } : {}),
          ...(invoice.supplier.zipCode
            ? { zipCode: invoice.supplier.zipCode }
            : {}),
          ...(invoice.supplier.address
            ? { address: invoice.supplier.address }
            : {}),
          ...(invoice.supplier.neighborhood
            ? { neighborhood: invoice.supplier.neighborhood }
            : {}),
          ...(invoice.supplier.cityState
            ? { cityState: invoice.supplier.cityState }
            : {}),
          notes: `Cadastrado automaticamente via NF-e nº ${invoice.invoiceNumber}.`,
          active: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await setDoc(
          doc(db, 'suppliers', newSupplierId),
          toFirestoreSupplierPayload(supplierRecord)
        );
        resolvedSupplierId = newSupplierId;
      }

      // 2. Processamento de itens (vincular a peças existentes ou criar novas peças)
      const workingProductsMap = new Map<string, Product>(
        products.map((p) => [p.id, { ...p }])
      );
      const productsToPersist = new Map<string, Product>();
      let seqHighWater = getHighestSequentialProductCode(
        products,
        productCodeLastNumber
      );
      let createdAnyProduct = false;

      let linkedItemsCount = 0;
      let createdItemsCount = 0;
      let ignoredItemsCount = 0;
      let totalStockAdded = 0;

      const recordedItems: PurchaseInvoiceItemRecord[] = [];
      const supplierLinksToPersist = new Map<string, SupplierProductLink>();
      const supplierLinkKey =
        invoice.supplier.cnpjDigits || resolvedSupplierId || '';

      for (const line of reviewLines) {
        const unitsAdded =
          line.action === 'ignore'
            ? 0
            : computeStockUnitsAdded(line.item.quantity, line.conversionFactor);
        const effCost = computeEffectiveUnitCost(
          line.item.landedTotal,
          line.item.quantity,
          line.conversionFactor
        );
        const safeSalePrice =
          line.updateSalePrice &&
          typeof line.suggestedSalePrice === 'number' &&
          Number.isFinite(line.suggestedSalePrice) &&
          line.suggestedSalePrice > 0
            ? Math.round(line.suggestedSalePrice * 100) / 100
            : 0;

        if (line.action === 'link_existing') {
          const target = workingProductsMap.get(line.matchedProductId);
          if (!target) {
            return {
              ok: false,
              message: `Item #${line.item.itemNumber} (${line.item.name}) não possui peça válida vinculada.`,
            };
          }
          const nextStock = Math.min(
            1000000,
            roundQuantity((target.stock || 0) + unitsAdded, 4)
          );
          const suggestedFiscal = suggestProductSaleFiscalDefaults({
            supplierCfop: line.item.cfop,
            cest: line.item.cest,
          });
          const xmlFiscalUnit =
            (line.item.unit || 'UN').trim().toUpperCase().slice(0, 8) || 'UN';
          const updatedProduct: Product = {
            ...target,
            stock: nextStock,
            stockStatus: target.madeToOrder
              ? 'Sob Encomenda'
              : getStockStatusFromQuantity(nextStock),
            ...(line.updateCostAndNcm && effCost > 0
              ? { costPrice: effCost }
              : {}),
            ...(safeSalePrice > 0 ? { referencePrice: safeSalePrice } : {}),
            ...(line.updateCostAndNcm && line.item.ncm
              ? { ncm: line.item.ncm }
              : {}),
            ...(line.updateCostAndNcm && line.item.cest
              ? { cest: line.item.cest }
              : {}),
            ...(line.updateCostAndNcm && line.item.fiscalOrigin
              ? { fiscalOrigin: line.item.fiscalOrigin }
              : {}),
            ...(line.updateCostAndNcm && !target.defaultCsosn
              ? { defaultCsosn: suggestedFiscal.defaultCsosn }
              : {}),
            ...(line.updateCostAndNcm && !target.defaultCfop
              ? { defaultCfop: suggestedFiscal.defaultCfop }
              : {}),
            ...(line.updateCostAndNcm && !target.fiscalUnit
              ? { fiscalUnit: xmlFiscalUnit }
              : {}),
          };
          workingProductsMap.set(updatedProduct.id, updatedProduct);
          productsToPersist.set(updatedProduct.id, updatedProduct);

          if (supplierLinkKey && line.item.supplierCode.trim().length >= 2) {
            const linkId = buildSupplierProductLinkId(
              supplierLinkKey,
              line.item.supplierCode
            );
            supplierLinksToPersist.set(linkId, {
              id: linkId,
              supplierCnpjDigits: supplierLinkKey,
              supplierName: invoice.supplier.name,
              supplierCode: line.item.supplierCode,
              supplierCodeNorm: line.item.supplierCode
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, ''),
              supplierUnit: line.item.unit,
              productId: updatedProduct.id,
              productSku: updatedProduct.sku,
              conversionFactor: line.conversionFactor,
              ...(effCost > 0 ? { lastUnitCost: effCost } : {}),
              ...(safeSalePrice > 0
                ? { lastSalePrice: safeSalePrice }
                : updatedProduct.referencePrice &&
                    updatedProduct.referencePrice > 0
                  ? { lastSalePrice: updatedProduct.referencePrice }
                  : {}),
              updatedAt: nowIso,
            });
          }

          linkedItemsCount += 1;
          totalStockAdded = roundQuantity(totalStockAdded + unitsAdded, 4);
          recordedItems.push({
            itemNumber: line.item.itemNumber,
            supplierCode: line.item.supplierCode,
            name: line.item.name,
            ...(line.item.ncm ? { ncm: line.item.ncm } : {}),
            ...(line.item.cest ? { cest: line.item.cest } : {}),
            ...(line.item.fiscalOrigin
              ? { fiscalOrigin: line.item.fiscalOrigin }
              : {}),
            ...(line.item.cfop ? { cfop: line.item.cfop } : {}),
            ...(line.item.entryCfop ? { entryCfop: line.item.entryCfop } : {}),
            unit: line.item.unit,
            xmlQuantity: line.item.quantity,
            conversionFactor: line.conversionFactor,
            stockAdded: unitsAdded,
            unitPrice: line.item.unitPrice,
            effectiveUnitCost: effCost,
            action: 'link_existing',
            productId: updatedProduct.id,
            productSku: updatedProduct.sku,
          });
        } else if (line.action === 'create_new') {
          seqHighWater += 1;
          createdAnyProduct = true;
          const nextCode = formatSequentialProductCode(seqHighWater);
          const safeName = line.newProductName.trim().slice(0, 200);
          const safeOem =
            (line.newProductOem || line.item.supplierCode || 'S/REF')
              .trim()
              .slice(0, 100) || 'S/REF';
          const suggestedFiscal = suggestProductSaleFiscalDefaults({
            supplierCfop: line.item.cfop,
            cest: line.item.cest,
          });
          const xmlFiscalUnit =
            (line.item.unit || 'UN').trim().toUpperCase().slice(0, 8) || 'UN';
          const newProduct: Product = {
            id: nextCode,
            sku: nextCode,
            name: safeName,
            oem: safeOem,
            category: line.newProductCategory,
            system: line.newProductSystem,
            vehicleModel: line.newProductVehicleModel.trim() || 'Linha Multimarcas',
            vehicleYear: line.newProductVehicleYear.trim() || 'Todos',
            licensePlate: '',
            chassis: '',
            application:
              line.newProductVehicleModel.trim() &&
              line.newProductVehicleModel.trim() !== 'Linha Multimarcas'
                ? line.newProductVehicleModel.trim()
                : 'Aplicação sob consulta técnica.',
            stock: Math.min(1000000, unitsAdded),
            stockStatus: getStockStatusFromQuantity(unitsAdded),
            demo: false,
            ...(effCost > 0 ? { costPrice: effCost } : {}),
            ...(safeSalePrice > 0 ? { referencePrice: safeSalePrice } : {}),
            ...(line.newProductBrand.trim()
              ? { brand: line.newProductBrand.trim().slice(0, 80) }
              : {}),
            ...(line.item.ncm ? { ncm: line.item.ncm } : {}),
            ...(line.item.cest ? { cest: line.item.cest } : {}),
            ...(line.item.fiscalOrigin
              ? { fiscalOrigin: line.item.fiscalOrigin }
              : {}),
            defaultCsosn: suggestedFiscal.defaultCsosn,
            defaultCfop: suggestedFiscal.defaultCfop,
            fiscalUnit: xmlFiscalUnit,
          };
          workingProductsMap.set(newProduct.id, newProduct);
          productsToPersist.set(newProduct.id, newProduct);

          if (supplierLinkKey && line.item.supplierCode.trim().length >= 2) {
            const linkId = buildSupplierProductLinkId(
              supplierLinkKey,
              line.item.supplierCode
            );
            supplierLinksToPersist.set(linkId, {
              id: linkId,
              supplierCnpjDigits: supplierLinkKey,
              supplierName: invoice.supplier.name,
              supplierCode: line.item.supplierCode,
              supplierCodeNorm: line.item.supplierCode
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, ''),
              supplierUnit: line.item.unit,
              productId: newProduct.id,
              productSku: newProduct.sku,
              conversionFactor: line.conversionFactor,
              ...(effCost > 0 ? { lastUnitCost: effCost } : {}),
              ...(safeSalePrice > 0 ? { lastSalePrice: safeSalePrice } : {}),
              updatedAt: nowIso,
            });
          }

          createdItemsCount += 1;
          totalStockAdded = roundQuantity(totalStockAdded + unitsAdded, 4);
          recordedItems.push({
            itemNumber: line.item.itemNumber,
            supplierCode: line.item.supplierCode,
            name: line.item.name,
            ...(line.item.ncm ? { ncm: line.item.ncm } : {}),
            ...(line.item.cest ? { cest: line.item.cest } : {}),
            ...(line.item.fiscalOrigin
              ? { fiscalOrigin: line.item.fiscalOrigin }
              : {}),
            ...(line.item.cfop ? { cfop: line.item.cfop } : {}),
            ...(line.item.entryCfop ? { entryCfop: line.item.entryCfop } : {}),
            unit: line.item.unit,
            xmlQuantity: line.item.quantity,
            conversionFactor: line.conversionFactor,
            stockAdded: unitsAdded,
            unitPrice: line.item.unitPrice,
            effectiveUnitCost: effCost,
            action: 'create_new',
            productId: newProduct.id,
            productSku: newProduct.sku,
          });
        } else {
          ignoredItemsCount += 1;
          recordedItems.push({
            itemNumber: line.item.itemNumber,
            supplierCode: line.item.supplierCode,
            name: line.item.name,
            ...(line.item.ncm ? { ncm: line.item.ncm } : {}),
            ...(line.item.cest ? { cest: line.item.cest } : {}),
            ...(line.item.fiscalOrigin
              ? { fiscalOrigin: line.item.fiscalOrigin }
              : {}),
            ...(line.item.cfop ? { cfop: line.item.cfop } : {}),
            ...(line.item.entryCfop ? { entryCfop: line.item.entryCfop } : {}),
            unit: line.item.unit,
            xmlQuantity: line.item.quantity,
            conversionFactor: line.conversionFactor,
            stockAdded: 0,
            unitPrice: line.item.unitPrice,
            effectiveUnitCost: effCost,
            action: 'ignore',
          });
        }
      }

      // 3. Persiste produtos atualizados/criados no Firestore (público) e custos internos em `product_internal_costs` (privado)
      for (const prod of productsToPersist.values()) {
        const productPayload = toFirestoreProductPayload(prod);
        await setDoc(doc(db, 'products', productPayload.id), productPayload);
        if (
          typeof prod.costPrice === 'number' &&
          Number.isFinite(prod.costPrice) &&
          prod.costPrice >= 0
        ) {
          await persistPrivateProductCost(
            productPayload.id,
            prod.costPrice,
            `Entrada NF-e nº ${invoice.invoiceNumber} (${invoice.supplier.name})`
          );
        }
        deletedProductIdsRef.current.delete(productPayload.id);
        deletedProductIdsRef.current.delete(productPayload.sku);
      }

      if (createdAnyProduct) {
        void persistProductCodeCounter(seqHighWater, true);
      }

      // 3b. Memoriza vínculo fornecedor -> peça + fator de conversão para futuras NF-es
      for (const link of supplierLinksToPersist.values()) {
        try {
          const linkPayload = toFirestoreSupplierProductLinkPayload(link);
          await setDoc(
            doc(db, 'supplier_product_links', String(linkPayload.id)),
            linkPayload
          );
        } catch (linkError) {
          reportFirestoreError(
            linkError,
            OperationType.WRITE,
            `supplier_product_links/${link.id}`
          );
        }
      }

      // 4. Salva histórico imutável da NF-e de compra no Firestore
      const cleanEntryCfop = formatCfopInput(entryCfop || '');
      const invoiceRecord: PurchaseInvoiceRecord = {
        id: invoiceDocId,
        accessKey: invoice.accessKey,
        invoiceNumber: invoice.invoiceNumber,
        series: invoice.series,
        issueDate: invoice.issueDate,
        issueMonth: invoice.issueMonth,
        ...(invoice.operationNature
          ? { operationNature: invoice.operationNature }
          : {}),
        ...(entryOperationNatureId
          ? { entryOperationNatureId }
          : {}),
        ...(entryOperationNatureDescription?.trim()
          ? {
              entryOperationNatureDescription:
                entryOperationNatureDescription.trim(),
            }
          : {}),
        ...(cleanEntryCfop.length === 4 ? { entryCfop: cleanEntryCfop } : {}),
        ...(resolvedSupplierId ? { supplierId: resolvedSupplierId } : {}),
        supplierName: invoice.supplier.name,
        ...(invoice.supplier.cnpj
          ? { supplierCnpj: invoice.supplier.cnpj }
          : {}),
        productsTotal: invoice.productsTotal,
        freightTotal: invoice.freightTotal,
        taxesAndOtherTotal: invoice.taxesAndOtherTotal,
        discountTotal: invoice.discountTotal,
        totalAmount: invoice.totalAmount,
        ...(invoice.installments && invoice.installments.length > 0
          ? { installments: invoice.installments }
          : {}),
        ...(invoice.paymentMethodHint
          ? { paymentMethodHint: invoice.paymentMethodHint }
          : {}),
        itemsCount: recordedItems.length,
        linkedItemsCount,
        createdItemsCount,
        ignoredItemsCount,
        totalStockAdded,
        items: recordedItems,
        rawXml: invoice.rawXml,
        importedByUid: currentUser.uid,
        ...(currentUser.email ? { importedByEmail: currentUser.email } : {}),
        importedAt: nowIso,
      };

      await setDoc(
        doc(db, 'purchase_invoices', invoiceDocId),
        toFirestorePurchaseInvoicePayload(invoiceRecord)
      );

      const nfeFinPlan = planPurchaseInvoiceFinancialSync({
        invoice: invoiceRecord,
        action: 'imported',
        existingEntries: latestFinancialEntriesRef.current,
      });
      const nfeFinResult = await applyFinancialSyncPlan(nfeFinPlan, {
        action: 'Conta a Pagar Gerada Automaticamente (XML NF-e)',
        reference: `NF-${invoice.invoiceNumber}`,
      });

      appendEvent({
        category: 'Estoque',
        action: 'Entrada de Compra via XML (NF-e)',
        description: `NF-e nº ${invoice.invoiceNumber} (${invoice.supplier.name}) importada: ${linkedItemsCount} peça(s) atualizada(s), ${createdItemsCount} nova(s) cadastrada(s)${
          nfeFinResult.upsertedCount > 0
            ? `, ${nfeFinResult.upsertedCount} parcela(s) lançada(s) em Contas a Pagar`
            : ''
        }.`,
        reference: `NF-${invoice.invoiceNumber}`,
        delta: `+${formatQuantityBr(totalStockAdded)} un. (${formatCurrencyBRL(invoice.totalAmount)})`,
      });

      setLastSyncTime(new Date().toLocaleTimeString('pt-BR'));

      const finSummary =
        nfeFinResult.upsertedCount > 1
          ? ` e ${nfeFinResult.upsertedCount} parcelas de Conta a Pagar lançadas automaticamente no Financeiro`
          : nfeFinResult.upsertedCount === 1
            ? ' e Conta a Pagar lançada automaticamente no Financeiro'
            : '';

      return {
        ok: true,
        invoiceId: invoiceDocId,
        message: `NF-e nº ${invoice.invoiceNumber} importada com sucesso! +${formatQuantityBr(totalStockAdded)} un. lançadas no estoque (${linkedItemsCount} vinculada(s), ${createdItemsCount} nova(s) peça(s))${finSummary}.`,
      };
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.WRITE,
        `purchase_invoices/${invoiceDocId}`
      );
      return {
        ok: false,
        message: friendly,
      };
    }
  };

  const handleDeletePurchaseInvoice = async (
    invoiceId: string,
    options?: { reverseStock?: boolean }
  ): Promise<{ ok: boolean; message: string }> => {
    const existingInvoice = purchaseInvoices.find((inv) => inv.id === invoiceId);
    const shouldReverseStock = Boolean(options?.reverseStock && existingInvoice);

    try {
      let stockReversalSummary = '';
      if (shouldReverseStock && existingInvoice) {
        const reversalPlan = planPurchaseInvoiceStockReversal(
          existingInvoice,
          products
        );
        for (const revItem of reversalPlan.items) {
          const payload = toFirestoreProductPayload(revItem.updatedProduct);
          await setDoc(doc(db, 'products', payload.id), payload);
        }
        if (reversalPlan.totalAppliedUnits > 0) {
          const clampedNote =
            reversalPlan.clampedCount > 0
              ? ` (${reversalPlan.clampedCount} peça(s) travada(s) em 0 para não ficar negativo)`
              : '';
          stockReversalSummary = ` Estoque estornado em -${formatQuantityBr(reversalPlan.totalAppliedUnits)} un. (${reversalPlan.items.length} peça(s))${clampedNote}.`;
          appendEvent({
            category: 'Estoque',
            action: 'Estorno de Estoque (Exclusão de NF-e)',
            description: `Estornadas ${formatQuantityBr(reversalPlan.totalAppliedUnits)} un. em ${reversalPlan.items.length} peça(s) pela exclusão da NF-e nº ${existingInvoice.invoiceNumber}.${clampedNote}`,
            reference: `NF-${existingInvoice.invoiceNumber}`,
            delta: `-${formatQuantityBr(reversalPlan.totalAppliedUnits)} un.`,
          });
        }
      }

      await deleteDoc(doc(db, 'purchase_invoices', invoiceId));
      const deleteNfeFinPlan = planPurchaseInvoiceFinancialSync({
        invoice:
          existingInvoice ||
          ({
            id: invoiceId,
            accessKey: '',
            invoiceNumber: invoiceId,
            series: '1',
            issueDate: getTodayIsoDate(),
            issueMonth: getTodayIsoDate().slice(0, 7),
            supplierName: '',
            productsTotal: 0,
            totalAmount: 0,
            freightTotal: 0,
            taxesAndOtherTotal: 0,
            discountTotal: 0,
            itemsCount: 0,
            linkedItemsCount: 0,
            createdItemsCount: 0,
            ignoredItemsCount: 0,
            totalStockAdded: 0,
            importedByUid: 'admin',
            importedAt: new Date().toISOString(),
            items: [],
          } satisfies PurchaseInvoiceRecord),
        action: 'deleted',
        existingEntries: latestFinancialEntriesRef.current,
      });
      const finCancelResult = await applyFinancialSyncPlan(deleteNfeFinPlan, {
        action: 'Conta a Pagar Cancelada (NF-e Excluída)',
        reference: existingInvoice ? `NF-${existingInvoice.invoiceNumber}` : invoiceId,
      });
      appendEvent({
        category: 'Sistema',
        action: 'Histórico de NF-e de Compra Removido',
        description: `Registro ${invoiceId} removido do histórico de importações XML.${stockReversalSummary}`,
        reference: existingInvoice ? `NF-${existingInvoice.invoiceNumber}` : invoiceId,
      });
      const finCancelNote =
        finCancelResult.canceledCount > 0
          ? ` ${finCancelResult.canceledCount} parcela(s) cancelada(s) no Financeiro.`
          : '';
      return {
        ok: true,
        message: `Registro de NF-e removido do histórico com sucesso.${stockReversalSummary}${finCancelNote}`,
      };
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.DELETE,
        `purchase_invoices/${invoiceId}`
      );
      return { ok: false, message: friendly };
    }
  };

  const handleSaveFinancialEntry = async (entry: FinancialEntry) => {
    const safeId = normalizeRegistrationDocId(entry.id, 'FIN');
    const payload = toFirestoreFinancialEntryPayload({ ...entry, id: safeId });
    try {
      await setDoc(doc(db, 'financial_entries', safeId), payload);
      appendEvent({
        category: 'Orçamentos',
        action: 'Lançamento Financeiro Salvo',
        reference: `${entry.type === 'receivable' ? 'Receber' : 'Pagar'} · ${entry.counterpartyName}`,
        description: `${entry.description} — R$ ${entry.amount.toFixed(2)}`,
      });
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.WRITE,
        `financial_entries/${safeId}`
      );
      throw new Error(friendly);
    }
  };

  const handleBatchCreateFinancialEntries = async (
    newEntries: FinancialEntry[]
  ) => {
    if (newEntries.length === 0) return;
    try {
      const CHUNK = 400;
      for (let i = 0; i < newEntries.length; i += CHUNK) {
        const slice = newEntries.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        for (const item of slice) {
          const safeId = normalizeRegistrationDocId(item.id, 'FIN');
          batch.set(
            doc(db, 'financial_entries', safeId),
            toFirestoreFinancialEntryPayload({ ...item, id: safeId })
          );
        }
        await batch.commit();
      }
      appendEvent({
        category: 'Orçamentos',
        action: 'Sincronização Financeira Automática',
        reference: `${newEntries.length} título(s)`,
        description: 'Títulos gerados automaticamente de pedidos, XMLs, licitações e OS.',
      });
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.WRITE,
        'financial_entries'
      );
      throw new Error(friendly);
    }
  };

  const handleDeleteFinancialEntry = async (entryId: string) => {
    try {
      await deleteDoc(doc(db, 'financial_entries', entryId));
      appendEvent({
        category: 'Orçamentos',
        action: 'Lançamento Financeiro Excluído',
        reference: entryId,
        description: 'Registro removido do livro-caixa.',
      });
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.DELETE,
        `financial_entries/${entryId}`
      );
      throw new Error(friendly);
    }
  };

  const handleSaveServiceOrder = async (os: ServiceOrderRecord) => {
    const safeId = normalizeRegistrationDocId(os.id, 'OS');
    const normalizedOs: ServiceOrderRecord = { ...os, id: safeId };
    const payload = toFirestoreServiceOrderPayload(normalizedOs);
    try {
      await setDoc(doc(db, 'service_orders', safeId), payload);
      const osFinPlan = planServiceOrderFinancialSync({
        os: normalizedOs,
        action: 'saved',
        existingEntries: latestFinancialEntriesRef.current,
      });
      await applyFinancialSyncPlan(osFinPlan, {
        action: 'Financeiro Sincronizado (Ordem de Serviço)',
        reference: os.osNumber || safeId,
      });
      const orderSyncPlan = planLinkedOrderTransitionFromServiceOrderStatus({
        serviceOrder: normalizedOs,
        nextOsStatus: normalizedOs.status,
        orders: deduplicatedOrders,
      });
      if (orderSyncPlan) {
        await handleTransitionOrderStatus(
          orderSyncPlan.order,
          orderSyncPlan.targetStatus,
          {
            reason: orderSyncPlan.reason,
            authorizedByAdmin: orderSyncPlan.authorizedByAdmin,
            skipCrossModuleSync: true,
          }
        );
      }
      appendEvent({
        category: 'Orçamentos',
        action: 'Ordem de Serviço Salva',
        reference: os.osNumber,
        description: `${os.customerName} · ${os.vehicleModel}${os.vehiclePlate ? ` (${os.vehiclePlate})` : ''}`,
      });
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.WRITE,
        `service_orders/${safeId}`
      );
      throw new Error(friendly);
    }
  };

  const handleUpdateServiceOrderStatus = async (
    os: ServiceOrderRecord,
    nextStatus: ServiceOrderStatus
  ) => {
    const nowIso = new Date().toISOString();
    const updated: ServiceOrderRecord = {
      ...os,
      status: nextStatus,
      ...(nextStatus === 'entregue' && !os.completedDate
        ? { completedDate: getTodayIsoDate() }
        : {}),
      updatedAt: nowIso,
    };
    try {
      await setDoc(
        doc(db, 'service_orders', os.id),
        toFirestoreServiceOrderPayload(updated)
      );
      const osFinPlan = planServiceOrderFinancialSync({
        os: updated,
        action: 'saved',
        existingEntries: latestFinancialEntriesRef.current,
      });
      await applyFinancialSyncPlan(osFinPlan, {
        action: 'Financeiro Atualizado (Status da OS)',
        reference: os.osNumber || os.id,
      });
      const orderSyncPlan = planLinkedOrderTransitionFromServiceOrderStatus({
        serviceOrder: updated,
        nextOsStatus: nextStatus,
        orders: deduplicatedOrders,
      });
      if (orderSyncPlan) {
        await handleTransitionOrderStatus(
          orderSyncPlan.order,
          orderSyncPlan.targetStatus,
          {
            reason: orderSyncPlan.reason,
            authorizedByAdmin: orderSyncPlan.authorizedByAdmin,
            skipCrossModuleSync: true,
          }
        );
      }
      appendEvent({
        category: 'Orçamentos',
        action: 'Status da OS Atualizado',
        reference: os.osNumber,
        description: `Fase alterada para ${nextStatus}.`,
      });
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.WRITE,
        `service_orders/${os.id}`
      );
      throw new Error(friendly);
    }
  };

  const handleDeleteServiceOrder = async (osId: string) => {
    const existingOs = serviceOrders.find((item) => item.id === osId);
    try {
      await deleteDoc(doc(db, 'service_orders', osId));
      const osFinPlan = planServiceOrderFinancialSync({
        os:
          existingOs ||
          ({
            id: osId,
            osNumber: osId,
            status: 'cancelada',
            customerName: '',
            vehicleModel: '',
            reportedDefect: '',
            warrantyDays: 0,
            entryDate: getTodayIsoDate(),
            items: [],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          } as ServiceOrderRecord),
        action: 'deleted',
        existingEntries: latestFinancialEntriesRef.current,
      });
      await applyFinancialSyncPlan(osFinPlan, {
        action: 'Financeiro Cancelado (OS Excluída)',
        reference: existingOs?.osNumber || osId,
      });
      appendEvent({
        category: 'Orçamentos',
        action: 'Ordem de Serviço Excluída',
        reference: osId,
        description: 'OS removida do controle de pátio.',
      });
    } catch (error) {
      const friendly = reportFirestoreError(
        error,
        OperationType.DELETE,
        `service_orders/${osId}`
      );
      throw new Error(friendly);
    }
  };

  const handleCreateOrderFromServiceOrder = async (
    os: ServiceOrderRecord
  ): Promise<string | null> => {
    const mappedItems: OrderItem[] = os.items.map((item, idx) => ({
      lineId: item.id || `os-line-${idx + 1}`,
      sku:
        item.sku ||
        (item.itemType === 'service'
          ? `SRV-OS-${String(idx + 1).padStart(2, '0')}`
          : `PC-OS-${String(idx + 1).padStart(2, '0')}`),
      name: item.description,
      quantity:
        Number.isFinite(Number(item.quantity)) && Number(item.quantity) > 0
          ? Math.max(MIN_LINE_QUANTITY, roundQuantity(Number(item.quantity), 4))
          : 1,
      unitPrice: Math.max(0, Number(item.unitPrice) || 0),
      ...(typeof item.unitCost === 'number' && item.unitCost > 0
        ? { unitCost: item.unitCost }
        : {}),
      itemType: item.itemType,
      ...(item.brand ? { brand: item.brand } : {}),
      ...(item.catalogProductId
        ? { catalogProductId: item.catalogProductId }
        : {}),
      ...(item.serviceId ? { serviceId: item.serviceId } : {}),
    }));

    const summary = mappedItems
      .map((it) => `${it.quantity}x ${it.name}`)
      .join(' | ');

    const vehicleDesc = [
      os.vehicleModel,
      os.vehiclePlate ? `Placa ${os.vehiclePlate}` : '',
      os.vehicleYear || '',
      os.vehicleMileage || '',
    ]
      .filter(Boolean)
      .join(' · ');

    const res = await handleCreateCustomSolicitacao({
      nome_cliente: os.customerName,
      whatsapp: os.customerPhone || '',
      cpf_cnpj: os.customerDocument || '',
      contato: os.customerContact || '',
      endereco: os.customerAddress || '',
      bairro: os.customerNeighborhood || '',
      cep: os.customerZipCode || '',
      cidade_uf: os.cityState || '',
      dados_veiculo: `${os.osNumber} · ${vehicleDesc}`,
      modelo_veiculo: os.vehicleModel || '',
      motor_veiculo: os.vehicleEngine || '',
      ano_veiculo: os.vehicleYear || '',
      placa_veiculo: os.vehiclePlate || '',
      chassi_veiculo: os.vehicleChassis || '',
      peca_solicitada: summary || os.reportedDefect,
      items: mappedItems,
      observacoes: [
        `ORIGEM OFICINA: ${os.osNumber}`,
        os.mechanicName ? `Mecânico: ${os.mechanicName}` : '',
        os.notes || '',
      ]
        .filter(Boolean)
        .join(' | '),
    });

    if (!res.ok || !res.createdOrder) {
      return null;
    }

    const createdProtocol = res.createdOrder.protocol || res.createdOrder.id;
    const updatedOs: ServiceOrderRecord = {
      ...os,
      linkedOrderId: createdProtocol,
      updatedAt: new Date().toISOString(),
    };
    try {
      await setDoc(
        doc(db, 'service_orders', os.id),
        toFirestoreServiceOrderPayload(updatedOs)
      );
      const osLinkFinPlan = planServiceOrderFinancialSync({
        os: updatedOs,
        action: 'linked_to_order',
        linkedOrderProtocol: createdProtocol,
        existingEntries: latestFinancialEntriesRef.current,
      });
      await applyFinancialSyncPlan(osLinkFinPlan, {
        action: 'Financeiro Reconciliado (OS Vinculada a Pedido)',
        reference: createdProtocol,
      });
    } catch (err) {
      reportFirestoreError(err, OperationType.WRITE, `service_orders/${os.id}`);
    }
    return createdProtocol;
  };

  const financialOverdueCount = useMemo(
    () => financialEntries.filter((e) => isFinancialEntryOverdue(e)).length,
    [financialEntries]
  );

  const openServiceOrdersCount = useMemo(
    () => serviceOrders.filter((os) => isOpenWorkshopStatus(os.status)).length,
    [serviceOrders]
  );

  const pendingFiscalBillingCount = useMemo(() => {
    const queue = buildFiscalBillingQueue({
      orders: deduplicatedOrders,
      serviceOrders,
      fiscalHistory: loadFiscalHistory(),
      financialEntries,
      customers,
    });
    return queue.filter((item) => !item.isFullyBilled).length;
  }, [deduplicatedOrders, serviceOrders, financialEntries, customers, activeTab]);

  const handleOpenLinkedOrder = (linkedOrderId?: string) => {
    if (!linkedOrderId) {
      navigateToTab('orders');
      return;
    }
    const matched = findLinkedOrderById(linkedOrderId, deduplicatedOrders);
    const searchKey = matched?.protocol || linkedOrderId;
    if (
      matched &&
      !isCanonicalActiveStatus(getEffectiveCanonicalStatus(matched))
    ) {
      setHistoryOrdersFilters((prev) => ({
        ...prev,
        status: 'Todos',
        searchTerm: searchKey,
      }));
      navigateToTab('history');
      return;
    }
    setActiveOrdersFilters((prev) => ({
      ...prev,
      status: 'Todos',
      searchTerm: searchKey,
    }));
    navigateToTab('orders');
  };

  const handleOpenVehicleDossier = (plate: string) => {
    const clean = plate.trim();
    if (!clean) return;
    setDossierTargetPlate(clean);
    navigateToTab('workshop');
  };

  const handleStartManualQuoteForPlate = (plate: string) => {
    const clean = plate.trim();
    if (!clean) return;
    setManualQuotePrefillPlate(clean);
    navigateToTab('orders');
  };

  const viewTitles: Record<ActiveTab, string> = {
    dashboard: 'Visão Geral / Dashboard Operacional',
    pdv: 'Balcão Rápido (PDV) & Fechamento de Caixa Diário',
    orders: 'Central Unificada de Orçamentos & Pedidos',
    history: 'Histórico de Pedidos Concluídos & Cancelados',
    workshop: 'Ordens de Serviço (OS) · Controle de Oficina e Pátio',
    fiscal: 'Central Fiscal & Faturamento (NF-e, NFS-e e Cobranças)',
    finance: 'Financeiro · Contas a Receber, Pagar e Fluxo de Caixa',
    reports: 'Relatórios Gerenciais · DRE, Lucratividade e Curva ABC',
    bidding: 'Licitações, Empenhos & Certidões (Lei 14.133/2021)',
    purchases: 'Compras, Reposição & Entradas XML (NF-e)',
    catalog: 'Catálogo de Peças & Controle de Estoque',
    services: 'Cadastro de Serviços & Mão de Obra',
    cadastros: 'Cadastros Comerciais & Fiscais (Clientes, Fornecedores, Vendedores e CFOP)',
    form: editingProduct
      ? `Editando Peça: ${editingProduct.sku}`
      : 'Novo Cadastro de Produto',
    events: 'Log de Eventos e Histórico de Alterações',
    contract: 'Contrato Canônico v2, Inventário & Migração Reversível',
    settings: 'Configurações, Empresa & Backups em Nuvem',
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-slate-300">
          <Loader2
            className="w-8 h-8 text-orange-500 animate-spin"
            aria-hidden="true"
          />
          <p className="text-sm font-medium">
            Verificando sessão administrativa...
          </p>
        </div>
      </div>
    );
  }

  if (!currentUser || authAccessState !== 'authorized') {
    const gateMode = !currentUser
      ? 'login'
      : authAccessState === 'unverified_email'
        ? 'unverified_email'
        : authAccessState === 'unauthorized'
          ? 'unauthorized'
          : 'verifying_access';

    return (
      <AuthGateView
        mode={gateMode}
        currentUser={currentUser}
        rememberDevice={rememberDevice}
        onChangeRememberDevice={handleChangeRememberDevice}
        authLoading={authLoading}
        authError={authError}
        authSuccessMessage={authSuccessMessage}
        onClearMessages={() => {
          setAuthError(null);
          setAuthSuccessMessage(null);
        }}
        onSignInEmailPassword={handleEmailPasswordSignIn}
        onSignInGoogle={handleGoogleSignIn}
        onSendPasswordReset={handleSendPasswordReset}
        onResendVerification={handleResendVerification}
        onRefreshAuthorization={handleRefreshAuthorization}
        onSignOut={handleSignOut}
      />
    );
  }

  return (
    <>
      <ErpLayoutShell
        activeTab={activeTab}
        viewTitle={viewTitles[activeTab]}
        currentUser={currentUser}
        currentUserRole={currentUserRole}
        firestoreConnected={firestoreConnected}
        lastSyncTime={lastSyncTime}
        activeOrdersCount={activeOrdersCount}
        historyOrdersCount={historyOrdersCount}
        overdue24hCount={overdue24hCount}
        biddingCount={activeBidsCount}
        biddingAlertsCount={biddingAlertsCount}
        purchaseInvoicesCount={purchaseInvoices.length}
        pendingFiscalBillingCount={pendingFiscalBillingCount}
        financialOverdueCount={financialOverdueCount}
        openServiceOrdersCount={openServiceOrdersCount}
        productsCount={products.length}
        servicesCount={services.length}
        cadastrosCount={
          customers.length +
          suppliers.length +
          sellers.length +
          operationNatures.length
        }
        eventsCount={
          cloudAuditConnected && cloudAuditEvents.length > 0
            ? cloudAuditEvents.length
            : events.length
        }
        migrationPendingCount={migrationPendingCount}
        cloudBackupsCount={cloudSnapshots.length}
        editingProductSku={editingProduct?.sku ?? null}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        isMobileMenuOpen={isMobileMenuOpen}
        soundSettings={soundSettings}
        firestoreErrorBanner={firestoreErrorBanner}
        incomingOrderAlert={incomingOrderAlert}
        onNavigateTab={navigateToTab}
        onNavigateBack={navigateBack}
        onNavigateForward={navigateForward}
        onToggleMobileMenu={setIsMobileMenuOpen}
        onOpenNewProduct={handleOpenNewProduct}
        onOpenQuickNewQuote={() => {
          navigateToTab('orders');
          setQuickNewQuoteNonce((n) => n + 1);
        }}
        onToggleSound={() => {
          const nextEnabled = !soundSettings.enabled;
          const nextSettings = {
            ...soundSettings,
            enabled: nextEnabled,
          };
          handleUpdateSoundSettings(nextSettings);
          if (nextEnabled) {
            playNotificationPing(nextSettings);
          }
        }}
        onSignOut={handleSignOut}
        onDismissFirestoreError={() => setFirestoreErrorBanner(null)}
        onOpenIncomingOrder={() => {
          navigateToTab('orders');
          setIncomingOrderAlert((prev) => ({ ...prev, visible: false }));
        }}
        onDismissIncomingOrder={() =>
          setIncomingOrderAlert((prev) => ({ ...prev, visible: false }))
        }
      >
        <Suspense
          fallback={
            <div className="min-h-[280px] flex items-center justify-center">
              <Loader2
                className="w-6 h-6 text-orange-500 animate-spin"
                aria-hidden="true"
              />
            </div>
          }
        >
          {activeTab === 'dashboard' && (
          <DashboardView
            metrics={metrics}
            recentOrders={deduplicatedOrders}
            firestoreConnected={firestoreConnected}
            onSwitchTab={navigateToTab}
            onFilterByCategory={(category) => {
              setCatalogFilters({
                ...DEFAULT_CATALOG_FILTERS,
                category,
              });
              navigateToTab('catalog');
            }}
            onOpenNewQuotes={() => {
              setActiveOrdersFilters((prev) => ({
                ...prev,
                status: 'novo_pedido',
                overdueOnly: false,
              }));
              navigateToTab('orders');
            }}
            onOpenOverdueOrders={() => {
              setActiveOrdersFilters((prev) => ({
                ...prev,
                status: 'ALL',
                overdueOnly: true,
              }));
              navigateToTab('orders');
            }}
            onOpenCancelledOrders={() => {
              setHistoryOrdersFilters((prev) => ({
                ...prev,
                status: 'cancelado',
                overdueOnly: false,
              }));
              navigateToTab('history');
            }}
            onSelectQuoteStatus={(statusKey) => {
              if (statusKey === 'pendente') {
                setActiveOrdersFilters((prev) => ({
                  ...prev,
                  status: 'Pendente de Análise',
                  overdueOnly: false,
                }));
                navigateToTab('orders');
              } else if (statusKey === 'respondido') {
                setActiveOrdersFilters((prev) => ({
                  ...prev,
                  status: 'Orçamento Respondido no WhatsApp',
                  overdueOnly: false,
                }));
                navigateToTab('orders');
              } else if (statusKey === 'fechado') {
                setHistoryOrdersFilters((prev) => ({
                  ...prev,
                  status: 'venda_concluida',
                  overdueOnly: false,
                }));
                navigateToTab('history');
              }
            }}
            onOpenQuoteModal={(order) => {
              setActiveQuoteConflict(null);
              setProposalSaveError(null);
              setActiveQuoteOrder(order);
            }}
            onOpenNewProduct={handleOpenNewProduct}
          />
        )}

        {activeTab === 'pdv' && canAccessTab(currentUserRole, 'pdv') && (
          <PosCashRegisterView
            products={products}
            services={services}
            customers={customers}
            sellers={sellers}
            companyProfile={companyProfile}
            operatorName={
              currentUser.displayName || currentUser.email || 'Operador'
            }
            operatorEmail={currentUser.email || undefined}
            canWriteFinance={canAccessFinance(currentUserRole)}
            onCompletePosSale={handleCompletePosSale}
            onSaveCashMovementFinancial={
              canAccessFinance(currentUserRole)
                ? handleSaveFinancialEntry
                : undefined
            }
            onNavigateToFiscal={
              canAccessTab(currentUserRole, 'fiscal')
                ? () => navigateToTab('fiscal')
                : undefined
            }
            onNavigateToVehicleDossier={
              canAccessTab(currentUserRole, 'workshop')
                ? handleOpenVehicleDossier
                : undefined
            }
          />
        )}

        {activeTab === 'orders' && canAccessTab(currentUserRole, 'orders') && (
          <OrdersView
            orders={deduplicatedOrders}
            mode="active"
            statusFilter={activeOrdersFilters.status}
            onStatusFilterChange={(status) =>
              setActiveOrdersFilters((prev) => ({ ...prev, status }))
            }
            filters={activeOrdersFilters}
            onFiltersChange={(next) =>
              setActiveOrdersFilters((prev) => ({ ...prev, ...next }))
            }
            onUpdateOrderStatus={handleUpdateOrderStatus}
            onTransitionOrderStatus={handleTransitionOrderStatus}
            onRecoverMirror={handleRecoverMirror}
            operationFeedback={ordersOperationFeedback}
            onDismissOperationFeedback={() => setOrdersOperationFeedback(null)}
            onOpenQuoteModal={(order) => {
              setActiveQuoteConflict(null);
              setProposalSaveError(null);
              setActiveQuoteOrder(order);
            }}
            onExportOrdersCsv={handleExportOrdersCsv}
            onDeleteOrder={handleDeleteOrder}
            onDuplicateOrder={handleDuplicateOrder}
            onCreateCustomSolicitacao={handleCreateCustomSolicitacao}
            onCreateManualBatch={handleCreateManualBatch}
            onSaveBatchVehiclesToFleet={handleSaveBatchVehiclesToFleet}
            openManualModalNonce={quickNewQuoteNonce}
            onSwitchToHistoryTab={() => navigateToTab('history')}
            companyProfile={companyProfile}
            sellers={sellers}
            customers={customers}
            onQuickSaveCustomer={handleQuickSaveCustomerFromQuote}
            catalogProducts={products}
            catalogServices={services}
            linkedBids={publicBids}
            linkedServiceOrders={serviceOrders}
            onOpenBiddingTab={() => navigateToTab('bidding')}
            onOpenWorkshopTab={() => navigateToTab('workshop')}
            onOpenVehicleDossier={
              canAccessTab(currentUserRole, 'workshop')
                ? handleOpenVehicleDossier
                : undefined
            }
            prefillManualQuotePlate={manualQuotePrefillPlate}
            onClearPrefillManualQuotePlate={() => setManualQuotePrefillPlate(null)}
            canViewInternalCosts={canViewInternalCosts(currentUserRole)}
          />
        )}

        {activeTab === 'history' && canAccessTab(currentUserRole, 'history') && (
          <OrdersView
            orders={deduplicatedOrders}
            mode="history"
            statusFilter={historyOrdersFilters.status}
            onStatusFilterChange={(status) =>
              setHistoryOrdersFilters((prev) => ({ ...prev, status }))
            }
            filters={historyOrdersFilters}
            onFiltersChange={(next) =>
              setHistoryOrdersFilters((prev) => ({ ...prev, ...next }))
            }
            onUpdateOrderStatus={handleUpdateOrderStatus}
            onTransitionOrderStatus={handleTransitionOrderStatus}
            onRecoverMirror={handleRecoverMirror}
            operationFeedback={ordersOperationFeedback}
            onDismissOperationFeedback={() => setOrdersOperationFeedback(null)}
            onOpenQuoteModal={(order) => {
              setActiveQuoteConflict(null);
              setProposalSaveError(null);
              setActiveQuoteOrder(order);
            }}
            onExportOrdersCsv={handleExportOrdersCsv}
            onDeleteOrder={handleDeleteOrder}
            onDuplicateOrder={handleDuplicateOrder}
            onSaveBatchVehiclesToFleet={handleSaveBatchVehiclesToFleet}
            onSwitchToActiveTab={() => navigateToTab('orders')}
            companyProfile={companyProfile}
            customers={customers}
            catalogProducts={products}
            linkedBids={publicBids}
            linkedServiceOrders={serviceOrders}
            onOpenBiddingTab={() => navigateToTab('bidding')}
            onOpenWorkshopTab={() => navigateToTab('workshop')}
            onOpenVehicleDossier={
              canAccessTab(currentUserRole, 'workshop')
                ? handleOpenVehicleDossier
                : undefined
            }
            canViewInternalCosts={canViewInternalCosts(currentUserRole)}
          />
        )}

        {activeTab === 'workshop' && canAccessTab(currentUserRole, 'workshop') && (
          <ServiceOrdersView
            serviceOrders={serviceOrders}
            orders={deduplicatedOrders}
            customers={customers}
            products={products}
            services={services}
            companyProfile={companyProfile}
            onSaveServiceOrder={handleSaveServiceOrder}
            onUpdateServiceOrderStatus={handleUpdateServiceOrderStatus}
            onDeleteServiceOrder={handleDeleteServiceOrder}
            onCreateOrderFromServiceOrder={handleCreateOrderFromServiceOrder}
            onOpenOrdersTab={handleOpenLinkedOrder}
            onQuickSaveCustomer={handleQuickSaveCustomerFromQuote}
            initialDossierPlate={dossierTargetPlate}
            onClearInitialDossierPlate={() => setDossierTargetPlate(null)}
            onOpenNewQuoteForPlate={
              canAccessTab(currentUserRole, 'orders')
                ? handleStartManualQuoteForPlate
                : undefined
            }
          />
        )}

        {activeTab === 'fiscal' && canAccessTab(currentUserRole, 'fiscal') && (
          <FiscalCenterView
            orders={deduplicatedOrders}
            serviceOrders={serviceOrders}
            products={products}
            customers={customers}
            financialEntries={financialEntries}
            onSaveFinancialEntry={handleSaveFinancialEntry}
            onBatchSaveFinancialEntries={handleBatchCreateFinancialEntries}
            onNavigateToSettings={() => navigateToTab('settings')}
            onNavigateToPurchases={() => navigateToTab('purchases')}
          />
        )}

        {activeTab === 'finance' && canAccessTab(currentUserRole, 'finance') && (
          <FinancialView
            entries={financialEntries}
            orders={orders}
            purchaseInvoices={purchaseInvoices}
            bids={publicBids}
            serviceOrders={serviceOrders}
            customers={customers}
            suppliers={suppliers}
            onSaveEntry={handleSaveFinancialEntry}
            onBatchCreateEntries={handleBatchCreateFinancialEntries}
            onDeleteEntry={handleDeleteFinancialEntry}
            onOpenCsvImport={() =>
              setCsvImportModal({ open: true, entityType: 'financial' })
            }
          />
        )}

        {activeTab === 'reports' && canAccessTab(currentUserRole, 'reports') && (
          <ReportsView
            orders={orders}
            products={products}
            purchaseInvoices={purchaseInvoices}
            bids={publicBids}
            financialEntries={financialEntries}
            sellers={sellers}
            onSaveFinancialEntry={handleSaveFinancialEntry}
          />
        )}

        {activeTab === 'bidding' && canAccessTab(currentUserRole, 'bidding') && (
          <BiddingView
            bids={publicBids}
            certificates={certificates}
            customers={customers}
            products={products}
            services={services}
            companyProfile={companyProfile}
            operationNatures={operationNatures}
            onSaveBid={handleSavePublicBid}
            onUpdateBidStatus={handleUpdateBidStatus}
            onDeleteBid={handleDeletePublicBid}
            onCreateOrderFromBid={handleCreateOrderFromBid}
            onOpenOrdersTab={handleOpenLinkedOrder}
            onSaveCertificate={handleSaveCertificate}
            onToggleCertificateActive={handleToggleCertificateActive}
            onDeleteCertificate={handleDeleteCertificate}
            onSeedSuggestedCertificates={handleSeedSuggestedCertificates}
            browserNotificationSettings={browserNotificationSettings}
            onUpdateBrowserNotificationSettings={
              handleUpdateBrowserNotificationSettings
            }
          />
        )}

        {activeTab === 'purchases' && canAccessTab(currentUserRole, 'purchases') && (
          <PurchaseXmlImportView
            products={products}
            suppliers={suppliers}
            purchaseInvoices={purchaseInvoices}
            supplierLinks={supplierLinks}
            operationNatures={operationNatures}
            orders={orders}
            serviceOrders={serviceOrders}
            companyProfile={companyProfile}
            onConfirmImport={handleConfirmPurchaseXmlImport}
            onDeletePurchaseInvoice={handleDeletePurchaseInvoice}
            onNavigateToCatalog={() => navigateToTab('catalog')}
          />
        )}

        {(activeTab === 'cadastros' ||
          activeTab === 'catalog' ||
          activeTab === 'services') && (() => {
          const cadPerms = getCadastrosPermissions(currentUserRole);
          return (
          <CadastrosView
            currentUserRole={currentUserRole}
            initialSubTab={
              activeTab === 'services'
                ? 'services'
                : activeTab === 'catalog'
                  ? 'products'
                  : undefined
            }
            productsCount={products.length}
            servicesCount={services.length}
            onOpenNewProduct={
              cadPerms.canCreateEditProducts ? handleOpenNewProduct : undefined
            }
            onOpenVehicleDossier={
              canAccessTab(currentUserRole, 'workshop')
                ? handleOpenVehicleDossier
                : undefined
            }
            productsContent={
              <CatalogView
                products={products}
                filteredProducts={filteredProducts}
                filters={catalogFilters}
                onFilterChange={(next) =>
                  setCatalogFilters((prev) => ({ ...prev, ...next }))
                }
                onResetFilters={() =>
                  setCatalogFilters({ ...DEFAULT_CATALOG_FILTERS })
                }
                onEditProduct={handleEditProduct}
                onDeleteProduct={handleDeleteProduct}
                onBatchDeleteProducts={handleBatchDeleteProducts}
                onBatchUpdateCategory={handleBatchUpdateCategory}
                onQuickStockChange={handleQuickStockChange}
                onOpenNewProduct={handleOpenNewProduct}
                onOpenPurchaseXmlImport={
                  cadPerms.canCreateEditProducts
                    ? () => navigateToTab('purchases')
                    : undefined
                }
                onOpenCsvImport={
                  cadPerms.canCreateEditProducts
                    ? () => setCsvImportModal({ open: true, entityType: 'products' })
                    : undefined
                }
                onExportCatalogCsv={handleExportCatalogCsv}
                canEditProducts={cadPerms.canCreateEditProducts}
                canDeleteProducts={cadPerms.canDeleteProducts}
                canManageStock={cadPerms.canManageStockQuickAdjust}
                canViewInternalCosts={canViewInternalCosts(currentUserRole)}
              />
            }
            servicesContent={
              <ServicesView
                services={services}
                onSaveService={handleSaveService}
                onToggleServiceActive={handleToggleServiceActive}
                onDeleteService={handleDeleteService}
                onSeedSuggestedServices={handleSeedSuggestedServices}
                canEdit={cadPerms.canCreateEditServices}
                canDelete={cadPerms.canDeleteServices}
              />
            }
            onOpenCsvImport={(entityType) =>
              setCsvImportModal({ open: true, entityType })
            }
            customers={customers}
            suppliers={suppliers}
            sellers={sellers}
            operationNatures={operationNatures}
            onSaveCustomer={handleSaveCustomer}
            onToggleCustomerActive={handleToggleCustomerActive}
            onDeleteCustomer={handleDeleteCustomer}
            onSaveSupplier={handleSaveSupplier}
            onToggleSupplierActive={handleToggleSupplierActive}
            onDeleteSupplier={handleDeleteSupplier}
            onSaveSeller={handleSaveSeller}
            onToggleSellerActive={handleToggleSellerActive}
            onDeleteSeller={handleDeleteSeller}
            onSaveOperationNature={handleSaveOperationNature}
            onToggleOperationNatureActive={handleToggleOperationNatureActive}
            onDeleteOperationNature={handleDeleteOperationNature}
            onSeedSuggestedOperationNatures={handleSeedSuggestedOperationNatures}
          />
          );
        })()}

        {activeTab === 'form' && canAccessTab(currentUserRole, 'form') && (
          <ProductFormView
            editingProduct={editingProduct}
            nextAutoCode={nextAutoProductCode.formattedCode}
            isSaving={isSavingProduct}
            saveError={productSaveError}
            canEditInternalCosts={canEditInternalCosts(currentUserRole)}
            onSaveProduct={handleSaveProduct}
            onCancel={() => {
              setEditingProduct(null);
              setProductSaveError(null);
              navigateToTab('catalog');
            }}
          />
        )}

        {(activeTab === 'settings' ||
          activeTab === 'events' ||
          activeTab === 'contract') &&
          canAccessTab(currentUserRole, activeTab) && (
          <SettingsBackupsView
            initialSubTab={
              activeTab === 'events'
                ? 'events'
                : activeTab === 'contract'
                  ? 'contract'
                  : 'general'
            }
            onSelectSubTab={(subTab) => {
              if (subTab === 'events') navigateToTab('events');
              else if (subTab === 'contract') navigateToTab('contract');
              else navigateToTab('settings');
            }}
            eventsCount={
              cloudAuditConnected && cloudAuditEvents.length > 0
                ? cloudAuditEvents.length
                : events.length
            }
            migrationPendingCount={migrationPendingCount}
            eventsContent={
              canViewAuditLogs(currentUserRole) ? (
                <EventLogView
                  events={
                    cloudAuditConnected && cloudAuditEvents.length > 0
                      ? cloudAuditEvents
                      : events
                  }
                  cloudAuditConnected={cloudAuditConnected}
                  filters={eventLogFilters}
                  onFiltersChange={(next) =>
                    setEventLogFilters((prev) => ({ ...prev, ...next }))
                  }
                  onResetEvents={handleResetEvents}
                  onPruneEvents={handlePruneEvents}
                />
              ) : null
            }
            contractContent={
              <ContractMigrationView
                inventory={migrationInventory}
                rawSolicitacoes={rawSolicitacoesDocs}
                rawOrders={rawOrdersDocs}
                busyDocId={migrationBusyDocId}
                actionFeedback={migrationFeedback}
                onDismissFeedback={() => setMigrationFeedback(null)}
                onMigrateSingle={handleMigrateSingle}
                onMigrateAllLegacy={handleMigrateAllLegacy}
                onRollbackSingle={handleRollbackSingle}
                onRecoverMirror={handleRecoverMirror}
              />
            }
            soundSettings={soundSettings}
            onUpdateSoundSettings={handleUpdateSoundSettings}
            browserNotificationSettings={browserNotificationSettings}
            onUpdateBrowserNotificationSettings={
              handleUpdateBrowserNotificationSettings
            }
            onOpenOrdersFromNotification={() => navigateToTab('orders')}
            cloudSnapshots={cloudSnapshots}
            isLoadingSnapshots={isLoadingSnapshots}
            snapshotsError={snapshotsError}
            onRefreshSnapshots={refreshCloudSnapshots}
            onCreateCloudSnapshot={handleCreateCloudSnapshot}
            onHydrateCloudSnapshot={handleHydrateCloudSnapshot}
            onDeleteCloudSnapshot={handleDeleteCloudSnapshot}
            onExportCurrentJsonBackup={handleExportCurrentJsonBackup}
            onBuildRestorePreview={handleBuildRestorePreview}
            onExecuteRestorePlan={handleExecuteRestorePlan}
            onRollbackRestore={handleRollbackRestore}
            currentUser={currentUser}
            currentUserRole={currentUserRole}
            isPrimaryAdmin={isPrimaryAdmin}
            adminsList={adminsList}
            isLoadingAdmins={isLoadingAdmins}
            adminsError={adminsError}
            onRefreshAdmins={refreshAuthorizedAdmins}
            onSaveOwnPassword={handleSaveOwnPassword}
            onRegisterNewAdmin={handleRegisterNewAdmin}
            onAuthorizeExistingByUid={handleAuthorizeExistingByUid}
            onUpdateUserRole={handleUpdateUserRole}
            onRevokeAdmin={handleRevokeAdmin}
            isUsingDefaultDeletePassword={!securitySettingsDoc}
            deletePasswordUpdatedAt={securitySettingsDoc?.updatedAt}
            onSaveDeletePassword={handleSaveDeletePassword}
            companyProfile={companyProfile}
            onSaveCompanyProfile={handleSaveCompanyProfile}
            onInternalCostMigrationEvent={(evt) =>
              appendEvent({
                category: 'Sistema',
                action: evt.action,
                description: evt.description,
                delta: evt.delta,
                reference: evt.reference,
              })
            }
          />
        )}
        </Suspense>
      </ErpLayoutShell>

      {/* Modal de Precificação Comercial, Vínculo de Estoque, Serviços e Geração de PDF/WhatsApp */}
      {activeQuoteOrder && (
        <Suspense fallback={null}>
          <QuotePricingModal
            order={activeQuoteOrder}
            catalogProducts={products}
            catalogServices={services}
            sellers={sellers}
            customers={customers}
            onQuickSaveCustomer={handleQuickSaveCustomerFromQuote}
            operationNatures={operationNatures}
            companyProfile={companyProfile}
            remoteConflict={activeQuoteConflict}
            isSaving={isSavingProposal}
            saveError={proposalSaveError}
            reloadNonce={quoteReloadNonce}
            onDraftStateChange={(draft) => {
              activeDraftRef.current = draft;
            }}
            onReloadLatestVersion={handleReloadLatestQuoteVersion}
            onDismissConflict={() => setActiveQuoteConflict(null)}
            onClose={() => {
              if (isSavingProposal) return;
              activeDraftRef.current = null;
              setActiveQuoteConflict(null);
              setProposalSaveError(null);
              setActiveQuoteOrder(null);
            }}
            onSaveCanonicalProposal={handleSaveCanonicalProposal}
            onSaveQuoteAndReply={handleSaveQuoteAndReply}
            currentOperatorLabel={
              currentUser?.displayName ||
              currentUser?.email ||
              'Administrador'
            }
            onFetchConfirmedProposal={handleFetchConfirmedProposalFromServer}
            onRemoteVersionMismatch={(conflict) => {
              setActiveQuoteConflict(conflict);
            }}
            onRecordPdfEmission={(emission: QuotePdfEmissionRecord) => {
              const pdfEvt = createPdfEmissionEventPayload(
                emission,
                activeQuoteOrder?.customerName
              );
              appendEvent({
                ...pdfEvt,
                operation: 'proposal_pdf_emitted',
                entity: 'solicitacoes_orcamento',
                recordId: emission.canonicalId,
                newValue: {
                  protocol: emission.protocol,
                  documentVersion: emission.documentVersion,
                  finalTotal: emission.finalTotal,
                  autoSavedBeforeEmission: emission.autoSavedBeforeEmission,
                },
              });
            }}
            batchSiblingOrders={getBatchSiblingOrders(
              deduplicatedOrders,
              activeQuoteOrder
            )}
            onSelectBatchSibling={(siblingOrder) => {
              activeDraftRef.current = null;
              setActiveQuoteConflict(null);
              setProposalSaveError(null);
              setActiveQuoteOrder(siblingOrder);
            }}
            onApplyBatchCommercialTerms={handleApplyBatchCommercialTerms}
            canViewInternalCosts={canViewInternalCosts(currentUserRole)}
          />
        </Suspense>
      )}

      {/* Modal de Importação CSV / Planilhas (Matrix · IBExpert · Excel) */}
      {csvImportModal.open && (
        <Suspense fallback={null}>
          <CsvSpreadsheetImportModal
            isOpen={csvImportModal.open}
            initialEntityType={csvImportModal.entityType}
            products={products}
            productCodeLastNumber={productCodeLastNumber}
            customers={customers}
            suppliers={suppliers}
            financialEntries={financialEntries}
            canEditInternalCosts={canEditInternalCosts(currentUserRole)}
            onClose={() =>
              setCsvImportModal((prev) => ({ ...prev, open: false }))
            }
            onExecuteImport={handleExecuteCsvSpreadsheetImport}
          />
        </Suspense>
      )}
    </>
  );
}
