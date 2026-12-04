import React, { useState } from 'react';
import {
  Wrench,
  Lock,
  LogIn,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Mail,
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldAlert,
  Copy,
  Check,
  ArrowLeft,
} from 'lucide-react';
import type { User } from '../firebase';

export interface AuthGateViewProps {
  mode: 'login' | 'verifying_access' | 'unverified_email' | 'unauthorized';
  currentUser: User | null;
  rememberDevice: boolean;
  onChangeRememberDevice: (next: boolean) => void;
  authLoading: boolean;
  authError: string | null;
  authSuccessMessage: string | null;
  onClearMessages: () => void;
  onSignInEmailPassword: (email: string, password: string) => Promise<void>;
  onSignInGoogle: () => Promise<void>;
  onSendPasswordReset: (email: string) => Promise<boolean>;
  onResendVerification: () => Promise<void>;
  onRefreshAuthorization: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const AuthGateView: React.FC<AuthGateViewProps> = ({
  mode,
  currentUser,
  rememberDevice,
  onChangeRememberDevice,
  authLoading,
  authError,
  authSuccessMessage,
  onClearMessages,
  onSignInEmailPassword,
  onSignInGoogle,
  onSendPasswordReset,
  onResendVerification,
  onRefreshAuthorization,
  onSignOut,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);

  const handleSubmitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetMode) {
      const ok = await onSendPasswordReset(email);
      if (ok) {
        setResetMode(false);
      }
      return;
    }
    await onSignInEmailPassword(email, password);
  };

  const handleCopyUid = async () => {
    if (!currentUser?.uid) return;
    try {
      await navigator.clipboard.writeText(currentUser.uid);
      setCopiedUid(true);
      window.setTimeout(() => setCopiedUid(false), 2500);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  if (mode === 'verifying_access') {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-slate-300">
          <Loader2
            className="w-8 h-8 text-orange-500 animate-spin"
            aria-hidden="true"
          />
          <p className="text-sm font-medium">
            Validando permissões administrativas...
          </p>
        </div>
      </div>
    );
  }

  if (mode === 'unverified_email' && currentUser) {
    const hasGoogleProvider = currentUser.providerData.some(
      (provider) => provider.providerId === 'google.com'
    );

    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-[#111827] border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
              <Mail className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-white leading-tight">
                Confirme seu E-mail de Acesso
              </h1>
              <p className="text-xs text-slate-400 truncate">
                {currentUser.email}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[#0D131F] border border-slate-800 p-4 space-y-2 text-xs text-slate-300 leading-relaxed">
            <p>
              Para proteger os dados comerciais e financeiros do ERP, o Firebase
              exige que o endereço de e-mail esteja confirmado.
            </p>
            <p className="text-slate-400">
              {hasGoogleProvider
                ? 'Se você acabou de cadastrar uma senha na sua conta Google, toque em "Confirmar agora com Google" para revalidar na hora — ou abra o link enviado para sua caixa de entrada/spam.'
                : 'Abra sua caixa de entrada (e confira também a pasta Spam / Lixo eletrônico), clique no link de confirmação enviado pelo sistema e depois toque no botão abaixo.'}
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="rounded-xl bg-rose-950/70 border border-rose-500/40 px-4 py-3 text-xs text-rose-200 flex items-start gap-2.5"
            >
              <AlertTriangle
                className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{authError}</span>
            </div>
          )}

          {authSuccessMessage && (
            <div
              role="status"
              className="rounded-xl bg-emerald-950/70 border border-emerald-500/40 px-4 py-3 text-xs text-emerald-200 flex items-start gap-2.5"
            >
              <CheckCircle2
                className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{authSuccessMessage}</span>
            </div>
          )}

          <div className="space-y-2.5">
            {hasGoogleProvider && (
              <button
                type="button"
                data-testid="reverify-with-google-btn"
                disabled={authLoading}
                onClick={onSignInGoogle}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-slate-950 font-bold text-sm transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {authLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <LogIn className="w-4 h-4" aria-hidden="true" />
                )}
                <span>Confirmar agora com Google</span>
              </button>
            )}

            <button
              type="button"
              data-testid="refresh-verification-btn"
              disabled={authLoading}
              onClick={onRefreshAuthorization}
              className={`w-full min-h-[44px] py-2.5 px-4 rounded-xl disabled:opacity-60 font-bold text-sm transition-colors inline-flex items-center justify-center gap-2 cursor-pointer ${
                hasGoogleProvider
                  ? 'bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100'
                  : 'bg-orange-500 hover:bg-orange-400 text-slate-950'
              }`}
            >
              {authLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
              )}
              <span>Já confirmei meu e-mail</span>
            </button>

            <button
              type="button"
              data-testid="resend-verification-btn"
              disabled={authLoading}
              onClick={onResendVerification}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-60 text-slate-100 font-semibold text-xs transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Mail className="w-4 h-4 text-orange-400" aria-hidden="true" />
              <span>Reenviar link de confirmação</span>
            </button>

            <button
              type="button"
              disabled={authLoading}
              onClick={onSignOut}
              className="w-full min-h-[40px] py-2 px-4 rounded-xl border border-slate-800 hover:bg-slate-800/60 text-slate-400 hover:text-slate-200 text-xs font-medium transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sair e voltar para o login</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'unauthorized' && currentUser) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-[#111827] border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-rose-500/15 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0">
              <ShieldAlert className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-white leading-tight">
                Acesso Administrativo Não Autorizado
              </h1>
              <p className="text-xs text-slate-400 truncate">
                {currentUser.email || 'Conta autenticada'}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[#0D131F] border border-slate-800 p-4 space-y-3 text-xs text-slate-300 leading-relaxed">
            <p>
              Esta conta ainda não está autorizada na equipe administrativa da{' '}
              <strong className="text-white">Tem de Tudo Auto Peças</strong>.
            </p>
            <p className="text-slate-400">
              Peça ao administrador principal para liberar seu acesso em{' '}
              <strong className="text-slate-200">
                Configurações &rarr; Equipe &amp; Acessos
              </strong>{' '}
              informando o código identificador (UID) abaixo, ou saia para
              entrar com outra conta.
            </p>
            <div className="flex items-center justify-between gap-2 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2">
              <code className="text-[11px] font-mono text-slate-300 truncate">
                {currentUser.uid}
              </code>
              <button
                type="button"
                onClick={handleCopyUid}
                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                {copiedUid ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" aria-hidden="true" />
                    <span>Copiar UID</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={authLoading}
              onClick={onRefreshAuthorization}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white font-semibold text-xs transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {authLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-4 h-4 text-orange-400" aria-hidden="true" />
              )}
              <span>Verificar Permissão Novamente</span>
            </button>

            <button
              type="button"
              data-testid="unauthorized-signout-btn"
              disabled={authLoading}
              onClick={onSignOut}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-sm transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>Sair e Trocar Conta</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md bg-[#111827] border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-orange-500/15 border border-orange-500/40 flex items-center justify-center text-orange-500 shrink-0">
            <Wrench className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-white leading-tight">
              TEM DE TUDO AUTO PEÇAS
            </h1>
            <p className="text-xs text-slate-400">
              Painel Administrativo ERP &amp; Controle de Estoque
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-[#0D131F] border border-slate-800 px-4 py-3 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-orange-400">
            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {resetMode
                ? 'Recuperação de Senha Administrativa'
                : 'Acesso Restrito à Gestão Autorizada'}
            </span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            {resetMode
              ? 'Digite o e-mail da sua conta para receber um link seguro de redefinição de senha.'
              : 'Entre com e-mail e senha cadastrados ou utilize sua conta Google autorizada.'}
          </p>
        </div>

        {authError && (
          <div
            role="alert"
            data-testid="auth-error-alert"
            className="rounded-xl bg-rose-950/70 border border-rose-500/40 px-4 py-3 text-xs text-rose-200 flex items-start gap-2.5"
          >
            <AlertTriangle
              className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{authError}</span>
          </div>
        )}

        {authSuccessMessage && (
          <div
            role="status"
            data-testid="auth-success-alert"
            className="rounded-xl bg-emerald-950/70 border border-emerald-500/40 px-4 py-3 text-xs text-emerald-200 flex items-start gap-2.5"
          >
            <CheckCircle2
              className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{authSuccessMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmitLogin} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="erp-login-email"
              className="block text-xs font-semibold text-slate-300"
            >
              E-mail de acesso
            </label>
            <div className="relative">
              <Mail
                className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="erp-login-email"
                data-testid="login-email-input"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  onClearMessages();
                }}
                placeholder="exemplo@empresa.com"
                className="w-full min-h-[44px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-xl pl-10 pr-3.5 text-sm text-white placeholder:text-slate-500"
              />
            </div>
          </div>

          {!resetMode && (
            <>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="erp-login-password"
                    className="block text-xs font-semibold text-slate-300"
                  >
                    Senha
                  </label>
                  <button
                    type="button"
                    data-testid="forgot-password-btn"
                    onClick={() => {
                      onClearMessages();
                      setResetMode(true);
                    }}
                    className="text-xs font-medium text-orange-400 hover:text-orange-300 transition-colors cursor-pointer"
                  >
                    Esqueci minha senha
                  </button>
                </div>
                <div className="relative">
                  <KeyRound
                    className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="erp-login-password"
                    data-testid="login-password-input"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      onClearMessages();
                    }}
                    placeholder="Sua senha de acesso"
                    className="w-full min-h-[44px] bg-[#0B0F17] border border-slate-700 focus:border-orange-500 focus:outline-none rounded-xl pl-10 pr-11 text-sm text-white placeholder:text-slate-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer select-none pt-0.5">
                <input
                  type="checkbox"
                  data-testid="remember-device-checkbox"
                  checked={rememberDevice}
                  onChange={(e) => onChangeRememberDevice(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-slate-600 bg-[#0B0F17] accent-orange-500 cursor-pointer shrink-0"
                />
                <span>
                  <strong className="font-semibold text-white">
                    Manter conectado neste aparelho
                  </strong>
                  <span className="block text-[11px] text-slate-400 mt-0.5">
                    Desmarque em computadores compartilhados para pedir login
                    novamente ao fechar o aplicativo.
                  </span>
                </span>
              </label>
            </>
          )}

          <button
            type="submit"
            data-testid={resetMode ? 'send-reset-email-btn' : 'email-signin-btn'}
            disabled={authLoading}
            className="w-full min-h-[44px] py-3 px-4 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-slate-950 font-bold text-sm transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {authLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : resetMode ? (
              <Mail className="w-4 h-4" aria-hidden="true" />
            ) : (
              <LogIn className="w-4 h-4" aria-hidden="true" />
            )}
            <span>
              {authLoading
                ? 'Processando...'
                : resetMode
                  ? 'Enviar link de recuperação'
                  : 'Entrar com E-mail e Senha'}
            </span>
          </button>

          {resetMode && (
            <button
              type="button"
              onClick={() => {
                onClearMessages();
                setResetMode(false);
              }}
              className="w-full min-h-[40px] py-2 px-4 rounded-xl border border-slate-800 hover:bg-slate-800/60 text-slate-300 text-xs font-medium transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Voltar para o login</span>
            </button>
          )}
        </form>

        {!resetMode && (
          <>
            <div className="relative flex items-center py-0.5">
              <div className="flex-grow border-t border-slate-800" />
              <span className="px-3 text-[11px] font-medium text-slate-500">
                ou
              </span>
              <div className="flex-grow border-t border-slate-800" />
            </div>

            <button
              type="button"
              data-testid="google-signin-btn"
              disabled={authLoading}
              onClick={onSignInGoogle}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700 disabled:opacity-60 text-slate-100 font-semibold text-sm transition-colors inline-flex items-center justify-center gap-2.5 cursor-pointer"
            >
              {authLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <LogIn className="w-4 h-4 text-orange-400" aria-hidden="true" />
              )}
              <span>Entrar com Google</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
};
