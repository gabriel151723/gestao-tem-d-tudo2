/**
 * Camada compartilhada de segurança e handlers fiscais (Focus NFe v2 + Sandbox + DistDF-e)
 * compatível tanto com Vercel Serverless Functions (`api/fiscal/*.ts`) quanto com
 * o servidor Express local (`server.ts`).
 *
 * Regras obrigatórias de segurança:
 * - A credencial `FOCUS_NFE_TOKEN` é lida exclusivamente de `process.env` no servidor
 *   (HTTP Basic Auth com token como usuário e senha em branco) e nunca retornada ao cliente.
 * - URL base dinâmica: `https://homologacao.focusnfe.com.br` vs `https://api.focusnfe.com.br`.
 * - CORS restrito a origens confiáveis (`https://erp.temdetudopecas-servicos.com.br`,
 *   subdomínios `https://*.vercel.app`, `localhost`/`127.0.0.1` e mesma origem do host).
 *   Nunca emite `Access-Control-Allow-Origin: *`.
 * - Autenticação obrigatória via Firebase ID Token (RS256) + rate limit por IP e UID.
 * - Trava anti-consumo indevido de 65 minutos no DistDF-e para evitar Rejeição 656 da SEFAZ.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  createInMemoryRateLimiter,
  extractBearerToken,
  verifyFirebaseIdToken,
  type VerifiedFirebaseToken,
} from './pncpSecurity';
import {
  FOCUS_NFE_HOSTS,
  buildFocusNfeServerRequestConfig,
  createSandboxEmissionStore,
  getFocusNfeServerTokenStatus,
  isValidFiscalRef,
  validateAndBuildNfePayload,
  validateAndBuildNfsePayload,
  validateFiscalCancelJustification,
  validateNfeCorrectionText,
  type FiscalCancelResult,
  type FiscalCorrectionLetterResult,
  type FiscalEmissionResult,
  type FiscalEmissionStatus,
  type NfeEmissionInput,
  type NfseEmissionInput,
  type SandboxEmissionStore,
} from '../erp/focusNfeEngine';
import {
  onlyDigits,
  type FiscalOperationMode,
} from '../erp/fiscalConfigService';

export const OFFICIAL_PRODUCTION_ORIGIN =
  'https://erp.temdetudopecas-servicos.com.br';

export const DISTDFE_COOLDOWN_MINUTES = 65;
export const DISTDFE_COOLDOWN_MS = DISTDFE_COOLDOWN_MINUTES * 60 * 1000;

const VERCEL_SUBDOMAIN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.vercel\.app$/i;

const VALID_ADMIN_ROLES_BACKEND = new Set([
  'proprietario',
  'gerente',
  'vendedor',
  'estoquista',
  'mecanico',
  'financeiro',
  'licitacoes',
  'admin',
]);

export interface VercelLikeRequest {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string };
  ip?: string;
  [Symbol.asyncIterator]?: () => AsyncIterator<Buffer | string>;
}

export interface VercelLikeResponse {
  status(code: number): VercelLikeResponse;
  json(body: unknown): unknown;
  send?(body: unknown): unknown;
  end?(body?: unknown): unknown;
  setHeader(name: string, value: string | string[]): unknown;
}

export interface FiscalHandlerRuntimeDeps {
  env?: Record<string, string | undefined>;
  nowMs?: () => number;
  sandboxStore?: SandboxEmissionStore;
  verifyToken?: (token: string, projectId: string) => Promise<VerifiedFirebaseToken>;
  fetchImpl?: typeof fetch;
  skipAuthForUnitTest?: boolean;
  projectId?: string;
  firestoreDatabaseId?: string;
}

const sharedSandboxStore = createSandboxEmissionStore();
const sharedPreAuthIpLimiter = createInMemoryRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
});
const sharedPerUserLimiter = createInMemoryRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
});

// Mapa de trava anti-consumo indevido DistDF-e (chave: `${mode}:${cnpjDigits}`)
const distDfeLastSyncByKey = new Map<string, number>();

export function resetDistDfeCooldownForTesting(): void {
  distDfeLastSyncByKey.clear();
}

export function getSharedFiscalSandboxStore(): SandboxEmissionStore {
  return sharedSandboxStore;
}

let cachedAppletConfig: { projectId: string; firestoreDatabaseId: string } | null =
  null;

function readAppletConfigFile(): {
  projectId: string;
  firestoreDatabaseId: string;
} {
  if (cachedAppletConfig) return cachedAppletConfig;

  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), '../firebase-applet-config.json'),
  ];

  for (const configPath of candidates) {
    try {
      if (fs.existsSync(configPath)) {
        const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
          projectId?: unknown;
          firestoreDatabaseId?: unknown;
        };
        cachedAppletConfig = {
          projectId:
            typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '',
          firestoreDatabaseId:
            typeof parsed.firestoreDatabaseId === 'string' &&
            parsed.firestoreDatabaseId.trim()
              ? parsed.firestoreDatabaseId.trim()
              : '(default)',
        };
        return cachedAppletConfig;
      }
    } catch {
      // tenta próximo candidato
    }
  }

  cachedAppletConfig = { projectId: '', firestoreDatabaseId: '(default)' };
  return cachedAppletConfig;
}

export function resolveServerFirebaseProjectId(
  env: Record<string, string | undefined> = process.env
): string {
  const fromEnv = (
    env.FIREBASE_PROJECT_ID ||
    env.VITE_FIREBASE_PROJECT_ID ||
    ''
  ).trim();
  if (fromEnv) return fromEnv;
  return readAppletConfigFile().projectId;
}

export function resolveServerFirestoreDatabaseId(
  env: Record<string, string | undefined> = process.env
): string {
  const fromEnv = (
    env.FIREBASE_DATABASE_ID ||
    env.VITE_FIREBASE_DATABASE_ID ||
    ''
  ).trim();
  if (fromEnv) return fromEnv;
  return readAppletConfigFile().firestoreDatabaseId;
}

function getHeaderSingle(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(direct)) return String(direct[0] || '').trim();
  return typeof direct === 'string' ? direct.trim() : '';
}

function getQuerySingle(
  req: VercelLikeRequest,
  name: string
): string {
  const fromQuery = req.query?.[name];
  if (Array.isArray(fromQuery)) return String(fromQuery[0] || '').trim();
  if (typeof fromQuery === 'string') return fromQuery.trim();

  if (typeof req.url === 'string' && req.url.includes('?')) {
    try {
      const parsed = new URL(req.url, 'https://localhost');
      return (parsed.searchParams.get(name) || '').trim();
    } catch {
      return '';
    }
  }
  return '';
}

/**
 * Valida se o cabeçalho `Origin` pertence à lista estrita de origens permitidas:
 * - https://erp.temdetudopecas-servicos.com.br
 * - https://*.vercel.app (apenas HTTPS com subdomínio válido)
 * - http(s)://localhost[:porta] e http(s)://127.0.0.1[:porta]
 * - Mesma origem exata do cabeçalho `Host` da requisição (preview/staging)
 */
