import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SUGGESTED_OPERATION_NATURES,
  convertSupplierCfopToEntryCfop,
  formatCestCode,
  inferOperationDirectionFromCfop,
  isValidCestCode,
  isValidCsosnCode,
  normalizeFirestoreOperationNature,
  suggestEntryOperationNature,
  suggestProductSaleFiscalDefaults,
  toFirestoreOperationNaturePayload,
  validateOperationNatureDraft,
  type OperationNatureItem,
} from './auxiliaryRegistrations';
import {
  normalizeFirestoreProduct,
  toFirestoreProductPayload,
  validateProductInput,
} from './erpLogic';
import {
  normalizeFirestorePublicBid,
  toFirestorePublicBidPayload,
  type PublicBidItem,
} from './biddingModule';
import {
  generatePurchaseInvoicesCsv,
  normalizeFirestorePurchaseInvoice,
  parseNfeXml,
  toFirestorePurchaseInvoicePayload,
  type PurchaseInvoiceRecord,
} from './nfeXmlImporter';

test('convertSupplierCfopToEntryCfop converts common autopeças supplier CFOPs accurately', () => {
  assert.equal(convertSupplierCfopToEntryCfop('5102'), '1102');
  assert.equal(convertSupplierCfopToEntryCfop('5405'), '1403');
  assert.equal(convertSupplierCfopToEntryCfop('5401'), '1403');
  assert.equal(convertSupplierCfopToEntryCfop('5403'), '1403');
  assert.equal(convertSupplierCfopToEntryCfop('6102'), '2102');
  assert.equal(convertSupplierCfopToEntryCfop('6404'), '2403');
  assert.equal(convertSupplierCfopToEntryCfop('5910'), '1910');
  assert.equal(convertSupplierCfopToEntryCfop('6910'), '2910');
  assert.equal(convertSupplierCfopToEntryCfop('1102'), '1102');
  assert.equal(convertSupplierCfopToEntryCfop('2403'), '2403');
  assert.equal(convertSupplierCfopToEntryCfop('5949'), '1949');
  assert.equal(convertSupplierCfopToEntryCfop(''), '');
});

test('inferOperationDirectionFromCfop distinguishes entrada (1/2/3) vs saida (5/6/7)', () => {
  assert.equal(inferOperationDirectionFromCfop('1102'), 'entrada');
  assert.equal(inferOperationDirectionFromCfop('2403'), 'entrada');
  assert.equal(inferOperationDirectionFromCfop('3102'), 'entrada');
  assert.equal(inferOperationDirectionFromCfop('5102'), 'saida');
  assert.equal(inferOperationDirectionFromCfop('6404'), 'saida');
  assert.equal(inferOperationDirectionFromCfop('7101'), 'saida');
});

test('suggestEntryOperationNature picks matching entry nature from catalog based on predominant supplier CFOP', () => {
  const now = '2026-12-10T10:00:00.000Z';
  const catalog: OperationNatureItem[] = SUGGESTED_OPERATION_NATURES.map(
    (tpl, i) => ({
      id: `NAT-${tpl.cfop}-${i + 1}`,
      ...tpl,
      createdAt: now,
      updatedAt: now,
    })
  );

  assert.equal(catalog.length, 12);

  const stSuggestion = suggestEntryOperationNature(
    ['5405', '5405', '5102'],
    catalog
  );
  assert.equal(stSuggestion.entryCfop, '1403');
  assert.equal(stSuggestion.matchedNature?.cfop, '1403');
  assert.equal(stSuggestion.matchedNature?.direction, 'entrada');

  const interstateSuggestion = suggestEntryOperationNature(['6102'], catalog);
  assert.equal(interstateSuggestion.entryCfop, '2102');
  assert.equal(interstateSuggestion.matchedNature?.cfop, '2102');
});

test('suggestProductSaleFiscalDefaults infers ST vs Tributada defaults from purchase XML', () => {
  const stDefaults = suggestProductSaleFiscalDefaults({
    supplierCfop: '5405',
    cest: '0100100',
  });
  assert.equal(stDefaults.defaultCsosn, '500');
  assert.equal(stDefaults.defaultCfop, '5405');

  const normalDefaults = suggestProductSaleFiscalDefaults({
    supplierCfop: '5102',
  });
  assert.equal(normalDefaults.defaultCsosn, '102');
  assert.equal(normalDefaults.defaultCfop, '5102');
});

