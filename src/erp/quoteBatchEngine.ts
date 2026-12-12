import {
  calculateQuoteTotals,
  formatCurrencyBRL,
  formatQuantityBr,
  getEffectiveCanonicalStatus,
  getOrderPendingAgeInfo,
  isCanonicalActiveStatus,
  parseOrderTimestampMs,
  parseSolicitacaoItems,
  type CanonicalQuoteStatus,
  type Order,
  type OrderItem,
} from './erpLogic';
import { generateQuoteLineId } from './pricingAndWhatsApp';

export interface QuoteBatchStatusCounts {
  active: number;
  novoPedido: number;
  emAnalise: number;
  propostaPreparada: number;
  enviados: number;
  vendaConcluida: number;
  cancelado: number;
}

export interface QuoteBatchGroup {
  batchId: string;
  batchCode: string;
  batchLabel?: string;
  customerName: string;
  customerPhone: string;
  customerDocument?: string;
  cityState: string;
  sellerName?: string;
  orders: Order[];
  vehiclesCount: number;
  itemsTotalCount: number;
  consolidatedTotal: number;
  activeTotal: number;
  statusCounts: QuoteBatchStatusCounts;
  statusSummaryText: string;
  latestCreatedAt: string;
  latestCreatedAtMs: number;
  hasOverdue: boolean;
  hasDraft: boolean;
  isFullyTerminal: boolean;
}

export type QuoteDisplayEntry =
  | { kind: 'single'; key: string; order: Order }
  | { kind: 'batch'; key: string; batch: QuoteBatchGroup };

/**
 * Gera o ID de lote determinístico a partir do código base sequencial (ex.: COT-0042 -> BATCH-COT-0042).
 */
