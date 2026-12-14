/**
 * Motor Transacional de Sincronização Canônica, Controle de Concorrência Otimista,
 * Estoque Atômico com Ledger de Operações (Baixa & Estorno), Versionamento de Propostas,
 * Idempotência, Recuperação de Falhas Parciais e Proteção contra Sobrescrita de Listeners.
 */

import {
  doc,
  getDoc,
  runTransaction,
  setDoc,
  type Firestore,
} from 'firebase/firestore';
import { stripUndefinedDeep } from './backupEngine';
import {
  CANONICAL_SCHEMA_VERSION,
  MAX_CHANGE_HISTORY_ENTRIES,
  MAX_PROPOSAL_VERSIONS,
  CanonicalChangeHistoryEntry,
  CanonicalItem,
  CanonicalOrigin,
  CanonicalProposalVersionSnapshot,
  CanonicalQuoteRecord,
  CanonicalQuoteStatus,
  StockOperationLineRecord,
  StockOperationRecord,
  TransitionActorContext,
  buildMigratedCanonicalDocument,
  buildRollbackDocumentPayload,
  computeCanonicalProposalTotals,
  deriveCatalogLinks,
  formatSequentialQuoteId,
  formatSequentialQuoteProtocol,
  generateCanonicalProtocol,
  generateCanonicalQuoteId,
  generateMutationId,
  getHighestSequentialQuoteNumber,
  normalizeCanonicalDocId,
  normalizePhone55,
  normalizeRawToCanonicalQuote,
  serializeCanonicalToOrderMirrorDoc,
  serializeCanonicalToSolicitacaoDoc,
  validateStatusTransition,
} from './canonicalContract';
import {
  MIN_LINE_QUANTITY,
  calculateProposalFinancials,
  ensureQuoteLineId,
  roundQuantity,
} from './pricingAndWhatsApp';
import { sanitizePublicProductDocForFirestore } from './erpLogic';

export type CanonicalCollectionName =
  | 'solicitacoes_orcamento'
  | 'orders'
  | 'products'
  | 'stock_operations';

export interface CanonicalTransactionContext {
  get(
    collectionName: CanonicalCollectionName,
    docId: string
  ): Promise<Record<string, unknown> | null>;
  set(
    collectionName: CanonicalCollectionName,
    docId: string,
    data: Record<string, unknown>
  ): void;
}

export interface CanonicalStoreAdapter {
  getDoc(
    collectionName: CanonicalCollectionName,
    docId: string
  ): Promise<Record<string, unknown> | null>;
  setDoc(
    collectionName: CanonicalCollectionName,
    docId: string,
    data: Record<string, unknown>
  ): Promise<void>;
  runTransaction<T>(
    updater: (tx: CanonicalTransactionContext) => Promise<T>
  ): Promise<T>;
}

/**
 * Adaptador real para Firebase Firestore utilizando `runTransaction` nativo.
 */
export function createFirestoreCanonicalAdapter(
  db: Firestore
): CanonicalStoreAdapter {
  return {
    async getDoc(collectionName, docId) {
      const snap = await getDoc(doc(db, collectionName, docId));
      return snap.exists()
        ? (snap.data() as Record<string, unknown>)
        : null;
    },
    async setDoc(collectionName, docId, data) {
      await setDoc(doc(db, collectionName, docId), stripUndefinedDeep(data));
    },
    async runTransaction(updater) {
      return runTransaction(db, async (tx) => {
        const ctx: CanonicalTransactionContext = {
          async get(collectionName, docId) {
            const snap = await tx.get(doc(db, collectionName, docId));
            return snap.exists()
              ? (snap.data() as Record<string, unknown>)
              : null;
          },
          set(collectionName, docId, data) {
            tx.set(doc(db, collectionName, docId), stripUndefinedDeep(data));
          },
        };
        return updater(ctx);
      });
    },
  };
}

/**
 * Aloca atomicamente o próximo código sequencial curto de cotação (`#COT-0001`, `#COT-0002`...)
 * usando transação Firestore no documento `/erp_metadata/quote_counter`, evitando colisões
 * mesmo com múltiplos operadores simultâneos e sem depender da data.
 */
export async function allocateNextSequentialQuoteCode(
  db: Firestore,
  knownQuotes: ReadonlyArray<{
    id?: string;
    canonicalId?: string;
    protocol?: string;
    protocolo?: string;
  }> = []
): Promise<{
  sequenceNumber: number;
  canonicalId: string;
  protocol: string;
}> {
  const highestKnown = getHighestSequentialQuoteNumber(knownQuotes, 0);
  const counterRef = doc(db, 'erp_metadata', 'quote_counter');
  const nextNumber = await runTransaction(db, async (tx) => {
    const snap = await tx.get(counterRef);
    const remoteLast = snap.exists()
      ? Math.max(0, Math.floor(Number((snap.data() as { lastCode?: unknown })?.lastCode ?? 0) || 0))
      : 0;
    const allocated = Math.max(remoteLast, highestKnown) + 1;
    tx.set(counterRef, {
      lastCode: allocated,
      updatedAt: new Date().toISOString().slice(0, 80),
    });
    return allocated;
  });

  return {
    sequenceNumber: nextNumber,
    canonicalId: formatSequentialQuoteId(nextNumber),
    protocol: formatSequentialQuoteProtocol(nextNumber),
  };
}

/**
 * Alinha o contador `/erp_metadata/quote_counter` ao maior código `#COT-XXXX`
 * realmente existente nas coleções do ERP (`orders` e `solicitacoes_orcamento`),
 * evitando tanto colisões quanto saltos de numeração causados por testes não concluídos.
 */
export async function reconcileQuoteCounterWithHighestKnown(
  db: Firestore,
  knownQuotes: ReadonlyArray<{
    id?: string;
    canonicalId?: string;
    protocol?: string;
    protocolo?: string;
  }> = []
): Promise<number> {
  const highestKnown = getHighestSequentialQuoteNumber(knownQuotes, 0);
  const counterRef = doc(db, 'erp_metadata', 'quote_counter');
  const currentSnap = await getDoc(counterRef);
  const currentLast = currentSnap.exists()
    ? Math.max(
        0,
        Math.floor(
          Number((currentSnap.data() as { lastCode?: unknown })?.lastCode ?? 0) || 0
        )
      )
    : -1;

  if (currentSnap.exists() && currentLast === highestKnown) {
    return currentLast;
  }

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(counterRef);
    const remoteLast = snap.exists()
      ? Math.max(
          0,
          Math.floor(
            Number((snap.data() as { lastCode?: unknown })?.lastCode ?? 0) || 0
          )
        )
      : -1;
    if (!snap.exists() || remoteLast !== highestKnown) {
      tx.set(counterRef, {
        lastCode: highestKnown,
        updatedAt: new Date().toISOString().slice(0, 80),
        source: 'erp_reconcile',
      });
    }
    return highestKnown;
  });
}

/**
 * Adaptador em memória fiel às semânticas transacionais do Firestore para testes de integração:
 * - Isolamento otimista por revisão de documento (com retry automático até 5x em caso de corrida)
 * - Simulação de falhas parciais de espelhamento (`failNextMirrorWrite`)
 * - Simulação de falha total de persistência (`failNextTransactionCommit`)
 * - Latência opcional antes do commit (`beforeCommitDelayMs`) para testar concorrência real
 */
export interface InMemoryCanonicalStore extends CanonicalStoreAdapter {
  collections: Record<
    CanonicalCollectionName,
    Map<string, Record<string, unknown>>
  >;
  failNextMirrorWrite: boolean;
  failNextTransactionCommit: boolean;
  beforeCommitDelayMs: number;
  deleteCount: number;
}

export function createInMemoryCanonicalAdapter(initial?: {
  solicitacoes_orcamento?: Record<string, Record<string, unknown>>;
  orders?: Record<string, Record<string, unknown>>;
  products?: Record<string, Record<string, unknown>>;
  stock_operations?: Record<string, Record<string, unknown>>;
}): InMemoryCanonicalStore {
  const clone = <T,>(val: T): T => JSON.parse(JSON.stringify(val));

  const collections: Record<
    CanonicalCollectionName,
    Map<string, Record<string, unknown>>
  > = {
    solicitacoes_orcamento: new Map(
      Object.entries(initial?.solicitacoes_orcamento || {}).map(([k, v]) => [
        k,
        clone(v),
      ])
    ),
    orders: new Map(
      Object.entries(initial?.orders || {}).map(([k, v]) => [k, clone(v)])
    ),
    products: new Map(
      Object.entries(initial?.products || {}).map(([k, v]) => [k, clone(v)])
    ),
    stock_operations: new Map(
      Object.entries(initial?.stock_operations || {}).map(([k, v]) => [
        k,
        clone(v),
      ])
    ),
  };

  const docRevisions = new Map<string, number>();
  const keyOf = (col: CanonicalCollectionName, id: string) => `${col}/${id}`;
  const getRev = (col: CanonicalCollectionName, id: string) =>
    docRevisions.get(keyOf(col, id)) ?? 0;
  const bumpRev = (col: CanonicalCollectionName, id: string) => {
    docRevisions.set(keyOf(col, id), getRev(col, id) + 1);
  };

  const store: InMemoryCanonicalStore = {
    collections,
    failNextMirrorWrite: false,
    failNextTransactionCommit: false,
    beforeCommitDelayMs: 0,
    deleteCount: 0,
    async getDoc(collectionName, docId) {
      const found = collections[collectionName].get(docId);
      return found ? clone(found) : null;
    },
    async setDoc(collectionName, docId, data) {
      if (collectionName === 'orders' && store.failNextMirrorWrite) {
        store.failNextMirrorWrite = false;
        throw new Error('SIMULATED_MIRROR_WRITE_FAILURE');
      }
      collections[collectionName].set(docId, clone(data));
      bumpRev(collectionName, docId);
    },
    async runTransaction<T>(
      updater: (tx: CanonicalTransactionContext) => Promise<T>
    ): Promise<T> {
      const MAX_RETRIES = 6;

      for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        const readSnapshotRevs = new Map<string, number>();
        const stagedWrites: Array<{
          collectionName: CanonicalCollectionName;
          docId: string;
          data: Record<string, unknown>;
        }> = [];

        const ctx: CanonicalTransactionContext = {
          async get(collectionName, docId) {
            const k = keyOf(collectionName, docId);
            if (!readSnapshotRevs.has(k)) {
              readSnapshotRevs.set(k, getRev(collectionName, docId));
            }
            const found = collections[collectionName].get(docId);
            return found ? clone(found) : null;
          },
          set(collectionName, docId, data) {
            stagedWrites.push({ collectionName, docId, data: clone(data) });
          },
        };

        const result = await updater(ctx);

        // Se não há escritas staged (abortamento lógico), retorna imediatamente
        if (stagedWrites.length === 0) {
          return result;
        }

        if (store.beforeCommitDelayMs > 0) {
          await new Promise((resolve) =>
            setTimeout(resolve, store.beforeCommitDelayMs)
          );
        }

        // Verifica se algum documento lido mudou durante a execução (semântica Firestore)
        let readConflict = false;
        for (const [k, revAtRead] of readSnapshotRevs.entries()) {
          if ((docRevisions.get(k) ?? 0) !== revAtRead) {
            readConflict = true;
            break;
          }
        }
        if (readConflict) {
          if (attempt < MAX_RETRIES - 1) {
            continue;
          }
          throw new Error('TRANSACTION_CONTENTION_RETRY_EXHAUSTED');
        }

        // Simulação de falha total de persistência (rollback completo)
        if (store.failNextTransactionCommit) {
          store.failNextTransactionCommit = false;
          throw new Error('SIMULATED_TRANSACTION_FAILURE');
        }

        // Simulação de falha exclusiva na escrita do espelho `orders`
        for (const write of stagedWrites) {
          if (write.collectionName === 'orders' && store.failNextMirrorWrite) {
            store.failNextMirrorWrite = false;
            throw new Error('SIMULATED_MIRROR_WRITE_FAILURE');
          }
        }

        // Commit atômico
        for (const write of stagedWrites) {
          collections[write.collectionName].set(write.docId, write.data);
          bumpRev(write.collectionName, write.docId);
        }

        return result;
      }

      throw new Error('TRANSACTION_CONTENTION_RETRY_EXHAUSTED');
    },
  };

  return store;
}

