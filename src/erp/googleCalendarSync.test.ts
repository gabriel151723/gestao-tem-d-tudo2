import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  CompanyCertificateItem,
  PublicBidItem,
} from './biddingModule';
import {
  DEFAULT_ERP_TIMEZONE,
  ERP_CALENDAR_SOURCE_TAG,
  addOneIsoDay,
  buildDesiredCalendarDeadlines,
  buildGoogleCalendarEventResource,
  computeCalendarSyncPlan,
  parseIsoDateParts,
  type SyncedGoogleCalendarEvent,
} from './googleCalendarSync';

function makeBid(overrides: Partial<PublicBidItem> = {}): PublicBidItem {
  return {
    id: 'bid-1',
    processNumber: 'PE 045/2026',
    modality: 'pregao_eletronico',
    status: 'empenhado',
    uasgOrPortal: 'Compras.gov.br · UASG 989001',
    objectSummary: 'Fornecimento de filtros, lubrificantes e pastilhas para frota municipal',
    agencyName: 'Prefeitura Municipal de Sinop',
    agencyCnpj: '15.024.003/0001-32',
    agencyCityState: 'Sinop - MT',
    sessionDate: '2026-06-15T09:00',
    deliveryDeadlineDate: '2026-06-25',
    contractNumber: 'ARP 12/2026',
    contractEndDate: '2026-12-31',
    commitmentNumber: 'NE 2026/00891',
    proposalValidityDays: 60,
    items: [
      {
        id: 'line-1',
        itemNumber: '01',
        itemType: 'part',
        description: 'Filtro de Óleo Pesado',
        unit: 'UN',
        quantity: 20,
        referenceUnitPrice: 80,
        bidUnitPrice: 65,
        costUnitPrice: 42,
      },
    ],
    createdAt: '2026-06-01T10:00:00.000Z',
    updatedAt: '2026-06-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeCert(
  overrides: Partial<CompanyCertificateItem> = {}
): CompanyCertificateItem {
  return {
    id: 'cert-1',
    name: 'CND Federal / PGFN',
    issuer: 'Receita Federal do Brasil',
    certificateNumber: 'RFB-2026-9988',
    expiryDate: '2026-06-20',
    portalUrl: 'https://solucoes.receita.fazenda.gov.br/',
    active: true,
    createdAt: '2026-05-01T10:00:00.000Z',
    updatedAt: '2026-05-01T10:00:00.000Z',
    ...overrides,
  };
}

test('parseIsoDateParts extrai data e horário opcional e rejeita formatos inválidos', () => {
  assert.deepEqual(parseIsoDateParts('2026-06-15'), { date: '2026-06-15' });
  assert.deepEqual(parseIsoDateParts('2026-06-15T14:30:00-04:00'), {
    date: '2026-06-15',
    timeHHMM: '14:30',
  });
  assert.equal(parseIsoDateParts(''), null);
  assert.equal(parseIsoDateParts('15/06/2026'), null);
  assert.equal(parseIsoDateParts('2026-13-01'), null);
});

test('addOneIsoDay avança corretamente viradas de mês, ano e ano bissexto', () => {
  assert.equal(addOneIsoDay('2026-06-15'), '2026-06-16');
  assert.equal(addOneIsoDay('2026-12-31'), '2027-01-01');
  assert.equal(addOneIsoDay('2028-02-28'), '2028-02-29');
  assert.equal(addOneIsoDay('2028-02-29'), '2028-03-01');
});

test('buildDesiredCalendarDeadlines ignora processos encerrados e certidões inativas, ordenando cronologicamente', () => {
  const activeBid = makeBid();
  const closedBid = makeBid({
    id: 'bid-closed',
    processNumber: 'PE 010/2026',
    status: 'pago_concluido',
    sessionDate: '2026-06-10',
  });
  const cancelledBid = makeBid({
    id: 'bid-cancel',
    processNumber: 'PE 011/2026',
    status: 'cancelado',
    sessionDate: '2026-06-11',
  });
  const activeCert = makeCert();
  const inactiveCert = makeCert({
    id: 'cert-inactive',
    name: 'CND Inativa',
    active: false,
    expiryDate: '2026-06-12',
  });

  const desired = buildDesiredCalendarDeadlines(
    [activeBid, closedBid, cancelledBid],
    [activeCert, inactiveCert]
  );

  assert.equal(desired.length, 4);
  assert.deepEqual(
    desired.map((d) => d.erpEventKey),
    [
      'bid-session:bid-1',
      'cert-expiry:cert-1',
      'bid-delivery:bid-1',
      'bid-contract:bid-1',
    ]
  );

  const session = desired[0];
  assert.equal(session.timeHHMM, '09:00');
  assert.equal(session.reminders.length, 3);
  assert.ok(session.summary.includes('PE 045/2026'));

  // Processo sem horário explícito usa 08:30 como horário padrão da sessão
  const bidWithoutTime = makeBid({
    id: 'bid-notime',
    sessionDate: '2026-07-01',
    deliveryDeadlineDate: undefined,
    contractEndDate: undefined,
  });
  const [sessionDefault] = buildDesiredCalendarDeadlines([bidWithoutTime], []);
  assert.equal(sessionDefault.timeHHMM, '08:30');
});

test('buildGoogleCalendarEventResource gera dateTime com fuso America/Cuiaba para sessões e all-day exclusivo para prazos', () => {
  const [session, cert, delivery] = buildDesiredCalendarDeadlines(
    [makeBid()],
    [makeCert()]
  );

  const sessionResource = buildGoogleCalendarEventResource(session);
  assert.deepEqual(sessionResource.start, {
    dateTime: '2026-06-15T09:00:00',
    timeZone: DEFAULT_ERP_TIMEZONE,
  });
  assert.deepEqual(sessionResource.end, {
    dateTime: '2026-06-15T10:00:00',
    timeZone: DEFAULT_ERP_TIMEZONE,
  });
  assert.deepEqual(sessionResource.extendedProperties, {
    private: {
      erpSource: ERP_CALENDAR_SOURCE_TAG,
      erpEventKey: 'bid-session:bid-1',
      erpKind: 'bid_session',
      erpFingerprint: session.fingerprint,
    },
  });

  const deliveryResource = buildGoogleCalendarEventResource(delivery);
  assert.deepEqual(deliveryResource.start, { date: '2026-06-25' });
  assert.deepEqual(deliveryResource.end, { date: '2026-06-26' });

  const certResource = buildGoogleCalendarEventResource(cert);
  assert.deepEqual(certResource.start, { date: '2026-06-20' });
  assert.deepEqual(certResource.end, { date: '2026-06-21' });
});

test('computeCalendarSyncPlan identifica create, update, up_to_date e orphanedEvents corretamente', () => {
  const desired = buildDesiredCalendarDeadlines([makeBid()], [makeCert()]);
  const [session, cert, delivery] = desired;

  const existing: SyncedGoogleCalendarEvent[] = [
    {
      id: 'gcal-ev-1',
      erpEventKey: session.erpEventKey,
      erpFingerprint: session.fingerprint,
      summary: session.summary,
      startDate: session.date,
    },
    {
      id: 'gcal-ev-2',
      erpEventKey: cert.erpEventKey,
      erpFingerprint: 'stale000',
      summary: cert.summary,
      startDate: '2026-06-18',
    },
    {
      id: 'gcal-ev-orphan',
      erpEventKey: 'bid-session:bid-old-closed',
      erpFingerprint: 'abcd1234',
      summary: '[Pregão] PE 001/2025 — Prefeitura Encerrada',
      startDate: '2026-05-01',
    },
  ];

  const plan = computeCalendarSyncPlan(desired, existing);

  assert.equal(plan.upToDateCount, 1);
  assert.equal(plan.toUpdateCount, 1);
  assert.equal(plan.toCreateCount, 2);
  assert.equal(plan.orphanedEvents.length, 1);
  assert.equal(plan.orphanedEvents[0].id, 'gcal-ev-orphan');

  const byKey = new Map(plan.items.map((item) => [item.desired.erpEventKey, item]));
  assert.equal(byKey.get(session.erpEventKey)?.operation, 'up_to_date');
  assert.equal(byKey.get(cert.erpEventKey)?.operation, 'update');
  assert.equal(byKey.get(delivery.erpEventKey)?.operation, 'create');
});
