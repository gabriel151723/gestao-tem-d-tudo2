import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseSequentialQuoteNumber } from './canonicalContract';
import {
  areOrdersDuplicateLandingPagePair,
  type Order,
  type OrderItem,
} from './erpLogic';
import {
  buildBatchIdFromBaseCode,
  buildBatchStatusSummaryText,
  cloneOrderItemsForAnotherVehicle,
  extractBaseBatchCode,
  formatBatchVehicleProtocol,
  formatBatchVehicleQuoteId,
  generateBatchWhatsAppMessage,
  getBatchSiblingOrders,
  getNextBatchVehicleIndex,
  groupOrdersForDisplay,
} from './quoteBatchEngine';
import { buildBatchSummaryPdfModel } from './quotePdfGenerator';

function makeOrder(overrides: Partial<Order> = {}): Order {
  const id = overrides.id || 'COT-0042-V1';
  return {
    id,
    canonicalId: overrides.canonicalId || id,
    protocol: overrides.protocol || `#${id}`,
    customerName: 'Transportadora Alfa',
    customerPhone: '11999998888',
    cityState: 'São Paulo/SP',
    vehicleInfo: 'Scania R450 · DC13 450cv · 2022',
    vehicleModel: 'Scania R450',
    vehicleEngine: 'DC13 450cv',
    vehicleYear: '2022',
    licensePlate: 'ABC1D23',
    itemsCount: 1,
    items: [
      {
        lineId: 'line-1',
        sku: 'MANG-001',
        name: 'Mangueira Hidráulica Alta Pressão',
        quantity: 2,
        unitPrice: 150,
        itemType: 'part',
      },
    ],
    status: 'Pendente de Análise',
    canonicalStatus: 'proposta_preparada',
    createdAt: '07/12/2026 10:00',
    createdAtMs: 1796637600000,
    ...overrides,
  };
}

