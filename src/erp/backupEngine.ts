/**
 * Motor de Backup Corporativo Independente do Dispositivo (v2 Completo + Lotes em Nuvem)
 *
 * Responsabilidades:
 * - Geração de snapshots completos de TODOS os módulos do ERP com checksum FNV2 determinístico
 * - Particionamento automático em chunks (`/erp_backups/{id}/chunks`) removendo o teto de 500 itens / 1 MB por doc
 * - Política de retenção automática de 14 dias em nuvem (Firestore `erp_backups`)
 * - Validação de arquivos JSON (v2 completo com ou sem `modules`, e compatibilidade de leitura com v1 legado)
 * - Prévia de restauração e detecção de conflitos em todas as coleções (preservando registros mais recentes por padrão)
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
import {
  type CustomerItem,
  type SupplierItem,
  toFirestoreCustomerPayload,
  toFirestoreSupplierPayload,
} from './customerSupplierRegistrations';
import {
  type ServiceItem,
  type CompanyProfile,
  toFirestoreServicePayload,
  toFirestoreCompanyProfilePayload,
} from './serviceCatalog';
import {
  type SellerItem,
  type OperationNatureItem,
  toFirestoreSellerPayload,
  toFirestoreOperationNaturePayload,
} from './auxiliaryRegistrations';
import {
  type ServiceOrderRecord,
  toFirestoreServiceOrderPayload,
} from './serviceOrderModule';
import {
  type PublicBidItem,
  type CompanyCertificateItem,
  toFirestorePublicBidPayload,
  toFirestoreCertificatePayload,
} from './biddingModule';
import {
  type FinancialEntry,
  toFirestoreFinancialEntryPayload,
} from './financialModule';
import {
  type PurchaseInvoiceRecord,
  type SupplierProductLink,
  toFirestorePurchaseInvoicePayload,
  toFirestoreSupplierProductLinkPayload,
} from './nfeXmlImporter';

export const BACKUP_SCHEMA_VERSION = 2;
export const BACKUP_RETENTION_DAYS = 14;
export const BACKUP_RETENTION_MS = BACKUP_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const MAX_BACKUP_PAYLOAD_BYTES = 780_000; // Margem segura abaixo do limite de 1 MB do Firestore por doc único
export const MAX_SINGLE_DOC_ITEMS = 500;
export const MAX_CLOUD_CHUNK_ITEMS = 150;
export const MAX_CLOUD_CHUNK_BYTES = 420_000;

export type BackupSnapshotKind = 'daily' | 'manual' | 'pre_restore';

export type ErpBackupCollectionKey =
  | 'products'
  | 'solicitacoes_orcamento'
  | 'customers'
  | 'suppliers'
  | 'services'
  | 'sellers'
  | 'operation_natures'
  | 'company_profile'
  | 'service_orders'
  | 'public_bids'
  | 'company_certificates'
  | 'financial_entries'
  | 'purchase_invoices'
  | 'supplier_product_links';

export type ErpBackupChunkBucket =
  | 'products'
  | 'quotes'
  | 'customers'
  | 'suppliers'
  | 'services'
  | 'sellers'
  | 'operationNatures'
  | 'companyProfile'
  | 'serviceOrders'
  | 'publicBids'
  | 'certificates'
  | 'financialEntries'
  | 'purchaseInvoices'
  | 'supplierProductLinks';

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

export interface BackupExtraModules {
  customers?: CustomerItem[];
  suppliers?: SupplierItem[];
  services?: ServiceItem[];
  sellers?: SellerItem[];
  operationNatures?: OperationNatureItem[];
  companyProfile?: CompanyProfile;
  serviceOrders?: ServiceOrderRecord[];
  publicBids?: PublicBidItem[];
  certificates?: CompanyCertificateItem[];
  financialEntries?: FinancialEntry[];
  purchaseInvoices?: PurchaseInvoiceRecord[];
  supplierProductLinks?: SupplierProductLink[];
}

export interface BackupCurrentErpState {
  products: Product[];
  solicitacoes: SolicitacaoOrcamento[];
  orders: Order[];
  modules?: BackupExtraModules;
}

export interface BackupSnapshotSummary {
  productsCount: number;
  quotesCount: number;
  ordersCount: number;
  estimatedBytes: number;
  customersCount?: number;
  suppliersCount?: number;
  servicesCount?: number;
  sellersCount?: number;
  operationNaturesCount?: number;
  companyProfileCount?: number;
  serviceOrdersCount?: number;
  publicBidsCount?: number;
  certificatesCount?: number;
  financialEntriesCount?: number;
  purchaseInvoicesCount?: number;
  supplierProductLinksCount?: number;
  totalRecordsCount?: number;
  chunkCount?: number;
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
  chunked?: boolean;
  chunkCount?: number;
  summary: BackupSnapshotSummary;
  products: BackupProductEntry[];
  quotes: BackupQuoteEntry[];
  modules?: BackupExtraModules;
}

export interface ErpBackupChunkItem {
  bucket: ErpBackupChunkBucket;
  data: unknown;
}

export interface ErpBackupChunkDocument {
  id: string;
  backupId: string;
  chunkIndex: number;
  totalChunks: number;
  actorUid: string;
  createdAtMs: number;
  items: ErpBackupChunkItem[];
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
  collection: ErpBackupCollectionKey;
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
  collection: ErpBackupCollectionKey;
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
  writeCollectionDoc?(
    collectionName: Exclude<
      ErpBackupCollectionKey,
      'products' | 'solicitacoes_orcamento'
    >,
    docId: string,
    payload: Record<string, unknown>,
    options?: { isOverwrite?: boolean }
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
    return (value as { toDate: () => Date })
      .toDate()
      .toISOString() as unknown as T;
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

function sortById<T extends { id: string }>(items?: ReadonlyArray<T>): T[] {
  if (!items || items.length === 0) return [];
  return [...items].sort((a, b) =>
    String(a.id || '').localeCompare(String(b.id || ''))
  );
}

export function normalizeBackupExtraModules(
  modules?: BackupExtraModules
): BackupExtraModules | undefined {
  if (!modules) return undefined;
  const cleaned: BackupExtraModules = {};
  if (modules.customers && modules.customers.length > 0) {
    cleaned.customers = sortById(modules.customers);
  }
  if (modules.suppliers && modules.suppliers.length > 0) {
    cleaned.suppliers = sortById(modules.suppliers);
  }
  if (modules.services && modules.services.length > 0) {
    cleaned.services = sortById(modules.services);
  }
  if (modules.sellers && modules.sellers.length > 0) {
    cleaned.sellers = sortById(modules.sellers);
  }
  if (modules.operationNatures && modules.operationNatures.length > 0) {
    cleaned.operationNatures = sortById(modules.operationNatures);
  }
  if (modules.companyProfile) {
    cleaned.companyProfile = modules.companyProfile;
  }
  if (modules.serviceOrders && modules.serviceOrders.length > 0) {
    cleaned.serviceOrders = sortById(modules.serviceOrders);
  }
  if (modules.publicBids && modules.publicBids.length > 0) {
    cleaned.publicBids = sortById(modules.publicBids);
  }
  if (modules.certificates && modules.certificates.length > 0) {
    cleaned.certificates = sortById(modules.certificates);
  }
  if (modules.financialEntries && modules.financialEntries.length > 0) {
    cleaned.financialEntries = sortById(modules.financialEntries);
  }
  if (modules.purchaseInvoices && modules.purchaseInvoices.length > 0) {
    cleaned.purchaseInvoices = sortById(modules.purchaseInvoices);
  }
  if (modules.supplierProductLinks && modules.supplierProductLinks.length > 0) {
    cleaned.supplierProductLinks = sortById(modules.supplierProductLinks);
  }
  return Object.keys(cleaned).length > 0
    ? stripUndefinedDeep(cleaned)
    : undefined;
}

export function hasBackupExtraModules(modules?: BackupExtraModules): boolean {
  if (!modules) return false;
  return Boolean(
    (modules.customers && modules.customers.length > 0) ||
      (modules.suppliers && modules.suppliers.length > 0) ||
      (modules.services && modules.services.length > 0) ||
      (modules.sellers && modules.sellers.length > 0) ||
      (modules.operationNatures && modules.operationNatures.length > 0) ||
      modules.companyProfile ||
      (modules.serviceOrders && modules.serviceOrders.length > 0) ||
      (modules.publicBids && modules.publicBids.length > 0) ||
      (modules.certificates && modules.certificates.length > 0) ||
      (modules.financialEntries && modules.financialEntries.length > 0) ||
      (modules.purchaseInvoices && modules.purchaseInvoices.length > 0) ||
      (modules.supplierProductLinks && modules.supplierProductLinks.length > 0)
  );
}

export function computeBackupPayloadChecksum(
  products: BackupProductEntry[],
  quotes: BackupQuoteEntry[],
  modules?: BackupExtraModules
): string {
  const normalizedExtra = normalizeBackupExtraModules(modules);
  const normalizedBase = {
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

  if (!normalizedExtra) {
    return computeDeterministicChecksum(stableStringify(normalizedBase));
  }

  return computeDeterministicChecksum(
    stableStringify({
      ...normalizedBase,
      modules: normalizedExtra,
    })
  );
}

export function getBackupTotalRecordsCount(
  snap: Pick<ErpCloudBackupDocument, 'summary' | 'products' | 'quotes' | 'modules'>
): number {
  if (typeof snap.summary?.totalRecordsCount === 'number') {
    return snap.summary.totalRecordsCount;
  }
  const s = snap.summary;
  if (s) {
    return (
      (s.productsCount || 0) +
      (s.quotesCount || 0) +
      (s.customersCount || 0) +
      (s.suppliersCount || 0) +
      (s.servicesCount || 0) +
      (s.sellersCount || 0) +
      (s.operationNaturesCount || 0) +
      (s.companyProfileCount || 0) +
      (s.serviceOrdersCount || 0) +
      (s.publicBidsCount || 0) +
      (s.certificatesCount || 0) +
      (s.financialEntriesCount || 0) +
      (s.purchaseInvoicesCount || 0) +
      (s.supplierProductLinksCount || 0)
    );
  }
  return snap.products.length + snap.quotes.length;
}

export function isCloudBackupManifestOnly(
  snapshot: ErpCloudBackupDocument
): boolean {
  return Boolean(
    snapshot &&
      snapshot.chunked &&
      snapshot.products.length === 0 &&
      snapshot.quotes.length === 0 &&
      !hasBackupExtraModules(snapshot.modules) &&
      getBackupTotalRecordsCount(snapshot) > 0
  );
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

function parseIsoTimestampMs(raw?: string): number {
  if (!raw || typeof raw !== 'string') return 0;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

function sanitizeBackupDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
  return cleaned || `backup-${Date.now()}`;
}

/**
 * Monta um snapshot completo e verificável de todos os módulos do ERP.
 * Deduplica espelhos (`orders`) por `canonicalId` para impedir registros duplicados no backup.
 */