export function buildBatchIdFromBaseCode(baseId: string): string {
  const clean = String(baseId || '')
    .trim()
    .replace(/^#/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 100);
  return `BATCH-${clean || Date.now()}`;
}

/**
 * Formata o ID canônico de um veículo dentro de um lote (ex.: COT-0042 + 1 -> COT-0042-V1).
 */
export function formatBatchVehicleQuoteId(
  baseId: string,
  vehicleIndex: number
): string {
  const cleanBase = String(baseId || '')
    .trim()
    .replace(/^#/, '')
    .replace(/-V\d+$/i, '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 118);
  const safeIndex = Math.max(1, Math.floor(Number(vehicleIndex) || 1));
  return `${cleanBase || `COT-${Date.now()}`}-V${safeIndex}`;
}

/**
 * Formata o protocolo legível com sufixo por veículo (ex.: #COT-0042-V1).
 */
export function formatBatchVehicleProtocol(
  baseCodeOrId: string,
  vehicleIndex: number
): string {
  return `#${formatBatchVehicleQuoteId(baseCodeOrId, vehicleIndex)}`;
}

/**
 * Extrai o código base do lote a partir de um protocolo ou batchCode (ex.: #COT-0042-V2 -> #COT-0042).
 */
export function extractBaseBatchCode(order: Pick<Order, 'batchCode' | 'protocol' | 'batchId'>): string {
  if (order.batchCode && order.batchCode.trim()) {
    const clean = order.batchCode.trim();
    return clean.startsWith('#') ? clean : `#${clean}`;
  }
  const stripped = String(order.protocol || '')
    .trim()
    .replace(/-V\d+$/i, '');
  if (stripped) {
    return stripped.startsWith('#') ? stripped : `#${stripped}`;
  }
  const fromBatchId = String(order.batchId || '')
    .trim()
    .replace(/^BATCH-/i, '');
  return fromBatchId ? `#${fromBatchId}` : '#LOTE';
}

/**
 * Clona itens (peças e serviços) para copiar para outro veículo do mesmo lote,
 * gerando novos `lineId`s independentes para evitar colisões.
 */
export function cloneOrderItemsForAnotherVehicle(items: OrderItem[]): OrderItem[] {
  return items.map((item, idx) => ({
    ...item,
    lineId: generateQuoteLineId(idx),
  }));
}

export interface DuplicateQuotePayload {
  customer: {
    name: string;
    whatsapp: string;
    document?: string;
    contactName?: string;
    address?: string;
    neighborhood?: string;
    zipCode?: string;
    cityState?: string;
  };
  defaults: {
    sellerName?: string;
    paymentTerms?: string;
    deliveryLeadTime?: string;
    freightCost: number;
    discountPercent: number;
  };
  vehicles: Array<{
    model: string;
    engine?: string;
    year?: string;
    licensePlate?: string;
    chassis?: string;
    vehicleSummary: string;
    items: OrderItem[];
    rawPartsText: string;
    notes?: string;
  }>;
  openFirstInPricingModal: boolean;
}

/**
 * Monta um payload limpo para duplicar qualquer orçamento (ativo, concluído ou cancelado)
 * como um novo orçamento com código sequencial próprio, novos `lineId`s, sem vínculo
 * de lote antigo, sem baixa de estoque e sem validade vencida.
 */
export function buildDuplicateQuotePayload(
  sourceOrder: Order
): DuplicateQuotePayload {
  const rawItems = Array.isArray(sourceOrder.items) ? sourceOrder.items : [];
  const effectiveItems: OrderItem[] =
    rawItems.length === 1 && rawItems[0].name.includes('|')
      ? parseSolicitacaoItems(
          rawItems[0].name,
          undefined,
          rawItems[0].unitPrice ?? 0
        ).map((item) => {
          const qtyMatch = item.name.match(/^(\d+(?:[.,]\d+)?)\s*[xX×]\s+(.+)$/);
          if (!qtyMatch) return item;
          const parsedQty = Number(qtyMatch[1].replace(',', '.'));
          if (!Number.isFinite(parsedQty) || parsedQty <= 0) return item;
          return {
            ...item,
            quantity: Math.round(parsedQty * 1000) / 1000,
            name: qtyMatch[2].trim() || item.name,
          };
        })
      : rawItems;

  const clonedItems = cloneOrderItemsForAnotherVehicle(effectiveItems);
  const rawPartsText = clonedItems
    .map((it) => `${formatQuantityBr(it.quantity)}x ${it.name}`)
    .join(' | ');

  const vehicleModel =
    (sourceOrder.vehicleModel || '').trim() ||
    (sourceOrder.vehicleInfo || '').trim() ||
    'Veículo / Equipamento';
  const vehicleSummary =
    (sourceOrder.vehicleInfo || '').trim() || vehicleModel;

  return {
    customer: {
      name: (sourceOrder.customerName || '').trim() || 'Cliente',
      whatsapp: (sourceOrder.customerPhone || '').trim(),
      ...(sourceOrder.customerDocument?.trim()
        ? { document: sourceOrder.customerDocument.trim() }
        : {}),
      ...(sourceOrder.customerContact?.trim()
        ? { contactName: sourceOrder.customerContact.trim() }
        : {}),
      ...(sourceOrder.customerAddress?.trim()
        ? { address: sourceOrder.customerAddress.trim() }
        : {}),
      ...(sourceOrder.customerNeighborhood?.trim()
        ? { neighborhood: sourceOrder.customerNeighborhood.trim() }
        : {}),
      ...(sourceOrder.customerZipCode?.trim()
        ? { zipCode: sourceOrder.customerZipCode.trim() }
        : {}),
      ...(sourceOrder.cityState?.trim()
        ? { cityState: sourceOrder.cityState.trim() }
        : {}),
    },
    defaults: {
      ...(sourceOrder.sellerName?.trim()
        ? { sellerName: sourceOrder.sellerName.trim() }
        : {}),
      ...(sourceOrder.paymentTerms?.trim()
        ? { paymentTerms: sourceOrder.paymentTerms.trim() }
        : {}),
      ...(sourceOrder.deliveryLeadTime?.trim()
        ? { deliveryLeadTime: sourceOrder.deliveryLeadTime.trim() }
        : {}),
      freightCost: Math.max(0, Number(sourceOrder.freightCost ?? 0) || 0),
      discountPercent: Math.min(
        100,
        Math.max(0, Number(sourceOrder.discountPercent ?? 0) || 0)
      ),
    },
    vehicles: [
      {
        model: vehicleModel,
        ...(sourceOrder.vehicleEngine?.trim()
          ? { engine: sourceOrder.vehicleEngine.trim() }
          : {}),
        ...(sourceOrder.vehicleYear?.trim()
          ? { year: sourceOrder.vehicleYear.trim() }
          : {}),
        ...(sourceOrder.licensePlate?.trim()
          ? { licensePlate: sourceOrder.licensePlate.trim().toUpperCase() }
          : {}),
        ...(sourceOrder.chassis?.trim()
          ? { chassis: sourceOrder.chassis.trim().toUpperCase() }
          : {}),
        vehicleSummary,
        items: clonedItems,
        rawPartsText: rawPartsText || 'Itens duplicados do orçamento original',
        ...(sourceOrder.notes?.trim() ? { notes: sourceOrder.notes.trim() } : {}),
      },
    ],
    openFirstInPricingModal: true,
  };
}

/**
 * Calcula o valor efetivo de um orçamento (preferindo o total calculado ou finalTotal salvo).
 */
export function getOrderEffectiveTotal(order: Order): number {
  const items = order.items || [];
  const priceMap: Record<string, number> = {};
  for (const item of items) {
    const key = item.lineId || item.sku;
    priceMap[key] = item.unitPrice ?? 0;
  }
  const calc = calculateQuoteTotals(
    items,
    priceMap,
    order.discountPercent ?? 0,
    order.freightCost ?? 0
  );
  if (calc.finalTotal > 0) return calc.finalTotal;
  if (typeof order.finalTotal === 'number' && Number.isFinite(order.finalTotal) && order.finalTotal > 0) {
    return order.finalTotal;
  }
  return 0;
}

/**
 * Retorna os demais veículos do mesmo lote ordenados por `batchIndex`.
 */
export function getBatchSiblingOrders(
  allOrders: Order[],
  referenceOrder: Order | null | undefined
): Order[] {
  if (!referenceOrder?.batchId) return referenceOrder ? [referenceOrder] : [];
  const targetBatchId = referenceOrder.batchId.trim();
  if (!targetBatchId) return [referenceOrder];

  return allOrders
    .filter((o) => o.batchId?.trim() === targetBatchId)
    .sort((a, b) => {
      const idxA = typeof a.batchIndex === 'number' ? a.batchIndex : 999;
      const idxB = typeof b.batchIndex === 'number' ? b.batchIndex : 999;
      if (idxA !== idxB) return idxA - idxB;
      return (a.protocol || '').localeCompare(b.protocol || '', 'pt-BR');
    });
}

/**
 * Determina o próximo índice disponível (`batchIndex`) para adicionar um novo veículo a um lote existente.
 */
export function getNextBatchVehicleIndex(batchOrders: Order[]): number {
  let highest = 0;
  for (const ord of batchOrders) {
    if (typeof ord.batchIndex === 'number' && Number.isFinite(ord.batchIndex)) {
      highest = Math.max(highest, Math.floor(ord.batchIndex));
    }
    const suffixMatch = String(ord.protocol || ord.canonicalId || ord.id).match(/-V(\d+)$/i);
    if (suffixMatch) {
      highest = Math.max(highest, Number.parseInt(suffixMatch[1], 10) || 0);
    }
  }
  return Math.max(highest, batchOrders.length) + 1;
}

/**
 * Monta o resumo compacto em texto puro dos status dos veículos de um lote.
 */
export function buildBatchStatusSummaryText(counts: QuoteBatchStatusCounts): string {
  const parts: string[] = [];
  if (counts.vendaConcluida > 0) {
    parts.push(
      `${counts.vendaConcluida} ${counts.vendaConcluida === 1 ? 'fechado' : 'fechados'}`
    );
  }
  if (counts.enviados > 0) {
    parts.push(`${counts.enviados} ${counts.enviados === 1 ? 'enviado' : 'enviados'}`);
  }
  if (counts.propostaPreparada > 0) {
    parts.push(
      `${counts.propostaPreparada} ${counts.propostaPreparada === 1 ? 'pronto' : 'prontos'}`
    );
  }
  if (counts.emAnalise > 0) {
    parts.push(`${counts.emAnalise} em análise`);
  }
  if (counts.novoPedido > 0) {
    parts.push(`${counts.novoPedido} ${counts.novoPedido === 1 ? 'novo' : 'novos'}`);
  }
  if (counts.cancelado > 0) {
    parts.push(
      `${counts.cancelado} ${counts.cancelado === 1 ? 'cancelado' : 'cancelados'}`
    );
  }
  return parts.join(' · ') || 'Sem movimentação';
}

/**
 * Agrupa uma lista de pedidos já filtrados em entradas de exibição:
 * - Pedidos sem `batchId` ou com apenas 1 veículo visível no lote ficam no formato `single` (simples e direto).
 * - Pedidos com 2+ veículos compartilhando o mesmo `batchId` (ou com `batchTotal >= 2`) viram um grupo `batch`.
 */
export function groupOrdersForDisplay(
  orders: Order[],
  options?: {
    draftIds?: Set<string>;
    allOrdersForContext?: Order[];
    includeContextSiblings?: boolean;
  }
): QuoteDisplayEntry[] {
  const batchBuckets = new Map<string, Order[]>();
  const batchFirstIndex = new Map<string, number>();

  // Mapeia todos os irmãos no contexto global para saber quando um lote possui 2+ veículos
  const globalBatchMap = new Map<string, Order[]>();
  for (const ord of options?.allOrdersForContext || orders) {
    const bId = ord.batchId?.trim();
    if (bId) {
      const list = globalBatchMap.get(bId) || [];
      list.push(ord);
      globalBatchMap.set(bId, list);
    }
  }

  orders.forEach((order, index) => {
    const bId = order.batchId?.trim();
    if (!bId) return;
    if (!batchBuckets.has(bId)) {
      batchBuckets.set(bId, []);
      batchFirstIndex.set(bId, index);
    }
    batchBuckets.get(bId)!.push(order);
  });

  const emittedBatches = new Set<string>();
  const entries: QuoteDisplayEntry[] = [];

  for (const order of orders) {
    const bId = order.batchId?.trim();
    const bucket = bId ? batchBuckets.get(bId) : undefined;
    const globalSiblings = bId ? globalBatchMap.get(bId) || [] : [];
    const totalInGlobal = globalSiblings.length;
    const isMultiVehicleBatch =
      Boolean(bId && bucket) &&
      (bucket!.length >= 2 || totalInGlobal >= 2 || (order.batchTotal ?? 0) >= 2);

    if (!isMultiVehicleBatch || !bId || !bucket) {
      entries.push({
        kind: 'single',
        key: order.canonicalId || order.id,
        order,
      });
      continue;
    }

    if (emittedBatches.has(bId)) continue;
    emittedBatches.add(bId);

    const effectiveVehiclesSource =
      options?.includeContextSiblings && globalSiblings.length >= bucket.length
        ? globalSiblings
        : bucket;

    const sortedVehicles = [...effectiveVehiclesSource].sort((a, b) => {
      const idxA = typeof a.batchIndex === 'number' ? a.batchIndex : 999;
      const idxB = typeof b.batchIndex === 'number' ? b.batchIndex : 999;
      if (idxA !== idxB) return idxA - idxB;
      return (a.protocol || '').localeCompare(b.protocol || '', 'pt-BR');
    });

    const statusCounts: QuoteBatchStatusCounts = {
      active: 0,
      novoPedido: 0,
      emAnalise: 0,
      propostaPreparada: 0,
      enviados: 0,
      vendaConcluida: 0,
      cancelado: 0,
    };

    let consolidatedTotal = 0;
    let activeTotal = 0;
    let itemsTotalCount = 0;
    let latestCreatedAtMs = 0;
    let latestCreatedAt = sortedVehicles[0]?.createdAt || '';
    let hasOverdue = false;
    let hasDraft = false;

    for (const v of sortedVehicles) {
      const st: CanonicalQuoteStatus = getEffectiveCanonicalStatus(v);
      const vTotal = getOrderEffectiveTotal(v);
      consolidatedTotal += st === 'cancelado' ? 0 : vTotal;
      itemsTotalCount += Math.max(1, v.itemsCount || v.items.length || 1);

      if (isCanonicalActiveStatus(st)) {
        statusCounts.active += 1;
        activeTotal += vTotal;
      }
      if (st === 'novo_pedido') statusCounts.novoPedido += 1;
      else if (st === 'em_analise') statusCounts.emAnalise += 1;
      else if (st === 'proposta_preparada') statusCounts.propostaPreparada += 1;
      else if (
        st === 'proposta_disponibilizada' ||
        st === 'proposta_enviada_confirmada' ||
        st === 'aguardando_cliente'
      ) {
        statusCounts.enviados += 1;
      } else if (st === 'venda_concluida') statusCounts.vendaConcluida += 1;
      else if (st === 'cancelado') statusCounts.cancelado += 1;

      const ts = parseOrderTimestampMs(v) ?? v.createdAtMs ?? 0;
      if (ts >= latestCreatedAtMs) {
        latestCreatedAtMs = ts;
        latestCreatedAt = v.createdAt || latestCreatedAt;
      }

      if (getOrderPendingAgeInfo(v).isOverdue24h) {
        hasOverdue = true;
      }

      const idKey = v.canonicalId || v.solicitacaoId || v.id;
      if (options?.draftIds?.has(idKey)) {
        hasDraft = true;
      }
    }

    const first = sortedVehicles[0];
    const batchLabel =
      sortedVehicles.find((v) => v.batchLabel?.trim())?.batchLabel?.trim() ||
      undefined;
    const sellerName =
      sortedVehicles.find((v) => v.sellerName?.trim())?.sellerName?.trim() ||
      undefined;
    const customerDocument =
      sortedVehicles.find((v) => v.customerDocument?.trim())?.customerDocument?.trim() ||
      undefined;

    entries.push({
      kind: 'batch',
      key: bId,
      batch: {
        batchId: bId,
        batchCode: extractBaseBatchCode(first),
        ...(batchLabel ? { batchLabel } : {}),
        customerName: first.customerName,
        customerPhone: first.customerPhone,
        ...(customerDocument ? { customerDocument } : {}),
        cityState: first.cityState,
        ...(sellerName ? { sellerName } : {}),
        orders: sortedVehicles,
        vehiclesCount: sortedVehicles.length,
        itemsTotalCount,
        consolidatedTotal: Number(consolidatedTotal.toFixed(2)),
        activeTotal: Number(activeTotal.toFixed(2)),
        statusCounts,
        statusSummaryText: buildBatchStatusSummaryText(statusCounts),
        latestCreatedAt,
        latestCreatedAtMs,
        hasOverdue,
        hasDraft,
        isFullyTerminal: statusCounts.active === 0,
      },
    });
  }

  return entries;
}

/**
 * Monta mensagem consolidada de WhatsApp para enviar o resumo de todos os veículos do lote,
 * pronta para acompanhar os PDFs individuais anexados pelo vendedor.
 */
export function generateBatchWhatsAppMessage(
  batch: QuoteBatchGroup,
  companyTradeName = 'Tem de Tudo Peças & Serviços'
): string {
  const firstName = (batch.customerName || 'Cliente').trim();
  const lines: string[] = [
    `Olá *${firstName}*! Seguem as cotações do atendimento *${batch.batchCode}*${
      batch.batchLabel ? ` (${batch.batchLabel})` : ''
    } — *${companyTradeName}*:`,
    '',
  ];

  let grandTotal = 0;
  let pricedCount = 0;

  batch.orders.forEach((order, idx) => {
    const vNum = order.batchIndex || idx + 1;
    const vTitle =
      [
        order.vehicleModel || order.vehicleInfo,
        order.vehicleEngine ? `Motor ${order.vehicleEngine}` : '',
        order.licensePlate ? `Placa ${order.licensePlate}` : '',
      ]
        .filter(Boolean)
        .join(' · ') || `Veículo ${vNum}`;

    const total = getOrderEffectiveTotal(order);
    const status = getEffectiveCanonicalStatus(order);
    const canceledTag = status === 'cancelado' ? ' (Cancelado)' : '';

    if (status !== 'cancelado' && total > 0) {
      grandTotal += total;
      pricedCount += 1;
    }

    const totalLabel =
      status === 'cancelado'
        ? 'Cancelado'
        : total > 0
          ? formatCurrencyBRL(total)
          : 'Em cotação';

    lines.push(
      `*${vNum}) ${vTitle}* (${order.protocol})${canceledTag}\n   ${order.items.length} ${
        order.items.length === 1 ? 'item' : 'itens'
      } · Total: *${totalLabel}*`
    );
  });

  if (pricedCount > 0) {
    lines.push('');
    lines.push(`*Total consolidado dos veículos cotados:* ${formatCurrencyBRL(grandTotal)}`);
  }

  lines.push('');
  lines.push(
    'Estamos enviando *1 PDF detalhado para cada veículo* logo abaixo para facilitar sua conferência e aprovação individual. Qualquer dúvida ou ajuste, estamos à disposição!'
  );

  return lines.join('\n');
}
