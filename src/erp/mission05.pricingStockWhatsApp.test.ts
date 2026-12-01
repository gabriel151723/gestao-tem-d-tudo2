import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateProposalFinancials,
  validateBrazilianWhatsAppPhone,
  buildValidatedWhatsAppLink,
  buildCommercialProposalSummary,
  toCents,
  fromCents,
} from './pricingAndWhatsApp';
import {
  CANONICAL_STATUS_METADATA,
  projectCanonicalToLegacySolicitacaoStatus,
  projectCanonicalToLegacyOrderStatus,
  normalizePhone55,
  type CanonicalItem,
} from './canonicalContract';
import {
  createInMemoryCanonicalAdapter,
  executeCanonicalCreateQuote,
  executeCanonicalProposalSave,
  executeCanonicalStatusTransition,
} from './canonicalSyncEngine';
import {
  calculateQuoteTotals,
  formatWhatsAppNumber55,
  buildDirectOrderWhatsAppCtaLink,
  generateWhatsAppQuoteMessage,
  deductCatalogStockForOrder,
  type Order,
  type Product,
} from './erpLogic';

const ADMIN_ACTOR = {
  uid: 'admin-uid-1',
  email: 'gabriel.gold1709@gmail.com',
  role: 'admin' as const,
};

function makeProductDoc(overrides: Partial<Product> & { id: string; sku: string; stock: number }): Record<string, unknown> {
  return {
    id: overrides.id,
    sku: overrides.sku,
    name: overrides.name ?? `Peça ${overrides.sku}`,
    oem: overrides.oem ?? 'OEM-001',
    category: overrides.category ?? 'Caminhões e Ônibus (Linha Pesada)',
    system: overrides.system ?? 'Motor',
    application: overrides.application ?? 'Scania R450',
    stock: overrides.stock,
    demo: overrides.demo ?? false,
    ...(overrides.madeToOrder ? { madeToOrder: true } : {}),
    ...(overrides.costPrice !== undefined ? { costPrice: overrides.costPrice } : {}),
  };
}

