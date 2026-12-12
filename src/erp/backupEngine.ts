/**
 * Motor de Backup Corporativo Independente do Dispositivo (v2)
 *
 * Responsabilidades:
 * - Geração de snapshots estruturados e verificáveis por checksum determinístico
 * - Política de retenção automática de 14 dias em nuvem (Firestore `erp_backups`)
 * - Validação de arquivos JSON (v2 com checksum e compatibilidade de leitura com v1 legado)
 * - Prévia de restauração e detecção de conflitos (preservando registros mais recentes por padrão)
 * - Execução segura com captura automática de ponto de reversão (rollback) e relatório real por item
 */

import {
  Product,
  Order,
  SolicitacaoOrcamento,
  getLocalDateKeyYYYYMMDD,
  normalizeFirestoreProduct,
  normalizeSolicitacaoOrcamento,
  normalizeFirestoreOrder,
  toFirestoreProductPayload,
  toFirestoreProductInternalCostPayload,
  toFirestoreSolicitacaoPayload,
  toFirestoreOrderPayload,
  parseOrderTimestampMs,
} from './erpLogic';
import {
  normalizeRawToCanonicalQuote,
  serializeCanonicalToSolicitacaoDoc,
  serializeCanonicalToOrderMirrorDoc,
} from './canonicalContract';

export const BACKUP_SCHEMA_VERSION = 2;
export const BACKUP_RETENTION_DAYS = 14;
export const BACKUP_RETENTION_MS = BACKUP_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const MAX_BACKUP_PAYLOAD_BYTES = 780_000; // Margem segura abaixo do limite de 1 MB do Firestore

export type BackupSnapshotKind = 'daily' | 'manual' | 'pre_restore';

export interface BackupActor {
  uid: string;
  email: string;
}

export interface BackupProductEntry {
  id: string;
  updatedAtMs: number;
  data: Product;
}

export interface BackupQuoteEntry {
  canonicalId: string;
  updatedAtMs: number;
  version: number;
  protocol: string;
  customerName: string;
  canonicalStatus: string;
  solicitacao: SolicitacaoOrcamento;
  orderMirror?: Order;
}

export interface BackupSnapshotSummary {
  productsCount: number;
  quotesCount: number;
  ordersCount: number;
  estimatedBytes: number;
}

export interface ErpCloudBackupDocument {
  id: string;
  schemaVersion: number;
  kind: BackupSnapshotKind;
  backupDateKey: string;
  createdAt: string;
  createdAtMs: number;
  expiresAtMs: number;
  actorUid: string;
  actorEmail: string;
  label: string;
  checksum: string;
  summary: BackupSnapshotSummary;
  products: BackupProductEntry[];
  quotes: BackupQuoteEntry[];
}

export interface BackupJsonValidationResult {
  valid: boolean;
  isLegacyV1?: boolean;
  checksumVerified?: boolean;
  error?: string;
  snapshot?: ErpCloudBackupDocument;
}

export type RestoreItemAction =
  | 'create_new'
  | 'update_from_backup'
  | 'conflict_live_newer'
  | 'skip_identical';

export interface RestoreDiffItem {
  collection: 'products' | 'solicitacoes_orcamento';
  id: string;
  label: string;
  action: RestoreItemAction;
  backupUpdatedAtMs: number;
  liveUpdatedAtMs: number | null;
  backupVersion?: number;
  liveVersion?: number;
  reason: string;
}

export interface RestorePreviewPlan {
  snapshotId: string;
  snapshotLabel: string;
  snapshotCreatedAt: string;
  snapshotChecksum: string;
  checksumVerified: boolean;
  isLegacyV1: boolean;
  items: RestoreDiffItem[];
  counts: {
    totalInBackup: number;
    newRecords: number;
    updatesFromNewerBackup: number;
    conflictsLiveNewer: number;
    identicalSkipped: number;
  };
  snapshot: ErpCloudBackupDocument;
}

export interface RestoreProgressEvent {
  phase: 'creating_safety_snapshot' | 'applying_records' | 'completed';
  processed: number;
  total: number;
  currentLabel: string;
}

export interface RestoreItemExecutionResult {
  collection: 'products' | 'solicitacoes_orcamento';
  id: string;
  label: string;
  outcome:
    | 'restored'
    | 'overwritten_newer'
    | 'preserved_newer'
    | 'skipped_identical'
    | 'failed';
  errorMessage?: string;
}

