import React, { useState, useRef } from 'react';
import {
  Volume2,
  VolumeX,
  BellRing,
  CheckCircle2,
  ShieldCheck,
  CloudUpload,
  Download,
  Upload,
  AlertTriangle,
  RotateCcw,
  RefreshCw,
  Trash2,
  FileJson,
  Loader2,
  Check,
  X,
  Database,
  Lock,
  Building2,
  Save,
  Bell,
  BellOff,
  Smartphone,
  Settings,
  History,
  GitCompareArrows,
} from 'lucide-react';
import {
  type UserSoundSettings,
  playNotificationPing,
} from '../erp/erpLogic';
import {
  DEFAULT_BROWSER_NOTIFICATION_SETTINGS,
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  showIncomingQuoteBrowserNotification,
  type BrowserNotificationPermissionState,
  type BrowserNotificationSettings,
} from '../erp/browserNotifications';
import {
  DEFAULT_COMPANY_PROFILE,
  INVOICE_PAYMENT_TYPES,
  type CompanyProfile,
} from '../erp/serviceCatalog';
import {
  BACKUP_RETENTION_DAYS,
  getBackupTotalRecordsCount,
  isCloudBackupManifestOnly,
  parseAndVerifyBackupJson,
  verifyBackupSnapshotIntegrity,
  downloadBackupSnapshotJson,
  type ErpCloudBackupDocument,
  type RestorePreviewPlan,
  type RestoreProgressEvent,
  type RestoreExecutionReport,
} from '../erp/backupEngine';
import type { User } from '../firebase';
import type { AdminUserRecord } from '../erp/adminAccessService';
import { AdminAccessSettingsSection } from './AdminAccessSettingsSection';
import { ProductInternalCostMigrationCard } from './ProductInternalCostMigrationCard';
import { canViewProductCostMigrationCard } from '../erp/productInternalCostMigrationUi';
import { FiscalConfigSettingsCard } from './FiscalConfigSettingsCard';
import { canManageFiscalConfig } from '../erp/fiscalConfigService';
import type { ErpRole } from '../erp/rbac';
import { CnpjLookupField } from './BrazilLookupInputs';
import type { CnpjLookupResult } from '../erp/brazilLookup';

