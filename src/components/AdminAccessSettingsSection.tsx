import React, { useState } from 'react';
import {
  Users,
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
} from 'lucide-react';
import { PRIMARY_ADMIN_EMAIL, type User } from '../firebase';
import type { AdminUserRecord } from '../erp/adminAccessService';

export interface AdminAccessSettingsSectionProps {
  currentUser: User;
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
  }) => Promise<{ ok: boolean; message: string }>;
  onAuthorizeExistingByUid: (params: {
    displayName: string;
    email: string;
    uid: string;
  }) => Promise<{ ok: boolean; message: string }>;
  onRevokeAdmin: (
    uid: string,
    email: string
  ) => Promise<{ ok: boolean; message: string }>;
}

export const AdminAccessSettingsSection: React.FC<
  AdminAccessSettingsSectionProps
> = ({
  currentUser,
  isPrimaryAdmin,
  adminsList,
  isLoadingAdmins,
  adminsError,
  onRefreshAdmins,
  onSaveOwnPassword,
  onRegisterNewAdmin,
  onAuthorizeExistingByUid,
  onRevokeAdmin,
}) => {
  // Minha Senha de Acesso
  const [ownPassword, setOwnPassword] = useState('');
  const [ownPasswordConfirm, setOwnPasswordConfirm] = useState('');
  const [showOwnPassword, setShowOwnPassword] = useState(false);
  const [isSavingOwnPassword, setIsSavingOwnPassword] = useState(false);
  const [ownPasswordFeedback, setOwnPasswordFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Cadastro / Autorização de Novos Administradores
  const [regTab, setRegTab] = useState<'new_credentials' | 'existing_uid'>(
    'new_credentials'
  );
  const [displayName, setDisplayName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [existingUid, setExistingUid] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isSubmittingAdmin, setIsSubmittingAdmin] = useState(false);
  const [revokingUid, setRevokingUid] = useState<string | null>(null);
  const [teamFeedback, setTeamFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const hasPasswordLinked = currentUser.providerData.some(
    (p) => p.providerId === 'password'
  );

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
            })
          : await onAuthorizeExistingByUid({
              displayName,
              email: newAdminEmail,
              uid: existingUid,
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
      }
    } finally {
      setIsSubmittingAdmin(false);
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
            <Users className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3
              id="settings-access-heading"
              className="text-base font-bold text-white"
            >
              Acesso ao Sistema &amp; Equipe Administrativa
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Defina sua própria senha para entrar sem depender apenas do botão
              Google e cadastre acessos individuais autorizados (ex.: seu pai ou
              sócio).
            </p>
          </div>
        </div>

        <div className="text-xs text-slate-400 sm:text-right shrink-0">
          <p className="font-semibold text-white">{currentUser.email}</p>
          <p className="text-[11px] text-slate-400">
            {isPrimaryAdmin
              ? 'Administrador Principal'
              : 'Administrador Autorizado'}{' '}
            &middot;{' '}
            {hasPasswordLinked ? 'Senha de e-mail ativa' : 'Somente Google'}
          </p>
        </div>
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

      {/* Bloco 2: Cadastro e Gestão da Equipe (Exclusivo Admin Principal) */}
      {isPrimaryAdmin && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h4 className="text-xs font-bold text-slate-200 inline-flex items-center gap-2">
                <UserPlus
                  className="w-4 h-4 text-orange-400"
                  aria-hidden="true"
                />
                <span>Cadastrar e Autorizar Novo Administrador (ex.: Pai / Sócio)</span>
              </h4>
              <p className="text-xs text-slate-400">
                O cadastro abaixo cria o acesso sem desconectar você e envia um
                link de confirmação para o e-mail informado.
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
                placeholder="Ex.: Pai / Sócio"
                className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg px-3 text-xs text-white"
              />
            </div>

            <div className="md:col-span-4 space-y-1.5">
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
                placeholder="pai@empresa.com"
                className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-lg px-3 text-xs text-white"
              />
            </div>

            {regTab === 'new_credentials' ? (
              <div className="md:col-span-3 space-y-1.5">
                <label
                  htmlFor="new-admin-password"
                  className="block text-xs font-medium text-slate-300"
                >
                  Senha inicial (mín. 6)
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
                    placeholder="Senha inicial"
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
              <div className="md:col-span-3 space-y-1.5">
                <label
                  htmlFor="existing-admin-uid"
                  className="block text-xs font-medium text-slate-300"
                >
                  UID exibido no login dele
                </label>
                <input
                  id="existing-admin-uid"
                  data-testid="existing-admin-uid-input"
                  type="text"
                  required
                  value={existingUid}
                  onChange={(e) => setExistingUid(e.target.value)}
                  placeholder="Cole o UID aqui"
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

          {teamFeedback && (
            <div
              role={teamFeedback.type === 'error' ? 'alert' : 'status'}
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

          {/* Lista de Administradores Autorizados */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-300 inline-flex items-center gap-2">
                <ShieldCheck
                  className="w-4 h-4 text-emerald-400"
                  aria-hidden="true"
                />
                <span>
                  Administradores Autorizados ({adminsList.length + 1})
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
                  <p className="text-xs font-bold text-white">
                    Gabriel (Administrador Principal) &middot;{' '}
                    <span className="font-normal text-emerald-400">
                      Acesso Permanente
                    </span>
                  </p>
                  <p className="text-xs text-slate-400 font-mono truncate">
                    {PRIMARY_ADMIN_EMAIL}
                  </p>
                </div>
                <span className="text-[11px] font-medium text-slate-400 shrink-0">
                  Não removível
                </span>
              </div>

              {adminsList.map((adm) => (
                <div
                  key={adm.uid}
                  data-testid={`admin-member-row-${adm.uid}`}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs font-bold text-white">
                      {adm.displayName || 'Administrador Autorizado'} &middot;{' '}
                      <span className="font-normal text-sky-400">
                        Administrador
                      </span>
                    </p>
                    <p className="text-xs text-slate-400 font-mono tabular-nums truncate">
                      {adm.email} &middot; UID: {adm.uid.slice(0, 12)}...
                      {adm.addedAt
                        ? ` · Liberado em ${new Date(adm.addedAt).toLocaleDateString('pt-BR')}`
                        : ''}
                    </p>
                  </div>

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
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
