import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  createInMemoryRateLimiter,
  createPncpAuthMiddleware,
  createPncpRateLimitMiddleware,
  validatePncpPathParams,
  validatePncpSearchQuery,
} from './src/server/pncpSecurity';
import {
  buildFocusNfeServerRequestConfig,
  createSandboxEmissionStore,
  getFocusNfeServerTokenStatus,
  isValidFiscalRef,
  validateAndBuildNfePayload,
  validateAndBuildNfsePayload,
  type FiscalEmissionResult,
  type FiscalEmissionStatus,
  type NfeEmissionInput,
  type NfseEmissionInput,
} from './src/erp/focusNfeEngine';
import { onlyDigits, type FiscalOperationMode } from './src/erp/fiscalConfigService';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function resolveFirebaseProjectId(): string {
  const fromEnv = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    ''
  ).trim();
  if (fromEnv) return fromEnv;

  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
        projectId?: unknown;
      };
      if (typeof parsed.projectId === 'string' && parsed.projectId.trim()) {
        return parsed.projectId.trim();
      }
    }
  } catch {
    // Fallback abaixo
  }
  return '';
}

function resolveFirestoreDatabaseId(): string {
  const fromEnv = (
    process.env.FIREBASE_DATABASE_ID ||
    process.env.VITE_FIREBASE_DATABASE_ID ||
    ''
  ).trim();
  if (fromEnv) return fromEnv;

  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
        firestoreDatabaseId?: unknown;
      };
      if (
        typeof parsed.firestoreDatabaseId === 'string' &&
        parsed.firestoreDatabaseId.trim()
      ) {
        return parsed.firestoreDatabaseId.trim();
      }
    }
  } catch {
    // Fallback abaixo
  }
  return '(default)';
}

interface CacheEntry {
  expiresAt: number;
  payload: unknown;
}

const pncpCache = new Map<string, CacheEntry>();

function getCached(key: string): unknown | null {
  const entry = pncpCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    pncpCache.delete(key);
    return null;
  }
  return entry.payload;
}

function setCached(key: string, payload: unknown, ttlMs: number): void {
  if (pncpCache.size > 120) {
    const firstKey = pncpCache.keys().next().value;
    if (firstKey) pncpCache.delete(firstKey);
  }
  pncpCache.set(key, {
    expiresAt: Date.now() + ttlMs,
    payload,
  });
}

