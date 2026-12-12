import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Product } from './erpLogic';
import {
  buildInitialReviewLines,
  buildSupplierLinksFromHistory,
  buildSupplierProductLinkId,
  computeSuggestedSalePriceFromCost,
  matchNfeItemsToCatalog,
  normalizeFirestorePurchaseInvoice,
  normalizeFirestoreSupplierProductLink,
  parseNfeXml,
  planPurchaseInvoiceStockReversal,
  toFirestorePurchaseInvoicePayload,
  toFirestoreSupplierProductLinkPayload,
  type PurchaseInvoiceRecord,
  type SupplierProductLink,
} from './nfeXmlImporter';
import {
  buildPayablesFromPurchaseInvoice,
  planPurchaseInvoiceFinancialSync,
  type FinancialEntry,
} from './financialModule';

const SAMPLE_ACCESS_KEY = '35260512345678000199550010000098761000098765';

const SAMPLE_MULTI_INSTALLMENT_XML = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe${SAMPLE_ACCESS_KEY}" versao="4.00">
      <ide>
        <natOp>VENDA DE MERCADORIA</natOp>
        <mod>55</mod>
        <serie>1</serie>
        <nNF>9876</nNF>
        <dhEmi>2026-05-10T10:15:00-03:00</dhEmi>
      </ide>
      <emit>
        <CNPJ>12345678000199</CNPJ>
        <xNome>HIDRAULICA INDUSTRIAL BRASIL LTDA</xNome>
        <xFant>HIDRABRAS</xFant>
      </emit>
      <det nItem="1">
        <prod>
          <cProd>MANG-R2AT-12</cProd>
          <cEAN>SEM GTIN</cEAN>
          <xProd>MANGUEIRA HIDRAULICA R2AT 1/2 ROLO 50M</xProd>
          <NCM>40092110</NCM>
          <CFOP>5102</CFOP>
          <uCom>RL</uCom>
          <qCom>2.0000</qCom>
          <vUnCom>900.00</vUnCom>
          <vProd>1800.00</vProd>
        </prod>
        <imposto>
          <ICMS><ICMS00><orig>0</orig></ICMS00></ICMS>
        </imposto>
      </det>
      <det nItem="2">
        <prod>
          <cProd>TERM-JIC-12</cProd>
          <cEAN>SEM GTIN</cEAN>
          <xProd>TERMINAL PRENSADO JIC 1/2 FEMEA</xProd>
          <NCM>73079900</NCM>
          <CFOP>5102</CFOP>
          <uCom>PC</uCom>
          <qCom>40.0000</qCom>
          <vUnCom>15.00</vUnCom>
          <vProd>600.00</vProd>
        </prod>
        <imposto>
          <ICMS><ICMS00><orig>0</orig></ICMS00></ICMS>
        </imposto>
      </det>
      <total>
        <ICMSTot>
          <vProd>2400.00</vProd>
          <vFrete>0.00</vFrete>
          <vSeg>0.00</vSeg>
          <vDesc>0.00</vDesc>
          <vIPI>0.00</vIPI>
          <vST>0.00</vST>
          <vOutro>0.00</vOutro>
          <vNF>2400.00</vNF>
        </ICMSTot>
      </total>
      <cobr>
        <fat>
          <nFat>9876</nFat>
          <vOrig>2400.00</vOrig>
          <vLiq>2400.00</vLiq>
        </fat>
        <dup>
          <nDup>001</nDup>
          <dVenc>2026-06-09</dVenc>
          <vDup>800.00</vDup>
        </dup>
        <dup>
          <nDup>002</nDup>
          <dVenc>2026-07-09</dVenc>
          <vDup>800.00</vDup>
        </dup>
        <dup>
          <nDup>003</nDup>
          <dVenc>2026-08-08</dVenc>
          <vDup>800.00</vDup>
        </dup>
      </cobr>
      <pag>
        <detPag>
          <tPag>15</tPag>
          <vPag>2400.00</vPag>
        </detPag>
      </pag>
    </infNFe>
  </NFe>