export function buildErpBackupDocument(params: {
  products: Product[];
  solicitacoes: SolicitacaoOrcamento[];
  orders: Order[];
  modules?: BackupExtraModules;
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
      canonicalStatus:
        sol.canonicalStatus || mirror?.canonicalStatus || 'novo_pedido',
      solicitacao: { ...sol, id: canonicalId, canonicalId },
      ...(mirror ? { orderMirror: { ...mirror, canonicalId } } : {}),
    });
  }

  for (const ord of params.orders) {
    const canonicalId = (
      ord.canonicalId ||
      ord.solicitacaoId ||
      ord.id ||
      ''
    ).trim();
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
  const sanitizedModules = normalizeBackupExtraModules(params.modules);
  const checksum = computeBackupPayloadChecksum(
    sanitizedProducts,
    sanitizedQuotes,
    sanitizedModules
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

  const extraCounts = sanitizedModules
    ? {
        customersCount: sanitizedModules.customers?.length || 0,
        suppliersCount: sanitizedModules.suppliers?.length || 0,
        servicesCount: sanitizedModules.services?.length || 0,
        sellersCount: sanitizedModules.sellers?.length || 0,
        operationNaturesCount: sanitizedModules.operationNatures?.length || 0,
        companyProfileCount: sanitizedModules.companyProfile ? 1 : 0,
        serviceOrdersCount: sanitizedModules.serviceOrders?.length || 0,
        publicBidsCount: sanitizedModules.publicBids?.length || 0,
        certificatesCount: sanitizedModules.certificates?.length || 0,
        financialEntriesCount: sanitizedModules.financialEntries?.length || 0,
        purchaseInvoicesCount: sanitizedModules.purchaseInvoices?.length || 0,
        supplierProductLinksCount:
          sanitizedModules.supplierProductLinks?.length || 0,
      }
    : undefined;

  const extraTotal = extraCounts
    ? Object.values(extraCounts).reduce((acc, n) => acc + n, 0)
    : 0;

  const summary: BackupSnapshotSummary = {
    productsCount: sanitizedProducts.length,
    quotesCount: sanitizedQuotes.length,
    ordersCount: sanitizedQuotes.length,
    estimatedBytes: 0,
    ...(extraCounts
      ? {
          ...extraCounts,
          totalRecordsCount:
            sanitizedProducts.length + sanitizedQuotes.length + extraTotal,
        }
      : {}),
  };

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
    summary,
    products: sanitizedProducts,
    quotes: sanitizedQuotes,
    ...(sanitizedModules ? { modules: sanitizedModules } : {}),
  });

  const estimatedBytes = new TextEncoder().encode(
    JSON.stringify(baseDoc)
  ).length;
  baseDoc.summary.estimatedBytes = estimatedBytes;

  return baseDoc;
}