export interface RestoreExecutionReport {
  ok: boolean;
  snapshotId: string;
  snapshotLabel: string;
  executedAt: string;
  rollbackSnapshotId: string | null;
  rollbackAvailable: boolean;
  rollbackPayload: ErpCloudBackupDocument | null;
  summary: {
    restoredCount: number;
    overwrittenNewerCount: number;
    preservedNewerCount: number;
    skippedIdenticalCount: number;
    failedCount: number;
  };
  itemResults: RestoreItemExecutionResult[];
}

export interface BackupRestorePersistenceAdapter {
  saveBackupSnapshot(doc: ErpCloudBackupDocument): Promise<void>;
  writeProduct(docId: string, payload: Record<string, unknown>): Promise<void>;
  writeProductInternalCost?(
    docId: string,
    payload: Record<string, unknown>
  ): Promise<void>;
  writeQuoteAndMirror(
    canonicalId: string,
    solicitacaoPayload: Record<string, unknown>,
    orderMirrorPayload: Record<string, unknown>
  ): Promise<void>;
  deleteProduct?(docId: string): Promise<void>;
  deleteProductInternalCost?(docId: string): Promise<void>;
}

/**
 * Hash determinístico FNV-1a duplo (64 bits hex) sobre string UTF-8.
 * Funciona de forma síncrona em browser e Node sem dependências externas.
 */
export function computeDeterministicChecksum(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (code + i) & 0xffff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `fnv2-${part1}${part2}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Remove recursivamente propriedades `undefined` de objetos e arrays para garantir
 * compatibilidade estrita com o Firestore (`setDoc` rejeita valores `undefined`).
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString() as unknown as T;
  }
  if (
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString() as unknown as T;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v !== undefined) {
      clean[k] = stripUndefinedDeep(v);
    }
  }
  return clean as T;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
    .join(',')}}`;
}

export function computeBackupPayloadChecksum(
  products: BackupProductEntry[],
  quotes: BackupQuoteEntry[]
): string {
  const normalized = {
    products: [...products]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((p) => ({ id: p.id, data: p.data })),
    quotes: [...quotes]
      .sort((a, b) => a.canonicalId.localeCompare(b.canonicalId))
      .map((q) => ({
        canonicalId: q.canonicalId,
        version: q.version,
        canonicalStatus: q.canonicalStatus,
        solicitacao: q.solicitacao,
      })),
  };
  return computeDeterministicChecksum(stableStringify(normalized));
}

function extractProductUpdatedAtMs(product: Product, fallbackMs: number): number {
  const raw = product as Product & { updatedAtMs?: number };
  if (
    typeof raw.updatedAtMs === 'number' &&
    Number.isFinite(raw.updatedAtMs) &&
    raw.updatedAtMs > 0
  ) {
    return raw.updatedAtMs;
  }
  return fallbackMs;
}

function extractQuoteUpdatedAtMs(
  sol: SolicitacaoOrcamento,
  order?: Order
): number {
  const candidates = [
    sol.updatedAtMs,
    order?.updatedAtMs,
    sol.timestamp_ms,
    order?.createdAtMs,
    order ? parseOrderTimestampMs(order) ?? undefined : undefined,
  ];
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val;
    }
  }
  return 0;
}

function sanitizeBackupDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
  return cleaned || `backup-${Date.now()}`;
}

/**
 * Monta um snapshot completo e verificável de Produtos e Cotações Canônicas.
 * Deduplica espelhos (`orders`) por `canonicalId` para impedir registros duplicados no backup.
 */