describe('Missão 05/08 — Precificação Confiável em Centavos & lineId (Zero Colisão por SKU)', () => {
  it('isola linhas com o mesmo SKU via lineId independente, sem colisão de preço ou custo', () => {
    const items = [
      {
        lineId: 'line-a',
        sku: '01',
        name: 'Mangueira Hidráulica 1/2" (Montagem Curta)',
        quantity: 2,
        unitPrice: 120.5,
        unitCost: 70.0,
      },
      {
        lineId: 'line-b',
        sku: '01',
        name: 'Mangueira Hidráulica 1/2" (Montagem Longa c/ Terminal JIC)',
        quantity: 3,
        unitPrice: 215.25,
        unitCost: 130.0,
      },
    ];

    const summary = calculateProposalFinancials(items, 0, 45.0);
    assert.equal(summary.valid, true);
    assert.equal(summary.lines.length, 2);
    assert.equal(summary.lines[0].sku, '01');
    assert.equal(summary.lines[1].sku, '01');
    assert.equal(summary.lines[0].lineSubtotal, 241.0);
    assert.equal(summary.lines[1].lineSubtotal, 645.75);
    assert.equal(summary.itemsSubtotal, 886.75);
    assert.equal(summary.finalTotal, 931.75);
    assert.equal(summary.internalCostTotal, 530.0);
    assert.equal(summary.grossProfit, 356.75);
    assert.equal(summary.isBelowCost, false);

    // Também valida calculateQuoteTotals e mensagem WhatsApp com SKUs repetidos via lineId
    const orderItems = items.map((it) => ({
      lineId: it.lineId,
      sku: it.sku,
      name: it.name,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      unitCost: it.unitCost,
    }));
    const priceByLineId = { 'line-a': 120.5, 'line-b': 215.25 };
    const totals = calculateQuoteTotals(orderItems, priceByLineId, 0, 45.0);
    assert.equal(totals.itemsSubtotal, 886.75);
    assert.equal(totals.finalTotal, 931.75);

    const mockOrder: Order = {
      id: 'q-dup-sku',
      protocol: '#COT-DUP1',
      customerName: 'Transportadora Alfa',
      customerPhone: '11987654321',
      cityState: 'São Paulo - SP',
      vehicleInfo: 'Scania R450',
      itemsCount: 5,
      status: 'Pendente de Análise',
      createdAt: '01/12/2026',
      items: orderItems,
    };
    const msg = generateWhatsAppQuoteMessage(mockOrder, priceByLineId, {
      discountPercent: 0,
      freightCost: 45,
      paymentTerms: 'PIX',
      deliveryLeadTime: 'Pronta entrega',
    });
    assert.match(msg, /241,00/);
    assert.match(msg, /645,75/);
    assert.match(msg, /931,75/);
  });

  it('mantém precisão exata em centavos inteiros para decimais clássicos de ponto flutuante', () => {
    assert.equal(fromCents(toCents(0.1) + toCents(0.2)), 0.3);

    const res = calculateProposalFinancials(
      [
        { lineId: 'l1', sku: '01', name: 'Vedação', quantity: 1, unitPrice: 0.1 },
        { lineId: 'l2', sku: '02', name: 'Anel O-Ring', quantity: 1, unitPrice: 0.2 },
        { lineId: 'l3', sku: '03', name: 'Abraçadeira', quantity: 3, unitPrice: 19.99 },
      ],
      33.33,
      12.35
    );
    assert.equal(res.valid, true);
    // 0.10 + 0.20 + 59.97 = 60.27 (6027 cents)
    assert.equal(res.itemsSubtotalCents, 6027);
    assert.equal(res.itemsSubtotal, 60.27);
    // 6027 * 33.33 / 100 = 2008.7991 -> rounds to 2009 cents (20.09)
    assert.equal(res.discountAmountCents, 2009);
    assert.equal(res.discountAmount, 20.09);
    // net = 6027 - 2009 = 4018 cents (40.18)
    assert.equal(res.netItemsCents, 4018);
    // total = 4018 + 1235 = 5253 cents (52.53)
    assert.equal(res.finalTotalCents, 5253);
    assert.equal(res.finalTotal, 52.53);
  });

  it('rejeita valores negativos, NaN, Infinity e quantidades inválidas', () => {
    const negPrice = calculateProposalFinancials(
      [{ lineId: 'l1', sku: '01', name: 'Peça', quantity: 1, unitPrice: -10 }],
      0,
      0
    );
    assert.equal(negPrice.valid, false);
    assert.ok(negPrice.errors.length > 0);

    const nanPrice = calculateProposalFinancials(
      [{ lineId: 'l1', sku: '01', name: 'Peça', quantity: 1, unitPrice: Number.NaN }],
      0,
      0
    );
    assert.equal(nanPrice.valid, false);

    const infFreight = calculateProposalFinancials(
      [{ lineId: 'l1', sku: '01', name: 'Peça', quantity: 1, unitPrice: 50 }],
      0,
      Number.POSITIVE_INFINITY
    );
    assert.equal(infFreight.valid, false);

    const negCost = calculateProposalFinancials(
      [{ lineId: 'l1', sku: '01', name: 'Peça', quantity: 1, unitPrice: 50, unitCost: -5 }],
      0,
      0
    );
    assert.equal(negCost.valid, false);

    const zeroQty = calculateProposalFinancials(
      [{ lineId: 'l1', sku: '01', name: 'Peça', quantity: 0, unitPrice: 50 }],
      0,
      0
    );
    assert.equal(zeroQty.valid, false);

    const overMaxDiscount = calculateProposalFinancials(
      [{ lineId: 'l1', sku: '01', name: 'Peça', quantity: 1, unitPrice: 50 }],
      100.01,
      0
    );
    assert.equal(overMaxDiscount.valid, false);

    const negDiscount = calculateProposalFinancials(
      [{ lineId: 'l1', sku: '01', name: 'Peça', quantity: 1, unitPrice: 50 }],
      -1,
      0
    );
    assert.equal(negDiscount.valid, false);
  });

  it('permite desconto de até 100%, diferencia custo/margem/lucro e aciona alerta isBelowCost em caso de prejuízo', () => {
    const res100 = calculateProposalFinancials(
      [
        {
          lineId: 'l1',
          sku: '01',
          name: 'Kit Reparo Bomba',
          quantity: 2,
          unitPrice: 150,
          unitCost: 90,
        },
      ],
      100,
      35
    );
    assert.equal(res100.valid, true);
    assert.equal(res100.itemsSubtotal, 300);
    assert.equal(res100.discountAmount, 300);
    assert.equal(res100.netItemsTotal, 0);
    assert.equal(res100.finalTotal, 35); // frete preservado mesmo com 100% de desconto nas peças
    assert.equal(res100.internalCostTotal, 180);
    assert.equal(res100.grossProfit, -180);
    assert.equal(res100.isBelowCost, true);
  });

  it('preserva histórico de versões de propostas (proposalVersions) e rejeita valores inválidos ao persistir', async () => {
    const store = createInMemoryCanonicalAdapter();
    const created = await executeCanonicalCreateQuote(
      store,
      {
        canonicalId: 'quote-versions-1',
        origin: 'erp_manual',
        customerName: 'Auto Center Brasil',
        customerPhone: '11988776655',
        vehicleSummary: 'Volvo FH 540 2022',
        rawPartsText: '1x Bomba de Água',
      },
      ADMIN_ACTOR
    );
    assert.equal(created.ok, true);

    // Tentativa com desconto inválido deve ser rejeitada antes de gravar
    const invalidSave = await executeCanonicalProposalSave(store, {
      canonicalId: 'quote-versions-1',
      expectedVersion: 1,
      targetStatus: 'proposta_preparada',
      items: [
        { lineId: 'line-1', sku: '01', name: 'Bomba de Água', quantity: 1, unitPrice: 400, unitCost: 250 },
      ],
      discountPercent: 120,
      freightCost: 20,
      paymentTerms: 'PIX',
      deliveryLeadTime: '2 dias úteis',
      actor: ADMIN_ACTOR,
    });
    assert.equal(invalidSave.ok, false);
    assert.equal(invalidSave.errorCode, 'VALIDATION_ERROR');

    // Versão 1 da proposta
    const save1 = await executeCanonicalProposalSave(store, {
      canonicalId: 'quote-versions-1',
      expectedVersion: 1,
      targetStatus: 'proposta_preparada',
      items: [
        { lineId: 'line-1', sku: '01', name: 'Bomba de Água', quantity: 1, unitPrice: 400, unitCost: 250 },
      ],
      discountPercent: 5,
      freightCost: 25,
      paymentTerms: 'PIX à vista',
      deliveryLeadTime: 'Pronta entrega',
      actor: ADMIN_ACTOR,
    });
    assert.equal(save1.ok, true);
    assert.equal(save1.record?.proposal.proposalVersionNumber, 1);
    assert.equal(save1.record?.proposalVersions?.length, 1);
    assert.equal(save1.record?.proposal.finalTotal, 405); // 400 - 20 + 25
    assert.equal(save1.record?.proposal.internalCostTotal, 250);
    assert.equal(save1.record?.proposal.grossProfit, 130); // 380 - 250
    assert.equal(save1.record?.proposal.isBelowCost, false);

    // Versão 2 da proposta com desconto alto gerando prejuízo (permitido com flag isBelowCost)
    const save2 = await executeCanonicalProposalSave(store, {
      canonicalId: 'quote-versions-1',
      expectedVersion: save1.record!.version,
      targetStatus: 'proposta_preparada',
      items: [
        { lineId: 'line-1', sku: '01', name: 'Bomba de Água', quantity: 1, unitPrice: 400, unitCost: 250 },
      ],
      discountPercent: 50,
      freightCost: 25,
      paymentTerms: 'Boleto 30 dias',
      deliveryLeadTime: '2 dias úteis',
      actor: ADMIN_ACTOR,
    });
    assert.equal(save2.ok, true);
    assert.equal(save2.record?.proposal.proposalVersionNumber, 2);
    assert.equal(save2.record?.proposalVersions?.length, 2);
    assert.equal(save2.record?.proposal.finalTotal, 225); // 200 + 25
    assert.equal(save2.record?.proposal.isBelowCost, true);
    assert.equal(save2.record?.proposalVersions?.[0].finalTotal, 405);
    assert.equal(save2.record?.proposalVersions?.[1].finalTotal, 225);
  });
});

