import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatQuantityBr,
  getEstimatedProductUnitValue,
  normalizeFirestoreProduct,
  roundQuantity,
  toFirestoreProductInternalCostPayload,
  toFirestoreProductPayload,
  validateProductInput,
  deductCatalogStockForOrder,
} from './erpLogic';
import {
  calculateProposalFinancials,
  validateLineQuantity,
} from './pricingAndWhatsApp';
import {
  computeStockUnitsAdded,
  normalizeFirestorePurchaseInvoice,
  toFirestorePurchaseInvoicePayload,
} from './nfeXmlImporter';
import {
  createInMemoryCanonicalAdapter,
  executeCanonicalCreateQuote,
  executeCanonicalProposalSave,
  executeCanonicalStatusTransition,
} from './canonicalSyncEngine';
import { calculateBidFinancials } from './biddingModule';
import { calculateServiceOrderFinancials } from './serviceOrderModule';

describe('Etapa 1 — Preço real, Custo interno privado e Quantidades/Valores decimais', () => {
  it('persiste referencePrice real no payload público, nunca vaza costPrice e não inventa preço por categoria', () => {
    const payload = toFirestoreProductPayload({
      id: '000042',
      sku: '000042',
      name: 'Mangueira Hidráulica R2AT 1/2"',
      oem: 'SAE-100R2AT',
      category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
      system: 'Mangueiras e Conexões',
      vehicleModel: 'Scania R440',
      vehicleYear: '2018-2025',
      application: 'Linha hidráulica alta pressão por metro',
      stock: 15.5,
      demo: false,
      costPrice: 38.4,
      referencePrice: 64.9,
      fiscalUnit: 'MT',
    });

    assert.equal(payload.referencePrice, 64.9);
    assert.equal(payload.stock, 15.5);
    assert.equal(payload.fiscalUnit, 'MT');
    assert.equal(
      'costPrice' in payload,
      false,
      'costPrice nunca deve ser gravado na coleção pública products'
    );

    // Produto importado sem referencePrice deve ficar undefined ("Sob consulta") — nunca inventar R$ 620
    const withoutSalePrice = normalizeFirestoreProduct('000099', {
      id: '000099',
      sku: '000099',
      name: 'Parafuso Sextavado M10',
      oem: 'PAR-M10',
      category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
      system: 'Acessórios',
      application: 'Aplicação geral',
      stock: 50,
      demo: false,
    });
    assert.equal(withoutSalePrice.referencePrice, undefined);
    assert.equal(getEstimatedProductUnitValue(withoutSalePrice), 0);

    // Se houver costPrice privado mesclado em memória, avaliação de estoque usa custo real
    assert.equal(
      getEstimatedProductUnitValue({ ...withoutSalePrice, costPrice: 2.35 }),
      2.35
    );

    // Payload privado de custo interno para product_internal_costs/{productId}
    const privateCost = toFirestoreProductInternalCostPayload({
      productId: '000042',
      costPrice: 38.4,
      updatedByUid: 'admin-uid-1',
      updatedByEmail: 'admin@temdetudo.com.br',
      notes: 'Entrada NF-e 1234',
      updatedAt: '2026-04-01T12:00:00.000Z',
    });
    assert.deepEqual(privateCost, {
      productId: '000042',
      costPrice: 38.4,
      updatedAt: '2026-04-01T12:00:00.000Z',
      updatedByUid: 'admin-uid-1',
      updatedByEmail: 'admin@temdetudo.com.br',
      notes: 'Entrada NF-e 1234',
    });
  });

  it('aceita estoque e preços decimais com vírgula ou ponto na validação de produto', () => {
    const validComma = validateProductInput({
      sku: '000101',
      name: 'Mangueira 3/4 R2AT',
      oem: 'R2AT-34',
      category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
      system: 'Mangueiras e Conexões',
      vehicleModel: 'Volvo FH',
      vehicleYear: '2020-2025',
      application: 'Venda por metro fracionado',
      stock: '12,75',
      costPrice: '41,25',
      referencePrice: '69,90',
    });
    assert.equal(validComma.valid, true, JSON.stringify(validComma.errors));

    const invalidNeg = validateProductInput({
      sku: '000101',
      name: 'Mangueira 3/4 R2AT',
      oem: 'R2AT-34',
      category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
      system: 'Mangueiras e Conexões',
      vehicleModel: 'Volvo FH',
      vehicleYear: '2020-2025',
      application: 'Venda por metro fracionado',
      stock: '-1,5',
      referencePrice: '-10',
    });
    assert.equal(invalidNeg.valid, false);
    assert.ok(invalidNeg.errors.stock);
    assert.ok(invalidNeg.errors.referencePrice);
  });

  it('calcula quantidades fracionadas (0,5 / 1,5 / 2,25) em orçamentos, licitações, OS e NF-e sem erro de ponto flutuante', () => {
    const q1 = validateLineQuantity('1,5');
    assert.equal(q1.valid, true);
    assert.equal(q1.quantity, 1.5);

    const qHalf = validateLineQuantity('0,5');
    assert.equal(qHalf.valid, true);
    assert.equal(qHalf.quantity, 0.5);

    const qZero = validateLineQuantity(0);
    assert.equal(qZero.valid, false);

    const summary = calculateProposalFinancials(
      [
        {
          lineId: 'l1',
          sku: '000042',
          name: 'Mangueira 1/2',
          quantity: 1.5,
          unitPrice: 60.0,
          unitCost: 30.0,
        },
        {
          lineId: 'l2',
          sku: '000043',
          name: 'Óleo Hidráulico 68',
          quantity: 2.25,
          unitPrice: 20.0,
          unitCost: 12.0,
        },
      ],
      0,
      0
    );
    assert.equal(summary.valid, true);
    assert.equal(summary.totalUnits, 3.75);
    assert.equal(summary.itemsSubtotal, 135.0);
    assert.equal(summary.internalCostTotal, 72.0);
    assert.equal(summary.grossProfit, 63.0);

    // Licitações com quantidade decimal (ex.: 12,5 metros)
    const bidFin = calculateBidFinancials([
      {
        id: 'b1',
        itemNumber: '01',
        description: 'Mangueira Hidráulica',
        unit: 'MT',
        quantity: 12.5,
        referenceUnitPrice: 80,
        costUnitPrice: 40,
        bidUnitPrice: 70,
        itemType: 'part',
      },
    ]);
    assert.equal(bidFin.referenceTotal, 1000);
    assert.equal(bidFin.offeredTotal, 875);
    assert.equal(bidFin.costTotal, 500);

    // OS com quantidade decimal (ex.: 1,5 hora de serviço + 2,5 L de óleo)
    const osFin = calculateServiceOrderFinancials([
      {
        id: 'os1',
        itemType: 'service',
        description: 'Prensagem e mão de obra',
        quantity: 1.5,
        unitPrice: 120,
      },
      {
        id: 'os2',
        itemType: 'part',
        description: 'Óleo 68',
        quantity: 2.5,
        unitPrice: 30,
        unitCost: 18,
      },
    ]);
    assert.equal(osFin.servicesSubtotal, 180);
    assert.equal(osFin.partsSubtotal, 75);
    assert.equal(osFin.total, 255);
    assert.equal(osFin.estimatedCost, 45);

    // NF-e XML com frações (ex.: 12,5 metros)
    assert.equal(computeStockUnitsAdded(12.5, 1), 12.5);
    const invPayload = toFirestorePurchaseInvoicePayload({
      id: 'NFE-1234',
      accessKey: '35260412345678000199550010000012341000012345',
      invoiceNumber: '1234',
      series: '1',
      issueDate: '2026-04-01',
      issueMonth: '2026-04',
      supplierName: 'Fornecedor Hidráulico',
      productsTotal: 500,
      freightTotal: 0,
      taxesAndOtherTotal: 0,
      discountTotal: 0,
      totalAmount: 500,
      itemsCount: 1,
      linkedItemsCount: 1,
      createdItemsCount: 0,
      ignoredItemsCount: 0,
      totalStockAdded: 12.5,
      items: [
        {
          itemNumber: 1,
          supplierCode: 'MANG-12',
          name: 'Mangueira R2AT',
          unit: 'MT',
          xmlQuantity: 12.5,
          conversionFactor: 1,
          stockAdded: 12.5,
          unitPrice: 40,
          effectiveUnitCost: 40,
          action: 'link_existing',
          productId: '000042',
          productSku: '000042',
        },
      ],
      importedByUid: 'admin-1',
      importedAt: '2026-04-01T12:00:00.000Z',
    });
    assert.equal(invPayload.totalStockAdded, 12.5);
    const normalizedInv = normalizeFirestorePurchaseInvoice('NFE-1234', invPayload);
    assert.equal(normalizedInv.totalStockAdded, 12.5);
    assert.equal(normalizedInv.items[0].stockAdded, 12.5);

    // Formatação pt-BR de quantidades
    assert.equal(formatQuantityBr(30), '30');
    assert.equal(formatQuantityBr(1.5), '1,5');
    assert.equal(roundQuantity(10 - 1.3), 8.7);
  });

  it('mantém itemsCount >= 1 para pedido de 0,5 m e baixa/estorna estoque fracionado com precisão', async () => {
    const adapter = createInMemoryCanonicalAdapter();
    await adapter.setDoc('products', '000042', {
      id: '000042',
      sku: '000042',
      name: 'Mangueira R2AT 1/2',
      oem: 'R2AT',
      category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
      system: 'Mangueiras e Conexões',
      application: 'Hidráulica',
      stock: 10,
      demo: false,
    });

    const actor = {
      uid: 'admin-1',
      email: 'admin@temdetudo.com.br',
      role: 'admin' as const,
    };

    const created = await executeCanonicalCreateQuote(
      adapter,
      {
        canonicalId: 'COT-FRAC-1',
        protocol: '#COT-FRAC-1',
        origin: 'erp_manual',
        customerName: 'Transportadora Teste',
        customerPhone: '11987654321',
        vehicleSummary: 'Scania R440',
        rawPartsText: '0,5x Mangueira R2AT 1/2',
        items: [
          {
            lineId: 'line-1',
            sku: '000042',
            name: 'Mangueira R2AT 1/2',
            quantity: 0.5,
            unitPrice: 80,
            catalogProductId: '000042',
            catalogSku: '000042',
          },
        ],
      },
      actor
    );

    assert.equal(created.ok, true);
    assert.ok(created.record);
    // itemsCount deve ser >= 1 para respeitar firestore.rules e ordersQuery (where itemsCount >= 1)
    assert.equal(created.record.itemsCount >= 1, true);
    assert.equal(created.record.items[0].quantity, 0.5);
    assert.equal(created.record.proposal.finalTotal, 40);

    // Atualiza proposta para 1,3 metros (testando precisão IEEE 754: 10 - 1.3 = 8.7 exato!)
    const saved = await executeCanonicalProposalSave(adapter, {
      canonicalId: 'COT-FRAC-1',
      expectedVersion: created.record.version,
      targetStatus: 'proposta_enviada_confirmada',
      items: [
        {
          lineId: 'line-1',
          sku: '000042',
          name: 'Mangueira R2AT 1/2',
          quantity: 1.3,
          unitPrice: 100,
          unitCost: 50,
          catalogProductId: '000042',
          catalogSku: '000042',
        },
      ],
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: 'PIX À VISTA',
      deliveryLeadTime: 'Pronta entrega',
      actor,
    });
    assert.equal(saved.ok, true, saved.message);
    assert.equal(saved.record?.items[0].quantity, 1.3);
    assert.equal(saved.record?.proposal.finalTotal, 130);

    // Conclui venda -> baixa exatamente 1,3 de 10 -> 8,7
    const closed = await executeCanonicalStatusTransition(adapter, {
      canonicalId: 'COT-FRAC-1',
      expectedVersion: saved.record!.version,
      targetStatus: 'venda_concluida',
      actor,
    });
    assert.equal(closed.ok, true, closed.message);
    const prodAfterClose = await adapter.getDoc('products', '000042');
    assert.equal(prodAfterClose?.stock, 8.7);

    // Cancela venda -> estorna exatamente 1,3 -> volta para 10
    const cancelled = await executeCanonicalStatusTransition(adapter, {
      canonicalId: 'COT-FRAC-1',
      expectedVersion: closed.record!.version,
      targetStatus: 'cancelado',
      actor: {
        ...actor,
        authorizedByAdmin: true,
        reason: 'Teste estorno decimal',
      },
    });
    assert.equal(cancelled.ok, true, cancelled.message);
    const prodAfterCancel = await adapter.getDoc('products', '000042');
    assert.equal(prodAfterCancel?.stock, 10);

    // Baixa local também preserva decimais sem Math.floor
    const localDeduct = deductCatalogStockForOrder(
      [
        {
          id: '000042',
          sku: '000042',
          name: 'Mangueira R2AT 1/2',
          oem: 'R2AT',
          category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
          system: 'Mangueiras e Conexões',
          vehicleModel: 'Scania',
          vehicleYear: '2020',
          application: 'Hidráulica',
          stock: 10,
          demo: false,
        },
      ],
      [
        {
          sku: '000042',
          name: 'Mangueira R2AT 1/2',
          quantity: 1.3,
          catalogProductId: '000042',
        },
      ]
    );
    assert.equal(localDeduct.affectedProducts[0]?.stock, 8.7);
  });
});