/**
 * Decide se o snapshot deve ser particionado em subcoleção `/chunks` na nuvem:
 * - Mais de 500 produtos ou 500 orçamentos
 * - Presença de módulos extras (`modules`) para não estourar o documento pai
 * - Payload serializado acima do limite seguro de documento único
 */
export function shouldChunkCloudBackup(
  snapshot: ErpCloudBackupDocument,
  serializedBytes?: number
): boolean {
  if (
    snapshot.products.length > MAX_SINGLE_DOC_ITEMS ||
    snapshot.quotes.length > MAX_SINGLE_DOC_ITEMS ||
    hasBackupExtraModules(snapshot.modules)
  ) {
    return true;
  }
  const bytes =
    serializedBytes ??
    new TextEncoder().encode(JSON.stringify(stripUndefinedDeep(snapshot))).length;
  return bytes > MAX_BACKUP_PAYLOAD_BYTES;
}

/**
 * Quebra um snapshot completo (sem teto de quantidade) em documento-manifesto leve
 * + lista ordenada de chunks respeitando limite de itens e bytes por documento Firestore.
 */
export function splitBackupIntoFirestoreChunks(
  snapshot: ErpCloudBackupDocument,
  options?: { maxChunkItems?: number; maxChunkBytes?: number }
): {
  manifest: ErpCloudBackupDocument;
  chunks: ErpBackupChunkDocument[];
} {
  const maxItems = Math.max(1, options?.maxChunkItems ?? MAX_CLOUD_CHUNK_ITEMS);
  const maxBytes = Math.max(
    10_000,
    options?.maxChunkBytes ?? MAX_CLOUD_CHUNK_BYTES
  );
  const cleanSnap = stripUndefinedDeep(snapshot);
  const encoder = new TextEncoder();

  const stream: ErpBackupChunkItem[] = [];
  for (const p of cleanSnap.products) {
    stream.push({ bucket: 'products', data: p });
  }
  for (const q of cleanSnap.quotes) {
    stream.push({ bucket: 'quotes', data: q });
  }

  const mods = cleanSnap.modules;
  if (mods) {
    for (const c of mods.customers ?? []) {
      stream.push({ bucket: 'customers', data: c });
    }
    for (const s of mods.suppliers ?? []) {
      stream.push({ bucket: 'suppliers', data: s });
    }
    for (const srv of mods.services ?? []) {
      stream.push({ bucket: 'services', data: srv });
    }
    for (const sel of mods.sellers ?? []) {
      stream.push({ bucket: 'sellers', data: sel });
    }
    for (const nat of mods.operationNatures ?? []) {
      stream.push({ bucket: 'operationNatures', data: nat });
    }
    if (mods.companyProfile) {
      stream.push({ bucket: 'companyProfile', data: mods.companyProfile });
    }
    for (const os of mods.serviceOrders ?? []) {
      stream.push({ bucket: 'serviceOrders', data: os });
    }
    for (const bid of mods.publicBids ?? []) {
      stream.push({ bucket: 'publicBids', data: bid });
    }
    for (const cert of mods.certificates ?? []) {
      stream.push({ bucket: 'certificates', data: cert });
    }
    for (const fin of mods.financialEntries ?? []) {
      stream.push({ bucket: 'financialEntries', data: fin });
    }
    for (const inv of mods.purchaseInvoices ?? []) {
      // Se um único XML armazenado for grande demais para o teto do chunk, preserva os metadados e itens fiscais completos
      const itemBytes = encoder.encode(JSON.stringify(inv)).length;
      if (itemBytes > maxBytes * 0.85 && inv.rawXml) {
        const { rawXml: _omitLargeRawXml, ...rest } = inv;
        stream.push({ bucket: 'purchaseInvoices', data: rest });
      } else {
        stream.push({ bucket: 'purchaseInvoices', data: inv });
      }
    }
    for (const link of mods.supplierProductLinks ?? []) {
      stream.push({ bucket: 'supplierProductLinks', data: link });
    }
  }

  const rawChunkBuckets: ErpBackupChunkItem[][] = [];
  let currentItems: ErpBackupChunkItem[] = [];
  let currentBytes = 250; // Overhead do cabeçalho do chunk

  for (const entry of stream) {
    const entryBytes = encoder.encode(JSON.stringify(entry)).length + 8;
    const wouldExceedItems = currentItems.length >= maxItems;
    const wouldExceedBytes =
      currentItems.length > 0 && currentBytes + entryBytes > maxBytes;

    if (wouldExceedItems || wouldExceedBytes) {
      rawChunkBuckets.push(currentItems);
      currentItems = [];
      currentBytes = 250;
    }

    currentItems.push(entry);
    currentBytes += entryBytes;
  }

  if (currentItems.length > 0) {
    rawChunkBuckets.push(currentItems);
  }

  const totalChunks = rawChunkBuckets.length;
  const chunks: ErpBackupChunkDocument[] = rawChunkBuckets.map((items, idx) => ({
    id: `chunk-${String(idx + 1).padStart(4, '0')}`,
    backupId: cleanSnap.id,
    chunkIndex: idx,
    totalChunks,
    actorUid: cleanSnap.actorUid,
    createdAtMs: cleanSnap.createdAtMs,
    items,
  }));

  const manifest: ErpCloudBackupDocument = {
    id: cleanSnap.id,
    schemaVersion: cleanSnap.schemaVersion,
    kind: cleanSnap.kind,
    backupDateKey: cleanSnap.backupDateKey,
    createdAt: cleanSnap.createdAt,
    createdAtMs: cleanSnap.createdAtMs,
    expiresAtMs: cleanSnap.expiresAtMs,
    actorUid: cleanSnap.actorUid,
    actorEmail: cleanSnap.actorEmail,
    label: cleanSnap.label,
    checksum: cleanSnap.checksum,
    chunked: totalChunks > 0,
    chunkCount: totalChunks,
    summary: {
      ...cleanSnap.summary,
      totalRecordsCount:
        cleanSnap.summary.totalRecordsCount ??
        cleanSnap.products.length + cleanSnap.quotes.length,
      chunkCount: totalChunks,
    },
    products: [],
    quotes: [],
  };

  return { manifest, chunks };
}

