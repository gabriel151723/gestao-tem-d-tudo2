import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  startAfter,
  type Firestore,
  type QueryConstraint,
} from 'firebase/firestore';
import { toFirestoreProductInternalCostPayload } from './erpLogic';
import { fromCents, toCents } from './pricingAndWhatsApp';

export const DEFAULT_MIGRATION_PAGE_SIZE = 500;
export const MIGRATION_SNAPSHOT_SCHEMA_VERSION = 2 as const;

export type ProductCostIsolationStatus =
  | 'isolated_clean'
  | 'no_cost_registered'
  | 'pending_migration_to_private'
  | 'pending_public_cleanup'
  | 'conflict_cost_mismatch'
  | 'invalid_legacy_cost'
  | 'orphan_private_cost';

export interface ProductCostAuditItem {
  productId: string;
  sku: string;
  name: string;
  status: ProductCostIsolationStatus;
  hasLegacyPublicCost: boolean;
  legacyPublicCost?: number;
  legacyCostRawPreview?: string;
  isBrazilianFormatCandidate?: boolean;
  hasPrivateCost: boolean;
  privateCost?: number;
  hasValidStock: boolean;
  detail: string;
}

export interface ProductCostIsolationAuditReport {
  auditedAtIso: string;
  totalPublicProducts: number;
  totalPrivateCostDocs: number;
  productsWithPublicCostCount: number;
  isolatedCleanCount: number;
  /** Produtos sem custo cadastrado nem em /products nem em /product_internal_costs */
  noCostRegisteredCount: number;
  /** Total de produtos em /products sem registro válido em /product_internal_costs */
  productsWithoutPrivateCostCount: number;
  /** Documentos em /products sem campo stock numérico válido (>= 0) incluídos pela auditoria paginada */
  productsWithoutValidStockCount: number;
  pendingMigrationCount: number;
  pendingPublicCleanupCount: number;
  conflictMismatchCount: number;
  invalidLegacyCostCount: number;
  orphanPrivateCostCount: number;
  publicPagesProcessed: number;
  privatePagesProcessed: number;
  paginationCompleted: boolean;
  isFullyIsolated: boolean;
  safeToDeployStrictRules: boolean;
  items: ProductCostAuditItem[];
}

export interface ProductCostMigrationActor {
  uid: string;
  email?: string;
}

export interface MigrationDocEntry {
  docId: string;
  data: Record<string, unknown>;
}

export interface MigrationPageResult {
  docs: MigrationDocEntry[];
  nextCursor: unknown | null;
}

export interface PublicCleanupTransactionDecision {
  action: 'write' | 'skip' | 'block';
  cleanedPayload?: Record<string, unknown>;
  reason?: string;
  blockCategory?: 'unmigrated' | 'mismatch' | 'invalid_legacy';
}

export interface ProductCostMigrationAdapter {
  listPublicProducts(): Promise<MigrationDocEntry[]>;
  listPrivateCosts(): Promise<MigrationDocEntry[]>;
  listPublicProductsPage?(
    cursor: unknown | null,
    pageSize: number
  ): Promise<MigrationPageResult>;
  listPrivateCostsPage?(
    cursor: unknown | null,
    pageSize: number
  ): Promise<MigrationPageResult>;
  getPublicProduct(docId: string): Promise<Record<string, unknown> | null>;
  getPrivateCost(docId: string): Promise<Record<string, unknown> | null>;
  setPublicProduct(
    docId: string,
    payload: Record<string, unknown>
  ): Promise<void>;
  setPrivateCost(
    docId: string,
    payload: Record<string, unknown>
  ): Promise<void>;
  deletePrivateCost(docId: string): Promise<void>;
  /**
   * Grava o snapshot SHA-256 em armazenamento durável (ex.: coleção `/migration_snapshots`)
   * ANTES de qualquer escrita da Etapa 1 ou Etapa 2.
   */
  saveMigrationSnapshot?(
    snapshot: ProductCostMigrationBackupSnapshot
  ): Promise<void>;
  /**
   * Executa leitura + validação + gravação atômica por documento na Etapa 2
   * usando `runTransaction` no Firestore real (evitando sobrescrever estoque/cadastro concorrente).
   */
  runPublicProductCleanupTransaction?(
    docId: string,
    handler: (
      currentPublic: Record<string, unknown> | null,
      currentPrivate: Record<string, unknown> | null
    ) => PublicCleanupTransactionDecision
  ): Promise<{
    decision: PublicCleanupTransactionDecision;
    observedPublic: Record<string, unknown> | null;
    observedPrivate: Record<string, unknown> | null;
  }>;
}

export interface ProductCostMigrationBackupSnapshot {
  schemaVersion: typeof MIGRATION_SNAPSHOT_SCHEMA_VERSION;
  snapshotId: string;
  stage: 'stage1_copy_to_private' | 'stage2_strip_public_cost';
  createdAtIso: string;
  actorUid: string;
  actorEmail?: string;
  beforePublicDocs: Record<string, Record<string, unknown>>;
  beforePrivateDocs: Record<string, Record<string, unknown> | null>;
  /** Payloads exatos planejados para /product_internal_costs na Etapa 1, usados para validar rollback seguro */
  plannedPrivatePayloads?: Record<string, Record<string, unknown>>;
  checksum: string;
}

export interface MigrationWriteFailure {
  docId: string;
  errorMessage: string;
}

export interface Stage1MigrationResult {
  ok: boolean;
  dryRun: boolean;
  interrupted: boolean;
  snapshotDispatchedBeforeWrite: boolean;
  copiedCount: number;
  alreadySyncedCount: number;
  conflictsSkippedCount: number;
  invalidLegacySkippedCount: number;
  copiedProductIds: string[];
  writtenProductIds: string[];
  failedWrites: MigrationWriteFailure[];
  conflictProductIds: string[];
  invalidLegacyProductIds: string[];
  integrityVerified: boolean;
  integrityErrors: string[];
  snapshot: ProductCostMigrationBackupSnapshot;
}

export interface Stage2CleanupResult {
  ok: boolean;
  dryRun: boolean;
  interrupted: boolean;
  snapshotDispatchedBeforeWrite: boolean;
  cleanedCount: number;
  blockedUnmigratedCount: number;
  blockedInvalidLegacyCount: number;
  cleanedProductIds: string[];
  blockedUnmigratedIds: string[];
  blockedInvalidLegacyIds: string[];
  failedWrites: MigrationWriteFailure[];
  remainingPublicCostCount: number;
  integrityVerified: boolean;
  snapshot: ProductCostMigrationBackupSnapshot;
}

export interface RollbackConflictEntry {
  docId: string;
  collection: 'products' | 'product_internal_costs';
  reason: string;
  changedFields: string[];
}

export interface RollbackIgnoredEntry {
  docId: string;
  collection: 'products' | 'product_internal_costs';
  reason: string;
}

export interface MigrationRollbackResult {
  ok: boolean;
  dryRun: boolean;
  checksumValid: boolean;
  restoredPublicCount: number;
  restoredPrivateCount: number;
  deletedPrivateCount: number;
  ignoredCount: number;
  conflictCount: number;
  restoredPublicIds: string[];
  restoredPrivateIds: string[];
  deletedPrivateIds: string[];
  ignored: RollbackIgnoredEntry[];
  conflicts: RollbackConflictEntry[];
  errorMessage?: string;
}

export interface ParsedLegacyCost {
  present: boolean;
  isEmpty: boolean;
  valid: boolean;
  value?: number;
  isBrazilianFormatCandidate: boolean;
  rawPreview?: string;
}

function deepCloneRecord<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function hasOwn(obj: Record<string, unknown> | null | undefined, key: string): boolean {
  return Boolean(obj && Object.prototype.hasOwnProperty.call(obj, key));
}