describe('Missão 05/08 — Estoque Transacional, Concorrência, Sob Encomenda, Simulação, Estorno e Falha de Persistência', () => {
  it('resolve corrida concorrente entre dois operadores sem saldo negativo e sem clamp silencioso para zero', async () => {
    const store = createInMemoryCanonicalAdapter({
      products: {
        'prod-01': makeProductDoc({ id: 'prod-01', sku: '01', stock: 5 }),
      },
    });
    // Introduz latência antes do commit para forçar sobreposição real de transações
    store.beforeCommitDelayMs = 15;

    const createQuote = async (canonicalId: string, qty: number) => {
      const created = await executeCanonicalCreateQuote(
        store,
        {
          canonicalId,
          origin: 'erp_manual',
          customerName: `Cliente ${canonicalId}`,
          customerPhone: '11981234567',
          vehicleSummary: 'MB Axor 2544',
          rawPartsText: `${qty}x Filtro Diesel`,
          items: [
            {
              lineId: `line-${canonicalId}`,
              sku: '01',
              name: 'Filtro Diesel',
              quantity: qty,
              unitPrice: 100,
              catalogProductId: 'prod-01',
              catalogSku: '01',
            },
          ],
        },
        ADMIN_ACTOR
      );
      assert.equal(created.ok, true);
      const saved = await executeCanonicalProposalSave(store, {
        canonicalId,
        expectedVersion: created.record!.version,
        targetStatus: 'proposta_enviada_confirmada',
        items: created.record!.items,
        discountPercent: 0,
        freightCost: 0,
        paymentTerms: 'PIX',
        deliveryLeadTime: 'Imediato',
        actor: ADMIN_ACTOR,
      });
      assert.equal(saved.ok, true);
      return saved.record!;
    };

    // Ambos os pedidos querem 4 unidades de um produto com apenas 5 em estoque
    const qA = await createQuote('race-a', 4);
    const qB = await createQuote('race-b', 4);

    const [resA, resB] = await Promise.all([
      executeCanonicalStatusTransition(store, {
        canonicalId: 'race-a',
        targetStatus: 'venda_concluida',
        expectedVersion: qA.version,
        actor: ADMIN_ACTOR,
      }),
      executeCanonicalStatusTransition(store, {
        canonicalId: 'race-b',
        targetStatus: 'venda_concluida',
        expectedVersion: qB.version,
        actor: ADMIN_ACTOR,
      }),
    ]);

    const successes = [resA, resB].filter((r) => r.ok);
    const failures = [resA, resB].filter((r) => !r.ok);

    assert.equal(successes.length, 1, 'Exatamente 1 operador deve concluir a venda');
    assert.equal(failures.length, 1, 'O segundo operador deve ser bloqueado');
    assert.equal(failures[0].errorCode, 'INSUFFICIENT_STOCK');
    assert.ok((failures[0].insufficientStockItems?.length ?? 0) === 1);
    assert.equal(failures[0].insufficientStockItems?.[0].availableStock, 1);
    assert.equal(failures[0].insufficientStockItems?.[0].requestedQuantity, 4);

    // Estoque físico deve ser exatamente 1 (5 - 4), nunca negativo nem zerado indevidamente
    assert.equal(store.collections.products.get('prod-01')?.stock, 1);
  });

  it('impede baixa duplicada ao repetir conclusão de venda (idempotência por operação e flag)', async () => {
    const store = createInMemoryCanonicalAdapter({
      products: {
        'prod-02': makeProductDoc({ id: 'prod-02', sku: '02', stock: 10 }),
      },
    });

    const created = await executeCanonicalCreateQuote(
      store,
      {
        canonicalId: 'quote-idem',
        origin: 'erp_manual',
        customerName: 'Frota Sul',
        customerPhone: '51991234567',
        vehicleSummary: 'Volvo VM 270',
        rawPartsText: '3x Pastilha de Freio',
        items: [
          {
            lineId: 'line-1',
            sku: '02',
            name: 'Pastilha de Freio',
            quantity: 3,
            unitPrice: 220,
            catalogProductId: 'prod-02',
            catalogSku: '02',
          },
        ],
      },
      ADMIN_ACTOR
    );
    const sent = await executeCanonicalProposalSave(store, {
      canonicalId: 'quote-idem',
      expectedVersion: created.record!.version,
      targetStatus: 'proposta_enviada_confirmada',
      items: created.record!.items,
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: 'PIX',
      deliveryLeadTime: 'Imediato',
      actor: ADMIN_ACTOR,
    });

    const opId = 'STK-DED-CUSTOM-IDEM-1';
    const mutationId = 'mut-close-sale-1';
    const firstClose = await executeCanonicalStatusTransition(store, {
      canonicalId: 'quote-idem',
      targetStatus: 'venda_concluida',
      expectedVersion: sent.record!.version,
      actor: ADMIN_ACTOR,
      stockOperationId: opId,
      mutationId,
    });
    assert.equal(firstClose.ok, true);
    assert.equal(store.collections.products.get('prod-02')?.stock, 7);
    assert.equal(firstClose.record?.activeStockOperationId, opId);
    assert.ok(store.collections.stock_operations.get(opId));

    // 1) Replay idempotente com o mesmo mutationId (ex: retry de rede) retorna ok sem baixar de novo
    const idempotentReplay = await executeCanonicalStatusTransition(store, {
      canonicalId: 'quote-idem',
      targetStatus: 'venda_concluida',
      expectedVersion: sent.record!.version,
      actor: ADMIN_ACTOR,
      stockOperationId: opId,
      mutationId,
    });
    assert.equal(idempotentReplay.ok, true);
    assert.equal(idempotentReplay.idempotentReplay, true);
    assert.equal(store.collections.products.get('prod-02')?.stock, 7);

    // 2) Nova tentativa distinta sobre venda já concluída retorna SAME_STATUS e preserva saldo
    const repeatedClose = await executeCanonicalStatusTransition(store, {
      canonicalId: 'quote-idem',
      targetStatus: 'venda_concluida',
      expectedVersion: firstClose.record!.version,
      actor: ADMIN_ACTOR,
      stockOperationId: opId,
    });
    assert.equal(repeatedClose.ok, false);
    assert.equal(repeatedClose.errorCode, 'SAME_STATUS');
    assert.equal(store.collections.products.get('prod-02')?.stock, 7);
  });

  it('não baixa estoque para produtos ou linhas marcadas como Sob Encomenda, nem em pedidos de simulação/demo', async () => {
    const store = createInMemoryCanonicalAdapter({
      products: {
        'prod-mto': makeProductDoc({
          id: 'prod-mto',
          sku: '03',
          stock: 0,
          madeToOrder: true,
        }),
        'prod-phys': makeProductDoc({
          id: 'prod-phys',
          sku: '04',
          stock: 2,
        }),
        'prod-demo': makeProductDoc({
          id: 'prod-demo',
          sku: '05',
          stock: 8,
          demo: true,
        }),
      },
    });

    // 1. Pedido real com 1 produto Sob Encomenda (stock 0) e 1 linha marcada Sob Encomenda (pedindo 10 > stock 2)
    const createdMto = await executeCanonicalCreateQuote(
      store,
      {
        canonicalId: 'quote-mto',
        origin: 'erp_manual',
        customerName: 'Oficina Central',
        customerPhone: '31998765432',
        vehicleSummary: 'Scania S500',
        rawPartsText: 'Peças sob encomenda',
        items: [
          {
            lineId: 'l-prod-mto',
            sku: '03',
            name: 'Turbocompressor Especial',
            quantity: 2,
            unitPrice: 4500,
            catalogProductId: 'prod-mto',
            catalogSku: '03',
          },
          {
            lineId: 'l-item-mto',
            sku: '04',
            name: 'Radiador Sob Encomenda',
            quantity: 10,
            unitPrice: 1200,
            madeToOrder: true,
            catalogProductId: 'prod-phys',
            catalogSku: '04',
          },
        ],
      },
      ADMIN_ACTOR
    );
    const sentMto = await executeCanonicalProposalSave(store, {
      canonicalId: 'quote-mto',
      expectedVersion: createdMto.record!.version,
      targetStatus: 'proposta_enviada_confirmada',
      items: createdMto.record!.items,
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: '50% entrada',
      deliveryLeadTime: '7 dias úteis',
      actor: ADMIN_ACTOR,
    });

    const closedMto = await executeCanonicalStatusTransition(store, {
      canonicalId: 'quote-mto',
      targetStatus: 'venda_concluida',
      expectedVersion: sentMto.record!.version,
      actor: ADMIN_ACTOR,
    });
    assert.equal(closedMto.ok, true);
    assert.equal(store.collections.products.get('prod-mto')?.stock, 0);
    assert.equal(store.collections.products.get('prod-phys')?.stock, 2);
    assert.equal(closedMto.record?.stockDeducted, false);

    // 2. Pedido de simulação (isSimulation: true) nunca altera estoque físico
    const createdSim = await executeCanonicalCreateQuote(
      store,
      {
        canonicalId: 'quote-sim',
        origin: 'site_landing',
        customerName: 'Simulação Teste',
        customerPhone: '11987654321',
        vehicleSummary: 'Teste',
        rawPartsText: '1x Peça Física',
        isSimulation: true,
        items: [
          {
            lineId: 'l-sim-1',
            sku: '04',
            name: 'Peça Física',
            quantity: 2,
            unitPrice: 100,
            catalogProductId: 'prod-phys',
            catalogSku: '04',
          },
          {
            lineId: 'l-sim-2',
            sku: '05',
            name: 'Peça Demo',
            quantity: 3,
            unitPrice: 50,
            catalogProductId: 'prod-demo',
            catalogSku: '05',
          },
        ],
      },
      ADMIN_ACTOR
    );
    const sentSim = await executeCanonicalProposalSave(store, {
      canonicalId: 'quote-sim',
      expectedVersion: createdSim.record!.version,
      targetStatus: 'proposta_enviada_confirmada',
      items: createdSim.record!.items,
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: 'PIX',
      deliveryLeadTime: 'Imediato',
      actor: ADMIN_ACTOR,
    });
    const closedSim = await executeCanonicalStatusTransition(store, {
      canonicalId: 'quote-sim',
      targetStatus: 'venda_concluida',
      expectedVersion: sentSim.record!.version,
      actor: ADMIN_ACTOR,
    });
    assert.equal(closedSim.ok, true);
    assert.equal(store.collections.products.get('prod-phys')?.stock, 2);
    assert.equal(store.collections.products.get('prod-demo')?.stock, 8);
    assert.equal(closedSim.record?.stockDeducted, false);

    // Helper puro deductCatalogStockForOrder também bloqueia insuficiência sem clamp para 0
    const pureRes = deductCatalogStockForOrder(
      [
        {
          id: 'prod-phys',
          sku: '04',
          name: 'Peça',
          oem: 'X',
          category: 'Linha Leve',
          system: 'Motor',
          vehicleModel: 'Hilux',
          vehicleYear: '2022',
          application: 'X',
          stock: 2,
          stockStatus: 'Disponível para Cotação',
          demo: false,
        },
      ],
      [
        {
          lineId: 'l1',
          sku: '04',
          name: 'Peça',
          quantity: 5,
          catalogProductId: 'prod-phys',
          catalogSku: '04',
        },
      ]
    );
    assert.equal(pureRes.affectedProducts.length, 0);
    assert.equal(pureRes.deductionsSummary.length, 0);
    assert.equal(pureRes.updatedProducts[0].stock, 2);
  });

  it('executa estorno atômico na mesma transação ao cancelar venda concluída (com autorização + motivo + ID de operação)', async () => {
    const store = createInMemoryCanonicalAdapter({
      products: {
        'prod-rev': makeProductDoc({ id: 'prod-rev', sku: '06', stock: 12 }),
      },
    });

    const created = await executeCanonicalCreateQuote(
      store,
      {
        canonicalId: 'quote-rev',
        origin: 'erp_manual',
        customerName: 'Logística Norte',
        customerPhone: '21987654321',
        vehicleSummary: 'DAF XF 105',
        rawPartsText: '5x Sensor ABS',
        items: [
          {
            lineId: 'l-rev',
            sku: '06',
            name: 'Sensor ABS',
            quantity: 5,
            unitPrice: 310,
            catalogProductId: 'prod-rev',
            catalogSku: '06',
          },
        ],
      },
      ADMIN_ACTOR
    );
    const sent = await executeCanonicalProposalSave(store, {
      canonicalId: 'quote-rev',
      expectedVersion: created.record!.version,
      targetStatus: 'proposta_enviada_confirmada',
      items: created.record!.items,
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: 'PIX',
      deliveryLeadTime: 'Imediato',
      actor: ADMIN_ACTOR,
    });
    const closed = await executeCanonicalStatusTransition(store, {
      canonicalId: 'quote-rev',
      targetStatus: 'venda_concluida',
      expectedVersion: sent.record!.version,
      actor: ADMIN_ACTOR,
    });
    assert.equal(closed.ok, true);
    assert.equal(store.collections.products.get('prod-rev')?.stock, 7);
    assert.equal(closed.record?.stockDeducted, true);
    const deductionOpId = closed.record?.activeStockOperationId;
    assert.ok(deductionOpId && deductionOpId.startsWith('STK-DED-'));

    // Cancelar venda concluída SEM autorização/motivo deve ser bloqueado
    const unauthorizedCancel = await executeCanonicalStatusTransition(store, {
      canonicalId: 'quote-rev',
      targetStatus: 'cancelado',
      expectedVersion: closed.record!.version,
      actor: ADMIN_ACTOR,
    });
    assert.equal(unauthorizedCancel.ok, false);
    assert.equal(unauthorizedCancel.errorCode, 'AUTHORIZATION_REQUIRED');
    assert.equal(store.collections.products.get('prod-rev')?.stock, 7);

    // Cancelar venda concluída COM autorização e motivo estorna o estoque na mesma transação
    const authorizedCancel = await executeCanonicalStatusTransition(store, {
      canonicalId: 'quote-rev',
      targetStatus: 'cancelado',
      expectedVersion: closed.record!.version,
      actor: {
        ...ADMIN_ACTOR,
        authorizedByAdmin: true,
        reason: 'Cliente solicitou cancelamento antes da expedição.',
      },
    });
    assert.equal(authorizedCancel.ok, true);
    assert.equal(store.collections.products.get('prod-rev')?.stock, 12);
    assert.equal(authorizedCancel.record?.stockDeducted, false);
    assert.ok(authorizedCancel.stockOperationId?.startsWith('STK-REV-'));
    assert.equal(
      authorizedCancel.record?.lastStockReversalOperationId,
      authorizedCancel.stockOperationId
    );
    assert.equal(authorizedCancel.reversedStockSummary?.length, 1);
    assert.equal(authorizedCancel.reversedStockSummary?.[0].deductedQuantity, -5);
    assert.equal(authorizedCancel.reversedStockSummary?.[0].previousStock, 7);
    assert.equal(authorizedCancel.reversedStockSummary?.[0].newStock, 12);
    assert.ok(store.collections.stock_operations.get(authorizedCancel.stockOperationId!));
  });

  it('não marca estoque como baixado nem altera saldo quando ocorre falha de persistência na transação', async () => {
    const store = createInMemoryCanonicalAdapter({
      products: {
        'prod-fail': makeProductDoc({ id: 'prod-fail', sku: '07', stock: 9 }),
      },
    });

    const created = await executeCanonicalCreateQuote(
      store,
      {
        canonicalId: 'quote-fail',
        origin: 'erp_manual',
        customerName: 'Cliente Falha DB',
        customerPhone: '41991234567',
        vehicleSummary: 'Iveco Stralis',
        rawPartsText: '3x Mangote Intercooler',
        items: [
          {
            lineId: 'l-fail',
            sku: '07',
            name: 'Mangote Intercooler',
            quantity: 3,
            unitPrice: 180,
            catalogProductId: 'prod-fail',
            catalogSku: '07',
          },
        ],
      },
      ADMIN_ACTOR
    );
    const sent = await executeCanonicalProposalSave(store, {
      canonicalId: 'quote-fail',
      expectedVersion: created.record!.version,
      targetStatus: 'proposta_enviada_confirmada',
      items: created.record!.items,
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: 'PIX',
      deliveryLeadTime: 'Imediato',
      actor: ADMIN_ACTOR,
    });

    // Injeta falha atômica de commit na transação de venda
    store.failNextTransactionCommit = true;

    const failedClose = await executeCanonicalStatusTransition(store, {
      canonicalId: 'quote-fail',
      targetStatus: 'venda_concluida',
      expectedVersion: sent.record!.version,
      actor: ADMIN_ACTOR,
    });

    assert.equal(failedClose.ok, false);
    assert.equal(failedClose.errorCode, 'WRITE_ERROR');
    // Saldo do produto e documento da solicitação permanecem 100% íntegros (rollback completo)
    assert.equal(store.collections.products.get('prod-fail')?.stock, 9);
    assert.equal(
      store.collections.solicitacoes_orcamento.get('quote-fail')?.stockDeducted,
      false
    );
    assert.equal(
      store.collections.solicitacoes_orcamento.get('quote-fail')?.canonicalStatus,
      'proposta_enviada_confirmada'
    );
    assert.equal(store.collections.stock_operations.size, 0);
  });
});