export function isAllowedFiscalOrigin(
  origin: string | undefined,
  reqHost?: string
): boolean {
  const trimmed = String(origin || '').trim();
  if (!trimmed) return true; // Requisições server-to-server ou same-origin sem Origin

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const normalizedOrigin = `${parsed.protocol}//${parsed.host}`.toLowerCase();

  if (normalizedOrigin === OFFICIAL_PRODUCTION_ORIGIN) {
    return true;
  }

  if (
    parsed.protocol === 'https:' &&
    !parsed.port &&
    VERCEL_SUBDOMAIN_REGEX.test(parsed.hostname)
  ) {
    return true;
  }

  if (
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
  ) {
    return true;
  }

  const cleanReqHost = String(reqHost || '').trim().toLowerCase();
  if (
    cleanReqHost &&
    (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
    parsed.host.toLowerCase() === cleanReqHost
  ) {
    return true;
  }

  return false;
}

/**
 * Aplica CORS estrito (sem wildcard `*`) e trata preflight OPTIONS.
 * Retorna `false` se a resposta já foi encerrada (204 OPTIONS ou 403 Origin bloqueada).
 */
export function applyFiscalCorsHeaders(
  req: VercelLikeRequest,
  res: VercelLikeResponse,
  allowedMethods: string
): boolean {
  const origin = getHeaderSingle(req.headers, 'origin');
  const reqHost =
    getHeaderSingle(req.headers, 'x-forwarded-host') ||
    getHeaderSingle(req.headers, 'host');

  res.setHeader('Vary', 'Origin');

  if (origin) {
    if (!isAllowedFiscalOrigin(origin, reqHost)) {
      res.status(403).json({
        error: 'Origem não autorizada para acesso aos endpoints fiscais.',
      });
      return false;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', `${allowedMethods}, OPTIONS`);
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, Accept'
    );
    res.setHeader('Access-Control-Max-Age', '600');
  }

  if ((req.method || '').toUpperCase() === 'OPTIONS') {
    res.status(204);
    if (typeof res.end === 'function') {
      res.end();
    } else {
      res.json({});
    }
    return false;
  }

  return true;
}

async function checkFirestoreAuthorizedStaffUid(params: {
  projectId: string;
  firestoreDatabaseId: string;
  uid: string;
  token: string;
  fetchImpl: typeof fetch;
}): Promise<boolean> {
  const { projectId, firestoreDatabaseId, uid, token, fetchImpl } = params;
  if (!projectId || !firestoreDatabaseId || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    return false;
  }
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(
    firestoreDatabaseId
  )}/documents/admins/${encodeURIComponent(uid)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!resp.ok) return false;
    const docData = (await resp.json()) as {
      fields?: { role?: { stringValue?: string } };
    };
    const role = docData?.fields?.role?.stringValue || '';
    return VALID_ADMIN_ROLES_BACKEND.has(role);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function authenticateAndRateLimitRequest(
  req: VercelLikeRequest,
  res: VercelLikeResponse,
  deps?: FiscalHandlerRuntimeDeps
): Promise<VerifiedFirebaseToken | null> {
  if (deps?.skipAuthForUnitTest) {
    return {
      uid: 'unit-test-uid',
      email: 'teste@temdetudopecas-servicos.com.br',
      emailVerified: true,
      exp: Math.floor(Date.now() / 1000) + 3600,
      iat: Math.floor(Date.now() / 1000),
      aud: 'test-project',
      iss: 'https://securetoken.google.com/test-project',
    };
  }

  const nowMs = deps?.nowMs ? deps.nowMs() : Date.now();
  const forwardedFor = getHeaderSingle(req.headers, 'x-forwarded-for');
  const clientIp =
    (forwardedFor ? forwardedFor.split(',')[0].trim() : '') ||
    req.ip ||
    req.socket?.remoteAddress ||
    'unknown';

  const ipCheck = sharedPreAuthIpLimiter.check(`ip:${clientIp}`, nowMs);
  res.setHeader('X-RateLimit-Limit', String(ipCheck.limit));
  res.setHeader('X-RateLimit-Remaining', String(ipCheck.remaining));
  if (!ipCheck.allowed) {
    res.setHeader('Retry-After', String(ipCheck.retryAfterSeconds));
    res.status(429).json({
      error:
        'Limite de requisições fiscais por IP excedido. Aguarde antes de tentar novamente.',
      retryAfterSeconds: ipCheck.retryAfterSeconds,
    });
    return null;
  }

  const token = extractBearerToken(getHeaderSingle(req.headers, 'authorization'));
  if (!token) {
    res.status(401).json({
      error:
        'Autenticação obrigatória. Envie um Firebase ID Token válido no cabeçalho Authorization: Bearer <token>.',
    });
    return null;
  }

  const env = deps?.env || process.env;
  const projectId = deps?.projectId ?? resolveServerFirebaseProjectId(env);
  const firestoreDatabaseId =
    deps?.firestoreDatabaseId ?? resolveServerFirestoreDatabaseId(env);
  const fetchImpl = deps?.fetchImpl || fetch;

  let verified: VerifiedFirebaseToken | null = null;
  try {
    verified = deps?.verifyToken
      ? await deps.verifyToken(token, projectId)
      : await verifyFirebaseIdToken(token, projectId);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Token inválido.';
    if (
      !deps?.verifyToken &&
      firestoreDatabaseId &&
      detail.includes('não verificado')
    ) {
      try {
        const staffCandidate = await verifyFirebaseIdToken(token, projectId, {
          allowUnverifiedEmail: true,
        });
        const isAuthorizedStaff = await checkFirestoreAuthorizedStaffUid({
          projectId,
          firestoreDatabaseId,
          uid: staffCandidate.uid,
          token,
          fetchImpl,
        });
        if (isAuthorizedStaff) {
          verified = staffCandidate;
        }
      } catch {
        // segue para 401
      }
    }

    if (!verified) {
      res.status(401).json({
        error: 'Token de autenticação inválido ou expirado.',
        detail,
      });
      return null;
    }
  }

  const userCheck = sharedPerUserLimiter.check(`uid:${verified.uid}`, nowMs);
  res.setHeader('X-RateLimit-Limit', String(userCheck.limit));
  res.setHeader('X-RateLimit-Remaining', String(userCheck.remaining));
  if (!userCheck.allowed) {
    res.setHeader('Retry-After', String(userCheck.retryAfterSeconds));
    res.status(429).json({
      error:
        'Limite de requisições fiscais por usuário excedido. Aguarde antes de tentar novamente.',
      retryAfterSeconds: userCheck.retryAfterSeconds,
    });
    return null;
  }

  return verified;
}

async function readJsonBodySafe(
  req: VercelLikeRequest
): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (typeof req[Symbol.asyncIterator] === 'function') {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const MAX_BYTES = 512 * 1024;
    for await (const chunk of req as AsyncIterable<Buffer | string>) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      totalBytes += buf.length;
      if (totalBytes > MAX_BYTES) {
        throw new Error('Payload fiscal excede o limite máximo de 512 KB.');
      }
      chunks.push(buf);
    }
    const text = Buffer.concat(chunks).toString('utf8').trim();
    if (!text) return {};
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

const ALLOWED_FOCUS_ARTIFACT_HOSTS = new Set([
  'homologacao.focusnfe.com.br',
  'api.focusnfe.com.br',
]);

export function normalizeFocusRemoteStatus(
  rawStatus: unknown,
  httpStatus?: number
): FiscalEmissionStatus {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (s === 'autorizado') return 'autorizado';
  if (s === 'cancelado') return 'cancelado';
  if (s === 'processando_autorizacao') return 'processando_autorizacao';
  if (s === 'erro_autorizacao') return 'erro_autorizacao';
  if (s === 'denegado') return 'rejeitado';
  if (!s && httpStatus === 202) return 'processando_autorizacao';
  return 'rejeitado';
}

/**
 * Resolve URL de XML/DANFE retornada pela Focus NFe v2 (frequentemente caminho relativo
 * como `/arquivos/.../nota.xml` ou `/arquivos/.../danfe.pdf`) com allowlist estrita de host
 * anti-SSRF para evitar envio de Basic Auth a domínios de terceiros.
 */
export function resolveFocusArtifactUrl(
  mode: Exclude<FiscalOperationMode, 'simulacao_sandbox'>,
  rawPath: unknown
): string | null {
  const raw = String(rawPath || '').trim();
  if (!raw) return null;

  const baseHost =
    mode === 'producao' ? FOCUS_NFE_HOSTS.producao : FOCUS_NFE_HOSTS.homologacao;

  let parsed: URL;
  try {
    parsed = raw.startsWith('/')
      ? new URL(raw, baseHost)
      : new URL(raw);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (!ALLOWED_FOCUS_ARTIFACT_HOSTS.has(parsed.hostname.toLowerCase())) {
    return null;
  }

  return parsed.toString();
}

export function buildProxyDownloadUrl(params: {
  ref: string;
  kind: 'nfe' | 'nfse';
  mode: FiscalOperationMode;
  format: 'xml' | 'danfe';
}): string {
  return `/api/fiscal/nfe/consultar?ref=${encodeURIComponent(
    params.ref
  )}&tipo=${encodeURIComponent(params.kind)}&mode=${encodeURIComponent(
    params.mode
  )}&download=${params.format}`;
}

export function extractFocusErrorMessage(
  data: Record<string, unknown>,
  fallback: string
): string {
  const parts: string[] = [];
  const sefazMsg =
    typeof data.mensagem_sefaz === 'string' ? data.mensagem_sefaz.trim() : '';
  const generalMsg =
    typeof data.mensagem === 'string' ? data.mensagem.trim() : '';

  if (sefazMsg) parts.push(sefazMsg);
  if (generalMsg && generalMsg !== sefazMsg) parts.push(generalMsg);

  if (Array.isArray(data.erros)) {
    const detailedErrors = data.erros
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (!item || typeof item !== 'object') return '';
        const rec = item as Record<string, unknown>;
        const campo = typeof rec.campo === 'string' ? rec.campo.trim() : '';
        const msg =
          typeof rec.mensagem === 'string'
            ? rec.mensagem.trim()
            : typeof rec.codigo === 'string'
              ? rec.codigo.trim()
              : '';
        if (campo && msg) return `${campo}: ${msg}`;
        return msg || campo;
      })
      .filter(Boolean);
    if (detailedErrors.length > 0) {
      parts.push(detailedErrors.join(' | '));
    }
  }

  return parts.length > 0 ? parts.join(' — ') : fallback;
}