describe('quoteBatchEngine & multi-vehicle rules', () => {
  it('parses sequential numbers for both single and suffixed batch protocols', () => {
    assert.equal(parseSequentialQuoteNumber('COT-0042'), 42);
    assert.equal(parseSequentialQuoteNumber('#COT-0042'), 42);
    assert.equal(parseSequentialQuoteNumber('COT-0042-V1'), 42);
    assert.equal(parseSequentialQuoteNumber('#COT-0042-V12'), 42);
    assert.equal(parseSequentialQuoteNumber('INVALID-99'), null);
  });

  it('builds deterministic batch IDs, vehicle IDs, protocols, and extracts base codes', () => {
    assert.equal(buildBatchIdFromBaseCode('#COT-0042'), 'BATCH-COT-0042');
    assert.equal(formatBatchVehicleQuoteId('#COT-0042', 1), 'COT-0042-V1');
    assert.equal(formatBatchVehicleQuoteId('COT-0042-V1', 3), 'COT-0042-V3');
    assert.equal(formatBatchVehicleProtocol('COT-0042', 2), '#COT-0042-V2');
    assert.equal(
      extractBaseBatchCode({ protocol: '#COT-0042-V2' }),
      '#COT-0042'
    );
  });

  it('computes the next available vehicle index inside an existing batch', () => {
    const v1 = makeOrder({
      id: 'COT-0042-V1',
      protocol: '#COT-0042-V1',
      batchId: 'BATCH-COT-0042',
      batchIndex: 1,
    });
    const v3 = makeOrder({
      id: 'COT-0042-V3',
      protocol: '#COT-0042-V3',
      batchId: 'BATCH-COT-0042',
      batchIndex: 3,
    });
    assert.equal(getNextBatchVehicleIndex([v1, v3]), 4);
  });

  it('never collapses two distinct vehicles from the same batch as duplicate landing-page pairs', () => {
    const v1 = makeOrder({
      id: 'COT-0042-V1',
      canonicalId: 'COT-0042-V1',
      protocol: '#COT-0042-V1',
      batchId: 'BATCH-COT-0042',
      batchCode: '#COT-0042',
      batchIndex: 1,
      batchTotal: 2,
      origin: 'site_landing',
    });
    const v2 = makeOrder({
      id: 'COT-0042-V2',
      canonicalId: 'COT-0042-V2',
      protocol: '#COT-0042-V2',
      batchId: 'BATCH-COT-0042',
      batchCode: '#COT-0042',
      batchIndex: 2,
      batchTotal: 2,
      vehicleModel: 'Volvo FH 540',
      vehicleEngine: 'D13C',
      origin: 'site_landing',
    });

    assert.equal(areOrdersDuplicateLandingPagePair(v1, v2), false);
  });

  it('groups 2+ orders with the same batchId into 1 sorted batch and keeps single orders ungrouped', () => {
    const single = makeOrder({
      id: 'COT-0041',
      canonicalId: 'COT-0041',
      protocol: '#COT-0041',
      customerName: 'Cliente Avulso',
    });

    const v2 = makeOrder({
      id: 'COT-0042-V2',
      canonicalId: 'COT-0042-V2',
      protocol: '#COT-0042-V2',
      batchId: 'BATCH-COT-0042',
      batchCode: '#COT-0042',
      batchIndex: 2,
      batchTotal: 3,
      vehicleModel: 'Volvo FH 540',
      canonicalStatus: 'venda_concluida',
      items: [
        {
          lineId: 'l2',
          sku: 'SERV-01',
          name: 'Troca de Conexão Hidráulica',
          quantity: 1,
          unitPrice: 500,
          itemType: 'service',
        },
      ],
    });

    const v1 = makeOrder({
      id: 'COT-0042-V1',
      canonicalId: 'COT-0042-V1',
      protocol: '#COT-0042-V1',
      batchId: 'BATCH-COT-0042',
      batchCode: '#COT-0042',
      batchIndex: 1,
      batchTotal: 3,
      vehicleModel: 'Scania R450',
      canonicalStatus: 'proposta_preparada',
      items: [
        {
          lineId: 'l1',
          sku: 'MANG-01',
          name: 'Mangueira Direção',
          quantity: 2,
          unitPrice: 200,
          itemType: 'part',
        },
      ],
    });

    const v3Cancelled = makeOrder({
      id: 'COT-0042-V3',
      canonicalId: 'COT-0042-V3',
      protocol: '#COT-0042-V3',
      batchId: 'BATCH-COT-0042',
      batchCode: '#COT-0042',
      batchIndex: 3,
      batchTotal: 3,
      vehicleModel: 'MB Actros 2651',
      canonicalStatus: 'cancelado',
      items: [
        {
          lineId: 'l3',
          sku: 'MANG-02',
          name: 'Mangueira Ar',
          quantity: 1,
          unitPrice: 999,
          itemType: 'part',
        },
      ],
    });

    const entries = groupOrdersForDisplay([single, v2, v1, v3Cancelled]);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].kind, 'single');
    assert.equal(entries[1].kind, 'batch');

    if (entries[1].kind === 'batch') {
      const { batch } = entries[1];
      assert.equal(batch.batchCode, '#COT-0042');
      assert.deepEqual(
        batch.orders.map((o) => o.batchIndex),
        [1, 2, 3]
      );
      // v1 (400) + v2 (500), ignoring v3Cancelled (999)
      assert.equal(batch.consolidatedTotal, 900);
      assert.equal(batch.activeTotal, 400);
      assert.equal(batch.statusCounts.vendaConcluida, 1);
      assert.equal(batch.statusCounts.propostaPreparada, 1);
      assert.equal(batch.statusCounts.cancelado, 1);
      const summary = buildBatchStatusSummaryText(batch.statusCounts);
      assert.ok(summary.includes('1 fechado'));
      assert.ok(summary.includes('1 pronto'));
    }
  });

  it('retrieves sibling orders in batchIndex order', () => {
    const v1 = makeOrder({
      id: 'COT-0050-V1',
      protocol: '#COT-0050-V1',
      batchId: 'BATCH-COT-0050',
      batchIndex: 1,
    });
    const v2 = makeOrder({
      id: 'COT-0050-V2',
      protocol: '#COT-0050-V2',
      batchId: 'BATCH-COT-0050',
      batchIndex: 2,
    });
    const other = makeOrder({
      id: 'COT-0051',
      protocol: '#COT-0051',
    });

    const siblings = getBatchSiblingOrders([v2, other, v1], v2);
    assert.deepEqual(
      siblings.map((o) => o.id),
      ['COT-0050-V1', 'COT-0050-V2']
    );
  });

  it('clones items for another vehicle with fresh unique lineIds', () => {
    const sourceItems: OrderItem[] = [
      {
        lineId: 'orig-1',
        sku: 'MANG-01',
        name: 'Mangueira Hidráulica',
        quantity: 2,
        unitPrice: 120,
        itemType: 'part',
      },
      {
        lineId: 'orig-2',
        sku: 'SERV-01',
        name: 'Prensagem Especial',
        quantity: 1,
        unitPrice: 80,
        itemType: 'service',
      },
    ];
    const cloned = cloneOrderItemsForAnotherVehicle(sourceItems);
    assert.equal(cloned.length, 2);
    assert.notEqual(cloned[0].lineId, 'orig-1');
    assert.notEqual(cloned[1].lineId, 'orig-2');
    assert.notEqual(cloned[0].lineId, cloned[1].lineId);
    assert.equal(cloned[0].name, 'Mangueira Hidráulica');
    assert.equal(cloned[1].unitPrice, 80);
  });

  it('generates WhatsApp message and batch summary PDF model with consolidated totals', () => {
    const v1 = makeOrder({
      id: 'COT-0042-V1',
      protocol: '#COT-0042-V1',
      batchId: 'BATCH-COT-0042',
      batchCode: '#COT-0042',
      batchIndex: 1,
      batchTotal: 2,
      vehicleModel: 'Scania R450',
      vehicleEngine: 'DC13',
      items: [
        {
          lineId: 'l1',
          sku: 'P-1',
          name: 'Mangueira Direção',
          quantity: 2,
          unitPrice: 200,
          itemType: 'part',
        },
      ],
    });
    const v2 = makeOrder({
      id: 'COT-0042-V2',
      protocol: '#COT-0042-V2',
      batchId: 'BATCH-COT-0042',
      batchCode: '#COT-0042',
      batchIndex: 2,
      batchTotal: 2,
      vehicleModel: 'Volvo FH 540',
      vehicleEngine: 'D13C',
      items: [
        {
          lineId: 'l2',
          sku: 'S-1',
          name: 'Mão de Obra Hidráulica',
          quantity: 1,
          unitPrice: 350,
          itemType: 'service',
        },
      ],
    });

    const entries = groupOrdersForDisplay([v1, v2]);
    assert.equal(entries[0].kind, 'batch');
    if (entries[0].kind === 'batch') {
      const msg = generateBatchWhatsAppMessage(entries[0].batch);
      assert.ok(msg.includes('#COT-0042'));
      assert.ok(msg.includes('Scania R450'));
      assert.ok(msg.includes('Volvo FH 540'));
      assert.ok(msg.includes('750,00'));
    }

    const pdfModel = buildBatchSummaryPdfModel({
      batchCode: '#COT-0042',
      customerName: 'Transportadora Alfa',
      customerPhone: '11999998888',
      vehicles: [
        {
          index: 1,
          protocol: '#COT-0042-V1',
          vehicleInfo: 'Scania R450 · DC13',
          vehicleModel: 'Scania R450',
          vehicleEngine: 'DC13',
          statusLabel: 'Proposta Preparada',
          partsSubtotal: 400,
          servicesSubtotal: 0,
          discountAmount: 0,
          freightCost: 50,
          finalTotal: 450,
          itemsCount: 2,
        },
        {
          index: 2,
          protocol: '#COT-0042-V2',
          vehicleInfo: 'Volvo FH 540 · D13C',
          vehicleModel: 'Volvo FH 540',
          vehicleEngine: 'D13C',
          statusLabel: 'Proposta Preparada',
          partsSubtotal: 0,
          servicesSubtotal: 350,
          discountAmount: 0,
          freightCost: 0,
          finalTotal: 350,
          itemsCount: 1,
        },
      ],
    });

    assert.equal(pdfModel.partsGrandTotal, 400);
    assert.equal(pdfModel.servicesGrandTotal, 350);
    assert.equal(pdfModel.grandTotal, 800);
    assert.ok(pdfModel.filename.includes('COT_0042'));
  });
});
