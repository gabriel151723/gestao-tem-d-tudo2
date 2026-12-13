/**
 * Motor puro de sincronização bidirecional de status entre:
 * - Orçamentos / Pedidos (Order) ↔ Licitações & Empenhos (PublicBidItem)
 * - Orçamentos / Pedidos (Order) ↔ Ordens de Serviço da Oficina (ServiceOrderRecord)
 *
 * Princípios:
 * 1. Idempotência e proteção contra loops (nunca gera atualização quando o destino já está no status desejado).
 * 2. Preservação de estados finais mais avançados (ex.: nunca rebaixa Licitação 'pago_concluido' para 'faturado_aguardando_pagamento').
 * 3. Rastreabilidade clara com motivos descritivos para auditoria em `changeHistory` e `EventLog`.
 */

import {
  getEffectiveCanonicalStatus,
  isCanonicalActiveStatus,
  type CanonicalQuoteStatus,
  type Order,
} from './erpLogic';
import {
  BID_STATUS_LABELS,
  type BidStatus,
  type PublicBidItem,
} from './biddingModule';
import {
  SERVICE_ORDER_STATUS_LABELS,
  type ServiceOrderRecord,
  type ServiceOrderStatus,
} from './serviceOrderModule';

/**
 * Normaliza uma referência de pedido/protocolo para comparação tolerante a prefixo `#` e `ord-from-`.
 */
