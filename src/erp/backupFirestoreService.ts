/**
 * Serviço Firestore para Backups Independentes do Dispositivo (`erp_backups`)
 *
 * - Grava snapshots compactos em doc único ou particionados em `/erp_backups/{id}/chunks/{chunkId}` (sem limite de 500 itens)
 * - Hidrata snapshots particionados sob demanda ao abrir prévia de restauração ou exportar .JSON
 * - Lista snapshots usando filtro compatível com `firestore.rules` (`schemaVersion >= 1`)
 * - Executa poda automática da retenção de 14 dias limpando chunks + manifesto
 * - Fornece o adaptador real de restauração e rollback para todas as coleções do ERP
 */

import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import {
  BACKUP_RETENTION_DAYS,
  assembleBackupFromFirestoreChunks,
  computeExpiredBackupIds,
  isCloudBackupManifestOnly,
  shouldChunkCloudBackup,
  splitBackupIntoFirestoreChunks,
  stripUndefinedDeep,
  type BackupRestorePersistenceAdapter,
  type ErpBackupChunkDocument,
  type ErpBackupCollectionKey,
  type ErpCloudBackupDocument,
} from './backupEngine';

export const ERP_BACKUPS_COLLECTION = 'erp_backups';
export const ERP_BACKUP_CHUNKS_SUBCOLLECTION = 'chunks';
const FIRESTORE_BATCH_WRITE_LIMIT = 300;

async function deleteSubcollectionChunks(
  db: Firestore,
  snapshotId: string
): Promise<void> {
  const chunksRef = collection(
    db,
    ERP_BACKUPS_COLLECTION,
    snapshotId,
    ERP_BACKUP_CHUNKS_SUBCOLLECTION
  );
  const snap = await getDocs(chunksRef);
  if (snap.empty) return;

  for (let i = 0; i < snap.docs.length; i += FIRESTORE_BATCH_WRITE_LIMIT) {
    const batch = writeBatch(db);
    const slice = snap.docs.slice(i, i + FIRESTORE_BATCH_WRITE_LIMIT);
    for (const chunkDoc of slice) {
      batch.delete(chunkDoc.ref);
    }
    await batch.commit();
  }
}

/**
 * Grava um snapshot completo no Firestore (`erp_backups`).
 * - Se compacto (<= 500 produtos, <= 500 orçamentos, sem módulos extras e <= 780 KB): grava em documento único.
 * - Caso contrário: grava documento manifesto + lotes ordenados em `/erp_backups/{id}/chunks/*`.
 */
export async function persistCloudBackupSnapshot(
  db: Firestore,
  snapshot: ErpCloudBackupDocument
): Promise<void> {
  const sanitizedSnapshot = stripUndefinedDeep(snapshot);
  const serializedSize = new TextEncoder().encode(
    JSON.stringify(sanitizedSnapshot)
  ).length;

  if (!shouldChunkCloudBackup(sanitizedSnapshot, serializedSize)) {
    await setDoc(
      doc(db, ERP_BACKUPS_COLLECTION, sanitizedSnapshot.id),
      sanitizedSnapshot
    );
    return;
  }

  const { manifest, chunks } =
    splitBackupIntoFirestoreChunks(sanitizedSnapshot);

  // Primeiro lote: grava manifesto + primeiros chunks atomicamente (compatível com existsAfter nas rules)
  const firstBatch = writeBatch(db);
  const manifestRef = doc(db, ERP_BACKUPS_COLLECTION, manifest.id);
  firstBatch.set(manifestRef, stripUndefinedDeep(manifest));

  const firstChunkLimit = Math.max(0, FIRESTORE_BATCH_WRITE_LIMIT - 1);
  const firstSlice = chunks.slice(0, firstChunkLimit);
  for (const chunk of firstSlice) {
    const chunkRef = doc(
      db,
      ERP_BACKUPS_COLLECTION,
      manifest.id,
      ERP_BACKUP_CHUNKS_SUBCOLLECTION,
      chunk.id
    );
    firstBatch.set(chunkRef, stripUndefinedDeep(chunk));
  }
  await firstBatch.commit();

  // Lotes seguintes (para catálogos com milhares de itens)
  for (
    let i = firstChunkLimit;
    i < chunks.length;
    i += FIRESTORE_BATCH_WRITE_LIMIT
  ) {
    const batch = writeBatch(db);
    const slice = chunks.slice(i, i + FIRESTORE_BATCH_WRITE_LIMIT);
    for (const chunk of slice) {
      const chunkRef = doc(
        db,
        ERP_BACKUPS_COLLECTION,
        manifest.id,
        ERP_BACKUP_CHUNKS_SUBCOLLECTION,
        chunk.id
      );
      batch.set(chunkRef, stripUndefinedDeep(chunk));
    }
    await batch.commit();
  }
}

/**
 * Carrega e remonta os chunks da subcoleção `/chunks` caso o snapshot seja particionado.
 */
