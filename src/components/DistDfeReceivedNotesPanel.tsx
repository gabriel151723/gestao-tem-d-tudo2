import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileCode2,
  Loader2,
  PackagePlus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { formatCurrencyBRL } from '../erp/erpLogic';
import {
  FISCAL_MODE_LABELS,
  loadFiscalConfig,
  onlyDigits,
  type FiscalConfig,
} from '../erp/fiscalConfigService';
import {
  fetchReceivedNfeXmlTextViaBackend,
  loadCachedDistDfeState,
  manifestReceivedNfeViaBackend,
  saveCachedDistDfeState,
  syncDistDfeViaBackend,
  type CachedDistDfeState,
  type DistDfeManifestType,
  type DistDfeReceivedDocument,
} from '../erp/fiscalApiClient';
import {
  formatNfeAccessKey,
  triggerBinaryDownload,
  type PurchaseInvoiceRecord,
} from '../erp/nfeXmlImporter';

export interface DistDfeReceivedNotesPanelProps {
  purchaseInvoices: PurchaseInvoiceRecord[];
  onLoadXmlForImport: (xmlText: string, filename: string) => void;
}

type ReceivedFilterMode = 'all' | 'pending_entry' | 'already_imported';

const MANIFEST_LABELS: Record<string, { label: string; className: string }> = {
  ciencia: {
    label: 'Ciência Registrada',
    className: 'bg-sky-500/15 border-sky-500/40 text-sky-300',
  },
  confirmacao: {
    label: 'Operação Confirmada',
    className: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
  },
  desconhecimento: {
    label: 'Desconhecimento',
    className: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
  },
  nao_realizada: {
    label: 'Não Realizada',
    className: 'bg-rose-500/15 border-rose-500/40 text-rose-300',
  },
};