export interface SettingsBackupsViewProps {
  soundSettings: UserSoundSettings;
  onUpdateSoundSettings: (next: UserSoundSettings) => void;
  browserNotificationSettings?: BrowserNotificationSettings;
  onUpdateBrowserNotificationSettings?: (
    next: BrowserNotificationSettings
  ) => void;
  onOpenOrdersFromNotification?: () => void;
  cloudSnapshots: ErpCloudBackupDocument[];
  isLoadingSnapshots: boolean;
  snapshotsError: string | null;
  onRefreshSnapshots: () => Promise<void>;
  onCreateCloudSnapshot: (kind: 'manual' | 'daily') => Promise<{
    ok: boolean;
    message: string;
    snapshot?: ErpCloudBackupDocument;
  }>;
  onHydrateCloudSnapshot?: (
    snapshot: ErpCloudBackupDocument
  ) => Promise<ErpCloudBackupDocument>;
  onDeleteCloudSnapshot: (snapshotId: string) => Promise<{
    ok: boolean;
    message: string;
  }>;
  onExportCurrentJsonBackup: () => Promise<{ ok: boolean; message: string }>;
  onBuildRestorePreview: (
    snapshot: ErpCloudBackupDocument,
    meta?: { isLegacyV1?: boolean; checksumVerified?: boolean }
  ) => RestorePreviewPlan;
  onExecuteRestorePlan: (params: {
    plan: RestorePreviewPlan;
    overwriteNewerRecords: boolean;
    explicitOverwriteConfirmed: boolean;
    onProgress: (event: RestoreProgressEvent) => void;
  }) => Promise<RestoreExecutionReport>;
  onRollbackRestore: (params: {
    rollbackSnapshot: ErpCloudBackupDocument;
    onProgress: (event: RestoreProgressEvent) => void;
  }) => Promise<RestoreExecutionReport>;
  currentUser: User;
  currentUserRole?: ErpRole;
  isPrimaryAdmin: boolean;
  adminsList: AdminUserRecord[];
  isLoadingAdmins: boolean;
  adminsError: string | null;
  onRefreshAdmins: () => Promise<void>;
  onSaveOwnPassword: (newPassword: string) => Promise<{
    ok: boolean;
    message: string;
  }>;
  onRegisterNewAdmin: (params: {
    displayName: string;
    email: string;
    password: string;
    role: ErpRole;
  }) => Promise<{ ok: boolean; message: string }>;
  onAuthorizeExistingByUid: (params: {
    displayName: string;
    email: string;
    uid: string;
    role: ErpRole;
  }) => Promise<{ ok: boolean; message: string }>;
  onUpdateUserRole?: (params: {
    uid: string;
    email: string;
    newRole: ErpRole;
    reason?: string;
    displayName?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  onRevokeAdmin: (
    uid: string,
    email: string
  ) => Promise<{ ok: boolean; message: string }>;
  isUsingDefaultDeletePassword: boolean;
  deletePasswordUpdatedAt?: string;
  onSaveDeletePassword: (
    newPassword: string,
    confirmPassword: string
  ) => Promise<{ ok: boolean; message: string }>;
  companyProfile?: CompanyProfile;
  onSaveCompanyProfile?: (
    profile: CompanyProfile
  ) => Promise<{ ok: boolean; message: string }>;
  initialSubTab?: 'general' | 'events' | 'contract';
  onSelectSubTab?: (subTab: 'general' | 'events' | 'contract') => void;
  eventsCount?: number;
  migrationPendingCount?: number;
  eventsContent?: React.ReactNode;
  contractContent?: React.ReactNode;
  onInternalCostMigrationEvent?: (event: {
    action: string;
    description: string;
    delta?: string;
    reference?: string;
  }) => void;
}

export const SettingsBackupsView: React.FC<SettingsBackupsViewProps> = ({
  soundSettings,
  onUpdateSoundSettings,
  browserNotificationSettings = DEFAULT_BROWSER_NOTIFICATION_SETTINGS,
  onUpdateBrowserNotificationSettings,
  onOpenOrdersFromNotification,
  cloudSnapshots,
  isLoadingSnapshots,
  snapshotsError,
  onRefreshSnapshots,
  onCreateCloudSnapshot,
  onHydrateCloudSnapshot,
  onDeleteCloudSnapshot,
  onExportCurrentJsonBackup,
  onBuildRestorePreview,
  onExecuteRestorePlan,
  onRollbackRestore,
  currentUser,
  currentUserRole = 'proprietario',
  isPrimaryAdmin,
  adminsList,
  isLoadingAdmins,
  adminsError,
  onRefreshAdmins,
  onSaveOwnPassword,
  onRegisterNewAdmin,
  onAuthorizeExistingByUid,
  onUpdateUserRole,
  onRevokeAdmin,
  isUsingDefaultDeletePassword,
  deletePasswordUpdatedAt,
  onSaveDeletePassword,
  companyProfile = DEFAULT_COMPANY_PROFILE,
  onSaveCompanyProfile,
  initialSubTab = 'general',
  onSelectSubTab,
  eventsCount = 0,
  migrationPendingCount = 0,
  eventsContent,
  contractContent,
  onInternalCostMigrationEvent,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<
    'general' | 'events' | 'contract'
  >(initialSubTab);

  React.useEffect(() => {
    setActiveSubTab(initialSubTab);
  }, [initialSubTab]);

  const handleChangeSubTab = (next: 'general' | 'events' | 'contract') => {
    setActiveSubTab(next);
    onSelectSubTab?.(next);
  };

  const [companyDraft, setCompanyDraft] = useState<CompanyProfile>(() => ({
    ...DEFAULT_COMPANY_PROFILE,
    ...companyProfile,
  }));
  const [isSavingCompany, setIsSavingCompany] = useState(false);
  const [companyFeedback, setCompanyFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  React.useEffect(() => {
    setCompanyDraft({
      ...DEFAULT_COMPANY_PROFILE,
      ...companyProfile,
    });
  }, [companyProfile]);

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveCompanyProfile) return;
    setIsSavingCompany(true);
    setCompanyFeedback(null);
    try {
      const res = await onSaveCompanyProfile(companyDraft);
      setCompanyFeedback({
        type: res.ok ? 'success' : 'error',
        message: res.message,
      });
    } finally {
      setIsSavingCompany(false);
    }
  };

  const [testedSound, setTestedSound] = useState(false);
  const [notifPermission, setNotifPermission] =
    useState<BrowserNotificationPermissionState>(() =>
      getBrowserNotificationPermission()
    );
  const [notifFeedback, setNotifFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [requestingNotifPerm, setRequestingNotifPerm] = useState(false);
  const [isCreatingSnapshot, setIsCreatingSnapshot] = useState(false);
  const [isExportingJson, setIsExportingJson] = useState(false);
  const [hydratingSnapshotId, setHydratingSnapshotId] = useState<string | null>(
    null
  );
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Estado do Assistente de Restauração Segura
  const [restorePreview, setRestorePreview] =
    useState<RestorePreviewPlan | null>(null);
  const [overwriteNewer, setOverwriteNewer] = useState(false);
  const [overwriteConfirmText, setOverwriteConfirmText] = useState('');
  const [isApplyingRestore, setIsApplyingRestore] = useState(false);
  const [restoreProgress, setRestoreProgress] =
    useState<RestoreProgressEvent | null>(null);
  const [lastRestoreReport, setLastRestoreReport] =
    useState<RestoreExecutionReport | null>(null);
  const [isRollingBack, setIsRollingBack] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const volumePercent = Math.round(soundSettings.volume * 100);

  const handleToggleSound = () => {
    const nextEnabled = !soundSettings.enabled;
    const nextSettings: UserSoundSettings = {
      ...soundSettings,
      enabled: nextEnabled,
    };
    onUpdateSoundSettings(nextSettings);
    if (nextEnabled) {
      playNotificationPing(nextSettings);
    }
  };

  const handleVolumeChange = (nextPct: number) => {
    const clamped = Math.min(100, Math.max(10, nextPct));
    onUpdateSoundSettings({
      ...soundSettings,
      volume: Number((clamped / 100).toFixed(2)),
    });
  };

  const handleTestPing = () => {
    playNotificationPing({ enabled: true, volume: soundSettings.volume });
    setTestedSound(true);
    window.setTimeout(() => setTestedSound(false), 2500);
  };

  const handleToggleBrowserNotifications = async () => {
    if (!onUpdateBrowserNotificationSettings) return;
    setNotifFeedback(null);

    if (browserNotificationSettings.enabled) {
      onUpdateBrowserNotificationSettings({
        ...browserNotificationSettings,
        enabled: false,
      });
      setNotifFeedback({
        type: 'info',
        message: 'Notificações nativas desativadas neste dispositivo.',
      });
      return;
    }

    setRequestingNotifPerm(true);
    try {
      const res = await requestBrowserNotificationPermission();
      setNotifPermission(res.permission);
      if (res.ok) {
        const nextSettings: BrowserNotificationSettings = {
          ...browserNotificationSettings,
          enabled: true,
        };
        onUpdateBrowserNotificationSettings(nextSettings);
        setNotifFeedback({ type: 'success', message: res.message });
      } else {
        setNotifFeedback({ type: 'error', message: res.message });
      }
    } finally {
      setRequestingNotifPerm(false);
    }
  };

  const handleTestBrowserNotification = async () => {
    setNotifFeedback(null);
    let currentPerm = getBrowserNotificationPermission();
    setNotifPermission(currentPerm);

    if (currentPerm !== 'granted') {
      setRequestingNotifPerm(true);
      try {
        const res = await requestBrowserNotificationPermission();
        currentPerm = res.permission;
        setNotifPermission(currentPerm);
        if (!res.ok) {
          setNotifFeedback({ type: 'error', message: res.message });
          return;
        }
        onUpdateBrowserNotificationSettings?.({
          ...browserNotificationSettings,
          enabled: true,
        });
      } finally {
        setRequestingNotifPerm(false);
      }
    }

    const result = await showIncomingQuoteBrowserNotification(
      {
        protocol: '#COT-TESTE',
        customerName: 'Cliente Exemplo (Landing Page)',
        vehicleInfo: 'Caminhão Volvo FH 540',
        partSummary: 'Mangueira hidráulica R2AT 3/4"',
        origin: 'site_landing',
      },
      { ...browserNotificationSettings, enabled: true },
      {
        forceTest: true,
        onClick: () => {
          onOpenOrdersFromNotification?.();
        },
      }
    );

    if (result.shown) {
      playNotificationPing(soundSettings);
      setNotifFeedback({
        type: 'success',
        message:
          'Notificação de teste enviada! Se não apareceu na tela, verifique se o modo "Não Perturbe" do Windows ou celular está desligado.',
      });
    } else {
      setNotifFeedback({
        type: 'error',
        message:
          result.message ||
          'Não foi possível exibir a notificação agora. Verifique as permissões do navegador.',
      });
    }
  };

  const handleCreateManualSnapshot = async () => {
    setIsCreatingSnapshot(true);
    setStatusFeedback(null);
    try {
      const result = await onCreateCloudSnapshot('manual');
      setStatusFeedback({
        type: result.ok ? 'success' : 'error',
        message: result.message,
      });
    } finally {
      setIsCreatingSnapshot(false);
    }
  };

  const handleExportJsonNow = async () => {
    setIsExportingJson(true);
    setStatusFeedback(null);
    try {
      const result = await onExportCurrentJsonBackup();
      setStatusFeedback({
        type: result.ok ? 'success' : 'error',
        message: result.message,
      });
    } finally {
      setIsExportingJson(false);
    }
  };

  const handleDeleteSnapshot = async (snapshotId: string) => {
    setDeletingId(snapshotId);
    setStatusFeedback(null);
    try {
      const result = await onDeleteCloudSnapshot(snapshotId);
      setStatusFeedback({
        type: result.ok ? 'success' : 'error',
        message: result.message,
      });
    } finally {
      setDeletingId(null);
    }
  };

  const resolveSnapshotForUse = async (
    snapshot: ErpCloudBackupDocument
  ): Promise<ErpCloudBackupDocument> => {
    if (!isCloudBackupManifestOnly(snapshot)) {
      return snapshot;
    }
    if (!onHydrateCloudSnapshot) {
      return snapshot;
    }
    return onHydrateCloudSnapshot(snapshot);
  };

  const handleOpenPreviewForSnapshot = async (
    snapshot: ErpCloudBackupDocument
  ) => {
    setStatusFeedback(null);
    setHydratingSnapshotId(snapshot.id);
    try {
      const resolved = await resolveSnapshotForUse(snapshot);
      const checksumOk = verifyBackupSnapshotIntegrity(resolved);
      if (!checksumOk) {
        setStatusFeedback({
          type: 'error',
          message:
            'Falha de integridade (checksum divergente) ao carregar lotes deste backup na nuvem.',
        });
        return;
      }
      const plan = onBuildRestorePreview(resolved, {
        isLegacyV1: false,
        checksumVerified: checksumOk,
      });
      setRestorePreview(plan);
      setOverwriteNewer(false);
      setOverwriteConfirmText('');
      setLastRestoreReport(null);
    } catch (err) {
      setStatusFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Falha ao carregar os dados completos deste backup.',
      });
    } finally {
      setHydratingSnapshotId(null);
    }
  };

  const handleDownloadCloudSnapshotJson = async (
    snapshot: ErpCloudBackupDocument
  ) => {
    setStatusFeedback(null);
    setHydratingSnapshotId(snapshot.id);
    try {
      const resolved = await resolveSnapshotForUse(snapshot);
      const filename = downloadBackupSnapshotJson(resolved);
      setStatusFeedback({
        type: 'success',
        message: `Arquivo "${filename}" baixado com todos os módulos (${resolved.checksum}).`,
      });
    } catch (err) {
      setStatusFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Falha ao baixar backup completo em JSON.',
      });
    } finally {
      setHydratingSnapshotId(null);
    }
  };

  const handleJsonFileSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setStatusFeedback(null);
    try {
      const rawText = await file.text();
      const validation = parseAndVerifyBackupJson(rawText);
      if (!validation.valid || !validation.snapshot) {
        setStatusFeedback({
          type: 'error',
          message:
            validation.error || 'Arquivo de backup inválido ou corrompido.',
        });
        return;
      }
      const plan = onBuildRestorePreview(validation.snapshot, {
        isLegacyV1: Boolean(validation.isLegacyV1),
        checksumVerified: Boolean(validation.checksumVerified),
      });
      setRestorePreview(plan);
      setOverwriteNewer(false);
      setOverwriteConfirmText('');
      setLastRestoreReport(null);
    } catch {
      setStatusFeedback({
        type: 'error',
        message:
          'Não foi possível ler o arquivo selecionado. Escolha um arquivo .json válido.',
      });
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const explicitOverwriteConfirmed =
    !overwriteNewer ||
    overwriteConfirmText.trim().toUpperCase() === 'SUBSTITUIR';

  const canConfirmRestore =
    Boolean(restorePreview) &&
    !isApplyingRestore &&
    explicitOverwriteConfirmed &&
    (restorePreview!.counts.newRecords > 0 ||
      restorePreview!.counts.updatesFromNewerBackup > 0 ||
      (overwriteNewer && restorePreview!.counts.conflictsLiveNewer > 0));

  const handleConfirmApplyRestore = async () => {
    if (!restorePreview || !canConfirmRestore) return;
    setIsApplyingRestore(true);
    setStatusFeedback(null);
    try {
      const report = await onExecuteRestorePlan({
        plan: restorePreview,
        overwriteNewerRecords: overwriteNewer,
        explicitOverwriteConfirmed,
        onProgress: (evt) => setRestoreProgress(evt),
      });
      setLastRestoreReport(report);
      setRestorePreview(null);
      setOverwriteNewer(false);
      setOverwriteConfirmText('');
      setStatusFeedback({
        type: report.ok ? 'success' : 'error',
        message: report.ok
          ? `Restauração concluída no Firestore: ${report.summary.restoredCount} restaurado(s), ${report.summary.overwrittenNewerCount} sobrescrito(s), ${report.summary.preservedNewerCount} preservado(s) por serem mais recentes.`
          : `Restauração concluída com ${report.summary.failedCount} falha(s). Consulte o relatório detalhado abaixo.`,
      });
    } catch (err) {
      setStatusFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Falha ao executar restauração no Firestore.',
      });
    } finally {
      setIsApplyingRestore(false);
      setRestoreProgress(null);
    }
  };

  const handleExecuteRollback = async () => {
    if (!lastRestoreReport?.rollbackPayload) return;
    setIsRollingBack(true);
    setStatusFeedback(null);
    try {
      const rollbackReport = await onRollbackRestore({
        rollbackSnapshot: lastRestoreReport.rollbackPayload,
        onProgress: (evt) => setRestoreProgress(evt),
      });
      setLastRestoreReport({
        ...rollbackReport,
        rollbackAvailable: false,
        rollbackPayload: null,
      });
      setStatusFeedback({
        type: rollbackReport.ok ? 'success' : 'error',
        message: rollbackReport.ok
          ? `Reversão (Rollback) concluída com sucesso: ${rollbackReport.summary.restoredCount + rollbackReport.summary.overwrittenNewerCount} registro(s) retornados ao estado anterior.`
          : `Rollback concluído com ${rollbackReport.summary.failedCount} falha(s).`,
      });
    } catch (err) {
      setStatusFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Não foi possível executar o rollback.',
      });
    } finally {
      setIsRollingBack(false);
      setRestoreProgress(null);
    }
  };

  const getKindBadge = (kind: ErpCloudBackupDocument['kind']) => {
    if (kind === 'daily') return 'Diário Automático';
    if (kind === 'pre_restore') return 'Segurança Pré-Restauração';
    return 'Snapshot Manual';
  };

  return (
    <div
      className="space-y-6 max-w-6xl mx-auto"
      data-testid="settings-backups-view"
    >
      {(eventsContent || contractContent) && (
        <div
          role="tablist"
          aria-label="Seções de Configurações e Ferramentas Técnicas"
          className="flex flex-wrap items-center gap-2 bg-[#111827] border border-slate-800 rounded-xl p-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'general'}
            data-testid="settings-subtab-general"
            onClick={() => handleChangeSubTab('general')}
            className={`px-3.5 py-2 min-h-[40px] rounded-lg text-xs font-bold transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer ${
              activeSubTab === 'general'
                ? 'bg-orange-500 text-slate-950'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Geral, Acessos &amp; Backups</span>
          </button>

          {eventsContent && (
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'events'}
              data-testid="settings-subtab-events"
              onClick={() => handleChangeSubTab('events')}
              className={`px-3.5 py-2 min-h-[40px] rounded-lg text-xs font-bold transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                activeSubTab === 'events'
                  ? 'bg-orange-500 text-slate-950'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <History className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Log de Eventos</span>
              <span
                className={`font-mono tabular-nums text-[11px] ${
                  activeSubTab === 'events' ? 'text-slate-950/80' : 'text-slate-400'
                }`}
              >
                ({eventsCount})
              </span>
            </button>
          )}

          {contractContent && (
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'contract'}
              data-testid="settings-subtab-contract"
              onClick={() => handleChangeSubTab('contract')}
              className={`px-3.5 py-2 min-h-[40px] rounded-lg text-xs font-bold transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                activeSubTab === 'contract'
                  ? 'bg-orange-500 text-slate-950'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <GitCompareArrows className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Contrato &amp; Migração</span>
              {migrationPendingCount > 0 && (
                <span
                  className={`font-mono tabular-nums text-[11px] font-bold ${
                    activeSubTab === 'contract'
                      ? 'text-rose-950'
                      : 'text-amber-400'
                  }`}
                >
                  · {migrationPendingCount} pend.
                </span>
              )}
            </button>
          )}
        </div>
      )}

      {activeSubTab === 'events' && eventsContent ? (
        <div data-testid="settings-events-panel">{eventsContent}</div>
      ) : activeSubTab === 'contract' && contractContent ? (
        <div data-testid="settings-contract-panel">{contractContent}</div>
      ) : (
        <>
      {/* Seção 0: Dados da Empresa para Cabeçalho do PDF & NF-e */}
      {onSaveCompanyProfile && (
        <section
          aria-labelledby="settings-company-heading"
          className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-800 pb-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg border bg-orange-500/15 border-orange-500/40 text-orange-400 flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h3
                  id="settings-company-heading"
                  className="text-base font-bold text-white"
                >
                  Dados da Empresa (Cabeçalho do Orçamento PDF &amp; NF-e)
                </h3>
                <p className="text-xs text-slate-400">
                  Essas informações aparecem automaticamente no cabeçalho e rodapé dos PDFs de orçamento gerados para os clientes.
                </p>
              </div>
            </div>
          </div>

          {companyFeedback && (
            <div
              role={companyFeedback.type === 'error' ? 'alert' : 'status'}
              className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                companyFeedback.type === 'success'
                  ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-100'
                  : 'bg-rose-950/60 border-rose-500/40 text-rose-100'
              }`}
            >
              <span>{companyFeedback.message}</span>
              <button
                type="button"
                onClick={() => setCompanyFeedback(null)}
                className="p-1 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Fechar aviso"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          <form onSubmit={handleSaveCompany} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Razão Social / Nome da Empresa
                </label>
                <input
                  type="text"
                  value={companyDraft.companyName}
                  onChange={(e) =>
                    setCompanyDraft((prev) => ({
                      ...prev,
                      companyName: e.target.value,
                    }))
                  }
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  CNPJ (Busca automática na Receita)
                </label>
                <CnpjLookupField
                  value={companyDraft.cnpj}
                  onChange={(val) =>
                    setCompanyDraft((prev) => ({ ...prev, cnpj: val }))
                  }
                  onCnpjFound={(res: CnpjLookupResult) => {
                    setCompanyDraft((prev) => ({
                      ...prev,
                      cnpj: res.cnpj,
                      companyName: res.razaoSocial || prev.companyName,
                      addressLine1:
                        [res.address, res.neighborhood]
                          .filter(Boolean)
                          .join(' - ') || prev.addressLine1,
                      addressLine2:
                        [res.cityState, res.zipCode ? `CEP: ${res.zipCode}` : '']
                          .filter(Boolean)
                          .join(' - ') || prev.addressLine2,
                      phones: prev.phones || res.phone,
                    }));
                  }}
                  dataTestId="company-profile-cnpj-input"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Inscrição Estadual
                </label>
                <input
                  type="text"
                  value={companyDraft.stateRegistration}
                  onChange={(e) =>
                    setCompanyDraft((prev) => ({
                      ...prev,
                      stateRegistration: e.target.value,
                    }))
                  }
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-orange-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Inscrição Municipal
                </label>
                <input
                  type="text"
                  value={companyDraft.municipalRegistration}
                  onChange={(e) =>
                    setCompanyDraft((prev) => ({
                      ...prev,
                      municipalRegistration: e.target.value,
                    }))
                  }
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-orange-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Endereço (Linha 1)
                </label>
                <input
                  type="text"
                  value={companyDraft.addressLine1}
                  onChange={(e) =>
                    setCompanyDraft((prev) => ({
                      ...prev,
                      addressLine1: e.target.value,
                    }))
                  }
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Cidade / Estado / CEP (Linha 2)
                </label>
                <input
                  type="text"
                  value={companyDraft.addressLine2}
                  onChange={(e) =>
                    setCompanyDraft((prev) => ({
                      ...prev,
                      addressLine2: e.target.value,
                    }))
                  }
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Telefones de Contato
                </label>
                <input
                  type="text"
                  value={companyDraft.phones}
                  onChange={(e) =>
                    setCompanyDraft((prev) => ({
                      ...prev,
                      phones: e.target.value,
                    }))
                  }
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Vendedor Padrão no PDF
                </label>
                <input
                  type="text"
                  value={companyDraft.defaultSeller}
                  onChange={(e) =>
                    setCompanyDraft((prev) => ({
                      ...prev,
                      defaultSeller: e.target.value,
                    }))
                  }
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Forma de Pagamento Padrão (Orçamentos e PDF)
                </label>
                <select
                  value={companyDraft.defaultInvoicePaymentType}
                  onChange={(e) =>
                    setCompanyDraft((prev) => ({
                      ...prev,
                      defaultInvoicePaymentType: e.target.value,
                    }))
                  }
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
                >
                  <option value="">— Nenhum padrão fixo —</option>
                  {INVOICE_PAYMENT_TYPES.map((pt) => (
                    <option key={pt} value={pt}>
                      {pt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Descrição / Gerenciadora Padrão (opcional)
                </label>
                <input
                  type="text"
                  value={companyDraft.defaultInvoiceDescription}
                  onChange={(e) =>
                    setCompanyDraft((prev) => ({
                      ...prev,
                      defaultInvoiceDescription: e.target.value,
                    }))
                  }
                  placeholder="Ex.: PRIME GERENCIADORA"
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Mensagem de Rodapé do PDF
              </label>
              <input
                type="text"
                value={companyDraft.footerMessage}
                onChange={(e) =>
                  setCompanyDraft((prev) => ({
                    ...prev,
                    footerMessage: e.target.value,
                  }))
                }
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
              />
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={isSavingCompany}
                data-testid="save-company-profile-btn"
                className="min-h-[38px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                {isSavingCompany ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>Salvar Dados da Empresa</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Seção 1: Preferências de Notificação Sonora */}
      <section
        aria-labelledby="settings-sound-heading"
        className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
                soundSettings.enabled
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                  : 'bg-slate-800/80 border-slate-700 text-slate-400'
              }`}
            >
              {soundSettings.enabled ? (
                <Volume2 className="w-5 h-5" aria-hidden="true" />
              ) : (
                <VolumeX className="w-5 h-5" aria-hidden="true" />
              )}
            </div>
            <div className="space-y-1">
              <h3
                id="settings-sound-heading"
                className="text-base font-bold text-white"
              >
                Alertas Sonoros de Novos Orçamentos
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Reproduz um alerta sonoro discreto sempre que um novo pedido chegar em tempo real na Central de Orçamentos.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={soundSettings.enabled}
            aria-label="Ativar ou desativar notificações sonoras"
            data-testid="settings-sound-toggle"
            onClick={handleToggleSound}
            className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
              soundSettings.enabled ? 'bg-emerald-500' : 'bg-slate-700'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition ${
                soundSettings.enabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
          <div className="md:col-span-7 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="settings-volume-slider"
                className="font-medium text-slate-300"
              >
                Volume do Alerta Sonoro
              </label>
              <span className="font-mono font-bold text-orange-400 tabular-nums">
                {soundSettings.enabled ? `${volumePercent}%` : 'Silenciado'}
              </span>
            </div>
            <input
              id="settings-volume-slider"
              type="range"
              min={10}
              max={100}
              step={5}
              disabled={!soundSettings.enabled}
              data-testid="settings-volume-slider"
              value={volumePercent}
              onChange={(e) => handleVolumeChange(Number(e.target.value))}
              className="w-full accent-orange-500 disabled:opacity-40 cursor-pointer"
            />
          </div>

          <div className="md:col-span-5 flex flex-wrap items-center justify-between md:justify-end gap-3">
            <span className="text-xs text-slate-400 inline-flex items-center gap-1.5">
              <BellRing className="w-3.5 h-3.5 text-orange-400 shrink-0" aria-hidden="true" />
              <strong
                data-testid="settings-sound-status-text"
                className={
                  soundSettings.enabled ? 'text-emerald-400' : 'text-rose-400'
                }
              >
                {soundSettings.enabled ? 'Som Ativado' : 'Som Desativado'}
              </strong>
            </span>
            <button
              type="button"
              data-testid="settings-test-sound-btn"
              onClick={handleTestPing}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Volume2 className="w-4 h-4 text-orange-400" aria-hidden="true" />
              <span>Testar Som</span>
            </button>
          </div>
        </div>

        {testedSound && (
          <div
            role="status"
            data-testid="settings-test-sound-feedback"
            className="bg-emerald-950/70 border border-emerald-500/40 rounded-lg px-3.5 py-2.5 text-xs text-emerald-200 flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>Sinal sonoro reproduzido com sucesso.</span>
          </div>
        )}
      </section>

      {/* Seção 1B: Notificações Nativas no Computador e Celular (Windows / Android / PWA) */}
      {onUpdateBrowserNotificationSettings && (
        <section
          aria-labelledby="settings-browser-notif-heading"
          className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4"
          data-testid="settings-browser-notifications-section"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-800 pb-4">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
                  browserNotificationSettings.enabled && notifPermission === 'granted'
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                    : 'bg-slate-800/80 border-slate-700 text-slate-400'
                }`}
              >
                {browserNotificationSettings.enabled && notifPermission === 'granted' ? (
                  <Bell className="w-5 h-5" aria-hidden="true" />
                ) : (
                  <BellOff className="w-5 h-5" aria-hidden="true" />
                )}
              </div>
              <div className="space-y-1">
                <h3
                  id="settings-browser-notif-heading"
                  className="text-base font-bold text-white"
                >
                  Notificações Nativas no Computador e Celular
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Exibe um aviso na tela do Windows ou celular sempre que chegar um novo orçamento da Landing Page — mesmo se você estiver em outra aba. Ao clicar no aviso, o ERP abre direto em Orçamentos.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              disabled={requestingNotifPerm || notifPermission === 'unsupported'}
              aria-checked={
                browserNotificationSettings.enabled && notifPermission === 'granted'
              }
              aria-label="Ativar ou desativar notificações nativas do navegador"
              data-testid="settings-browser-notif-toggle"
              onClick={() => void handleToggleBrowserNotifications()}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors disabled:opacity-45 ${
                browserNotificationSettings.enabled && notifPermission === 'granted'
                  ? 'bg-emerald-500'
                  : 'bg-slate-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition ${
                  browserNotificationSettings.enabled && notifPermission === 'granted'
                    ? 'translate-x-5'
                    : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            <div className="md:col-span-7 space-y-2.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <Smartphone className="w-3.5 h-3.5 text-orange-400 shrink-0" aria-hidden="true" />
                <span className="text-slate-400">Permissão neste dispositivo:</span>
                <strong
                  data-testid="settings-browser-notif-permission"
                  className={
                    notifPermission === 'granted'
                      ? 'text-emerald-400'
                      : notifPermission === 'denied'
                        ? 'text-rose-400'
                        : 'text-amber-400'
                  }
                >
                  {notifPermission === 'granted'
                    ? 'Permitido'
                    : notifPermission === 'denied'
                      ? 'Bloqueado no navegador'
                      : notifPermission === 'unsupported'
                        ? 'Não suportado neste navegador'
                        : 'Aguardando permissão'}
                </strong>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 text-xs text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={browserNotificationSettings.notifyOnLandingOnly}
                    onChange={(e) =>
                      onUpdateBrowserNotificationSettings({
                        ...browserNotificationSettings,
                        notifyOnLandingOnly: e.target.checked,
                      })
                    }
                    className="rounded border-slate-600 bg-[#0B0F17] accent-orange-500 cursor-pointer"
                  />
                  <span>Somente pedidos vindos da Landing Page</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={browserNotificationSettings.onlyWhenHidden}
                    onChange={(e) =>
                      onUpdateBrowserNotificationSettings({
                        ...browserNotificationSettings,
                        onlyWhenHidden: e.target.checked,
                      })
                    }
                    className="rounded border-slate-600 bg-[#0B0F17] accent-orange-500 cursor-pointer"
                  />
                  <span>Apenas quando eu estiver em outra aba</span>
                </label>
              </div>
            </div>

            <div className="md:col-span-5 flex flex-wrap items-center justify-start md:justify-end gap-2">
              <button
                type="button"
                data-testid="settings-test-browser-notif-btn"
                disabled={requestingNotifPerm || notifPermission === 'unsupported'}
                onClick={() => void handleTestBrowserNotification()}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45"
              >
                <Bell className="w-4 h-4 text-orange-400" aria-hidden="true" />
                <span>Testar Notificação</span>
              </button>
            </div>
          </div>

          {notifPermission === 'denied' && (
            <div className="bg-amber-950/50 border border-amber-500/40 rounded-lg px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Para desbloquear: clique no ícone de cadeado (ou ajustes) ao lado do endereço do site na barra do navegador, mude <strong>Notificações</strong> para <strong>Permitir</strong> e recarregue a página.
              </span>
            </div>
          )}

          {notifFeedback && (
            <div
              role={notifFeedback.type === 'error' ? 'alert' : 'status'}
              data-testid="settings-browser-notif-feedback"
              className={`rounded-lg px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 border ${
                notifFeedback.type === 'success'
                  ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
                  : notifFeedback.type === 'error'
                    ? 'bg-rose-950/70 border-rose-500/40 text-rose-200'
                    : 'bg-slate-800/80 border-slate-700 text-slate-200'
              }`}
            >
              <span>{notifFeedback.message}</span>
              <button
                type="button"
                onClick={() => setNotifFeedback(null)}
                aria-label="Fechar aviso de notificação"
                className="p-1 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </section>
      )}

      {/* Seção 2: Acesso ao Sistema (E-mail/Senha) & Equipe Administrativa */}
      <AdminAccessSettingsSection
        currentUser={currentUser}
        currentUserRole={currentUserRole}
        isPrimaryAdmin={isPrimaryAdmin}
        adminsList={adminsList}
        isLoadingAdmins={isLoadingAdmins}
        adminsError={adminsError}
        onRefreshAdmins={onRefreshAdmins}
        onSaveOwnPassword={onSaveOwnPassword}
        onRegisterNewAdmin={onRegisterNewAdmin}
        onAuthorizeExistingByUid={onAuthorizeExistingByUid}
        onUpdateUserRole={onUpdateUserRole}
        onRevokeAdmin={onRevokeAdmin}
        isUsingDefaultDeletePassword={isUsingDefaultDeletePassword}
        deletePasswordUpdatedAt={deletePasswordUpdatedAt}
        onSaveDeletePassword={onSaveDeletePassword}
      />

      {/* Seção 2.5: Isolamento de Custos Internos (Missão 02) — Exclusivo Proprietário */}
      {canViewProductCostMigrationCard(currentUserRole) && (
        <ProductInternalCostMigrationCard
          currentUser={currentUser}
          onAuditEvent={onInternalCostMigrationEvent}
        />
      )}

      {/* Seção 2.6: Parâmetros Fiscais & Focus NFe — Proprietário e Gerente */}
      {canManageFiscalConfig(currentUserRole) && (
        <FiscalConfigSettingsCard />
      )}

      {/* Seção 3: Backups Corporativos Independentes do Dispositivo (Firestore + JSON v2) */}
      <section
        aria-labelledby="settings-backups-heading"
        data-testid="cloud-backups-section"
        className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-5"
      >
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-sky-500/15 border border-sky-500/40 text-sky-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-1 min-w-0">
              <h3
                id="settings-backups-heading"
                className="text-base font-bold text-white"
              >
                Backups Independentes do Dispositivo &amp; Recuperação Segura
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Snapshots versionados e verificados por checksum gravados na coleção protegida{' '}
                <code className="font-mono text-sky-300">erp_backups</code> no Firestore com retenção automática de{' '}
                <strong className="text-slate-200">{BACKUP_RETENTION_DAYS} dias</strong>, independentes do navegador (o{' '}
                <code className="font-mono text-slate-300">localStorage</code> não é utilizado como backup de produção).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="create-cloud-snapshot-btn"
              disabled={isCreatingSnapshot}
              onClick={handleCreateManualSnapshot}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {isCreatingSnapshot ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <CloudUpload className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {isCreatingSnapshot
                  ? 'Gravando Snapshot...'
                  : 'Criar Snapshot na Nuvem'}
              </span>
            </button>

            <button
              type="button"
              data-testid="download-daily-backup-btn"
              disabled={isExportingJson}
              onClick={handleExportJsonNow}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-60 border border-slate-700 text-slate-100 font-semibold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {isExportingJson ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              )}
              <span>Baixar Cópia .JSON (v2)</span>
            </button>

            <button
              type="button"
              data-testid="restore-from-file-btn"
              disabled={isApplyingRestore || isRollingBack}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-60 border border-slate-700 text-slate-100 font-semibold text-xs transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-4 h-4 text-sky-400" aria-hidden="true" />
              <span>Analisar Arquivo .JSON</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              aria-label="Selecionar arquivo JSON de backup para prévia de restauração"
              data-testid="restore-backup-file-input"
              onChange={handleJsonFileSelected}
              className="hidden"
            />
          </div>
        </div>

        {/* Feedback Global de Operações de Backup */}
        {statusFeedback && (
          <div
            role={statusFeedback.type === 'error' ? 'alert' : 'status'}
            data-testid={
              statusFeedback.type === 'success'
                ? 'backup-status-feedback'
                : 'backup-error-feedback'
            }
            className={`rounded-lg px-4 py-3 text-xs flex items-start justify-between gap-3 border ${
              statusFeedback.type === 'success'
                ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-100'
                : 'bg-rose-950/70 border-rose-500/40 text-rose-100'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {statusFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span>{statusFeedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusFeedback(null)}
              aria-label="Fechar aviso"
              className="text-slate-300 hover:text-white shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Indicador de Progresso Real da Restauração / Rollback */}
        {restoreProgress && (
          <div
            role="status"
            aria-live="polite"
            data-testid="restore-progress-panel"
            className="bg-[#0B0F17] border border-sky-500/40 rounded-xl p-4 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-sky-300 inline-flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>{restoreProgress.currentLabel}</span>
              </span>
              <span className="font-mono text-slate-300 tabular-nums shrink-0">
                {restoreProgress.processed}/{restoreProgress.total}
              </span>
            </div>
            <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-sky-400 transition-all"
                style={{
                  width: `${
                    restoreProgress.total > 0
                      ? Math.min(
                          100,
                          Math.round(
                            (restoreProgress.processed / restoreProgress.total) *
                              100
                          )
                        )
                      : 100
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Prévia de Restauração e Verificação de Conflitos */}
        {restorePreview && (
          <div
            data-testid="restore-preview-panel"
            className="bg-[#0B0F17] border border-orange-500/50 rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-white">
                  Prévia de Restauração: {restorePreview.snapshotLabel}
                </h4>
                <p className="text-xs text-slate-400 font-mono tabular-nums">
                  Checksum: {restorePreview.snapshotChecksum} &middot;{' '}
                  {restorePreview.checksumVerified
                    ? 'Integridade verificada'
                    : 'Formato legado v1 (sem checksum original)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                aria-label="Cancelar prévia de restauração"
                className="px-2.5 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Cancelar Prévia
              </button>
            </div>

            {/* Resumo Numérico da Prévia */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="bg-[#111827] border border-slate-800 rounded-lg p-3">
                <span className="text-slate-400 block">Novos a recriar</span>
                <strong
                  data-testid="preview-new-count"
                  className="text-lg font-mono text-emerald-400 tabular-nums"
                >
                  {restorePreview.counts.newRecords}
                </strong>
              </div>
              <div className="bg-[#111827] border border-slate-800 rounded-lg p-3">
                <span className="text-slate-400 block">
                  Atualizações seguras
                </span>
                <strong
                  data-testid="preview-update-count"
                  className="text-lg font-mono text-sky-400 tabular-nums"
                >
                  {restorePreview.counts.updatesFromNewerBackup}
                </strong>
              </div>
              <div className="bg-[#111827] border border-slate-800 rounded-lg p-3">
                <span className="text-slate-400 block">
                  Conflitos (atual mais recente)
                </span>
                <strong
                  data-testid="preview-conflict-count"
                  className="text-lg font-mono text-amber-400 tabular-nums"
                >
                  {restorePreview.counts.conflictsLiveNewer}
                </strong>
              </div>
              <div className="bg-[#111827] border border-slate-800 rounded-lg p-3">
                <span className="text-slate-400 block">
                  Idênticos ignorados
                </span>
                <strong
                  data-testid="preview-identical-count"
                  className="text-lg font-mono text-slate-300 tabular-nums"
                >
                  {restorePreview.counts.identicalSkipped}
                </strong>
              </div>
            </div>

            {/* Lista de Conflitos / Alterações */}
            {restorePreview.items.length > 0 && (
              <div className="max-h-60 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800/80">
                {restorePreview.items
                  .filter((i) => i.action !== 'skip_identical')
                  .slice(0, 40)
                  .map((item) => (
                    <div
                      key={`${item.collection}-${item.id}`}
                      className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-[#111827]/70"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">
                          {item.label}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {item.reason}
                        </p>
                      </div>
                      <span
                        className={`font-mono text-[11px] font-bold shrink-0 ${
                          item.action === 'conflict_live_newer'
                            ? 'text-amber-400'
                            : item.action === 'create_new'
                              ? 'text-emerald-400'
                              : 'text-sky-400'
                        }`}
                      >
                        {item.action === 'conflict_live_newer'
                          ? overwriteNewer
                            ? 'Será sobrescrito'
                            : 'Preservado (mais recente)'
                          : item.action === 'create_new'
                            ? 'Recriar'
                            : 'Atualizar'}
                      </span>
                    </div>
                  ))}
                {restorePreview.items.every(
                  (i) => i.action === 'skip_identical'
                ) && (
                  <div className="p-4 text-xs text-slate-400 text-center">
                    Todos os registros deste backup já estão idênticos ao banco de dados atual.
                  </div>
                )}
              </div>
            )}

            {/* Política de Conflito e Confirmação Explícita para Substituição */}
            {restorePreview.counts.conflictsLiveNewer > 0 && (
              <div className="bg-amber-950/30 border border-amber-500/40 rounded-lg p-4 space-y-3">
                <div className="flex items-start gap-2.5 text-xs text-amber-200">
                  <Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <p>
                    Foram encontrados{' '}
                    <strong className="font-mono">
                      {restorePreview.counts.conflictsLiveNewer}
                    </strong>{' '}
                    registro(s) mais recentes no banco atual. Por segurança, eles são{' '}
                    <strong>preservados automaticamente</strong> a menos que você autorize explicitamente a substituição.
                  </p>
                </div>

                <label
                  htmlFor="overwrite-newer-checkbox"
                  className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer"
                >
                  <input
                    id="overwrite-newer-checkbox"
                    data-testid="overwrite-newer-checkbox"
                    type="checkbox"
                    checked={overwriteNewer}
                    onChange={(e) => {
                      setOverwriteNewer(e.target.checked);
                      if (!e.target.checked) setOverwriteConfirmText('');
                    }}
                    className="w-4 h-4 rounded accent-orange-500 cursor-pointer"
                  />
                  <span>
                    Autorizar substituição dos registros mais recentes pelo conteúdo deste backup
                  </span>
                </label>

                {overwriteNewer && (
                  <div className="space-y-1.5 pt-1">
                    <label
                      htmlFor="overwrite-confirm-input"
                      className="block text-xs font-semibold text-amber-300"
                    >
                      Digite <code className="font-mono text-white">SUBSTITUIR</code> para confirmar a sobrescrita:
                    </label>
                    <input
                      id="overwrite-confirm-input"
                      data-testid="overwrite-confirm-input"
                      type="text"
                      value={overwriteConfirmText}
                      onChange={(e) => setOverwriteConfirmText(e.target.value)}
                      placeholder="SUBSTITUIR"
                      className="w-full sm:w-72 bg-[#111827] border border-amber-500/50 rounded-lg px-3 py-2 text-xs font-mono text-white uppercase"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
              <p className="text-[11px] text-slate-400">
                Um ponto de segurança pré-restauração será gravado automaticamente antes de alterar qualquer registro, permitindo reversão (rollback).
              </p>
              <button
                type="button"
                data-testid="confirm-apply-restore-btn"
                disabled={!canConfirmRestore}
                onClick={handleConfirmApplyRestore}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-45 disabled:cursor-not-allowed text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-2 cursor-pointer"
              >
                {isApplyingRestore ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Check className="w-4 h-4" aria-hidden="true" />
                )}
                <span>
                  {isApplyingRestore
                    ? 'Aplicando Restauração...'
                    : 'Executar Restauração Segura'}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Relatório Real da Última Restauração + Botão de Rollback */}
        {lastRestoreReport && (
          <div
            data-testid="restore-execution-report"
            className="bg-[#0B0F17] border border-slate-700 rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h4 className="text-sm font-bold text-white">
                  Resultado Real da Operação: {lastRestoreReport.snapshotLabel}
                </h4>
                <p className="text-xs text-slate-400 font-mono tabular-nums">
                  Restaurados: {lastRestoreReport.summary.restoredCount} &middot; Sobrescritos:{' '}
                  {lastRestoreReport.summary.overwrittenNewerCount} &middot; Preservados (mais recentes):{' '}
                  {lastRestoreReport.summary.preservedNewerCount} &middot; Idênticos:{' '}
                  {lastRestoreReport.summary.skippedIdenticalCount} &middot; Falhas:{' '}
                  {lastRestoreReport.summary.failedCount}
                </p>
              </div>
              {lastRestoreReport.rollbackAvailable &&
                lastRestoreReport.rollbackPayload && (
                  <button
                    type="button"
                    data-testid="rollback-restore-btn"
                    disabled={isRollingBack}
                    onClick={handleExecuteRollback}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {isRollingBack ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <RotateCcw className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>
                      {isRollingBack
                        ? 'Revertendo...'
                        : 'Reverter Restauração (Rollback)'}
                    </span>
                  </button>
                )}
            </div>

            {lastRestoreReport.itemResults.some(
              (r) => r.outcome === 'failed'
            ) && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-rose-400">
                  Falhas registradas na persistência:
                </p>
                {lastRestoreReport.itemResults
                  .filter((r) => r.outcome === 'failed')
                  .map((r) => (
                    <div
                      key={`${r.collection}-${r.id}`}
                      className="text-xs text-rose-200 bg-rose-950/50 border border-rose-500/30 rounded px-3 py-2"
                    >
                      <strong>{r.label}</strong>: {r.errorMessage}
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}

        {/* Lista de Snapshots Persistidos no Firestore (Últimos 14 Dias) */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-slate-300 inline-flex items-center gap-2">
              <Database className="w-4 h-4 text-sky-400" aria-hidden="true" />
              <span>
                Snapshots Disponíveis na Nuvem ({cloudSnapshots.length} &middot; retenção de {BACKUP_RETENTION_DAYS} dias)
              </span>
            </h4>
            <button
              type="button"
              data-testid="refresh-cloud-snapshots-btn"
              disabled={isLoadingSnapshots}
              onClick={onRefreshSnapshots}
              className="px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoadingSnapshots ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Atualizar Lista</span>
            </button>
          </div>

          {snapshotsError && (
            <div
              role="alert"
              className="bg-rose-950/60 border border-rose-500/40 rounded-lg px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-2"
            >
              <span>{snapshotsError}</span>
              <button
                type="button"
                onClick={onRefreshSnapshots}
                className="underline font-semibold cursor-pointer shrink-0"
              >
                Tentar novamente
              </button>
            </div>
          )}

          {isLoadingSnapshots && cloudSnapshots.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400 bg-[#0B0F17] border border-slate-800 rounded-xl flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-orange-400" aria-hidden="true" />
              <span>Carregando snapshots de backup do Firestore...</span>
            </div>
          ) : cloudSnapshots.length === 0 ? (
            <div className="p-8 text-center space-y-2.5 bg-[#0B0F17] border border-slate-800 rounded-xl">
              <FileJson className="w-6 h-6 text-slate-500 mx-auto" aria-hidden="true" />
              <p className="text-sm font-bold text-white">
                Nenhum snapshot em nuvem encontrado ainda
              </p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Clique em &ldquo;Criar Snapshot na Nuvem&rdquo; para gravar seu primeiro ponto de recuperação independente do dispositivo.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
              {cloudSnapshots.map((snap) => {
                const isManifestOnly = isCloudBackupManifestOnly(snap);
                const integrityOk =
                  isManifestOnly || verifyBackupSnapshotIntegrity(snap);
                const isHydratingThis = hydratingSnapshotId === snap.id;
                const totalRecords = getBackupTotalRecordsCount(snap);
                const extraModulesCount = Math.max(
                  0,
                  totalRecords -
                    (snap.summary?.productsCount || 0) -
                    (snap.summary?.quotesCount || 0)
                );
                const sizeKb = Math.max(
                  1,
                  Math.round((snap.summary?.estimatedBytes || 1024) / 1024)
                );
                return (
                  <div
                    key={snap.id}
                    data-testid={`cloud-snapshot-row-${snap.id}`}
                    className="p-4 bg-[#0B0F17] hover:bg-slate-900/60 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold text-white">
                          {snap.label}
                        </span>
                        <span className="text-slate-600" aria-hidden="true">
                          &middot;
                        </span>
                        <span className="text-sky-400 font-medium">
                          {getKindBadge(snap.kind)}
                        </span>
                        <span className="text-slate-600" aria-hidden="true">
                          &middot;
                        </span>
                        <span
                          className={`font-mono text-[11px] ${
                            integrityOk ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {isManifestOnly
                            ? `Backup completo em ${snap.chunkCount || snap.summary?.chunkCount || 1} lote(s)`
                            : integrityOk
                              ? 'Checksum OK'
                              : 'Checksum inválido'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 font-mono tabular-nums">
                        {new Date(snap.createdAtMs).toLocaleString('pt-BR')} &middot;{' '}
                        {snap.summary.productsCount} produto(s) &middot;{' '}
                        {snap.summary.quotesCount} orçamento(s)
                        {extraModulesCount > 0
                          ? ` · +${extraModulesCount} cadastros/módulos`
                          : ''}{' '}
                        &middot; {sizeKb} KB &middot; {snap.actorEmail}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        data-testid={`preview-snapshot-btn-${snap.id}`}
                        disabled={!integrityOk || isApplyingRestore || isHydratingThis}
                        onClick={() => void handleOpenPreviewForSnapshot(snap)}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 font-bold text-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {isHydratingThis ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {isHydratingThis
                            ? 'Carregando lotes...'
                            : 'Prévia & Restaurar'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={isHydratingThis}
                        onClick={() => void handleDownloadCloudSnapshotJson(snap)}
                        aria-label={`Baixar JSON do snapshot ${snap.label}`}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        {isHydratingThis ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>JSON</span>
                      </button>

                      <button
                        type="button"
                        disabled={deletingId === snap.id || isHydratingThis}
                        onClick={() => handleDeleteSnapshot(snap.id)}
                        aria-label={`Excluir snapshot ${snap.label}`}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/30 text-rose-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {deletingId === snap.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
        </>
      )}
    </div>
  );
};
