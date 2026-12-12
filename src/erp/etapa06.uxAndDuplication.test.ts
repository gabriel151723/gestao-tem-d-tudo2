import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Order } from './erpLogic';
import { buildDuplicateQuotePayload } from './quoteBatchEngine';

describe('Etapa 2 — Duplicar Orçamento e UX Limpa', () => {
  it('duplica orçamento concluído preservando cliente, veículo, quantidades decimais, preços e condições com novos lineIds', () => {
    const original: Order = {
      id: 'COT-0042',
      canonicalId: 'COT-0042',
      protocol: '#COT-0042',
      customerName: 'SECRETARIA MUNICIPAL DE OBRAS',
      customerPhone: '(67) 99988-7766',
      customerDocument: '01.234.567/0001-89',
      customerContact: 'Carlos Henrique',
      customerAddress: 'Av. Principal, 100',
      customerNeighborhood: 'Centro',
      customerZipCode: '79002-000',
      cityState: 'Campo Grande - MS',
      sellerName: 'Gabriel',
      vehicleInfo: 'Escavadeira CAT 320D · Frota 04',
      vehicleModel: 'CAT 320D',
      vehicleEngine: 'C6.4',
      vehicleYear: '2019',
      licensePlate: 'abc1d23',
      chassis: 'cat320d0001',
      itemsCount: 2,
      items: [
        {
          lineId: 'old-line-1',
          sku: '000010',
          catalogProductId: '000010',
          catalogSku: '000010',
          name: 'MANGUEIRA HIDRAULICA R2AT 1/2',
          quantity: 3.5,
          unitPrice: 48.9,
          unitCost: 22.5,
          brand: 'PARKER',
        },
        {
          lineId: 'old-line-2',
          sku: 'SRV-01',
          serviceId: 'SRV-01',
          itemType: 'service',
          name: 'PRENSAGEM DE TERMINAIS',
          quantity: 2,
          unitPrice: 35,
        },
      ],
      status: 'Venda Concluída',
      canonicalStatus: 'venda_concluida',
      stockDeducted: true,
      batchId: 'BATCH-COT-0042',
      batchCode: '#COT-0042',
      batchIndex: 1,
      batchTotal: 3,
      nfeNumber: '000512',
      nfeStatus: 'emitida',
      validityDate: '2025-01-10',
      paymentTerms: 'Boleto 30 dias',
      deliveryLeadTime: 'Imediato',
      freightCost: 45,
      discountPercent: 5,
      notes: 'Entregar na garagem municipal.',
      createdAt: '2025-01-01T10:00:00.000Z',
    };

    const payload = buildDuplicateQuotePayload(original);

    assert.equal(payload.openFirstInPricingModal, true);
    assert.equal(payload.customer.name, 'SECRETARIA MUNICIPAL DE OBRAS');
    assert.equal(payload.customer.document, '01.234.567/0001-89');
    assert.equal(payload.customer.address, 'Av. Principal, 100');
    assert.equal(payload.defaults.sellerName, 'Gabriel');
    assert.equal(payload.defaults.paymentTerms, 'Boleto 30 dias');
    assert.equal(payload.defaults.freightCost, 45);
    assert.equal(payload.defaults.discountPercent, 5);

    assert.equal(payload.vehicles.length, 1);
    const v = payload.vehicles[0];
    assert.equal(v.model, 'CAT 320D');
    assert.equal(v.licensePlate, 'ABC1D23');
    assert.equal(v.chassis, 'CAT320D0001');
    assert.equal(v.notes, 'Entregar na garagem municipal.');
    assert.equal(v.items.length, 2);

    // Novos lineIds gerados e quantidades decimais + preços preservados
    assert.notEqual(v.items[0].lineId, 'old-line-1');
    assert.notEqual(v.items[1].lineId, 'old-line-2');
    assert.equal(v.items[0].quantity, 3.5);
    assert.equal(v.items[0].unitPrice, 48.9);
    assert.equal(v.items[0].catalogProductId, '000010');
    assert.equal(v.items[1].itemType, 'service');
    assert.equal(v.items[1].unitPrice, 35);
    assert.ok(v.rawPartsText.includes('3,5x MANGUEIRA HIDRAULICA R2AT 1/2'));
  });

  it('expande item legado separado por pipe (|) ao duplicar orçamento antigo', () => {
    const legacyOrder: Order = {
      id: 'LEG-01',
      protocol: '#LEG-01',
      customerName: 'TRANSPORTADORA SUL',
      customerPhone: '67999990000',
      cityState: 'Dourados - MS',
      vehicleInfo: 'Scania R450',
      itemsCount: 1,
      items: [
        {
          sku: 'SOLIC-1',
          name: '2x Filtro de óleo | 1,5x Mangueira 3/4',
          quantity: 1,
          unitPrice: 100,
        },
      ],
      status: 'Cancelado',
      createdAt: '2025-02-01T10:00:00.000Z',
    };

    const payload = buildDuplicateQuotePayload(legacyOrder);
    assert.equal(payload.vehicles[0].items.length, 2);
    assert.equal(payload.vehicles[0].items[0].quantity, 2);
    assert.equal(payload.vehicles[0].items[1].quantity, 1.5);
  });
});