/**
 * Reconstroi um `ErpCloudBackupDocument` completo a partir do manifesto + chunks ordenados.
 */
export function assembleBackupFromFirestoreChunks(
  manifest: ErpCloudBackupDocument,
  chunks: ReadonlyArray<ErpBackupChunkDocument>
): ErpCloudBackupDocument {
  const expectedChunks =
    manifest.chunkCount ?? manifest.summary?.chunkCount ?? chunks.length;
  const sortedChunks = [...chunks].sort(
    (a, b) => a.chunkIndex - b.chunkIndex
  );

  if (expectedChunks > 0 && sortedChunks.length < expectedChunks) {
    throw new Error(
      `Backup particionado incompleto na nuvem: esperado(s) ${expectedChunks} lote(s), encontrado(s) ${sortedChunks.length}.`
    );
  }

  const products: BackupProductEntry[] = [...(manifest.products || [])];
  const quotes: BackupQuoteEntry[] = [...(manifest.quotes || [])];
  const modules: BackupExtraModules = { ...(manifest.modules || {}) };

  const customers: CustomerItem[] = [...(modules.customers || [])];
  const suppliers: SupplierItem[] = [...(modules.suppliers || [])];
  const services: ServiceItem[] = [...(modules.services || [])];
  const sellers: SellerItem[] = [...(modules.sellers || [])];
  const operationNatures: OperationNatureItem[] = [
    ...(modules.operationNatures || []),
  ];
  let companyProfile: CompanyProfile | undefined = modules.companyProfile;
  const serviceOrders: ServiceOrderRecord[] = [
    ...(modules.serviceOrders || []),
  ];
  const publicBids: PublicBidItem[] = [...(modules.publicBids || [])];
  const certificates: CompanyCertificateItem[] = [
    ...(modules.certificates || []),
  ];
  const financialEntries: FinancialEntry[] = [
    ...(modules.financialEntries || []),
  ];
  const purchaseInvoices: PurchaseInvoiceRecord[] = [
    ...(modules.purchaseInvoices || []),
  ];
  const supplierProductLinks: SupplierProductLink[] = [
    ...(modules.supplierProductLinks || []),
  ];

  for (const chunk of sortedChunks) {
    for (const item of chunk.items || []) {
      switch (item.bucket) {
        case 'products':
          products.push(item.data as BackupProductEntry);
          break;
        case 'quotes':
          quotes.push(item.data as BackupQuoteEntry);
          break;
        case 'customers':
          customers.push(item.data as CustomerItem);
          break;
        case 'suppliers':
          suppliers.push(item.data as SupplierItem);
          break;
        case 'services':
          services.push(item.data as ServiceItem);
          break;
        case 'sellers':
          sellers.push(item.data as SellerItem);
          break;
        case 'operationNatures':
          operationNatures.push(item.data as OperationNatureItem);
          break;
        case 'companyProfile':
          companyProfile = item.data as CompanyProfile;
          break;
        case 'serviceOrders':
          serviceOrders.push(item.data as ServiceOrderRecord);
          break;
        case 'publicBids':
          publicBids.push(item.data as PublicBidItem);
          break;
        case 'certificates':
          certificates.push(item.data as CompanyCertificateItem);
          break;
        case 'financialEntries':
          financialEntries.push(item.data as FinancialEntry);
          break;
        case 'purchaseInvoices':
          purchaseInvoices.push(item.data as PurchaseInvoiceRecord);
          break;
        case 'supplierProductLinks':
          supplierProductLinks.push(item.data as SupplierProductLink);
          break;
      }
    }
  }

  const normalizedExtra = normalizeBackupExtraModules({
    customers,
    suppliers,
    services,
    sellers,
    operationNatures,
    companyProfile,
    serviceOrders,
    publicBids,
    certificates,
    financialEntries,
    purchaseInvoices,
    supplierProductLinks,
  });

  const sortedProducts = [...products].sort((a, b) => a.id.localeCompare(b.id));
  const sortedQuotes = [...quotes].sort((a, b) =>
    a.canonicalId.localeCompare(b.canonicalId)
  );

  return {
    ...manifest,
    products: sortedProducts,
    quotes: sortedQuotes,
    ...(normalizedExtra ? { modules: normalizedExtra } : {}),
  };
}