function formatYmdCompact(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function mapModalityToPncpCodes(modality: string): number[] {
  switch (modality) {
    case 'pregao_eletronico':
      return [6];
    case 'dispensa_eletronica':
      return [8];
    case 'inexigibilidade':
      return [9];
    case 'ata_registro_precos':
      return [6, 4];
    case 'cotacao_direta':
      return [8];
    default:
      // Por padrão, busca Pregão Eletrônico (6) e Dispensa Eletrônica (8) — as modalidades mais relevantes para autopeças
      return [6, 8];
  }
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 18000
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'TemDeTudoAutoPecasERP/2.1 (+https://pncp.gov.br)',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const firebaseProjectId = resolveFirebaseProjectId();
  const firestoreDatabaseId = resolveFirestoreDatabaseId();
  const pncpAuthMiddleware = createPncpAuthMiddleware({
    projectId: firebaseProjectId,
    firestoreDatabaseId,
  });
  const pncpPreAuthIpLimiter = createInMemoryRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
  });
  const pncpPerUserLimiter = createInMemoryRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
  });

  // Proteção obrigatória em todas as rotas /api/pncp/*:
  // 1) Rate limit inicial por IP (mitigação de flood anônimo)
  // 2) Verificação criptográfica de Firebase ID Token (RS256 + email_verified)
  // 3) Rate limit dedicado por UID autenticado
  app.use(
    '/api/pncp',
    createPncpRateLimitMiddleware(pncpPreAuthIpLimiter),
    pncpAuthMiddleware,
    createPncpRateLimitMiddleware(pncpPerUserLimiter)
  );

  // Proxy autenticado e validado para a API oficial de busca do PNCP
  app.get('/api/pncp/search', async (req, res) => {
    try {
      const validation = validatePncpSearchQuery({
        uf: req.query.uf,
        modality: req.query.modality,
      });

      if (!validation.ok) {
        return res.status(400).json({ error: validation.error });
      }

      const { uf: cleanUf, modality: rawModality } = validation.value;

      const cacheKey = `search:${cleanUf}:${rawModality}`;
      const cached = getCached(cacheKey);
      if (cached) {
        return res.json(cached);
      }

      const now = new Date();
      const futureDate = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000);
      const dataFinal = formatYmdCompact(futureDate);
      const ufParam =
        cleanUf && cleanUf !== 'ALL' ? `&uf=${encodeURIComponent(cleanUf)}` : '';
      const modalityCodes = mapModalityToPncpCodes(rawModality);

      const results = await Promise.allSettled(
        modalityCodes.map((code) => {
          const url = `https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?dataFinal=${dataFinal}&codigoModalidadeContratacao=${code}${ufParam}&pagina=1&tamanhoPagina=50`;
          return fetchJsonWithTimeout(url, 22000);
        })
      );

      const mergedItems: unknown[] = [];
      const seenKeys = new Set<string>();
      let anySuccess = false;

      for (const result of results) {
        if (result.status !== 'fulfilled') continue;
        anySuccess = true;
        const val = result.value;
        const list =
          Array.isArray(val)
            ? val
            : val && typeof val === 'object' && Array.isArray((val as { data?: unknown }).data)
              ? ((val as { data: unknown[] }).data)
              : [];

        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const dedupKey = String(
            rec.numeroControlePNCP ||
              `${(rec.orgaoEntidade as Record<string, unknown> | undefined)?.cnpj || ''}-${rec.anoCompra || ''}-${rec.sequencialCompra || ''}`
          );
          if (dedupKey && !seenKeys.has(dedupKey)) {
            seenKeys.add(dedupKey);
            mergedItems.push(item);
          }
        }
      }

      if (!anySuccess) {
        return res.status(502).json({
          error: 'Os servidores oficiais do PNCP não responderam no tempo limite.',
        });
      }

      const payload = {
        source: 'pncp-proxy',
        uf: cleanUf,
        modality: rawModality,
        fetchedAt: new Date().toISOString(),
        data: mergedItems,
      };
      setCached(cacheKey, payload, 5 * 60 * 1000);
      return res.json(payload);
    } catch (error) {
      return res.status(500).json({
        error: 'Erro interno ao consultar o PNCP.',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // Proxy autenticado e validado para itens de um edital no PNCP
  app.get('/api/pncp/items/:cnpj/:ano/:sequencial', async (req, res) => {
    const valid = validatePncpPathParams(
      req.params.cnpj,
      req.params.ano,
      req.params.sequencial
    );
    if (!valid) {
      return res.status(400).json({ error: 'Identificador PNCP inválido.' });
    }

    const cacheKey = `items:${valid.cnpj}:${valid.ano}:${valid.sequencial}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const urls = [
      `https://pncp.gov.br/api/pncp/v1/orgaos/${valid.cnpj}/compras/${valid.ano}/${valid.sequencial}/itens?pagina=1&tamanhoPagina=100`,
      `https://pncp.gov.br/api/consulta/v1/orgaos/${valid.cnpj}/compras/${valid.ano}/${valid.sequencial}/itens?pagina=1&tamanhoPagina=100`,
    ];

    for (const url of urls) {
      try {
        const data = await fetchJsonWithTimeout(url, 15000);
        const items = Array.isArray(data)
          ? data
          : data && typeof data === 'object' && Array.isArray((data as { data?: unknown }).data)
            ? (data as { data: unknown[] }).data
            : [];
        const payload = { items };
        setCached(cacheKey, payload, 10 * 60 * 1000);
        return res.json(payload);
      } catch {
        // tenta URL alternativa
      }
    }

    return res.status(502).json({
      error: 'Não foi possível carregar os itens do edital no PNCP.',
    });
  });

  // Proxy autenticado e validado para cabeçalho de um edital no PNCP
  app.get('/api/pncp/header/:cnpj/:ano/:sequencial', async (req, res) => {
    const valid = validatePncpPathParams(
      req.params.cnpj,
      req.params.ano,
      req.params.sequencial
    );
    if (!valid) {
      return res.status(400).json({ error: 'Identificador PNCP inválido.' });
    }

    const cacheKey = `header:${valid.cnpj}:${valid.ano}:${valid.sequencial}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    try {
      const data = await fetchJsonWithTimeout(
        `https://pncp.gov.br/api/consulta/v1/orgaos/${valid.cnpj}/compras/${valid.ano}/${valid.sequencial}`,
        25000
      );
      setCached(cacheKey, data, 10 * 60 * 1000);
      return res.json(data);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const status = msg.includes('404') ? 404 : 502;
      return res.status(status).json({
        error: 'Não foi possível consultar o cabeçalho do edital no PNCP.',
        detail: msg,
      });
    }
  });

  // =========================================================================
  // MÓDULO FISCAL (FOCUS NFE v2 + SIMULADOR LOCAL SANDBOX + DISTDF-E)
  // Regra de segurança obrigatória: tokens Focus NFe nunca saem do servidor.
  // =========================================================================
  const fiscalSandboxStore = createSandboxEmissionStore();
  const fiscalPreAuthIpLimiter = createInMemoryRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
  });
  const fiscalPerUserLimiter = createInMemoryRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
  });

  app.use(
    '/api/fiscal',
    express.json({ limit: '512kb' }),
    createPncpRateLimitMiddleware(fiscalPreAuthIpLimiter),
    pncpAuthMiddleware,
    createPncpRateLimitMiddleware(fiscalPerUserLimiter)
  );

  function normalizeFocusRemoteStatus(rawStatus: unknown): FiscalEmissionStatus {
    const s = String(rawStatus || '').toLowerCase();
    if (s === 'autorizado') return 'autorizado';
    if (s === 'cancelado') return 'cancelado';
    if (s === 'processando_autorizacao') return 'processando_autorizacao';
    if (s === 'erro_autorizacao') return 'erro_autorizacao';
    return 'rejeitado';
  }

  async function callFocusNfeApi(params: {
    url: string;
    method: 'GET' | 'POST';
    authHeader: string;
    body?: unknown;
    timeoutMs?: number;
  }): Promise<{ httpStatus: number; data: Record<string, unknown> }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 25000);
    try {
      const response = await fetch(params.url, {
        method: params.method,
        headers: {
          Authorization: params.authHeader,
          Accept: 'application/json',
          ...(params.body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(params.body ? { body: JSON.stringify(params.body) } : {}),
        signal: controller.signal,
      });
      const text = await response.text();
      let parsed: Record<string, unknown> = {};
      try {
        const json = JSON.parse(text);
        parsed = json && typeof json === 'object' ? (json as Record<string, unknown>) : { raw: text };
      } catch {
        parsed = { mensagem: text || `HTTP ${response.status}` };
      }
      return { httpStatus: response.status, data: parsed };
    } finally {
      clearTimeout(timer);
    }
  }

  // Status seguro das credenciais no backend (retorna apenas booleanos, nunca os tokens)
  app.get('/api/fiscal/status', (_req, res) => {
    const tokenStatus = getFocusNfeServerTokenStatus(process.env);
    return res.json({
      ok: true,
      sandboxAvailable: true,
      ...tokenStatus,
    });
  });

  // Emissão de NF-e modelo 55 (Peças / Mercadorias)
  app.post('/api/fiscal/nfe/emitir', async (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as NfeEmissionInput;
      const validation = validateAndBuildNfePayload(body);

      if (!validation.ok) {
        const rejected: FiscalEmissionResult = {
          ok: false,
          ref: validation.ref,
          kind: 'nfe',
          mode: body.fiscalConfig?.mode || 'simulacao_sandbox',
          status: 'rejeitado',
          statusSefaz: '422',
          mensagemSefaz: validation.errors.map((e) => e.message).join(' '),
          numero: '',
          serie: '',
          dataEmissao: new Date().toISOString(),
          valorTotal: 0,
          rejectionReasons: validation.errors,
        };
        return res.status(422).json(rejected);
      }

      const { ref, config, payload } = validation;

      if (config.mode === 'simulacao_sandbox') {
        const simulated = fiscalSandboxStore.emitNfe({
          ...body,
          ref,
          fiscalConfig: config,
        });
        return res.status(simulated.ok ? 200 : 422).json(simulated);
      }

      const reqCfg = buildFocusNfeServerRequestConfig({
        mode: config.mode,
        endpointPath: `/v2/nfe?ref=${encodeURIComponent(ref)}`,
        env: process.env,
      });

      if (!reqCfg.ok) {
        return res.status(503).json({
          ok: false,
          ref,
          kind: 'nfe',
          mode: config.mode,
          status: 'erro_autorizacao',
          statusSefaz: '503',
          mensagemSefaz: reqCfg.error,
          numero: payload.numero,
          serie: payload.serie,
          dataEmissao: payload.data_emissao,
          valorTotal: payload.valor_total,
          payloadEnviado: payload,
        } satisfies FiscalEmissionResult);
      }

      const remote = await callFocusNfeApi({
        url: reqCfg.url,
        method: 'POST',
        authHeader: reqCfg.authHeader,
        body: payload,
      });

      const status = normalizeFocusRemoteStatus(remote.data.status);
      const result: FiscalEmissionResult = {
        ok: remote.httpStatus >= 200 && remote.httpStatus < 300 && status !== 'erro_autorizacao' && status !== 'rejeitado',
        ref,
        kind: 'nfe',
        mode: config.mode,
        status,
        statusSefaz: String(remote.data.status_sefaz || remote.httpStatus),
        mensagemSefaz: String(
          remote.data.mensagem_sefaz ||
            remote.data.mensagem ||
            (remote.httpStatus >= 200 && remote.httpStatus < 300
              ? 'NF-e enviada à Focus NFe e aguardando retorno SEFAZ.'
              : 'Rejeição ou erro retornado pela Focus NFe.')
        ),
        numero: String(remote.data.numero || payload.numero),
        serie: String(remote.data.serie || payload.serie),
        chaveAcesso:
          typeof remote.data.chave_nfe === 'string' ? remote.data.chave_nfe : undefined,
        protocolo:
          typeof remote.data.protocolo === 'string' ? remote.data.protocolo : undefined,
        dataEmissao: payload.data_emissao,
        valorTotal: payload.valor_total,
        xmlUrl:
          typeof remote.data.caminho_xml_nota_fiscal === 'string'
            ? remote.data.caminho_xml_nota_fiscal
            : undefined,
        danfeUrl:
          typeof remote.data.caminho_danfe === 'string'
            ? remote.data.caminho_danfe
            : undefined,
        payloadEnviado: payload,
      };
      return res.status(remote.httpStatus >= 400 ? 422 : 200).json(result);
    } catch (error) {
      return res.status(502).json({
        error: 'Erro ao processar emissão de NF-e no servidor.',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // Emissão de NFS-e Salvador/BA (Serviços de Oficina / OS)
  app.post('/api/fiscal/nfse/emitir', async (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as NfseEmissionInput;
      const validation = validateAndBuildNfsePayload(body);

      if (!validation.ok) {
        const rejected: FiscalEmissionResult = {
          ok: false,
          ref: validation.ref,
          kind: 'nfse',
          mode: body.fiscalConfig?.mode || 'simulacao_sandbox',
          status: 'rejeitado',
          statusSefaz: '422',
          mensagemSefaz: validation.errors.map((e) => e.message).join(' '),
          numero: '',
          serie: '',
          dataEmissao: new Date().toISOString(),
          valorTotal: 0,
          rejectionReasons: validation.errors,
        };
        return res.status(422).json(rejected);
      }

      const { ref, config, payload } = validation;

      if (config.mode === 'simulacao_sandbox') {
        const simulated = fiscalSandboxStore.emitNfse({
          ...body,
          ref,
          fiscalConfig: config,
        });
        return res.status(simulated.ok ? 200 : 422).json(simulated);
      }

      const reqCfg = buildFocusNfeServerRequestConfig({
        mode: config.mode,
        endpointPath: `/v2/nfse?ref=${encodeURIComponent(ref)}`,
        env: process.env,
      });

      if (!reqCfg.ok) {
        return res.status(503).json({
          ok: false,
          ref,
          kind: 'nfse',
          mode: config.mode,
          status: 'erro_autorizacao',
          statusSefaz: '503',
          mensagemSefaz: reqCfg.error,
          numero: String(config.nextRpsNumber),
          serie: config.nfseSeriesRps,
          dataEmissao: payload.data_emissao,
          valorTotal: payload.servico.valor_servicos,
          payloadEnviado: payload,
        } satisfies FiscalEmissionResult);
      }

      const remote = await callFocusNfeApi({
        url: reqCfg.url,
        method: 'POST',
        authHeader: reqCfg.authHeader,
        body: payload,
      });

      const status = normalizeFocusRemoteStatus(remote.data.status);
      const result: FiscalEmissionResult = {
        ok: remote.httpStatus >= 200 && remote.httpStatus < 300 && status !== 'erro_autorizacao' && status !== 'rejeitado',
        ref,
        kind: 'nfse',
        mode: config.mode,
        status,
        statusSefaz: String(remote.data.codigo || remote.httpStatus),
        mensagemSefaz: String(
          remote.data.mensagem ||
            (remote.httpStatus >= 200 && remote.httpStatus < 300
              ? 'RPS enviado à Prefeitura de Salvador via Focus NFe.'
              : 'Rejeição retornada pela Focus NFe (NFS-e).')
        ),
        numero: String(remote.data.numero || config.nextRpsNumber),
        serie: config.nfseSeriesRps,
        codigoVerificacao:
          typeof remote.data.codigo_verificacao === 'string'
            ? remote.data.codigo_verificacao
            : undefined,
        protocolo:
          typeof remote.data.numero_rps === 'string' ? remote.data.numero_rps : undefined,
        dataEmissao: payload.data_emissao,
        valorTotal: payload.servico.valor_servicos,
        xmlUrl:
          typeof remote.data.caminho_xml_nota_fiscal === 'string'
            ? remote.data.caminho_xml_nota_fiscal
            : undefined,
        danfeUrl:
          typeof remote.data.url === 'string'
            ? remote.data.url
            : typeof remote.data.url_danfse === 'string'
              ? remote.data.url_danfse
              : undefined,
        payloadEnviado: payload,
      };
      return res.status(remote.httpStatus >= 400 ? 422 : 200).json(result);
    } catch (error) {
      return res.status(502).json({
        error: 'Erro ao processar emissão de NFS-e no servidor.',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // Consulta de status, chave de acesso, protocolo, XML e DANFE por referência
  app.get('/api/fiscal/nfe/consultar/:ref', async (req, res) => {
    const rawRef = String(req.params.ref || '').trim();
    if (!isValidFiscalRef(rawRef)) {
      return res.status(400).json({ error: 'Referência fiscal (ref) inválida.' });
    }

    const kind = req.query.tipo === 'nfse' ? 'nfse' : 'nfe';
    const rawMode = String(req.query.mode || 'simulacao_sandbox').trim();
    const mode: FiscalOperationMode =
      rawMode === 'homologacao' || rawMode === 'producao'
        ? rawMode
        : 'simulacao_sandbox';

    if (mode === 'simulacao_sandbox') {
      const stored = fiscalSandboxStore.consult(rawRef);
      if (!stored) {
        return res.status(404).json({
          error: `Documento fiscal "${rawRef}" não encontrado no Simulador Local (Sandbox).`,
        });
      }
      return res.json(stored.result);
    }

    try {
      const endpointPath =
        kind === 'nfse'
          ? `/v2/nfse/${encodeURIComponent(rawRef)}`
          : `/v2/nfe/${encodeURIComponent(rawRef)}?completa=1`;
      const reqCfg = buildFocusNfeServerRequestConfig({
        mode,
        endpointPath,
        env: process.env,
      });

      if (!reqCfg.ok) {
        return res.status(503).json({ error: reqCfg.error });
      }

      const remote = await callFocusNfeApi({
        url: reqCfg.url,
        method: 'GET',
        authHeader: reqCfg.authHeader,
      });

      if (remote.httpStatus === 404) {
        return res.status(404).json({
          error: `Referência "${rawRef}" não localizada na Focus NFe (${mode}).`,
        });
      }

      const status = normalizeFocusRemoteStatus(remote.data.status);
      const result: FiscalEmissionResult = {
        ok: status === 'autorizado' || status === 'processando_autorizacao',
        ref: rawRef,
        kind,
        mode,
        status,
        statusSefaz: String(remote.data.status_sefaz || remote.httpStatus),
        mensagemSefaz: String(
          remote.data.mensagem_sefaz ||
            remote.data.mensagem ||
            'Consulta concluída na Focus NFe.'
        ),
        numero: String(remote.data.numero || ''),
        serie: String(remote.data.serie || '1'),
        chaveAcesso:
          typeof remote.data.chave_nfe === 'string' ? remote.data.chave_nfe : undefined,
        codigoVerificacao:
          typeof remote.data.codigo_verificacao === 'string'
            ? remote.data.codigo_verificacao
            : undefined,
        protocolo:
          typeof remote.data.protocolo === 'string' ? remote.data.protocolo : undefined,
        dataEmissao: String(remote.data.data_emissao || new Date().toISOString()),
        valorTotal: Number(remote.data.valor_total || 0),
        xmlUrl:
          typeof remote.data.caminho_xml_nota_fiscal === 'string'
            ? remote.data.caminho_xml_nota_fiscal
            : undefined,
        danfeUrl:
          typeof remote.data.caminho_danfe === 'string'
            ? remote.data.caminho_danfe
            : typeof remote.data.url_danfse === 'string'
              ? remote.data.url_danfse
              : undefined,
      };
      return res.json(result);
    } catch (error) {
      return res.status(502).json({
        error: 'Erro ao consultar documento fiscal na Focus NFe.',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // Download autenticado de XML ou DANFE/NFS-e gerado no Simulador Local (Sandbox)
  app.get('/api/fiscal/documento/:ref/:format', (req, res) => {
    const rawRef = String(req.params.ref || '').trim();
    const format = String(req.params.format || '').trim().toLowerCase();
    if (!isValidFiscalRef(rawRef) || (format !== 'xml' && format !== 'danfe')) {
      return res.status(400).json({ error: 'Parâmetros de documento fiscal inválidos.' });
    }
    const stored = fiscalSandboxStore.consult(rawRef);
    if (!stored) {
      return res.status(404).json({
        error: `Arquivo fiscal "${rawRef}" não encontrado no Simulador Local.`,
      });
    }

    if (format === 'xml') {
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${rawRef}.xml"`
      );
      return res.status(200).send(stored.xmlContent);
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'"
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="DANFE-${rawRef}.html"`
    );
    return res.status(200).send(stored.danfeHtml);
  });

  // Consulta DistDF-e (NF-e recebidas contra o CNPJ da empresa)
  app.get('/api/fiscal/distdfe/consultar', async (req, res) => {
    const rawMode = String(req.query.mode || 'simulacao_sandbox').trim();
    const mode: FiscalOperationMode =
      rawMode === 'homologacao' || rawMode === 'producao'
        ? rawMode
        : 'simulacao_sandbox';
    const cnpjDigits = onlyDigits(req.query.cnpj || '56994803000163');
    if (cnpjDigits.length !== 14) {
      return res.status(400).json({ error: 'CNPJ inválido para consulta DistDF-e.' });
    }

    if (mode === 'simulacao_sandbox') {
      return res.json({
        ok: true,
        mode: 'simulacao_sandbox',
        cnpj: cnpjDigits,
        ultimoNsu: '000000000000001',
        documentos: [],
        message:
          'Consulta DistDF-e pronta no Simulador Local (Sandbox). Ao ativar Homologação ou Produção com token Focus NFe no servidor, notas emitidas contra o CNPJ serão sincronizadas automaticamente.',
      });
    }

    try {
      const reqCfg = buildFocusNfeServerRequestConfig({
        mode,
        endpointPath: `/v2/nfes_recebidas?cnpj=${encodeURIComponent(cnpjDigits)}`,
        env: process.env,
      });
      if (!reqCfg.ok) {
        return res.status(503).json({ error: reqCfg.error });
      }
      const remote = await callFocusNfeApi({
        url: reqCfg.url,
        method: 'GET',
        authHeader: reqCfg.authHeader,
      });
      const list = Array.isArray(remote.data)
        ? remote.data
        : Array.isArray((remote.data as { documentos?: unknown[] }).documentos)
          ? ((remote.data as { documentos: unknown[] }).documentos)
          : [];
      return res.json({
        ok: remote.httpStatus >= 200 && remote.httpStatus < 300,
        mode,
        cnpj: cnpjDigits,
        ultimoNsu: String((remote.data as { versao?: unknown }).versao || '0'),
        documentos: list,
        message: `Consulta DistDF-e executada na Focus NFe (${mode}).`,
      });
    } catch (error) {
      return res.status(502).json({
        error: 'Falha ao consultar DistDF-e na Focus NFe.',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          return next();
        }
        const patchedCode = result.code.replace(
          /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\}\)\(\)\);/,
          'const transport = normalizeModuleRunnerTransport({ connect() {}, disconnect() {}, send() {} });'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        return res.status(200).send(patchedCode);
      } catch {
        return next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
