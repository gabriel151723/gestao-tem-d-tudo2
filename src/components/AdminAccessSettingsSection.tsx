import React, { useState, useEffect } from 'react';
import {
  UserPlus,
  KeyRound,
  Eye,
  EyeOff,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  RefreshCw,
  Lock,
  Unlock,
  ShieldAlert,
} from 'lucide-react';
import {
  PRIMARY_ADMIN_EMAIL,
  reauthenticateCurrentUserWithGoogle,
  reauthenticateCurrentUserWithPassword,
  type User,
} from '../firebase';
import {
  translateFirebaseAuthError,
  type AdminUserRecord,
} from '../erp/adminAccessService';
import {
  CANONICAL_ERP_ROLES,
  ERP_ROLES_METADATA,
  normalizeErpRole,
  type ErpRole,
} from '../erp/rbac';

export interface AdminAccessSettingsSectionProps {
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
}

const SECURITY_VAULT_TIMEOUT_MS = 10 * 60 * 1000;

export const AdminAccessSettingsSection: React.FC<
  AdminAccessSettingsSectionProps
> = ({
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
}) => {
  const canManageTeam = isPrimaryAdmin || currentUserRole === 'proprietario';
  const roleMeta = ERP_ROLES_METADATA[currentUserRole];

  // Cofre de Segurança (oculta senhas e equipe admin até reautenticação real)
  const [isSecurityUnlocked, setIsSecurityUnlocked] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');
  const [showReauthPassword, setShowReauthPassword] = useState(false);
  const [isReauthenticating, setIsReauthenticating] = useState(false);
  const [reauthError, setReauthError] = useState<string | null>(null);

  // Senha de Exclusão de Orçamentos (apenas Proprietário)
  const [newDeletePassword, setNewDeletePassword] = useState('');
  const [confirmDeletePassword, setConfirmDeletePassword] = useState('');
  const [showNewDeletePassword, setShowNewDeletePassword] = useState(false);
  const [isSavingDeletePassword, setIsSavingDeletePassword] = useState(false);
  const [deletePasswordFeedback, setDeletePasswordFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  // Minha Senha de Acesso
  const [ownPassword, setOwnPassword] = useState('');
  const [ownPasswordConfirm, setOwnPasswordConfirm] = useState('');
  const [showOwnPassword, setShowOwnPassword] = useState(false);
  const [isSavingOwnPassword, setIsSavingOwnPassword] = useState(false);
  const [ownPasswordFeedback, setOwnPasswordFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Cadastro / Autorização de Novos Operadores (RBAC)
  const [regTab, setRegTab] = useState<'new_credentials' | 'existing_uid'>(
    'new_credentials'
  );
  const [displayName, setDisplayName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<ErpRole>('vendedor');
  const [existingUid, setExistingUid] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isSubmittingAdmin, setIsSubmittingAdmin] = useState(false);
  const [revokingUid, setRevokingUid] = useState<string | null>(null);
  const [updatingRoleUid, setUpdatingRoleUid] = useState<string | null>(null);
  const [roleDraftByUid, setRoleDraftByUid] = useState<Record<string, ErpRole>>({});
  const [roleReasonByUid, setRoleReasonByUid] = useState<Record<string, string>>({});
  const [teamFeedback, setTeamFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const hasPasswordLinked = currentUser.providerData.some(
    (p) => p.providerId === 'password'
  );
  const hasGoogleLinked = currentUser.providerData.some(
    (p) => p.providerId === 'google.com'
  );

  // Bloqueia automaticamente ao trocar de usuário ou após 10 minutos
  useEffect(() => {
    setIsSecurityUnlocked(false);
    setReauthPassword('');
    setReauthError(null);
  }, [currentUser.uid]);

  useEffect(() => {
    if (!isSecurityUnlocked) return;
    const timer = window.setTimeout(() => {
      setIsSecurityUnlocked(false);
      setReauthPassword('');
      setOwnPassword('');
      setOwnPasswordConfirm('');
      setNewDeletePassword('');
      setConfirmDeletePassword('');
    }, SECURITY_VAULT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isSecurityUnlocked]);

  const handleLockSecurityVault = () => {
    setIsSecurityUnlocked(false);
    setReauthPassword('');
    setReauthError(null);
    setOwnPassword('');
    setOwnPasswordConfirm('');
    setNewDeletePassword('');
    setConfirmDeletePassword('');
    setOwnPasswordFeedback(null);
    setDeletePasswordFeedback(null);
    setTeamFeedback(null);
  };

  const handleUnlockWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setReauthError(null);
    if (!reauthPassword.trim()) {
      setReauthError('Digite sua senha atual de login para confirmar sua identidade.');
      return;
    }
    setIsReauthenticating(true);
    try {
      await reauthenticateCurrentUserWithPassword(currentUser, reauthPassword);
      setIsSecurityUnlocked(true);
      setReauthPassword('');
      setReauthError(null);
    } catch (error) {
      setReauthError(translateFirebaseAuthError(error));
    } finally {
      setIsReauthenticating(false);
    }
  };

  const handleUnlockWithGoogle = async () => {
    setReauthError(null);
    setIsReauthenticating(true);
    try {
      await reauthenticateCurrentUserWithGoogle(currentUser);
      setIsSecurityUnlocked(true);
      setReauthPassword('');
      setReauthError(null);
    } catch (error) {
      setReauthError(translateFirebaseAuthError(error));
    } finally {
      setIsReauthenticating(false);
    }
  };

  const handleDeletePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeletePasswordFeedback(null);
    if (newDeletePassword.trim().length < 3) {
      setDeletePasswordFeedback({
        type: 'error',
        message: 'A senha de exclusão deve ter no mínimo 3 caracteres.',
      });
      return;
    }
    if (newDeletePassword.trim() !== confirmDeletePassword.trim()) {
      setDeletePasswordFeedback({
        type: 'error',
        message: 'A confirmação da senha de exclusão não confere.',
      });
      return;
    }
    setIsSavingDeletePassword(true);
    try {
      const res = await onSaveDeletePassword(
        newDeletePassword,
        confirmDeletePassword
      );
      setDeletePasswordFeedback({
        type: res.ok ? 'success' : 'error',
        message: res.message,
      });
      if (res.ok) {
        setNewDeletePassword('');
        setConfirmDeletePassword('');
      }
    } finally {
      setIsSavingDeletePassword(false);
    }
  };

  const handleOwnPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setOwnPasswordFeedback(null);
    if (ownPassword.length < 6) {
      setOwnPasswordFeedback({
        type: 'error',
        message: 'A senha deve ter no mínimo 6 caracteres.',
      });
      return;
    }
    if (ownPassword !== ownPasswordConfirm) {
      setOwnPasswordFeedback({
        type: 'error',
        message: 'A confirmação da senha não confere.',
      });
      return;
    }
    setIsSavingOwnPassword(true);
    try {
      const res = await onSaveOwnPassword(ownPassword);
      setOwnPasswordFeedback({
        type: res.ok ? 'success' : 'error',
        message: res.message,
      });
      if (res.ok) {
        setOwnPassword('');
        setOwnPasswordConfirm('');
      }
    } finally {
      setIsSavingOwnPassword(false);
    }
  };

  const handleRegisterAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeamFeedback(null);
    setIsSubmittingAdmin(true);
    try {
      const res =
        regTab === 'new_credentials'
          ? await onRegisterNewAdmin({
              displayName,
              email: newAdminEmail,
              password: newAdminPassword,
              role: newAdminRole,
            })
          : await onAuthorizeExistingByUid({
              displayName,
              email: newAdminEmail,
              uid: existingUid,
              role: newAdminRole,
            });

      setTeamFeedback({
        type: res.ok ? 'success' : 'error',
        message: res.message,
      });
      if (res.ok) {
        setDisplayName('');
        setNewAdminEmail('');
        setNewAdminPassword('');
        setExistingUid('');
        setNewAdminRole('vendedor');
      }
    } finally {
      setIsSubmittingAdmin(false);
    }
  };

  const handleChangeMemberRole = async (adm: AdminUserRecord) => {
    if (!onUpdateUserRole) return;
    const normalized = normalizeErpRole(adm.role);
    const selectedRole = roleDraftByUid[adm.uid] || normalized?.role || 'vendedor';
    setTeamFeedback(null);
    setUpdatingRoleUid(adm.uid);
    try {
      const res = await onUpdateUserRole({
        uid: adm.uid,
        email: adm.email,
        newRole: selectedRole,
        reason: roleReasonByUid[adm.uid]?.trim() || undefined,
        displayName: adm.displayName,
      });
      setTeamFeedback({
        type: res.ok ? 'success' : 'error',
        message: res.message,
      });
      if (res.ok) {
        setRoleReasonByUid((prev) => ({ ...prev, [adm.uid]: '' }));
      }
    } finally {
      setUpdatingRoleUid(null);
    }
  };

  const handleRevoke = async (uid: string, email: string) => {
    setTeamFeedback(null);
    setRevokingUid(uid);
    try {
      const res = await onRevokeAdmin(uid, email);
      setTeamFeedback({
        type: res.ok ? 'success' : 'error',
        message: res.message,
      });
    } finally {
      setRevokingUid(null);
    }
  };

  return (
    <section
      aria-labelledby="settings-access-heading"
      data-testid="admin-access-settings-section"
      className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-orange-500/15 border border-orange-500/40 text-orange-400 flex items-center justify-center shrink-0">
            {isSecurityUnlocked ? (
              <Unlock className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Lock className="w-5 h-5" aria-hidden="true" />
            )}
          </div>
          <div className="space-y-1">
            <h3
              id="settings-access-heading"
              className="text-base font-bold text-white"
            >
              Segurança, Senhas &amp; Equipe Administrativa
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Alteração de senha de acesso, senha de exclusão de orçamentos e gestão de administradores ficam ocultas até você confirmar sua identidade.
            </p>
          </div>
        </div>

        <div className="text-xs text-slate-400 sm:text-right shrink-0 space-y-1">
          <p className="font-semibold text-white">{currentUser.email}</p>
          <p className="text-[11px] text-slate-400">
            Cargo:{' '}
            <strong className="text-orange-300">{roleMeta.label}</strong>
            {' '}&middot;{' '}
            {hasPasswordLinked ? 'Senha de e-mail ativa' : 'Somente Google'}
          </p>
        </div>
      </div>

      {!isSecurityUnlocked ? (
        <div
          data-testid="security-vault-locked-card"
          className="bg-[#0B0F17] border border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-slate-800 border border-slate-700 text-orange-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-white">
                Confirme sua identidade para acessar as configurações de segurança
              </h4>
              <p className="text-xs text-slate-400 leading-relaxed">
                Por proteção contra alterações indevidas, os campos de troca de senha de login, senha de exclusão de orçamentos e cadastro de administradores ficam ocultos até a confirmação da sua conta.
              </p>
            </div>
          </div>

          <div className="space-y-3 pt-1">
            {hasPasswordLinked && (
              <form
                onSubmit={handleUnlockWithPassword}
                className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
              >
                <div className="md:col-span-8 space-y-1.5">
                  <label
                    htmlFor="vault-reauth-password"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Confirme sua senha atual de login ({currentUser.email})
                  </label>
                  <div className="relative">
                    <input
                      id="vault-reauth-password"
                      data-testid="vault-reauth-password-input"
                      type={showReauthPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={reauthPassword}
                      onChange={(e) => {
                        setReauthPassword(e.target.value);
                        if (reauthError) setReauthError(null);
                      }}
                      placeholder="Digite sua senha de acesso ao sistema"
                      className="w-full min-h-[40px] bg-[#111827] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg pl-3 pr-10 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowReauthPassword((v) => !v)}
                      aria-label={
                        showReauthPassword
                          ? 'Ocultar senha atual'
                          : 'Mostrar senha atual'
                      }
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showReauthPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="md:col-span-4">
                  <button
                    type="submit"
                    data-testid="vault-reauth-password-btn"
                    disabled={isReauthenticating || !reauthPassword.trim()}
                    className="w-full min-h-[40px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-slate-950 font-bold text-xs transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                  >
                    {isReauthenticating ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Unlock className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>
                      {isReauthenticating ? 'Verificando...' : 'Confirmar com Senha'}
                    </span>
                  </button>
                </div>
              </form>
            )}

            {(hasGoogleLinked || !hasPasswordLinked) && (
              <div
                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  hasPasswordLinked ? 'pt-3 border-t border-slate-800' : ''
                }`}
              >
                <span className="text-xs text-slate-400">
                  {hasPasswordLinked
                    ? 'Ou valide sua identidade novamente pela sua conta Google:'
                    : 'Valide sua identidade pela conta Google conectada para liberar esta seção:'}
                </span>
                <button
                  type="button"
                  data-testid="vault-reauth-google-btn"
                  disabled={isReauthenticating}
                  onClick={handleUnlockWithGoogle}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-600 text-white font-semibold text-xs transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isReauthenticating ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  )}
                  <span>Confirmar Identidade com Google</span>
                </button>
              </div>
            )}

            {reauthError && (
              <div
                role="alert"
                data-testid="vault-reauth-error"
                className="rounded-lg bg-rose-950/70 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{reauthError}</span>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-6" data-testid="security-vault-unlocked-content">
          {/* Barra de status do desbloqueio + botão bloquear agora */}
          <div
            data-testid="security-vault-unlocked-banner"
            className="bg-emerald-950/40 border border-emerald-500/40 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 text-xs text-emerald-100">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>
                Identidade confirmada &middot; Área de segurança liberada temporariamente (bloqueio automático em 10 min).
              </span>
            </div>
            <button
              type="button"
              data-testid="lock-security-vault-btn"
              onClick={handleLockSecurityVault}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
              <span>Bloquear Seção</span>
            </button>
          </div>

          {/* Bloco 1: Definir ou atualizar a própria senha */}
          <form
            onSubmit={handleOwnPasswordSubmit}
            className="space-y-4 border-b border-slate-800 pb-6"
          >
        <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
          <KeyRound className="w-4 h-4 text-orange-400" aria-hidden="true" />
          <span>
            {hasPasswordLinked
              ? 'Alterar Minha Senha de Acesso por E-mail'
              : 'Definir Senha para Entrar Também com E-mail e Senha'}
          </span>
        </div>

        <p className="text-xs text-slate-400 leading-relaxed">
          {hasPasswordLinked
            ? 'Sua conta já pode entrar usando e-mail e senha. Preencha abaixo apenas se quiser atualizar a senha atual.'
            : 'Como você entrou pelo Google, cadastre uma senha abaixo para poder acessar o painel com seu e-mail e senha em qualquer dispositivo.'}
        </p>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-4 space-y-1.5">
            <label
              htmlFor="own-new-password"
              className="block text-xs font-medium text-slate-300"
            >
              Nova senha (mín. 6 caracteres)
            </label>
            <div className="relative">
              <input
                id="own-new-password"
                data-testid="own-new-password-input"
                type={showOwnPassword ? 'text' : 'password'}
                minLength={6}
                required
                autoComplete="new-password"
                value={ownPassword}
                onChange={(e) => setOwnPassword(e.target.value)}
                placeholder="Digite a nova senha"
                className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg pl-3 pr-10 text-xs text-white"
              />
              <button
                type="button"
                onClick={() => setShowOwnPassword((v) => !v)}
                aria-label={
                  showOwnPassword ? 'Ocultar nova senha' : 'Mostrar nova senha'
                }
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
              >
                {showOwnPassword ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div className="md:col-span-4 space-y-1.5">
            <label
              htmlFor="own-confirm-password"
              className="block text-xs font-medium text-slate-300"
            >
              Confirmar nova senha
            </label>
            <input
              id="own-confirm-password"
              data-testid="own-confirm-password-input"
              type={showOwnPassword ? 'text' : 'password'}
              minLength={6}
              required
              autoComplete="new-password"
              value={ownPasswordConfirm}
              onChange={(e) => setOwnPasswordConfirm(e.target.value)}
              placeholder="Repita a senha"
              className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg px-3 text-xs text-white"
            />
          </div>

          <div className="md:col-span-4">
            <button
              type="submit"
              data-testid="save-own-password-btn"
              disabled={isSavingOwnPassword}
              className="w-full min-h-[40px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-white font-semibold text-xs transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {isSavingOwnPassword ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <KeyRound className="w-4 h-4 text-orange-400" aria-hidden="true" />
              )}
              <span>
                {isSavingOwnPassword ? 'Salvando...' : 'Salvar Minha Senha'}
              </span>
            </button>
          </div>
        </div>

        {ownPasswordFeedback && (
          <div
            role={ownPasswordFeedback.type === 'error' ? 'alert' : 'status'}
            className={`rounded-lg px-3.5 py-2.5 text-xs flex items-start gap-2 border ${
              ownPasswordFeedback.type === 'success'
                ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-950/70 border-rose-500/40 text-rose-200'
            }`}
          >
            {ownPasswordFeedback.type === 'success' ? (
              <CheckCircle2
                className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
            ) : (
              <AlertTriangle
                className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
            )}
            <span>{ownPasswordFeedback.message}</span>
          </div>
        )}
      </form>

      {/* Bloco 2: Senha de Exclusão de Orçamentos (Exclusivo Admin Principal) */}
      {isPrimaryAdmin && (
        <form
          onSubmit={handleDeletePasswordSubmit}
          data-testid="delete-password-settings-form"
          className="space-y-4 border-b border-slate-800 pb-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
              <Lock className="w-4 h-4 text-rose-400" aria-hidden="true" />
              <span>Senha para Apagar Orçamentos (Proteção Permanente)</span>
            </div>
            <span
              className={`text-[11px] font-medium ${
                isUsingDefaultDeletePassword
                  ? 'text-amber-400'
                  : 'text-emerald-400'
              }`}
            >
              {isUsingDefaultDeletePassword
                ? 'Senha inicial padrão (123) ativa — recomenda-se alterar'
                : `Senha personalizada ativa${
                    deletePasswordUpdatedAt
                      ? ` · Atualizada em ${new Date(deletePasswordUpdatedAt).toLocaleDateString('pt-BR')}`
                      : ''
                  }`}
            </span>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Todo operador precisa informar esta senha para apagar um orçamento permanentemente. Apenas o Administrador Principal pode alterá-la.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-4 space-y-1.5">
              <label
                htmlFor="new-delete-password"
                className="block text-xs font-medium text-slate-300"
              >
                Nova senha de exclusão (mín. 3 caracteres)
              </label>
              <div className="relative">
                <input
                  id="new-delete-password"
                  data-testid="new-delete-password-input"
                  type={showNewDeletePassword ? 'text' : 'password'}
                  minLength={3}
                  required
                  autoComplete="new-password"
                  value={newDeletePassword}
                  onChange={(e) => setNewDeletePassword(e.target.value)}
                  placeholder="Digite a nova senha de exclusão"
                  className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg pl-3 pr-10 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowNewDeletePassword((v) => !v)}
                  aria-label={
                    showNewDeletePassword
                      ? 'Ocultar nova senha de exclusão'
                      : 'Mostrar nova senha de exclusão'
                  }
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                >
                  {showNewDeletePassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div className="md:col-span-4 space-y-1.5">
              <label
                htmlFor="confirm-delete-password"
                className="block text-xs font-medium text-slate-300"
              >
                Confirmar nova senha de exclusão
              </label>
              <input
                id="confirm-delete-password"
                data-testid="confirm-delete-password-input"
                type={showNewDeletePassword ? 'text' : 'password'}
                minLength={3}
                required
                autoComplete="new-password"
                value={confirmDeletePassword}
                onChange={(e) => setConfirmDeletePassword(e.target.value)}
                placeholder="Repita a nova senha"
                className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg px-3 text-xs text-white"
              />
            </div>

            <div className="md:col-span-4">
              <button
                type="submit"
                data-testid="save-delete-password-btn"
                disabled={isSavingDeletePassword}
                className="w-full min-h-[40px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-white font-semibold text-xs transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                {isSavingDeletePassword ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Lock className="w-4 h-4 text-rose-400" aria-hidden="true" />
                )}
                <span>
                  {isSavingDeletePassword
                    ? 'Salvando...'
                    : 'Salvar Senha de Exclusão'}
                </span>
              </button>
            </div>
          </div>

          {deletePasswordFeedback && (
            <div
              role={deletePasswordFeedback.type === 'error' ? 'alert' : 'status'}
              data-testid="delete-password-feedback"
              className={`rounded-lg px-3.5 py-2.5 text-xs flex items-start gap-2 border ${
                deletePasswordFeedback.type === 'success'
                  ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
                  : 'bg-rose-950/70 border-rose-500/40 text-rose-200'
              }`}
            >
              {deletePasswordFeedback.type === 'success' ? (
                <CheckCircle2
                  className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
              ) : (
                <AlertTriangle
                  className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
              )}
              <span>{deletePasswordFeedback.message}</span>
            </div>
          )}
        </form>
      )}

      {/* Bloco 3: Cadastro e Gestão da Equipe & Cargos RBAC (Exclusivo Proprietário) */}
      {canManageTeam && (
        <div className="space-y-5" data-testid="rbac-team-management-section">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h4 className="text-xs font-bold text-slate-200 inline-flex items-center gap-2">
                <UserPlus
                  className="w-4 h-4 text-orange-400"
                  aria-hidden="true"
                />
                <span>Equipe &amp; Controle de Acesso por Cargo (RBAC)</span>
              </h4>
              <p className="text-xs text-slate-400">
                Cadastre operadores com cargo explícito ou altere o cargo de qualquer membro abaixo. Todas as mudanças são registradas na trilha imutável de auditoria.
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setRegTab('new_credentials');
                  setTeamFeedback(null);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  regTab === 'new_credentials'
                    ? 'bg-orange-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Novo E-mail e Senha
              </button>
              <button
                type="button"
                onClick={() => {
                  setRegTab('existing_uid');
                  setTeamFeedback(null);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  regTab === 'existing_uid'
                    ? 'bg-orange-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Autorizar Conta Google (UID)
              </button>
            </div>
          </div>

          <form
            onSubmit={handleRegisterAdminSubmit}
            className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-3 space-y-1.5">
              <label
                htmlFor="new-admin-name"
                className="block text-xs font-medium text-slate-300"
              >
                Nome / Identificação
              </label>
              <input
                id="new-admin-name"
                data-testid="new-admin-name-input"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Ex.: Carlos (Vendas)"
                className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg px-3 text-xs text-white"
              />
            </div>

            <div className="md:col-span-3 space-y-1.5">
              <label
                htmlFor="new-admin-email"
                className="block text-xs font-medium text-slate-300"
              >
                E-mail do operador
              </label>
              <input
                id="new-admin-email"
                data-testid="new-admin-email-input"
                type="email"
                required
                value={newAdminEmail}
                onChange={(e) => setNewAdminEmail(e.target.value)}
                placeholder="operador@empresa.com"
                className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg px-3 text-xs text-white"
              />
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label
                htmlFor="new-admin-role"
                className="block text-xs font-medium text-slate-300"
              >
                Cargo (RBAC)
              </label>
              <select
                id="new-admin-role"
                data-testid="new-admin-role-select"
                value={newAdminRole}
                onChange={(e) => setNewAdminRole(e.target.value as ErpRole)}
                className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg px-2.5 text-xs text-white"
              >
                {CANONICAL_ERP_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ERP_ROLES_METADATA[r].label}
                  </option>
                ))}
              </select>
            </div>

            {regTab === 'new_credentials' ? (
              <div className="md:col-span-2 space-y-1.5">
                <label
                  htmlFor="new-admin-password"
                  className="block text-xs font-medium text-slate-300"
                >
                  Senha inicial
                </label>
                <div className="relative">
                  <input
                    id="new-admin-password"
                    data-testid="new-admin-password-input"
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newAdminPassword}
                    onChange={(e) => setNewAdminPassword(e.target.value)}
                    placeholder="Mín. 6 dígitos"
                    className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg pl-3 pr-10 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    aria-label={
                      showNewPassword
                        ? 'Ocultar senha inicial'
                        : 'Mostrar senha inicial'
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showNewPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <div className="md:col-span-2 space-y-1.5">
                <label
                  htmlFor="existing-admin-uid"
                  className="block text-xs font-medium text-slate-300"
                >
                  UID do usuário
                </label>
                <input
                  id="existing-admin-uid"
                  data-testid="existing-admin-uid-input"
                  type="text"
                  required
                  value={existingUid}
                  onChange={(e) => setExistingUid(e.target.value)}
                  placeholder="Cole o UID"
                  className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg px-3 text-xs font-mono text-white"
                />
              </div>
            )}

            <div className="md:col-span-2">
              <button
                type="submit"
                data-testid="submit-register-admin-btn"
                disabled={isSubmittingAdmin}
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-slate-950 font-bold text-xs transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                {isSubmittingAdmin ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                )}
                <span>
                  {isSubmittingAdmin ? 'Salvando...' : 'Autorizar'}
                </span>
              </button>
            </div>
          </form>

          <p className="text-[11px] text-slate-400 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2">
            <strong className="text-slate-200">
              {ERP_ROLES_METADATA[newAdminRole].label}:
            </strong>{' '}
            {ERP_ROLES_METADATA[newAdminRole].summary}
          </p>

          {teamFeedback && (
            <div
              role={teamFeedback.type === 'error' ? 'alert' : 'status'}
              data-testid="rbac-team-feedback"
              className={`rounded-lg px-3.5 py-2.5 text-xs flex items-start gap-2 border ${
                teamFeedback.type === 'success'
                  ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
                  : 'bg-rose-950/70 border-rose-500/40 text-rose-200'
              }`}
            >
              {teamFeedback.type === 'success' ? (
                <CheckCircle2
                  className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
              ) : (
                <AlertTriangle
                  className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
              )}
              <span>{teamFeedback.message}</span>
            </div>
          )}

          {/* Lista de Operadores Autorizados com Alteração de Cargo Inline */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-300 inline-flex items-center gap-2">
                <ShieldCheck
                  className="w-4 h-4 text-emerald-400"
                  aria-hidden="true"
                />
                <span>
                  Usuários Autorizados &amp; Cargos ({adminsList.length + 1})
                </span>
              </h4>
              <button
                type="button"
                onClick={onRefreshAdmins}
                disabled={isLoadingAdmins}
                className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isLoadingAdmins ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Atualizar</span>
              </button>
            </div>

            {adminsError && (
              <div
                role="alert"
                className="rounded-lg bg-rose-950/60 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200"
              >
                {adminsError}
              </div>
            )}

            <div className="border border-slate-800 rounded-xl overflow-hidden divide-y divide-slate-800 bg-[#0B0F17]">
              <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white flex flex-wrap items-center gap-2">
                    <span>Gabriel (Proprietário Principal)</span>
                    <span className="px-2 py-0.5 rounded border text-[10px] font-semibold bg-orange-500/20 text-orange-300 border-orange-500/40">
                      Proprietário · Permanente
                    </span>
                  </p>
                  <p className="text-xs text-slate-400 font-mono truncate">
                    {PRIMARY_ADMIN_EMAIL}
                  </p>
                </div>
                <span className="text-[11px] font-medium text-slate-400 shrink-0">
                  Protegido contra alteração/remoção
                </span>
              </div>

              {adminsList.map((adm) => {
                const resolved = normalizeErpRole(adm.role);
                const effectiveRole: ErpRole = resolved?.role || 'vendedor';
                const isLegacy = resolved?.isLegacyAdminRole === true;
                const draftRole = roleDraftByUid[adm.uid] || effectiveRole;
                const isSelf = adm.uid === currentUser.uid;
                const isPrimaryDoc =
                  adm.email.trim().toLowerCase() ===
                  PRIMARY_ADMIN_EMAIL.toLowerCase();
                const hasRoleChanged = isLegacy || draftRole !== effectiveRole;
                const meta = ERP_ROLES_METADATA[effectiveRole];

                return (
                  <div
                    key={adm.uid}
                    data-testid={`admin-member-row-${adm.uid}`}
                    className="px-4 py-3 flex flex-col gap-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs font-bold text-white flex flex-wrap items-center gap-2">
                          <span>{adm.displayName || 'Operador ERP'}</span>
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                          {isLegacy && (
                            <span className="px-2 py-0.5 rounded border text-[10px] font-semibold bg-amber-500/20 text-amber-300 border-amber-500/40">
                              Legado ("admin") — atribuir cargo explícito
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-slate-400 font-mono tabular-nums truncate">
                          {adm.email} &middot; UID: {adm.uid.slice(0, 12)}...
                          {adm.addedAt
                            ? ` · Liberado em ${new Date(adm.addedAt).toLocaleDateString('pt-BR')}`
                            : ''}
                        </p>
                      </div>

                      {!isSelf && !isPrimaryDoc && (
                        <button
                          type="button"
                          data-testid={`revoke-admin-btn-${adm.uid}`}
                          disabled={revokingUid === adm.uid}
                          onClick={() => handleRevoke(adm.uid, adm.email)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/30 text-rose-200 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {revokingUid === adm.uid ? (
                            <Loader2
                              className="w-3.5 h-3.5 animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>Remover Acesso</span>
                        </button>
                      )}
                    </div>

                    {onUpdateUserRole && !isSelf && !isPrimaryDoc && (
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center pt-2 border-t border-slate-800/70">
                        <div className="md:col-span-4">
                          <label
                            htmlFor={`member-role-select-${adm.uid}`}
                            className="sr-only"
                          >
                            Alterar cargo de {adm.email}
                          </label>
                          <select
                            id={`member-role-select-${adm.uid}`}
                            data-testid={`member-role-select-${adm.uid}`}
                            value={draftRole}
                            onChange={(e) =>
                              setRoleDraftByUid((prev) => ({
                                ...prev,
                                [adm.uid]: e.target.value as ErpRole,
                              }))
                            }
                            className="w-full min-h-[36px] bg-[#111827] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg px-2.5 text-xs text-white"
                          >
                            {CANONICAL_ERP_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {ERP_ROLES_METADATA[r].label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="md:col-span-5">
                          <input
                            type="text"
                            value={roleReasonByUid[adm.uid] || ''}
                            onChange={(e) =>
                              setRoleReasonByUid((prev) => ({
                                ...prev,
                                [adm.uid]: e.target.value,
                              }))
                            }
                            placeholder="Motivo opcional para auditoria (ex.: mudança de setor)"
                            className="w-full min-h-[36px] bg-[#111827] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg px-3 text-xs text-white placeholder-slate-500"
                          />
                        </div>
                        <div className="md:col-span-3">
                          <button
                            type="button"
                            data-testid={`save-member-role-btn-${adm.uid}`}
                            disabled={
                              updatingRoleUid === adm.uid || !hasRoleChanged
                            }
                            onClick={() => handleChangeMemberRole(adm)}
                            className="w-full min-h-[36px] px-3 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 disabled:opacity-40 text-sky-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            {updatingRoleUid === adm.uid ? (
                              <Loader2
                                className="w-3.5 h-3.5 animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>
                              {isLegacy ? 'Migrar Cargo' : 'Salvar Cargo'}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Guia Rápido dos 7 Cargos */}
          <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-2.5">
            <h4 className="text-xs font-bold text-slate-200">
              Resumo dos 7 Cargos Oficiais (Proteção em Regras Firestore + Interface)
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {CANONICAL_ERP_ROLES.map((r) => {
                const info = ERP_ROLES_METADATA[r];
                return (
                  <div
                    key={r}
                    className="rounded-lg border border-slate-800 bg-[#111827] p-3 space-y-1"
                  >
                    <span
                      className={`inline-block px-2 py-0.5 rounded border text-[10px] font-semibold ${info.badgeClass}`}
                    >
                      {info.label}
                    </span>
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      {info.summary}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
        </div>
      )}
    </section>
  );
};
