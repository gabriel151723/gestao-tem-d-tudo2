/**
 * Trilha de Auditoria Imutável no Firestore (`/audit_logs`) — Missão 03
 *
 * - Cada evento crítico é gravado em `/audit_logs/{logId}` com `actorUid`, `actorEmail`,
 *   `actorRole`, `createdAt: serverTimestamp()`, `operation`, `entity`, `recordId`,
 *   `previousValue`, `newValue` e `reason` (quando aplicável).
 * - As Firestore Security Rules permitem apenas `create` (vinculado a `request.auth.uid`
 *   e `request.time`) e `get/list` para `proprietario` e `gerente`, bloqueando
 *   definitivamente `update` e `delete` (`allow update, delete: if false;`).
 */

import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import type { EventCategory, SystemEvent } from './erpLogic';
import { isValidCanonicalErpRole, type ErpRole } from './rbac';

export const AUDIT_LOGS_COLLECTION = 'audit_logs';
export const MAX_AUDIT_VALUE_LENGTH = 2000;
export const MAX_AUDIT_REASON_LENGTH = 500;
export const MAX_AUDIT_DESCRIPTION_LENGTH = 1000;

export type AuditOperation =
  | 'price_change'
  | 'cost_change'
  | 'discount_applied'
  | 'stock_adjustment'
  | 'stock_deduction'
  | 'product_saved'
  | 'product_deleted'
  | 'quote_saved'
  | 'proposal_sent'
  | 'pdf_emitted'
  | 'order_status_changed'
  | 'order_deleted'
  | 'service_order_saved'
  | 'service_order_deleted'
  | 'financial_entry_saved'
  | 'financial_entry_settled'
  | 'financial_entry_deleted'
  | 'purchase_xml_imported'
  | 'bidding_saved'
  | 'backup_created'
  | 'backup_restored'
  | 'role_changed'
  | 'user_authorized'
  | 'user_revoked'
  | 'security_setting_updated'
  | 'system_event';

export interface AuditLogInput {
  id?: string;
  actorUid: string;
  actorEmail: string;
  actorRole: ErpRole;
  category: EventCategory;
  operation: AuditOperation | string;
  entity: string;
  recordId: string;
  action: string;
  description: string;
  previousValue?: unknown;
  newValue?: unknown;
  reason?: string;
  reference?: string;
  delta?: string;
  createdAtClientIso?: string;
}

export interface ImmutableAuditLogRecord {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: ErpRole;
  createdAtClientIso: string;
  createdAtServerIso?: string;
  category: EventCategory;
  operation: string;
  entity: string;
  recordId: string;
  action: string;
  description: string;
  previousValue?: string;
  newValue?: string;
  reason?: string;
  reference?: string;
  delta?: string;
}

export function serializeAuditValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  let raw: string;
  if (typeof value === 'string') {
    raw = value.trim();
  } else if (typeof value === 'number' || typeof value === 'boolean') {
    raw = String(value);
  } else {
    try {
      raw = JSON.stringify(value);
    } catch {
      raw = String(value);
    }
  }
  if (!raw) return undefined;
  return raw.length > MAX_AUDIT_VALUE_LENGTH
    ? `${raw.slice(0, MAX_AUDIT_VALUE_LENGTH - 3)}...`
    : raw;
}

export function generateAuditLogId(nowMs = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `AUD-${nowMs}-${rand}`;
}