/**
 * Identifica snapshots expirados segundo a política de retenção de 14 dias.
 */
export function computeExpiredBackupIds(
  snapshots: Array<
    Pick<ErpCloudBackupDocument, 'id' | 'createdAtMs' | 'expiresAtMs'>
  >,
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
 * Verifica se um snapshot mantém integridade intacta pelo checksum.
 */
export function verifyBackupSnapshotIntegrity(
  snapshot: ErpCloudBackupDocument
): boolean {
  if (
    !snapshot ||
    !Array.isArray(snapshot.products) ||
    !Array.isArray(snapshot.quotes)
  ) {
    return false;
  }
  const recomputed = computeBackupPayloadChecksum(
    snapshot.products,
    snapshot.quotes,
    snapshot.modules
  );
  return snapshot.checksum === recomputed;
}

/**
 * Valida e converte um arquivo JSON de backup (suporta formato v2 completo e legado v1).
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
      error:
        'Arquivo JSON inválido ou corrompido (falha na leitura sintática).',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, error: 'Estrutura raiz de backup inválida.' };
  }

  // Formato v2 (com checksum e entradas tipadas, opcionalmente com `modules`)
  if (
    parsed.schemaVersion === BACKUP_SCHEMA_VERSION &&
    Array.isArray(parsed.products) &&
    Array.isArray(parsed.quotes)
  ) {
    const candidate = parsed as unknown as ErpCloudBackupDocument;
    if (isCloudBackupManifestOnly(candidate)) {
      return {
        valid: false,
        checksumVerified: false,
        error:
          'Este arquivo é apenas o índice de manifesto sem os registros completos. Baixe novamente pela aba Configurações.',
      };
    }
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

  // Retrocompatibilidade de leitura com Backup v1 legado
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
      normalizeFirestoreProduct(String(p.id || p.sku || `prod-${idx + 1}`), p, {
        includeLegacyCostPrice: true,
      })
    );
    const normalizedOrders = rawOrders.map((o, idx) =>
      normalizeFirestoreOrder(String(o.id || `ord-${idx + 1}`), o)
    );
    const normalizedSolicitacoes = rawSolicitacoes.map((s, idx) =>
      normalizeSolicitacaoOrcamento(String(s.id || `sol-${idx + 1}`), s)
    );

    const parsedCreatedMs =
      typeof parsed.generatedAt === 'string' &&
      !Number.isNaN(Date.parse(parsed.generatedAt))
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
    Boolean(a.demo) === Boolean(b.demo) &&
    Boolean(a.madeToOrder) === Boolean(b.madeToOrder) &&
    Number(a.costPrice ?? 0) === Number(b.costPrice ?? 0) &&
    Number(a.referencePrice ?? 0) === Number(b.referencePrice ?? 0) &&
    String(a.brand || '') === String(b.brand || '') &&
    String(a.ncm || '') === String(b.ncm || '') &&
    String(a.cest || '') === String(b.cest || '') &&
    String(a.fiscalOrigin || '') === String(b.fiscalOrigin || '') &&
    String(a.defaultCsosn || '') === String(b.defaultCsosn || '') &&
    String(a.defaultCfop || '') === String(b.defaultCfop || '') &&
    String(a.fiscalUnit || '') === String(b.fiscalUnit || '')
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
    backupEntry.solicitacao.preco_final ??
      backupEntry.orderMirror?.finalTotal ??
      0
  );
  return (
    backupEntry.canonicalStatus === liveStatus &&
    backupEntry.version === liveVersion &&
    Math.abs(backupTotal - liveTotal) < 0.005 &&
    Boolean(backupEntry.solicitacao.estoque_baixado) ===
      Boolean(liveSol?.estoque_baixado ?? liveOrder?.stockDeducted)
  );
}

function withoutAuditTimestamps(
  obj: Record<string, unknown>
): Record<string, unknown> {
  const clone = { ...obj };
  delete clone.updatedAt;
  delete clone.createdAt;
  delete clone.importedAt;
  delete clone.importedByUid;
  delete clone.importedByEmail;
  return clone;
}

function compareCollectionEntities<T>(params: {
  collection: Exclude<
    ErpBackupCollectionKey,
    'products' | 'solicitacoes_orcamento'
  >;
  backupItems: ReadonlyArray<T>;
  liveItems: ReadonlyArray<T>;
  getId: (item: T) => string;
  getLabel: (item: T) => string;
  getUpdatedAtMs: (item: T) => number;
  serializeForCompare: (item: T) => Record<string, unknown>;
  itemsOut: RestoreDiffItem[];
}) {
  const liveMap = new Map<string, T>();
  for (const live of params.liveItems) {
    const id = params.getId(live);
    if (id) liveMap.set(id, live);
  }

  for (const entry of params.backupItems) {
    const id = params.getId(entry);
    if (!id) continue;
    const label = params.getLabel(entry);
    const backupUpdatedMs = params.getUpdatedAtMs(entry);
    const live = liveMap.get(id);

    if (!live) {
      params.itemsOut.push({
        collection: params.collection,
        id,
        label,
        action: 'create_new',
        backupUpdatedAtMs: backupUpdatedMs,
        liveUpdatedAtMs: null,
        reason: 'Registro ausente no banco atual; será recriado.',
      });
      continue;
    }

    const eq =
      stableStringify(withoutAuditTimestamps(params.serializeForCompare(entry))) ===
      stableStringify(withoutAuditTimestamps(params.serializeForCompare(live)));
    const liveUpdatedMs = params.getUpdatedAtMs(live);

    if (eq) {
      params.itemsOut.push({
        collection: params.collection,
        id,
        label,
        action: 'skip_identical',
        backupUpdatedAtMs: backupUpdatedMs,
        liveUpdatedAtMs: liveUpdatedMs,
        reason: 'Dados idênticos ao banco atual; nenhuma gravação necessária.',
      });
      continue;
    }

    const liveIsNewer = liveUpdatedMs > backupUpdatedMs;
    params.itemsOut.push({
      collection: params.collection,
      id,
      label,
      action: liveIsNewer ? 'conflict_live_newer' : 'update_from_backup',
      backupUpdatedAtMs: backupUpdatedMs,
      liveUpdatedAtMs: liveUpdatedMs,
      reason: liveIsNewer
        ? 'Registro atual no banco foi editado mais recentemente. Preservado por padrão.'
        : 'Backup possui estado mais recente ou equivalente para este registro.',
    });
  }
}

/**
 * Gera a prévia detalhada da restauração com detecção de conflitos
 * comparando o snapshot (produtos, orçamentos e todos os módulos) com o estado atual.
 */
export function analyzeBackupRestorePlan(
  snapshot: ErpCloudBackupDocument,
  currentState: BackupCurrentErpState,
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
        reason:
          'Orçamento ausente no banco atual; será restaurado com espelho.',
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

  // Analisa todos os módulos extras do ERP quando presentes no snapshot
  const snapMods = snapshot.modules;
  const liveMods = currentState.modules;
  if (snapMods) {
    if (snapMods.customers?.length) {
      compareCollectionEntities({
        collection: 'customers',
        backupItems: snapMods.customers,
        liveItems: liveMods?.customers || [],
        getId: (c) => c.id,
        getLabel: (c) => `Cliente — ${c.name}`,
        getUpdatedAtMs: (c) => parseIsoTimestampMs(c.updatedAt || c.createdAt),
        serializeForCompare: toFirestoreCustomerPayload,
        itemsOut: items,
      });
    }
    if (snapMods.suppliers?.length) {
      compareCollectionEntities({
        collection: 'suppliers',
        backupItems: snapMods.suppliers,
        liveItems: liveMods?.suppliers || [],
        getId: (s) => s.id,
        getLabel: (s) => `Fornecedor — ${s.name}`,
        getUpdatedAtMs: (s) => parseIsoTimestampMs(s.updatedAt || s.createdAt),
        serializeForCompare: toFirestoreSupplierPayload,
        itemsOut: items,
      });
    }
    if (snapMods.services?.length) {
      compareCollectionEntities({
        collection: 'services',
        backupItems: snapMods.services,
        liveItems: liveMods?.services || [],
        getId: (s) => s.id,
        getLabel: (s) => `Serviço — ${s.code} ${s.name}`,
        getUpdatedAtMs: (s) => parseIsoTimestampMs(s.updatedAt || s.createdAt),
        serializeForCompare: toFirestoreServicePayload,
        itemsOut: items,
      });
    }
    if (snapMods.sellers?.length) {
      compareCollectionEntities({
        collection: 'sellers',
        backupItems: snapMods.sellers,
        liveItems: liveMods?.sellers || [],
        getId: (s) => s.id,
        getLabel: (s) => `Vendedor — ${s.name}`,
        getUpdatedAtMs: (s) => parseIsoTimestampMs(s.updatedAt || s.createdAt),
        serializeForCompare: toFirestoreSellerPayload,
        itemsOut: items,
      });
    }
    if (snapMods.operationNatures?.length) {
      compareCollectionEntities({
        collection: 'operation_natures',
        backupItems: snapMods.operationNatures,
        liveItems: liveMods?.operationNatures || [],
        getId: (n) => n.id,
        getLabel: (n) => `Natureza Fiscal — CFOP ${n.cfop} (${n.description})`,
        getUpdatedAtMs: (n) => parseIsoTimestampMs(n.updatedAt || n.createdAt),
        serializeForCompare: toFirestoreOperationNaturePayload,
        itemsOut: items,
      });
    }
    if (snapMods.companyProfile) {
      compareCollectionEntities({
        collection: 'company_profile',
        backupItems: [snapMods.companyProfile],
        liveItems: liveMods?.companyProfile ? [liveMods.companyProfile] : [],
        getId: () => 'company_profile',
        getLabel: (p) => `Perfil da Empresa — ${p.companyName}`,
        getUpdatedAtMs: (p) => parseIsoTimestampMs(p.updatedAt),
        serializeForCompare: toFirestoreCompanyProfilePayload,
        itemsOut: items,
      });
    }
    if (snapMods.serviceOrders?.length) {
      compareCollectionEntities({
        collection: 'service_orders',
        backupItems: snapMods.serviceOrders,
        liveItems: liveMods?.serviceOrders || [],
        getId: (o) => o.id,
        getLabel: (o) => `OS ${o.osNumber} — ${o.customerName}`,
        getUpdatedAtMs: (o) => parseIsoTimestampMs(o.updatedAt || o.createdAt),
        serializeForCompare: toFirestoreServiceOrderPayload,
        itemsOut: items,
      });
    }
    if (snapMods.publicBids?.length) {
      compareCollectionEntities({
        collection: 'public_bids',
        backupItems: snapMods.publicBids,
        liveItems: liveMods?.publicBids || [],
        getId: (b) => b.id,
        getLabel: (b) => `Licitação ${b.processNumber} — ${b.agencyName}`,
        getUpdatedAtMs: (b) => parseIsoTimestampMs(b.updatedAt || b.createdAt),
        serializeForCompare: toFirestorePublicBidPayload,
        itemsOut: items,
      });
    }
    if (snapMods.certificates?.length) {
      compareCollectionEntities({
        collection: 'company_certificates',
        backupItems: snapMods.certificates,
        liveItems: liveMods?.certificates || [],
        getId: (c) => c.id,
        getLabel: (c) => `Certidão — ${c.name}`,
        getUpdatedAtMs: (c) => parseIsoTimestampMs(c.updatedAt || c.createdAt),
        serializeForCompare: toFirestoreCertificatePayload,
        itemsOut: items,
      });
    }
    if (snapMods.financialEntries?.length) {
      compareCollectionEntities({
        collection: 'financial_entries',
        backupItems: snapMods.financialEntries,
        liveItems: liveMods?.financialEntries || [],
        getId: (e) => e.id,
        getLabel: (e) =>
          `Financeiro — ${e.description} (${e.counterpartyName})`,
        getUpdatedAtMs: (e) => parseIsoTimestampMs(e.updatedAt || e.createdAt),
        serializeForCompare: toFirestoreFinancialEntryPayload,
        itemsOut: items,
      });
    }
    if (snapMods.purchaseInvoices?.length) {
      compareCollectionEntities({
        collection: 'purchase_invoices',
        backupItems: snapMods.purchaseInvoices,
        liveItems: liveMods?.purchaseInvoices || [],
        getId: (inv) => inv.id,
        getLabel: (inv) =>
          `NF-e Compra ${inv.invoiceNumber} — ${inv.supplierName}`,
        getUpdatedAtMs: (inv) => parseIsoTimestampMs(inv.importedAt),
        serializeForCompare: toFirestorePurchaseInvoicePayload,
        itemsOut: items,
      });
    }
    if (snapMods.supplierProductLinks?.length) {
      compareCollectionEntities({
        collection: 'supplier_product_links',
        backupItems: snapMods.supplierProductLinks,
        liveItems: liveMods?.supplierProductLinks || [],
        getId: (l) => l.id,
        getLabel: (l) =>
          `Vínculo XML — ${l.supplierCode} -> ${l.productSku}`,
        getUpdatedAtMs: (l) => parseIsoTimestampMs(l.updatedAt),
        serializeForCompare: toFirestoreSupplierProductLinkPayload,
        itemsOut: items,
      });
    }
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
 * Executa a restauração item a item em todas as coleções com:
 * 1. Criação automática de ponto de segurança pré-restauração (para Rollback)
 * 2. Proteção estrita contra sobrescrita não confirmada de registros mais recentes
 * 3. Relatório fiel do resultado real de cada gravação
 */
export async function executeSafeRestoreWithAdapter(params: {
  plan: RestorePreviewPlan;
  currentState: BackupCurrentErpState;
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

  // 1. Cria ponto de segurança pré-restauração para permitir Rollback completo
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
      modules: currentState.modules,
      kind: 'pre_restore',
      actor,
      label: `Pré-Restauração automática (antes de ${plan.snapshotLabel})`,
    });
    await adapter.saveBackupSnapshot(preRestoreDoc);
    rollbackSnapshotId = preRestoreDoc.id;
    rollbackPayload = preRestoreDoc;
  } catch {
    const fallbackPreRestore = buildErpBackupDocument({
      products: currentState.products,
      solicitacoes: currentState.solicitacoes,
      orders: currentState.orders,
      modules: currentState.modules,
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
  const snapMods = plan.snapshot.modules;
  const customerMap = new Map(
    (snapMods?.customers || []).map((c) => [c.id, c])
  );
  const supplierMap = new Map(
    (snapMods?.suppliers || []).map((s) => [s.id, s])
  );
  const serviceMap = new Map(
    (snapMods?.services || []).map((s) => [s.id, s])
  );
  const sellerMap = new Map((snapMods?.sellers || []).map((s) => [s.id, s]));
  const natureMap = new Map(
    (snapMods?.operationNatures || []).map((n) => [n.id, n])
  );
  const serviceOrderMap = new Map(
    (snapMods?.serviceOrders || []).map((o) => [o.id, o])
  );
  const bidMap = new Map((snapMods?.publicBids || []).map((b) => [b.id, b]));
  const certMap = new Map(
    (snapMods?.certificates || []).map((c) => [c.id, c])
  );
  const financialMap = new Map(
    (snapMods?.financialEntries || []).map((f) => [f.id, f])
  );
  const invoiceMap = new Map(
    (snapMods?.purchaseInvoices || []).map((i) => [i.id, i])
  );
  const linkMap = new Map(
    (snapMods?.supplierProductLinks || []).map((l) => [l.id, l])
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

    const isOverwrite =
      diffItem.action === 'conflict_live_newer' ||
      diffItem.action === 'update_from_backup';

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
      } else if (diffItem.collection === 'solicitacoes_orcamento') {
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
      } else {
        if (!adapter.writeCollectionDoc) {
          throw new Error(
            `Adaptador de restauração não suporta gravação da coleção ${diffItem.collection}.`
          );
        }
        let payload: Record<string, unknown> | null = null;
        let targetDocId = diffItem.id;

        switch (diffItem.collection) {
          case 'customers': {
            const entry = customerMap.get(diffItem.id);
            if (entry) payload = toFirestoreCustomerPayload(entry);
            break;
          }
          case 'suppliers': {
            const entry = supplierMap.get(diffItem.id);
            if (entry) payload = toFirestoreSupplierPayload(entry);
            break;
          }
          case 'services': {
            const entry = serviceMap.get(diffItem.id);
            if (entry) payload = toFirestoreServicePayload(entry);
            break;
          }
          case 'sellers': {
            const entry = sellerMap.get(diffItem.id);
            if (entry) payload = toFirestoreSellerPayload(entry);
            break;
          }
          case 'operation_natures': {
            const entry = natureMap.get(diffItem.id);
            if (entry) payload = toFirestoreOperationNaturePayload(entry);
            break;
          }
          case 'company_profile': {
            if (snapMods?.companyProfile) {
              targetDocId = 'company_profile';
              payload = toFirestoreCompanyProfilePayload(snapMods.companyProfile);
            }
            break;
          }
          case 'service_orders': {
            const entry = serviceOrderMap.get(diffItem.id);
            if (entry) payload = toFirestoreServiceOrderPayload(entry);
            break;
          }
          case 'public_bids': {
            const entry = bidMap.get(diffItem.id);
            if (entry) payload = toFirestorePublicBidPayload(entry);
            break;
          }
          case 'company_certificates': {
            const entry = certMap.get(diffItem.id);
            if (entry) payload = toFirestoreCertificatePayload(entry);
            break;
          }
          case 'financial_entries': {
            const entry = financialMap.get(diffItem.id);
            if (entry) payload = toFirestoreFinancialEntryPayload(entry);
            break;
          }
          case 'purchase_invoices': {
            const entry = invoiceMap.get(diffItem.id);
            if (entry) {
              payload = toFirestorePurchaseInvoicePayload({
                ...entry,
                importedByUid: actor.uid || entry.importedByUid || 'admin',
                importedByEmail: actor.email || entry.importedByEmail,
              });
            }
            break;
          }
          case 'supplier_product_links': {
            const entry = linkMap.get(diffItem.id);
            if (entry) payload = toFirestoreSupplierProductLinkPayload(entry);
            break;
          }
        }

        if (!payload) {
          throw new Error(
            `Registro ${diffItem.id} não encontrado na coleção ${diffItem.collection} do snapshot.`
          );
        }

        await adapter.writeCollectionDoc(
          diffItem.collection,
          targetDocId,
          payload,
          { isOverwrite }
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
  currentState: BackupCurrentErpState;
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
 * Baixa o arquivo JSON v2 completo verificado por checksum no navegador.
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
