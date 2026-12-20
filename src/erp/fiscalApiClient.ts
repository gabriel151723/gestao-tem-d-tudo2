/**
 * Cliente Frontend Autenticado para os endpoints fiscais do backend (`/api/fiscal/*`).
 *
 * Segurança:
 * - Nunca conhece, lê ou armazena tokens da Focus NFe.
 * - Envia exclusivamente o Firebase ID Token (`Authorization: Bearer <token>`) do usuário
 *   autenticado para o backend (`server.ts`), que centraliza validação, simulação e comunicação Focus NFe.
 */

import { auth } from '../firebase';
import type { FiscalConfig, FiscalOperationMode } from './fiscalConfigService';
import type {
  FiscalCancelResult,
  FiscalCorrectionLetterResult,
  FiscalDocumentKind,
  FiscalEmissionResult,
  NfeEmissionInput,
  NfseEmissionInput,
} from './focusNfeEngine';

export interface FiscalServerStatusResponse {
  ok: boolean;
  sandboxAvailable: boolean;
  homologacaoConfigured: boolean;
  producaoConfigured: boolean;
  distDfeReady: boolean;
}

export interface StoredFiscalCorrectionEntry {
  numero: number;
  correcao: string;
  protocolo?: string;
  dataEvento: string;
  mensagemSefaz?: string;
}

export interface StoredFiscalHistoryEntry {
  ref: string;
  entityType: 'order' | 'service_order';
  entityId: string;
  entityLabel: string;
  customerName?: string;
  customerDocument?: string;
  kind: FiscalDocumentKind;
  mode: FiscalOperationMode;
  status: FiscalEmissionResult['status'];
  statusSefaz: string;
  mensagemSefaz: string;
  numero: string;
  serie: string;
  chaveAcesso?: string;
  codigoVerificacao?: string;
  protocolo?: string;
  dataEmissao: string;
  valorTotal: number;
  xmlUrl?: string;
  danfeUrl?: string;
  cancelReason?: string;
  canceledAt?: string;
  cancelProtocol?: string;
  corrections?: StoredFiscalCorrectionEntry[];
  updatedAt: string;
}

export interface DistDfeReceivedDocument {
  chaveNfe: string;
  nomeEmitente: string;
  cnpjEmitente: string;
  valorTotal: number;
  dataEmissao: string;
  situacao: string;
  numero?: string;
  serie?: string;
  nfeCompleta?: boolean;
  manifestacao?: string;
  versao?: number;
}

export type DistDfeManifestType =
  | 'ciencia'
  | 'confirmacao'
  | 'desconhecimento'
  | 'nao_realizada';

export interface DistDfeManifestResult {
  ok: boolean;
  chaveNfe: string;
  tipo: DistDfeManifestType;
  status: string;
  statusSefaz: string;
  mensagemSefaz: string;
  protocolo?: string;
  dataManifesto?: string;
}

export interface DistDfeConsultResponse {
  ok: boolean;
  mode: FiscalOperationMode;
  cnpj: string;
  ultimoNsu: string;
  documentos: DistDfeReceivedDocument[];
  message: string;
  syncedAt?: string;
  lastSyncAt?: string;
  nextAllowedAt?: string;
  cooldownMinutes?: number;
  blockedByCooldown?: boolean;
  retryAfterSeconds?: number;
}

export interface CachedDistDfeState {
  mode: FiscalOperationMode;
  cnpj: string;
  ultimoNsu: string;
  syncedAt?: string;
  nextAllowedAt?: string;
  documentos: DistDfeReceivedDocument[];
}

export const FISCAL_HISTORY_STORAGE_KEY = 'tem_de_tudo_fiscal_history_v1';
export const DISTDFE_LAST_SYNC_STORAGE_KEY = 'tem_de_tudo_distdfe_last_sync_v1';
export const DISTDFE_CACHE_STORAGE_KEY = 'tem_de_tudo_distdfe_docs_cache_v1';

function readStoredDistDfeLastSync(key: string): string | undefined {
  if (typeof window === 'undefined' || !window.localStorage) return undefined;
  try {
    const raw = window.localStorage.getItem(DISTDFE_LAST_SYNC_STORAGE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const val = parsed?.[key];
    return typeof val === 'string' && val.trim() ? val.trim() : undefined;
  } catch {
    return undefined;
  }
}

function writeStoredDistDfeLastSync(key: string, isoTimestamp: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(DISTDFE_LAST_SYNC_STORAGE_KEY);
    const parsed =
      raw ? (JSON.parse(raw) as Record<string, string>) : {};
    parsed[key] = isoTimestamp;
    window.localStorage.setItem(
      DISTDFE_LAST_SYNC_STORAGE_KEY,
      JSON.stringify(parsed)
    );
  } catch {
    // ignora quota de armazenamento
  }
}