export function buildErpBackupDocument(params: {
  products: Product[];
  solicitacoes: SolicitacaoOrcamento[];
  orders: Order[];
  kind: BackupSnapshotKind;
  actor: BackupActor;
  label?: string;
  now?: Date;
  customId?: string;
}): ErpCloudBackupDocument {
  const nowDate = params.now ?? new Date();
  const nowMs = nowDate.getTime();
  const dateKey = getLocalDateKeyYYYYMMDD(nowDate);
  const expiresAtMs = nowMs + BACKUP_RETENTION_MS;

  const productEntries: BackupProductEntry[] = params.products
    .filter((p) => !p.demo)
    .map((prod) => ({
      id: prod.id,
      updatedAtMs: extractProductUpdatedAtMs(prod, nowMs),
      data: { ...prod, demo: false },
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const orderByCanonical = new Map<string, Order>();
  for (const ord of params.orders) {
    const key = (ord.canonicalId || ord.solicitacaoId || ord.id || '').trim();
    if (key) {
      orderByCanonical.set(key, ord);
    }
  }

  const quoteEntriesMap = new Map<string, BackupQuoteEntry>();

  for (const sol of params.solicitacoes) {
    const canonicalId = (sol.canonicalId || sol.id || '').trim();
    if (!canonicalId) continue;
    const mirror = orderByCanonical.get(canonicalId);
    quoteEntriesMap.set(canonicalId, {
      canonicalId,
      updatedAtMs: extractQuoteUpdatedAtMs(sol, mirror),
      version: Math.max(1, Number(sol.version ?? mirror?.version ?? 1) || 1),
      protocol: sol.protocolo || mirror?.protocol || canonicalId,
      customerName: sol.nome_cliente || mirror?.customerName || 'Cliente',
      canonicalStatus: sol.canonicalStatus || mirror?.canonicalStatus || 'novo_pedido',
      solicitacao: { ...sol, id: canonicalId, canonicalId },
      ...(mirror ? { orderMirror: { ...mirror, canonicalId } } : {}),
    });
  }

  // Inclui eventuais pedidos standalone em `orders` que ainda não existam em `solicitacoes_orcamento`
  for (const ord of params.orders) {
    const canonicalId = (ord.canonicalId || ord.solicitacaoId || ord.id || '').trim();
    if (!canonicalId || quoteEntriesMap.has(canonicalId)) continue;
    const syntheticSol = normalizeSolicitacaoOrcamento(canonicalId, {
      id: canonicalId,
      canonicalId,
      protocol: ord.protocol,
      protocolo: ord.protocol,
      nome_cliente: ord.customerName,
      whatsapp: ord.customerPhone,
      cidade: ord.cityState,
      dados_veiculo: ord.vehicleInfo,
      peca_solicitada: ord.items
        .map((it) => `${it.name} (Qtd: ${it.quantity})`)
        .join(' | '),
      status:
        ord.canonicalStatus === 'venda_concluida'
          ? 'fechado'
          : ord.canonicalStatus === 'cancelado'
            ? 'cancelado'
            : ord.canonicalStatus === 'proposta_enviada_confirmada' ||
                ord.canonicalStatus === 'aguardando_cliente'
              ? 'respondido'
              : 'pendente',
      canonicalStatus: ord.canonicalStatus,
      version: ord.version ?? 1,
      updatedAtMs: ord.updatedAtMs ?? ord.createdAtMs ?? nowMs,
      timestamp_ms: ord.createdAtMs ?? nowMs,
      preco_final: ord.finalTotal,
      frete: ord.freightCost,
      desconto_percentual: ord.discountPercent,
      condicoes_pagamento: ord.paymentTerms,
      prazo_entrega: ord.deliveryLeadTime,
      observacoes: ord.notes,
      itens_proposta: ord.items,
      estoque_baixado: ord.stockDeducted,
    });
    quoteEntriesMap.set(canonicalId, {
      canonicalId,
      updatedAtMs: extractQuoteUpdatedAtMs(syntheticSol, ord),
      version: Math.max(1, Number(ord.version ?? 1) || 1),
      protocol: ord.protocol,
      customerName: ord.customerName,
      canonicalStatus: ord.canonicalStatus || 'novo_pedido',
      solicitacao: syntheticSol,
      orderMirror: { ...ord, canonicalId },
    });
  }

  const quoteEntries = Array.from(quoteEntriesMap.values()).sort((a, b) =>
    a.canonicalId.localeCompare(b.canonicalId)
  );

  const sanitizedProducts = stripUndefinedDeep(productEntries);
  const sanitizedQuotes = stripUndefinedDeep(quoteEntries);
  const checksum = computeBackupPayloadChecksum(
    sanitizedProducts,
    sanitizedQuotes
  );

  const defaultId =
    params.kind === 'daily'
      ? `backup-daily-${dateKey}`
      : params.kind === 'pre_restore'
        ? `backup-prerestore-${nowMs}`
        : `backup-manual-${dateKey}-${nowMs}`;

  const defaultLabel =
    params.kind === 'daily'
      ? `Snapshot Diário (${dateKey})`
      : params.kind === 'pre_restore'
        ? `Ponto de Segurança Pré-Restauração (${nowDate.toLocaleString('pt-BR')})`
        : `Snapshot Manual (${nowDate.toLocaleString('pt-BR')})`;

  const baseDoc: ErpCloudBackupDocument = stripUndefinedDeep({
    id: sanitizeBackupDocId(params.customId || defaultId),
    schemaVersion: BACKUP_SCHEMA_VERSION,
    kind: params.kind,
    backupDateKey: dateKey,
    createdAt: nowDate.toISOString(),
    createdAtMs: nowMs,
    expiresAtMs,
    actorUid: params.actor.uid || 'admin',
    actorEmail: params.actor.email || 'admin@temdetudo.local',
    label: (params.label || defaultLabel).slice(0, 180),
    checksum,
    summary: {
      productsCount: sanitizedProducts.length,
      quotesCount: sanitizedQuotes.length,
      ordersCount: sanitizedQuotes.length,
      estimatedBytes: 0,
    },
    products: sanitizedProducts,
    quotes: sanitizedQuotes,
  });

  const estimatedBytes = new TextEncoder().encode(JSON.stringify(baseDoc)).length;
  baseDoc.summary.estimatedBytes = estimatedBytes;

  return baseDoc;
}

/**
 * Identifica snapshots expirados segundo a política de retenção de 14 dias.
 */
export function computeExpiredBackupIds(
  snapshots: Array<Pick<ErpCloudBackupDocument, 'id' | 'createdAtMs' | 'expiresAtMs'>>,
  nowMs: number = Date.now(),
  retentionDays: number = BACKUP_RETENTION_DAYS
): string[] {
  const cutoffMs = nowMs - retentionDays * 24 * 60 * 60 * 1000;
  return snapshots
    .filter((snap) => {
      const expiresAt =
        typeof snap.expiresAtMs === 'number' && snap.expiresAtMs > 0
          ? snap.expiresAtMs
          : snap.createdAtMs + retentionDays * 24 * 60 * 60 * 1000;
      return expiresAt < nowMs || snap.createdAtMs < cutoffMs;
    })
    .map((snap) => snap.id);
}

/**
 * Verifica se um snapshot em nuvem mantém integridade intacta pelo checksum.
 */
export function verifyBackupSnapshotIntegrity(
  snapshot: ErpCloudBackupDocument
): boolean {
  if (!snapshot || !Array.isArray(snapshot.products) || !Array.isArray(snapshot.quotes)) {
    return false;
  }
  const recomputed = computeBackupPayloadChecksum(
    snapshot.products,
    snapshot.quotes
  );
  return snapshot.checksum === recomputed;
}

/**
 * Valida e converte um arquivo JSON de backup (suporta formato v2 com checksum e legado v1).
 */
export function parseAndVerifyBackupJson(
  rawText: string
): BackupJsonValidationResult {
  if (!rawText || !rawText.trim()) {
    return { valid: false, error: 'O arquivo de backup está vazio.' };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return {
      valid: false,
      error: 'Arquivo JSON inválido ou corrompido (falha na leitura sintática).',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, error: 'Estrutura raiz de backup inválida.' };
  }

  // Formato v2 (com checksum e entradas tipadas)
  if (
    parsed.schemaVersion === BACKUP_SCHEMA_VERSION &&
    Array.isArray(parsed.products) &&
    Array.isArray(parsed.quotes)
  ) {
    const candidate = parsed as unknown as ErpCloudBackupDocument;
    const checksumOk = verifyBackupSnapshotIntegrity(candidate);
    if (!checksumOk) {
      return {
        valid: false,
        checksumVerified: false,
        error:
          'Falha de integridade (checksum divergente): o arquivo JSON foi alterado ou está corrompido.',
      };
    }
    return {
      valid: true,
      isLegacyV1: false,
      checksumVerified: true,
      snapshot: candidate,
    };
  }

  // Retrocompatibilidade de leitura com Backup v1 legado (`data.products`, `data.orders`, `data.solicitacoes`)
  const legacyData = parsed.data as Record<string, unknown> | undefined;
  if (
    legacyData &&
    typeof legacyData === 'object' &&
    Array.isArray(legacyData.products)
  ) {
    const rawProducts = legacyData.products as Record<string, unknown>[];
    const rawOrders = Array.isArray(legacyData.orders)
      ? (legacyData.orders as Record<string, unknown>[])
      : [];
    const rawSolicitacoes = Array.isArray(legacyData.solicitacoes)
      ? (legacyData.solicitacoes as Record<string, unknown>[])
      : [];

    const normalizedProducts = rawProducts.map((p, idx) =>
      normalizeFirestoreProduct(String(p.id || p.sku || `prod-${idx + 1}`), p)
    );
    const normalizedOrders = rawOrders.map((o, idx) =>
      normalizeFirestoreOrder(String(o.id || `ord-${idx + 1}`), o)
    );
    const normalizedSolicitacoes = rawSolicitacoes.map((s, idx) =>
      normalizeSolicitacaoOrcamento(String(s.id || `sol-${idx + 1}`), s)
    );

    const parsedCreatedMs =
      typeof parsed.generatedAt === 'string' && !Number.isNaN(Date.parse(parsed.generatedAt))
        ? Date.parse(parsed.generatedAt)
        : Date.now();

    const converted = buildErpBackupDocument({
      products: normalizedProducts,
      solicitacoes: normalizedSolicitacoes,
      orders: normalizedOrders,
      kind: 'manual',
      actor: { uid: 'legacy-import', email: 'importacao-v1@temdetudo.local' },
      label: `Arquivo JSON Legado v1 (${String(parsed.backupDateKey || 'sem data')})`,
      now: new Date(parsedCreatedMs),
      customId: `backup-json-v1-${parsedCreatedMs}`,
    });

    return {
      valid: true,
      isLegacyV1: true,
      checksumVerified: false,
      snapshot: converted,
    };
  }

  return {
    valid: false,
    error:
      'Estrutura de backup não reconhecida. Utilize um arquivo .JSON exportado pelo ERP Tem de Tudo.',
  };
}

function areProductsEquivalent(a: Product, b: Product): boolean {
  return (
    a.sku === b.sku &&
    a.name === b.name &&
    a.oem === b.oem &&
    a.category === b.category &&
    a.system === b.system &&
    a.application === b.application &&
    Number(a.stock || 0) === Number(b.stock || 0) &&
    Boolean(a.madeToOrder) === Boolean(b.madeToOrder) &&
    Number(a.costPrice ?? 0) === Number(b.costPrice ?? 0) &&
    Number(a.referencePrice ?? 0) === Number(b.referencePrice ?? 0)
  );
}

function areQuotesEquivalent(
  backupEntry: BackupQuoteEntry,
  liveSol: SolicitacaoOrcamento | undefined,
  liveOrder: Order | undefined
): boolean {
  if (!liveSol && !liveOrder) return false;
  const liveStatus =
    liveSol?.canonicalStatus || liveOrder?.canonicalStatus || 'novo_pedido';
  const liveVersion = Math.max(
    1,
    Number(liveSol?.version ?? liveOrder?.version ?? 1) || 1
  );
  const liveTotal = Number(
    liveSol?.preco_final ?? liveOrder?.finalTotal ?? 0
  );
  const backupTotal = Number(
    backupEntry.solicitacao.preco_final ?? backupEntry.orderMirror?.finalTotal ?? 0
  );
  return (
    backupEntry.canonicalStatus === liveStatus &&
    backupEntry.version === liveVersion &&
    Math.abs(backupTotal - liveTotal) < 0.005 &&
    Boolean(backupEntry.solicitacao.estoque_baixado) ===
      Boolean(liveSol?.estoque_baixado ?? liveOrder?.stockDeducted)
  );
}

/**
 * Gera a prévia detalhada da restauração com detecção de conflitos
 * comparando o snapshot com os dados atuais persistidos no ERP.
 */
export function analyzeBackupRestorePlan(
  snapshot: ErpCloudBackupDocument,
  currentState: {
    products: Product[];
    solicitacoes: SolicitacaoOrcamento[];
    orders: Order[];
  },
  options?: { isLegacyV1?: boolean; checksumVerified?: boolean }
): RestorePreviewPlan {
  const checksumVerified =
    options?.checksumVerified ?? verifyBackupSnapshotIntegrity(snapshot);
  const isLegacyV1 = Boolean(options?.isLegacyV1);

  const liveProductMap = new Map<string, Product>();
  for (const prod of currentState.products) {
    liveProductMap.set(prod.id, prod);
  }

  const liveSolMap = new Map<string, SolicitacaoOrcamento>();
  for (const sol of currentState.solicitacoes) {
    const key = (sol.canonicalId || sol.id || '').trim();
    if (key) liveSolMap.set(key, sol);
  }

  const liveOrderMap = new Map<string, Order>();
  for (const ord of currentState.orders) {
    const key = (ord.canonicalId || ord.solicitacaoId || ord.id || '').trim();
    if (key) liveOrderMap.set(key, ord);
  }

  const items: RestoreDiffItem[] = [];

  for (const entry of snapshot.products) {
    const live = liveProductMap.get(entry.id);
    const label = `${entry.data.sku} — ${entry.data.name}`;

    if (!live) {
      items.push({
        collection: 'products',
        id: entry.id,
        label,
        action: 'create_new',
        backupUpdatedAtMs: entry.updatedAtMs,
        liveUpdatedAtMs: null,
        reason: 'Peça ausente no banco atual; será recriada.',
      });
      continue;
    }

    if (areProductsEquivalent(entry.data, live)) {
      items.push({
        collection: 'products',
        id: entry.id,
        label,
        action: 'skip_identical',
        backupUpdatedAtMs: entry.updatedAtMs,
        liveUpdatedAtMs: extractProductUpdatedAtMs(live, Date.now()),
        reason: 'Dados idênticos ao estado atual; nenhuma gravação necessária.',
      });
      continue;
    }

    const liveUpdatedMs = extractProductUpdatedAtMs(live, Date.now());
    const liveIsNewer = liveUpdatedMs > entry.updatedAtMs;

    items.push({
      collection: 'products',
      id: entry.id,
      label,
      action: liveIsNewer ? 'conflict_live_newer' : 'update_from_backup',
      backupUpdatedAtMs: entry.updatedAtMs,
      liveUpdatedAtMs: liveUpdatedMs,
      reason: liveIsNewer
        ? `Registro atual (estoque ${live.stock} un.) é mais recente que o backup (estoque ${entry.data.stock} un.). Preservado por padrão.`
        : `Backup possui estado mais recente (estoque ${entry.data.stock} un. vs ${live.stock} un.).`,
    });
  }

  for (const entry of snapshot.quotes) {
    const liveSol = liveSolMap.get(entry.canonicalId);
    const liveOrder = liveOrderMap.get(entry.canonicalId);
    const label = `${entry.protocol} — ${entry.customerName}`;

    if (!liveSol && !liveOrder) {
      items.push({
        collection: 'solicitacoes_orcamento',
        id: entry.canonicalId,
        label,
        action: 'create_new',
        backupUpdatedAtMs: entry.updatedAtMs,
        liveUpdatedAtMs: null,
        backupVersion: entry.version,
        reason: 'Orçamento ausente no banco atual; será restaurado com espelho.',
      });
      continue;
    }

    const liveUpdatedMs = liveSol
      ? extractQuoteUpdatedAtMs(liveSol, liveOrder)
      : liveOrder?.updatedAtMs ?? liveOrder?.createdAtMs ?? 0;
    const liveVersion = Math.max(
      1,
      Number(liveSol?.version ?? liveOrder?.version ?? 1) || 1
    );

    if (areQuotesEquivalent(entry, liveSol, liveOrder)) {
      items.push({
        collection: 'solicitacoes_orcamento',
        id: entry.canonicalId,
        label,
        action: 'skip_identical',
        backupUpdatedAtMs: entry.updatedAtMs,
        liveUpdatedAtMs: liveUpdatedMs,
        backupVersion: entry.version,
        liveVersion,
        reason: 'Orçamento já está sincronizado com o mesmo status e versão.',
      });
      continue;
    }

    const liveIsNewer =
      liveVersion > entry.version || liveUpdatedMs > entry.updatedAtMs;

    items.push({
      collection: 'solicitacoes_orcamento',
      id: entry.canonicalId,
      label,
      action: liveIsNewer ? 'conflict_live_newer' : 'update_from_backup',
      backupUpdatedAtMs: entry.updatedAtMs,
      liveUpdatedAtMs: liveUpdatedMs,
      backupVersion: entry.version,
      liveVersion,
      reason: liveIsNewer
        ? `Versão atual no Firestore (v${liveVersion}) é mais recente que o backup (v${entry.version}). Preservado por padrão.`
        : `Backup (v${entry.version}) é igual ou mais recente que a versão atual (v${liveVersion}).`,
    });
  }

  return {
    snapshotId: snapshot.id,
    snapshotLabel: snapshot.label,
    snapshotCreatedAt: snapshot.createdAt,
    snapshotChecksum: snapshot.checksum,
    checksumVerified,
    isLegacyV1,
    items,
    counts: {
      totalInBackup: items.length,
      newRecords: items.filter((i) => i.action === 'create_new').length,
      updatesFromNewerBackup: items.filter(
        (i) => i.action === 'update_from_backup'
      ).length,
      conflictsLiveNewer: items.filter(
        (i) => i.action === 'conflict_live_newer'
      ).length,
      identicalSkipped: items.filter((i) => i.action === 'skip_identical')
        .length,
    },
    snapshot,
  };
}

/**
 * Executa a restauração item a item com:
 * 1. Criação automática de ponto de segurança pré-restauração (para Rollback)
 * 2. Proteção estrita contra sobrescrita não confirmada de registros mais recentes
 * 3. Relatório fiel do resultado real de cada gravação (sem falsa confirmação)
 */
export async function executeSafeRestoreWithAdapter(params: {
  plan: RestorePreviewPlan;
  currentState: {
    products: Product[];
    solicitacoes: SolicitacaoOrcamento[];
    orders: Order[];
  };
  adapter: BackupRestorePersistenceAdapter;
  actor: BackupActor;
  overwriteNewerRecords: boolean;
  explicitOverwriteConfirmed: boolean;
  onProgress?: (event: RestoreProgressEvent) => void;
}): Promise<RestoreExecutionReport> {
  const {
    plan,
    currentState,
    adapter,
    actor,
    overwriteNewerRecords,
    explicitOverwriteConfirmed,
    onProgress,
  } = params;

  const allowForceOverwrite =
    Boolean(overwriteNewerRecords) && Boolean(explicitOverwriteConfirmed);

  // 1. Cria ponto de segurança pré-restauração para permitir Rollback
  let rollbackSnapshotId: string | null = null;
  let rollbackPayload: ErpCloudBackupDocument | null = null;

  onProgress?.({
    phase: 'creating_safety_snapshot',
    processed: 0,
    total: plan.items.length,
    currentLabel: 'Gravando ponto de segurança pré-restauração...',
  });

  try {
    const preRestoreDoc = buildErpBackupDocument({
      products: currentState.products,
      solicitacoes: currentState.solicitacoes,
      orders: currentState.orders,
      kind: 'pre_restore',
      actor,
      label: `Pré-Restauração automática (antes de ${plan.snapshotLabel})`,
    });
    await adapter.saveBackupSnapshot(preRestoreDoc);
    rollbackSnapshotId = preRestoreDoc.id;
    rollbackPayload = preRestoreDoc;
  } catch {
    // Se não for possível gravar o snapshot pré-restauração na nuvem, ainda mantemos em memória para reversão imediata
    const fallbackPreRestore = buildErpBackupDocument({
      products: currentState.products,
      solicitacoes: currentState.solicitacoes,
      orders: currentState.orders,
      kind: 'pre_restore',
      actor,
      label: `Pré-Restauração em sessão (antes de ${plan.snapshotLabel})`,
    });
    rollbackSnapshotId = fallbackPreRestore.id;
    rollbackPayload = fallbackPreRestore;
  }

  const productEntryMap = new Map(
    plan.snapshot.products.map((p) => [p.id, p])
  );
  const quoteEntryMap = new Map(
    plan.snapshot.quotes.map((q) => [q.canonicalId, q])
  );

  const itemResults: RestoreItemExecutionResult[] = [];
  let restoredCount = 0;
  let overwrittenNewerCount = 0;
  let preservedNewerCount = 0;
  let skippedIdenticalCount = 0;
  let failedCount = 0;

  for (let idx = 0; idx < plan.items.length; idx += 1) {
    const diffItem = plan.items[idx];
    onProgress?.({
      phase: 'applying_records',
      processed: idx,
      total: plan.items.length,
      currentLabel: diffItem.label,
    });

    if (diffItem.action === 'skip_identical') {
      skippedIdenticalCount += 1;
      itemResults.push({
        collection: diffItem.collection,
        id: diffItem.id,
        label: diffItem.label,
        outcome: 'skipped_identical',
      });
      continue;
    }

    if (diffItem.action === 'conflict_live_newer' && !allowForceOverwrite) {
      preservedNewerCount += 1;
      itemResults.push({
        collection: diffItem.collection,
        id: diffItem.id,
        label: diffItem.label,
        outcome: 'preserved_newer',
      });
      continue;
    }

    try {
      if (diffItem.collection === 'products') {
        const entry = productEntryMap.get(diffItem.id);
        if (!entry) {
          throw new Error('Registro de produto não encontrado no snapshot.');
        }
        const payload = toFirestoreProductPayload(entry.data);
        await adapter.writeProduct(
          payload.id,
          payload as unknown as Record<string, unknown>
        );
        if (
          adapter.writeProductInternalCost &&
          typeof entry.data.costPrice === 'number' &&
          Number.isFinite(entry.data.costPrice) &&
          entry.data.costPrice >= 0
        ) {
          const costPayload = toFirestoreProductInternalCostPayload({
            productId: payload.id,
            costPrice: entry.data.costPrice,
            updatedByUid: actor.uid || 'backup-restore',
            updatedByEmail: actor.email || undefined,
            notes: `Restaurado do backup ${plan.snapshotId}`,
          });
          await adapter.writeProductInternalCost(
            payload.id,
            costPayload as unknown as Record<string, unknown>
          );
        }
      } else {
        const entry = quoteEntryMap.get(diffItem.id);
        if (!entry) {
          throw new Error('Registro de orçamento não encontrado no snapshot.');
        }

        const rawSolForCanonical: Record<string, unknown> = {
          ...toFirestoreSolicitacaoPayload(entry.solicitacao),
          id: entry.canonicalId,
          canonicalId: entry.canonicalId,
          protocol: entry.protocol,
          protocolo: entry.protocol,
          canonicalStatus: entry.canonicalStatus,
          version: entry.version,
          schemaVersion: 2,
          updatedAtMs: entry.updatedAtMs,
          updatedAt:
            entry.updatedAtMs > 0
              ? new Date(entry.updatedAtMs).toISOString()
              : new Date().toISOString(),
        };
        const canonicalRecord = normalizeRawToCanonicalQuote(
          entry.canonicalId,
          rawSolForCanonical,
          'solicitacoes_orcamento'
        );
        canonicalRecord.version = Math.max(1, entry.version);
        if (entry.updatedAtMs > 0) {
          canonicalRecord.updatedAtMs = entry.updatedAtMs;
          canonicalRecord.updatedAt = new Date(entry.updatedAtMs).toISOString();
        }
        const solPayload = serializeCanonicalToSolicitacaoDoc(canonicalRecord);
        const mirrorPayload = entry.orderMirror
          ? {
              ...toFirestoreOrderPayload({
                ...entry.orderMirror,
                id: entry.canonicalId,
                canonicalId: entry.canonicalId,
                solicitacaoId: entry.canonicalId,
              }),
              version: canonicalRecord.version,
              canonicalStatus: canonicalRecord.canonicalStatus,
              updatedAtMs: canonicalRecord.updatedAtMs,
            }
          : serializeCanonicalToOrderMirrorDoc(canonicalRecord);

        await adapter.writeQuoteAndMirror(
          entry.canonicalId,
          solPayload,
          mirrorPayload
        );
      }

      if (diffItem.action === 'conflict_live_newer') {
        overwrittenNewerCount += 1;
        itemResults.push({
          collection: diffItem.collection,
          id: diffItem.id,
          label: diffItem.label,
          outcome: 'overwritten_newer',
        });
      } else {
        restoredCount += 1;
        itemResults.push({
          collection: diffItem.collection,
          id: diffItem.id,
          label: diffItem.label,
          outcome: 'restored',
        });
      }
    } catch (err) {
      failedCount += 1;
      itemResults.push({
        collection: diffItem.collection,
        id: diffItem.id,
        label: diffItem.label,
        outcome: 'failed',
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Erro desconhecido ao persistir registro.',
      });
    }
  }

  onProgress?.({
    phase: 'completed',
    processed: plan.items.length,
    total: plan.items.length,
    currentLabel: 'Restauração finalizada.',
  });

  return {
    ok: failedCount === 0,
    snapshotId: plan.snapshotId,
    snapshotLabel: plan.snapshotLabel,
    executedAt: new Date().toISOString(),
    rollbackSnapshotId,
    rollbackAvailable: Boolean(rollbackPayload),
    rollbackPayload,
    summary: {
      restoredCount,
      overwrittenNewerCount,
      preservedNewerCount,
      skippedIdenticalCount,
      failedCount,
    },
    itemResults,
  };
}

/**
 * Reverte uma restauração anterior utilizando o snapshot pré-restauração capturado automaticamente.
 */
export async function executeRestoreRollback(params: {
  rollbackSnapshot: ErpCloudBackupDocument;
  currentState: {
    products: Product[];
    solicitacoes: SolicitacaoOrcamento[];
    orders: Order[];
  };
  adapter: BackupRestorePersistenceAdapter;
  actor: BackupActor;
  onProgress?: (event: RestoreProgressEvent) => void;
}): Promise<RestoreExecutionReport> {
  const rollbackPlan = analyzeBackupRestorePlan(
    params.rollbackSnapshot,
    params.currentState,
    { checksumVerified: true, isLegacyV1: false }
  );

  return executeSafeRestoreWithAdapter({
    plan: rollbackPlan,
    currentState: params.currentState,
    adapter: params.adapter,
    actor: params.actor,
    overwriteNewerRecords: true,
    explicitOverwriteConfirmed: true,
    onProgress: params.onProgress,
  });
}

/**
 * Baixa o arquivo JSON v2 verificado por checksum no navegador.
 */
export function downloadBackupSnapshotJson(
  snapshot: ErpCloudBackupDocument
): string {
  const filename = `tem-de-tudo-backup-v2-${snapshot.backupDateKey}-${snapshot.id}.json`;
  const jsonText = JSON.stringify(snapshot, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return filename;
}