export async function hydrateCloudBackupSnapshot(
  db: Firestore,
  snapshot: ErpCloudBackupDocument
): Promise<ErpCloudBackupDocument> {
  if (!isCloudBackupManifestOnly(snapshot)) {
    return snapshot;
  }

  const chunksRef = collection(
    db,
    ERP_BACKUPS_COLLECTION,
    snapshot.id,
    ERP_BACKUP_CHUNKS_SUBCOLLECTION
  );
  const snap = await getDocs(chunksRef);
  const chunkDocs = snap.docs
    .map((d) => d.data() as ErpBackupChunkDocument)
    .filter((c) => Boolean(c && typeof c.chunkIndex === 'number'));

  return assembleBackupFromFirestoreChunks(snapshot, chunkDocs);
}

/**
 * Lista todos os snapshots persistidos na coleção `erp_backups`, ordenados do mais recente ao mais antigo.
 */
export async function listCloudBackupSnapshots(
  db: Firestore
): Promise<ErpCloudBackupDocument[]> {
  const backupsQuery = query(
    collection(db, ERP_BACKUPS_COLLECTION),
    where('schemaVersion', '>=', 1),
    limit(100)
  );
  const snap = await getDocs(backupsQuery);
  const docs = snap.docs
    .map((d) => d.data() as ErpCloudBackupDocument)
    .filter((item) => Boolean(item && item.id && item.createdAtMs));
  return docs.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

/**
 * Remove snapshots vencidos além da política de retenção de 14 dias (incluindo eventuais chunks).
 */
export async function pruneExpiredCloudBackups(
  db: Firestore,
  existingSnapshots?: ErpCloudBackupDocument[],
  nowMs: number = Date.now()
): Promise<{ prunedIds: string[]; failedIds: string[] }> {
  const list = existingSnapshots ?? (await listCloudBackupSnapshots(db));
  const expiredIds = computeExpiredBackupIds(
    list,
    nowMs,
    BACKUP_RETENTION_DAYS
  );

  const prunedIds: string[] = [];
  const failedIds: string[] = [];

  for (const id of expiredIds) {
    try {
      await deleteCloudBackupSnapshot(db, id);
      prunedIds.push(id);
    } catch {
      failedIds.push(id);
    }
  }

  return { prunedIds, failedIds };
}

/**
 * Remove manualmente um snapshot específico do Firestore e seus respectivos chunks.
 */
export async function deleteCloudBackupSnapshot(
  db: Firestore,
  snapshotId: string
): Promise<void> {
  await deleteSubcollectionChunks(db, snapshotId);
  await deleteDoc(doc(db, ERP_BACKUPS_COLLECTION, snapshotId));
}

/**
 * Cria o adaptador real do Firestore usado pelo motor de restauração segura e rollback em todas as coleções.
 */
export function createFirestoreBackupRestoreAdapter(
  db: Firestore,
  getActorUid?: () => string
): BackupRestorePersistenceAdapter {
  return {
    async saveBackupSnapshot(snapshot: ErpCloudBackupDocument): Promise<void> {
      await persistCloudBackupSnapshot(db, snapshot);
    },
    async writeProduct(
      docId: string,
      payload: Record<string, unknown>
    ): Promise<void> {
      await setDoc(doc(db, 'products', docId), stripUndefinedDeep(payload));
    },
    async writeProductInternalCost(
      docId: string,
      payload: Record<string, unknown>
    ): Promise<void> {
      await setDoc(
        doc(db, 'product_internal_costs', docId),
        stripUndefinedDeep(payload)
      );
    },
    async writeQuoteAndMirror(
      canonicalId: string,
      solicitacaoPayload: Record<string, unknown>,
      orderMirrorPayload: Record<string, unknown>
    ): Promise<void> {
      await setDoc(
        doc(db, 'solicitacoes_orcamento', canonicalId),
        stripUndefinedDeep(solicitacaoPayload)
      );
      await setDoc(
        doc(db, 'orders', canonicalId),
        stripUndefinedDeep(orderMirrorPayload)
      );
    },
    async writeCollectionDoc(
      collectionName: Exclude<
        ErpBackupCollectionKey,
        'products' | 'solicitacoes_orcamento'
      >,
      docId: string,
      payload: Record<string, unknown>,
      options?: { isOverwrite?: boolean }
    ): Promise<void> {
      if (collectionName === 'company_profile') {
        await setDoc(
          doc(db, 'erp_metadata', 'company_profile'),
          stripUndefinedDeep(payload)
        );
        return;
      }

      if (collectionName === 'purchase_invoices') {
        // purchase_invoices possui `allow update: if false` e `importedByUid == request.auth.uid`
        const cleanPayload = stripUndefinedDeep({
          ...payload,
          ...(getActorUid?.() ? { importedByUid: getActorUid() } : {}),
        });
        if (options?.isOverwrite) {
          try {
            await deleteDoc(doc(db, 'purchase_invoices', docId));
          } catch {
            // Ignora caso o documento não exista
          }
        }
        await setDoc(doc(db, 'purchase_invoices', docId), cleanPayload);
        return;
      }

      await setDoc(
        doc(db, collectionName, docId),
        stripUndefinedDeep(payload)
      );
    },
    async deleteProduct(docId: string): Promise<void> {
      await deleteDoc(doc(db, 'products', docId));
    },
    async deleteProductInternalCost(docId: string): Promise<void> {
      await deleteDoc(doc(db, 'product_internal_costs', docId));
    },
  };
}