</nfeProc>`;

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: '000010',
    sku: '000010',
    name: 'MANGUEIRA HIDRAULICA R2AT 1/2 (METRO)',
    oem: 'R2AT-08-INTERNO',
    category: 'Linha Pesada',
    system: 'Sistema Hidráulico',
    vehicleModel: 'Linha Multimarcas',
    vehicleYear: 'Todos',
    licensePlate: '',
    chassis: '',
    application: 'Aplicação hidráulica geral',
    stock: 120,
    stockStatus: 'Disponível para Cotação',
    demo: false,
    ...overrides,
  };
}

describe('Etapa 1 — NF-e de Compra Inteligente', () => {
  it('extrai parcelas reais (<cobr><dup>) e forma de pagamento do XML da NF-e', () => {
    const parsed = parseNfeXml(SAMPLE_MULTI_INSTALLMENT_XML);
    assert.equal(parsed.invoiceNumber, '9876');
    assert.equal(parsed.paymentMethodHint, 'Boleto Bancário');
    assert.deepEqual(parsed.installments, [
      { number: '001', dueDate: '2026-06-09', amount: 800 },
      { number: '002', dueDate: '2026-07-09', amount: 800 },
      { number: '003', dueDate: '2026-08-08', amount: 800 },
    ]);
  });

  it('gera 1 Conta a Pagar por duplicata real com vencimento exato e cancela todas ao excluir a NF-e', () => {
    const parsed = parseNfeXml(SAMPLE_MULTI_INSTALLMENT_XML);
    const invoiceRecord: PurchaseInvoiceRecord = {
      id: `NFE-${SAMPLE_ACCESS_KEY}`,
      accessKey: parsed.accessKey,
      invoiceNumber: parsed.invoiceNumber,
      series: parsed.series,
      issueDate: parsed.issueDate,
      issueMonth: parsed.issueMonth,
      supplierName: parsed.supplier.name,
      supplierCnpj: parsed.supplier.cnpj,
      productsTotal: parsed.productsTotal,
      freightTotal: parsed.freightTotal,
      taxesAndOtherTotal: parsed.taxesAndOtherTotal,
      discountTotal: parsed.discountTotal,
      totalAmount: parsed.totalAmount,
      installments: parsed.installments,
      paymentMethodHint: parsed.paymentMethodHint,
      itemsCount: 2,
      linkedItemsCount: 1,
      createdItemsCount: 1,
      ignoredItemsCount: 0,
      totalStockAdded: 140,
      items: [],
      importedByUid: 'admin-1',
      importedAt: '2026-05-10T14:00:00.000Z',
    };

    const payables = buildPayablesFromPurchaseInvoice(
      invoiceRecord,
      30,
      '2026-05-10T14:00:00.000Z'
    );
    assert.equal(payables.length, 3);
    assert.deepEqual(
      payables.map((p) => p.id),
      [
        `FIN-NFE-${invoiceRecord.id}-P1`,
        `FIN-NFE-${invoiceRecord.id}-P2`,
        `FIN-NFE-${invoiceRecord.id}-P3`,
      ]
    );
    assert.deepEqual(
      payables.map((p) => p.dueDate),
      ['2026-06-09', '2026-07-09', '2026-08-08']
    );
    assert.equal(
      payables.every((p) => p.amount === 800),
      true
    );
    assert.equal(
      payables.every((p) => p.paymentMethod === 'Boleto Bancário'),
      true
    );
    assert.equal(payables[1].installmentNumber, 2);
    assert.equal(payables[1].installmentTotal, 3);

    const importPlan = planPurchaseInvoiceFinancialSync({
      invoice: invoiceRecord,
      action: 'imported',
      existingEntries: [],
      nowIso: '2026-05-10T14:00:00.000Z',
    });
    assert.equal(importPlan.upsert.length, 3);
    assert.equal(importPlan.cancel.length, 0);

    const deletePlan = planPurchaseInvoiceFinancialSync({
      invoice: invoiceRecord,
      action: 'deleted',
      existingEntries: importPlan.upsert as FinancialEntry[],
      nowIso: '2026-05-11T09:00:00.000Z',
    });
    assert.equal(deletePlan.upsert.length, 0);
    assert.equal(deletePlan.cancel.length, 3);
    assert.equal(
      deletePlan.cancel.every((c) => c.status === 'canceled'),
      true
    );
  });

  it('preserva installments e paymentMethodHint na serialização/normalização do Firestore', () => {
    const parsed = parseNfeXml(SAMPLE_MULTI_INSTALLMENT_XML);
    const record: PurchaseInvoiceRecord = {
      id: `NFE-${SAMPLE_ACCESS_KEY}`,
      accessKey: parsed.accessKey,
      invoiceNumber: parsed.invoiceNumber,
      series: parsed.series,
      issueDate: parsed.issueDate,
      issueMonth: parsed.issueMonth,
      supplierName: parsed.supplier.name,
      productsTotal: parsed.productsTotal,
      freightTotal: 0,
      taxesAndOtherTotal: 0,
      discountTotal: 0,
      totalAmount: parsed.totalAmount,
      installments: parsed.installments,
      paymentMethodHint: parsed.paymentMethodHint,
      itemsCount: 1,
      linkedItemsCount: 1,
      createdItemsCount: 0,
      ignoredItemsCount: 0,
      totalStockAdded: 100,
      items: [
        {
          itemNumber: 1,
          supplierCode: 'MANG-R2AT-12',
          name: 'MANGUEIRA R2AT 1/2',
          unit: 'RL',
          xmlQuantity: 2,
          conversionFactor: 50,
          stockAdded: 100,
          unitPrice: 900,
          effectiveUnitCost: 18,
          action: 'link_existing',
          productId: '000010',
          productSku: '000010',
        },
      ],
      importedByUid: 'admin-1',
      importedAt: '2026-05-10T14:00:00.000Z',
    };

    const payload = toFirestorePurchaseInvoicePayload(record);
    const normalized = normalizeFirestorePurchaseInvoice(
      String(payload.id),
      payload
    );
    assert.deepEqual(normalized.installments, parsed.installments);
    assert.equal(normalized.paymentMethodHint, 'Boleto Bancário');
  });

  it('restaura peça vinculada, fator de conversão (1 RL = 50 MT) e calcula preço de venda sugerido por markup', () => {
    const parsed = parseNfeXml(SAMPLE_MULTI_INSTALLMENT_XML);
    const catalog: Product[] = [
      makeProduct({
        id: '000010',
        sku: '000010',
        oem: 'COD-TOTALMENTE-DIFERENTE',
        name: 'MANGUEIRA ALTA PRESSAO 1/2 POL',
        referencePrice: 36,
      }),
    ];

    const savedLink: SupplierProductLink = {
      id: buildSupplierProductLinkId('12345678000199', 'MANG-R2AT-12'),
      supplierCnpjDigits: '12345678000199',
      supplierName: 'HIDRAULICA INDUSTRIAL BRASIL LTDA',
      supplierCode: 'MANG-R2AT-12',
      supplierCodeNorm: 'MANGR2AT12',
      supplierUnit: 'RL',
      productId: '000010',
      productSku: '000010',
      conversionFactor: 50,
      lastUnitCost: 18,
      lastSalePrice: 36,
      updatedAt: '2026-04-01T12:00:00.000Z',
    };

    const fsPayload = toFirestoreSupplierProductLinkPayload(savedLink);
    const restoredLink = normalizeFirestoreSupplierProductLink(
      String(fsPayload.id),
      fsPayload
    );
    assert.ok(restoredLink);
    assert.equal(restoredLink.conversionFactor, 50);

    const suggestions = matchNfeItemsToCatalog(parsed.items, catalog, {
      supplierCnpjDigits: parsed.supplier.cnpjDigits,
      supplierLinks: [restoredLink],
    });

    assert.equal(suggestions[0].suggestedAction, 'link_existing');
    assert.equal(suggestions[0].matchedProductId, '000010');
    assert.equal(suggestions[0].suggestedConversionFactor, 50);
    assert.equal(suggestions[0].memorizedLink, true);

    const reviewLines = buildInitialReviewLines(parsed, catalog, {
      supplierLinks: [restoredLink],
      defaultMarkupPercent: 60,
    });

    assert.equal(reviewLines[0].conversionFactor, 50);
    assert.equal(reviewLines[0].memorizedLink, true);
    assert.equal(reviewLines[0].suggestedSalePrice, 36);
    assert.equal(reviewLines[0].updateSalePrice, false);

    assert.equal(reviewLines[1].action, 'create_new');
    assert.equal(
      reviewLines[1].suggestedSalePrice,
      computeSuggestedSalePriceFromCost(15, 60)
    );
    assert.equal(reviewLines[1].suggestedSalePrice, 24);
    assert.equal(reviewLines[1].updateSalePrice, true);
  });

  it('deriva memória inicial a partir do histórico de NF-es já importadas (sem cold-start)', () => {
    const historicalInvoice: PurchaseInvoiceRecord = {
      id: 'NFE-HIST-1',
      accessKey: SAMPLE_ACCESS_KEY,
      invoiceNumber: '1001',
      series: '1',
      issueDate: '2026-03-01',
      issueMonth: '2026-03',
      supplierName: 'HIDRABRAS',
      supplierCnpj: '12.345.678/0001-99',
      productsTotal: 900,
      freightTotal: 0,
      taxesAndOtherTotal: 0,
      discountTotal: 0,
      totalAmount: 900,
      itemsCount: 1,
      linkedItemsCount: 1,
      createdItemsCount: 0,
      ignoredItemsCount: 0,
      totalStockAdded: 50,
      items: [
        {
          itemNumber: 1,
          supplierCode: 'MANG-R2AT-12',
          name: 'MANGUEIRA ROLO 50M',
          unit: 'RL',
          xmlQuantity: 1,
          conversionFactor: 50,
          stockAdded: 50,
          unitPrice: 900,
          effectiveUnitCost: 18,
          action: 'link_existing',
          productId: '000010',
          productSku: '000010',
        },
      ],
      importedByUid: 'admin-1',
      importedAt: '2026-03-01T10:00:00.000Z',
    };

    const links = buildSupplierLinksFromHistory([historicalInvoice]);
    assert.equal(links.length, 1);
    assert.equal(links[0].productId, '000010');
    assert.equal(links[0].conversionFactor, 50);
  });

  it('estorna quantidades fracionárias e trava em 0 sem negativar quando parte do estoque já foi vendida', () => {
    const products: Product[] = [
      makeProduct({ id: '000010', sku: '000010', stock: 120.5 }),
      makeProduct({
        id: '000020',
        sku: '000020',
        name: 'TERMINAL JIC',
        stock: 12,
      }),
    ];

    const invoice: PurchaseInvoiceRecord = {
      id: `NFE-${SAMPLE_ACCESS_KEY}`,
      accessKey: SAMPLE_ACCESS_KEY,
      invoiceNumber: '9876',
      series: '1',
      issueDate: '2026-05-10',
      issueMonth: '2026-05',
      supplierName: 'HIDRABRAS',
      productsTotal: 2400,
      freightTotal: 0,
      taxesAndOtherTotal: 0,
      discountTotal: 0,
      totalAmount: 2400,
      itemsCount: 3,
      linkedItemsCount: 2,
      createdItemsCount: 0,
      ignoredItemsCount: 1,
      totalStockAdded: 125.5,
      items: [
        {
          itemNumber: 1,
          supplierCode: 'MANG-R2AT-12',
          name: 'MANGUEIRA',
          unit: 'RL',
          xmlQuantity: 2.01,
          conversionFactor: 50,
          stockAdded: 100.5,
          unitPrice: 900,
          effectiveUnitCost: 18,
          action: 'link_existing',
          productId: '000010',
          productSku: '000010',
        },
        {
          itemNumber: 2,
          supplierCode: 'TERM-JIC-12',
          name: 'TERMINAL',
          unit: 'PC',
          xmlQuantity: 25,
          conversionFactor: 1,
          stockAdded: 25,
          unitPrice: 15,
          effectiveUnitCost: 15,
          action: 'link_existing',
          productId: '000020',
          productSku: '000020',
        },
        {
          itemNumber: 3,
          supplierCode: 'BRINDE',
          name: 'CATALOGO IMPRESSO',
          unit: 'UN',
          xmlQuantity: 1,
          conversionFactor: 1,
          stockAdded: 0,
          unitPrice: 0,
          effectiveUnitCost: 0,
          action: 'ignore',
        },
      ],
      importedByUid: 'admin-1',
      importedAt: '2026-05-10T14:00:00.000Z',
    };

    const plan = planPurchaseInvoiceStockReversal(invoice, products);
    assert.equal(plan.items.length, 2);
    assert.equal(plan.totalRequestedUnits, 125.5);
    assert.equal(plan.totalAppliedUnits, 112.5);
    assert.equal(plan.clampedCount, 1);

    const mangRev = plan.items.find((i) => i.productId === '000010');
    assert.ok(mangRev);
    assert.equal(mangRev.previousStock, 120.5);
    assert.equal(mangRev.appliedReversal, 100.5);
    assert.equal(mangRev.nextStock, 20);
    assert.equal(mangRev.clampedToZero, false);
    assert.equal(mangRev.updatedProduct.stock, 20);
    assert.equal(mangRev.updatedProduct.stockStatus, 'Disponível para Cotação');

    const termRev = plan.items.find((i) => i.productId === '000020');
    assert.ok(termRev);
    assert.equal(termRev.previousStock, 12);
    assert.equal(termRev.requestedReversal, 25);
    assert.equal(termRev.appliedReversal, 12);
    assert.equal(termRev.nextStock, 0);
    assert.equal(termRev.clampedToZero, true);
    assert.equal(termRev.updatedProduct.stock, 0);
    assert.equal(termRev.updatedProduct.stockStatus, 'Sob Encomenda');
  });
});