describe('Missão 05/08 — Validação Estrita de Telefone Brasileiro, WhatsApp sem Falso Positivo e Resumo Comercial', () => {
  it('rejeita telefones vazios, fictícios ou inválidos e elimina completamente o fallback 5511999999999', () => {
    const invalidInputs = [
      '',
      '   ',
      '123',
      '00999999999',
      '11999999999',
      '5511999999999',
      '11123456789', // 11 dígitos sem 9 na frente
      '1112345678',  // 10 dígitos fixo iniciando em 1
      '99999999999',
    ];

    for (const bad of invalidInputs) {
      const check = validateBrazilianWhatsAppPhone(bad);
      assert.equal(check.valid, false, `Deveria rejeitar "${bad}"`);
      assert.equal(check.e164Digits, null);

      const link = buildValidatedWhatsAppLink(bad, 'Olá');
      assert.equal(link.ok, false);
      assert.equal(link.url, null);

      assert.equal(formatWhatsAppNumber55(bad), '');
      assert.equal(normalizePhone55(bad), '');
    }

    const orderWithEmptyPhone: Order = {
      id: 'o-empty',
      protocol: '#COT-EMPTY',
      customerName: 'Sem Telefone',
      customerPhone: '',
      cityState: 'SP',
      vehicleInfo: 'Scania',
      itemsCount: 1,
      status: 'Pendente de Análise',
      createdAt: '01/12/2026',
      items: [{ lineId: 'l1', sku: '01', name: 'Peça', quantity: 1, unitPrice: 100 }],
    };
    assert.equal(buildDirectOrderWhatsAppCtaLink(orderWithEmptyPhone), '');

    // Válidos: celular (11 dígitos) e fixo (10 dígitos), com ou sem DDI 55
    const validMobile = validateBrazilianWhatsAppPhone('(31) 99821-4450');
    assert.equal(validMobile.valid, true);
    assert.equal(validMobile.e164Digits, '5531998214450');
    assert.equal(validMobile.lineType, 'mobile');

    const validWith55 = validateBrazilianWhatsAppPhone('+55 11 98765-4321');
    assert.equal(validWith55.valid, true);
    assert.equal(validWith55.e164Digits, '5511987654321');

    const validLandline = validateBrazilianWhatsAppPhone('(11) 3245-8890');
    assert.equal(validLandline.valid, true);
    assert.equal(validLandline.e164Digits, '551132458890');
    assert.equal(validLandline.lineType, 'landline');

    const goodLink = buildValidatedWhatsAppLink('(31) 99821-4450', 'Proposta #COT-1');
    assert.equal(goodLink.ok, true);
    assert.ok(goodLink.url?.startsWith('https://wa.me/5531998214450?text='));
  });

  it('nunca marca proposta como respondida ao salvar/copiar/abrir WhatsApp — exige confirmação explícita do operador', async () => {
    // Verifica projeção legada dos status canônicos
    assert.equal(projectCanonicalToLegacySolicitacaoStatus('proposta_preparada'), 'pendente');
    assert.equal(projectCanonicalToLegacySolicitacaoStatus('proposta_disponibilizada'), 'pendente');
    assert.equal(projectCanonicalToLegacyOrderStatus('proposta_disponibilizada'), 'Pendente de Análise');
    assert.equal(
      projectCanonicalToLegacySolicitacaoStatus('proposta_enviada_confirmada'),
      'respondido'
    );
    assert.equal(
      projectCanonicalToLegacyOrderStatus('proposta_enviada_confirmada'),
      'Orçamento Respondido no WhatsApp'
    );

    const store = createInMemoryCanonicalAdapter();
    const created = await executeCanonicalCreateQuote(
      store,
      {
        canonicalId: 'quote-wa-confirm',
        origin: 'site_landing',
        customerName: 'Transportes Minas',
        customerPhone: '31998214450',
        vehicleSummary: 'Mercedes Actros 2651',
        rawPartsText: '2x Correia Poly-V',
      },
      ADMIN_ACTOR
    );

    const items: CanonicalItem[] = [
      {
        lineId: 'line-1',
        sku: '08',
        name: 'Correia Poly-V',
        quantity: 2,
        unitPrice: 145,
        unitCost: 85,
      },
    ];

    // Passo 1: Salvar proposta (proposta_preparada) -> NÃO enviada
    const prepared = await executeCanonicalProposalSave(store, {
      canonicalId: 'quote-wa-confirm',
      expectedVersion: created.record!.version,
      targetStatus: 'proposta_preparada',
      items,
      discountPercent: 10,
      freightCost: 30,
      paymentTerms: 'PIX à vista',
      deliveryLeadTime: '24 horas',
      actor: ADMIN_ACTOR,
    });
    assert.equal(prepared.ok, true);
    assert.equal(prepared.record?.canonicalStatus, 'proposta_preparada');
    assert.equal(
      store.collections.solicitacoes_orcamento.get('quote-wa-confirm')?.status,
      'pendente'
    );
    assert.equal(prepared.record?.proposal.sentConfirmedAt, undefined);

    // Passo 2: Copiar / Abrir WhatsApp (proposta_disponibilizada) -> ainda NÃO confirmada como respondida
    const disponibilizada = await executeCanonicalProposalSave(store, {
      canonicalId: 'quote-wa-confirm',
      expectedVersion: prepared.record!.version,
      targetStatus: 'proposta_disponibilizada',
      items,
      discountPercent: 10,
      freightCost: 30,
      paymentTerms: 'PIX à vista',
      deliveryLeadTime: '24 horas',
      actor: ADMIN_ACTOR,
    });
    assert.equal(disponibilizada.ok, true);
    assert.equal(disponibilizada.record?.canonicalStatus, 'proposta_disponibilizada');
    assert.equal(
      store.collections.solicitacoes_orcamento.get('quote-wa-confirm')?.status,
      'pendente'
    );
    assert.equal(disponibilizada.record?.proposal.sentConfirmedAt, undefined);

    // Resumo comercial pós-salvamento orienta próxima ação explícita
    const financials = calculateProposalFinancials(
      items.map((it, idx) => ({ ...it, lineId: it.lineId || `line-${idx + 1}` })),
      10,
      30
    );
    const summaryBeforeConfirm = buildCommercialProposalSummary({
      proposalVersionNumber: disponibilizada.record!.proposal.proposalVersionNumber || 1,
      savedAt: disponibilizada.record!.updatedAt,
      canonicalStatus: disponibilizada.record!.canonicalStatus,
      statusLabel: CANONICAL_STATUS_METADATA.proposta_disponibilizada.label,
      financials,
      paymentTerms: 'PIX à vista',
      deliveryLeadTime: '24 horas',
      customerPhone: '31998214450',
      whatsappOpenedLocally: true,
    });
    assert.equal(summaryBeforeConfirm.finalTotal, 291); // (2*145 = 290) - 29 + 30 = 291
    assert.equal(summaryBeforeConfirm.discountAmount, 29);
    assert.equal(summaryBeforeConfirm.freightCost, 30);
    assert.equal(summaryBeforeConfirm.paymentTerms, 'PIX à vista');
    assert.equal(summaryBeforeConfirm.deliveryLeadTime, '24 horas');
    assert.equal(summaryBeforeConfirm.items.length, 1);
    assert.match(summaryBeforeConfirm.nextRequiredAction, /Confirmar envio realizado/i);

    // Passo 3: Operador clica explicitamente em "Confirmar envio realizado"
    const confirmed = await executeCanonicalProposalSave(store, {
      canonicalId: 'quote-wa-confirm',
      expectedVersion: disponibilizada.record!.version,
      targetStatus: 'proposta_enviada_confirmada',
      items,
      discountPercent: 10,
      freightCost: 30,
      paymentTerms: 'PIX à vista',
      deliveryLeadTime: '24 horas',
      actor: ADMIN_ACTOR,
    });
    assert.equal(confirmed.ok, true);
    assert.equal(confirmed.record?.canonicalStatus, 'proposta_enviada_confirmada');
    assert.equal(
      store.collections.solicitacoes_orcamento.get('quote-wa-confirm')?.status,
      'respondido'
    );
    assert.ok(confirmed.record?.proposal.sentConfirmedAt);
    assert.equal(confirmed.record?.proposal.sentConfirmedBy, ADMIN_ACTOR.email);
    assert.equal(
      confirmed.record?.proposal.sentConfirmedChannel,
      'whatsapp_manual_confirmed'
    );
  });
});