test('OperationNatureItem roundtrip preserves new fiscal matrix fields and supports legacy docs', () => {
  const validationOk = validateOperationNatureDraft({
    description: 'Compra para Comercialização (ST)',
    cfop: '1403',
    type: 'peca',
    direction: 'entrada',
    nfePurpose: 'normal',
    defaultCsosn: '500',
    notes: 'Peças sujeitas a ICMS-ST.',
  });
  assert.equal(validationOk.valid, true);

  const validationBad = validateOperationNatureDraft({
    description: 'Venda',
    cfop: '5102',
    type: 'peca',
    defaultCsosn: '9', // inválido (menos de 2 dígitos)
  });
  assert.equal(validationBad.valid, false);

  const payload = toFirestoreOperationNaturePayload({
    id: 'NAT-1403',
    description: 'Compra para Comercialização (ST)',
    cfop: '1403',
    type: 'peca',
    direction: 'entrada',
    nfePurpose: 'normal',
    defaultCsosn: '500',
    movesStock: true,
    generatesFinancial: true,
    notes: 'Nota de teste',
    active: true,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
  });
  assert.equal(payload.direction, 'entrada');
  assert.equal(payload.nfePurpose, 'normal');
  assert.equal(payload.defaultCsosn, '500');
  assert.equal(payload.movesStock, true);
  assert.equal(payload.generatesFinancial, true);

  const restored = normalizeFirestoreOperationNature('NAT-1403', payload);
  assert.ok(restored);
  assert.equal(restored.direction, 'entrada');
  assert.equal(restored.defaultCsosn, '500');

  // Legacy doc without new fields still normalizes with inferred direction
  const legacy = normalizeFirestoreOperationNature('NAT-LEGACY', {
    id: 'NAT-LEGACY',
    description: 'VENDA DE MERCADORIA',
    cfop: '5102',
    type: 'peca',
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
  assert.ok(legacy);
  assert.equal(legacy.direction, 'saida');
  assert.equal(legacy.nfePurpose, 'normal');
});

test('Product fiscal profile roundtrip and validation for NCM, CEST, origin, CSOSN, CFOP, unit', () => {
  assert.equal(formatCestCode('0100100'), '01.001.00');
  assert.equal(isValidCestCode('01.001.00'), true);
  assert.equal(isValidCestCode('123'), false);
  assert.equal(isValidCsosnCode('500'), true);
  assert.equal(isValidCsosnCode('60'), true);
  assert.equal(isValidCsosnCode('5'), false);

  const validCheck = validateProductInput({
    sku: '00001',
    name: 'Filtro de Óleo Hidráulico',
    oem: 'WO-612',
    category: 'Caminhões / Linha Pesada',
    system: 'Filtros',
    vehicleModel: 'Mercedes-Benz Atego',
    vehicleYear: '2018 a 2024',
    application: 'Caminhões Mercedes-Benz Atego',
    ncm: '8421.23.00',
    cest: '01.001.00',
    fiscalOrigin: '0',
    defaultCsosn: '500',
    defaultCfop: '5405',
    fiscalUnit: 'PC',
    stock: 10,
  });
  assert.equal(validCheck.valid, true);

  const invalidCest = validateProductInput({
    sku: '00001',
    name: 'Filtro de Óleo Hidráulico',
    oem: 'WO-612',
    category: 'Caminhões / Linha Pesada',
    system: 'Filtros',
    vehicleModel: 'Mercedes-Benz Atego',
    vehicleYear: '2018 a 2024',
    application: 'Caminhões Mercedes-Benz Atego',
    cest: '1234',
    stock: 10,
  });
  assert.equal(invalidCest.valid, false);
  assert.ok(invalidCest.errors.cest);

  const payload = toFirestoreProductPayload({
    id: '00001',
    sku: '00001',
    name: 'Filtro de Óleo Hidráulico',
    oem: 'WO-612',
    category: 'Caminhões / Linha Pesada',
    system: 'Filtros',
    application: 'Caminhões Mercedes-Benz Atego',
    stock: 10,
    demo: false,
    ncm: '8421.23.00',
    cest: '01.001.00',
    fiscalOrigin: '0',
    defaultCsosn: '500',
    defaultCfop: '5405',
    fiscalUnit: 'pc',
  });
  assert.equal(payload.ncm, '84212300');
  assert.equal(payload.cest, '0100100');
  assert.equal(payload.fiscalOrigin, '0');
  assert.equal(payload.defaultCsosn, '500');
  assert.equal(payload.defaultCfop, '5405');
  assert.equal(payload.fiscalUnit, 'PC');

  const restored = normalizeFirestoreProduct(
    '00001',
    payload as unknown as Record<string, unknown>
  );
  assert.equal(restored.cest, '0100100');
  assert.equal(restored.fiscalOrigin, '0');
  assert.equal(restored.defaultCsosn, '500');
  assert.equal(restored.defaultCfop, '5405');
  assert.equal(restored.fiscalUnit, 'PC');
});

test('PublicBidItem preserves optional NF-e Operation Nature and CFOP through Firestore serialization', () => {
  const bid: PublicBidItem = {
    id: 'LIC-TEST-01',
    processNumber: 'PE 14/2026',
    modality: 'pregao_eletronico',
    status: 'empenhado',
    objectSummary: 'Aquisição de filtros e mangueiras para frota municipal',
    agencyName: 'Prefeitura Municipal de Chapadinha',
    proposalValidityDays: 60,
    operationNatureId: 'NAT-5405',
    operationNatureDescription: 'Venda de Mercadoria (ST)',
    operationCfop: '5405',
    operationNatureType: 'peca',
    items: [],
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
  };

  const payload = toFirestorePublicBidPayload(bid);
  assert.equal(payload.operationNatureId, 'NAT-5405');
  assert.equal(payload.operationNatureDescription, 'Venda de Mercadoria (ST)');
  assert.equal(payload.operationCfop, '5405');
  assert.equal(payload.operationNatureType, 'peca');

  const restored = normalizeFirestorePublicBid('LIC-TEST-01', payload);
  assert.ok(restored);
  assert.equal(restored.operationCfop, '5405');
  assert.equal(restored.operationNatureDescription, 'Venda de Mercadoria (ST)');
});

test('parseNfeXml extracts CEST, orig, entryCfop and PurchaseInvoiceRecord serializes entry fiscal classification & CSV', () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe21261212345678000199550010000123451000123456" versao="4.00">
      <ide>
        <natOp>VENDA DE MERCADORIA COM ST</natOp>
        <serie>1</serie>
        <nNF>12345</nNF>
        <dhEmi>2026-12-10T09:30:00-03:00</dhEmi>
      </ide>
      <emit>
        <CNPJ>12345678000199</CNPJ>
        <xNome>DISTRIBUIDORA AUTOPECAS NORDESTE LTDA</xNome>
      </emit>
      <det nItem="1">
        <prod>
          <cProd>FLT-990</cProd>
          <cEAN>7891234567890</cEAN>
          <xProd>FILTRO COMBUSTIVEL DIESEL</xProd>
          <NCM>84212300</NCM>
          <CEST>0100100</CEST>
          <CFOP>5405</CFOP>
          <uCom>PC</uCom>
          <qCom>5.0000</qCom>
          <vUnCom>40.00</vUnCom>
          <vProd>200.00</vProd>
        </prod>
        <imposto>
          <ICMS>
            <ICMS60>
              <orig>0</orig>
              <CST>60</CST>
            </ICMS60>
          </ICMS>
        </imposto>
      </det>
      <total>
        <ICMSTot>
          <vProd>200.00</vProd>
          <vFrete>0.00</vFrete>
          <vDesc>0.00</vDesc>
          <vNF>200.00</vNF>
        </ICMSTot>
      </total>
    </infNFe>
  </NFe>
</nfeProc>`;

  const parsed = parseNfeXml(sampleXml);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].ncm, '84212300');
  assert.equal(parsed.items[0].cest, '0100100');
  assert.equal(parsed.items[0].fiscalOrigin, '0');
  assert.equal(parsed.items[0].cfop, '5405');
  assert.equal(parsed.items[0].entryCfop, '1403');

  const record: PurchaseInvoiceRecord = {
    id: 'NFE-21261212345678000199550010000123451000123456',
    accessKey: parsed.accessKey,
    invoiceNumber: parsed.invoiceNumber,
    series: parsed.series,
    issueDate: parsed.issueDate,
    issueMonth: parsed.issueMonth,
    operationNature: parsed.operationNature,
    entryOperationNatureId: 'NAT-1403',
    entryOperationNatureDescription: 'Compra para Comercialização (ST)',
    entryCfop: '1403',
    supplierName: parsed.supplier.name,
    supplierCnpj: parsed.supplier.cnpj,
    productsTotal: 200,
    freightTotal: 0,
    taxesAndOtherTotal: 0,
    discountTotal: 0,
    totalAmount: 200,
    itemsCount: 1,
    linkedItemsCount: 0,
    createdItemsCount: 1,
    ignoredItemsCount: 0,
    totalStockAdded: 5,
    items: [
      {
        itemNumber: 1,
        supplierCode: 'FLT-990',
        name: 'FILTRO COMBUSTIVEL DIESEL',
        ncm: '84212300',
        cest: '0100100',
        fiscalOrigin: '0',
        cfop: '5405',
        entryCfop: '1403',
        unit: 'PC',
        xmlQuantity: 5,
        conversionFactor: 1,
        stockAdded: 5,
        unitPrice: 40,
        effectiveUnitCost: 40,
        action: 'create_new',
        productId: '00099',
        productSku: '00099',
      },
    ],
    importedByUid: 'admin-uid',
    importedAt: '2026-12-10T10:00:00.000Z',
  };

  const firestorePayload = toFirestorePurchaseInvoicePayload(record);
  assert.equal(firestorePayload.entryCfop, '1403');
  assert.equal(
    firestorePayload.entryOperationNatureDescription,
    'Compra para Comercialização (ST)'
  );

  const normalized = normalizeFirestorePurchaseInvoice(
    record.id,
    firestorePayload
  );
  assert.ok(normalized);
  assert.equal(normalized.entryCfop, '1403');
  assert.equal(normalized.items[0].cest, '0100100');
  assert.equal(normalized.items[0].entryCfop, '1403');

  const csv = generatePurchaseInvoicesCsv([normalized]);
  assert.ok(csv.includes('CFOP Entrada (ERP)'));
  assert.ok(csv.includes('Natureza Entrada (ERP)'));
  assert.ok(csv.includes('1403'));
  assert.ok(csv.includes('Compra para Comercialização (ST)'));
});
