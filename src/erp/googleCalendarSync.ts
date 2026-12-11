/**
 * Motor de Sincronização de Licitações, Empenhos e Certidões com o Google Agenda (Calendar API v3).
 *
 * - Usa exclusivamente o token OAuth em memória fornecido pelo Firebase Auth (client-side).
 * - Identifica eventos gerenciados pelo ERP via `extendedProperties.private` (`erpSource` + `erpEventKey`)
 *   para sincronização idempotente sem duplicar eventos na agenda do usuário.
 * - Gera lembretes pop-up calibrados para cada prazo (pregão, entrega de empenho, fim de contrato/ARP, certidões).
 */

import {
  BID_MODALITY_LABELS,
  BID_STATUS_LABELS,
  calculateBidFinancials,
  isTerminalBidStatus,
  type CompanyCertificateItem,
  type PublicBidItem,
} from './biddingModule';
import { formatCurrencyBRL } from './erpLogic';

export const ERP_CALENDAR_SOURCE_TAG = 'tem-de-tudo-erp';
export const DEFAULT_ERP_TIMEZONE = 'America/Cuiaba';
export const GOOGLE_CALENDAR_API_BASE =
  'https://www.googleapis.com/calendar/v3/calendars/primary/events';

export type BiddingCalendarEventKind =
  | 'bid_session'
  | 'bid_delivery'
  | 'bid_contract'
  | 'certificate_expiry';

export const CALENDAR_KIND_LABELS: Record<BiddingCalendarEventKind, string> = {
  bid_session: 'Sessão de Pregão',
  bid_delivery: 'Entrega de Empenho',
  bid_contract: 'Vencimento Contrato/ARP',
  certificate_expiry: 'Vencimento de Certidão',
};

export interface CalendarReminderOverride {
  method: 'popup' | 'email';
  minutes: number;
}

export interface DesiredCalendarDeadline {
  erpEventKey: string;
  kind: BiddingCalendarEventKind;
  sourceId: string;
  date: string; // YYYY-MM-DD
  timeHHMM?: string; // HH:MM se a sessão possuir horário definido
  summary: string;
  description: string;
  location?: string;
  colorId: string;
  reminders: CalendarReminderOverride[];
  reminderLabel: string;
  fingerprint: string;
}

export interface SyncedGoogleCalendarEvent {
  id: string;
  erpEventKey: string;
  erpKind?: string;
  erpFingerprint?: string;
  summary: string;
  description?: string;
  startDate: string; // YYYY-MM-DD
  htmlLink?: string;
  updated?: string;
  status?: string;
}

export type CalendarSyncOperation = 'create' | 'update' | 'up_to_date';

export interface CalendarSyncPlanItem {
  desired: DesiredCalendarDeadline;
  existingEvent?: SyncedGoogleCalendarEvent;
  operation: CalendarSyncOperation;
}

export interface CalendarSyncPlan {
  items: CalendarSyncPlanItem[];
  orphanedEvents: SyncedGoogleCalendarEvent[];
  toCreateCount: number;
  toUpdateCount: number;
  upToDateCount: number;
}

export class GoogleCalendarAuthError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 401) {
    super(message);
    this.name = 'GoogleCalendarAuthError';
    this.statusCode = statusCode;
  }
}

// ============================================================================
// UTILITÁRIOS DE DATA & FINGERPRINT
// ============================================================================

export function parseIsoDateParts(
  raw?: string
): { date: string; timeHHMM?: string } | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const match = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2}))?/
  );
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000) {
    return null;
  }
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  const timeHHMM =
    match[4] && match[5] ? `${match[4]}:${match[5]}` : undefined;
  return { date, ...(timeHHMM ? { timeHHMM } : {}) };
}