function hasValidNumericStock(raw: Record<string, unknown>): boolean {
  if (!hasOwn(raw, 'stock')) return false;
  const val = raw.stock;
  if (typeof val !== 'number') return false;
  return Number.isFinite(val) && val >= 0 && val <= 1_000_000;
}

/**
 * Interpreta estritamente `costPrice` legado sem converter silenciosamente strings inválidas
 * como `"120,50"` ou `"R$ 120,50"`, para que sejam bloqueadas até normalização explícita.
 */
export function parseStrictLegacyCost(raw: unknown): ParsedLegacyCost {
  if (raw === undefined || raw === null) {
    return {
      present: false,
      isEmpty: true,
      valid: false,
      isBrazilianFormatCandidate: false,
    };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '') {
      return {
        present: false,
        isEmpty: true,
        valid: false,
        isBrazilianFormatCandidate: false,
      };
    }
    const brCandidate = /^(?:R\$\s*)?\d{1,3}(?:\.\d{3})*,\d+$|^(?:R\$\s*)?\d+,\d+$/i.test(
      trimmed
    );
    if (brCandidate || !/^\d+(?:\.\d+)?$/.test(trimmed)) {
      return {
        present: true,
        isEmpty: false,
        valid: false,
        isBrazilianFormatCandidate: brCandidate,
        rawPreview: trimmed.slice(0, 80),
      };
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10_000_000) {
      return {
        present: true,
        isEmpty: false,
        valid: false,
        isBrazilianFormatCandidate: false,
        rawPreview: trimmed.slice(0, 80),
      };
    }
    return {
      present: true,
      isEmpty: false,
      valid: true,
      value: fromCents(toCents(parsed)),
      isBrazilianFormatCandidate: false,
    };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0 || raw > 10_000_000) {
      return {
        present: true,
        isEmpty: false,
        valid: false,
        isBrazilianFormatCandidate: false,
        rawPreview: String(raw),
      };
    }
    return {
      present: true,
      isEmpty: false,
      valid: true,
      value: fromCents(toCents(raw)),
      isBrazilianFormatCandidate: false,
    };
  }
  return {
    present: true,
    isEmpty: false,
    valid: false,
    isBrazilianFormatCandidate: false,
    rawPreview: String(raw).slice(0, 80),
  };
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .map(
      (k) =>
        `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`
    )
    .join(',')}}`;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error(
    'Web Crypto API (crypto.subtle) indisponível para calcular checksum SHA-256.'
  );
}

function buildSnapshotChecksumPayload(snapshot: {
  schemaVersion: number;
  snapshotId: string;
  stage: ProductCostMigrationBackupSnapshot['stage'];
  createdAtIso: string;
  actorUid: string;
  beforePublicDocs: Record<string, Record<string, unknown>>;
  beforePrivateDocs: Record<string, Record<string, unknown> | null>;
  plannedPrivatePayloads?: Record<string, Record<string, unknown>>;
}): Record<string, unknown> {
  return {
    schemaVersion: snapshot.schemaVersion,
    snapshotId: snapshot.snapshotId,
    stage: snapshot.stage,
    createdAtIso: snapshot.createdAtIso,
    actorUid: snapshot.actorUid,
    beforePublicDocs: snapshot.beforePublicDocs,
    beforePrivateDocs: snapshot.beforePrivateDocs,
    ...(snapshot.plannedPrivatePayloads !== undefined
      ? { plannedPrivatePayloads: snapshot.plannedPrivatePayloads }
      : {}),
  };
}

/**
 * Calcula checksum criptográfico SHA-256 cobrindo integralmente metadados e payload do snapshot:
 * schemaVersion, snapshotId, stage, createdAtIso, actorUid, beforePublicDocs e beforePrivateDocs
 * (além de plannedPrivatePayloads quando presente).
 */
export async function computeMigrationSnapshotChecksum(payload: {
  schemaVersion: number;
  snapshotId: string;
  stage: ProductCostMigrationBackupSnapshot['stage'];
  createdAtIso: string;
  actorUid: string;
  beforePublicDocs: Record<string, Record<string, unknown>>;
  beforePrivateDocs: Record<string, Record<string, unknown> | null>;
  plannedPrivatePayloads?: Record<string, Record<string, unknown>>;
}): Promise<string> {
  const canonical = stableStringify(buildSnapshotChecksumPayload(payload));
  const hex = await sha256Hex(canonical);
  return `sha256-${hex}`;
}

export async function verifyMigrationSnapshotChecksum(
  snapshot: ProductCostMigrationBackupSnapshot
): Promise<boolean> {
  if (
    !snapshot ||
    snapshot.schemaVersion !== MIGRATION_SNAPSHOT_SCHEMA_VERSION ||
    typeof snapshot.checksum !== 'string' ||
    !/^sha256-[0-9a-f]{64}$/.test(snapshot.checksum)
  ) {
    return false;
  }
  const expected = await computeMigrationSnapshotChecksum({
    schemaVersion: snapshot.schemaVersion,
    snapshotId: snapshot.snapshotId,
    stage: snapshot.stage,
    createdAtIso: snapshot.createdAtIso,
    actorUid: snapshot.actorUid,
    beforePublicDocs: snapshot.beforePublicDocs,
    beforePrivateDocs: snapshot.beforePrivateDocs,
    ...(snapshot.plannedPrivatePayloads !== undefined
      ? { plannedPrivatePayloads: snapshot.plannedPrivatePayloads }
      : {}),
  });
  return expected === snapshot.checksum;
}

export async function buildProductCostMigrationSnapshot(params: {
  stage: ProductCostMigrationBackupSnapshot['stage'];
  actor: ProductCostMigrationActor;
  beforePublicDocs: Record<string, Record<string, unknown>>;
  beforePrivateDocs: Record<string, Record<string, unknown> | null>;
  plannedPrivatePayloads?: Record<string, Record<string, unknown>>;
  nowIso?: () => string;
  customSnapshotId?: string;
}): Promise<ProductCostMigrationBackupSnapshot> {
  const createdAtIso = (params.nowIso || (() => new Date().toISOString()))();
  const clonedPublic = deepCloneRecord(params.beforePublicDocs);
  const clonedPrivate = deepCloneRecord(params.beforePrivateDocs);
  const clonedPlanned =
    params.plannedPrivatePayloads !== undefined
      ? deepCloneRecord(params.plannedPrivatePayloads)
      : undefined;

  const compactDate = createdAtIso.replace(/[^0-9]/g, '').slice(0, 14);
  const stageCode = params.stage === 'stage1_copy_to_private' ? 'S1' : 'S2';
  const preIdSeed = await sha256Hex(
    stableStringify({
      stage: params.stage,
      createdAtIso,
      actorUid: params.actor.uid,
      publicIds: Object.keys(clonedPublic).sort(),
      privateIds: Object.keys(clonedPrivate).sort(),
    })
  );
  const snapshotId =
    params.customSnapshotId ||
    `COST-MIG-${stageCode}-${compactDate}-${preIdSeed.slice(0, 12)}`;

  const checksum = await computeMigrationSnapshotChecksum({
    schemaVersion: MIGRATION_SNAPSHOT_SCHEMA_VERSION,
    snapshotId,
    stage: params.stage,
    createdAtIso,
    actorUid: params.actor.uid,
    beforePublicDocs: clonedPublic,
    beforePrivateDocs: clonedPrivate,
    ...(clonedPlanned !== undefined
      ? { plannedPrivatePayloads: clonedPlanned }
      : {}),
  });

  return {
    schemaVersion: MIGRATION_SNAPSHOT_SCHEMA_VERSION,
    snapshotId,
    stage: params.stage,
    createdAtIso,
    actorUid: params.actor.uid,
    ...(params.actor.email ? { actorEmail: params.actor.email } : {}),
    beforePublicDocs: clonedPublic,
    beforePrivateDocs: clonedPrivate,
    ...(clonedPlanned !== undefined
      ? { plannedPrivatePayloads: clonedPlanned }
      : {}),
    checksum,
  };
}

/**
 * Remove exclusivamente `costPrice` de um documento bruto de `/products`,
 * preservando integralmente os valores atuais de todos os demais campos públicos.
 */
export function buildCleanedPublicProductPreservingFields(
  currentPublic: Record<string, unknown>
): Record<string, unknown> {
  const cloned = deepCloneRecord(currentPublic);
  delete cloned.costPrice;
  return cloned;
}

function diffDocumentFields(
  expectedDoc: Record<string, unknown>,
  actualDoc: Record<string, unknown>,
  excludedKeys: string[] = []
): string[] {
  const excluded = new Set(excludedKeys);
  const allKeys = new Set([
    ...Object.keys(expectedDoc),
    ...Object.keys(actualDoc),
  ]);
  const changed: string[] = [];
  for (const key of Array.from(allKeys).sort()) {
    if (excluded.has(key)) continue;
    const inExpected = hasOwn(expectedDoc, key);
    const inActual = hasOwn(actualDoc, key);
    if (inExpected !== inActual) {
      changed.push(key);
      continue;
    }
    if (stableStringify(expectedDoc[key]) !== stableStringify(actualDoc[key])) {
      changed.push(key);
    }
  }
  return changed;
}

async function collectAllPages(
  pageFetcher:
    | ((cursor: unknown | null, pageSize: number) => Promise<MigrationPageResult>)
    | undefined,
  fallbackList: () => Promise<MigrationDocEntry[]>,
  pageSize: number
): Promise<{ docs: MigrationDocEntry[]; pagesProcessed: number; completed: boolean }> {
  if (!pageFetcher) {
    const docs = await fallbackList();
    return { docs, pagesProcessed: 1, completed: true };
  }
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const allDocs: MigrationDocEntry[] = [];
  const seenIds = new Set<string>();
  let cursor: unknown | null = null;
  let pagesProcessed = 0;
  const MAX_SAFETY_PAGES = 10_000;

  while (pagesProcessed < MAX_SAFETY_PAGES) {
    const page = await pageFetcher(cursor, safePageSize);
    pagesProcessed += 1;
    for (const entry of page.docs) {
      if (!seenIds.has(entry.docId)) {
        seenIds.add(entry.docId);
        allDocs.push(entry);
      }
    }
    if (page.nextCursor === null || page.nextCursor === undefined || page.docs.length === 0) {
      return { docs: allDocs, pagesProcessed, completed: true };
    }
    cursor = page.nextCursor;
  }

  return { docs: allDocs, pagesProcessed, completed: false };
}

async function dispatchSnapshotBeforeWrite(
  snapshot: ProductCostMigrationBackupSnapshot,
  adapter: ProductCostMigrationAdapter,
  dryRun: boolean,
  hasPendingWrites: boolean,
  options?: {
    onSnapshotReady?: (
      snapshot: ProductCostMigrationBackupSnapshot
    ) => void | Promise<void>;
    persistSnapshot?: (
      snapshot: ProductCostMigrationBackupSnapshot
    ) => void | Promise<void>;
  }
): Promise<boolean> {
  let durablyPersisted = false;
  let dispatched = false;

  if (options?.persistSnapshot) {
    await options.persistSnapshot(snapshot);
    durablyPersisted = true;
    dispatched = true;
  } else if (!dryRun && adapter.saveMigrationSnapshot) {
    await adapter.saveMigrationSnapshot(snapshot);
    durablyPersisted = true;
    dispatched = true;
  }

  if (options?.onSnapshotReady) {
    await options.onSnapshotReady(snapshot);
    dispatched = true;
  }

  if (!dryRun && hasPendingWrites && !durablyPersisted) {
    throw new Error(
      'Migração bloqueada: é obrigatório persistir o snapshot SHA-256 em armazenamento durável (persistSnapshot ou adapter.saveMigrationSnapshot) antes de iniciar qualquer escrita.'
    );
  }

  return dispatched;
}

/**
 * Audita o isolamento completo entre `/products` (público) e `/product_internal_costs` (privado)
 * usando paginação integral (sem teto de 5.000 e sem filtro `where('stock', '>=', 0)`),
 * sem efetuar nenhuma escrita.
 */
export async function auditProductInternalCostIsolation(
  adapter: ProductCostMigrationAdapter,
  options?:
    | (() => string)
    | {
        nowIso?: () => string;
        pageSize?: number;
      }
): Promise<ProductCostIsolationAuditReport> {
  const nowIso =
    typeof options === 'function'
      ? options
      : options?.nowIso ?? (() => new Date().toISOString());
  const pageSize =
    typeof options === 'object' && options?.pageSize
      ? options.pageSize
      : DEFAULT_MIGRATION_PAGE_SIZE;

  const [publicResult, privateResult] = await Promise.all([
    collectAllPages(
      adapter.listPublicProductsPage?.bind(adapter),
      () => adapter.listPublicProducts(),
      pageSize
    ),
    collectAllPages(
      adapter.listPrivateCostsPage?.bind(adapter),
      () => adapter.listPrivateCosts(),
      pageSize
    ),
  ]);

  const publicDocs = publicResult.docs;
  const privateDocs = privateResult.docs;

  const privateById = new Map<string, Record<string, unknown>>();
  for (const entry of privateDocs) {
    privateById.set(entry.docId, entry.data);
  }

  const seenPublicIds = new Set<string>();
  const items: ProductCostAuditItem[] = [];

  let productsWithPublicCostCount = 0;
  let isolatedCleanCount = 0;
  let noCostRegisteredCount = 0;
  let productsWithoutPrivateCostCount = 0;
  let productsWithoutValidStockCount = 0;
  let pendingMigrationCount = 0;
  let pendingPublicCleanupCount = 0;
  let conflictMismatchCount = 0;
  let invalidLegacyCostCount = 0;
  let orphanPrivateCostCount = 0;

  for (const pub of publicDocs) {
    seenPublicIds.add(pub.docId);
    const sku = String(pub.data.sku || pub.docId);
    const name = String(pub.data.name || 'Peça sem nome');
    const validStock = hasValidNumericStock(pub.data);
    if (!validStock) {
      productsWithoutValidStockCount += 1;
    }

    const hasOwnCostKey = hasOwn(pub.data, 'costPrice');
    const legacyParsed = parseStrictLegacyCost(pub.data.costPrice);
    const privateDoc = privateById.get(pub.docId);
    const privateParsed = parseStrictLegacyCost(privateDoc?.costPrice);

    if (hasOwnCostKey) {
      productsWithPublicCostCount += 1;
    }

    if (!privateParsed.valid) {
      productsWithoutPrivateCostCount += 1;
    }

    if (!hasOwnCostKey) {
      if (privateParsed.valid) {
        isolatedCleanCount += 1;
        items.push({
          productId: pub.docId,
          sku,
          name,
          status: 'isolated_clean',
          hasLegacyPublicCost: false,
          hasPrivateCost: true,
          privateCost: privateParsed.value,
          hasValidStock: validStock,
          detail:
            'Isolado: sem costPrice em /products e custo válido em /product_internal_costs.',
        });
      } else {
        noCostRegisteredCount += 1;
        items.push({
          productId: pub.docId,
          sku,
          name,
          status: 'no_cost_registered',
          hasLegacyPublicCost: false,
          hasPrivateCost: false,
          hasValidStock: validStock,
          detail:
            'Sem custo cadastrado em /products e sem registro em /product_internal_costs.',
        });
      }
      continue;
    }

    if (!legacyParsed.valid) {
      invalidLegacyCostCount += 1;
      items.push({
        productId: pub.docId,
        sku,
        name,
        status: 'invalid_legacy_cost',
        hasLegacyPublicCost: true,
        ...(legacyParsed.rawPreview
          ? { legacyCostRawPreview: legacyParsed.rawPreview }
          : {}),
        ...(legacyParsed.isBrazilianFormatCandidate
          ? { isBrazilianFormatCandidate: true }
          : {}),
        hasPrivateCost: privateParsed.valid,
        ...(privateParsed.valid ? { privateCost: privateParsed.value } : {}),
        hasValidStock: validStock,
        detail: legacyParsed.isBrazilianFormatCandidate
          ? `Campo legado costPrice em formato brasileiro ("${legacyParsed.rawPreview}") bloqueado na Etapa 2 até normalização e verificação explícita.`
          : legacyParsed.isEmpty
            ? 'Chave legada costPrice presente em /products com valor vazio/nulo; requer limpeza na Etapa 2.'
            : `Campo legado costPrice inválido ("${legacyParsed.rawPreview ?? 'desconhecido'}") bloqueado até normalização e verificação.`,
      });
      continue;
    }

    if (!privateParsed.valid) {
      pendingMigrationCount += 1;
      items.push({
        productId: pub.docId,
        sku,
        name,
        status: 'pending_migration_to_private',
        hasLegacyPublicCost: true,
        legacyPublicCost: legacyParsed.value,
        hasPrivateCost: false,
        hasValidStock: validStock,
        detail:
          'Pendente Etapa 1: costPrice ainda existe em /products e não foi copiado para /product_internal_costs.',
      });
      continue;
    }

    if (legacyParsed.value === privateParsed.value) {
      pendingPublicCleanupCount += 1;
      items.push({
        productId: pub.docId,
        sku,
        name,
        status: 'pending_public_cleanup',
        hasLegacyPublicCost: true,
        legacyPublicCost: legacyParsed.value,
        hasPrivateCost: true,
        privateCost: privateParsed.value,
        hasValidStock: validStock,
        detail:
          'Etapa 1 confirmada (valor idêntico em /product_internal_costs). Pronto para remoção transacional de costPrice em /products (Etapa 2).',
      });
    } else {
      conflictMismatchCount += 1;
      items.push({
        productId: pub.docId,
        sku,
        name,
        status: 'conflict_cost_mismatch',
        hasLegacyPublicCost: true,
        legacyPublicCost: legacyParsed.value,
        hasPrivateCost: true,
        privateCost: privateParsed.value,
        hasValidStock: validStock,
        detail: `Divergência entre /products (${legacyParsed.value}) e /product_internal_costs (${privateParsed.value}). Coleção privada preservada por padrão.`,
      });
    }
  }

  for (const priv of privateDocs) {
    if (!seenPublicIds.has(priv.docId)) {
      orphanPrivateCostCount += 1;
      const privateParsed = parseStrictLegacyCost(priv.data.costPrice);
      items.push({
        productId: priv.docId,
        sku: priv.docId,
        name: '(Produto ausente em /products)',
        status: 'orphan_private_cost',
        hasLegacyPublicCost: false,
        hasPrivateCost: privateParsed.valid,
        ...(privateParsed.valid ? { privateCost: privateParsed.value } : {}),
        hasValidStock: false,
        detail:
          'Documento órfão em /product_internal_costs sem produto correspondente em /products.',
      });
    }
  }

  const paginationCompleted = publicResult.completed && privateResult.completed;
  const isFullyIsolated =
    paginationCompleted &&
    productsWithPublicCostCount === 0 &&
    pendingMigrationCount === 0 &&
    invalidLegacyCostCount === 0 &&
    conflictMismatchCount === 0;

  return {
    auditedAtIso: nowIso(),
    totalPublicProducts: publicDocs.length,
    totalPrivateCostDocs: privateDocs.length,
    productsWithPublicCostCount,
    isolatedCleanCount,
    noCostRegisteredCount,
    productsWithoutPrivateCostCount,
    productsWithoutValidStockCount,
    pendingMigrationCount,
    pendingPublicCleanupCount,
    conflictMismatchCount,
    invalidLegacyCostCount,
    orphanPrivateCostCount,
    publicPagesProcessed: publicResult.pagesProcessed,
    privatePagesProcessed: privateResult.pagesProcessed,
    paginationCompleted,
    isFullyIsolated,
    safeToDeployStrictRules: isFullyIsolated,
    items,
  };
}

/**
 * ETAPA 1 (Não-destrutiva): copia custos legados válidos de `/products/{id}.costPrice`
 * para `/product_internal_costs/{id}` e verifica integridade por releitura.
 *
 * - Por padrão executa em `dryRun: true` (nenhuma escrita).
 * - NUNCA modifica ou exclui documentos em `/products`.
 * - Gera e entrega o snapshot SHA-256 via `persistSnapshot`/`onSnapshotReady` ANTES da primeira escrita.
 * - Em caso de interrupção no meio, preserva o snapshot já entregue e retorna relatório parcial seguro para retomada.
 */
export async function executeStage1CopyLegacyCostsToPrivate(
  adapter: ProductCostMigrationAdapter,
  actor: ProductCostMigrationActor,
  options?: {
    dryRun?: boolean;
    overwriteMismatchedPrivate?: boolean;
    nowIso?: () => string;
    pageSize?: number;
    onSnapshotReady?: (
      snapshot: ProductCostMigrationBackupSnapshot
    ) => void | Promise<void>;
    persistSnapshot?: (
      snapshot: ProductCostMigrationBackupSnapshot
    ) => void | Promise<void>;
  }
): Promise<Stage1MigrationResult> {
  const dryRun = options?.dryRun ?? true;
  const overwriteMismatchedPrivate = Boolean(options?.overwriteMismatchedPrivate);
  const nowIso = options?.nowIso ?? (() => new Date().toISOString());
  const pageSize = options?.pageSize ?? DEFAULT_MIGRATION_PAGE_SIZE;

  const [publicResult, privateResult] = await Promise.all([
    collectAllPages(
      adapter.listPublicProductsPage?.bind(adapter),
      () => adapter.listPublicProducts(),
      pageSize
    ),
    collectAllPages(
      adapter.listPrivateCostsPage?.bind(adapter),
      () => adapter.listPrivateCosts(),
      pageSize
    ),
  ]);

  const privateById = new Map<string, Record<string, unknown>>();
  for (const entry of privateResult.docs) {
    privateById.set(entry.docId, entry.data);
  }

  const beforePublicDocs: Record<string, Record<string, unknown>> = {};
  const beforePrivateDocs: Record<string, Record<string, unknown> | null> = {};
  const plannedPrivatePayloads: Record<string, Record<string, unknown>> = {};
  const copiedProductIds: string[] = [];
  const conflictProductIds: string[] = [];
  const invalidLegacyProductIds: string[] = [];
  const expectedCostsById = new Map<string, number>();
  let alreadySyncedCount = 0;

  const writesToRun: Array<{
    docId: string;
    payload: Record<string, unknown>;
    expectedCost: number;
  }> = [];

  for (const pub of publicResult.docs) {
    if (!hasOwn(pub.data, 'costPrice')) {
      continue;
    }

    const legacyParsed = parseStrictLegacyCost(pub.data.costPrice);
    if (!legacyParsed.valid || legacyParsed.value === undefined) {
      invalidLegacyProductIds.push(pub.docId);
      continue;
    }

    const existingPrivate = privateById.get(pub.docId) ?? null;
    const existingPrivateParsed = parseStrictLegacyCost(existingPrivate?.costPrice);

    if (
      existingPrivateParsed.valid &&
      existingPrivateParsed.value === legacyParsed.value
    ) {
      alreadySyncedCount += 1;
      continue;
    }

    if (
      existingPrivateParsed.valid &&
      existingPrivateParsed.value !== legacyParsed.value &&
      !overwriteMismatchedPrivate
    ) {
      conflictProductIds.push(pub.docId);
      continue;
    }

    beforePublicDocs[pub.docId] = deepCloneRecord(pub.data);
    beforePrivateDocs[pub.docId] = existingPrivate
      ? deepCloneRecord(existingPrivate)
      : null;

    const privatePayload = toFirestoreProductInternalCostPayload({
      productId: pub.docId,
      costPrice: legacyParsed.value,
      updatedByUid: actor.uid,
      ...(actor.email ? { updatedByEmail: actor.email } : {}),
      notes: 'Migrado de /products (Etapa 1 — Missão 02)',
      updatedAt: nowIso(),
    }) as unknown as Record<string, unknown>;

    plannedPrivatePayloads[pub.docId] = deepCloneRecord(privatePayload);
    writesToRun.push({
      docId: String(privatePayload.productId),
      payload: privatePayload,
      expectedCost: Number(privatePayload.costPrice),
    });
    copiedProductIds.push(String(privatePayload.productId));
    expectedCostsById.set(
      String(privatePayload.productId),
      Number(privatePayload.costPrice)
    );
  }

  const snapshot = await buildProductCostMigrationSnapshot({
    stage: 'stage1_copy_to_private',
    actor,
    beforePublicDocs,
    beforePrivateDocs,
    plannedPrivatePayloads,
    nowIso,
  });

  // Entrega/persiste o snapshot em armazenamento durável ANTES de qualquer escrita
  const snapshotDispatchedBeforeWrite = await dispatchSnapshotBeforeWrite(
    snapshot,
    adapter,
    dryRun,
    writesToRun.length > 0,
    options
  );

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      interrupted: false,
      snapshotDispatchedBeforeWrite,
      copiedCount: copiedProductIds.length,
      alreadySyncedCount,
      conflictsSkippedCount: conflictProductIds.length,
      invalidLegacySkippedCount: invalidLegacyProductIds.length,
      copiedProductIds,
      writtenProductIds: [],
      failedWrites: [],
      conflictProductIds,
      invalidLegacyProductIds,
      integrityVerified: true,
      integrityErrors: [],
      snapshot,
    };
  }

  const writtenProductIds: string[] = [];
  const failedWrites: MigrationWriteFailure[] = [];
  let interrupted = false;

  for (const w of writesToRun) {
    try {
      await adapter.setPrivateCost(w.docId, w.payload);
      writtenProductIds.push(w.docId);
    } catch (error) {
      interrupted = true;
      failedWrites.push({
        docId: w.docId,
        errorMessage:
          error instanceof Error ? error.message : String(error),
      });
      break;
    }
  }

  // Releitura obrigatória dos itens gravados para comprovar integridade
  const integrityErrors: string[] = [];
  for (const docId of writtenProductIds) {
    const expectedCost = expectedCostsById.get(docId);
    const persisted = await adapter.getPrivateCost(docId);
    const parsed = parseStrictLegacyCost(persisted?.costPrice);
    if (!persisted || !parsed.valid || parsed.value !== expectedCost) {
      integrityErrors.push(
        `Falha de integridade em product_internal_costs/${docId}: esperado ${expectedCost}, lido ${String(persisted?.costPrice)}.`
      );
    }
  }

  return {
    ok: !interrupted && integrityErrors.length === 0,
    dryRun: false,
    interrupted,
    snapshotDispatchedBeforeWrite,
    copiedCount: writtenProductIds.length,
    alreadySyncedCount,
    conflictsSkippedCount: conflictProductIds.length,
    invalidLegacySkippedCount: invalidLegacyProductIds.length,
    copiedProductIds,
    writtenProductIds,
    failedWrites,
    conflictProductIds,
    invalidLegacyProductIds,
    integrityVerified: !interrupted && integrityErrors.length === 0,
    integrityErrors,
    snapshot,
  };
}

function evaluateStage2DocumentCleanup(
  currentPublic: Record<string, unknown> | null,
  currentPrivate: Record<string, unknown> | null,
  allowVerifiedPrivateOverride: boolean
): PublicCleanupTransactionDecision {
  if (!currentPublic || !hasOwn(currentPublic, 'costPrice')) {
    return { action: 'skip', reason: 'already_clean' };
  }

  const legacyParsed = parseStrictLegacyCost(currentPublic.costPrice);

  // BLOQUEIO EXPLÍCITO: qualquer valor não-vazio inválido (incluindo "120,50", negativo, NaN, objeto)
  // é bloqueado até normalização e verificação explícita.
  if (!legacyParsed.valid && !legacyParsed.isEmpty) {
    return {
      action: 'block',
      blockCategory: 'invalid_legacy',
      reason: legacyParsed.isBrazilianFormatCandidate
        ? `Custo legado em formato brasileiro ("${legacyParsed.rawPreview}") bloqueado até normalização.`
        : `Custo legado inválido ("${legacyParsed.rawPreview ?? 'inválido'}") bloqueado até normalização.`,
    };
  }

  if (legacyParsed.valid) {
    const privateParsed = parseStrictLegacyCost(currentPrivate?.costPrice);
    if (!currentPrivate || !privateParsed.valid) {
      return {
        action: 'block',
        blockCategory: 'unmigrated',
        reason: 'Custo privado ausente ou inválido em /product_internal_costs.',
      };
    }
    if (
      privateParsed.value !== legacyParsed.value &&
      !allowVerifiedPrivateOverride
    ) {
      return {
        action: 'block',
        blockCategory: 'mismatch',
        reason: `Divergência entre custo público (${legacyParsed.value}) e privado (${privateParsed.value}).`,
      };
    }
  }

  return {
    action: 'write',
    cleanedPayload: buildCleanedPublicProductPreservingFields(currentPublic),
  };
}

/**
 * ETAPA 2 (Higienização pública transacional controlada):
 * - Gera e entrega o snapshot SHA-256 via `persistSnapshot`/`onSnapshotReady` ANTES da primeira escrita.
 * - Executa limpeza transacional por documento (`runTransaction`), lendo o estado atual de
 *   `/products/{id}` e `/product_internal_costs/{id}` dentro da transação para preservar
 *   atualizações concorrentes de estoque e cadastro, removendo EXCLUSIVAMENTE `costPrice`.
 * - Bloqueia valores não-vazios inválidos (inclusive strings como `"120,50"`).
 */
export async function executeStage2StripLegacyCostFromPublicProducts(
  adapter: ProductCostMigrationAdapter,
  actor: ProductCostMigrationActor,
  options?: {
    dryRun?: boolean;
    allowVerifiedPrivateOverride?: boolean;
    nowIso?: () => string;
    pageSize?: number;
    onSnapshotReady?: (
      snapshot: ProductCostMigrationBackupSnapshot
    ) => void | Promise<void>;
    persistSnapshot?: (
      snapshot: ProductCostMigrationBackupSnapshot
    ) => void | Promise<void>;
  }
): Promise<Stage2CleanupResult> {
  const dryRun = options?.dryRun ?? true;
  const allowVerifiedPrivateOverride = Boolean(
    options?.allowVerifiedPrivateOverride
  );
  const nowIso = options?.nowIso ?? (() => new Date().toISOString());
  const pageSize = options?.pageSize ?? DEFAULT_MIGRATION_PAGE_SIZE;

  const publicResult = await collectAllPages(
    adapter.listPublicProductsPage?.bind(adapter),
    () => adapter.listPublicProducts(),
    pageSize
  );

  const beforePublicDocs: Record<string, Record<string, unknown>> = {};
  const beforePrivateDocs: Record<string, Record<string, unknown> | null> = {};
  const candidateDocIds: string[] = [];
  const blockedUnmigratedIds: string[] = [];
  const blockedInvalidLegacyIds: string[] = [];

  for (const pub of publicResult.docs) {
    if (!hasOwn(pub.data, 'costPrice')) {
      continue;
    }

    const privateDoc = await adapter.getPrivateCost(pub.docId);
    const previewDecision = evaluateStage2DocumentCleanup(
      pub.data,
      privateDoc,
      allowVerifiedPrivateOverride
    );

    if (previewDecision.action === 'block') {
      if (previewDecision.blockCategory === 'invalid_legacy') {
        blockedInvalidLegacyIds.push(pub.docId);
      } else {
        blockedUnmigratedIds.push(pub.docId);
      }
      continue;
    }

    if (previewDecision.action === 'write') {
      beforePublicDocs[pub.docId] = deepCloneRecord(pub.data);
      beforePrivateDocs[pub.docId] = privateDoc
        ? deepCloneRecord(privateDoc)
        : null;
      candidateDocIds.push(pub.docId);
    }
  }

  const snapshot = await buildProductCostMigrationSnapshot({
    stage: 'stage2_strip_public_cost',
    actor,
    beforePublicDocs,
    beforePrivateDocs,
    nowIso,
  });

  const snapshotDispatchedBeforeWrite = await dispatchSnapshotBeforeWrite(
    snapshot,
    adapter,
    dryRun,
    candidateDocIds.length > 0,
    options
  );

  if (dryRun) {
    const totalBlocked =
      blockedUnmigratedIds.length + blockedInvalidLegacyIds.length;
    return {
      ok: totalBlocked === 0,
      dryRun: true,
      interrupted: false,
      snapshotDispatchedBeforeWrite,
      cleanedCount: candidateDocIds.length,
      blockedUnmigratedCount: blockedUnmigratedIds.length,
      blockedInvalidLegacyCount: blockedInvalidLegacyIds.length,
      cleanedProductIds: candidateDocIds,
      blockedUnmigratedIds,
      blockedInvalidLegacyIds,
      failedWrites: [],
      remainingPublicCostCount: totalBlocked,
      integrityVerified: totalBlocked === 0,
      snapshot,
    };
  }

  const cleanedProductIds: string[] = [];
  const failedWrites: MigrationWriteFailure[] = [];
  let interrupted = false;

  for (const docId of candidateDocIds) {
    try {
      if (adapter.runPublicProductCleanupTransaction) {
        const txResult = await adapter.runPublicProductCleanupTransaction(
          docId,
          (currentPublic, currentPrivate) =>
            evaluateStage2DocumentCleanup(
              currentPublic,
              currentPrivate,
              allowVerifiedPrivateOverride
            )
        );
        if (txResult.decision.action === 'write') {
          cleanedProductIds.push(docId);
        } else if (txResult.decision.action === 'block') {
          if (txResult.decision.blockCategory === 'invalid_legacy') {
            blockedInvalidLegacyIds.push(docId);
          } else {
            blockedUnmigratedIds.push(docId);
          }
        }
      } else {
        // Fallback atômico lógico para adaptadores sem runTransaction explícito: relê estado atual antes de gravar
        const [freshPublic, freshPrivate] = await Promise.all([
          adapter.getPublicProduct(docId),
          adapter.getPrivateCost(docId),
        ]);
        const decision = evaluateStage2DocumentCleanup(
          freshPublic,
          freshPrivate,
          allowVerifiedPrivateOverride
        );
        if (decision.action === 'write' && decision.cleanedPayload) {
          await adapter.setPublicProduct(docId, decision.cleanedPayload);
          cleanedProductIds.push(docId);
        } else if (decision.action === 'block') {
          if (decision.blockCategory === 'invalid_legacy') {
            blockedInvalidLegacyIds.push(docId);
          } else {
            blockedUnmigratedIds.push(docId);
          }
        }
      }
    } catch (error) {
      interrupted = true;
      failedWrites.push({
        docId,
        errorMessage:
          error instanceof Error ? error.message : String(error),
      });
      break;
    }
  }

  const postAudit = await auditProductInternalCostIsolation(adapter, {
    nowIso,
    pageSize,
  });

  const totalBlocked =
    blockedUnmigratedIds.length + blockedInvalidLegacyIds.length;
  const allClean =
    !interrupted &&
    totalBlocked === 0 &&
    postAudit.productsWithPublicCostCount === 0 &&
    postAudit.paginationCompleted;

  return {
    ok: allClean,
    dryRun: false,
    interrupted,
    snapshotDispatchedBeforeWrite,
    cleanedCount: cleanedProductIds.length,
    blockedUnmigratedCount: blockedUnmigratedIds.length,
    blockedInvalidLegacyCount: blockedInvalidLegacyIds.length,
    cleanedProductIds,
    blockedUnmigratedIds,
    blockedInvalidLegacyIds,
    failedWrites,
    remainingPublicCostCount: postAudit.productsWithPublicCostCount,
    integrityVerified: allClean,
    snapshot,
  };
}

/**
 * Executa rollback seguro e verificável com proteção contra sobrescrita de alterações posteriores:
 * - Valida checksum criptográfico SHA-256 antes de qualquer ação.
 * - Rollback da Etapa 1 NUNCA grava em `/products` e só exclui/reverte `/product_internal_costs`
 *   quando o registro atual ainda corresponde ao estado produzido pela migração.
 * - Rollback da Etapa 2 NUNCA altera `/product_internal_costs`, detecta qualquer alteração
 *   posterior de estoque, preço, cadastro ou metadados em `/products`, registra conflito e
 *   interrompe a restauração daquele documento sem sobrescrever dados legítimos.
 */
export async function executeProductCostMigrationRollback(
  adapter: ProductCostMigrationAdapter,
  snapshot: ProductCostMigrationBackupSnapshot,
  options?: { dryRun?: boolean }
): Promise<MigrationRollbackResult> {
  const dryRun = options?.dryRun ?? true;
  const checksumValid = await verifyMigrationSnapshotChecksum(snapshot);

  if (!checksumValid) {
    return {
      ok: false,
      dryRun,
      checksumValid: false,
      restoredPublicCount: 0,
      restoredPrivateCount: 0,
      deletedPrivateCount: 0,
      ignoredCount: 0,
      conflictCount: 0,
      restoredPublicIds: [],
      restoredPrivateIds: [],
      deletedPrivateIds: [],
      ignored: [],
      conflicts: [],
      errorMessage:
        'Checksum SHA-256 do snapshot de rollback inválido; operação abortada para proteger integridade dos dados.',
    };
  }

  const restoredPublicIds: string[] = [];
  const restoredPrivateIds: string[] = [];
  const deletedPrivateIds: string[] = [];
  const ignored: RollbackIgnoredEntry[] = [];
  const conflicts: RollbackConflictEntry[] = [];

  if (snapshot.stage === 'stage1_copy_to_private') {
    // REGRA ABSOLUTA: rollback da Etapa 1 NUNCA regrava documentos em /products
    for (const docId of Object.keys(snapshot.beforePublicDocs)) {
      ignored.push({
        docId,
        collection: 'products',
        reason: 'stage1_rollback_never_writes_public_products',
      });
    }

    for (const [docId, beforePrivate] of Object.entries(
      snapshot.beforePrivateDocs
    )) {
      const currentPrivate = await adapter.getPrivateCost(docId);
      const expectedMigrated = snapshot.plannedPrivatePayloads?.[docId];

      if (beforePrivate === null) {
        if (currentPrivate === null) {
          ignored.push({
            docId,
            collection: 'product_internal_costs',
            reason: 'already_absent_in_before_state',
          });
          continue;
        }

        const changedFields = expectedMigrated
          ? diffDocumentFields(expectedMigrated, currentPrivate)
          : (() => {
              const fallbackExpected: Record<string, unknown> = {
                productId: docId,
                costPrice: snapshot.beforePublicDocs[docId]?.costPrice,
                updatedByUid: snapshot.actorUid,
              };
              const diff: string[] = [];
              if (currentPrivate.costPrice !== fallbackExpected.costPrice) {
                diff.push('costPrice');
              }
              if (currentPrivate.updatedByUid !== fallbackExpected.updatedByUid) {
                diff.push('updatedByUid');
              }
              if (
                typeof currentPrivate.notes !== 'string' ||
                !currentPrivate.notes.includes('Etapa 1')
              ) {
                diff.push('notes');
              }
              return diff;
            })();

        if (changedFields.length > 0) {
          conflicts.push({
            docId,
            collection: 'product_internal_costs',
            reason:
              'Custo privado foi alterado após o snapshot da Etapa 1; exclusão abortada para preservar alteração legítima.',
            changedFields,
          });
          continue;
        }

        if (!dryRun) {
          await adapter.deletePrivateCost(docId);
        }
        deletedPrivateIds.push(docId);
      } else {
        if (currentPrivate === null) {
          conflicts.push({
            docId,
            collection: 'product_internal_costs',
            reason:
              'Custo privado existente antes do snapshot foi excluído posteriormente; restauração abortada por divergência.',
            changedFields: ['*deleted*'],
          });
          continue;
        }

        if (stableStringify(currentPrivate) === stableStringify(beforePrivate)) {
          ignored.push({
            docId,
            collection: 'product_internal_costs',
            reason: 'already_matches_before_state',
          });
          continue;
        }

        if (expectedMigrated) {
          const changedFromMigrated = diffDocumentFields(
            expectedMigrated,
            currentPrivate
          );
          if (changedFromMigrated.length > 0) {
            conflicts.push({
              docId,
              collection: 'product_internal_costs',
              reason:
                'Custo privado foi alterado posteriormente após a Etapa 1; restauração abortada para não sobrescrever alteração legítima.',
              changedFields: changedFromMigrated,
            });
            continue;
          }
        }

        if (!dryRun) {
          await adapter.setPrivateCost(docId, deepCloneRecord(beforePrivate));
        }
        restoredPrivateIds.push(docId);
      }
    }
  } else if (snapshot.stage === 'stage2_strip_public_cost') {
    // Etapa 2 nunca altera /product_internal_costs; portanto o rollback preserva intactos todos os custos privados.
    for (const docId of Object.keys(snapshot.beforePrivateDocs)) {
      ignored.push({
        docId,
        collection: 'product_internal_costs',
        reason: 'stage2_rollback_never_mutates_private_costs',
      });
    }

    for (const [docId, beforePublic] of Object.entries(
      snapshot.beforePublicDocs
    )) {
      const currentPublic = await adapter.getPublicProduct(docId);
      if (!currentPublic) {
        conflicts.push({
          docId,
          collection: 'products',
          reason:
            'Documento público foi excluído após o snapshot da Etapa 2; restauração abortada para não recriar item excluído.',
          changedFields: ['*deleted*'],
        });
        continue;
      }

      const changedPublicFields = diffDocumentFields(
        beforePublic,
        currentPublic,
        ['costPrice']
      );

      if (changedPublicFields.length > 0) {
        conflicts.push({
          docId,
          collection: 'products',
          reason:
            'Documento público recebeu alterações legítimas posteriores ao snapshot; restauração interrompida para este item.',
          changedFields: changedPublicFields,
        });
        continue;
      }

      if (!hasOwn(beforePublic, 'costPrice')) {
        ignored.push({
          docId,
          collection: 'products',
          reason: 'no_legacy_cost_to_restore',
        });
        continue;
      }

      if (
        hasOwn(currentPublic, 'costPrice') &&
        stableStringify(currentPublic.costPrice) ===
          stableStringify(beforePublic.costPrice)
      ) {
        ignored.push({
          docId,
          collection: 'products',
          reason: 'already_matches_before_state',
        });
        continue;
      }

      // Restaura exclusivamente o campo `costPrice` sobre o documento atual verificado sem divergências
      const restoredPublic: Record<string, unknown> = {
        ...deepCloneRecord(currentPublic),
        costPrice: deepCloneRecord(beforePublic.costPrice),
      };

      if (!dryRun) {
        await adapter.setPublicProduct(docId, restoredPublic);
      }
      restoredPublicIds.push(docId);
    }
  }

  return {
    ok: conflicts.length === 0,
    dryRun,
    checksumValid: true,
    restoredPublicCount: restoredPublicIds.length,
    restoredPrivateCount: restoredPrivateIds.length,
    deletedPrivateCount: deletedPrivateIds.length,
    ignoredCount: ignored.length,
    conflictCount: conflicts.length,
    restoredPublicIds,
    restoredPrivateIds,
    deletedPrivateIds,
    ignored,
    conflicts,
  };
}

/**
 * Adaptador em memória com paginação real por cursor e transação por documento
 * para testes automatizados determinísticos da migração, concorrência e rollback.
 */
export function createInMemoryProductCostMigrationAdapter(initial?: {
  products?: Record<string, Record<string, unknown>>;
  productInternalCosts?: Record<string, Record<string, unknown>>;
  onBeforeTransactionRead?: (docId: string) => void | Promise<void>;
  onBeforeSetPrivateCost?: (docId: string) => void | Promise<void>;
  onBeforeSetPublicProduct?: (docId: string) => void | Promise<void>;
}): ProductCostMigrationAdapter & {
  products: Map<string, Record<string, unknown>>;
  productInternalCosts: Map<string, Record<string, unknown>>;
  savedSnapshots: Map<string, ProductCostMigrationBackupSnapshot>;
  publicWriteCount: number;
  privateWriteCount: number;
  privateDeleteCount: number;
} {
  const products = new Map<string, Record<string, unknown>>();
  const productInternalCosts = new Map<string, Record<string, unknown>>();
  const savedSnapshots = new Map<string, ProductCostMigrationBackupSnapshot>();

  for (const [id, data] of Object.entries(initial?.products || {})) {
    products.set(id, deepCloneRecord(data));
  }
  for (const [id, data] of Object.entries(initial?.productInternalCosts || {})) {
    productInternalCosts.set(id, deepCloneRecord(data));
  }

  const adapter: ProductCostMigrationAdapter & {
    products: Map<string, Record<string, unknown>>;
    productInternalCosts: Map<string, Record<string, unknown>>;
    savedSnapshots: Map<string, ProductCostMigrationBackupSnapshot>;
    publicWriteCount: number;
    privateWriteCount: number;
    privateDeleteCount: number;
  } = {
    products,
    productInternalCosts,
    savedSnapshots,
    publicWriteCount: 0,
    privateWriteCount: 0,
    privateDeleteCount: 0,
    async listPublicProductsPage(cursor: unknown | null, pageSize: number) {
      const sorted = Array.from(products.entries()).sort(([a], [b]) =>
        a.localeCompare(b)
      );
      const startIndex =
        typeof cursor === 'string'
          ? sorted.findIndex(([id]) => id > cursor)
          : 0;
      if (startIndex < 0) {
        return { docs: [], nextCursor: null };
      }
      const slice = sorted.slice(startIndex, startIndex + pageSize);
      const hasMore = startIndex + slice.length < sorted.length;
      return {
        docs: slice.map(([docId, data]) => ({
          docId,
          data: deepCloneRecord(data),
        })),
        nextCursor: hasMore ? slice[slice.length - 1][0] : null,
      };
    },
    async listPrivateCostsPage(cursor: unknown | null, pageSize: number) {
      const sorted = Array.from(productInternalCosts.entries()).sort(
        ([a], [b]) => a.localeCompare(b)
      );
      const startIndex =
        typeof cursor === 'string'
          ? sorted.findIndex(([id]) => id > cursor)
          : 0;
      if (startIndex < 0) {
        return { docs: [], nextCursor: null };
      }
      const slice = sorted.slice(startIndex, startIndex + pageSize);
      const hasMore = startIndex + slice.length < sorted.length;
      return {
        docs: slice.map(([docId, data]) => ({
          docId,
          data: deepCloneRecord(data),
        })),
        nextCursor: hasMore ? slice[slice.length - 1][0] : null,
      };
    },
    async listPublicProducts() {
      const res = await collectAllPages(
        adapter.listPublicProductsPage?.bind(adapter),
        async () => [],
        DEFAULT_MIGRATION_PAGE_SIZE
      );
      return res.docs;
    },
    async listPrivateCosts() {
      const res = await collectAllPages(
        adapter.listPrivateCostsPage?.bind(adapter),
        async () => [],
        DEFAULT_MIGRATION_PAGE_SIZE
      );
      return res.docs;
    },
    async getPublicProduct(docId: string) {
      const found = products.get(docId);
      return found ? deepCloneRecord(found) : null;
    },
    async getPrivateCost(docId: string) {
      const found = productInternalCosts.get(docId);
      return found ? deepCloneRecord(found) : null;
    },
    async setPublicProduct(docId: string, payload: Record<string, unknown>) {
      if (initial?.onBeforeSetPublicProduct) {
        await initial.onBeforeSetPublicProduct(docId);
      }
      adapter.publicWriteCount += 1;
      products.set(docId, deepCloneRecord(payload));
    },
    async setPrivateCost(docId: string, payload: Record<string, unknown>) {
      if (initial?.onBeforeSetPrivateCost) {
        await initial.onBeforeSetPrivateCost(docId);
      }
      adapter.privateWriteCount += 1;
      productInternalCosts.set(docId, deepCloneRecord(payload));
    },
    async deletePrivateCost(docId: string) {
      adapter.privateDeleteCount += 1;
      productInternalCosts.delete(docId);
    },
    async saveMigrationSnapshot(snapshot: ProductCostMigrationBackupSnapshot) {
      savedSnapshots.set(snapshot.snapshotId, deepCloneRecord(snapshot));
    },
    async runPublicProductCleanupTransaction(docId, handler) {
      if (initial?.onBeforeTransactionRead) {
        await initial.onBeforeTransactionRead(docId);
      }
      const currentPublic = products.has(docId)
        ? deepCloneRecord(products.get(docId)!)
        : null;
      const currentPrivate = productInternalCosts.has(docId)
        ? deepCloneRecord(productInternalCosts.get(docId)!)
        : null;
      const decision = handler(currentPublic, currentPrivate);
      if (decision.action === 'write' && decision.cleanedPayload) {
        if (initial?.onBeforeSetPublicProduct) {
          await initial.onBeforeSetPublicProduct(docId);
        }
        adapter.publicWriteCount += 1;
        products.set(docId, deepCloneRecord(decision.cleanedPayload));
      }
      return {
        decision,
        observedPublic: currentPublic,
        observedPrivate: currentPrivate,
      };
    },
  };

  return adapter;
}

/**
 * Adaptador Firestore real com paginação integral por cursor (`startAfter`),
 * sem filtro restritivo de `stock` em `/products`, e limpeza transacional (`runTransaction`)
 * pronto para execução manual autorizada pelo administrador
 * (NUNCA executado automaticamente sem autorização humana explícita).
 */
export function createFirestoreProductCostMigrationAdapter(
  db: Firestore,
  options?: { pageSize?: number }
): ProductCostMigrationAdapter {
  const defaultPageSize = Math.max(
    1,
    Math.floor(options?.pageSize ?? DEFAULT_MIGRATION_PAGE_SIZE)
  );

  const listPublicProductsPage = async (
    cursor: unknown | null,
    pageSize: number
  ): Promise<MigrationPageResult> => {
    const safeLimit = Math.max(1, Math.floor(pageSize || defaultPageSize));
    const constraints: QueryConstraint[] = [orderBy(documentId())];
    if (cursor) {
      constraints.push(startAfter(cursor));
    }
    constraints.push(limit(safeLimit));
    const snap = await getDocs(query(collection(db, 'products'), ...constraints));
    const lastDoc =
      snap.docs.length === safeLimit ? snap.docs[snap.docs.length - 1] : null;
    return {
      docs: snap.docs.map((d) => ({
        docId: d.id,
        data: d.data() as Record<string, unknown>,
      })),
      nextCursor: lastDoc,
    };
  };

  const listPrivateCostsPage = async (
    cursor: unknown | null,
    pageSize: number
  ): Promise<MigrationPageResult> => {
    const safeLimit = Math.max(1, Math.floor(pageSize || defaultPageSize));
    // Sem filtro `where('costPrice', '>=', 0)` para jamais omitir registros legados ou inválidos
    const constraints: QueryConstraint[] = [orderBy(documentId())];
    if (cursor) {
      constraints.push(startAfter(cursor));
    }
    constraints.push(limit(safeLimit));
    const snap = await getDocs(
      query(collection(db, 'product_internal_costs'), ...constraints)
    );
    const lastDoc =
      snap.docs.length === safeLimit ? snap.docs[snap.docs.length - 1] : null;
    return {
      docs: snap.docs.map((d) => ({
        docId: d.id,
        data: d.data() as Record<string, unknown>,
      })),
      nextCursor: lastDoc,
    };
  };

  return {
    listPublicProductsPage,
    listPrivateCostsPage,
    async listPublicProducts() {
      const res = await collectAllPages(
        listPublicProductsPage,
        async () => [],
        defaultPageSize
      );
      return res.docs;
    },
    async listPrivateCosts() {
      const res = await collectAllPages(
        listPrivateCostsPage,
        async () => [],
        defaultPageSize
      );
      return res.docs;
    },
    async getPublicProduct(docId: string) {
      const snap = await getDoc(doc(db, 'products', docId));
      return snap.exists() ? (snap.data() as Record<string, unknown>) : null;
    },
    async getPrivateCost(docId: string) {
      const snap = await getDoc(doc(db, 'product_internal_costs', docId));
      return snap.exists() ? (snap.data() as Record<string, unknown>) : null;
    },
    async setPublicProduct(docId: string, payload: Record<string, unknown>) {
      await setDoc(doc(db, 'products', docId), payload);
    },
    async setPrivateCost(docId: string, payload: Record<string, unknown>) {
      await setDoc(doc(db, 'product_internal_costs', docId), payload);
    },
    async deletePrivateCost(docId: string) {
      await deleteDoc(doc(db, 'product_internal_costs', docId));
    },
    async saveMigrationSnapshot(snapshot: ProductCostMigrationBackupSnapshot) {
      await setDoc(doc(db, 'migration_snapshots', snapshot.snapshotId), {
        schemaVersion: snapshot.schemaVersion,
        snapshotId: snapshot.snapshotId,
        stage: snapshot.stage,
        createdAtIso: snapshot.createdAtIso,
        actorUid: snapshot.actorUid,
        ...(snapshot.actorEmail ? { actorEmail: snapshot.actorEmail } : {}),
        checksum: snapshot.checksum,
        payloadJson: JSON.stringify(snapshot),
      });
    },
    async runPublicProductCleanupTransaction(docId, handler) {
      return runTransaction(db, async (tx) => {
        const pubRef = doc(db, 'products', docId);
        const privRef = doc(db, 'product_internal_costs', docId);
        const [pubSnap, privSnap] = await Promise.all([
          tx.get(pubRef),
          tx.get(privRef),
        ]);
        const currentPublic = pubSnap.exists()
          ? (pubSnap.data() as Record<string, unknown>)
          : null;
        const currentPrivate = privSnap.exists()
          ? (privSnap.data() as Record<string, unknown>)
          : null;

        const decision = handler(currentPublic, currentPrivate);
        if (decision.action === 'write' && decision.cleanedPayload) {
          tx.set(pubRef, decision.cleanedPayload);
        }
        return {
          decision,
          observedPublic: currentPublic,
          observedPrivate: currentPrivate,
        };
      });
    },
  };
}