async function getAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error(
      'Sessão expirada ou usuário não autenticado. Faça login novamente para operar o módulo fiscal.'
    );
  }
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    ...(extra || {}),
  };
}

export async function fetchFiscalServerStatus(): Promise<FiscalServerStatusResponse> {
  const headers = await getAuthHeaders({ Accept: 'application/json' });
  const response = await fetch('/api/fiscal/status', {
    method: 'GET',
    headers,
  });
  const data = (await response.json().catch(() => ({}))) as Partial<FiscalServerStatusResponse> & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || `Falha ao verificar status fiscal (HTTP ${response.status}).`);
  }
  return {
    ok: true,
    sandboxAvailable: data.sandboxAvailable ?? true,
    homologacaoConfigured: Boolean(data.homologacaoConfigured),
    producaoConfigured: Boolean(data.producaoConfigured),
    distDfeReady: Boolean(data.distDfeReady),
  };
}

export async function emitNfeViaBackend(
  input: NfeEmissionInput
): Promise<FiscalEmissionResult> {
  const headers = await getAuthHeaders({
    'Content-Type': 'application/json',
    Accept: 'application/json',
  });
  const response = await fetch('/api/fiscal/nfe/emitir', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  const data = (await response.json().catch(() => null)) as
    | (Partial<FiscalEmissionResult> & { error?: string })
    | null;

  if (data && typeof data === 'object' && typeof data.status === 'string') {
    return data as FiscalEmissionResult;
  }

  throw new Error(
    data?.error || `Falha ao transmitir NF-e ao servidor (HTTP ${response.status}).`
  );
}

export async function emitNfseViaBackend(
  input: NfseEmissionInput
): Promise<FiscalEmissionResult> {
  const headers = await getAuthHeaders({
    'Content-Type': 'application/json',
    Accept: 'application/json',
  });
  const response = await fetch('/api/fiscal/nfse/emitir', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  const data = (await response.json().catch(() => null)) as
    | (Partial<FiscalEmissionResult> & { error?: string })
    | null;

  if (data && typeof data === 'object' && typeof data.status === 'string') {
    return data as FiscalEmissionResult;
  }

  throw new Error(
    data?.error || `Falha ao transmitir NFS-e ao servidor (HTTP ${response.status}).`
  );
}

export async function consultFiscalDocumentViaBackend(params: {
  ref: string;
  kind: FiscalDocumentKind;
  mode: FiscalOperationMode;
}): Promise<FiscalEmissionResult> {
  const headers = await getAuthHeaders({ Accept: 'application/json' });
  const url = `/api/fiscal/nfe/consultar?ref=${encodeURIComponent(
    params.ref
  )}&tipo=${encodeURIComponent(params.kind)}&mode=${encodeURIComponent(
    params.mode
  )}`;
  const response = await fetch(url, {
    method: 'GET',
    headers,
  });
  const data = (await response.json().catch(() => null)) as
    | (Partial<FiscalEmissionResult> & { error?: string })
    | null;

  if (!response.ok) {
    if (data && typeof data === 'object' && typeof data.mensagemSefaz === 'string') {
      return data as FiscalEmissionResult;
    }
    throw new Error(
      data?.error || `Não foi possível consultar a referência ${params.ref} (HTTP ${response.status}).`
    );
  }
  if (!data || typeof data.status !== 'string') {
    throw new Error('Resposta vazia ao consultar documento fiscal.');
  }
  return data as FiscalEmissionResult;
}

export async function cancelFiscalDocumentViaBackend(params: {
  ref: string;
  kind: FiscalDocumentKind;
  mode: FiscalOperationMode;
  justificativa: string;
}): Promise<FiscalCancelResult> {
  const headers = await getAuthHeaders({
    'Content-Type': 'application/json',
    Accept: 'application/json',
  });
  const response = await fetch('/api/fiscal/nfe/cancelar', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = (await response.json().catch(() => null)) as
    | (Partial<FiscalCancelResult> & { error?: string })
    | null;

  if (!response.ok || !data || !data.ok) {
    throw new Error(
      data?.mensagemSefaz ||
        data?.error ||
        `Não foi possível cancelar o documento ${params.ref} (HTTP ${response.status}).`
    );
  }
  return data as FiscalCancelResult;
}

export async function issueNfeCorrectionLetterViaBackend(params: {
  ref: string;
  mode: FiscalOperationMode;
  correcao: string;
}): Promise<FiscalCorrectionLetterResult> {
  const headers = await getAuthHeaders({
    'Content-Type': 'application/json',
    Accept: 'application/json',
  });
  const response = await fetch('/api/fiscal/nfe/carta-correcao', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = (await response.json().catch(() => null)) as
    | (Partial<FiscalCorrectionLetterResult> & { error?: string })
    | null;

  if (!response.ok || !data || !data.ok) {
    throw new Error(
      data?.mensagemSefaz ||
        data?.error ||
        `Não foi possível registrar Carta de Correção (HTTP ${response.status}).`
    );
  }
  return data as FiscalCorrectionLetterResult;
}

export async function syncDistDfeViaBackend(
  config: FiscalConfig
): Promise<DistDfeConsultResponse> {
  const headers = await getAuthHeaders({
    'Content-Type': 'application/json',
    Accept: 'application/json',
  });
  const cleanCnpj = String(config.cnpj || '').replace(/\D+/g, '');
  const storageKey = `${config.mode}:${cleanCnpj}`;
  const lastSyncAt = readStoredDistDfeLastSync(storageKey);

  const response = await fetch('/api/fiscal/distdfe/sincronizar', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'sync',
      mode: config.mode,
      cnpj: config.cnpj,
      ...(lastSyncAt ? { lastSyncAt } : {}),
    }),
  });
  const data = (await response.json().catch(() => null)) as
    | (DistDfeConsultResponse & { error?: string })
    | null;
  if (!response.ok || !data) {
    if (data?.blockedByCooldown && data.lastSyncAt) {
      writeStoredDistDfeLastSync(storageKey, data.lastSyncAt);
    }
    throw new Error(
      data?.error ||
        data?.message ||
        `Falha na sincronização DistDF-e (HTTP ${response.status}).`
    );
  }
  if (data.syncedAt) {
    writeStoredDistDfeLastSync(storageKey, data.syncedAt);
  }
  saveCachedDistDfeState(config.mode, cleanCnpj, {
    mode: config.mode,
    cnpj: cleanCnpj,
    ultimoNsu: data.ultimoNsu || '0',
    syncedAt: data.syncedAt,
    nextAllowedAt: data.nextAllowedAt,
    documentos: Array.isArray(data.documentos) ? data.documentos : [],
  });
  return data;
}

export const consultDistDfeViaBackend = syncDistDfeViaBackend;

export function loadCachedDistDfeState(
  mode: FiscalOperationMode,
  cnpj: string
): CachedDistDfeState | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  const cleanCnpj = String(cnpj || '').replace(/\D+/g, '');
  const storageKey = `${mode}:${cleanCnpj}`;
  try {
    const raw = window.localStorage.getItem(DISTDFE_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const all = JSON.parse(raw) as Record<string, CachedDistDfeState>;
    const entry = all?.[storageKey];
    if (!entry || !Array.isArray(entry.documentos)) return null;
    return entry;
  } catch {
    return null;
  }
}

export function saveCachedDistDfeState(
  mode: FiscalOperationMode,
  cnpj: string,
  incoming: CachedDistDfeState
): CachedDistDfeState {
  const cleanCnpj = String(cnpj || '').replace(/\D+/g, '');
  const storageKey = `${mode}:${cleanCnpj}`;
  const existing = loadCachedDistDfeState(mode, cleanCnpj);

  // Mescla documentos por chaveNfe mantendo a versão mais recente de cada nota
  const byKey = new Map<string, DistDfeReceivedDocument>();
  for (const doc of existing?.documentos || []) {
    if (doc?.chaveNfe) byKey.set(doc.chaveNfe, doc);
  }
  for (const doc of incoming.documentos || []) {
    if (!doc?.chaveNfe) continue;
    const prev = byKey.get(doc.chaveNfe);
    byKey.set(doc.chaveNfe, {
      ...(prev || {}),
      ...doc,
      manifestacao: doc.manifestacao || prev?.manifestacao,
      nfeCompleta: Boolean(doc.nfeCompleta || prev?.nfeCompleta),
    });
  }

  const merged: CachedDistDfeState = {
    mode,
    cnpj: cleanCnpj,
    ultimoNsu: incoming.ultimoNsu || existing?.ultimoNsu || '0',
    syncedAt: incoming.syncedAt || existing?.syncedAt,
    nextAllowedAt: incoming.nextAllowedAt || existing?.nextAllowedAt,
    documentos: Array.from(byKey.values()).sort((a, b) =>
      (b.dataEmissao || '').localeCompare(a.dataEmissao || '')
    ),
  };

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(DISTDFE_CACHE_STORAGE_KEY);
      const all = raw ? (JSON.parse(raw) as Record<string, CachedDistDfeState>) : {};
      all[storageKey] = merged;
      window.localStorage.setItem(DISTDFE_CACHE_STORAGE_KEY, JSON.stringify(all));
    } catch {
      // ignora quota de armazenamento
    }
  }
  return merged;
}

