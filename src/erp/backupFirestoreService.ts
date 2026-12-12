/**
 * Serviço Firestore para Backups Independentes do Dispositivo (`erp_backups`)
 *
 * - Grava snapshots imutáveis em `/erp_backups/{snapshotId}`
 * - Lista snapshots usando filtro compatível com `firestore.rules` (`schemaVersion >= 1`)
 * - Executa poda automática da retenção de 14 dias
 * - Fornece o adaptador real de restauração e rollback para `backupEngine.ts`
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
  type Firestore,
} from 'firebase/firestore';
import {
  BACKUP_RETENTION_DAYS,
  MAX_BACKUP_PAYLOAD_BYTES,
  computeExpiredBackupIds,
  stripUndefinedDeep,
  type BackupRestorePersistenceAdapter,
  type ErpCloudBackupDocument,
} from './backupEngine';

export const ERP_BACKUPS_COLLECTION = 'erp_backups';

/**
 * Grava um snapshot no Firestore (`erp_backups`) validando tamanho máximo (< 780 KB)
 * para garantir aderência ao limite de 1 MB por documento do Firestore.
 */
export async function persistCloudBackupSnapshot(
  db: Firestore,
  snapshot: ErpCloudBackupDocument
): Promise<void> {
  const sanitizedSnapshot = stripUndefinedDeep(snapshot);
  const serializedSize = new TextEncoder().encode(
    JSON.stringify(sanitizedSnapshot)
  ).length;
  if (serializedSize > MAX_BACKUP_PAYLOAD_BYTES) {
    throw new Error(
      `Snapshot excede o limite seguro por documento (${Math.round(serializedSize / 1024)} KB > ${Math.round(MAX_BACKUP_PAYLOAD_BYTES / 1024)} KB). Exporte o backup completo em arquivo .JSON.`
    );
  }
  await setDoc(
    doc(db, ERP_BACKUPS_COLLECTION, sanitizedSnapshot.id),
    sanitizedSnapshot
  );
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
 * Remove snapshots vencidos além da política de retenção de 14 dias.
 */
export async function pruneExpiredCloudBackups(
  db: Firestore,
  existingSnapshots?: ErpCloudBackupDocument[],
  nowMs: number = Date.now()
): Promise<{ prunedIds: string[]; failedIds: string[] }> {
  const list = existingSnapshots ?? (await listCloudBackupSnapshots(db));
  const expiredIds = computeExpiredBackupIds(list, nowMs, BACKUP_RETENTION_DAYS);

  const prunedIds: string[] = [];
  const failedIds: string[] = [];

  for (const id of expiredIds) {
    try {
      await deleteDoc(doc(db, ERP_BACKUPS_COLLECTION, id));
      prunedIds.push(id);
    } catch {
      failedIds.push(id);
    }
  }

  return { prunedIds, failedIds };
}

/**
 * Remove manualmente um snapshot específico do Firestore.
 */
export async function deleteCloudBackupSnapshot(
  db: Firestore,
  snapshotId: string
): Promise<void> {
  await deleteDoc(doc(db, ERP_BACKUPS_COLLECTION, snapshotId));
}

/**
 * Cria o adaptador real do Firestore usado pelo motor de restauração segura e rollback.
 */
export function createFirestoreBackupRestoreAdapter(
  db: Firestore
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
    async deleteProduct(docId: string): Promise<void> {
      await deleteDoc(doc(db, 'products', docId));
    },
    async deleteProductInternalCost(docId: string): Promise<void> {
      await deleteDoc(doc(db, 'product_internal_costs', docId));
    },
  };
}