export function buildImmutableAuditLogPayload(
  input: AuditLogInput,
  nowIso = () => new Date().toISOString()
): ImmutableAuditLogRecord {
  const id = (input.id || generateAuditLogId()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const actorUid = String(input.actorUid || '').trim().slice(0, 128);
  const actorEmail = String(input.actorEmail || '').trim().toLowerCase().slice(0, 180);
  const actorRole: ErpRole = isValidCanonicalErpRole(input.actorRole)
    ? input.actorRole
    : 'vendedor';

  const operation = String(input.operation || 'system_event')
    .trim()
    .slice(0, 80);
  const entity = String(input.entity || 'system').trim().slice(0, 80);
  const recordId = String(input.recordId || 'global').trim().slice(0, 140);
  const action = String(input.action || operation).trim().slice(0, 180);
  const description = String(input.description || action)
    .trim()
    .slice(0, MAX_AUDIT_DESCRIPTION_LENGTH);

  const previousValue = serializeAuditValue(input.previousValue);
  const newValue = serializeAuditValue(input.newValue);
  const reason =
    typeof input.reason === 'string' && input.reason.trim().length > 0
      ? input.reason.trim().slice(0, MAX_AUDIT_REASON_LENGTH)
      : undefined;
  const reference =
    typeof input.reference === 'string' && input.reference.trim().length > 0
      ? input.reference.trim().slice(0, 120)
      : undefined;
  const delta =
    typeof input.delta === 'string' && input.delta.trim().length > 0
      ? input.delta.trim().slice(0, 200)
      : undefined;

  return {
    id,
    actorUid,
    actorEmail,
    actorRole,
    createdAtClientIso: input.createdAtClientIso || nowIso(),
    category: input.category,
    operation,
    entity,
    recordId,
    action,
    description,
    ...(previousValue !== undefined ? { previousValue } : {}),
    ...(newValue !== undefined ? { newValue } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(reference !== undefined ? { reference } : {}),
    ...(delta !== undefined ? { delta } : {}),
  };
}

/**
 * Validação local espelhando estritamente `isValidAuditLog()` em `firestore.rules`.
 * Bloqueia falsificação de autoria (`actorUid !== authUid`) e campos inválidos.
 */
export function validateAuditLogPayload(
  payload: ImmutableAuditLogRecord,
  authenticatedUid: string
): { valid: boolean; error?: string } {
  if (!payload.id || !/^[a-zA-Z0-9_-]{1,128}$/.test(payload.id)) {
    return { valid: false, error: 'ID do registro de auditoria inválido.' };
  }
  if (!payload.actorUid || payload.actorUid !== authenticatedUid) {
    return {
      valid: false,
      error: 'Falsificação de autoria bloqueada: actorUid deve corresponder ao usuário autenticado.',
    };
  }
  if (!payload.actorEmail || !payload.actorEmail.includes('@')) {
    return { valid: false, error: 'actorEmail obrigatório no log de auditoria.' };
  }
  if (!isValidCanonicalErpRole(payload.actorRole)) {
    return { valid: false, error: 'actorRole inválido no log de auditoria.' };
  }
  if (!payload.operation || payload.operation.length > 80) {
    return { valid: false, error: 'operation obrigatório (1..80 caracteres).' };
  }
  if (!payload.entity || payload.entity.length > 80) {
    return { valid: false, error: 'entity obrigatório (1..80 caracteres).' };
  }
  if (!payload.recordId || payload.recordId.length > 140) {
    return { valid: false, error: 'recordId obrigatório (1..140 caracteres).' };
  }
  if (!payload.action || payload.action.length > 180) {
    return { valid: false, error: 'action obrigatório (1..180 caracteres).' };
  }
  if (!payload.description || payload.description.length > MAX_AUDIT_DESCRIPTION_LENGTH) {
    return { valid: false, error: 'description obrigatório (1..1000 caracteres).' };
  }
  if (
    payload.previousValue !== undefined &&
    payload.previousValue.length > MAX_AUDIT_VALUE_LENGTH
  ) {
    return { valid: false, error: 'previousValue excede o limite permitido.' };
  }
  if (
    payload.newValue !== undefined &&
    payload.newValue.length > MAX_AUDIT_VALUE_LENGTH
  ) {
    return { valid: false, error: 'newValue excede o limite permitido.' };
  }
  if (payload.reason !== undefined && payload.reason.length > MAX_AUDIT_REASON_LENGTH) {
    return { valid: false, error: 'reason excede o limite permitido.' };
  }
  return { valid: true };
}

/**
 * Grava um evento imutável em `/audit_logs/{logId}` usando `serverTimestamp()`.
 * Nunca sobrescreve nem exclui registros existentes.
 */
export async function writeImmutableAuditLog(
  db: Firestore,
  input: AuditLogInput
): Promise<ImmutableAuditLogRecord> {
  const payload = buildImmutableAuditLogPayload(input);
  const validation = validateAuditLogPayload(payload, input.actorUid);
  if (!validation.valid) {
    throw new Error(validation.error || 'Payload de auditoria inválido.');
  }

  const firestoreDoc: Record<string, unknown> = {
    id: payload.id,
    actorUid: payload.actorUid,
    actorEmail: payload.actorEmail,
    actorRole: payload.actorRole,
    createdAt: serverTimestamp(),
    createdAtClientIso: payload.createdAtClientIso,
    category: payload.category,
    operation: payload.operation,
    entity: payload.entity,
    recordId: payload.recordId,
    action: payload.action,
    description: payload.description,
    ...(payload.previousValue !== undefined
      ? { previousValue: payload.previousValue }
      : {}),
    ...(payload.newValue !== undefined ? { newValue: payload.newValue } : {}),
    ...(payload.reason !== undefined ? { reason: payload.reason } : {}),
    ...(payload.reference !== undefined ? { reference: payload.reference } : {}),
    ...(payload.delta !== undefined ? { delta: payload.delta } : {}),
  };

  await setDoc(doc(db, AUDIT_LOGS_COLLECTION, payload.id), firestoreDoc);
  return payload;
}

function extractIsoFromFirestoreTimestamp(raw: unknown, fallbackIso: string): string {
  if (
    raw &&
    typeof raw === 'object' &&
    'toDate' in raw &&
    typeof (raw as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      return ((raw as { toDate: () => Date }).toDate()).toISOString();
    } catch {
      return fallbackIso;
    }
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim();
  }
  return fallbackIso;
}

export function normalizeFirestoreAuditLog(
  docId: string,
  raw: Record<string, unknown>
): ImmutableAuditLogRecord {
  const fallbackIso =
    typeof raw.createdAtClientIso === 'string' && raw.createdAtClientIso
      ? raw.createdAtClientIso
      : new Date().toISOString();
  const createdAtServerIso = extractIsoFromFirestoreTimestamp(
    raw.createdAt,
    fallbackIso
  );
  const rawCategory = String(raw.category || 'Sistema');
  const category: EventCategory =
    rawCategory === 'Estoque' ||
    rawCategory === 'Produtos' ||
    rawCategory === 'Orçamentos' ||
    rawCategory === 'Sistema'
      ? rawCategory
      : 'Sistema';

  return {
    id: String(raw.id || docId),
    actorUid: String(raw.actorUid || ''),
    actorEmail: String(raw.actorEmail || ''),
    actorRole: isValidCanonicalErpRole(raw.actorRole) ? raw.actorRole : 'gerente',
    createdAtClientIso: fallbackIso,
    createdAtServerIso,
    category,
    operation: String(raw.operation || 'system_event'),
    entity: String(raw.entity || 'system'),
    recordId: String(raw.recordId || ''),
    action: String(raw.action || raw.operation || 'Evento do Sistema'),
    description: String(raw.description || ''),
    ...(typeof raw.previousValue === 'string'
      ? { previousValue: raw.previousValue }
      : {}),
    ...(typeof raw.newValue === 'string' ? { newValue: raw.newValue } : {}),
    ...(typeof raw.reason === 'string' ? { reason: raw.reason } : {}),
    ...(typeof raw.reference === 'string' ? { reference: raw.reference } : {}),
    ...(typeof raw.delta === 'string' ? { delta: raw.delta } : {}),
  };
}

export function auditLogRecordToSystemEvent(
  record: ImmutableAuditLogRecord
): SystemEvent & {
  actorUid?: string;
  actorEmail?: string;
  actorRole?: ErpRole;
  entity?: string;
  recordId?: string;
  operation?: string;
  previousValue?: string;
  newValue?: string;
  reason?: string;
  immutableCloud?: boolean;
} {
  const iso = record.createdAtServerIso || record.createdAtClientIso;
  let timestampLabel = iso;
  try {
    const dt = new Date(iso);
    if (!Number.isNaN(dt.getTime())) {
      timestampLabel = dt.toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    }
  } catch {
    // Keep ISO
  }

  return {
    id: record.id,
    timestamp: timestampLabel,
    category: record.category,
    action: record.action,
    description: record.description,
    reference: record.reference || record.recordId || undefined,
    delta: record.delta,
    actorUid: record.actorUid,
    actorEmail: record.actorEmail,
    actorRole: record.actorRole,
    entity: record.entity,
    recordId: record.recordId,
    operation: record.operation,
    previousValue: record.previousValue,
    newValue: record.newValue,
    reason: record.reason,
    immutableCloud: true,
  };
}

export function subscribeImmutableAuditLogs(
  db: Firestore,
  onData: (records: ImmutableAuditLogRecord[]) => void,
  onError?: (error: unknown) => void,
  maxItems = 500
): Unsubscribe {
  const q = query(
    collection(db, AUDIT_LOGS_COLLECTION),
    orderBy('createdAt', 'desc'),
    limit(Math.max(1, Math.min(500, Math.floor(maxItems))))
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const records = snapshot.docs.map((d) =>
        normalizeFirestoreAuditLog(d.id, d.data() as Record<string, unknown>)
      );
      onData(records);
    },
    (error) => {
      onError?.(error);
    }
  );
}