function extractFocusAccessKey(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().replace(/^NFe/i, '');
  return cleaned || undefined;
}

function extractFocusProtocol(data: Record<string, unknown>): string | undefined {
  if (typeof data.protocolo === 'string' && data.protocolo.trim()) {
    return data.protocolo.trim();
  }
  const protoNode = data.protocolo_nota_fiscal as
    | { protNFe?: { infProt?: { nProt?: unknown } } }
    | undefined;
  const nProt = protoNode?.protNFe?.infProt?.nProt;
  if (typeof nProt === 'string' && nProt.trim()) {
    return nProt.trim();
  }
  if (typeof nProt === 'number' && Number.isFinite(nProt)) {
    return String(nProt);
  }
  return undefined;
}

function extractFocusRequisicaoMeta(data: Record<string, unknown>): {
  numero?: string;
  serie?: string;
  valorTotal?: number;
  dataEmissao?: string;
} {
  const reqNode =
    data.requisicao_nota_fiscal && typeof data.requisicao_nota_fiscal === 'object'
      ? (data.requisicao_nota_fiscal as Record<string, unknown>)
      : null;
  if (!reqNode) return {};
  const valorNum = Number(reqNode.valor_total);
  return {
    numero:
      reqNode.numero !== undefined && reqNode.numero !== null
        ? String(reqNode.numero)
        : undefined,
    serie:
      reqNode.serie !== undefined && reqNode.serie !== null
        ? String(reqNode.serie)
        : undefined,
    valorTotal: Number.isFinite(valorNum) && valorNum > 0 ? valorNum : undefined,
    dataEmissao:
      typeof reqNode.data_emissao === 'string' && reqNode.data_emissao.trim()
        ? reqNode.data_emissao.trim()
        : undefined,
  };
}

function sendRawResponse(
  res: VercelLikeResponse,
  statusCode: number,
  body: Buffer | string
): void {
  res.status(statusCode);
  if (typeof res.send === 'function') {
    res.send(body);
  } else if (typeof res.end === 'function') {
    res.end(body);
  } else {
    res.json({ ok: true });
  }
}

export async function callFocusNfeApi(params: {
  url: string;
  method: 'GET' | 'POST' | 'DELETE';
  authHeader: string;
  body?: unknown;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ httpStatus: number; data: Record<string, unknown> }> {
  const fetchImpl = params.fetchImpl || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 25000);
  try {
    const response = await fetchImpl(params.url, {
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
      parsed =
        json && typeof json === 'object'
          ? (json as Record<string, unknown>)
          : { raw: text };
    } catch {
      parsed = { mensagem: text || `HTTP ${response.status}` };
    }
    return { httpStatus: response.status, data: parsed };
  } finally {
    clearTimeout(timer);
  }
}

export interface DistDfeCooldownCheckResult {
  allowed: boolean;
  retryAfterSeconds: number;
  nextAllowedAt: string | null;
  lastSyncAt: string | null;
  cooldownMinutes: number;
}

/**
 * Avalia a trava anti-consumo indevido de 65 minutos do DistDF-e (prevenção à Rejeição 656 da SEFAZ).
 * Combina o registro em memória do servidor com eventual `clientLastSyncAt` (nunca permitindo
 * que o cliente reduza ou burle uma trava mais recente já ativa no servidor).
 */
export function checkDistDfeCooldown(params: {
  mode: FiscalOperationMode;
  cnpjDigits: string;
  nowMs?: number;
  clientLastSyncAt?: string;
}): DistDfeCooldownCheckResult {
  const nowMs = params.nowMs ?? Date.now();
  const key = `${params.mode}:${params.cnpjDigits}`;
  const serverLastMs = distDfeLastSyncByKey.get(key) ?? 0;

  let clientLastMs = 0;
  if (params.clientLastSyncAt) {
    const parsed = Date.parse(params.clientLastSyncAt);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= nowMs) {
      clientLastMs = parsed;
    }
  }

  const effectiveLastMs = Math.max(serverLastMs, clientLastMs);
  if (effectiveLastMs > 0) {
    const elapsedMs = nowMs - effectiveLastMs;
    if (elapsedMs < DISTDFE_COOLDOWN_MS) {
      const remainingMs = DISTDFE_COOLDOWN_MS - elapsedMs;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
        nextAllowedAt: new Date(effectiveLastMs + DISTDFE_COOLDOWN_MS).toISOString(),
        lastSyncAt: new Date(effectiveLastMs).toISOString(),
        cooldownMinutes: DISTDFE_COOLDOWN_MINUTES,
      };
    }
  }

  return {
    allowed: true,
    retryAfterSeconds: 0,
    nextAllowedAt: null,
    lastSyncAt: effectiveLastMs > 0 ? new Date(effectiveLastMs).toISOString() : null,
    cooldownMinutes: DISTDFE_COOLDOWN_MINUTES,
  };
}

export function recordDistDfeSync(params: {
  mode: FiscalOperationMode;
  cnpjDigits: string;
  nowMs?: number;
}): { syncedAt: string; nextAllowedAt: string } {
  const nowMs = params.nowMs ?? Date.now();
  const key = `${params.mode}:${params.cnpjDigits}`;
  distDfeLastSyncByKey.set(key, nowMs);
  return {
    syncedAt: new Date(nowMs).toISOString(),
    nextAllowedAt: new Date(nowMs + DISTDFE_COOLDOWN_MS).toISOString(),
  };
}

// =============================================================================
// HANDLERS SERVERLESS / EXPRESS
// =============================================================================

export async function handleFiscalStatus(
  req: VercelLikeRequest,
  res: VercelLikeResponse,
  deps?: FiscalHandlerRuntimeDeps
): Promise<void> {
  if (!applyFiscalCorsHeaders(req, res, 'GET')) return;
  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    res.status(405).json({ error: 'Método não permitido. Use GET.' });
    return;
  }

  const user = await authenticateAndRateLimitRequest(req, res, deps);
  if (!user) return;

  const tokenStatus = getFocusNfeServerTokenStatus(deps?.env || process.env);
  res.status(200).json({
    ok: true,
    sandboxAvailable: true,
    ...tokenStatus,
  });
}

