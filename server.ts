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
import { isValidFiscalRef } from './src/erp/focusNfeEngine';
import {
  applyFiscalCorsHeaders,
  getSharedFiscalSandboxStore,
  handleDistDfeSincronizar,
  handleFiscalCancelar,
  handleFiscalStatus,
  handleNfeCartaCorrecao,
  handleNfeConsultar,
  handleNfeEmitir,
  handleNfseEmitir,
  type VercelLikeRequest,
  type VercelLikeResponse,
} from './src/server/fiscalServerless';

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
  // Espelha 1:1 as Vercel Serverless Functions em api/fiscal/*
  // Regra de segurança obrigatória: tokens Focus NFe nunca saem do servidor.
  // =========================================================================
  const fiscalSandboxStore = getSharedFiscalSandboxStore();
  const fiscalDocPreAuthIpLimiter = createInMemoryRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
  });
  const fiscalDocPerUserLimiter = createInMemoryRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
  });

  app.use('/api/fiscal', express.json({ limit: '512kb' }));

  const fiscalDeps = {
    projectId: firebaseProjectId,
    firestoreDatabaseId,
    sandboxStore: fiscalSandboxStore,
  };

  app.all('/api/fiscal/status', async (req, res) => {
    await handleFiscalStatus(
      req as unknown as VercelLikeRequest,
      res as unknown as VercelLikeResponse,
      fiscalDeps
    );
  });

  app.all('/api/fiscal/nfe/emitir', async (req, res) => {
    await handleNfeEmitir(
      req as unknown as VercelLikeRequest,
      res as unknown as VercelLikeResponse,
      fiscalDeps
    );
  });

  app.all('/api/fiscal/nfse/emitir', async (req, res) => {
    await handleNfseEmitir(
      req as unknown as VercelLikeRequest,
      res as unknown as VercelLikeResponse,
      fiscalDeps
    );
  });

  app.all('/api/fiscal/nfe/consultar', async (req, res) => {
    await handleNfeConsultar(
      req as unknown as VercelLikeRequest,
      res as unknown as VercelLikeResponse,
      fiscalDeps
    );
  });

  // Alias legado com parâmetro de caminho /:ref
  app.all('/api/fiscal/nfe/consultar/:ref', async (req, res) => {
    await handleNfeConsultar(
      req as unknown as VercelLikeRequest,
      res as unknown as VercelLikeResponse,
      { ...fiscalDeps, explicitRef: String(req.params.ref || '') }
    );
  });

  app.all('/api/fiscal/nfe/cancelar', async (req, res) => {
    await handleFiscalCancelar(
      req as unknown as VercelLikeRequest,
      res as unknown as VercelLikeResponse,
      fiscalDeps
    );
  });

  app.all('/api/fiscal/nfe/carta-correcao', async (req, res) => {
    await handleNfeCartaCorrecao(
      req as unknown as VercelLikeRequest,
      res as unknown as VercelLikeResponse,
      fiscalDeps
    );
  });

  app.all('/api/fiscal/distdfe/sincronizar', async (req, res) => {
    await handleDistDfeSincronizar(
      req as unknown as VercelLikeRequest,
      res as unknown as VercelLikeResponse,
      fiscalDeps
    );
  });

  // Alias legado apontando para o mesmo handler com trava anti-656 de 65 minutos
  app.all('/api/fiscal/distdfe/consultar', async (req, res) => {
    await handleDistDfeSincronizar(
      req as unknown as VercelLikeRequest,
      res as unknown as VercelLikeResponse,
      fiscalDeps
    );
  });

  // Download autenticado de XML ou DANFE/NFS-e gerado no Simulador Local (Sandbox)
  app.get(
    '/api/fiscal/documento/:ref/:format',
    (req, res, next) => {
      if (
        !applyFiscalCorsHeaders(
          req as unknown as VercelLikeRequest,
          res as unknown as VercelLikeResponse,
          'GET'
        )
      ) {
        return;
      }
      next();
    },
    createPncpRateLimitMiddleware(fiscalDocPreAuthIpLimiter),
    pncpAuthMiddleware,
    createPncpRateLimitMiddleware(fiscalDocPerUserLimiter),
    (req, res) => {
      const rawRef = String(req.params.ref || '').trim();
      const format = String(req.params.format || '').trim().toLowerCase();
      if (!isValidFiscalRef(rawRef) || (format !== 'xml' && format !== 'danfe')) {
        return res
          .status(400)
          .json({ error: 'Parâmetros de documento fiscal inválidos.' });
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
    }
  );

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
