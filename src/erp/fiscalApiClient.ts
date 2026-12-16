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

export interface StoredFiscalHistoryEntry {
  ref: string;
  entityType: 'order' | 'service_order';
  entityId: string;
  entityLabel: string;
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
  updatedAt: string;
}

export interface DistDfeConsultResponse {
  ok: boolean;
  mode: FiscalOperationMode;
  cnpj: string;
  ultimoNsu: string;
  documentos: Array<{
    chaveNfe: string;
    nomeEmitente: string;
    cnpjEmitente: string;
    valorTotal: number;
    dataEmissao: string;
    situacao: string;
  }>;
  message: string;
}

export const FISCAL_HISTORY_STORAGE_KEY = 'tem_de_tudo_fiscal_history_v1';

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
  const url = `/api/fiscal/nfe/consultar/${encodeURIComponent(params.ref)}?tipo=${encodeURIComponent(
    params.kind
  )}&mode=${encodeURIComponent(params.mode)}`;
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

export async function consultDistDfeViaBackend(
  config: FiscalConfig
): Promise<DistDfeConsultResponse> {
  const headers = await getAuthHeaders({ Accept: 'application/json' });
  const url = `/api/fiscal/distdfe/consultar?mode=${encodeURIComponent(
    config.mode
  )}&cnpj=${encodeURIComponent(config.cnpj)}`;
  const response = await fetch(url, {
    method: 'GET',
    headers,
  });
  const data = (await response.json().catch(() => null)) as
    | (DistDfeConsultResponse & { error?: string })
    | null;
  if (!response.ok || !data) {
    throw new Error(
      data?.error || `Falha na consulta DistDF-e (HTTP ${response.status}).`
    );
  }
  return data;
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
    throw new Error(
      `Não foi possível baixar o arquivo fiscal (HTTP ${response.status}).`
    );
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = params.filename;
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
