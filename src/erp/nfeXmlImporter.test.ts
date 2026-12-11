import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInitialReviewLines,
  buildPurchaseInvoiceDocId,
  buildUncompressedZip,
  computeEffectiveUnitCost,
  computeStockUnitsAdded,
  decodeXmlBuffer,
  formatNcmCode,
  formatNfeAccessKey,
  generatePurchaseInvoicesCsv,
  matchNfeItemsToCatalog,
  matchNfeSupplier,
  normalizeFirestorePurchaseInvoice,
  parseNfeXml,
  toFirestorePurchaseInvoicePayload,
} from './nfeXmlImporter';
import {
  normalizeFirestoreProduct,
  toFirestoreProductPayload,
  validateProductInput,
  type Product,
} from './erpLogic';
import type { SupplierItem } from './customerSupplierRegistrations';

const SAMPLE_ACCESS_KEY = '51260412345678000199550010000123451000123456';

const SAMPLE_NFE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe${SAMPLE_ACCESS_KEY}" versao="4.00">
      <ide>
        <natOp>VENDA DE MERCADORIA ADQUIRIDA</natOp>
        <mod>55</mod>
        <serie>1</serie>
        <nNF>12345</nNF>
        <dhEmi>2026-04-08T14:22:10-04:00</dhEmi>
      </ide>
      <emit>
        <CNPJ>12345678000199</CNPJ>
        <xNome>DISTRIBUIDORA HIDRAULICA &amp; PECAS LTDA</xNome>
        <xFant>HIDROPECAS MT</xFant>
        <enderEmit>
          <xLgr>AV. FERNANDO CORREA DA COSTA</xLgr>
          <nro>2450</nro>
          <xBairro>COXIPO</xBairro>
          <xMun>CUIABA</xMun>
          <UF>MT</UF>
          <CEP>78085000</CEP>
          <fone>6536612200</fone>
        </enderEmit>
        <IE>134567890</IE>
      </emit>
      <det nItem="1">
        <prod>
          <cProd>DIN-2SN-12</cProd>
          <cEAN>7891234567895</cEAN>
          <xProd>MANGUEIRA HIDRAULICA ALTA PRESSAO 1/2 2SN</xProd>
          <NCM>40092110</NCM>
          <CFOP>5102</CFOP>
          <uCom>MT</uCom>
          <qCom>10.0000</qCom>
          <vUnCom>40.0000</vUnCom>
          <vProd>400.00</vProd>
        </prod>
        <imposto>
          <ICMS>
            <ICMS10>
              <vICMSST>20.00</vICMSST>
            </ICMS10>
          </ICMS>
          <IPI>
            <IPITrib>
              <vIPI>20.00</vIPI>
            </IPITrib>
          </IPI>
        </imposto>
      </det>
      <det nItem="2">
        <prod>
          <cProd>ABR-INOX-50</cProd>
          <cEAN>SEM GTIN</cEAN>
          <xProd>ABRACADEIRA ACO INOX CAIXA C/ 10 UN</xProd>
          <NCM>73269090</NCM>
          <CFOP>5405</CFOP>
          <uCom>CX</uCom>
          <qCom>2.0000</qCom>
          <vUnCom>50.0000</vUnCom>
          <vProd>100.00</vProd>
        </prod>
        <imposto>
          <ICMS>
            <ICMS60 />
          </ICMS>
        </imposto>
      </det>
      <total>
        <ICMSTot>
          <vProd>500.00</vProd>
          <vFrete>50.00</vFrete>
          <vSeg>0.00</vSeg>
          <vDesc>10.00</vDesc>
          <vST>20.00</vST>
          <vIPI>20.00</vIPI>
          <vOutro>0.00</vOutro>
          <vNF>580.00</vNF>
        </ICMSTot>
      </total>
    </infNFe>
  </NFe>
  <protNFe versao="4.00">
    <infProt>
      <chNFe>${SAMPLE_ACCESS_KEY}</chNFe>
      <nProt>151260000123456</nProt>
    </infProt>
  </protNFe>