export async function handleNfeEmitir(
  req: VercelLikeRequest,
  res: VercelLikeResponse,
  deps?: FiscalHandlerRuntimeDeps
): Promise<void> {
  if (!applyFiscalCorsHeaders(req, res, 'POST')) return;
  if ((req.method || '').toUpperCase() !== 'POST') {
    res.status(405).json({ error: 'Método não permitido. Use POST.' });
    return;
  }

  const user = await authenticateAndRateLimitRequest(req, res, deps);
  if (!user) return;

  try {
    const body = (await readJsonBodySafe(req)) as unknown as NfeEmissionInput;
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
      res.status(422).json(rejected);
      return;
    }

    const { ref, config, payload } = validation;
    const sandboxStore = deps?.sandboxStore || sharedSandboxStore;

    if (config.mode === 'simulacao_sandbox') {
      const simulated = sandboxStore.emitNfe({
        ...body,
        ref,
        fiscalConfig: config,
      });
      res.status(simulated.ok ? 200 : 422).json(simulated);
      return;
    }

    const reqCfg = buildFocusNfeServerRequestConfig({
      mode: config.mode,
      endpointPath: `/v2/nfe?ref=${encodeURIComponent(ref)}`,
      env: deps?.env || process.env,
    });

    if (!reqCfg.ok) {
      res.status(503).json({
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
      return;
    }

    const remote = await callFocusNfeApi({
      url: reqCfg.url,
      method: 'POST',
      authHeader: reqCfg.authHeader,
      body: payload,
      fetchImpl: deps?.fetchImpl,
    });

    const status = normalizeFocusRemoteStatus(
      remote.data.status,
      remote.httpStatus
    );
    const isAccepted =
      remote.httpStatus >= 200 &&
      remote.httpStatus < 300 &&
      status !== 'erro_autorizacao' &&
      status !== 'rejeitado';
    const defaultMessage =
      status === 'processando_autorizacao'
        ? 'NF-e enviada à Focus NFe (modo assíncrono) e em processamento na SEFAZ. Clique em "Consultar SEFAZ" em alguns segundos para atualizar situação, chave de acesso, XML e DANFE.'
        : isAccepted
          ? 'NF-e autorizada pela SEFAZ via Focus NFe.'
          : 'Rejeição ou erro retornado pela Focus NFe.';

    const hasRemoteXml = Boolean(
      resolveFocusArtifactUrl(config.mode, remote.data.caminho_xml_nota_fiscal)
    );
    const hasRemoteDanfe = Boolean(
      resolveFocusArtifactUrl(config.mode, remote.data.caminho_danfe)
    );

    const result: FiscalEmissionResult = {
      ok: isAccepted,
      ref,
      kind: 'nfe',
      mode: config.mode,
      status,
      statusSefaz: String(
        remote.data.status_sefaz ||
          (status === 'processando_autorizacao' ? 'processando' : remote.httpStatus)
      ),
      mensagemSefaz: extractFocusErrorMessage(remote.data, defaultMessage),
      numero: String(remote.data.numero || payload.numero),
      serie: String(remote.data.serie || payload.serie),
      chaveAcesso: extractFocusAccessKey(remote.data.chave_nfe),
      protocolo: extractFocusProtocol(remote.data),
      dataEmissao: payload.data_emissao,
      valorTotal: payload.valor_total,
      xmlUrl: hasRemoteXml
        ? buildProxyDownloadUrl({ ref, kind: 'nfe', mode: config.mode, format: 'xml' })
        : undefined,
      danfeUrl: hasRemoteDanfe
        ? buildProxyDownloadUrl({ ref, kind: 'nfe', mode: config.mode, format: 'danfe' })
        : undefined,
      payloadEnviado: payload,
    };
    res.status(remote.httpStatus >= 400 ? 422 : 200).json(result);
  } catch (error) {
    res.status(502).json({
      error: 'Erro ao processar emissão de NF-e no servidor.',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function handleNfseEmitir(
  req: VercelLikeRequest,
  res: VercelLikeResponse,
  deps?: FiscalHandlerRuntimeDeps
): Promise<void> {
  if (!applyFiscalCorsHeaders(req, res, 'POST')) return;
  if ((req.method || '').toUpperCase() !== 'POST') {
    res.status(405).json({ error: 'Método não permitido. Use POST.' });
    return;
  }

  const user = await authenticateAndRateLimitRequest(req, res, deps);
  if (!user) return;

  try {
    const body = (await readJsonBodySafe(req)) as unknown as NfseEmissionInput;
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
      res.status(422).json(rejected);
      return;
    }

    const { ref, config, payload } = validation;
    const sandboxStore = deps?.sandboxStore || sharedSandboxStore;

    if (config.mode === 'simulacao_sandbox') {
      const simulated = sandboxStore.emitNfse({
        ...body,
        ref,
        fiscalConfig: config,
      });
      res.status(simulated.ok ? 200 : 422).json(simulated);
      return;
    }

    const reqCfg = buildFocusNfeServerRequestConfig({
      mode: config.mode,
      endpointPath: `/v2/nfse?ref=${encodeURIComponent(ref)}`,
      env: deps?.env || process.env,
    });

    if (!reqCfg.ok) {
      res.status(503).json({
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
      return;
    }

    const remote = await callFocusNfeApi({
      url: reqCfg.url,
      method: 'POST',
      authHeader: reqCfg.authHeader,
      body: payload,
      fetchImpl: deps?.fetchImpl,
    });

    const status = normalizeFocusRemoteStatus(
      remote.data.status,
      remote.httpStatus
    );
    const isAccepted =
      remote.httpStatus >= 200 &&
      remote.httpStatus < 300 &&
      status !== 'erro_autorizacao' &&
      status !== 'rejeitado';
    const hasRemoteXml = Boolean(
      resolveFocusArtifactUrl(config.mode, remote.data.caminho_xml_nota_fiscal)
    );
    const rawNfseDanfe = remote.data.url_danfse || remote.data.url;
    const hasRemoteDanfeOnFocus = Boolean(
      resolveFocusArtifactUrl(config.mode, rawNfseDanfe)
    );
    const result: FiscalEmissionResult = {
      ok: isAccepted,
      ref,
      kind: 'nfse',
      mode: config.mode,
      status,
      statusSefaz: String(
        remote.data.codigo ||
          (status === 'processando_autorizacao' ? 'processando' : remote.httpStatus)
      ),
      mensagemSefaz: extractFocusErrorMessage(
        remote.data,
        isAccepted
          ? 'RPS enviado à Prefeitura de Salvador via Focus NFe.'
          : 'Rejeição retornada pela Focus NFe (NFS-e).'
      ),
      numero: String(remote.data.numero || config.nextRpsNumber),
      serie: config.nfseSeriesRps,
      codigoVerificacao:
        typeof remote.data.codigo_verificacao === 'string'
          ? remote.data.codigo_verificacao
          : undefined,
      protocolo:
        typeof remote.data.numero_rps === 'string'
          ? remote.data.numero_rps
          : undefined,
      dataEmissao: payload.data_emissao,
      valorTotal: payload.servico.valor_servicos,
      xmlUrl: hasRemoteXml
        ? buildProxyDownloadUrl({ ref, kind: 'nfse', mode: config.mode, format: 'xml' })
        : undefined,
      danfeUrl: hasRemoteDanfeOnFocus
        ? buildProxyDownloadUrl({ ref, kind: 'nfse', mode: config.mode, format: 'danfe' })
        : typeof rawNfseDanfe === 'string' && rawNfseDanfe.startsWith('https://')
          ? rawNfseDanfe
          : undefined,
      payloadEnviado: payload,
    };
    res.status(remote.httpStatus >= 400 ? 422 : 200).json(result);
  } catch (error) {
    res.status(502).json({
      error: 'Erro ao processar emissão de NFS-e no servidor.',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function handleNfeConsultar(
  req: VercelLikeRequest,
  res: VercelLikeResponse,
  deps?: FiscalHandlerRuntimeDeps & { explicitRef?: string }
): Promise<void> {
  if (!applyFiscalCorsHeaders(req, res, 'GET')) return;
  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    res.status(405).json({ error: 'Método não permitido. Use GET.' });
    return;
  }

  const user = await authenticateAndRateLimitRequest(req, res, deps);
  if (!user) return;

  const rawRef = String(deps?.explicitRef || getQuerySingle(req, 'ref')).trim();
  if (!isValidFiscalRef(rawRef)) {
    res.status(400).json({ error: 'Referência fiscal (ref) inválida.' });
    return;
  }

  const kind = getQuerySingle(req, 'tipo') === 'nfse' ? 'nfse' : 'nfe';
  const rawMode = getQuerySingle(req, 'mode') || 'simulacao_sandbox';
  const mode: FiscalOperationMode =
    rawMode === 'homologacao' || rawMode === 'producao'
      ? rawMode
      : 'simulacao_sandbox';
  const rawDownload = getQuerySingle(req, 'download').toLowerCase();
  const downloadFormat: 'xml' | 'danfe' | null =
    rawDownload === 'xml' || rawDownload === 'danfe' ? rawDownload : null;

  const sandboxStore = deps?.sandboxStore || sharedSandboxStore;
  if (mode === 'simulacao_sandbox') {
    const stored = sandboxStore.consult(rawRef);
    if (!stored) {
      res.status(404).json({
        error: `Documento fiscal "${rawRef}" não encontrado no Simulador Local (Sandbox).`,
      });
      return;
    }
    if (downloadFormat === 'xml') {
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${rawRef}.xml"`);
      res.setHeader('Cache-Control', 'no-store');
      sendRawResponse(res, 200, stored.xmlContent);
      return;
    }
    if (downloadFormat === 'danfe') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'"
      );
      res.setHeader('Content-Disposition', `attachment; filename="DANFE-${rawRef}.html"`);
      res.setHeader('Cache-Control', 'no-store');
      sendRawResponse(res, 200, stored.danfeHtml);
      return;
    }
    res.status(200).json(stored.result);
    return;
  }

  try {
    const endpointPath =
      kind === 'nfse'
        ? `/v2/nfse/${encodeURIComponent(rawRef)}`
        : `/v2/nfe/${encodeURIComponent(rawRef)}?completa=1`;
    const reqCfg = buildFocusNfeServerRequestConfig({
      mode,
      endpointPath,
      env: deps?.env || process.env,
    });

    if (!reqCfg.ok) {
      res.status(503).json({ error: reqCfg.error });
      return;
    }

    const remote = await callFocusNfeApi({
      url: reqCfg.url,
      method: 'GET',
      authHeader: reqCfg.authHeader,
      fetchImpl: deps?.fetchImpl,
    });

    if (remote.httpStatus === 404) {
      res.status(404).json({
        error: `Referência "${rawRef}" não localizada na Focus NFe (${mode}).`,
      });
      return;
    }

    // Download autenticado via proxy do servidor (resolve caminhos relativos /arquivos/... com Basic Auth)
    if (downloadFormat) {
      const rawArtifactPath =
        downloadFormat === 'xml'
          ? remote.data.caminho_xml_nota_fiscal
          : remote.data.caminho_danfe || remote.data.url_danfse || remote.data.url;

      if (!rawArtifactPath || !String(rawArtifactPath).trim()) {
        res.status(404).json({
          error:
            downloadFormat === 'xml'
              ? `XML da referência "${rawRef}" ainda não está disponível na Focus NFe.`
              : `DANFE da referência "${rawRef}" ainda não está disponível na Focus NFe.`,
        });
        return;
      }

      const artifactUrl = resolveFocusArtifactUrl(mode, rawArtifactPath);
      if (!artifactUrl) {
        res.status(422).json({
          error: 'URL de arquivo fiscal rejeitada pela política de segurança do servidor.',
        });
        return;
      }

      const fetchImpl = deps?.fetchImpl || fetch;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      try {
        const fileResp = await fetchImpl(artifactUrl, {
          method: 'GET',
          headers: {
            Authorization: reqCfg.authHeader,
            Accept:
              downloadFormat === 'xml'
                ? 'application/xml, text/xml, */*'
                : 'application/pdf, text/html, */*',
          },
          signal: controller.signal,
        });

        if (!fileResp.ok) {
          res.status(502).json({
            error: `Focus NFe retornou HTTP ${fileResp.status} ao baixar ${downloadFormat.toUpperCase()}.`,
          });
          return;
        }

        const buffer = Buffer.from(await fileResp.arrayBuffer());
        const upstreamType = (fileResp.headers.get('content-type') || '').trim();
        const contentType =
          downloadFormat === 'xml'
            ? 'application/xml; charset=utf-8'
            : upstreamType || 'application/pdf';
        const ext =
          downloadFormat === 'xml'
            ? 'xml'
            : contentType.toLowerCase().includes('html')
              ? 'html'
              : 'pdf';
        const prefix =
          downloadFormat === 'xml'
            ? kind.toUpperCase()
            : kind === 'nfse'
              ? 'NFSE'
              : 'DANFE';

        res.setHeader('Content-Type', contentType);
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${prefix}-${rawRef}.${ext}"`
        );
        res.setHeader('Cache-Control', 'no-store');
        sendRawResponse(res, 200, buffer);
        return;
      } finally {
        clearTimeout(timer);
      }
    }

    const status = normalizeFocusRemoteStatus(
      remote.data.status,
      remote.httpStatus
    );
    const reqMeta = extractFocusRequisicaoMeta(remote.data);
    const hasRemoteXml = Boolean(
      resolveFocusArtifactUrl(mode, remote.data.caminho_xml_nota_fiscal)
    );
    const rawDanfePath =
      remote.data.caminho_danfe || remote.data.url_danfse || remote.data.url;
    const hasRemoteDanfeOnFocus = Boolean(
      resolveFocusArtifactUrl(mode, rawDanfePath)
    );

    const defaultConsultMsg =
      status === 'processando_autorizacao'
        ? 'Documento ainda em processamento assíncrono na SEFAZ via Focus NFe. Consulte novamente em alguns segundos.'
        : status === 'autorizado'
          ? 'Documento fiscal autorizado pela SEFAZ via Focus NFe.'
          : 'Consulta concluída na Focus NFe.';

    const result: FiscalEmissionResult = {
      ok: status === 'autorizado' || status === 'processando_autorizacao',
      ref: rawRef,
      kind,
      mode,
      status,
      statusSefaz: String(
        remote.data.status_sefaz ||
          (status === 'processando_autorizacao' ? 'processando' : remote.httpStatus)
      ),
      mensagemSefaz: extractFocusErrorMessage(remote.data, defaultConsultMsg),
      numero: String(remote.data.numero || reqMeta.numero || ''),
      serie: String(remote.data.serie || reqMeta.serie || ''),
      chaveAcesso: extractFocusAccessKey(remote.data.chave_nfe),
      codigoVerificacao:
        typeof remote.data.codigo_verificacao === 'string'
          ? remote.data.codigo_verificacao
          : undefined,
      protocolo: extractFocusProtocol(remote.data),
      dataEmissao: String(
        remote.data.data_emissao ||
          reqMeta.dataEmissao ||
          new Date().toISOString()
      ),
      valorTotal: Number(remote.data.valor_total ?? reqMeta.valorTotal ?? 0),
      xmlUrl: hasRemoteXml
        ? buildProxyDownloadUrl({ ref: rawRef, kind, mode, format: 'xml' })
        : undefined,
      danfeUrl: hasRemoteDanfeOnFocus
        ? buildProxyDownloadUrl({ ref: rawRef, kind, mode, format: 'danfe' })
        : kind === 'nfse' &&
            typeof rawDanfePath === 'string' &&
            rawDanfePath.startsWith('https://')
          ? rawDanfePath
          : undefined,
    };
    res.status(200).json(result);
  } catch (error) {
    res.status(502).json({
      error: 'Erro ao consultar documento fiscal na Focus NFe.',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

export interface NormalizedDistDfeDocument {
  chaveNfe: string;
  nomeEmitente: string;
  cnpjEmitente: string;
  valorTotal: number;
  dataEmissao: string;
  situacao: string;
  numero?: string;
  serie?: string;
  nfeCompleta: boolean;
  manifestacao?: string;
  versao?: number;
}

const VALID_MANIFEST_TYPES = new Set([
  'ciencia',
  'confirmacao',
  'desconhecimento',
  'nao_realizada',
]);

export function isValidNfeAccessKey44(raw: unknown): raw is string {
  return typeof raw === 'string' && /^\d{44}$/.test(raw.trim());
}

export function normalizeDistDfeDocument(
  raw: unknown
): NormalizedDistDfeDocument | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const rawKey = String(rec.chave_nfe || rec.chaveNfe || '')
    .trim()
    .replace(/^NFe/i, '')
    .replace(/\D+/g, '');
  if (!rawKey) return null;

  const serieFromKey =
    rawKey.length === 44 ? String(Number(rawKey.slice(22, 25)) || 0) : undefined;
  const numeroFromKey =
    rawKey.length === 44 ? String(Number(rawKey.slice(25, 34)) || 0) : undefined;

  const valorNum = Number(
    String(rec.valor_total ?? rec.valorTotal ?? '0').replace(',', '.')
  );
  const versaoNum = Number(rec.versao);
  const rawCompleta = rec.nfe_completa ?? rec.nfeCompleta;
  const nfeCompleta =
    rawCompleta === true ||
    rawCompleta === 1 ||
    String(rawCompleta).toLowerCase() === 'true' ||
    String(rawCompleta) === '1';

  const manifestRaw = String(
    rec.manifestacao_destinatario || rec.manifestacao || ''
  ).trim();

  return {
    chaveNfe: rawKey,
    nomeEmitente: String(
      rec.nome_emitente || rec.nomeEmitente || 'Emitente não identificado'
    ).trim(),
    cnpjEmitente: onlyDigits(
      String(
        rec.documento_emitente ||
          rec.cnpj_emitente ||
          rec.cnpjEmitente ||
          (rawKey.length === 44 ? rawKey.slice(6, 20) : '')
      )
    ),
    valorTotal: Number.isFinite(valorNum) ? Number(valorNum.toFixed(2)) : 0,
    dataEmissao: String(rec.data_emissao || rec.dataEmissao || '').trim(),
    situacao: String(rec.situacao || 'autorizada').trim().toLowerCase(),
    numero:
      rec.numero !== undefined && rec.numero !== null && String(rec.numero).trim()
        ? String(rec.numero).trim()
        : numeroFromKey && numeroFromKey !== '0'
          ? numeroFromKey
          : undefined,
    serie:
      rec.serie !== undefined && rec.serie !== null && String(rec.serie).trim()
        ? String(rec.serie).trim()
        : serieFromKey && serieFromKey !== '0'
          ? serieFromKey
          : undefined,
    nfeCompleta,
    ...(manifestRaw ? { manifestacao: manifestRaw } : {}),
    ...(Number.isFinite(versaoNum) && versaoNum > 0 ? { versao: versaoNum } : {}),
  };
}

export async function handleDistDfeSincronizar(
  req: VercelLikeRequest,
  res: VercelLikeResponse,
  deps?: FiscalHandlerRuntimeDeps
): Promise<void> {
  if (!applyFiscalCorsHeaders(req, res, 'GET, POST')) return;
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'POST') {
    res.status(405).json({ error: 'Método não permitido. Use GET ou POST.' });
    return;
  }

  const user = await authenticateAndRateLimitRequest(req, res, deps);
  if (!user) return;

  const body = method === 'POST' ? await readJsonBodySafe(req) : {};
  const action = String(
    body.action || getQuerySingle(req, 'action') || 'sync'
  )
    .trim()
    .toLowerCase();
  const rawMode = String(
    body.mode || getQuerySingle(req, 'mode') || 'simulacao_sandbox'
  ).trim();
  const mode: FiscalOperationMode =
    rawMode === 'homologacao' || rawMode === 'producao'
      ? rawMode
      : 'simulacao_sandbox';

  // Ação 1: Manifestação do Destinatário (Ciência, Confirmação, Desconhecimento, Não Realizada)
  if (action === 'manifest') {
    if (method !== 'POST') {
      res.status(405).json({ error: 'Use POST para registrar manifestação do destinatário.' });
      return;
    }
    const chaveNfe = onlyDigits(String(body.chaveNfe || body.chave_nfe || ''));
    if (!isValidNfeAccessKey44(chaveNfe)) {
      res.status(400).json({ error: 'Chave de acesso NF-e inválida (deve conter 44 dígitos).' });
      return;
    }
    const tipo = String(body.tipo || '').trim().toLowerCase();
    if (!VALID_MANIFEST_TYPES.has(tipo)) {
      res.status(400).json({
        error:
          'Tipo de manifestação inválido. Use ciencia, confirmacao, desconhecimento ou nao_realizada.',
      });
      return;
    }
    const justificativa = String(body.justificativa || '').trim();
    if (tipo === 'nao_realizada' && (justificativa.length < 15 || justificativa.length > 255)) {
      res.status(400).json({
        error:
          'Para "Operação não realizada", informe uma justificativa entre 15 e 255 caracteres.',
      });
      return;
    }

    if (mode === 'simulacao_sandbox') {
      res.status(400).json({
        error:
          'Manifestação do destinatário requer ambiente de Homologação ou Produção na Focus NFe.',
      });
      return;
    }

    try {
      const reqCfg = buildFocusNfeServerRequestConfig({
        mode,
        endpointPath: `/v2/nfes_recebidas/${encodeURIComponent(chaveNfe)}/manifesto`,
        env: deps?.env || process.env,
      });
      if (!reqCfg.ok) {
        res.status(503).json({ error: reqCfg.error });
        return;
      }

      const payload: Record<string, string> = { tipo };
      if (tipo === 'nao_realizada') {
        payload.justificativa = justificativa;
      }

      const remote = await callFocusNfeApi({
        url: reqCfg.url,
        method: 'POST',
        authHeader: reqCfg.authHeader,
        body: payload,
        fetchImpl: deps?.fetchImpl,
      });

      const isSuccess = remote.httpStatus >= 200 && remote.httpStatus < 300;
      res.status(isSuccess ? 200 : 422).json({
        ok: isSuccess,
        chaveNfe,
        tipo,
        status: String(remote.data.status || (isSuccess ? 'evento_registrado' : 'erro')),
        statusSefaz: String(remote.data.status_sefaz || remote.httpStatus),
        mensagemSefaz: extractFocusErrorMessage(
          remote.data,
          isSuccess
            ? 'Manifestação registrada na SEFAZ com sucesso.'
            : 'Falha ao registrar manifestação na SEFAZ.'
        ),
        protocolo:
          typeof remote.data.protocolo === 'string'
            ? remote.data.protocolo
            : undefined,
        dataManifesto:
          typeof remote.data.data_manifesto === 'string'
            ? remote.data.data_manifesto
            : new Date().toISOString(),
      });
      return;
    } catch (error) {
      res.status(502).json({
        error: 'Erro ao enviar manifestação do destinatário à Focus NFe.',
        detail: error instanceof Error ? error.message : String(error),
      });
      return;
    }
  }

  // Ação 2: Download autenticado do XML completo de uma NF-e recebida contra o CNPJ
  if (action === 'xml') {
    const chaveNfe = onlyDigits(
      String(body.chaveNfe || body.chave_nfe || getQuerySingle(req, 'chaveNfe') || getQuerySingle(req, 'chave'))
    );
    if (!isValidNfeAccessKey44(chaveNfe)) {
      res.status(400).json({ error: 'Chave de acesso NF-e inválida (deve conter 44 dígitos).' });
      return;
    }
    if (mode === 'simulacao_sandbox') {
      res.status(400).json({
        error:
          'Download de XML recebido pela SEFAZ requer modo Homologação ou Produção.',
      });
      return;
    }

    try {
      const reqCfg = buildFocusNfeServerRequestConfig({
        mode,
        endpointPath: `/v2/nfes_recebidas/${encodeURIComponent(chaveNfe)}.xml`,
        env: deps?.env || process.env,
      });
      if (!reqCfg.ok) {
        res.status(503).json({ error: reqCfg.error });
        return;
      }

      const fetchImpl = deps?.fetchImpl || fetch;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      try {
        const xmlResp = await fetchImpl(reqCfg.url, {
          method: 'GET',
          headers: {
            Authorization: reqCfg.authHeader,
            Accept: 'application/xml, text/xml, */*',
          },
          signal: controller.signal,
        });

        if (!xmlResp.ok) {
          const errText = await xmlResp.text().catch(() => '');
          let parsedErr: Record<string, unknown> = {};
          try {
            const json = JSON.parse(errText);
            if (json && typeof json === 'object') {
              parsedErr = json as Record<string, unknown>;
            }
          } catch {
            // resposta não-JSON
          }
          const fallbackMsg =
            xmlResp.status === 404 || xmlResp.status === 422
              ? 'XML completo ainda não disponibilizado pela SEFAZ. Registre "Ciência da Operação" e tente novamente em alguns instantes.'
              : `Focus NFe retornou HTTP ${xmlResp.status} ao baixar XML da NF-e recebida.`;
          res.status(xmlResp.status === 404 ? 404 : 422).json({
            error: extractFocusErrorMessage(parsedErr, fallbackMsg),
          });
          return;
        }

        const xmlBuffer = Buffer.from(await xmlResp.arrayBuffer());
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="NFe-${chaveNfe}.xml"`
        );
        res.setHeader('Cache-Control', 'no-store');
        sendRawResponse(res, 200, xmlBuffer);
        return;
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      res.status(502).json({
        error: 'Erro ao baixar XML da NF-e recebida na Focus NFe.',
        detail: error instanceof Error ? error.message : String(error),
      });
      return;
    }
  }

  // Ação padrão ('sync'): Sincronizar lista de NF-es recebidas contra o CNPJ (com trava de 65 min)
  const cnpjDigits = onlyDigits(
    String(body.cnpj || getQuerySingle(req, 'cnpj') || '56994803000163')
  );
  if (cnpjDigits.length !== 14) {
    res.status(400).json({ error: 'CNPJ inválido para sincronização DistDF-e.' });
    return;
  }

  const clientLastSyncAt = String(
    body.lastSyncAt || getQuerySingle(req, 'lastSyncAt') || ''
  ).trim();

  const nowMs = deps?.nowMs ? deps.nowMs() : Date.now();
  const cooldown = checkDistDfeCooldown({
    mode,
    cnpjDigits,
    nowMs,
    clientLastSyncAt: clientLastSyncAt || undefined,
  });

  if (!cooldown.allowed) {
    const remainingMinutes = Math.max(1, Math.ceil(cooldown.retryAfterSeconds / 60));
    res.setHeader('Retry-After', String(cooldown.retryAfterSeconds));
    res.status(429).json({
      ok: false,
      blockedByCooldown: true,
      code: 'DISTDFE_COOLDOWN_ACTIVE',
      mode,
      cnpj: cnpjDigits,
      ultimoNsu: '0',
      documentos: [],
      cooldownMinutes: DISTDFE_COOLDOWN_MINUTES,
      retryAfterSeconds: cooldown.retryAfterSeconds,
      lastSyncAt: cooldown.lastSyncAt,
      nextAllowedAt: cooldown.nextAllowedAt,
      error: `Trava anti-consumo indevido SEFAZ (Rejeição 656): aguarde mais ${remainingMinutes} minuto(s) antes de sincronizar o DistDF-e novamente (intervalo mínimo obrigatório de ${DISTDFE_COOLDOWN_MINUTES} minutos).`,
    });
    return;
  }

  if (mode === 'simulacao_sandbox') {
    const stamp = recordDistDfeSync({ mode, cnpjDigits, nowMs });
    res.status(200).json({
      ok: true,
      mode: 'simulacao_sandbox',
      cnpj: cnpjDigits,
      ultimoNsu: '000000000000001',
      documentos: [],
      syncedAt: stamp.syncedAt,
      nextAllowedAt: stamp.nextAllowedAt,
      cooldownMinutes: DISTDFE_COOLDOWN_MINUTES,
      message:
        'Sincronização DistDF-e pronta no Simulador Local (Sandbox). Para listar notas reais emitidas contra seu CNPJ, selecione Homologação ou Produção em Configurações Fiscais.',
    });
    return;
  }

  try {
    const reqCfg = buildFocusNfeServerRequestConfig({
      mode,
      endpointPath: `/v2/nfes_recebidas?cnpj=${encodeURIComponent(cnpjDigits)}`,
      env: deps?.env || process.env,
    });
    if (!reqCfg.ok) {
      res.status(503).json({ error: reqCfg.error });
      return;
    }

    const remote = await callFocusNfeApi({
      url: reqCfg.url,
      method: 'GET',
      authHeader: reqCfg.authHeader,
      fetchImpl: deps?.fetchImpl,
    });

    const isSuccess = remote.httpStatus >= 200 && remote.httpStatus < 300;
    const rawList = Array.isArray(remote.data)
      ? remote.data
      : Array.isArray((remote.data as { documentos?: unknown[] }).documentos)
        ? (remote.data as { documentos: unknown[] }).documentos
        : [];
    const normalizedDocs = rawList
      .map((item) => normalizeDistDfeDocument(item))
      .filter((item): item is NormalizedDistDfeDocument => item !== null)
      .sort((a, b) => (b.dataEmissao || '').localeCompare(a.dataEmissao || ''));

    const maxVersao = normalizedDocs.reduce(
      (max, doc) => (doc.versao && doc.versao > max ? doc.versao : max),
      0
    );

    const failureMessage = extractFocusErrorMessage(
      remote.data,
      `Focus NFe retornou HTTP ${remote.httpStatus} na sincronização DistDF-e.`
    );

    // Só grava a trava de 65 minutos quando houve consulta efetiva à SEFAZ ou retorno 656/429
    // (erros 4xx de permissão/habilitação no painel da Focus NFe não devem travar o usuário por 65 min)
    const shouldLockCooldown =
      isSuccess ||
      remote.httpStatus === 429 ||
      /\b656\b/.test(failureMessage);
    const stamp = shouldLockCooldown
      ? recordDistDfeSync({ mode, cnpjDigits, nowMs })
      : null;

    const httpOutStatus = isSuccess
      ? 200
      : remote.httpStatus >= 400 && remote.httpStatus < 500
        ? 422
        : 502;

    res.status(httpOutStatus).json({
      ok: isSuccess,
      mode,
      cnpj: cnpjDigits,
      ultimoNsu: String(
        maxVersao > 0
          ? maxVersao
          : (remote.data as { versao?: unknown }).versao || '0'
      ),
      documentos: normalizedDocs,
      ...(stamp
        ? { syncedAt: stamp.syncedAt, nextAllowedAt: stamp.nextAllowedAt }
        : {}),
      cooldownMinutes: DISTDFE_COOLDOWN_MINUTES,
      ...(!isSuccess ? { error: failureMessage, focusHttpStatus: remote.httpStatus } : {}),
      message: isSuccess
        ? `Sincronização DistDF-e concluída na Focus NFe (${mode}): ${normalizedDocs.length} nota(s) localizada(s). Próxima consulta liberada após ${DISTDFE_COOLDOWN_MINUTES} minutos.`
        : failureMessage,
    });
  } catch (error) {
    res.status(502).json({
      error: 'Falha ao sincronizar DistDF-e na Focus NFe.',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function handleFiscalCancelar(
  req: VercelLikeRequest,
  res: VercelLikeResponse,
  deps?: FiscalHandlerRuntimeDeps
): Promise<void> {
  if (!applyFiscalCorsHeaders(req, res, 'POST')) return;
  if ((req.method || '').toUpperCase() !== 'POST') {
    res.status(405).json({ error: 'Método não permitido. Use POST.' });
    return;
  }

  const user = await authenticateAndRateLimitRequest(req, res, deps);
  if (!user) return;

  try {
    const body = await readJsonBodySafe(req);
    const rawRef = String(body.ref || '').trim();
    if (!isValidFiscalRef(rawRef)) {
      res.status(400).json({ error: 'Referência fiscal (ref) inválida.' });
      return;
    }

    const kind = body.kind === 'nfse' ? 'nfse' : 'nfe';
    const rawMode = String(body.mode || 'simulacao_sandbox').trim();
    const mode: FiscalOperationMode =
      rawMode === 'homologacao' || rawMode === 'producao'
        ? rawMode
        : 'simulacao_sandbox';

    const justCheck = validateFiscalCancelJustification(body.justificativa);
    if (!justCheck.ok) {
      res.status(422).json({ error: justCheck.error });
      return;
    }

    const sandboxStore = deps?.sandboxStore || sharedSandboxStore;
    if (mode === 'simulacao_sandbox') {
      const canceled = sandboxStore.cancel(rawRef, justCheck.value);
      if (!canceled) {
        // Permite cancelar também registros persistidos apenas no histórico local do navegador
        const nowIso = new Date().toISOString();
        const fallbackResult: FiscalCancelResult = {
          ok: true,
          ref: rawRef,
          kind,
          mode: 'simulacao_sandbox',
          status: 'cancelado',
          statusSefaz: '135',
          mensagemSefaz:
            'Cancelamento registrado no Simulador Local (Sandbox) para referência histórica.',
          protocolo: `135${String(Date.now()).slice(-12)}`,
          justificativa: justCheck.value,
          canceledAt: nowIso,
        };
        res.status(200).json(fallbackResult);
        return;
      }
      res.status(200).json(canceled);
      return;
    }

    const endpointPath =
      kind === 'nfse'
        ? `/v2/nfse/${encodeURIComponent(rawRef)}`
        : `/v2/nfe/${encodeURIComponent(rawRef)}`;
    const reqCfg = buildFocusNfeServerRequestConfig({
      mode,
      endpointPath,
      env: deps?.env || process.env,
    });

    if (!reqCfg.ok) {
      res.status(503).json({ error: reqCfg.error });
      return;
    }

    const remote = await callFocusNfeApi({
      url: reqCfg.url,
      method: 'DELETE',
      authHeader: reqCfg.authHeader,
      body: { justificativa: justCheck.value },
      fetchImpl: deps?.fetchImpl,
    });

    const isSuccess = remote.httpStatus >= 200 && remote.httpStatus < 300;
    const remoteStatus = normalizeFocusRemoteStatus(
      remote.data.status,
      remote.httpStatus
    );
    const canceledOk =
      isSuccess &&
      (remoteStatus === 'cancelado' ||
        String(remote.data.status_sefaz || '') === '135' ||
        String(remote.data.status || '').toLowerCase() === 'cancelado');

    const result: FiscalCancelResult = {
      ok: canceledOk,
      ref: rawRef,
      kind,
      mode,
      status: canceledOk ? 'cancelado' : remoteStatus,
      statusSefaz: String(remote.data.status_sefaz || remote.httpStatus),
      mensagemSefaz: extractFocusErrorMessage(
        remote.data,
        canceledOk
          ? `${kind.toUpperCase()} cancelada com sucesso na SEFAZ/Prefeitura.`
          : `Não foi possível cancelar a ${kind.toUpperCase()} na Focus NFe (HTTP ${remote.httpStatus}).`
      ),
      protocolo: extractFocusProtocol(remote.data),
      justificativa: justCheck.value,
      canceledAt: new Date().toISOString(),
    };

    res.status(canceledOk ? 200 : 422).json(result);
  } catch (error) {
    res.status(502).json({
      error: 'Erro ao processar cancelamento fiscal no servidor.',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function handleNfeCartaCorrecao(
  req: VercelLikeRequest,
  res: VercelLikeResponse,
  deps?: FiscalHandlerRuntimeDeps
): Promise<void> {
  if (!applyFiscalCorsHeaders(req, res, 'POST')) return;
  if ((req.method || '').toUpperCase() !== 'POST') {
    res.status(405).json({ error: 'Método não permitido. Use POST.' });
    return;
  }

  const user = await authenticateAndRateLimitRequest(req, res, deps);
  if (!user) return;

  try {
    const body = await readJsonBodySafe(req);
    const rawRef = String(body.ref || '').trim();
    if (!isValidFiscalRef(rawRef)) {
      res.status(400).json({ error: 'Referência fiscal (ref) inválida.' });
      return;
    }

    const rawMode = String(body.mode || 'simulacao_sandbox').trim();
    const mode: FiscalOperationMode =
      rawMode === 'homologacao' || rawMode === 'producao'
        ? rawMode
        : 'simulacao_sandbox';

    const corrCheck = validateNfeCorrectionText(body.correcao);
    if (!corrCheck.ok) {
      res.status(422).json({ error: corrCheck.error });
      return;
    }

    const sandboxStore = deps?.sandboxStore || sharedSandboxStore;
    if (mode === 'simulacao_sandbox') {
      const cce = sandboxStore.cartaCorrecao(rawRef, corrCheck.value);
      if (!cce) {
        const fallbackCce: FiscalCorrectionLetterResult = {
          ok: true,
          ref: rawRef,
          mode: 'simulacao_sandbox',
          status: 'autorizado',
          statusSefaz: '135',
          mensagemSefaz:
            'Carta de Correção (CC-e) registrada no Simulador Local (Sandbox).',
          numeroCartaCorrecao: 1,
          correcao: corrCheck.value,
          protocolo: `135CCE${String(Date.now()).slice(-9)}`,
          dataEvento: new Date().toISOString(),
        };
        res.status(200).json(fallbackCce);
        return;
      }
      res.status(cce.ok ? 200 : 422).json(cce);
      return;
    }

    const reqCfg = buildFocusNfeServerRequestConfig({
      mode,
      endpointPath: `/v2/nfe/${encodeURIComponent(rawRef)}/carta_correcao`,
      env: deps?.env || process.env,
    });

    if (!reqCfg.ok) {
      res.status(503).json({ error: reqCfg.error });
      return;
    }

    const remote = await callFocusNfeApi({
      url: reqCfg.url,
      method: 'POST',
      authHeader: reqCfg.authHeader,
      body: { correcao: corrCheck.value },
      fetchImpl: deps?.fetchImpl,
    });

    const isSuccess =
      remote.httpStatus >= 200 &&
      remote.httpStatus < 300 &&
      String(remote.data.status || '').toLowerCase() === 'autorizado';

    const numCce = Number(remote.data.numero_carta_correcao);
    const result: FiscalCorrectionLetterResult = {
      ok: isSuccess,
      ref: rawRef,
      mode,
      status: String(remote.data.status || (isSuccess ? 'autorizado' : 'erro_autorizacao')),
      statusSefaz: String(remote.data.status_sefaz || remote.httpStatus),
      mensagemSefaz: extractFocusErrorMessage(
        remote.data,
        isSuccess
          ? 'Carta de Correção Eletrônica (CC-e) autorizada pela SEFAZ.'
          : `Rejeição ao registrar Carta de Correção (HTTP ${remote.httpStatus}).`
      ),
      numeroCartaCorrecao: Number.isFinite(numCce) && numCce > 0 ? numCce : 1,
      correcao: corrCheck.value,
      protocolo: extractFocusProtocol(remote.data),
      dataEvento: new Date().toISOString(),
    };

    res.status(isSuccess ? 200 : 422).json(result);
  } catch (error) {
    res.status(502).json({
      error: 'Erro ao processar Carta de Correção (CC-e) no servidor.',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}
