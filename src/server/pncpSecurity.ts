/**
 * Camada de segurança do proxy PNCP (`server.ts`):
 * - Autenticação obrigatória via Firebase ID Token (verificação criptográfica RS256
 *   contra as chaves públicas X.509 oficiais do Google SecureToken, validação de
 *   `aud`, `iss`, `sub`, `exp`, `iat` e `email_verified === true`).
 * - Validação estrita de parâmetros (`uf`, `modality`, `cnpj`, `ano`, `sequencial`).
 * - Rate limiting em memória por usuário autenticado (`uid`) e por IP de origem.
 */

import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export const ALLOWED_BRAZIL_UFS = new Set<string>([
  'ALL',
  'AC',
  'AL',
  'AM',
  'AP',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MG',
  'MS',
  'MT',
  'PA',
  'PB',
  'PE',
  'PI',
  'PR',
  'RJ',
  'RN',
  'RO',
  'RR',
  'RS',
  'SC',
  'SE',
  'SP',
  'TO',
]);

export const ALLOWED_PNCP_MODALITIES = new Set<string>([
  'ALL',
  'pregao_eletronico',
  'dispensa_eletronica',
  'inexigibilidade',
  'ata_registro_precos',
  'cotacao_direta',
]);

export interface VerifiedFirebaseToken {
  uid: string;
  email: string;
  emailVerified: boolean;
  exp: number;
  iat: number;
  aud: string;
  iss: string;
}

export interface FirebaseCertsCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

export interface VerifyFirebaseTokenDeps {
  fetchCerts?: () => Promise<{ certs: Record<string, string>; maxAgeSeconds: number }>;
  nowMs?: () => number;
  allowUnverifiedEmail?: boolean;
}

let sharedCertsCache: FirebaseCertsCache | null = null;

function decodeBase64UrlToBuffer(segment: string): Buffer {
  const padded = segment
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(segment.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64');
}

function parseMaxAgeFromCacheControl(headerValue: string | null): number {
  if (!headerValue) return 3600;
  const match = headerValue.match(/max-age=(\d+)/i);
  if (!match) return 3600;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 86400) : 3600;
}

