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
  ArrowLeft,
  ClipboardList,
  Package,
  FileCheck2,
  Copy,
  Check,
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
  const [copiedDomain, setCopiedDomain] = useState(false);

  const currentHostname =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : '';
  const isUnauthorizedDomainError = Boolean(
    authError &&
      (authError.toLowerCase().includes('authorized domains') ||
        authError.toLowerCase().includes('unauthorized-domain'))
  );

  const handleCopyCurrentDomain = async () => {
    if (!currentHostname) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(currentHostname);
        setCopiedDomain(true);
        window.setTimeout(() => setCopiedDomain(false), 2500);
      }
    } catch {
      // ignora erro de clipboard
    }
  };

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

  if (mode === 'verifying_access') {
    return (
      <div className="min-h-screen bg-[#090D16] text-slate-100 flex items-center justify-center p-6">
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
      <div className="min-h-screen bg-[#090D16] text-slate-100 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-[#101624] border border-slate-800/85 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-amber-500/12 border border-amber-500/35 flex items-center justify-center text-amber-400 shrink-0">
              <Mail className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-white leading-tight">
                Confirme seu E-mail de Acesso
              </h1>
              <p className="text-xs text-slate-400 truncate mt-0.5">
                {currentUser.email}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[#0B101B] border border-slate-800/85 p-4 space-y-2 text-xs text-slate-300 leading-relaxed">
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
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700/80 disabled:opacity-60 text-slate-100 font-semibold text-xs transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Mail className="w-4 h-4 text-orange-400" aria-hidden="true" />
              <span>Reenviar link de confirmação</span>
            </button>

            <button
              type="button"
              disabled={authLoading}
              onClick={onSignOut}
              className="w-full min-h-[40px] py-2 px-4 rounded-xl border border-slate-800 hover:bg-slate-800/50 text-slate-400 hover:text-slate-200 text-xs font-medium transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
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
      <div className="min-h-screen bg-[#090D16] text-slate-100 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-[#101624] border border-slate-800/85 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-rose-500/12 border border-rose-500/35 flex items-center justify-center text-rose-400 shrink-0">
              <ShieldAlert className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-white leading-tight">
                Acesso Administrativo Não Autorizado
              </h1>
              <p className="text-xs text-slate-400 truncate mt-0.5">
                {currentUser.email || 'Conta autenticada'}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[#0B101B] border border-slate-800/85 p-4 space-y-2.5 text-xs text-slate-300 leading-relaxed">
            <p>
              Esta conta não possui permissão de acesso ao ERP da{' '}
              <strong className="text-white">Tem de Tudo Auto Peças</strong>.
            </p>
            <p className="text-slate-400">
              Se você faz parte da equipe, solicite a liberação do seu acesso ao
              administrador da empresa ou saia para entrar com uma conta
              autorizada.
            </p>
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
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-5xl bg-[#101624] border border-slate-800/85 rounded-2xl shadow-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* Painel Esquerdo: Apresentação Executiva da Marca (Desktop >= lg) */}
        <section
          aria-label="Apresentação do ERP Tem de Tudo Auto Peças"
          className="hidden lg:flex lg:col-span-6 flex-col justify-between p-10 bg-gradient-to-br from-[#131C2E] via-[#101624] to-[#0C121E] border-r border-slate-800/85 relative overflow-hidden"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full bg-orange-500/8 blur-3xl"
          />

          <div className="relative space-y-8">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-orange-500/15 border border-orange-500/35 flex items-center justify-center text-orange-400 shrink-0">
                <Wrench className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-white tracking-tight leading-tight">
                  Tem de Tudo Auto Peças
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Sistema Integrado de Gestão ERP
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <h1 className="text-2xl xl:text-[28px] font-bold text-white tracking-tight leading-snug">
                Operação comercial, oficina e fiscal em um só painel.
              </h1>
              <p className="text-sm text-slate-400 leading-relaxed max-w-md">
                Centralize orçamentos, controle de estoque, ordens de serviço,
                financeiro e emissão fiscal com permissões por cargo.
              </p>
            </div>

            <div className="space-y-4 pt-2">
              <div className="flex items-start gap-3.5">
                <div className="w-8 h-8 rounded-lg bg-orange-500/10 border border-orange-500/20 flex items-center justify-center text-orange-400 shrink-0 mt-0.5">
                  <ClipboardList className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-xs font-bold text-slate-100">
                    Orçamentos &amp; Vendas Ágeis
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                    Precificação rápida com vínculo automático ao estoque e envio
                    direto por PDF ou WhatsApp.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5">
                <div className="w-8 h-8 rounded-lg bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-400 shrink-0 mt-0.5">
                  <Package className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-xs font-bold text-slate-100">
                    Oficina, Estoque &amp; Entrada XML
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                    Importação de NF-e de fornecedores, baixa controlada de peças
                    e acompanhamento de Ordens de Serviço.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0 mt-0.5">
                  <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-xs font-bold text-slate-100">
                    Financeiro, Licitações &amp; Fiscal
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                    Fluxo de caixa, controle de empenhos públicos e preparação
                    integrada para NF-e e NFS-e.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="relative pt-8 mt-8 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
            <span>Mangueiras Auto Peças e Serviços LTDA</span>
            <span className="font-mono">Salvador · BA</span>
          </div>
        </section>

        {/* Painel Direito: Formulário de Autenticação */}
        <section className="lg:col-span-6 p-6 sm:p-10 flex flex-col justify-center">
          <div className="w-full max-w-sm mx-auto space-y-6">
            {/* Identidade compacta visível apenas em telas < lg */}
            <div className="flex lg:hidden items-center gap-3 pb-2 border-b border-slate-800/80">
              <div className="w-10 h-10 rounded-xl bg-orange-500/15 border border-orange-500/35 flex items-center justify-center text-orange-400 shrink-0">
                <Wrench className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-white leading-tight truncate">
                  Tem de Tudo Auto Peças
                </p>
                <p className="text-xs text-slate-400 truncate">
                  Painel Administrativo ERP
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-400">
                <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {resetMode ? 'Recuperação de acesso' : 'Acesso restrito'}
                </span>
              </div>
              <h2 className="text-xl font-bold text-white tracking-tight">
                {resetMode ? 'Redefinir sua senha' : 'Entrar no sistema'}
              </h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                {resetMode
                  ? 'Informe o e-mail cadastrado para receber um link seguro de redefinição.'
                  : 'Use seu e-mail e senha (Gmail, Hotmail, Outlook ou corporativo) ou entre com sua conta Google autorizada.'}
              </p>
            </div>

            {authError && (
              <div
                role="alert"
                data-testid="auth-error-alert"
                className="rounded-xl bg-rose-950/70 border border-rose-500/40 px-4 py-3 text-xs text-rose-200 space-y-2.5"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className="w-4 h-4 text-rose-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span className="leading-relaxed">{authError}</span>
                </div>
                {isUnauthorizedDomainError && currentHostname && (
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-[#090D16]/80 border border-rose-500/30 px-2.5 py-2">
                    <span className="font-mono text-[11px] text-rose-100 truncate">
                      {currentHostname}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyCurrentDomain()}
                      className="shrink-0 inline-flex items-center gap-1 rounded-md bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 px-2 py-1 text-[11px] font-semibold text-rose-100 transition-colors cursor-pointer"
                    >
                      {copiedDomain ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-300" aria-hidden="true" />
                          <span>Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" aria-hidden="true" />
                          <span>Copiar domínio</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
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
                    className="w-full min-h-[44px] bg-[#090D16] border border-slate-800 hover:border-slate-700 focus:border-orange-500/80 focus:outline-none rounded-xl pl-10 pr-3.5 text-sm text-white placeholder:text-slate-500 transition-colors"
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
                        className="w-full min-h-[44px] bg-[#090D16] border border-slate-800 hover:border-slate-700 focus:border-orange-500/80 focus:outline-none rounded-xl pl-10 pr-11 text-sm text-white placeholder:text-slate-500 transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={
                          showPassword ? 'Ocultar senha' : 'Mostrar senha'
                        }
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
                      onChange={(e) =>
                        onChangeRememberDevice(e.target.checked)
                      }
                      className="mt-0.5 w-4 h-4 rounded border-slate-700 bg-[#090D16] accent-orange-500 cursor-pointer shrink-0"
                    />
                    <span>
                      <strong className="font-semibold text-slate-100">
                        Manter conectado neste aparelho
                      </strong>
                      <span className="block text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                        Desmarque em computadores compartilhados para pedir
                        login ao fechar o aplicativo.
                      </span>
                    </span>
                  </label>
                </>
              )}

              <button
                type="submit"
                data-testid={
                  resetMode ? 'send-reset-email-btn' : 'email-signin-btn'
                }
                disabled={authLoading}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-slate-950 font-bold text-sm transition-colors inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs shadow-orange-500/20"
              >
                {authLoading ? (
                  <Loader2
                    className="w-4 h-4 animate-spin"
                    aria-hidden="true"
                  />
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
                  className="w-full min-h-[40px] py-2 px-4 rounded-xl border border-slate-800 hover:bg-slate-800/50 text-slate-300 text-xs font-medium transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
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
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#090D16] hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 disabled:opacity-60 text-slate-100 font-semibold text-sm transition-colors inline-flex items-center justify-center gap-2.5 cursor-pointer"
                >
                  {authLoading ? (
                    <Loader2
                      className="w-4 h-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <LogIn
                      className="w-4 h-4 text-orange-400"
                      aria-hidden="true"
                    />
                  )}
                  <span>Entrar com Google</span>
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