export async function manifestReceivedNfeViaBackend(params: {
  mode: FiscalOperationMode;
  chaveNfe: string;
  tipo: DistDfeManifestType;
  justificativa?: string;
}): Promise<DistDfeManifestResult> {
  const headers = await getAuthHeaders({
    'Content-Type': 'application/json',
    Accept: 'application/json',
  });
  const response = await fetch('/api/fiscal/distdfe/sincronizar', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'manifest',
      mode: params.mode,
      chaveNfe: params.chaveNfe,
      tipo: params.tipo,
      ...(params.justificativa ? { justificativa: params.justificativa } : {}),
    }),
  });
  const data = (await response.json().catch(() => null)) as
    | (DistDfeManifestResult & { error?: string })
    | null;
  if (!response.ok || !data || !data.ok) {
    throw new Error(
      data?.mensagemSefaz ||
        data?.error ||
        `Não foi possível registrar manifestação na SEFAZ (HTTP ${response.status}).`
    );
  }
  return data;
}

export async function fetchReceivedNfeXmlTextViaBackend(params: {
  mode: FiscalOperationMode;
  chaveNfe: string;
}): Promise<string> {
  const headers = await getAuthHeaders({
    Accept: 'application/xml, text/xml, application/json',
  });
  const url = `/api/fiscal/distdfe/sincronizar?action=xml&mode=${encodeURIComponent(
    params.mode
  )}&chaveNfe=${encodeURIComponent(params.chaveNfe)}`;
  const response = await fetch(url, {
    method: 'GET',
    headers,
  });
  if (!response.ok) {
    const errPayload = (await response.json().catch(() => null)) as
      | { error?: string }
      | null;
    throw new Error(
      errPayload?.error ||
        `Não foi possível baixar o XML da NF-e recebida (HTTP ${response.status}).`
    );
  }
  const buffer = await response.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('iso-8859-1').decode(buffer);
  }
}