// =============================================================================
// RESULTADOS ESTRUTURADOS DE OPERAÇÕES TRANSACIONAIS
// =============================================================================

export interface ConcurrencyConflictInfo {
  canonicalId: string;
  expectedVersion: number;
  remoteVersion: number;
  remoteStatus: CanonicalQuoteStatus;
  remoteUpdatedAt: string;
  remoteRecord: CanonicalQuoteRecord;
}

export interface InsufficientStockItemInfo {
  productId: string;
  sku: string;
  name: string;
  requestedQuantity: number;
  availableStock: number;
}

export interface StockChangeSummaryItem {
  productId: string;
  sku: string;
  name?: string;
  previousStock: number;
  deductedQuantity: number;
  newStock: number;
  madeToOrder?: boolean;
}

export interface CanonicalOperationResult {
  ok: boolean;
  idempotentReplay?: boolean;
  partialMirrorFailure?: boolean;
  record?: CanonicalQuoteRecord;
  deductedStockSummary?: StockChangeSummaryItem[];
  reversedStockSummary?: StockChangeSummaryItem[];
  stockOperationId?: string;
  stockSkippedReason?: 'simulation' | 'already_deducted' | 'made_to_order_only';
  insufficientStockItems?: InsufficientStockItemInfo[];
  validationErrors?: string[];
  errorCode?:
    | 'NOT_FOUND'
    | 'CONCURRENCY_CONFLICT'
    | 'INVALID_TRANSITION'
    | 'AUTHORIZATION_REQUIRED'
    | 'REASON_REQUIRED'
    | 'SAME_STATUS'
    | 'INSUFFICIENT_STOCK'
    | 'VALIDATION_ERROR'
    | 'ROLLBACK_UNAVAILABLE'
    | 'WRITE_ERROR';
  message?: string;
  conflict?: ConcurrencyConflictInfo;
}

/**
 * Grava fallback controlado sem o espelho `orders` exclusivamente quando a falha
 * ocorreu na escrita do espelho (marcando `mirrorStatus: 'pending_recovery'`).
 */
async function commitPendingMirrorRecoveryFallback(
  adapter: CanonicalStoreAdapter,
  nextRecord: CanonicalQuoteRecord,
  mirrorErrorMsg: string,
  extraWrites?: {
    stockUpdates?: Array<{ docId: string; payload: Record<string, unknown> }>;
    stockOperation?: StockOperationRecord | null;
  }
): Promise<{ record: CanonicalQuoteRecord; partialMirrorFailure: true }> {
  const pendingRecord: CanonicalQuoteRecord = {
    ...nextRecord,
    syncMeta: {
      mirrorCollection: 'orders',
      mirrorDocId: nextRecord.canonicalId,
      mirrorStatus: 'pending_recovery',
      lastMirroredVersion: nextRecord.syncMeta.lastMirroredVersion,
      lastMirroredAt: nextRecord.syncMeta.lastMirroredAt,
      lastError: mirrorErrorMsg.slice(0, 300),
    },
  };

  await adapter.runTransaction(async (tx) => {
    tx.set(
      'solicitacoes_orcamento',
      pendingRecord.canonicalId,
      serializeCanonicalToSolicitacaoDoc(pendingRecord)
    );
    for (const stockUpd of extraWrites?.stockUpdates || []) {
      tx.set('products', stockUpd.docId, stockUpd.payload);
    }
    if (extraWrites?.stockOperation) {
      tx.set(
        'stock_operations',
        extraWrites.stockOperation.operationId,
        extraWrites.stockOperation as unknown as Record<string, unknown>
      );
    }
  });

  return { record: pendingRecord, partialMirrorFailure: true };
}

// =============================================================================
// 1. CRIAÇÃO IDEMPOTENTE DE SOLICITAÇÃO CANÔNICA
// =============================================================================

export interface CreateCanonicalQuoteInput {
  canonicalId?: string;
  protocol?: string;
  batchId?: string;
  batchCode?: string;
  batchIndex?: number;
  batchTotal?: number;
  batchLabel?: string;
  origin: CanonicalOrigin;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  customerDocument?: string;
  customerContact?: string;
  customerAddress?: string;
  customerNeighborhood?: string;
  customerZipCode?: string;
  cityState?: string;
  sellerName?: string;
  paymentTerms?: string;
  deliveryLeadTime?: string;
  freightCost?: number;
  discountPercent?: number;
  validityDate?: string;
  invoicePaymentType?: string;
  paymentInstallments?: number;
  paymentCardBrand?: string;
  invoiceDescription?: string;
  operationNatureId?: string;
  operationNatureDescription?: string;
  operationCfop?: string;
  operationNatureType?: 'peca' | 'servico' | 'ambos';
  vehicleSummary: string;
  vehicleModel?: string;
  vehicleEngine?: string;
  vehicleYear?: string;
  licensePlate?: string;
  chassis?: string;
  rawPartsText: string;
  items?: CanonicalItem[];
  notes?: string;
  isSimulation?: boolean;
  mutationId?: string;
  mirrorToOrders?: boolean;
}

