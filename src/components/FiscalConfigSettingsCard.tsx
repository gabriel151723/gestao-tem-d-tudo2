import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  DEFAULT_FISCAL_CONFIG,
  FISCAL_CRT_OPTIONS,
  FISCAL_MODE_LABELS,
  loadFiscalConfig,
  saveFiscalConfig,
  validateFiscalConfig,
  type FiscalConfig,
  type FiscalCrtCode,
  type FiscalOperationMode,
} from '../erp/fiscalConfigService';
import {
  consultDistDfeViaBackend,
  fetchFiscalServerStatus,
  type FiscalServerStatusResponse,
} from '../erp/fiscalApiClient';

export interface FiscalConfigSettingsCardProps {
  onConfigSaved?: (config: FiscalConfig) => void;
}

export const FiscalConfigSettingsCard: React.FC<
  FiscalConfigSettingsCardProps
> = ({ onConfigSaved }) => {
  const [draft, setDraft] = useState<FiscalConfig>(() => loadFiscalConfig());
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [serverStatus, setServerStatus] =
    useState<FiscalServerStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);
  const [isTestingDistDfe, setIsTestingDistDfe] = useState(false);

  const refreshServerStatus = async () => {
    setIsLoadingStatus(true);
    try {
      const status = await fetchFiscalServerStatus();
      setServerStatus(status);
    } catch {
      setServerStatus(null);
    } finally {
      setIsLoadingStatus(false);
    }
  };

  useEffect(() => {
    void refreshServerStatus();
  }, []);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const validation = validateFiscalConfig(draft);
    setFieldErrors(validation.errors);
    if (!validation.valid) {
      setFeedback({
        type: 'error',
        message:
          'Corrija os campos fiscais destacados antes de salvar a configuração.',
      });
      return;
    }
    const saved = saveFiscalConfig(draft);
    setDraft(saved);
    onConfigSaved?.(saved);
    setFeedback({
      type: 'success',
      message: `Parâmetros fiscais salvos com sucesso (${FISCAL_MODE_LABELS[saved.mode]}).`,
    });
  };

  const handleResetDefaults = () => {
    const reset = saveFiscalConfig({
      ...DEFAULT_FISCAL_CONFIG,
      updatedAt: new Date().toISOString(),
    });
    setDraft(reset);
    setFieldErrors({});
    onConfigSaved?.(reset);
    setFeedback({
      type: 'info',
      message:
        'Parâmetros restaurados para o padrão oficial da MANGUEIRAS AUTO PEÇAS E SERVIÇOS LTDA (Simulador Sandbox).',
    });
  };

  const handleTestDistDfe = async () => {
    setIsTestingDistDfe(true);
    setFeedback(null);
    try {
      const res = await consultDistDfeViaBackend(draft);
      setFeedback({
        type: 'success',
        message: `${res.message} (CNPJ ${res.cnpj} · NSU ${res.ultimoNsu} · ${res.documentos.length} documento(s)).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Não foi possível consultar DistDF-e no servidor.',
      });
    } finally {
      setIsTestingDistDfe(false);
    }
  };

  return (
    <section
      aria-labelledby="settings-fiscal-heading"
      data-testid="fiscal-config-settings-card"
      className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-5"
    >
      {/* Cabeçalho */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg border bg-emerald-500/15 border-emerald-500/40 text-emerald-400 flex items-center justify-center shrink-0">
            <FileCheck2 className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3
              id="settings-fiscal-heading"
              className="text-base font-bold text-white"
            >
              Parâmetros Fiscais &amp; Focus NFe (NF-e 55 · NFS-e Salvador · DistDF-e)
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Emitente padrão: <strong className="text-slate-200">{draft.razaoSocial}</strong>{' '}
              &middot; CNPJ <span className="font-mono text-slate-200">{draft.cnpj}</span> &middot;
              IE <span className="font-mono text-slate-200">{draft.inscricaoEstadual}</span> &middot;
              IM <span className="font-mono text-slate-200">{draft.inscricaoMunicipal}</span> (Salvador/BA).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleTestDistDfe()}
            disabled={isTestingDistDfe}
            data-testid="fiscal-test-distdfe-btn"
            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {isTestingDistDfe ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            )}
            <span>Consultar DistDF-e</span>
          </button>

          <button
            type="button"
            onClick={handleResetDefaults}
            data-testid="fiscal-reset-defaults-btn"
            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Padrão Empresa</span>
          </button>
        </div>
      </div>

      {/* Status de Segurança do Backend (Sem expor nenhum token no navegador) */}
      <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-xs">
          <Server className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold text-slate-200">
              Cofre de Credenciais Focus NFe (Exclusivo no Servidor)
            </p>
            <p className="text-slate-400">
              Tokens da API Focus NFe nunca são inseridos ou armazenados no navegador. Configure{' '}
              <code className="font-mono text-slate-200">FOCUS_NFE_TOKEN_HOMOLOGACAO</code> e{' '}
              <code className="font-mono text-slate-200">FOCUS_NFE_TOKEN_PRODUCAO</code> nas variáveis de ambiente do backend.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 text-[11px] font-mono">
          <span className="px-2.5 py-1 rounded border border-emerald-500/40 bg-emerald-950/50 text-emerald-300">
            Sandbox: ATIVO
          </span>
          <span
            className={`px-2.5 py-1 rounded border ${
              serverStatus?.homologacaoConfigured
                ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300'
                : 'border-amber-500/40 bg-amber-950/40 text-amber-300'
            }`}
          >
            Homolog.: {isLoadingStatus ? '...' : serverStatus?.homologacaoConfigured ? 'TOKEN OK' : 'AGUARDANDO ENV'}
          </span>
          <span
            className={`px-2.5 py-1 rounded border ${
              serverStatus?.producaoConfigured
                ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300'
                : 'border-slate-700 bg-slate-900 text-slate-400'
            }`}
          >
            Produção: {isLoadingStatus ? '...' : serverStatus?.producaoConfigured ? 'TOKEN OK' : 'AGUARDANDO ENV'}
          </span>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          data-testid="fiscal-config-feedback"
          className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-start justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-100'
              : feedback.type === 'error'
                ? 'bg-rose-950/60 border-rose-500/40 text-rose-100'
                : 'bg-sky-950/60 border-sky-500/40 text-sky-100'
          }`}
        >
          <div className="flex items-start gap-2">
            {feedback.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fechar aviso fiscal"
            className="text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-4">
        {/* Linha 1: Modo de Operação + CRT */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="fiscal-mode-select"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              Modo de Operação Fiscal
            </label>
            <select
              id="fiscal-mode-select"
              data-testid="fiscal-mode-select"
              value={draft.mode}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  mode: e.target.value as FiscalOperationMode,
                }))
              }
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
            >
              <option value="simulacao_sandbox">
                {FISCAL_MODE_LABELS.simulacao_sandbox}
              </option>
              <option value="homologacao">
                {FISCAL_MODE_LABELS.homologacao}
              </option>
              <option value="producao">
                {FISCAL_MODE_LABELS.producao}
              </option>
            </select>
            {draft.mode === 'producao' && (
              <p className="text-[11px] text-amber-300 mt-1 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Atenção: notas emitidas em Produção têm validade jurídica junto à SEFAZ-BA e Prefeitura de Salvador.
                </span>
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="fiscal-crt-select"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              CRT — Código de Regime Tributário
            </label>
            <select
              id="fiscal-crt-select"
              data-testid="fiscal-crt-select"
              value={draft.crt}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  crt: e.target.value as FiscalCrtCode,
                }))
              }
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
            >
              {FISCAL_CRT_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Linha 2: Numeração NF-e (Modelo 55) + CFOP / CSOSN */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label
              htmlFor="fiscal-nfe-series"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              Série NF-e
            </label>
            <input
              id="fiscal-nfe-series"
              type="text"
              value={draft.nfeSeries}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, nfeSeries: e.target.value }))
              }
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-orange-500"
            />
            {fieldErrors.nfeSeries && (
              <p className="text-[11px] text-rose-400 mt-1">{fieldErrors.nfeSeries}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="fiscal-next-nfe"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              Próximo Nº NF-e
            </label>
            <input
              id="fiscal-next-nfe"
              type="number"
              min={1}
              value={draft.nextNfeNumber}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  nextNfeNumber: Math.max(1, Number(e.target.value) || 1),
                }))
              }
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-orange-500"
            />
            {fieldErrors.nextNfeNumber && (
              <p className="text-[11px] text-rose-400 mt-1">
                {fieldErrors.nextNfeNumber}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="fiscal-cfop-internal"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              CFOP Estadual Padrão
            </label>
            <input
              id="fiscal-cfop-internal"
              type="text"
              maxLength={4}
              placeholder="5102"
              value={draft.defaultCfopInternal}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  defaultCfopInternal: e.target.value,
                }))
              }
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-orange-500"
            />
            {fieldErrors.defaultCfopInternal && (
              <p className="text-[11px] text-rose-400 mt-1">
                {fieldErrors.defaultCfopInternal}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="fiscal-cfop-st"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              CFOP Estadual ST
            </label>
            <input
              id="fiscal-cfop-st"
              type="text"
              maxLength={4}
              placeholder="5405"
              value={draft.defaultCfopSt}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  defaultCfopSt: e.target.value,
                }))
              }
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-orange-500"
            />
            {fieldErrors.defaultCfopSt && (
              <p className="text-[11px] text-rose-400 mt-1">
                {fieldErrors.defaultCfopSt}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="fiscal-csosn-default"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              CSOSN / CST Padrão
            </label>
            <input
              id="fiscal-csosn-default"
              type="text"
              maxLength={3}
              placeholder="102"
              value={draft.defaultCsosn}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  defaultCsosn: e.target.value,
                }))
              }
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-orange-500"
            />
            {fieldErrors.defaultCsosn && (
              <p className="text-[11px] text-rose-400 mt-1">
                {fieldErrors.defaultCsosn}
              </p>
            )}
          </div>
        </div>

        {/* Linha 3: Parâmetros NFS-e Salvador/BA */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div>
            <label
              htmlFor="fiscal-nfse-service-code"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              Cód. Serviço LC 116 (Salvador)
            </label>
            <input
              id="fiscal-nfse-service-code"
              type="text"
              placeholder="14.01"
              value={draft.nfseServiceCode}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  nfseServiceCode: e.target.value,
                }))
              }
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-orange-500"
            />
            {fieldErrors.nfseServiceCode && (
              <p className="text-[11px] text-rose-400 mt-1">
                {fieldErrors.nfseServiceCode}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="fiscal-nfse-iss-rate"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              Alíquota ISS Salvador (%)
            </label>
            <input
              id="fiscal-nfse-iss-rate"
              type="number"
              min={0}
              max={10}
              step={0.01}
              value={draft.nfseIssRate}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  nfseIssRate: Number(e.target.value) || 0,
                }))
              }
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-orange-500"
            />
            {fieldErrors.nfseIssRate && (
              <p className="text-[11px] text-rose-400 mt-1">
                {fieldErrors.nfseIssRate}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="fiscal-nfse-cnae"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              CNAE Principal (Oficina)
            </label>
            <input
              id="fiscal-nfse-cnae"
              type="text"
              value={draft.nfseCnae}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, nfseCnae: e.target.value }))
              }
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-orange-500"
            />
          </div>

          <div>
            <label
              htmlFor="fiscal-next-rps"
              className="block text-xs font-semibold text-slate-300 mb-1"
            >
              Próximo Nº RPS (NFS-e)
            </label>
            <input
              id="fiscal-next-rps"
              type="number"
              min={1}
              value={draft.nextRpsNumber}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  nextRpsNumber: Math.max(1, Number(e.target.value) || 1),
                }))
              }
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-orange-500"
            />
          </div>
        </div>

        {/* Linha 4: Texto Padrão de Informações Complementares */}
        <div>
          <label
            htmlFor="fiscal-additional-info"
            className="block text-xs font-semibold text-slate-300 mb-1"
          >
            Texto Padrão de Informações Complementares (NF-e e NFS-e)
          </label>
          <textarea
            id="fiscal-additional-info"
            rows={2}
            value={draft.defaultAdditionalInfo}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                defaultAdditionalInfo: e.target.value,
              }))
            }
            className="w-full px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
          <span className="text-[11px] text-slate-400 inline-flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>
              Visível apenas para Proprietário e Gerente. Emissões bloqueiam automaticamente itens sem NCM ou cliente sem CPF/CNPJ.
            </span>
          </span>

          <button
            type="submit"
            data-testid="save-fiscal-config-btn"
            className="min-h-[38px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Salvar Parâmetros Fiscais</span>
          </button>
        </div>
      </form>
    </section>
  );
};