export function addOneIsoDay(isoDate: string): string {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) return isoDate;
  const [y, m, d] = parts.date.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  const yyyy = String(dt.getUTCFullYear());
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function addOneHourToHHMM(timeHHMM: string): {
  endDateOffset: number;
  endTimeHHMM: string;
} {
  const [hStr, mStr] = timeHHMM.split(':');
  const h = Number.parseInt(hStr, 10) || 8;
  const m = Number.parseInt(mStr, 10) || 0;
  const nextH = h + 1;
  if (nextH >= 24) {
    return {
      endDateOffset: 1,
      endTimeHHMM: `${String(nextH - 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    };
  }
  return {
    endDateOffset: 0,
    endTimeHHMM: `${String(nextH).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
  };
}

function computeSimpleFingerprint(parts: string[]): string {
  const raw = parts.join('|');
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

// ============================================================================
// CONSTRUTOR DE PRAZOS A PARTIR DO ERP (LICITAÇÕES + CERTIDÕES)
// ============================================================================

export function buildDesiredCalendarDeadlines(
  bids: ReadonlyArray<PublicBidItem>,
  certificates: ReadonlyArray<CompanyCertificateItem>
): DesiredCalendarDeadline[] {
  const results: DesiredCalendarDeadline[] = [];

  for (const bid of bids) {
    if (isTerminalBidStatus(bid.status)) continue;

    const financials = calculateBidFinancials(bid.items);
    const modalityLabel = BID_MODALITY_LABELS[bid.modality] || bid.modality;
    const statusLabel = BID_STATUS_LABELS[bid.status] || bid.status;
    const location = bid.agencyCityState || bid.uasgOrPortal || undefined;

    const baseDetails = [
      `Processo: ${bid.processNumber} (${modalityLabel})`,
      `Órgão: ${bid.agencyName}${bid.agencyCnpj ? ` · CNPJ ${bid.agencyCnpj}` : ''}`,
      bid.uasgOrPortal ? `Portal / UASG: ${bid.uasgOrPortal}` : '',
      `Status no ERP: ${statusLabel}`,
      `Objeto: ${bid.objectSummary}`,
      financials.offeredTotal > 0
        ? `Valor da Proposta: ${formatCurrencyBRL(financials.offeredTotal)}`
        : '',
      bid.commitmentNumber ? `Empenho (NE): ${bid.commitmentNumber}` : '',
      bid.contractNumber ? `Contrato/ARP: ${bid.contractNumber}` : '',
      '— Sincronizado pelo ERP Tem de Tudo Auto Peças',
    ]
      .filter(Boolean)
      .join('\n');

    // 1. Sessão de Pregão / Disputa
    const sessionParsed = parseIsoDateParts(bid.sessionDate);
    if (sessionParsed) {
      const summary = `[Pregão] ${bid.processNumber} — ${bid.agencyName}`.slice(
        0,
        180
      );
      const timeHHMM = sessionParsed.timeHHMM || '08:30';
      const erpEventKey = `bid-session:${bid.id}`;
      const fingerprint = computeSimpleFingerprint([
        erpEventKey,
        sessionParsed.date,
        timeHHMM,
        summary,
        baseDetails,
      ]);

      results.push({
        erpEventKey,
        kind: 'bid_session',
        sourceId: bid.id,
        date: sessionParsed.date,
        timeHHMM,
        summary,
        description: baseDetails,
        ...(location ? { location } : {}),
        colorId: '6', // Laranja / Tangerina
        reminders: [
          { method: 'popup', minutes: 1440 }, // 24h antes
          { method: 'popup', minutes: 120 }, // 2h antes
          { method: 'popup', minutes: 30 }, // 30 min antes
        ],
        reminderLabel: '24h · 2h · 30min antes',
        fingerprint,
      });
    }

    // 2. Prazo de Entrega de Empenho
    const deliveryParsed = parseIsoDateParts(bid.deliveryDeadlineDate);
    if (deliveryParsed) {
      const neTag = bid.commitmentNumber ? ` (NE ${bid.commitmentNumber})` : '';
      const summary =
        `[Entrega Empenho] ${bid.processNumber}${neTag} — ${bid.agencyName}`.slice(
          0,
          180
        );
      const erpEventKey = `bid-delivery:${bid.id}`;
      const fingerprint = computeSimpleFingerprint([
        erpEventKey,
        deliveryParsed.date,
        summary,
        baseDetails,
      ]);

      results.push({
        erpEventKey,
        kind: 'bid_delivery',
        sourceId: bid.id,
        date: deliveryParsed.date,
        summary,
        description: baseDetails,
        ...(location ? { location } : {}),
        colorId: '11', // Vermelho / Urgente
        reminders: [
          { method: 'popup', minutes: 4320 }, // 3 dias antes
          { method: 'popup', minutes: 1440 }, // 1 dia antes
        ],
        reminderLabel: '3 dias · 1 dia antes',
        fingerprint,
      });
    }

    // 3. Vencimento de Contrato / ARP
    const contractParsed = parseIsoDateParts(bid.contractEndDate);
    if (contractParsed) {
      const contractTag = bid.contractNumber
        ? ` (${bid.contractNumber})`
        : '';
      const summary =
        `[Fim Contrato/ARP] ${bid.processNumber}${contractTag} — ${bid.agencyName}`.slice(
          0,
          180
        );
      const erpEventKey = `bid-contract:${bid.id}`;
      const fingerprint = computeSimpleFingerprint([
        erpEventKey,
        contractParsed.date,
        summary,
        baseDetails,
      ]);

      results.push({
        erpEventKey,
        kind: 'bid_contract',
        sourceId: bid.id,
        date: contractParsed.date,
        summary,
        description: baseDetails,
        ...(location ? { location } : {}),
        colorId: '5', // Amarelo / Atenção
        reminders: [
          { method: 'popup', minutes: 21600 }, // 15 dias antes
          { method: 'popup', minutes: 4320 }, // 3 dias antes
        ],
        reminderLabel: '15 dias · 3 dias antes',
        fingerprint,
      });
    }
  }

  // 4. Vencimentos de Certidões Negativas (CNDs ativas)
  for (const cert of certificates) {
    if (!cert.active) continue;
    const expiryParsed = parseIsoDateParts(cert.expiryDate);
    if (!expiryParsed) continue;

    const summary = `[Vencimento CND] ${cert.name} (${cert.issuer})`.slice(
      0,
      180
    );
    const description = [
      `Certidão: ${cert.name}`,
      `Órgão Emissor: ${cert.issuer}`,
      cert.certificateNumber ? `Número / Protocolo: ${cert.certificateNumber}` : '',
      cert.portalUrl ? `Portal para renovação: ${cert.portalUrl}` : '',
      cert.notes ? `Observações: ${cert.notes}` : '',
      '— Sincronizado pelo ERP Tem de Tudo Auto Peças',
    ]
      .filter(Boolean)
      .join('\n');

    const erpEventKey = `cert-expiry:${cert.id}`;
    const fingerprint = computeSimpleFingerprint([
      erpEventKey,
      expiryParsed.date,
      summary,
      description,
    ]);

    results.push({
      erpEventKey,
      kind: 'certificate_expiry',
      sourceId: cert.id,
      date: expiryParsed.date,
      summary,
      description,
      colorId: '11', // Vermelho / Alerta fiscal
      reminders: [
        { method: 'popup', minutes: 21600 }, // 15 dias antes
        { method: 'popup', minutes: 7200 }, // 5 dias antes
        { method: 'popup', minutes: 1440 }, // 1 dia antes
      ],
      reminderLabel: '15 dias · 5 dias · 1 dia antes',
      fingerprint,
    });
  }

  return results.sort((a, b) => a.date.localeCompare(b.date));
}

// ============================================================================
// CONVERSÃO PARA RECURSO GOOGLE CALENDAR API v3 & PLANO DE SINCRONIZAÇÃO
// ============================================================================

export function buildGoogleCalendarEventResource(
  desired: DesiredCalendarDeadline,
  timeZone = DEFAULT_ERP_TIMEZONE
): Record<string, unknown> {
  let start: Record<string, string>;
  let end: Record<string, string>;

  if (desired.timeHHMM) {
    const endCalc = addOneHourToHHMM(desired.timeHHMM);
    const endDate =
      endCalc.endDateOffset > 0 ? addOneIsoDay(desired.date) : desired.date;
    start = {
      dateTime: `${desired.date}T${desired.timeHHMM}:00`,
      timeZone,
    };
    end = {
      dateTime: `${endDate}T${endCalc.endTimeHHMM}:00`,
      timeZone,
    };
  } else {
    start = { date: desired.date };
    end = { date: addOneIsoDay(desired.date) };
  }

  return {
    summary: desired.summary,
    description: desired.description,
    ...(desired.location ? { location: desired.location } : {}),
    colorId: desired.colorId,
    start,
    end,
    reminders: {
      useDefault: false,
      overrides: desired.reminders,
    },
    extendedProperties: {
      private: {
        erpSource: ERP_CALENDAR_SOURCE_TAG,
        erpEventKey: desired.erpEventKey,
        erpKind: desired.kind,
        erpFingerprint: desired.fingerprint,
      },
    },
  };
}

export function computeCalendarSyncPlan(
  desiredList: ReadonlyArray<DesiredCalendarDeadline>,
  existingEvents: ReadonlyArray<SyncedGoogleCalendarEvent>
): CalendarSyncPlan {
  const existingByKey = new Map<string, SyncedGoogleCalendarEvent>();
  for (const ev of existingEvents) {
    if (ev.erpEventKey) {
      existingByKey.set(ev.erpEventKey, ev);
    }
  }

  const desiredKeySet = new Set(desiredList.map((d) => d.erpEventKey));
  const items: CalendarSyncPlanItem[] = [];
  let toCreateCount = 0;
  let toUpdateCount = 0;
  let upToDateCount = 0;

  for (const desired of desiredList) {
    const existingEvent = existingByKey.get(desired.erpEventKey);
    if (!existingEvent) {
      toCreateCount += 1;
      items.push({ desired, operation: 'create' });
    } else if (
      existingEvent.erpFingerprint !== desired.fingerprint ||
      existingEvent.startDate !== desired.date ||
      existingEvent.summary !== desired.summary
    ) {
      toUpdateCount += 1;
      items.push({ desired, existingEvent, operation: 'update' });
    } else {
      upToDateCount += 1;
      items.push({ desired, existingEvent, operation: 'up_to_date' });
    }
  }

  const orphanedEvents = existingEvents
    .filter((ev) => ev.erpEventKey && !desiredKeySet.has(ev.erpEventKey))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  return {
    items,
    orphanedEvents,
    toCreateCount,
    toUpdateCount,
    upToDateCount,
  };
}

// ============================================================================
// CLIENTE REST GOOGLE CALENDAR API v3 (CLIENT-SIDE BEARER TOKEN)
// ============================================================================

function normalizeGoogleCalendarApiItem(
  raw: Record<string, unknown>
): SyncedGoogleCalendarEvent | null {
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!id || raw.status === 'cancelled') return null;

  const ext = raw.extendedProperties as
    | { private?: Record<string, unknown> }
    | undefined;
  const priv = ext?.private || {};
  const erpEventKey =
    typeof priv.erpEventKey === 'string' ? priv.erpEventKey : '';

  const startObj = raw.start as
    | { date?: string; dateTime?: string }
    | undefined;
  const startRaw = startObj?.date || startObj?.dateTime || '';
  const startParsed = parseIsoDateParts(startRaw);

  return {
    id,
    erpEventKey,
    ...(typeof priv.erpKind === 'string' ? { erpKind: priv.erpKind } : {}),
    ...(typeof priv.erpFingerprint === 'string'
      ? { erpFingerprint: priv.erpFingerprint }
      : {}),
    summary: typeof raw.summary === 'string' ? raw.summary : '(Sem título)',
    ...(typeof raw.description === 'string'
      ? { description: raw.description }
      : {}),
    startDate: startParsed?.date || startRaw.slice(0, 10) || '',
    ...(typeof raw.htmlLink === 'string' ? { htmlLink: raw.htmlLink } : {}),
    ...(typeof raw.updated === 'string' ? { updated: raw.updated } : {}),
    ...(typeof raw.status === 'string' ? { status: raw.status } : {}),
  };
}

async function handleCalendarApiError(res: Response): Promise<never> {
  let detail = `Erro HTTP ${res.status} ao comunicar com o Google Agenda.`;
  try {
    const body = (await res.json()) as {
      error?: { message?: string; status?: string };
    };
    if (body?.error?.message) {
      detail = body.error.message;
    }
  } catch {
    // Ignore non-JSON error body
  }

  if (res.status === 401 || res.status === 403) {
    throw new GoogleCalendarAuthError(
      'Sessão do Google Agenda expirada ou sem permissão de eventos. Clique em "Conectar Google Agenda" para renovar o acesso.',
      res.status
    );
  }

  throw new Error(`Google Agenda: ${detail}`);
}

export async function listSyncedErpCalendarEvents(
  accessToken: string
): Promise<SyncedGoogleCalendarEvent[]> {
  const params = new URLSearchParams({
    privateExtendedProperty: `erpSource=${ERP_CALENDAR_SOURCE_TAG}`,
    maxResults: '250',
    showDeleted: 'false',
  });

  const res = await fetch(`${GOOGLE_CALENDAR_API_BASE}?${params.toString()}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    await handleCalendarApiError(res);
  }

  const data = (await res.json()) as { items?: Record<string, unknown>[] };
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const normalized: SyncedGoogleCalendarEvent[] = [];
  for (const item of rawItems) {
    const parsed = normalizeGoogleCalendarApiItem(item);
    if (parsed) normalized.push(parsed);
  }
  return normalized;
}

export async function upsertGoogleCalendarEvent(
  accessToken: string,
  planItem: CalendarSyncPlanItem
): Promise<SyncedGoogleCalendarEvent> {
  const body = buildGoogleCalendarEventResource(planItem.desired);
  const isUpdate =
    planItem.operation === 'update' && Boolean(planItem.existingEvent?.id);
  const url = isUpdate
    ? `${GOOGLE_CALENDAR_API_BASE}/${encodeURIComponent(planItem.existingEvent!.id)}`
    : GOOGLE_CALENDAR_API_BASE;

  const res = await fetch(url, {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    await handleCalendarApiError(res);
  }

  const raw = (await res.json()) as Record<string, unknown>;
  const normalized = normalizeGoogleCalendarApiItem(raw);
  if (!normalized) {
    throw new Error('O Google Agenda retornou um evento vazio após salvar.');
  }
  return normalized;
}

export async function deleteGoogleCalendarEvent(
  accessToken: string,
  eventId: string
): Promise<void> {
  const res = await fetch(
    `${GOOGLE_CALENDAR_API_BASE}/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  // 404 ou 410 significa que o evento já foi apagado no Google Agenda
  if (res.status === 404 || res.status === 410 || res.status === 204 || res.ok) {
    return;
  }

  await handleCalendarApiError(res);
}