function formatDateTimeBr(rawIso?: string): string {
  if (!rawIso) return '—';
  const d = new Date(rawIso);
  if (Number.isNaN(d.getTime())) {
    const m = rawIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : rawIso;
  }
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatCnpjDisplay(rawDigits?: string): string {
  const d = onlyDigits(rawDigits);
  if (d.length === 14) {
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  }
  if (d.length === 11) {
    return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  }
  return rawDigits || '—';
}

export const DistDfeReceivedNotesPanel: React.FC<
  DistDfeReceivedNotesPanelProps
> = ({ purchaseInvoices, onLoadXmlForImport }) => {
  const [config, setConfig] = useState<FiscalConfig>(() => loadFiscalConfig());
  const [cacheState, setCacheState] = useState<CachedDistDfeState | null>(() => {
    const cfg = loadFiscalConfig();
    return loadCachedDistDfeState(cfg.mode, cfg.cnpj);
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<ReceivedFilterMode>('all');
  const [isSyncing, setIsSyncing] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [banner, setBanner] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  // Atualiza configuração fiscal e contador da trava de 65 minutos
  useEffect(() => {
    const latest = loadFiscalConfig();
    setConfig(latest);
    setCacheState(loadCachedDistDfeState(latest.mode, latest.cnpj));
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => setNowTick(Date.now()), 15_000);
    return () => window.clearInterval(interval);
  }, []);

  const importedKeysSet = useMemo(() => {
    const set = new Set<string>();
    for (const inv of purchaseInvoices) {
      const clean = onlyDigits(inv.accessKey);
      if (clean.length === 44) set.add(clean);
    }
    return set;
  }, [purchaseInvoices]);

  const cooldownRemainingMinutes = useMemo(() => {
    if (!cacheState?.nextAllowedAt) return 0;
    const nextMs = Date.parse(cacheState.nextAllowedAt);
    if (!Number.isFinite(nextMs) || nextMs <= nowTick) return 0;
    return Math.ceil((nextMs - nowTick) / 60_000);
  }, [cacheState?.nextAllowedAt, nowTick]);

  const documents = cacheState?.documentos || [];

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D+/g, '');
    return documents.filter((doc) => {
      const isImported = importedKeysSet.has(onlyDigits(doc.chaveNfe));
      if (filterMode === 'pending_entry' && isImported) return false;
      if (filterMode === 'already_imported' && !isImported) return false;
      if (!q) return true;
      return (
        doc.nomeEmitente.toLowerCase().includes(q) ||
        (doc.numero || '').toLowerCase().includes(q) ||
        (qDigits.length >= 3 &&
          (doc.cnpjEmitente.includes(qDigits) ||
            doc.chaveNfe.includes(qDigits)))
      );
    });
  }, [documents, importedKeysSet, filterMode, searchQuery]);

  const summary = useMemo(() => {
    let pendingCount = 0;
    let importedCount = 0;
    let totalValue = 0;
    for (const doc of filteredDocuments) {
      totalValue += doc.valorTotal || 0;
      if (importedKeysSet.has(onlyDigits(doc.chaveNfe))) {
        importedCount += 1;
      } else {
        pendingCount += 1;
      }
    }
    return { pendingCount, importedCount, totalValue };
  }, [filteredDocuments, importedKeysSet]);

  const handleSyncNow = async () => {
    const freshConfig = loadFiscalConfig();
    setConfig(freshConfig);
    setIsSyncing(true);
    setBanner(null);
    try {
      const res = await syncDistDfeViaBackend(freshConfig);
      const updatedCache = loadCachedDistDfeState(
        freshConfig.mode,
        freshConfig.cnpj
      );
      setCacheState(updatedCache);
      setNowTick(Date.now());
      setBanner({
        type: res.documentos.length > 0 ? 'success' : 'info',
        message: res.message,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Não foi possível sincronizar as NF-es recebidas na SEFAZ.',
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleManifest = async (
    doc: DistDfeReceivedDocument,
    tipo: DistDfeManifestType
  ) => {
    const key = `${doc.chaveNfe}:${tipo}`;
    setBusyKey(key);
    setBanner(null);
    try {
      const result = await manifestReceivedNfeViaBackend({
        mode: config.mode,
        chaveNfe: doc.chaveNfe,
        tipo,
      });

      const updatedDocs = documents.map((item) =>
        item.chaveNfe === doc.chaveNfe
          ? {
              ...item,
              manifestacao: tipo,
              nfeCompleta:
                tipo === 'ciencia' || tipo === 'confirmacao'
                  ? true
                  : item.nfeCompleta,
            }
          : item
      );
      const saved = saveCachedDistDfeState(config.mode, config.cnpj, {
        mode: config.mode,
        cnpj: onlyDigits(config.cnpj),
        ultimoNsu: cacheState?.ultimoNsu || '0',
        syncedAt: cacheState?.syncedAt,
        nextAllowedAt: cacheState?.nextAllowedAt,
        documentos: updatedDocs,
      });
      setCacheState(saved);

      setBanner({
        type: 'success',
        message: `${result.mensagemSefaz}${result.protocolo ? ` (Protocolo ${result.protocolo})` : ''}. Agora você já pode carregar o XML para entrada no estoque.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Falha ao enviar manifestação do destinatário.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleLoadIntoStockImport = async (doc: DistDfeReceivedDocument) => {
    const key = `${doc.chaveNfe}:import`;
    setBusyKey(key);
    setBanner(null);
    try {
      const xmlText = await fetchReceivedNfeXmlTextViaBackend({
        mode: config.mode,
        chaveNfe: doc.chaveNfe,
      });
      const filename = `NFe_${doc.numero || doc.chaveNfe.slice(25, 34)}_${doc.chaveNfe}.xml`;
      onLoadXmlForImport(xmlText, filename);
    } catch (err) {
      setBanner({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar o XML completo desta NF-e.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadXml = async (doc: DistDfeReceivedDocument) => {
    const key = `${doc.chaveNfe}:download`;
    setBusyKey(key);
    setBanner(null);
    try {
      const xmlText = await fetchReceivedNfeXmlTextViaBackend({
        mode: config.mode,
        chaveNfe: doc.chaveNfe,
      });
      const encoder = new TextEncoder();
      triggerBinaryDownload(
        encoder.encode(xmlText),
        `NFe_${doc.numero || doc.chaveNfe.slice(25, 34)}_${doc.chaveNfe}.xml`,
        'application/xml;charset=utf-8'
      );
      setBanner({
        type: 'success',
        message: `XML da NF-e ${doc.numero || doc.chaveNfe} baixado com sucesso.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Não foi possível baixar o XML desta NF-e.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4" data-testid="distdfe-received-notes-panel">
      {/* Cabeçalho e controle de sincronização DistDF-e */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-bold text-white">
                NF-es Emitidas Contra o Seu CNPJ (DistDF-e · Focus NFe)
              </h4>
              <span
                className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                  config.mode === 'producao'
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : config.mode === 'homologacao'
                      ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                      : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                }`}
              >
                {FISCAL_MODE_LABELS[config.mode]}
              </span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Consulte notas emitidas por fornecedores para o CNPJ{' '}
              <span className="font-mono text-slate-200">{config.cnpj}</span>,
              registre a Manifestação do Destinatário e puxe o XML direto para a
              conferência de entrada no estoque.
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400 pt-0.5">
              <span>
                Última sincronização:{' '}
                <strong className="font-mono text-slate-200">
                  {formatDateTimeBr(cacheState?.syncedAt)}
                </strong>
              </span>
              {cacheState?.ultimoNsu && cacheState.ultimoNsu !== '0' && (
                <span>
                  Versão/NSU:{' '}
                  <strong className="font-mono text-slate-200">
                    {cacheState.ultimoNsu}
                  </strong>
                </span>
              )}
              {cooldownRemainingMinutes > 0 && (
                <span className="text-amber-300 inline-flex items-center gap-1 font-medium">
                  <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Trava SEFAZ anti-656 ativa: aguarde {cooldownRemainingMinutes}{' '}
                  min para nova busca
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="distdfe-sync-btn"
              disabled={isSyncing || cooldownRemainingMinutes > 0}
              onClick={() => void handleSyncNow()}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-bold text-xs inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              {isSyncing ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>
                {isSyncing
                  ? 'Consultando SEFAZ...'
                  : cooldownRemainingMinutes > 0
                    ? `Aguarde ${cooldownRemainingMinutes} min (SEFAZ)`
                    : 'Sincronizar NF-es da SEFAZ'}
              </span>
            </button>
          </div>
        </div>

        {/* Aviso contextual sobre ambiente Homologação vs Produção */}
        {config.mode !== 'producao' && (
          <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3.5 py-2.5 text-xs text-slate-300 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {config.mode === 'homologacao'
                ? 'Você está em Homologação: notas reais de fornecedores só aparecem quando o ERP estiver em Produção (com o token de Produção e DistDF-e ativo na Focus NFe). Em Homologação, apenas notas de teste emitidas contra seu CNPJ aparecem aqui.'
                : 'Você está no Simulador Local (Sandbox). Para consultar NF-es emitidas contra seu CNPJ na SEFAZ, altere o Modo de Operação Fiscal em Configurações.'}
            </span>
          </div>
        )}

        {banner && (
          <div
            role={banner.type === 'error' ? 'alert' : 'status'}
            data-testid="distdfe-panel-feedback"
            className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-start justify-between gap-2 ${
              banner.type === 'success'
                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-100'
                : banner.type === 'error'
                  ? 'bg-rose-950/60 border-rose-500/40 text-rose-100'
                  : 'bg-sky-950/60 border-sky-500/40 text-sky-100'
            }`}
          >
            <div className="flex items-start gap-2">
              {banner.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span>{banner.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Fechar aviso"
              className="text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* Filtros + Resumo */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por fornecedor, CNPJ, nº da NF ou chave..."
            className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 focus:border-orange-500 text-xs text-white placeholder-slate-500 outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="Filtrar NF-es recebidas"
            value={filterMode}
            onChange={(e) =>
              setFilterMode(e.target.value as ReceivedFilterMode)
            }
            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-700 text-xs text-slate-200 outline-none focus:border-orange-500"
          >
            <option value="all">Todas ({documents.length})</option>
            <option value="pending_entry">Pendentes de Entrada</option>
            <option value="already_imported">Já Lançadas no Estoque</option>
          </select>

          <div className="px-3 py-1.5 rounded-lg bg-[#0B0F17] border border-slate-800 font-mono text-[11px] text-slate-300 tabular-nums">
            {filteredDocuments.length} nota(s) ·{' '}
            <strong className="text-emerald-400">
              {formatCurrencyBRL(summary.totalValue)}
            </strong>
          </div>
        </div>
      </div>

      {/* Lista de NF-es Recebidas */}
      {filteredDocuments.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-8 text-center space-y-2">
          <div className="w-11 h-11 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center mx-auto text-slate-400">
            <FileCode2 className="w-5 h-5" aria-hidden="true" />
          </div>
          <p className="text-sm font-semibold text-white">
            {documents.length === 0
              ? 'Nenhuma NF-e recebida sincronizada ainda neste ambiente'
              : 'Nenhuma NF-e corresponde ao filtro informado'}
          </p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            {documents.length === 0
              ? 'Clique em "Sincronizar NF-es da SEFAZ" acima para consultar as notas emitidas contra o seu CNPJ. A consulta respeita o intervalo obrigatório de 65 minutos da SEFAZ (prevenção Rejeição 656).'
              : 'Ajuste o termo de busca ou o filtro de situação para visualizar as notas sincronizadas.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredDocuments.map((doc) => {
            const isImported = importedKeysSet.has(onlyDigits(doc.chaveNfe));
            const manifestBadge = doc.manifestacao
              ? MANIFEST_LABELS[doc.manifestacao.toLowerCase()] || {
                  label: doc.manifestacao,
                  className: 'bg-slate-800 border-slate-700 text-slate-300',
                }
              : null;
            const isCanceled = doc.situacao === 'cancelada' || doc.situacao === 'denegada';

            return (
              <div
                key={doc.chaveNfe}
                data-testid={`distdfe-note-row-${doc.chaveNfe}`}
                className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3"
              >
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-bold text-white">
                        <Building2 className="w-4 h-4 text-orange-400 shrink-0" aria-hidden="true" />
                        <span className="truncate">{doc.nomeEmitente}</span>
                      </span>
                      {doc.numero && (
                        <span className="font-mono text-xs text-slate-300 tabular-nums">
                          NF-e nº {doc.numero}
                          {doc.serie ? ` · Série ${doc.serie}` : ''}
                        </span>
                      )}
                      {isImported ? (
                        <span className="px-2 py-0.5 rounded border text-[11px] font-semibold bg-emerald-500/15 border-emerald-500/40 text-emerald-300">
                          Já lançada no estoque
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded border text-[11px] font-semibold bg-orange-500/15 border-orange-500/40 text-orange-300">
                          Pendente de entrada
                        </span>
                      )}
                      {isCanceled && (
                        <span className="px-2 py-0.5 rounded border text-[11px] font-semibold bg-rose-500/15 border-rose-500/40 text-rose-300 uppercase">
                          {doc.situacao}
                        </span>
                      )}
                      {manifestBadge && (
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${manifestBadge.className}`}
                        >
                          {manifestBadge.label}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                      <span className="font-mono tabular-nums">
                        CNPJ: {formatCnpjDisplay(doc.cnpjEmitente)}
                      </span>
                      <span>&middot;</span>
                      <span className="font-mono tabular-nums">
                        Emissão: {formatDateTimeBr(doc.dataEmissao)}
                      </span>
                      <span>&middot;</span>
                      <span>
                        {doc.nfeCompleta
                          ? 'XML completo disponível'
                          : 'Resumo SEFAZ (faça Ciência p/ liberar XML)'}
                      </span>
                    </div>

                    <p className="text-[11px] font-mono text-slate-500 break-all tabular-nums">
                      Chave: {formatNfeAccessKey(doc.chaveNfe)}
                    </p>
                  </div>

                  <div className="text-left md:text-right shrink-0">
                    <div className="text-[11px] text-slate-400">Valor da NF-e</div>
                    <div className="text-base font-bold font-mono text-white tabular-nums">
                      {formatCurrencyBRL(doc.valorTotal)}
                    </div>
                  </div>
                </div>

                {/* Ações por nota */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80">
                  {!isCanceled && !isImported && (
                    <button
                      type="button"
                      data-testid={`distdfe-import-btn-${doc.chaveNfe}`}
                      disabled={busyKey !== null}
                      onClick={() => void handleLoadIntoStockImport(doc)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {busyKey === `${doc.chaveNfe}:import` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <PackagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>Carregar p/ Entrada no Estoque</span>
                    </button>
                  )}

                  {!isCanceled && !doc.manifestacao && (
                    <button
                      type="button"
                      data-testid={`distdfe-ciencia-btn-${doc.chaveNfe}`}
                      disabled={busyKey !== null}
                      onClick={() => void handleManifest(doc, 'ciencia')}
                      className="px-3 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-sky-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {busyKey === `${doc.chaveNfe}:ciencia` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>Dar Ciência (Liberar XML)</span>
                    </button>
                  )}

                  {!isCanceled && doc.manifestacao !== 'confirmacao' && (
                    <button
                      type="button"
                      data-testid={`distdfe-confirm-btn-${doc.chaveNfe}`}
                      disabled={busyKey !== null}
                      onClick={() => void handleManifest(doc, 'confirmacao')}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {busyKey === `${doc.chaveNfe}:confirmacao` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                      )}
                      <span>Confirmar Operação</span>
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid={`distdfe-download-xml-btn-${doc.chaveNfe}`}
                    disabled={busyKey !== null}
                    onClick={() => void handleDownloadXml(doc)}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {busyKey === `${doc.chaveNfe}:download` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="w-3.5 h-3.5 text-orange-400" aria-hidden="true" />
                    )}
                    <span>Baixar XML</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
