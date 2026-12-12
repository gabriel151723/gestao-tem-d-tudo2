import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Order } from './erpLogic';
import {
  MAX_BID_ITEMS,
  toFirestorePublicBidPayload,
  validatePublicBidDraft,
  type PublicBidItem,
} from './biddingModule';
import { MAX_CANONICAL_ITEMS } from './canonicalContract';
import type { ServiceOrderRecord } from './serviceOrderModule';
import {
  doesLinkedOrderMatch,
  findLinkedOrderById,
  planLinkedBidsSyncFromOrderStatus,
  planLinkedOrderTransitionFromBidStatus,
  planLinkedOrderTransitionFromServiceOrderStatus,
  planLinkedServiceOrdersSyncFromOrderStatus,
} from './crossModuleStatusSync';

const makeOrder = (overrides: Partial<Order> = {}): Order => ({
  id: 'COT-0100',
  canonicalId: 'COT-0100',
  protocol: '#COT-0100',
  customerName: 'PREFEITURA MUNICIPAL',
  customerPhone: '(67) 99999-1111',
  cityState: 'Campo Grande - MS',
  vehicleInfo: 'Licitação PE 012/2026',
  itemsCount: 1,
  items: [
    {
      lineId: 'l-1',
      sku: '000010',
      name: 'Mangueira Hidráulica R2AT',
      quantity: 2.5,
      unitPrice: 80,
    },
  ],
  status: 'Orçamento Respondido no WhatsApp',
  canonicalStatus: 'proposta_enviada_confirmada',
  createdAt: '2026-05-01T10:00:00.000Z',
  ...overrides,
});

const makeBid = (overrides: Partial<PublicBidItem> = {}): PublicBidItem => ({
  id: 'LIC-001',
  processNumber: 'PE 012/2026',
  modality: 'pregao_eletronico',
  status: 'em_entrega',
  objectSummary: 'Aquisição de mangueiras hidráulicas',
  agencyName: 'PREFEITURA MUNICIPAL',
  proposalValidityDays: 60,
  commitmentNumber: 'NE-2026-0099',
  linkedOrderId: '#COT-0100',
  items: [
    {
      id: 'b-1',
      itemNumber: '01',
      description: 'Mangueira Hidráulica R2AT',
      unit: 'MT',
      quantity: 2.5,
      referenceUnitPrice: 95,
      costUnitPrice: 40,
      bidUnitPrice: 80,
      itemType: 'part',
    },
  ],
  createdAt: '2026-05-01T08:00:00.000Z',
  updatedAt: '2026-05-01T08:00:00.000Z',
  ...overrides,
});

const makeOs = (
  overrides: Partial<ServiceOrderRecord> = {}
): ServiceOrderRecord => ({
  id: 'OS-0001',
  osNumber: 'OS-0001',
  status: 'em_execucao',
  customerName: 'TRANSPORTADORA CENTRO',
  vehicleModel: 'Volvo FH 540',
  reportedDefect: 'Vazamento na linha hidráulica',
  warrantyDays: 90,
  entryDate: '2026-05-01',
  linkedOrderId: 'COT-0100',
  items: [
    {
      id: 'os-1',
      itemType: 'service',
      description: 'Prensagem e troca de mangueira',
      quantity: 1,
      unitPrice: 200,
    },
  ],
  createdAt: '2026-05-01T08:00:00.000Z',
  updatedAt: '2026-05-01T08:00:00.000Z',
  ...overrides,
});