async function fetchGoogleSecureTokenCerts(): Promise<{
  certs: Record<string, string>;
  maxAgeSeconds: number;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Falha ao obter chaves públicas Firebase (HTTP ${response.status}).`);
    }
    const certs = (await response.json()) as Record<string, string>;
    const maxAgeSeconds = parseMaxAgeFromCacheControl(
      response.headers.get('cache-control')
    );
    return { certs, maxAgeSeconds };
  } finally {
    clearTimeout(timer);
  }
}

export function resetFirebaseCertsCacheForTesting(): void {
  sharedCertsCache = null;
}

/**
 * Verifica criptograficamente um Firebase ID Token (JWT RS256) sem dependências externas.
 */
export async function verifyFirebaseIdToken(
  rawToken: string,
  expectedProjectId: string,
  deps?: VerifyFirebaseTokenDeps
): Promise<VerifiedFirebaseToken> {
  const token = String(rawToken || '').trim();
  const projectId = String(expectedProjectId || '').trim();
  if (!projectId) {
    throw new Error('Configuração ausente: projectId do Firebase não definido no servidor.');
  }

  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) {
    throw new Error('Token de autenticação malformado.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;

  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(decodeBase64UrlToBuffer(headerB64).toString('utf8')) as Record<
      string,
      unknown
    >;
    payload = JSON.parse(decodeBase64UrlToBuffer(payloadB64).toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    throw new Error('Cabeçalho ou payload do token inválido.');
  }

  if (header.alg !== 'RS256') {
    throw new Error('Algoritmo de assinatura JWT não permitido.');
  }
  const kid = typeof header.kid === 'string' ? header.kid.trim() : '';
  if (!kid) {
    throw new Error('Token sem identificador de chave (kid).');
  }

  const nowMs = deps?.nowMs ? deps.nowMs() : Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  let certsMap: Record<string, string>;
  if (deps?.fetchCerts) {
    const fetched = await deps.fetchCerts();
    certsMap = fetched.certs;
  } else {
    if (!sharedCertsCache || sharedCertsCache.expiresAtMs <= nowMs) {
      const fetched = await fetchGoogleSecureTokenCerts();
      sharedCertsCache = {
        certs: fetched.certs,
        expiresAtMs: nowMs + fetched.maxAgeSeconds * 1000,
      };
    }
    certsMap = sharedCertsCache.certs;
    if (!certsMap[kid]) {
      const fetched = await fetchGoogleSecureTokenCerts();
      sharedCertsCache = {
        certs: fetched.certs,
        expiresAtMs: nowMs + fetched.maxAgeSeconds * 1000,
      };
      certsMap = sharedCertsCache.certs;
    }
  }

  const publicCertPem = certsMap[kid];
  if (!publicCertPem || typeof publicCertPem !== 'string') {
    throw new Error('Chave pública (kid) não encontrada nas credenciais oficiais do Firebase.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureBuf = decodeBase64UrlToBuffer(signatureB64);
  const isSignatureValid = verifier.verify(publicCertPem, signatureBuf);
  if (!isSignatureValid) {
    throw new Error('Assinatura criptográfica do token Firebase inválida.');
  }

  const aud = typeof payload.aud === 'string' ? payload.aud : '';
  const iss = typeof payload.iss === 'string' ? payload.iss : '';
  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : 0;
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const emailVerified = payload.email_verified === true;

  if (aud !== projectId) {
    throw new Error('Token emitido para outro projeto Firebase (aud inválido).');
  }
  if (iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Emissor (iss) do token Firebase inválido.');
  }
  if (!sub || sub.length > 128) {
    throw new Error('Identificador de usuário (sub) inválido no token.');
  }
  if (!Number.isFinite(exp) || exp <= nowSec) {
    throw new Error('Sessão expirada. Faça login novamente.');
  }
  if (!Number.isFinite(iat) || iat > nowSec + 300) {
    throw new Error('Timestamp de emissão (iat) inválido no token.');
  }
  if (!email) {
    throw new Error('E-mail do usuário ausente no token.');
  }
  if (!emailVerified && !deps?.allowUnverifiedEmail) {
    throw new Error('E-mail do usuário não verificado.');
  }

  return {
    uid: sub,
    email,
    emailVerified,
    exp,
    iat,
    aud,
    iss,
  };
}

export interface PncpSearchValidatedQuery {
  uf: string;
  modality: string;
}

export function validatePncpSearchQuery(query: {
  uf?: unknown;
  modality?: unknown;
}): { ok: true; value: PncpSearchValidatedQuery } | { ok: false; error: string } {
  const rawUf = query.uf === undefined ? 'ALL' : String(query.uf).trim().toUpperCase();
  const rawModality =
    query.modality === undefined ? 'ALL' : String(query.modality).trim();

  if (!rawUf || !ALLOWED_BRAZIL_UFS.has(rawUf)) {
    return {
      ok: false,
      error: `Parâmetro "uf" inválido ("${rawUf.slice(0, 16)}"). Use ALL ou uma sigla estadual brasileira válida (ex.: BA, SP, MG).`,
    };
  }

  if (!rawModality || !ALLOWED_PNCP_MODALITIES.has(rawModality)) {
    return {
      ok: false,
      error: `Parâmetro "modality" inválido ("${rawModality.slice(0, 32)}"). Valores permitidos: ALL, pregao_eletronico, dispensa_eletronica, inexigibilidade, ata_registro_precos, cotacao_direta.`,
    };
  }

  return {
    ok: true,
    value: {
      uf: rawUf,
      modality: rawModality,
    },
  };
}

export function validatePncpPathParams(
  cnpj: string,
  ano: string,
  sequencial: string
): { cnpj: string; ano: number; sequencial: number } | null {
  const cleanCnpj = String(cnpj || '').trim();
  if (!/^\d{14}$/.test(cleanCnpj)) return null;
  if (!/^\d{4}$/.test(String(ano || '').trim())) return null;
  if (!/^\d{1,9}$/.test(String(sequencial || '').trim())) return null;
  const anoNum = Number.parseInt(ano, 10);
  const seqNum = Number.parseInt(sequencial, 10);
  if (
    !Number.isFinite(anoNum) ||
    anoNum < 2015 ||
    anoNum > 2099 ||
    !Number.isFinite(seqNum) ||
    seqNum < 1 ||
    seqNum > 999999999
  ) {
    return null;
  }
  return { cnpj: cleanCnpj, ano: anoNum, sequencial: seqNum };
}

export interface RateLimitCheckResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  retryAfterSeconds: number;
}

export interface InMemoryRateLimiter {
  check(key: string, nowMs?: number): RateLimitCheckResult;
  reset(): void;
}

/**
 * Rate limiter em memória por janela fixa/deslizante com limpeza periódica de chaves expiradas.
 */
export function createInMemoryRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  maxKeys?: number;
}): InMemoryRateLimiter {
  const windowMs = Math.max(1000, Math.floor(options.windowMs));
  const maxRequests = Math.max(1, Math.floor(options.maxRequests));
  const maxKeys = Math.max(100, Math.floor(options.maxKeys ?? 5000));
  const buckets = new Map<string, number[]>();

  return {
    check(key: string, nowMs = Date.now()): RateLimitCheckResult {
      const normalizedKey = String(key || 'anonymous').slice(0, 160);
      const cutoff = nowMs - windowMs;

      if (buckets.size > maxKeys) {
        for (const [k, timestamps] of buckets.entries()) {
          const active = timestamps.filter((t) => t > cutoff);
          if (active.length === 0) {
            buckets.delete(k);
          } else {
            buckets.set(k, active);
          }
        }
      }

      const existing = buckets.get(normalizedKey) || [];
      const recent = existing.filter((t) => t > cutoff);

      if (recent.length >= maxRequests) {
        const oldestActive = recent[0] ?? nowMs;
        const retryAfterMs = Math.max(1000, oldestActive + windowMs - nowMs);
        buckets.set(normalizedKey, recent);
        return {
          allowed: false,
          remaining: 0,
          limit: maxRequests,
          retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        };
      }

      recent.push(nowMs);
      buckets.set(normalizedKey, recent);
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - recent.length),
        limit: maxRequests,
        retryAfterSeconds: 0,
      };
    },
    reset() {
      buckets.clear();
    },
  };
}

export interface AuthenticatedPncpRequest extends Request {
  pncpAuthUser?: VerifiedFirebaseToken;
}

export function extractBearerToken(authHeader: unknown): string | null {
  if (typeof authHeader !== 'string') return null;
  const trimmed = authHeader.trim();
  if (!/^Bearer\s+/i.test(trimmed)) return null;
  const token = trimmed.replace(/^Bearer\s+/i, '').trim();
  return token.length > 0 ? token : null;
}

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

async function checkFirestoreAuthorizedStaffUid(params: {
  projectId: string;
  firestoreDatabaseId: string;
  uid: string;
  token: string;
}): Promise<boolean> {
  const { projectId, firestoreDatabaseId, uid, token } = params;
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
    const resp = await fetch(url, {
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

export function createPncpAuthMiddleware(options: {
  projectId: string;
  firestoreDatabaseId?: string;
  verifyToken?: (token: string, projectId: string) => Promise<VerifiedFirebaseToken>;
}) {
  const verifyFn =
    options.verifyToken ||
    ((token: string, projectId: string) => verifyFirebaseIdToken(token, projectId));

  return async (
    req: AuthenticatedPncpRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({
        error: 'Autenticação obrigatória. Envie um Firebase ID Token válido no cabeçalho Authorization: Bearer <token>.',
      });
      return;
    }

    try {
      const verified = await verifyFn(token, options.projectId);
      req.pncpAuthUser = verified;
      next();
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Token inválido.';
      // Se o token é criptograficamente válido mas email_verified == false (ex.: conta Hotmail
      // provisionada pelo Proprietário em /admins/{uid}), confirma diretamente no documento /admins/{uid}.
      if (
        !options.verifyToken &&
        options.firestoreDatabaseId &&
        detail.includes('não verificado')
      ) {
        try {
          const staffCandidate = await verifyFirebaseIdToken(
            token,
            options.projectId,
            { allowUnverifiedEmail: true }
          );
          const isAuthorizedStaff = await checkFirestoreAuthorizedStaffUid({
            projectId: options.projectId,
            firestoreDatabaseId: options.firestoreDatabaseId,
            uid: staffCandidate.uid,
            token,
          });
          if (isAuthorizedStaff) {
            req.pncpAuthUser = staffCandidate;
            next();
            return;
          }
        } catch {
          // Segue para 401 abaixo
        }
      }

      res.status(401).json({
        error: 'Token de autenticação inválido ou expirado.',
        detail,
      });
    }
  };
}

export function createPncpRateLimitMiddleware(limiter: InMemoryRateLimiter) {
  return (
    req: AuthenticatedPncpRequest,
    res: Response,
    next: NextFunction
  ): void => {
    const uid = req.pncpAuthUser?.uid;
    const ip =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0].trim()
        : '') ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';

    const key = uid ? `uid:${uid}` : `ip:${ip}`;
    const result = limiter.check(key);

    res.setHeader('X-RateLimit-Limit', String(result.limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json({
        error: 'Limite de requisições ao proxy PNCP excedido. Aguarde antes de tentar novamente.',
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return;
    }

    next();
  };
}