/**
 * Baixa o XML ou DANFE/NFS-e autenticado do backend (ou de URL segura) usando Blob local,
 * sem utilizar `window.open` nem injetar HTML não sanitizado.
 */
export async function downloadFiscalArtifact(params: {
  url: string;
  filename: string;
}): Promise<void> {
  const isInternalApi = params.url.startsWith('/api/fiscal/');
  const headers = isInternalApi ? await getAuthHeaders() : undefined;
  const response = await fetch(params.url, {
    method: 'GET',
    headers,
  });
  if (!response.ok) {
    const errPayload = (await response.json().catch(() => null)) as
      | { error?: string }
      | null;
    throw new Error(
      errPayload?.error ||
        `Não foi possível baixar o arquivo fiscal (HTTP ${response.status}).`
    );
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  let finalFilename = params.filename;
  if (contentType.includes('application/pdf')) {
    finalFilename = finalFilename.replace(/\.(html|htm)$/i, '.pdf');
    if (!finalFilename.toLowerCase().endsWith('.pdf')) {
      finalFilename = `${finalFilename}.pdf`;
    }
  } else if (contentType.includes('text/html')) {
    finalFilename = finalFilename.replace(/\.pdf$/i, '.html');
  } else if (
    contentType.includes('application/xml') ||
    contentType.includes('text/xml')
  ) {
    finalFilename = finalFilename.replace(/\.(html|pdf)$/i, '.xml');
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = finalFilename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }
}

export function loadFiscalHistory(): StoredFiscalHistoryEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(FISCAL_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredFiscalHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export function upsertFiscalHistoryEntry(
  entry: StoredFiscalHistoryEntry
): StoredFiscalHistoryEntry[] {
  const current = loadFiscalHistory();
  const filtered = current.filter((item) => item.ref !== entry.ref);
  const next = [entry, ...filtered].slice(0, 200);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(
        FISCAL_HISTORY_STORAGE_KEY,
        JSON.stringify(next)
      );
    } catch {
      // ignora quota
    }
  }
  return next;
}

export function getFiscalHistoryForEntity(
  entityType: 'order' | 'service_order',
  entityId: string
): StoredFiscalHistoryEntry[] {
  return loadFiscalHistory().filter(
    (entry) => entry.entityType === entityType && entry.entityId === entityId
  );
}