</nfeProc>`;

describe('Motor de Importação de XML NF-e de Compra', () => {
  it('extrai cabeçalho, emitente, itens, NCM, CFOP e rateio de frete/impostos corretamente', () => {
    const parsed = parseNfeXml(SAMPLE_NFE_XML);

    assert.equal(parsed.accessKey, SAMPLE_ACCESS_KEY);
    assert.equal(parsed.invoiceNumber, '12345');
    assert.equal(parsed.series, '1');
    assert.equal(parsed.issueDate, '2026-04-08');
    assert.equal(parsed.issueMonth, '2026-04');
    assert.equal(parsed.protocolNumber, '151260000123456');

    assert.equal(parsed.supplier.name, 'DISTRIBUIDORA HIDRAULICA & PECAS LTDA');
    assert.equal(parsed.supplier.tradeName, 'HIDROPECAS MT');
    assert.equal(parsed.supplier.cnpj, '12.345.678/0001-99');
    assert.equal(parsed.supplier.cnpjDigits, '12345678000199');
    assert.equal(parsed.supplier.stateRegistration, '134567890');
    assert.equal(parsed.supplier.zipCode, '78085-000');
    assert.equal(parsed.supplier.cityState, 'CUIABA - MT');
    assert.equal(parsed.supplier.phone, '(65) 3661-2200');

    assert.equal(parsed.productsTotal, 500);
    assert.equal(parsed.freightTotal, 50);
    assert.equal(parsed.discountTotal, 10);
    assert.equal(parsed.ipiTotal, 20);
    assert.equal(parsed.icmsStTotal, 20);
    assert.equal(parsed.totalAmount, 580);

    assert.equal(parsed.items.length, 2);

    // Item 1: vProd 400 (80% de 500) => frete 40, desc 8, IPI 20, ST 20 => landedTotal = 472 / 10 = 47.20
    const item1 = parsed.items[0];
    assert.equal(item1.ncm, '40092110');
    assert.equal(item1.cfop, '5102');
    assert.equal(item1.ean, '7891234567895');
    assert.equal(item1.freightShare, 40);
    assert.equal(item1.discountShare, 8);
    assert.equal(item1.ipiValue, 20);
    assert.equal(item1.icmsStValue, 20);
    assert.equal(item1.landedTotal, 472);
    assert.equal(item1.effectiveUnitCost, 47.2);

    // Item 2: vProd 100 (20% de 500) => frete 10, desc 2 => landedTotal = 108; com fator 10 (2 CX = 20 un) => 5.40/un
    const item2 = parsed.items[1];
    assert.equal(item2.ean, ''); // "SEM GTIN" normalizado para vazio
    assert.equal(item2.ncm, '73269090');
    assert.equal(item2.landedTotal, 108);
    assert.equal(computeStockUnitsAdded(item2.quantity, 10), 20);
    assert.equal(
      computeEffectiveUnitCost(item2.landedTotal, item2.quantity, 10),
      5.4
    );
  });

  it('decodifica XML em ISO-8859-1 preservando acentuação brasileira', () => {
    const latinXml =
      '<?xml version="1.0" encoding="ISO-8859-1"?><root>CONEX\xC3O HIDR\xC1ULICA</root>';
    const bytes = new Uint8Array(latinXml.length);
    for (let i = 0; i < latinXml.length; i++) {
      bytes[i] = latinXml.charCodeAt(i);
    }
    const decoded = decodeXmlBuffer(bytes.buffer);
    assert.ok(decoded.includes('CONEXÃO HIDRÁULICA'));
  });

  it('rejeita XML inválido ou sem chave de acesso de 44 dígitos', () => {
    assert.throws(() => parseNfeXml('<html />'), /infNFe/i);
    assert.throws(
      () =>
        parseNfeXml(
          '<NFe><infNFe Id="NFe123"><ide><nNF>1</nNF></ide></infNFe></NFe>'
        ),
      /44 dígitos/i
    );
  });

  it('vincula fornecedor pelo CNPJ e peças por OEM/SKU exato', () => {
    const parsed = parseNfeXml(SAMPLE_NFE_XML);

    const suppliers: SupplierItem[] = [
      {
        id: 'FORN-01',
        name: 'Distribuidora Hidráulica',
        document: '12.345.678/0001-99',
        active: true,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ];
    const matchedSup = matchNfeSupplier(parsed.supplier, suppliers);
    assert.equal(matchedSup?.id, 'FORN-01');

    const catalog: Product[] = [
      {
        id: '01',
        sku: '01',
        name: 'Mangueira Hidráulica 1/2 2SN',
        oem: 'DIN-2SN-12',
        category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
        system: 'Sistema Hidráulico / Mangueiras e Conexões',
        application: 'Linha pesada',
        vehicleModel: 'Scania R440',
        vehicleYear: '2020',
        stock: 5,
        demo: false,
      },
    ];

    const suggestions = matchNfeItemsToCatalog(parsed.items, catalog);
    assert.equal(suggestions[0].suggestedAction, 'link_existing');
    assert.equal(suggestions[0].matchedProductId, '01');
    assert.equal(suggestions[1].suggestedAction, 'create_new');

    const reviewLines = buildInitialReviewLines(parsed, catalog);
    assert.equal(reviewLines[0].action, 'link_existing');
    assert.equal(reviewLines[0].matchedProductId, '01');
    assert.equal(reviewLines[1].action, 'create_new');
  });

  it('formata e persiste NCM opcional no payload de Product e no Firestore PurchaseInvoice', () => {
    assert.equal(formatNcmCode('40092110'), '4009.21.10');
    assert.equal(
      formatNfeAccessKey(SAMPLE_ACCESS_KEY).split(' ').length,
      11
    );

    const validNcm = validateProductInput({
      sku: '01',
      name: 'Mangueira Hidráulica',
      oem: '2SN',
      ncm: '4009.21.10',
      category: 'Linha Pesada',
      system: 'Hidráulico',
      vehicleModel: 'Scania',
      vehicleYear: '2022',
      application: 'Alta pressão',
      stock: 10,
    });
    assert.equal(validNcm.valid, true);

    const invalidNcm = validateProductInput({
      sku: '01',
      name: 'Mangueira Hidráulica',
      oem: '2SN',
      ncm: '4009',
      category: 'Linha Pesada',
      system: 'Hidráulico',
      vehicleModel: 'Scania',
      vehicleYear: '2022',
      application: 'Alta pressão',
      stock: 10,
    });
    assert.equal(invalidNcm.valid, false);
    assert.ok(invalidNcm.errors.ncm);

    const productPayload = toFirestoreProductPayload({
      id: '01',
      sku: '01',
      name: 'Mangueira 2SN',
      oem: 'DIN-2SN',
      ncm: '4009.21.10',
      stock: 12,
    });
    assert.equal(productPayload.ncm, '40092110');
    const normalizedProd = normalizeFirestoreProduct(
      '01',
      productPayload as unknown as Record<string, unknown>
    );
    assert.equal(normalizedProd.ncm, '40092110');

    const docId = buildPurchaseInvoiceDocId(SAMPLE_ACCESS_KEY);
    assert.equal(docId, `NFE-${SAMPLE_ACCESS_KEY}`);

    const invoicePayload = toFirestorePurchaseInvoicePayload({
      id: docId,
      accessKey: SAMPLE_ACCESS_KEY,
      invoiceNumber: '12345',
      series: '1',
      issueDate: '2026-04-08',
      issueMonth: '2026-04',
      supplierName: 'DISTRIBUIDORA HIDRAULICA & PECAS LTDA',
      supplierCnpj: '12.345.678/0001-99',
      productsTotal: 500,
      freightTotal: 50,
      taxesAndOtherTotal: 40,
      discountTotal: 10,
      totalAmount: 580,
      itemsCount: 1,
      linkedItemsCount: 1,
      createdItemsCount: 0,
      ignoredItemsCount: 0,
      totalStockAdded: 10,
      items: [
        {
          itemNumber: 1,
          supplierCode: 'DIN-2SN-12',
          name: 'MANGUEIRA',
          ncm: '40092110',
          cfop: '5102',
          unit: 'MT',
          xmlQuantity: 10,
          conversionFactor: 1,
          stockAdded: 10,
          unitPrice: 40,
          effectiveUnitCost: 47.2,
          action: 'link_existing',
          productId: '01',
          productSku: '01',
        },
      ],
      rawXml: SAMPLE_NFE_XML,
      importedByUid: 'uid-admin-1',
      importedByEmail: 'admin@temdetudo.com.br',
      importedAt: '2026-04-08T18:00:00.000Z',
    });

    const roundtrip = normalizeFirestorePurchaseInvoice(docId, invoicePayload);
    assert.equal(roundtrip.id, docId);
    assert.equal(roundtrip.totalStockAdded, 10);
    assert.equal(roundtrip.items[0].ncm, '40092110');

    const csv = generatePurchaseInvoicesCsv([roundtrip]);
    assert.ok(csv.includes('12345'));
    assert.ok(csv.includes('580,00'));

    const zipBytes = buildUncompressedZip([
      {
        name: 'NFe_test.xml',
        content: new TextEncoder().encode(SAMPLE_NFE_XML),
      },
    ]);
    // Assinatura PKZIP Local File Header (PK\x03\x04) e EOCD (PK\x05\x06)
    assert.equal(zipBytes[0], 0x50);
    assert.equal(zipBytes[1], 0x4b);
    assert.equal(zipBytes[2], 0x03);
    assert.equal(zipBytes[3], 0x04);
    const eocdOffset = zipBytes.length - 22;
    assert.equal(zipBytes[eocdOffset], 0x50);
    assert.equal(zipBytes[eocdOffset + 1], 0x4b);
    assert.equal(zipBytes[eocdOffset + 2], 0x05);
    assert.equal(zipBytes[eocdOffset + 3], 0x06);
  });
});