export async function executeCanonicalCreateQuote(
  adapter: CanonicalStoreAdapter,
  input: CreateCanonicalQuoteInput,
  actor: { uid: string; email: string }
): Promise<CanonicalOperationResult> {
  const now = new Date();
  const nowIso = now.toISOString();
  const nowMs = now.getTime();
  const canonicalId = normalizeCanonicalDocId(
    input.canonicalId || generateCanonicalQuoteId(now)
  );
  const protocol = input.protocol || generateCanonicalProtocol(canonicalId);
  const mutationId = input.mutationId || generateMutationId('create');

  // Verifica idempotência: se o mesmo canonicalId já existe, retorna sem duplicar
  const existingRaw = await adapter.getDoc('solicitacoes_orcamento', canonicalId);
  if (existingRaw) {
    const existingRecord = normalizeRawToCanonicalQuote(
      canonicalId,
      existingRaw,
      'solicitacoes_orcamento'
    );
    return {
      ok: true,
      idempotentReplay: true,
      record: existingRecord,
    };
  }

  const items: CanonicalItem[] =
    input.items && input.items.length > 0
      ? input.items.map((it, idx) => ({
          lineId: ensureQuoteLineId(it.lineId, idx),
          sku: String(it.sku || `PECA-${idx + 1}`).slice(0, 64),
          name: String(it.name || 'Peça solicitada').slice(0, 200),
          ...(it.description && String(it.description).trim()
            ? { description: String(it.description).trim().slice(0, 500) }
            : {}),
          quantity:
            Number.isFinite(Number(it.quantity)) && Number(it.quantity) > 0
              ? Math.max(MIN_LINE_QUANTITY, roundQuantity(Number(it.quantity), 4))
              : 1,
          unitPrice: Math.max(0, Number(it.unitPrice ?? 0) || 0),
          ...(typeof it.unitCost === 'number' && Number.isFinite(it.unitCost) && it.unitCost > 0
            ? { unitCost: Number(it.unitCost.toFixed(2)) }
            : {}),
          ...(it.itemType === 'service'
            ? { madeToOrder: true, itemType: 'service' as const }
            : typeof it.madeToOrder === 'boolean'
              ? { madeToOrder: it.madeToOrder }
              : {}),
          ...(it.itemType === 'part' ? { itemType: 'part' as const } : {}),
          ...(it.brand ? { brand: String(it.brand).trim().slice(0, 60) } : {}),
          ...(it.serviceId ? { serviceId: String(it.serviceId).trim().slice(0, 128) } : {}),
          ...(it.itemType !== 'service' && it.catalogProductId
            ? { catalogProductId: it.catalogProductId }
            : {}),
          ...(it.itemType !== 'service' && it.catalogSku
            ? { catalogSku: it.catalogSku }
            : {}),
        }))
      : input.rawPartsText
          .split(/\s*\|\s*|\r?\n|\s*;\s*/)
          .map((s) => s.trim())
          .filter(Boolean)
          .map((name, idx) => ({
            lineId: `line-${idx + 1}`,
            sku: `PECA-${idx + 1}`,
            name: name.slice(0, 200),
            quantity: 1,
            unitPrice: 0,
          }));

  const safeItems: CanonicalItem[] =
    items.length > 0
      ? items
      : [
          {
            lineId: 'line-1',
            sku: 'PECA-1',
            name: input.rawPartsText.trim().slice(0, 200) || 'Peça solicitada',
            quantity: 1,
            unitPrice: 0,
          },
        ];

  const itemsCount = Math.min(
    10000,
    Math.max(
      1,
      roundQuantity(
        safeItems.reduce((acc, it) => acc + it.quantity, 0),
        4
      )
    )
  );
  const initialDiscount = Math.min(100, Math.max(0, Number(input.discountPercent ?? 0) || 0));
  const initialFreight = Math.min(10000000, Math.max(0, Number(input.freightCost ?? 0) || 0));
  const totals = computeCanonicalProposalTotals(
    safeItems,
    initialDiscount,
    initialFreight,
    0,
    35
  );

  const historyEntry: CanonicalChangeHistoryEntry = {
    id: `hist-${nowMs}`,
    timestamp: nowIso,
    actorUid: actor.uid,
    actorEmail: actor.email,
    action: input.isSimulation
      ? 'Simulação de pedido criada no ERP (sem impacto em estoque)'
      : input.origin === 'site_landing'
        ? 'Solicitação criada no site'
        : input.batchId
          ? `Orçamento multi-veículo criado no ERP (${input.batchCode || input.batchId})`
          : 'Orçamento criado manualmente no ERP',
    fromStatus: null,
    toStatus: 'novo_pedido',
    requiresAuthorization: false,
    version: 1,
    mutationId,
  };

  const normalizedBatchId = input.batchId?.trim()
    ? normalizeCanonicalDocId(input.batchId).slice(0, 128)
    : undefined;

  const record: CanonicalQuoteRecord = {
    id: canonicalId,
    canonicalId,
    protocol,
    ...(normalizedBatchId ? { batchId: normalizedBatchId } : {}),
    ...(input.batchCode?.trim()
      ? { batchCode: input.batchCode.trim().slice(0, 64) }
      : {}),
    ...(typeof input.batchIndex === 'number' &&
    Number.isFinite(input.batchIndex) &&
    input.batchIndex >= 1
      ? { batchIndex: Math.min(500, Math.floor(input.batchIndex)) }
      : {}),
    ...(typeof input.batchTotal === 'number' &&
    Number.isFinite(input.batchTotal) &&
    input.batchTotal >= 1
      ? { batchTotal: Math.min(500, Math.floor(input.batchTotal)) }
      : {}),
    ...(input.batchLabel?.trim()
      ? { batchLabel: input.batchLabel.trim().slice(0, 160) }
      : {}),
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    version: 1,
    lastMutationId: mutationId,
    origin: input.origin,
    customer: {
      name: input.customerName.trim().slice(0, 160),
      phone: input.customerPhone.trim().slice(0, 40),
      phoneNormalized55: normalizePhone55(input.customerPhone),
      ...(input.customerEmail?.trim()
        ? { email: input.customerEmail.trim().slice(0, 200) }
        : {}),
      ...(input.customerDocument?.trim()
        ? { document: input.customerDocument.trim().slice(0, 40) }
        : {}),
      ...(input.customerContact?.trim()
        ? { contactName: input.customerContact.trim().slice(0, 120) }
        : {}),
      ...(input.customerAddress?.trim()
        ? { address: input.customerAddress.trim().slice(0, 200) }
        : {}),
      ...(input.customerNeighborhood?.trim()
        ? { neighborhood: input.customerNeighborhood.trim().slice(0, 100) }
        : {}),
      ...(input.customerZipCode?.trim()
        ? { zipCode: input.customerZipCode.trim().slice(0, 20) }
        : {}),
      cityState: (
        input.cityState?.trim() || 'Atendimento Direto / Loja'
      ).slice(0, 120),
    },
    vehicle: {
      summary: (
        input.vehicleSummary.trim() ||
        [
          input.vehicleModel?.trim(),
          input.vehicleEngine?.trim() ? `Motor ${input.vehicleEngine.trim()}` : '',
          input.vehicleYear?.trim() ? `Ano ${input.vehicleYear.trim()}` : '',
          input.licensePlate?.trim() ? `Placa ${input.licensePlate.trim().toUpperCase()}` : '',
          input.chassis?.trim() ? `Chassi ${input.chassis.trim().toUpperCase()}` : '',
        ]
          .filter(Boolean)
          .join(' · ') ||
        'Veículo/Máquina sob consulta'
      ).slice(0, 500),
      ...(input.vehicleModel?.trim()
        ? { model: input.vehicleModel.trim().slice(0, 160) }
        : {}),
      ...(input.vehicleEngine?.trim()
        ? { engine: input.vehicleEngine.trim().slice(0, 80) }
        : {}),
      ...(input.vehicleYear?.trim()
        ? { year: input.vehicleYear.trim().slice(0, 40) }
        : {}),
      ...(input.licensePlate?.trim()
        ? { licensePlate: input.licensePlate.trim().toUpperCase().slice(0, 40) }
        : {}),
      ...(input.chassis?.trim()
        ? { chassis: input.chassis.trim().toUpperCase().slice(0, 80) }
        : {}),
    },
    items: safeItems,
    itemsCount,
    catalogLinks: deriveCatalogLinks(safeItems),
    canonicalStatus: 'novo_pedido',
    legacyStatus: 'pendente',
    proposal: {
      ...totals,
      ...(input.sellerName?.trim()
        ? { sellerName: input.sellerName.trim().slice(0, 80) }
        : {}),
      ...(input.paymentTerms?.trim()
        ? { paymentTerms: input.paymentTerms.trim().slice(0, 240) }
        : {}),
      ...(input.deliveryLeadTime?.trim()
        ? { deliveryLeadTime: input.deliveryLeadTime.trim().slice(0, 240) }
        : {}),
      ...(input.validityDate?.trim()
        ? { validityDate: input.validityDate.trim().slice(0, 40) }
        : {}),
      ...(input.invoicePaymentType?.trim()
        ? { invoicePaymentType: input.invoicePaymentType.trim().slice(0, 120) }
        : {}),
      ...(typeof input.paymentInstallments === 'number' &&
      Number.isFinite(input.paymentInstallments) &&
      input.paymentInstallments >= 1 &&
      input.paymentInstallments <= 12
        ? { paymentInstallments: Math.floor(input.paymentInstallments) }
        : {}),
      ...(input.paymentCardBrand?.trim()
        ? { paymentCardBrand: input.paymentCardBrand.trim().slice(0, 60) }
        : {}),
      ...(input.invoiceDescription?.trim()
        ? { invoiceDescription: input.invoiceDescription.trim().slice(0, 160) }
        : {}),
      ...(input.operationNatureId?.trim()
        ? { operationNatureId: input.operationNatureId.trim().slice(0, 128) }
        : {}),
      ...(input.operationNatureDescription?.trim()
        ? {
            operationNatureDescription: input.operationNatureDescription
              .trim()
              .slice(0, 200),
          }
        : {}),
      ...(input.operationCfop?.trim()
        ? { operationCfop: input.operationCfop.trim().slice(0, 10) }
        : {}),
      ...(input.operationNatureType
        ? { operationNatureType: input.operationNatureType }
        : {}),
      ...(input.notes?.trim() ? { notes: input.notes.trim().slice(0, 1000) } : {}),
    },
    stockDeducted: false,
    ...(typeof input.isSimulation === 'boolean'
      ? { isSimulation: input.isSimulation }
      : {}),
    createdAt: nowIso,
    createdAtMs: nowMs,
    updatedAt: nowIso,
    updatedAtMs: nowMs,
    displayCreatedAt: `${now.toLocaleDateString('pt-BR')} às ${now.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    })}`,
    rawPartsText: input.rawPartsText.trim().slice(0, 5000),
    changeHistory: [historyEntry],
    recognizedDuplicateIds: [],
    syncMeta: {
      mirrorCollection: 'orders',
      mirrorDocId: canonicalId,
      mirrorStatus: input.mirrorToOrders === false ? 'legacy_unmirrored' : 'synced',
      lastMirroredVersion: input.mirrorToOrders === false ? 0 : 1,
      ...(input.mirrorToOrders === false ? {} : { lastMirroredAt: nowIso }),
    },
  };

  if (input.mirrorToOrders === false) {
    try {
      await adapter.setDoc(
        'solicitacoes_orcamento',
        canonicalId,
        serializeCanonicalToSolicitacaoDoc(record)
      );
      return { ok: true, record };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'WRITE_ERROR',
        message: err instanceof Error ? err.message : 'Falha ao persistir solicitação.',
      };
    }
  }

  try {
    await adapter.runTransaction(async (tx) => {
      tx.set(
        'solicitacoes_orcamento',
        canonicalId,
        serializeCanonicalToSolicitacaoDoc(record)
      );
      tx.set(
        'orders',
        canonicalId,
        serializeCanonicalToOrderMirrorDoc(record)
      );
    });
    return { ok: true, record, partialMirrorFailure: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('MIRROR')) {
      const recovered = await commitPendingMirrorRecoveryFallback(adapter, record, msg);
      return {
        ok: true,
        record: recovered.record,
        partialMirrorFailure: true,
      };
    }
    return {
      ok: false,
      errorCode: 'WRITE_ERROR',
      message: `Falha ao persistir solicitação: ${msg}`,
    };
  }
}

export interface BatchCommercialTermsPayload {
  sellerName?: string;
  paymentTerms?: string;
  deliveryLeadTime?: string;
  validityDate?: string;
  freightCost?: number;
  discountPercent?: number;
  invoicePaymentType?: string;
  paymentInstallments?: number;
  paymentCardBrand?: string;
  invoiceDescription?: string;
  operationNatureId?: string;
  operationNatureDescription?: string;
  operationCfop?: string;
  operationNatureType?: 'peca' | 'servico' | 'ambos';
}

/**
 * Aplica condições comerciais padrão (vendedor, pagamento, prazo, validade, frete/desconto, natureza)
 * a todos os veículos ativos de um lote multi-veículo de forma segura e auditável.
 */