export function normalizeOrderLinkKey(value?: string | null): string {
  const raw = String(value || '').trim().toUpperCase();
  if (!raw) return '';
  return raw.replace(/^#/, '').replace(/^ORD-FROM-/, '');
}

/**
 * Retorna todas as chaves identificadoras de um pedido (protocol, canonicalId, solicitacaoId, id).
 */
export function collectOrderLinkKeys(order: Order): Set<string> {
  const keys = new Set<string>();
  const candidates = [
    order.protocol,
    order.canonicalId,
    order.solicitacaoId,
    order.id,
  ];
  for (const candidate of candidates) {
    const norm = normalizeOrderLinkKey(candidate);
    if (norm) keys.add(norm);
  }
  return keys;
}

/**
 * Verifica se um `linkedOrderId` salvo em uma Licitação ou OS aponta para o `Order` informado.
 */
export function doesLinkedOrderMatch(
  linkedOrderId: string | undefined | null,
  order: Order
): boolean {
  const normLink = normalizeOrderLinkKey(linkedOrderId);
  if (!normLink) return false;
  return collectOrderLinkKeys(order).has(normLink);
}

/**
 * Localiza o pedido vinculado a uma Licitação ou OS pelo campo `linkedOrderId`.
 */
export function findLinkedOrderById(
  linkedOrderId: string | undefined | null,
  orders: Order[]
): Order | null {
  const normLink = normalizeOrderLinkKey(linkedOrderId);
  if (!normLink) return null;
  return (
    orders.find((order) => collectOrderLinkKeys(order).has(normLink)) || null
  );
}

/**
 * Localiza todas as Licitações vinculadas a um determinado pedido.
 */
export function findLinkedBidsForOrder(
  order: Order,
  bids: PublicBidItem[]
): PublicBidItem[] {
  const keys = collectOrderLinkKeys(order);
  if (keys.size === 0) return [];
  return bids.filter((bid) => {
    const norm = normalizeOrderLinkKey(bid.linkedOrderId);
    return Boolean(norm && keys.has(norm));
  });
}

/**
 * Localiza todas as Ordens de Serviço (OS) vinculadas a um determinado pedido.
 */
export function findLinkedServiceOrdersForOrder(
  order: Order,
  serviceOrders: ServiceOrderRecord[]
): ServiceOrderRecord[] {
  const keys = collectOrderLinkKeys(order);
  if (keys.size === 0) return [];
  return serviceOrders.filter((os) => {
    const norm = normalizeOrderLinkKey(os.linkedOrderId);
    return Boolean(norm && keys.has(norm));
  });
}

export interface LinkedBidUpdatePlan {
  bid: PublicBidItem;
  previousStatus: BidStatus;
  nextStatus: BidStatus;
  updatedBid: PublicBidItem;
  reason: string;
}

export interface LinkedServiceOrderUpdatePlan {
  serviceOrder: ServiceOrderRecord;
  previousStatus: ServiceOrderStatus;
  nextStatus: ServiceOrderStatus;
  updatedServiceOrder: ServiceOrderRecord;
  reason: string;
}

export interface LinkedOrderTransitionPlan {
  order: Order;
  currentStatus: CanonicalQuoteStatus;
  targetStatus: CanonicalQuoteStatus;
  reason: string;
  authorizedByAdmin: boolean;
}

/**
 * Planeja atualizações em Licitações vinculadas quando o status de um Pedido muda.
 */
export function planLinkedBidsSyncFromOrderStatus(params: {
  order: Order;
  targetOrderStatus: CanonicalQuoteStatus;
  previousOrderStatus?: CanonicalQuoteStatus;
  bids: PublicBidItem[];
  nowIso?: string;
}): LinkedBidUpdatePlan[] {
  const { order, targetOrderStatus, previousOrderStatus, bids } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const linkedBids = findLinkedBidsForOrder(order, bids);
  if (linkedBids.length === 0) return [];

  const plans: LinkedBidUpdatePlan[] = [];
  const orderRef = order.protocol || order.canonicalId || order.id;

  for (const bid of linkedBids) {
    let nextStatus: BidStatus | null = null;
    let reason = '';
    const syncedNfe =
      !bid.nfeNumber && order.nfeNumber?.trim()
        ? order.nfeNumber.trim()
        : undefined;

    if (targetOrderStatus === 'venda_concluida') {
      if (
        bid.status !== 'faturado_aguardando_pagamento' &&
        bid.status !== 'pago_concluido'
      ) {
        nextStatus = 'faturado_aguardando_pagamento';
        reason = `Pedido ${orderRef} concluído — licitação avançada automaticamente para Faturado (Aguard. Pagamento).`;
      } else if (syncedNfe) {
        nextStatus = bid.status;
        reason = `NF-e ${syncedNfe} do pedido ${orderRef} sincronizada na licitação.`;
      }
    } else if (targetOrderStatus === 'cancelado') {
      if (
        bid.status !== 'cancelado' &&
        bid.status !== 'perdido_desclassificado'
      ) {
        nextStatus = 'cancelado';
        reason = `Pedido ${orderRef} cancelado — licitação vinculada marcada como Cancelada.`;
      }
    } else if (isCanonicalActiveStatus(targetOrderStatus)) {
      const wasTerminal =
        previousOrderStatus === 'cancelado' ||
        previousOrderStatus === 'venda_concluida';
      if (bid.status === 'cancelado') {
        nextStatus = bid.commitmentNumber?.trim()
          ? 'em_entrega'
          : bid.contractNumber?.trim()
            ? 'empenhado'
            : 'proposta_enviada';
        reason = `Pedido ${orderRef} reaberto — licitação restaurada para ${BID_STATUS_LABELS[nextStatus]}.`;
      } else if (
        wasTerminal &&
        bid.status === 'faturado_aguardando_pagamento'
      ) {
        nextStatus = 'em_entrega';
        reason = `Venda do pedido ${orderRef} reaberta — licitação retornada para Em Entrega / Execução.`;
      }
    }

    if (nextStatus !== null) {
      plans.push({
        bid,
        previousStatus: bid.status,
        nextStatus,
        updatedBid: {
          ...bid,
          status: nextStatus,
          ...(syncedNfe ? { nfeNumber: syncedNfe } : {}),
          updatedAt: nowIso,
        },
        reason,
      });
    }
  }

  return plans;
}

/**
 * Planeja atualizações em Ordens de Serviço (OS) vinculadas quando o status de um Pedido muda.
 */
export function planLinkedServiceOrdersSyncFromOrderStatus(params: {
  order: Order;
  targetOrderStatus: CanonicalQuoteStatus;
  previousOrderStatus?: CanonicalQuoteStatus;
  serviceOrders: ServiceOrderRecord[];
  nowIso?: string;
}): LinkedServiceOrderUpdatePlan[] {
  const { order, targetOrderStatus, previousOrderStatus, serviceOrders } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const linkedOsList = findLinkedServiceOrdersForOrder(order, serviceOrders);
  if (linkedOsList.length === 0) return [];

  const plans: LinkedServiceOrderUpdatePlan[] = [];
  const orderRef = order.protocol || order.canonicalId || order.id;

  for (const os of linkedOsList) {
    let nextStatus: ServiceOrderStatus | null = null;
    let reason = '';

    if (targetOrderStatus === 'venda_concluida') {
      if (os.status !== 'entregue' && os.status !== 'cancelada') {
        nextStatus = 'entregue';
        reason = `Pedido ${orderRef} concluído — ${os.osNumber} marcada automaticamente como Entregue / Concluída.`;
      }
    } else if (targetOrderStatus === 'cancelado') {
      if (os.status !== 'cancelada') {
        nextStatus = 'cancelada';
        reason = `Pedido ${orderRef} cancelado — ${os.osNumber} marcada automaticamente como Cancelada.`;
      }
    } else if (isCanonicalActiveStatus(targetOrderStatus)) {
      const wasTerminal =
        previousOrderStatus === 'cancelado' ||
        previousOrderStatus === 'venda_concluida';
      if (os.status === 'cancelada' || (wasTerminal && os.status === 'entregue')) {
        nextStatus = 'em_execucao';
        reason = `Pedido ${orderRef} reaberto — ${os.osNumber} retornada para Em Execução.`;
      }
    }

    if (nextStatus !== null) {
      const completedDateLocal = (() => {
        const parsed = new Date(nowIso);
        const dt = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
        return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      })();
      plans.push({
        serviceOrder: os,
        previousStatus: os.status,
        nextStatus,
        updatedServiceOrder: {
          ...os,
          status: nextStatus,
          ...(nextStatus === 'entregue' && !os.completedDate
            ? { completedDate: completedDateLocal }
            : {}),
          updatedAt: nowIso,
        },
        reason,
      });
    }
  }

  return plans;
}

/**
 * Planeja transição no Pedido vinculado quando o status de uma Licitação muda.
 */
export function planLinkedOrderTransitionFromBidStatus(params: {
  bid: PublicBidItem;
  nextBidStatus: BidStatus;
  orders: Order[];
}): LinkedOrderTransitionPlan | null {
  const { bid, nextBidStatus, orders } = params;
  if (!bid.linkedOrderId?.trim()) return null;

  const order = findLinkedOrderById(bid.linkedOrderId, orders);
  if (!order) return null;

  const currentStatus = getEffectiveCanonicalStatus(order);
  const bidRef = bid.processNumber || bid.id;
  const bidLabel = BID_STATUS_LABELS[nextBidStatus] || nextBidStatus;

  if (
    nextBidStatus === 'faturado_aguardando_pagamento' ||
    nextBidStatus === 'pago_concluido'
  ) {
    if (
      currentStatus !== 'venda_concluida' &&
      currentStatus !== 'cancelado'
    ) {
      return {
        order,
        currentStatus,
        targetStatus: 'venda_concluida',
        reason: `Sincronizado automaticamente com a Licitação ${bidRef} (${bidLabel}).`,
        authorizedByAdmin: true,
      };
    }
    return null;
  }

  if (
    nextBidStatus === 'cancelado' ||
    nextBidStatus === 'perdido_desclassificado'
  ) {
    if (currentStatus !== 'cancelado') {
      return {
        order,
        currentStatus,
        targetStatus: 'cancelado',
        reason: `Sincronizado automaticamente com a Licitação ${bidRef} (${bidLabel}).`,
        authorizedByAdmin: true,
      };
    }
    return null;
  }

  // Reabertura: se a licitação voltou para fase ativa (empenhado / em_entrega) e o pedido estava cancelado
  if (
    (nextBidStatus === 'empenhado' || nextBidStatus === 'em_entrega') &&
    currentStatus === 'cancelado'
  ) {
    return {
      order,
      currentStatus,
      targetStatus: 'em_analise',
      reason: `Pedido reaberto automaticamente pela Licitação ${bidRef} (${bidLabel}).`,
      authorizedByAdmin: true,
    };
  }

  return null;
}

/**
 * Planeja transição no Pedido vinculado quando o status de uma Ordem de Serviço (OS) muda.
 */
export function planLinkedOrderTransitionFromServiceOrderStatus(params: {
  serviceOrder: ServiceOrderRecord;
  nextOsStatus: ServiceOrderStatus;
  orders: Order[];
}): LinkedOrderTransitionPlan | null {
  const { serviceOrder, nextOsStatus, orders } = params;
  if (!serviceOrder.linkedOrderId?.trim()) return null;

  const order = findLinkedOrderById(serviceOrder.linkedOrderId, orders);
  if (!order) return null;

  const currentStatus = getEffectiveCanonicalStatus(order);
  const osRef = serviceOrder.osNumber || serviceOrder.id;
  const osLabel = SERVICE_ORDER_STATUS_LABELS[nextOsStatus] || nextOsStatus;

  if (nextOsStatus === 'entregue') {
    if (
      currentStatus !== 'venda_concluida' &&
      currentStatus !== 'cancelado'
    ) {
      return {
        order,
        currentStatus,
        targetStatus: 'venda_concluida',
        reason: `Sincronizado automaticamente com a ${osRef} (${osLabel}).`,
        authorizedByAdmin: true,
      };
    }
    return null;
  }

  if (nextOsStatus === 'cancelada') {
    if (currentStatus !== 'cancelado') {
      return {
        order,
        currentStatus,
        targetStatus: 'cancelado',
        reason: `Sincronizado automaticamente com a ${osRef} (${osLabel}).`,
        authorizedByAdmin: true,
      };
    }
    return null;
  }

  // Reabertura: se a OS voltou para fase aberta/em execução e o pedido estava cancelado
  if (
    (nextOsStatus === 'em_execucao' || nextOsStatus === 'pronta') &&
    currentStatus === 'cancelado'
  ) {
    return {
      order,
      currentStatus,
      targetStatus: 'em_analise',
      reason: `Pedido reaberto automaticamente pela ${osRef} (${osLabel}).`,
      authorizedByAdmin: true,
    };
  }

  return null;
}