describe('Etapa 3 — Sincronização Bidirecional de Status e Licitações até 300 Itens', () => {
  it('faz correspondência tolerante de linkedOrderId com ou sem prefixo # e ord-from-', () => {
    const order = makeOrder();
    assert.equal(doesLinkedOrderMatch('#COT-0100', order), true);
    assert.equal(doesLinkedOrderMatch('cot-0100', order), true);
    assert.equal(doesLinkedOrderMatch('ord-from-COT-0100', order), true);
    assert.equal(doesLinkedOrderMatch('#COT-9999', order), false);
    assert.equal(findLinkedOrderById('COT-0100', [order])?.id, 'COT-0100');
  });

  it('sincroniza Pedido concluído/cancelado/reaberto para a Licitação vinculada sem rebaixar licitação já paga', () => {
    const order = makeOrder({ nfeNumber: '000412' });
    const bidEntrega = makeBid({ status: 'em_entrega' });
    const bidPaga = makeBid({
      id: 'LIC-002',
      processNumber: 'PE 013/2026',
      status: 'pago_concluido',
    });

    // Venda concluída avança licitação em entrega para faturado e sincroniza NF-e; não rebaixa licitação já paga
    const plansConcluded = planLinkedBidsSyncFromOrderStatus({
      order,
      targetOrderStatus: 'venda_concluida',
      previousOrderStatus: 'proposta_enviada_confirmada',
      bids: [bidEntrega, bidPaga],
      nowIso: '2026-05-02T12:00:00.000Z',
    });
    assert.equal(plansConcluded.length, 2);
    assert.equal(plansConcluded[0].nextStatus, 'faturado_aguardando_pagamento');
    assert.equal(plansConcluded[0].updatedBid.nfeNumber, '000412');
    // Licitação já paga mantém pago_concluido (só sincronizou nfeNumber ausente)
    assert.equal(plansConcluded[1].nextStatus, 'pago_concluido');

    // Cancelamento cancela licitação vinculada
    const plansCanceled = planLinkedBidsSyncFromOrderStatus({
      order,
      targetOrderStatus: 'cancelado',
      previousOrderStatus: 'venda_concluida',
      bids: [bidEntrega],
    });
    assert.equal(plansCanceled.length, 1);
    assert.equal(plansCanceled[0].nextStatus, 'cancelado');

    // Reabertura restaura licitação cancelada com NE para em_entrega
    const plansReopened = planLinkedBidsSyncFromOrderStatus({
      order,
      targetOrderStatus: 'em_analise',
      previousOrderStatus: 'cancelado',
      bids: [makeBid({ status: 'cancelado' })],
    });
    assert.equal(plansReopened.length, 1);
    assert.equal(plansReopened[0].nextStatus, 'em_entrega');
  });

  it('sincroniza Pedido concluído/cancelado/reaberto para a Ordem de Serviço vinculada', () => {
    const order = makeOrder();
    const os = makeOs({ status: 'pronta' });

    const concluded = planLinkedServiceOrdersSyncFromOrderStatus({
      order,
      targetOrderStatus: 'venda_concluida',
      previousOrderStatus: 'aguardando_cliente',
      serviceOrders: [os],
      nowIso: '2026-05-03T15:30:00.000Z',
    });
    assert.equal(concluded.length, 1);
    assert.equal(concluded[0].nextStatus, 'entregue');
    assert.equal(concluded[0].updatedServiceOrder.completedDate, '2026-05-03');

    const canceled = planLinkedServiceOrdersSyncFromOrderStatus({
      order,
      targetOrderStatus: 'cancelado',
      previousOrderStatus: 'venda_concluida',
      serviceOrders: [concluded[0].updatedServiceOrder],
    });
    assert.equal(canceled.length, 1);
    assert.equal(canceled[0].nextStatus, 'cancelada');

    const reopened = planLinkedServiceOrdersSyncFromOrderStatus({
      order,
      targetOrderStatus: 'em_analise',
      previousOrderStatus: 'cancelado',
      serviceOrders: [canceled[0].updatedServiceOrder],
    });
    assert.equal(reopened.length, 1);
    assert.equal(reopened[0].nextStatus, 'em_execucao');
  });

  it('sincroniza Licitação -> Pedido e garante idempotência (sem loops)', () => {
    const activeOrder = makeOrder({ canonicalStatus: 'proposta_enviada_confirmada' });
    const bid = makeBid();

    const toConclude = planLinkedOrderTransitionFromBidStatus({
      bid,
      nextBidStatus: 'faturado_aguardando_pagamento',
      orders: [activeOrder],
    });
    assert.ok(toConclude);
    assert.equal(toConclude.targetStatus, 'venda_concluida');
    assert.equal(toConclude.authorizedByAdmin, true);

    // Se pedido já está concluído, não dispara transição repetida
    const alreadyConcluded = makeOrder({
      status: 'Venda Concluída',
      canonicalStatus: 'venda_concluida',
    });
    assert.equal(
      planLinkedOrderTransitionFromBidStatus({
        bid,
        nextBidStatus: 'pago_concluido',
        orders: [alreadyConcluded],
      }),
      null
    );

    // Se licitação é cancelada, cancela o pedido (mesmo concluído, para estornar estoque)
    const toCancel = planLinkedOrderTransitionFromBidStatus({
      bid,
      nextBidStatus: 'cancelado',
      orders: [alreadyConcluded],
    });
    assert.ok(toCancel);
    assert.equal(toCancel.targetStatus, 'cancelado');
  });

  it('sincroniza Ordem de Serviço -> Pedido e evita loops quando já sincronizado', () => {
    const activeOrder = makeOrder({ canonicalStatus: 'em_analise' });
    const os = makeOs();

    const toConclude = planLinkedOrderTransitionFromServiceOrderStatus({
      serviceOrder: os,
      nextOsStatus: 'entregue',
      orders: [activeOrder],
    });
    assert.ok(toConclude);
    assert.equal(toConclude.targetStatus, 'venda_concluida');

    const canceledOrder = makeOrder({
      status: 'Cancelado',
      canonicalStatus: 'cancelado',
    });
    assert.equal(
      planLinkedOrderTransitionFromServiceOrderStatus({
        serviceOrder: os,
        nextOsStatus: 'cancelada',
        orders: [canceledOrder],
      }),
      null
    );

    const reopen = planLinkedOrderTransitionFromServiceOrderStatus({
      serviceOrder: os,
      nextOsStatus: 'em_execucao',
      orders: [canceledOrder],
    });
    assert.ok(reopen);
    assert.equal(reopen.targetStatus, 'em_analise');
  });

  it('permite licitações e pedidos canônicos com até 300 itens sem truncamento e rejeita acima de 300', () => {
    assert.equal(MAX_BID_ITEMS, 300);
    assert.equal(MAX_CANONICAL_ITEMS, 300);

    const items250 = Array.from({ length: 250 }, (_, idx) => ({
      id: `item-${idx + 1}`,
      itemNumber: String(idx + 1).padStart(3, '0'),
      description: `Peça Licitação #${idx + 1}`,
      unit: 'UN',
      quantity: 1.5,
      referenceUnitPrice: 120,
      costUnitPrice: 60,
      bidUnitPrice: 99.9,
      itemType: 'part' as const,
    }));

    const bid250 = makeBid({ items: items250 });
    const validationOk = validatePublicBidDraft(bid250);
    assert.equal(validationOk.valid, true);

    const payload = toFirestorePublicBidPayload(bid250);
    assert.equal(Array.isArray(payload.items), true);
    assert.equal((payload.items as unknown[]).length, 250);

    const items301 = [...items250, ...items250.slice(0, 51)];
    const validationTooMany = validatePublicBidDraft({
      ...bid250,
      items: items301,
    });
    assert.equal(validationTooMany.valid, false);
    assert.ok(validationTooMany.errors.items?.includes('300'));
  });
});