export async function executeCanonicalApplyBatchCommercialTerms(
  adapter: CanonicalStoreAdapter,
  canonicalIds: string[],
  terms: BatchCommercialTermsPayload,
  actor: { uid: string; email: string }
): Promise<{
  ok: boolean;
  updatedRecords: CanonicalQuoteRecord[];
  failedIds: string[];
}> {
  const updatedRecords: CanonicalQuoteRecord[] = [];
  const failedIds: string[] = [];

  for (const rawId of canonicalIds) {
    const canonicalId = normalizeCanonicalDocId(rawId);
    try {
      const outcome = await adapter.runTransaction(async (tx) => {
        let raw = await tx.get('solicitacoes_orcamento', canonicalId);
        let sourceCol: 'solicitacoes_orcamento' | 'orders' = 'solicitacoes_orcamento';
        if (!raw) {
          raw = await tx.get('orders', canonicalId);
          sourceCol = 'orders';
        }
        if (!raw) return null;

        const current = normalizeRawToCanonicalQuote(canonicalId, raw, sourceCol);
        const now = new Date();
        const nowIso = now.toISOString();
        const nowMs = now.getTime();
        const nextVersion = current.version + 1;
        const mutationId = generateMutationId('batch-terms');

        const nextDiscount =
          typeof terms.discountPercent === 'number' && Number.isFinite(terms.discountPercent)
            ? Math.min(100, Math.max(0, terms.discountPercent))
            : current.proposal.discountPercent;
        const nextFreight =
          typeof terms.freightCost === 'number' && Number.isFinite(terms.freightCost)
            ? Math.min(10000000, Math.max(0, terms.freightCost))
            : current.proposal.freightCost;

        const recomputed = computeCanonicalProposalTotals(
          current.items,
          nextDiscount,
          nextFreight,
          current.proposal.supplierCost,
          current.proposal.profitMarginPercent
        );

        const nextProposal = {
          ...current.proposal,
          ...recomputed,
          ...(terms.sellerName?.trim()
            ? { sellerName: terms.sellerName.trim().slice(0, 80) }
            : {}),
          ...(terms.paymentTerms?.trim()
            ? { paymentTerms: terms.paymentTerms.trim().slice(0, 240) }
            : {}),
          ...(terms.deliveryLeadTime?.trim()
            ? { deliveryLeadTime: terms.deliveryLeadTime.trim().slice(0, 240) }
            : {}),
          ...(terms.validityDate?.trim()
            ? { validityDate: terms.validityDate.trim().slice(0, 40) }
            : {}),
          ...(terms.invoicePaymentType?.trim()
            ? { invoicePaymentType: terms.invoicePaymentType.trim().slice(0, 120) }
            : {}),
          ...(typeof terms.paymentInstallments === 'number' &&
          Number.isFinite(terms.paymentInstallments) &&
          terms.paymentInstallments >= 1 &&
          terms.paymentInstallments <= 12
            ? { paymentInstallments: Math.floor(terms.paymentInstallments) }
            : {}),
          ...(terms.paymentCardBrand?.trim()
            ? { paymentCardBrand: terms.paymentCardBrand.trim().slice(0, 60) }
            : {}),
          ...(terms.invoiceDescription?.trim()
            ? { invoiceDescription: terms.invoiceDescription.trim().slice(0, 160) }
            : {}),
          ...(terms.operationNatureId?.trim()
            ? { operationNatureId: terms.operationNatureId.trim().slice(0, 128) }
            : {}),
          ...(terms.operationNatureDescription?.trim()
            ? {
                operationNatureDescription: terms.operationNatureDescription
                  .trim()
                  .slice(0, 200),
              }
            : {}),
          ...(terms.operationCfop?.trim()
            ? { operationCfop: terms.operationCfop.trim().slice(0, 10) }
            : {}),
          ...(terms.operationNatureType
            ? { operationNatureType: terms.operationNatureType }
            : {}),
        };

        const historyEntry: CanonicalChangeHistoryEntry = {
          id: `hist-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: nowIso,
          actorUid: actor.uid,
          actorEmail: actor.email,
          action: 'Condições comerciais aplicadas em lote ao atendimento multi-veículo',
          fromStatus: current.canonicalStatus,
          toStatus: current.canonicalStatus,
          requiresAuthorization: false,
          version: nextVersion,
          mutationId,
        };

        const updated: CanonicalQuoteRecord = {
          ...current,
          version: nextVersion,
          lastMutationId: mutationId,
          proposal: nextProposal,
          updatedAt: nowIso,
          updatedAtMs: nowMs,
          changeHistory: [...current.changeHistory, historyEntry].slice(
            -MAX_CHANGE_HISTORY_ENTRIES
          ),
          syncMeta: {
            ...current.syncMeta,
            mirrorStatus: 'synced',
            lastMirroredVersion: nextVersion,
            lastMirroredAt: nowIso,
          },
        };

        tx.set(
          'solicitacoes_orcamento',
          canonicalId,
          serializeCanonicalToSolicitacaoDoc(updated)
        );
        tx.set(
          'orders',
          canonicalId,
          serializeCanonicalToOrderMirrorDoc(updated)
        );
        return updated;
      });

      if (outcome) {
        updatedRecords.push(outcome);
      } else {
        failedIds.push(canonicalId);
      }
    } catch {
      failedIds.push(canonicalId);
    }
  }

  return {
    ok: failedIds.length === 0,
    updatedRecords,
    failedIds,
  };
}

// =============================================================================
// 2. TRANSIÇÃO TRANSACIONAL DE STATUS (ESTOQUE ATÔMICO, LEDGER E ESTORNO)
// =============================================================================

export interface CanonicalStatusTransitionParams {
  canonicalId: string;
  sourceCollection?: 'solicitacoes_orcamento' | 'orders';
  targetStatus: CanonicalQuoteStatus;
  expectedVersion: number;
  actor: TransitionActorContext;
  mutationId?: string;
  /** ID determinístico opcional da operação de estoque (para idempotência externa) */
  stockOperationId?: string;
}

export async function executeCanonicalStatusTransition(
  adapter: CanonicalStoreAdapter,
  params: CanonicalStatusTransitionParams
): Promise<CanonicalOperationResult> {
  const canonicalId = normalizeCanonicalDocId(params.canonicalId);
  const mutationId = params.mutationId || generateMutationId('status');

  // Armazena o último plano pronto para eventual fallback caso falhe apenas o espelho `orders`
  const mirrorFallbackBox: {
    current: {
      record: CanonicalQuoteRecord;
      stockUpdates: Array<{ docId: string; payload: Record<string, unknown> }>;
      stockOperation: StockOperationRecord | null;
      deductedStockSummary: StockChangeSummaryItem[];
      reversedStockSummary: StockChangeSummaryItem[];
      stockOperationId?: string;
      stockSkippedReason?: CanonicalOperationResult['stockSkippedReason'];
    } | null;
  } = { current: null };

  try {
    const txOutcome = await adapter.runTransaction(async (tx) => {
      // 1) LEITURAS OBRIGATORIAMENTE ANTES DE QUALQUER ESCRITA (Semântica Firestore)
      let raw = await tx.get('solicitacoes_orcamento', canonicalId);
      let sourceCol: 'solicitacoes_orcamento' | 'orders' = 'solicitacoes_orcamento';

      if (!raw) {
        raw = await tx.get('orders', canonicalId);
        sourceCol = 'orders';
      }

      if (!raw) {
        return { status: 'not_found' as const };
      }

      const current = normalizeRawToCanonicalQuote(canonicalId, raw, sourceCol);

      // Idempotência por mutationId
      if (current.lastMutationId && current.lastMutationId === mutationId) {
        return { status: 'idempotent' as const, current };
      }

      // Controle de Concorrência Otimista no orçamento
      if (current.version !== params.expectedVersion) {
        return { status: 'conflict' as const, current };
      }

      // Validação explícita da Máquina de Estados + Autorização
      const validation = validateStatusTransition(
        current.canonicalStatus,
        params.targetStatus,
        params.actor
      );
      if (!validation.allowed) {
        return {
          status: 'invalid_transition' as const,
          validation,
          current,
        };
      }

      const nowIso = new Date().toISOString();
      const nowMs = Date.now();
      const nextVersion = current.version + 1;

      const stockUpdates: Array<{ docId: string; payload: Record<string, unknown> }> = [];
      const deductedStockSummary: StockChangeSummaryItem[] = [];
      const reversedStockSummary: StockChangeSummaryItem[] = [];
      let stockOperationToWrite: StockOperationRecord | null = null;
      let nextStockDeducted = Boolean(current.stockDeducted);
      let nextActiveStockOpId = current.activeStockOperationId;
      let nextLastReversalOpId = current.lastStockReversalOperationId;
      let stockSkippedReason: CanonicalOperationResult['stockSkippedReason'];

      // 2A) BAIXA ATÔMICA DE ESTOQUE AO CONCLUIR VENDA
      if (params.targetStatus === 'venda_concluida') {
        if (current.isSimulation) {
          stockSkippedReason = 'simulation';
        } else if (current.stockDeducted) {
          stockSkippedReason = 'already_deducted';
        } else {
          const deductionOpId = normalizeCanonicalDocId(
            params.stockOperationId || `STK-DED-${canonicalId}-v${current.version}`
          );
          const existingOp = await tx.get('stock_operations', deductionOpId);

          if (existingOp) {
            // Operação já gravada anteriormente — garante idempotência absoluta sem duplicar baixa
            stockSkippedReason = 'already_deducted';
            nextStockDeducted = true;
            nextActiveStockOpId = deductionOpId;
          } else {
            // Lê todos os produtos vinculados dentro da MESMA transação (zero TOCTOU)
            const uniqueProductIds = Array.from(
              new Set(
                current.items
                  .map((it) => it.catalogProductId || it.catalogSku)
                  .filter((id): id is string => Boolean(id && id.trim()))
              )
            );

            const loadedProducts = new Map<string, Record<string, unknown>>();
            for (const pid of uniqueProductIds) {
              const prodRaw = await tx.get('products', pid);
              if (prodRaw) {
                loadedProducts.set(pid, prodRaw);
              }
            }

            // Consolida demanda física por produto, respeitando itens/produtos Sob Encomenda e demo
            const physicalDemandByProduct = new Map<
              string,
              {
                productId: string;
                sku: string;
                name: string;
                quantity: number;
                lineIds: string[];
              }
            >();
            const ledgerLines: StockOperationLineRecord[] = [];

            for (let idx = 0; idx < current.items.length; idx++) {
              const item = current.items[idx];
              const lineId = ensureQuoteLineId(item.lineId, idx);
              const pid = item.catalogProductId || item.catalogSku;
              if (!pid) continue;
              const prodRaw = loadedProducts.get(pid);
              if (!prodRaw) continue;

              // Nunca altera estoque de produto de demonstração
              if (prodRaw.demo === true) {
                continue;
              }

              const isItemMadeToOrder =
                Boolean(item.madeToOrder) || Boolean(prodRaw.madeToOrder);
              const rawQty = Number(item.quantity);
              const qty =
                Number.isFinite(rawQty) && rawQty > 0
                  ? Math.max(MIN_LINE_QUANTITY, roundQuantity(rawQty, 4))
                  : 1;
              const prevStock = roundQuantity(
                Math.max(0, Number(prodRaw.stock ?? 0) || 0),
                4
              );

              if (isItemMadeToOrder) {
                ledgerLines.push({
                  lineId,
                  productId: pid,
                  sku: String(prodRaw.sku || pid),
                  name: String(item.name || prodRaw.name || pid).slice(0, 200),
                  quantity: qty,
                  previousStock: prevStock,
                  newStock: prevStock,
                  madeToOrder: true,
                });
                deductedStockSummary.push({
                  productId: pid,
                  sku: String(prodRaw.sku || pid),
                  name: String(item.name || prodRaw.name || pid),
                  previousStock: prevStock,
                  deductedQuantity: 0,
                  newStock: prevStock,
                  madeToOrder: true,
                });
                continue;
              }

              const existingDemand = physicalDemandByProduct.get(pid);
              if (existingDemand) {
                existingDemand.quantity = roundQuantity(
                  existingDemand.quantity + qty,
                  4
                );
                existingDemand.lineIds.push(lineId);
              } else {
                physicalDemandByProduct.set(pid, {
                  productId: pid,
                  sku: String(prodRaw.sku || pid),
                  name: String(prodRaw.name || item.name || pid).slice(0, 200),
                  quantity: qty,
                  lineIds: [lineId],
                });
              }
            }

            // Valida disponibilidade estrita ANTES de escrever qualquer coisa (nunca limita a 0!)
            const insufficientStockItems: InsufficientStockItemInfo[] = [];
            for (const demand of physicalDemandByProduct.values()) {
              const prodRaw = loadedProducts.get(demand.productId)!;
              const availableStock = roundQuantity(
                Math.max(0, Number(prodRaw.stock ?? 0) || 0),
                4
              );
              if (demand.quantity > availableStock) {
                insufficientStockItems.push({
                  productId: demand.productId,
                  sku: demand.sku,
                  name: demand.name,
                  requestedQuantity: demand.quantity,
                  availableStock,
                });
              }
            }

            if (insufficientStockItems.length > 0) {
              return {
                status: 'insufficient_stock' as const,
                insufficientStockItems,
                current,
              };
            }

            // Prepara escritas de baixa física + registro de operação
            let anyPhysicalDeducted = false;
            for (const demand of physicalDemandByProduct.values()) {
              const prodRaw = loadedProducts.get(demand.productId)!;
              const prevStock = roundQuantity(
                Math.max(0, Number(prodRaw.stock ?? 0) || 0),
                4
              );
              const newStock = roundQuantity(
                Math.max(0, prevStock - demand.quantity),
                4
              );

              stockUpdates.push({
                docId: demand.productId,
                payload: sanitizePublicProductDocForFirestore(
                  demand.productId,
                  prodRaw,
                  { stock: newStock }
                ) as unknown as Record<string, unknown>,
              });

              ledgerLines.push({
                lineId: demand.lineIds.join(',').slice(0, 80),
                productId: demand.productId,
                sku: demand.sku,
                name: demand.name,
                quantity: demand.quantity,
                previousStock: prevStock,
                newStock,
                madeToOrder: false,
              });

              deductedStockSummary.push({
                productId: demand.productId,
                sku: demand.sku,
                name: demand.name,
                previousStock: prevStock,
                deductedQuantity: demand.quantity,
                newStock,
                madeToOrder: false,
              });

              anyPhysicalDeducted = true;
            }

            if (ledgerLines.length > 0) {
              stockOperationToWrite = {
                operationId: deductionOpId,
                type: 'deduction',
                canonicalQuoteId: canonicalId,
                protocol: current.protocol,
                actorUid: params.actor.uid,
                actorEmail: params.actor.email,
                createdAt: nowIso,
                items: ledgerLines,
              };
            }

            if (anyPhysicalDeducted) {
              nextStockDeducted = true;
              nextActiveStockOpId = deductionOpId;
            } else if (ledgerLines.length > 0) {
              stockSkippedReason = 'made_to_order_only';
            }
          }
        }
      }

      // 2B) ESTORNO ATÔMICO DE ESTOQUE AO CANCELAR VENDA CONCLUÍDA
      if (
        current.canonicalStatus === 'venda_concluida' &&
        params.targetStatus === 'cancelado' &&
        current.stockDeducted &&
        !current.isSimulation
      ) {
        const originalOpId = current.activeStockOperationId;
        const reversalOpId = normalizeCanonicalDocId(
          originalOpId
            ? `STK-REV-${originalOpId}`
            : `STK-REV-${canonicalId}-v${current.version}`
        );

        const existingReversal = await tx.get('stock_operations', reversalOpId);
        if (!existingReversal) {
          const originalOpRaw = originalOpId
            ? await tx.get('stock_operations', originalOpId)
            : null;

          // Determina exatamente as quantidades físicas a estornar a partir do ledger original
          // (ou fallback para os itens físicos do pedido caso seja uma venda legada sem ledger)
          const itemsToReverse: Array<{
            lineId: string;
            productId: string;
            sku: string;
            name: string;
            quantity: number;
          }> = [];

          if (originalOpRaw && Array.isArray(originalOpRaw.items)) {
            for (const entry of originalOpRaw.items as StockOperationLineRecord[]) {
              if (entry && !entry.madeToOrder && entry.productId && entry.quantity > 0) {
                const rawQty = Number(entry.quantity);
                const qty =
                  Number.isFinite(rawQty) && rawQty > 0
                    ? Math.max(MIN_LINE_QUANTITY, roundQuantity(rawQty, 4))
                    : 1;
                itemsToReverse.push({
                  lineId: String(entry.lineId || 'line-1'),
                  productId: String(entry.productId),
                  sku: String(entry.sku || entry.productId),
                  name: String(entry.name || entry.sku || entry.productId),
                  quantity: qty,
                });
              }
            }
          } else {
            const agg = new Map<string, { sku: string; name: string; quantity: number }>();
            for (const item of current.items) {
              if (item.madeToOrder) continue;
              const pid = item.catalogProductId || item.catalogSku;
              if (!pid) continue;
              const prev = agg.get(pid);
              const rawQty = Number(item.quantity);
              const qty =
                Number.isFinite(rawQty) && rawQty > 0
                  ? Math.max(MIN_LINE_QUANTITY, roundQuantity(rawQty, 4))
                  : 1;
              if (prev) {
                prev.quantity = roundQuantity(prev.quantity + qty, 4);
              } else {
                agg.set(pid, {
                  sku: item.catalogSku || item.sku,
                  name: item.name,
                  quantity: qty,
                });
              }
            }
            for (const [pid, info] of agg.entries()) {
              itemsToReverse.push({
                lineId: 'legacy-reversal',
                productId: pid,
                sku: info.sku,
                name: info.name,
                quantity: info.quantity,
              });
            }
          }

          // Lê todos os produtos a estornar antes das escritas
          const reversalLedgerLines: StockOperationLineRecord[] = [];
          for (const revItem of itemsToReverse) {
            const prodRaw = await tx.get('products', revItem.productId);
            if (!prodRaw || prodRaw.demo === true) continue;
            const prevStock = roundQuantity(
              Math.max(0, Number(prodRaw.stock ?? 0) || 0),
              4
            );
            const newStock = Math.min(
              1_000_000,
              roundQuantity(prevStock + revItem.quantity, 4)
            );

            stockUpdates.push({
              docId: revItem.productId,
              payload: sanitizePublicProductDocForFirestore(
                revItem.productId,
                prodRaw,
                { stock: newStock }
              ) as unknown as Record<string, unknown>,
            });

            reversalLedgerLines.push({
              lineId: revItem.lineId,
              productId: revItem.productId,
              sku: String(prodRaw.sku || revItem.sku),
              name: revItem.name.slice(0, 200),
              quantity: revItem.quantity,
              previousStock: prevStock,
              newStock,
              madeToOrder: false,
            });

            reversedStockSummary.push({
              productId: revItem.productId,
              sku: String(prodRaw.sku || revItem.sku),
              name: revItem.name,
              previousStock: prevStock,
              deductedQuantity: -revItem.quantity,
              newStock,
              madeToOrder: false,
            });
          }

          stockOperationToWrite = {
            operationId: reversalOpId,
            type: 'reversal',
            canonicalQuoteId: canonicalId,
            protocol: current.protocol,
            ...(originalOpId ? { relatedOperationId: originalOpId } : {}),
            actorUid: params.actor.uid,
            actorEmail: params.actor.email,
            ...(params.actor.reason?.trim()
              ? { reason: params.actor.reason.trim().slice(0, 500) }
              : {}),
            createdAt: nowIso,
            items: reversalLedgerLines,
          };

          nextStockDeducted = false;
          nextActiveStockOpId = undefined;
          nextLastReversalOpId = reversalOpId;
        } else {
          nextStockDeducted = false;
          nextActiveStockOpId = undefined;
          nextLastReversalOpId = reversalOpId;
        }
      }

      const historyAction =
        reversedStockSummary.length > 0
          ? `Venda cancelada por administrador com estorno atômico de estoque (${nextLastReversalOpId})`
          : validation.requiresAuthorization
            ? 'Transição crítica autorizada por administrador'
            : 'Status comercial atualizado';

      const historyEntry: CanonicalChangeHistoryEntry = {
        id: `hist-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowIso,
        actorUid: params.actor.uid,
        actorEmail: params.actor.email,
        action: historyAction.slice(0, 160),
        fromStatus: current.canonicalStatus,
        toStatus: params.targetStatus,
        ...(params.actor.reason?.trim()
          ? { reason: params.actor.reason.trim().slice(0, 500) }
          : {}),
        requiresAuthorization: validation.requiresAuthorization,
        version: nextVersion,
        mutationId,
      };

      const nextProposal = {
        ...current.proposal,
        ...(params.targetStatus === 'proposta_preparada' && !current.proposal.preparedAt
          ? { preparedAt: nowIso }
          : {}),
        ...(params.targetStatus === 'proposta_disponibilizada' &&
        !current.proposal.availableAt
          ? { availableAt: nowIso }
          : {}),
        ...(params.targetStatus === 'proposta_enviada_confirmada'
          ? {
              sentConfirmedAt: nowIso,
              sentConfirmedBy: params.actor.email,
              sentConfirmedChannel: 'whatsapp_manual_confirmed' as const,
            }
          : {}),
      };

      const updatedRecord: CanonicalQuoteRecord = {
        ...current,
        id: canonicalId,
        canonicalId,
        schemaVersion: CANONICAL_SCHEMA_VERSION,
        version: nextVersion,
        lastMutationId: mutationId,
        canonicalStatus: params.targetStatus,
        proposal: nextProposal,
        stockDeducted: nextStockDeducted,
        activeStockOperationId: nextActiveStockOpId,
        lastStockReversalOperationId: nextLastReversalOpId,
        updatedAt: nowIso,
        updatedAtMs: nowMs,
        changeHistory: [...current.changeHistory, historyEntry].slice(
          -MAX_CHANGE_HISTORY_ENTRIES
        ),
        syncMeta: {
          mirrorCollection: 'orders',
          mirrorDocId: canonicalId,
          mirrorStatus: 'synced',
          lastMirroredVersion: nextVersion,
          lastMirroredAt: nowIso,
        },
      };

      // Guarda snapshot para eventual recuperação parcial se falhar apenas o espelho `orders`
      mirrorFallbackBox.current = {
        record: updatedRecord,
        stockUpdates,
        stockOperation: stockOperationToWrite,
        deductedStockSummary,
        reversedStockSummary,
        stockOperationId: stockOperationToWrite?.operationId,
        stockSkippedReason,
      };

      // 3) ESCRITAS ATÔMICAS NA MESMA TRANSAÇÃO (ZERO TOCTOU)
      tx.set(
        'solicitacoes_orcamento',
        canonicalId,
        serializeCanonicalToSolicitacaoDoc(updatedRecord)
      );
      tx.set(
        'orders',
        canonicalId,
        serializeCanonicalToOrderMirrorDoc(updatedRecord)
      );
      for (const stockUpd of stockUpdates) {
        tx.set('products', stockUpd.docId, stockUpd.payload);
      }
      if (stockOperationToWrite) {
        tx.set(
          'stock_operations',
          stockOperationToWrite.operationId,
          stockOperationToWrite as unknown as Record<string, unknown>
        );
      }

      return {
        status: 'committed' as const,
        updatedRecord,
        deductedStockSummary,
        reversedStockSummary,
        stockOperationId: stockOperationToWrite?.operationId,
        stockSkippedReason,
      };
    });

    if (txOutcome.status === 'not_found') {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        message: `Orçamento ${canonicalId} não encontrado no banco de dados.`,
      };
    }

    if (txOutcome.status === 'idempotent') {
      return {
        ok: true,
        idempotentReplay: true,
        record: txOutcome.current,
      };
    }

    if (txOutcome.status === 'conflict') {
      return {
        ok: false,
        errorCode: 'CONCURRENCY_CONFLICT',
        message: `Conflito de concorrência: outra sessão atualizou este orçamento para a versão v${txOutcome.current.version} (você estava na v${params.expectedVersion}). Recarregue para revisar antes de salvar.`,
        conflict: {
          canonicalId,
          expectedVersion: params.expectedVersion,
          remoteVersion: txOutcome.current.version,
          remoteStatus: txOutcome.current.canonicalStatus,
          remoteUpdatedAt: txOutcome.current.updatedAt,
          remoteRecord: txOutcome.current,
        },
      };
    }

    if (txOutcome.status === 'invalid_transition') {
      return {
        ok: false,
        errorCode: txOutcome.validation.errorCode || 'INVALID_TRANSITION',
        message: txOutcome.validation.message,
        record: txOutcome.current,
      };
    }

    if (txOutcome.status === 'insufficient_stock') {
      const details = txOutcome.insufficientStockItems
        .map(
          (i) =>
            `${i.sku} (${i.name}): solicitado ${i.requestedQuantity} un., disponível ${i.availableStock} un.`
        )
        .join(' | ');
      return {
        ok: false,
        errorCode: 'INSUFFICIENT_STOCK',
        insufficientStockItems: txOutcome.insufficientStockItems,
        record: txOutcome.current,
        message: `Venda bloqueada por estoque insuficiente: ${details}. Marque o item como "Sob Encomenda" ou ajuste o estoque antes de concluir.`,
      };
    }

    return {
      ok: true,
      record: txOutcome.updatedRecord,
      partialMirrorFailure: false,
      deductedStockSummary: txOutcome.deductedStockSummary,
      reversedStockSummary: txOutcome.reversedStockSummary,
      stockOperationId: txOutcome.stockOperationId,
      stockSkippedReason: txOutcome.stockSkippedReason,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const fallbackPlan = mirrorFallbackBox.current;
    if (msg.includes('MIRROR') && fallbackPlan) {
      const recovered = await commitPendingMirrorRecoveryFallback(
        adapter,
        fallbackPlan.record,
        msg,
        {
          stockUpdates: fallbackPlan.stockUpdates,
          stockOperation: fallbackPlan.stockOperation,
        }
      );
      return {
        ok: true,
        record: recovered.record,
        partialMirrorFailure: true,
        deductedStockSummary: fallbackPlan.deductedStockSummary,
        reversedStockSummary: fallbackPlan.reversedStockSummary,
        stockOperationId: fallbackPlan.stockOperationId,
        stockSkippedReason: fallbackPlan.stockSkippedReason,
      };
    }

    // Qualquer outra falha de persistência aborta completamente a transação:
    // estoque NÃO é alterado e stockDeducted NÃO é marcado como baixado.
    return {
      ok: false,
      errorCode: 'WRITE_ERROR',
      message: `Falha ao persistir operação transacional (nenhum estoque foi alterado): ${msg}`,
    };
  }
}

// =============================================================================
// 3. SALVAMENTO TRANSACIONAL DE PROPOSTA COMERCIAL (CENTAVOS, LINE_ID, VERSÕES)
// =============================================================================

export interface CanonicalProposalSaveParams {
  canonicalId: string;
  expectedVersion: number;
  targetStatus:
    | 'proposta_preparada'
    | 'proposta_disponibilizada'
    | 'proposta_enviada_confirmada';
  items: CanonicalItem[];
  discountPercent: number;
  freightCost: number;
  paymentTerms: string;
  deliveryLeadTime: string;
  notes?: string;
  customerDetails?: {
    name?: string;
    phone?: string;
    document?: string;
    contactName?: string;
    address?: string;
    neighborhood?: string;
    zipCode?: string;
    cityState?: string;
  };
  vehicleDetails?: {
    summary?: string;
    model?: string;
    engine?: string;
    year?: string;
    licensePlate?: string;
    chassis?: string;
  };
  invoiceDetails?: {
    sellerName?: string;
    validityDate?: string;
    invoicePaymentType?: string;
    paymentInstallments?: number;
    paymentCardBrand?: string;
    invoiceDescription?: string;
    nfeNumber?: string;
    nfeStatus?: 'nao_emitida' | 'solicitada' | 'emitida';
    operationNatureId?: string;
    operationNatureDescription?: string;
    operationCfop?: string;
    operationNatureType?: 'peca' | 'servico' | 'ambos';
  };
  actor: TransitionActorContext;
  mutationId?: string;
}

export async function executeCanonicalProposalSave(
  adapter: CanonicalStoreAdapter,
  params: CanonicalProposalSaveParams
): Promise<CanonicalOperationResult> {
  const canonicalId = normalizeCanonicalDocId(params.canonicalId);
  const mutationId = params.mutationId || generateMutationId('proposal');

  // Validação estrita em centavos inteiros ANTES de abrir transação
  const normalizedInputs = (params.items || []).map((it, idx) => {
    const isService = it.itemType === 'service';
    return {
      lineId: ensureQuoteLineId(it.lineId, idx),
      sku: String(it.sku || (isService ? `SRV-${idx + 1}` : `PECA-${idx + 1}`))
        .trim()
        .slice(0, 64),
      name: String(it.name || (isService ? `Serviço #${idx + 1}` : `Peça #${idx + 1}`))
        .trim()
        .slice(0, 200),
      description:
        typeof it.description === 'string' && it.description.trim()
          ? it.description.trim().slice(0, 500)
          : undefined,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      unitCost: it.unitCost ?? 0,
      madeToOrder: isService ? true : Boolean(it.madeToOrder),
      itemType: isService ? ('service' as const) : ('part' as const),
      brand: it.brand ? String(it.brand).trim().slice(0, 60) : undefined,
      serviceId: it.serviceId ? String(it.serviceId).trim().slice(0, 128) : undefined,
      catalogProductId: isService ? undefined : it.catalogProductId,
      catalogSku: isService ? undefined : it.catalogSku,
    };
  });

  const financials = calculateProposalFinancials(
    normalizedInputs,
    params.discountPercent,
    params.freightCost
  );

  if (!financials.valid) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      validationErrors: financials.errors,
      message: `Erro de validação na proposta: ${financials.errors.join(' ')}`,
    };
  }

  let lastPreparedForMirrorFallback: CanonicalQuoteRecord | null = null;

  try {
    const txOutcome = await adapter.runTransaction(async (tx) => {
      let raw = await tx.get('solicitacoes_orcamento', canonicalId);
      let sourceCol: 'solicitacoes_orcamento' | 'orders' = 'solicitacoes_orcamento';
      if (!raw) {
        raw = await tx.get('orders', canonicalId);
        sourceCol = 'orders';
      }
      if (!raw) {
        return { status: 'not_found' as const };
      }

      const current = normalizeRawToCanonicalQuote(canonicalId, raw, sourceCol);

      if (current.lastMutationId && current.lastMutationId === mutationId) {
        return { status: 'idempotent' as const, current };
      }

      if (current.version !== params.expectedVersion) {
        return { status: 'conflict' as const, current };
      }

      const effectiveTargetStatus: CanonicalQuoteStatus =
        current.canonicalStatus === 'venda_concluida'
          ? 'venda_concluida'
          : params.targetStatus;

      if (
        effectiveTargetStatus !== current.canonicalStatus &&
        current.canonicalStatus !== 'venda_concluida'
      ) {
        const validation = validateStatusTransition(
          current.canonicalStatus,
          effectiveTargetStatus,
          params.actor
        );
        if (!validation.allowed) {
          return {
            status: 'invalid_transition' as const,
            validation,
            current,
          };
        }
      }

      const cleanItems: CanonicalItem[] = financials.lines.map((line, idx) => {
        const src = normalizedInputs[idx];
        const isService = line.itemType === 'service';
        return {
          lineId: line.lineId,
          sku: line.sku,
          name: line.name,
          ...(src?.description ? { description: src.description } : {}),
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          ...(line.unitCost > 0 ? { unitCost: line.unitCost } : {}),
          ...(isService
            ? { madeToOrder: true, itemType: 'service' as const }
            : line.madeToOrder
              ? { madeToOrder: true }
              : {}),
          ...(!isService && src?.itemType === 'part' ? { itemType: 'part' as const } : {}),
          ...(src?.brand ? { brand: src.brand } : {}),
          ...(src?.serviceId ? { serviceId: src.serviceId } : {}),
          ...(!isService && src?.catalogProductId
            ? { catalogProductId: src.catalogProductId.slice(0, 128) }
            : {}),
          ...(!isService && src?.catalogSku
            ? { catalogSku: src.catalogSku.slice(0, 64) }
            : {}),
        };
      });

      const itemsCount = Math.min(
        10000,
        Math.max(1, roundQuantity(financials.totalUnits, 4))
      );
      const nowIso = new Date().toISOString();
      const nowMs = Date.now();
      const nextVersion = current.version + 1;
      const existingProposalVersions = current.proposalVersions || [];
      const nextProposalVersionNumber =
        Math.max(
          current.proposal.proposalVersionNumber ?? 0,
          existingProposalVersions.length
        ) + 1;

      const versionSnapshot: CanonicalProposalVersionSnapshot = {
        versionNumber: nextProposalVersionNumber,
        savedAt: nowIso,
        savedByUid: params.actor.uid,
        savedByEmail: params.actor.email,
        targetStatus: effectiveTargetStatus,
        items: cleanItems,
        itemsSubtotal: financials.itemsSubtotal,
        discountPercent: financials.discountPercent,
        discountAmount: financials.discountAmount,
        freightCost: financials.freightCost,
        finalTotal: financials.finalTotal,
        internalCostTotal: financials.internalCostTotal,
        grossProfit: financials.grossProfit,
        effectiveMarginPercent: financials.effectiveMarginPercent,
        isBelowCost: financials.isBelowCost,
        ...(params.paymentTerms.trim()
          ? { paymentTerms: params.paymentTerms.trim().slice(0, 240) }
          : {}),
        ...(params.deliveryLeadTime.trim()
          ? { deliveryLeadTime: params.deliveryLeadTime.trim().slice(0, 240) }
          : {}),
        ...(params.notes?.trim()
          ? { notes: params.notes.trim().slice(0, 1000) }
          : {}),
        mutationId,
      };

      const actionLabels: Record<CanonicalProposalSaveParams['targetStatus'], string> = {
        proposta_preparada: `Proposta comercial v${nextProposalVersionNumber} salva e precificada`,
        proposta_disponibilizada: `Proposta comercial v${nextProposalVersionNumber} disponibilizada`,
        proposta_enviada_confirmada: `Envio da proposta v${nextProposalVersionNumber} confirmado explicitamente pelo operador`,
      };

      const historyEntry: CanonicalChangeHistoryEntry = {
        id: `hist-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowIso,
        actorUid: params.actor.uid,
        actorEmail: params.actor.email,
        action: actionLabels[params.targetStatus],
        fromStatus: current.canonicalStatus,
        toStatus: effectiveTargetStatus,
        requiresAuthorization: false,
        version: nextVersion,
        mutationId,
      };

      const nextCustomer = {
        ...current.customer,
        ...(params.customerDetails?.name?.trim()
          ? { name: params.customerDetails.name.trim().slice(0, 160) }
          : {}),
        ...(params.customerDetails?.phone !== undefined &&
        params.customerDetails.phone.trim()
          ? {
              phone: params.customerDetails.phone.trim().slice(0, 40),
              phoneNormalized55: normalizePhone55(
                params.customerDetails.phone.trim()
              ).slice(0, 40),
            }
          : {}),
        ...(params.customerDetails?.cityState?.trim()
          ? { cityState: params.customerDetails.cityState.trim().slice(0, 120) }
          : {}),
        ...(params.customerDetails?.document !== undefined
          ? params.customerDetails.document.trim()
            ? { document: params.customerDetails.document.trim().slice(0, 40) }
            : { document: undefined }
          : {}),
        ...(params.customerDetails?.contactName !== undefined
          ? params.customerDetails.contactName.trim()
            ? { contactName: params.customerDetails.contactName.trim().slice(0, 120) }
            : { contactName: undefined }
          : {}),
        ...(params.customerDetails?.address !== undefined
          ? params.customerDetails.address.trim()
            ? { address: params.customerDetails.address.trim().slice(0, 200) }
            : { address: undefined }
          : {}),
        ...(params.customerDetails?.neighborhood !== undefined
          ? params.customerDetails.neighborhood.trim()
            ? { neighborhood: params.customerDetails.neighborhood.trim().slice(0, 100) }
            : { neighborhood: undefined }
          : {}),
        ...(params.customerDetails?.zipCode !== undefined
          ? params.customerDetails.zipCode.trim()
            ? { zipCode: params.customerDetails.zipCode.trim().slice(0, 20) }
            : { zipCode: undefined }
          : {}),
      };

      const nextVehicleModel =
        params.vehicleDetails?.model !== undefined
          ? params.vehicleDetails.model.trim().slice(0, 160) || undefined
          : current.vehicle.model;
      const nextVehicleEngine =
        params.vehicleDetails?.engine !== undefined
          ? params.vehicleDetails.engine.trim().slice(0, 80) || undefined
          : current.vehicle.engine;
      const nextVehicleYear =
        params.vehicleDetails?.year !== undefined
          ? params.vehicleDetails.year.trim().slice(0, 40) || undefined
          : current.vehicle.year;
      const nextVehiclePlate =
        params.vehicleDetails?.licensePlate !== undefined
          ? params.vehicleDetails.licensePlate.trim().toUpperCase().slice(0, 40) || undefined
          : current.vehicle.licensePlate;
      const nextVehicleChassis =
        params.vehicleDetails?.chassis !== undefined
          ? params.vehicleDetails.chassis.trim().toUpperCase().slice(0, 80) || undefined
          : current.vehicle.chassis;

      const hasStructuredVehicleEdit =
        params.vehicleDetails?.model !== undefined ||
        params.vehicleDetails?.engine !== undefined ||
        params.vehicleDetails?.year !== undefined ||
        params.vehicleDetails?.licensePlate !== undefined ||
        params.vehicleDetails?.chassis !== undefined;

      const computedVehicleSummary = [
        nextVehicleModel,
        nextVehicleEngine ? `Motor ${nextVehicleEngine}` : null,
        nextVehicleYear ? `Ano ${nextVehicleYear}` : null,
        nextVehiclePlate ? `Placa ${nextVehiclePlate}` : null,
        nextVehicleChassis ? `Chassi ${nextVehicleChassis}` : null,
      ]
        .filter(Boolean)
        .join(' · ');

      const nextVehicleSummary = params.vehicleDetails?.summary?.trim()
        ? params.vehicleDetails.summary.trim().slice(0, 500)
        : hasStructuredVehicleEdit && nextVehicleModel && computedVehicleSummary
          ? computedVehicleSummary.slice(0, 500)
          : current.vehicle.summary;

      const nextVehicle = {
        ...current.vehicle,
        summary: nextVehicleSummary,
        model: nextVehicleModel,
        engine: nextVehicleEngine,
        year: nextVehicleYear,
        licensePlate: nextVehiclePlate,
        chassis: nextVehicleChassis,
      };

      const nextProposal: CanonicalQuoteRecord['proposal'] = {
        ...current.proposal,
        itemsSubtotal: financials.itemsSubtotal,
        partsSubtotal: financials.partsSubtotal,
        servicesSubtotal: financials.servicesSubtotal,
        discountPercent: financials.discountPercent,
        discountAmount: financials.discountAmount,
        freightCost: financials.freightCost,
        finalTotal: financials.finalTotal,
        supplierCost:
          financials.internalCostTotal > 0
            ? financials.internalCostTotal
            : current.proposal.supplierCost,
        profitMarginPercent: current.proposal.profitMarginPercent,
        internalCostTotal: financials.internalCostTotal,
        grossProfit: financials.grossProfit,
        effectiveMarginPercent: financials.effectiveMarginPercent,
        isBelowCost: financials.isBelowCost,
        proposalVersionNumber: nextProposalVersionNumber,
        paymentTerms: params.paymentTerms.trim().slice(0, 240),
        deliveryLeadTime: params.deliveryLeadTime.trim().slice(0, 240),
        preparedAt: current.proposal.preparedAt || nowIso,
      };

      if (params.notes !== undefined) {
        nextProposal.notes = params.notes.trim()
          ? params.notes.trim().slice(0, 1000)
          : undefined;
      }

      const inv = params.invoiceDetails;
      if (inv) {
        if (inv.sellerName !== undefined) {
          nextProposal.sellerName = inv.sellerName.trim()
            ? inv.sellerName.trim().slice(0, 80)
            : undefined;
        }
        if (inv.validityDate !== undefined) {
          nextProposal.validityDate = inv.validityDate.trim()
            ? inv.validityDate.trim().slice(0, 40)
            : undefined;
        }
        if (inv.invoicePaymentType !== undefined) {
          nextProposal.invoicePaymentType = inv.invoicePaymentType.trim()
            ? inv.invoicePaymentType.trim().slice(0, 120)
            : undefined;
        }
        if ('paymentInstallments' in inv) {
          nextProposal.paymentInstallments =
            typeof inv.paymentInstallments === 'number' &&
            Number.isFinite(inv.paymentInstallments) &&
            inv.paymentInstallments >= 1 &&
            inv.paymentInstallments <= 12
              ? Math.floor(inv.paymentInstallments)
              : undefined;
        }
        if ('paymentCardBrand' in inv) {
          nextProposal.paymentCardBrand =
            typeof inv.paymentCardBrand === 'string' &&
            inv.paymentCardBrand.trim()
              ? inv.paymentCardBrand.trim().slice(0, 60)
              : undefined;
        }
        if (inv.invoiceDescription !== undefined) {
          nextProposal.invoiceDescription = inv.invoiceDescription.trim()
            ? inv.invoiceDescription.trim().slice(0, 160)
            : undefined;
        }
        if (inv.nfeNumber !== undefined) {
          nextProposal.nfeNumber = inv.nfeNumber.trim()
            ? inv.nfeNumber.trim().slice(0, 60)
            : undefined;
        }
        if (inv.nfeStatus !== undefined) {
          nextProposal.nfeStatus = inv.nfeStatus;
        }
        if (inv.operationNatureId !== undefined) {
          nextProposal.operationNatureId = inv.operationNatureId.trim()
            ? inv.operationNatureId.trim().slice(0, 128)
            : undefined;
        }
        if (inv.operationNatureDescription !== undefined) {
          nextProposal.operationNatureDescription = inv.operationNatureDescription.trim()
            ? inv.operationNatureDescription.trim().slice(0, 200)
            : undefined;
        }
        if (inv.operationCfop !== undefined) {
          nextProposal.operationCfop = inv.operationCfop.trim()
            ? inv.operationCfop.trim().slice(0, 10)
            : undefined;
        }
        if (inv.operationNatureType !== undefined) {
          nextProposal.operationNatureType = inv.operationNatureType;
        }
      }

      if (
        effectiveTargetStatus === 'proposta_disponibilizada' ||
        effectiveTargetStatus === 'proposta_enviada_confirmada'
      ) {
        nextProposal.availableAt = current.proposal.availableAt || nowIso;
      }
      if (effectiveTargetStatus === 'proposta_enviada_confirmada') {
        nextProposal.sentConfirmedAt = nowIso;
        nextProposal.sentConfirmedBy = params.actor.email;
        nextProposal.sentConfirmedChannel = 'whatsapp_manual_confirmed';
      }

      const updatedRecord: CanonicalQuoteRecord = {
        ...current,
        id: canonicalId,
        canonicalId,
        schemaVersion: CANONICAL_SCHEMA_VERSION,
        version: nextVersion,
        lastMutationId: mutationId,
        customer: nextCustomer,
        vehicle: nextVehicle,
        items: cleanItems,
        itemsCount,
        catalogLinks: deriveCatalogLinks(cleanItems),
        canonicalStatus: effectiveTargetStatus,
        proposal: nextProposal,
        proposalVersions: [...existingProposalVersions, versionSnapshot].slice(
          -MAX_PROPOSAL_VERSIONS
        ),
        updatedAt: nowIso,
        updatedAtMs: nowMs,
        changeHistory: [...current.changeHistory, historyEntry].slice(
          -MAX_CHANGE_HISTORY_ENTRIES
        ),
        syncMeta: {
          mirrorCollection: 'orders',
          mirrorDocId: canonicalId,
          mirrorStatus: 'synced',
          lastMirroredVersion: nextVersion,
          lastMirroredAt: nowIso,
        },
      };

      lastPreparedForMirrorFallback = updatedRecord;

      tx.set(
        'solicitacoes_orcamento',
        canonicalId,
        serializeCanonicalToSolicitacaoDoc(updatedRecord)
      );
      tx.set(
        'orders',
        canonicalId,
        serializeCanonicalToOrderMirrorDoc(updatedRecord)
      );

      return {
        status: 'committed' as const,
        updatedRecord,
      };
    });

    if (txOutcome.status === 'not_found') {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        message: `Orçamento ${canonicalId} não encontrado.`,
      };
    }
    if (txOutcome.status === 'idempotent') {
      return { ok: true, idempotentReplay: true, record: txOutcome.current };
    }
    if (txOutcome.status === 'conflict') {
      return {
        ok: false,
        errorCode: 'CONCURRENCY_CONFLICT',
        message: `Conflito de edição detectado: o orçamento já está na versão v${txOutcome.current.version} (seu rascunho era baseado na v${params.expectedVersion}).`,
        conflict: {
          canonicalId,
          expectedVersion: params.expectedVersion,
          remoteVersion: txOutcome.current.version,
          remoteStatus: txOutcome.current.canonicalStatus,
          remoteUpdatedAt: txOutcome.current.updatedAt,
          remoteRecord: txOutcome.current,
        },
      };
    }
    if (txOutcome.status === 'invalid_transition') {
      return {
        ok: false,
        errorCode: txOutcome.validation.errorCode || 'INVALID_TRANSITION',
        message: txOutcome.validation.message,
        record: txOutcome.current,
      };
    }

    return {
      ok: true,
      record: txOutcome.updatedRecord,
      partialMirrorFailure: false,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('MIRROR') && lastPreparedForMirrorFallback) {
      const recovered = await commitPendingMirrorRecoveryFallback(
        adapter,
        lastPreparedForMirrorFallback,
        msg
      );
      return {
        ok: true,
        record: recovered.record,
        partialMirrorFailure: true,
      };
    }
    return {
      ok: false,
      errorCode: 'WRITE_ERROR',
      message: formatFirestoreProposalSaveError(err),
    };
  }
}

export interface ProposalSaveAuthDiagnostic {
  email?: string | null;
  uid?: string | null;
  tokenEmailVerified?: boolean;
  isPrimaryAdmin?: boolean;
  adminDocExists?: boolean | null;
}

export function isFirestorePermissionDeniedText(
  message: string | null | undefined
): boolean {
  const normalized = (message || '').toLowerCase();
  return (
    normalized.includes('permission-denied') ||
    normalized.includes('missing or insufficient permissions') ||
    normalized.includes('insufficient permissions') ||
    normalized.includes('sem permissão de gravação')
  );
}

export function formatAuthDiagnosticSummary(
  authDiag?: ProposalSaveAuthDiagnostic
): string {
  if (!authDiag) return '';
  const emailLabel = authDiag.email?.trim() || 'sem e-mail';
  const uidLabel = authDiag.uid?.trim()
    ? `${authDiag.uid.trim().slice(0, 10)}...`
    : 'sem UID';
  const verifiedLabel =
    typeof authDiag.tokenEmailVerified === 'boolean'
      ? authDiag.tokenEmailVerified
        ? 'sim'
        : 'não (verifique o e-mail)'
      : 'indeterminado';
  const adminLabel = authDiag.isPrimaryAdmin
    ? 'principal'
    : authDiag.adminDocExists === true
      ? 'sim'
      : authDiag.adminDocExists === false
        ? 'não cadastrado para este UID'
        : 'indeterminado';

  return `Diagnóstico da sessão: ${emailLabel} · UID ${uidLabel} · E-mail verificado: ${verifiedLabel} · Admin liberado: ${adminLabel}.`;
}

export function appendAuthDiagnosticToErrorMessage(
  baseMessage: string,
  authDiag?: ProposalSaveAuthDiagnostic
): string {
  const summary = formatAuthDiagnosticSummary(authDiag);
  if (!summary) return baseMessage;
  if (baseMessage.includes('Diagnóstico da sessão:')) return baseMessage;
  const draftMarker = 'Seu rascunho local foi mantido.';
  if (baseMessage.includes(draftMarker)) {
    return baseMessage.replace(draftMarker, `${summary} ${draftMarker}`);
  }
  return `${baseMessage.trim()} ${summary}`;
}

export function formatFirestoreProposalSaveError(
  err: unknown,
  authDiag?: ProposalSaveAuthDiagnostic
): string {
  const code =
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code.trim()
      : '';
  const rawMsg = (
    err instanceof Error ? err.message : String(err || '')
  ).trim();
  const normalized = `${code} ${rawMsg}`.toLowerCase();

  let causeHint = '';
  const isPermDenied =
    normalized.includes('permission-denied') ||
    normalized.includes('missing or insufficient permissions') ||
    normalized.includes('insufficient permissions');

  if (isPermDenied) {
    if (authDiag && authDiag.tokenEmailVerified === false) {
      causeHint =
        'O e-mail desta conta ainda não está marcado como verificado no Firebase Auth. Confirme o link no e-mail e clique em "Já verifiquei" ou saia e entre novamente.';
    } else if (authDiag && !authDiag.isPrimaryAdmin && authDiag.adminDocExists === false) {
      causeHint =
        'Este UID não está liberado na lista de administradores do Firestore. Cadastre o UID desta conta em Configurações → Administradores.';
    } else {
      causeHint =
        'Sem permissão de gravação no Firestore para esta conta. Verifique se o usuário está liberado como administrador com e-mail verificado, ou tente sair e entrar novamente.';
    }
  } else if (normalized.includes('unauthenticated')) {
    causeHint =
      'Sessão expirada ou não autenticada. Saia e faça login novamente no aplicativo.';
  } else if (
    normalized.includes('unavailable') ||
    normalized.includes('offline') ||
    normalized.includes('failed to get document') ||
    normalized.includes('deadline-exceeded') ||
    normalized.includes('network')
  ) {
    causeHint =
      'Sem conexão estável com o banco de dados (computador offline ou instabilidade na rede). Confira a internet e tente novamente.';
  } else if (
    normalized.includes('resource-exhausted') ||
    normalized.includes('quota')
  ) {
    causeHint =
      'Cota diária gratuita de gravações no banco de dados atingida.';
  } else if (
    normalized.includes('aborted') ||
    normalized.includes('contention')
  ) {
    causeHint =
      'Conflito momentâneo de acesso no banco. Aguarde um instante e clique em Salvar novamente.';
  } else if (normalized.includes('failed-precondition')) {
    causeHint =
      'Pré-condição do banco não atendida. Tente recarregar a página sem descartar o rascunho.';
  }

  const detailParts = [
    code ? `código: ${code}` : '',
    rawMsg ? rawMsg : '',
  ].filter(Boolean);
  const detailSuffix =
    detailParts.length > 0 ? ` (${detailParts.join(' — ')})` : '';
  const diagSummary = isPermDenied ? formatAuthDiagnosticSummary(authDiag) : '';
  const diagPart = diagSummary ? ` ${diagSummary}` : '';

  if (causeHint) {
    return `Falha ao salvar proposta no banco de dados: ${causeHint}${detailSuffix}${diagPart} Seu rascunho local foi mantido.`;
  }
  return `Falha ao salvar proposta no banco de dados: ${rawMsg || 'erro desconhecido ao gravar no servidor'}${code && !rawMsg.includes(code) ? ` (código: ${code})` : ''}.${diagPart} Seu rascunho local foi mantido.`;
}

// =============================================================================
// 4. RECUPERAÇÃO IDEMPOTENTE DE FALHA PARCIAL (SEM SOBRESCREVER MAIS RECENTES)
// =============================================================================

export async function executeMirrorRecovery(
  adapter: CanonicalStoreAdapter,
  canonicalIdRaw: string,
  expectedCanonicalVersion?: number
): Promise<CanonicalOperationResult> {
  const canonicalId = normalizeCanonicalDocId(canonicalIdRaw);

  return adapter.runTransaction(async (tx) => {
    const rawCanonical = await tx.get('solicitacoes_orcamento', canonicalId);
    if (!rawCanonical) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND' as const,
        message: `Registro canônico ${canonicalId} não encontrado para recuperação.`,
      };
    }

    const canonical = normalizeRawToCanonicalQuote(
      canonicalId,
      rawCanonical,
      'solicitacoes_orcamento'
    );

    if (
      typeof expectedCanonicalVersion === 'number' &&
      canonical.version > expectedCanonicalVersion
    ) {
      return {
        ok: false,
        errorCode: 'CONCURRENCY_CONFLICT' as const,
        message: `Recuperação abortada para proteger dados mais recentes (v${canonical.version} > v${expectedCanonicalVersion}).`,
        conflict: {
          canonicalId,
          expectedVersion: expectedCanonicalVersion,
          remoteVersion: canonical.version,
          remoteStatus: canonical.canonicalStatus,
          remoteUpdatedAt: canonical.updatedAt,
          remoteRecord: canonical,
        },
      };
    }

    const rawMirror = await tx.get('orders', canonicalId);
    const mirrorVersion = rawMirror
      ? Math.max(0, Math.floor(Number(rawMirror.version ?? 0) || 0))
      : 0;

    if (mirrorVersion > canonical.version) {
      return {
        ok: false,
        errorCode: 'CONCURRENCY_CONFLICT' as const,
        message: `Espelho em orders/${canonicalId} já possui versão mais recente (v${mirrorVersion} > v${canonical.version}).`,
        record: canonical,
      };
    }

    const nowIso = new Date().toISOString();
    const recoveredRecord: CanonicalQuoteRecord = {
      ...canonical,
      syncMeta: {
        mirrorCollection: 'orders',
        mirrorDocId: canonicalId,
        mirrorStatus: 'synced',
        lastMirroredVersion: canonical.version,
        lastMirroredAt: nowIso,
      },
    };

    tx.set(
      'orders',
      canonicalId,
      serializeCanonicalToOrderMirrorDoc(recoveredRecord)
    );
    tx.set(
      'solicitacoes_orcamento',
      canonicalId,
      serializeCanonicalToSolicitacaoDoc(recoveredRecord)
    );

    return {
      ok: true,
      record: recoveredRecord,
    };
  });
}

// =============================================================================
// 5. MIGRAÇÃO ASSISTIDA REVERSÍVEL E ROLLBACK (ZERO EXCLUSÃO AUTOMÁTICA)
// =============================================================================

export async function executeReversibleMigration(
  adapter: CanonicalStoreAdapter,
  params: {
    docId: string;
    sourceCollection: 'solicitacoes_orcamento' | 'orders';
    actor: { uid: string; email: string };
    recognizedDuplicateIds?: string[];
  }
): Promise<CanonicalOperationResult> {
  const cleanId = normalizeCanonicalDocId(params.docId);

  return adapter.runTransaction(async (tx) => {
    const rawDoc = await tx.get(params.sourceCollection, cleanId);
    if (!rawDoc) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND' as const,
        message: `Documento ${params.sourceCollection}/${cleanId} não encontrado para migração.`,
      };
    }

    const migrated = buildMigratedCanonicalDocument(
      cleanId,
      rawDoc,
      params.sourceCollection,
      params.actor,
      params.recognizedDuplicateIds || []
    );

    tx.set(
      'solicitacoes_orcamento',
      migrated.canonicalId,
      serializeCanonicalToSolicitacaoDoc(migrated)
    );
    tx.set(
      'orders',
      migrated.canonicalId,
      serializeCanonicalToOrderMirrorDoc(migrated)
    );

    return {
      ok: true,
      record: migrated,
    };
  });
}

export async function executeMigrationRollback(
  adapter: CanonicalStoreAdapter,
  canonicalIdRaw: string
): Promise<CanonicalOperationResult> {
  const canonicalId = normalizeCanonicalDocId(canonicalIdRaw);

  return adapter.runTransaction(async (tx) => {
    const raw = await tx.get('solicitacoes_orcamento', canonicalId);
    if (!raw) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND' as const,
        message: `Documento ${canonicalId} não encontrado para rollback.`,
      };
    }

    const current = normalizeRawToCanonicalQuote(
      canonicalId,
      raw,
      'solicitacoes_orcamento'
    );
    const rollbackPayload = buildRollbackDocumentPayload(current);

    if (!rollbackPayload) {
      return {
        ok: false,
        errorCode: 'ROLLBACK_UNAVAILABLE' as const,
        message: `O documento ${canonicalId} não possui snapshot pré-migração salvo para rollback.`,
      };
    }

    const targetCollection =
      current.migrationMeta?.sourceCollection || 'solicitacoes_orcamento';
    tx.set(targetCollection, canonicalId, rollbackPayload);

    return {
      ok: true,
      record: normalizeRawToCanonicalQuote(
        canonicalId,
        rollbackPayload,
        targetCollection
      ),
    };
  });
}

// =============================================================================
// 6. PROTEÇÃO CONTRA SOBRESCRITA DE RASCUNHO EM EDIÇÃO POR LISTENER
// =============================================================================

export interface ActiveDraftState {
  canonicalId: string;
  baseVersion: number;
  hasUnsavedChanges: boolean;
}

export interface ListenerDraftReconciliation {
  shouldReplaceEditorState: boolean;
  conflictDetected: boolean;
  remoteRecord: CanonicalQuoteRecord;
}

/**
 * Garante que uma resposta de listener em tempo real (`onSnapshot`) nunca sobrescreva
 * alterações administrativas em andamento na Mesa de Cotação.
 */
export function reconcileIncomingSnapshotWithActiveDraft(
  incomingRecord: CanonicalQuoteRecord,
  activeDraft: ActiveDraftState | null
): ListenerDraftReconciliation {
  if (!activeDraft || activeDraft.canonicalId !== incomingRecord.canonicalId) {
    return {
      shouldReplaceEditorState: false,
      conflictDetected: false,
      remoteRecord: incomingRecord,
    };
  }

  const remoteAdvanced = incomingRecord.version > activeDraft.baseVersion;

  if (activeDraft.hasUnsavedChanges) {
    return {
      shouldReplaceEditorState: false,
      conflictDetected: remoteAdvanced,
      remoteRecord: incomingRecord,
    };
  }

  return {
    shouldReplaceEditorState: remoteAdvanced,
    conflictDetected: remoteAdvanced,
    remoteRecord: incomingRecord,
  };
}
