import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  autoDetectColumnMapping,
  buildCsvImportPreview,
  buildProductImportFirestoreWrites,
  decodeSpreadsheetBuffer,
  generateCsvTemplate,
  normalizeBrazilianDocumentDigits,
  parseFlexibleDateToIso,
  parsePtBrNumber,
  parseSpreadsheetFileBuffer,
  parseSpreadsheetText,
  type CsvProductImportPayload,
} from './csvSpreadsheetImporter';
import type { Product } from './erpLogic';
import type { CustomerItem, SupplierItem } from './customerSupplierRegistrations';
import type { FinancialEntry } from './financialModule';

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildMinimalZipBuffer(files: Record<string, string>): ArrayBuffer {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    const plainBytes = encoder.encode(content);
    const compressed = new Uint8Array(deflateRawSync(plainBytes));
    const checksum = crc32(plainBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 8, true); // deflate
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, plainBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, compressed);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, plainBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + compressed.length;
  }

  const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, Object.keys(files).length, true);
  ev.setUint16(10, Object.keys(files).length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out.buffer;
}

describe('Etapa 09 · Importador CSV/XLSX / Matrix / IBExpert / Excel', () => {
  it('decodifica arquivos Windows-1252 exportados do IBExpert preservando acentuação PT-BR', () => {
    const bytes = new Uint8Array([
      0x44, 0x45, 0x53, 0x43, 0x52, 0x49, 0xc7, 0xc3, 0x4f, 0x3b, // DESCRIÇÃO;
      0x41, 0x50, 0x4c, 0x49, 0x43, 0x41, 0xc7, 0xc3, 0x4f, 0x3b, // APLICAÇÃO;
      0x41, 0xc7, 0x4f, // AÇO
    ]);
    const decoded = decodeSpreadsheetBuffer(bytes.buffer);
    assert.equal(decoded.encodingUsed, 'windows-1252');
    assert.equal(decoded.text, 'DESCRIÇÃO;APLICAÇÃO;AÇO');
  });

  it('detecta delimitador automaticamente (;, comma, TAB) e respeita aspas RFC-4180', () => {
    const csv =
      '\uFEFFCODPROD;DESCRICAO;PRECOVENDA;APLICACAO\r\n' +
      '5;"MANGUEIRA 1/2""; ALTA PRESSAO";1.250,50;"Uso em retro; alta carga"\r\n';
    const parsed = parseSpreadsheetText(csv, 'utf-8');
    assert.equal(parsed.delimiter, ';');
    assert.deepEqual(parsed.headers, [
      'CODPROD',
      'DESCRICAO',
      'PRECOVENDA',
      'APLICACAO',
    ]);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0][1], 'MANGUEIRA 1/2"; ALTA PRESSAO');
    assert.equal(parsed.rows[0][2], '1.250,50');
    assert.equal(parsed.rows[0][3], 'Uso em retro; alta carga');
  });

  it('converte números brasileiros/americanos e datas Firebird DD.MM.YYYY / DD/MM/YYYY', () => {
    assert.equal(parsePtBrNumber('R$ 1.250,50'), 1250.5);
    assert.equal(parsePtBrNumber('89,90'), 89.9);
    assert.equal(parsePtBrNumber('1,250.50'), 1250.5);
    assert.equal(parsePtBrNumber('12.50'), 12.5);
    assert.equal(parsePtBrNumber('1.250'), 1250);

    assert.equal(parseFlexibleDateToIso('15/04/2026'), '2026-04-15');
    assert.equal(parseFlexibleDateToIso('15.04.2026 14:30:00'), '2026-04-15');
    assert.equal(parseFlexibleDateToIso('2026-04-15T08:00:00Z'), '2026-04-15');
    assert.equal(parseFlexibleDateToIso('31/02/2026'), null);
  });

  it('auto-mapeia colunas Firebird/Matrix e gera produtos sem expor costPrice no payload público', () => {
    const csv = [
      'CODPROD;DESCRICAO;REFERENCIA;MARCA;ESTOQUE;PRECOCUSTO;PRECOVENDA;NCM;UN',
      '5;TERMINAL JIC 3/4;JIC-34;EATON;12;18,50;39,90;7307.99.00;PC',
      ';ABRACAIDEIRA INOX 2 POL;ABR-2P;;5;4,20;11,00;73269090;UN',
      '10;AB;;EATON;1;1,00;2,00;;UN', // erro: nome < 3 chars
    ].join('\r\n');

    const table = parseSpreadsheetText(csv);
    const mapping = autoDetectColumnMapping('products', table.headers);
    const existingProducts: Product[] = [
      {
        id: '05',
        sku: '05',
        name: 'TERMINAL JIC 3/4 ANTIGO',
        oem: 'OLD',
        category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
        system: 'Mangueiras e Conexões',
        vehicleModel: 'Case W20E',
        vehicleYear: '2020',
        application: 'Aplicação já detalhada no ERP',
        stock: 2,
        demo: false,
      },
    ];

    const plan = buildCsvImportPreview({
      entityType: 'products',
      rows: table.rows,
      mapping,
      duplicatePolicy: 'update_existing',
      products: existingProducts,
      productCodeLastNumber: 5,
      customers: [],
      suppliers: [],
      financialEntries: [],
    });

    assert.equal(plan.stats.updateCount, 1);
    assert.equal(plan.stats.createCount, 1);
    assert.equal(plan.stats.errorCount, 1);

    const updatedPayload = plan.rows[0].payload as CsvProductImportPayload;
    assert.equal(updatedPayload.publicProduct.id, '05');
    assert.equal(updatedPayload.publicProduct.sku, '05');
    assert.equal(updatedPayload.publicProduct.stock, 12);
    assert.equal(updatedPayload.publicProduct.referencePrice, 39.9);
    assert.equal(updatedPayload.costPrice, 18.5);
    assert.equal('costPrice' in updatedPayload.publicProduct, false);
    assert.match(
      updatedPayload.publicProduct.application,
      /Aplicação já detalhada no ERP/
    );

    const createdPayload = plan.rows[1].payload as CsvProductImportPayload;
    assert.equal(createdPayload.publicProduct.sku, '06');
    assert.equal(createdPayload.allocatedSeqNumber, 6);
    assert.equal(plan.highestAllocatedSeqNumber, 6);
  });

  it('deduplica produtos por SKU, código de barras EAN e nome normalizado atualizando estoque/NCM/CFOP/CSOSN sem duplicar e isola costPrice em /product_internal_costs', () => {
    const existingProducts: Product[] = [
      {
        id: 'SKU-100',
        sku: 'SKU-100',
        name: 'FILTRO DE OLEO MOTOR CUMMINS',
        oem: 'LF9009',
        category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
        system: 'Motor e Lubrificação',
        vehicleModel: 'Ford Cargo',
        vehicleYear: '2018',
        application: 'Motor Cummins ISC',
        stock: 4,
        demo: false,
        ncm: '84212300',
      },
      {
        id: 'SKU-200',
        sku: 'SKU-200',
        name: 'CORREIA POLY V 8PK1755',
        oem: '7891234567890',
        category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
        system: 'Motor e Lubrificação',
        vehicleModel: 'Scania R440',
        vehicleYear: '2019',
        application: 'Alternador',
        stock: 3,
        demo: false,
      },
      {
        id: 'SKU-300',
        sku: 'SKU-300',
        name: 'CONEXÃO HIDRÁULICA JIC 1/2" MACHO',
        oem: 'JIC-12M',
        category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
        system: 'Mangueiras e Conexões',
        vehicleModel: 'Retroescavadeira',
        vehicleYear: '2021',
        application: 'Linha hidráulica',
        stock: 10,
        demo: false,
      },
    ];

    const csv = [
      'CODPROD;DESCRICAO;EAN;ESTOQUE;PRECOCUSTO;PRECOVENDA;NCM;CFOP;CSOSN',
      // 1) Match por SKU
      'SKU-100;FILTRO DE OLEO MOTOR CUMMINS;7899999000011;15;42,50;89,90;8421.23.00;5405;500',
      // 2) Match por EAN mesmo com CODPROD diferente do Matrix
      'MTX-999;CORREIA POLY V ALTERNADOR;7891234567890;8;31,00;69,00;40103100;5102;102',
      // 3) Match por Nome Normalizado (sem acentos, espaços extras, caixa diferente)
      'MTX-888;  conexao   hidraulica jic 1/2 macho  ;;25;9,75;22,00;73079900;5102;102',
      // 4) Novo item
      'MTX-777;VALVULA ALIVIO PRESSAO 3/4;7890001112223;6;120,00;245,00;84814000;5102;102',
    ].join('\n');

    const table = parseSpreadsheetText(csv);
    const mapping = autoDetectColumnMapping('products', table.headers);
    const plan = buildCsvImportPreview({
      entityType: 'products',
      rows: table.rows,
      mapping,
      duplicatePolicy: 'update_existing',
      products: existingProducts,
      productCodeLastNumber: 0,
      customers: [],
      suppliers: [],
      financialEntries: [],
    });

    assert.equal(plan.stats.updateCount, 3);
    assert.equal(plan.stats.createCount, 1);
    assert.equal(plan.stats.errorCount, 0);

    // Verifica critérios de match e atualização sem duplicar IDs
    assert.equal(plan.rows[0].matchedBy, 'sku');
    assert.equal(plan.rows[0].existingId, 'SKU-100');
    assert.equal((plan.rows[0].payload as CsvProductImportPayload).publicProduct.stock, 15);
    assert.equal((plan.rows[0].payload as CsvProductImportPayload).publicProduct.defaultCfop, '5405');
    assert.equal((plan.rows[0].payload as CsvProductImportPayload).publicProduct.defaultCsosn, '500');

    assert.equal(plan.rows[1].matchedBy, 'ean');
    assert.equal(plan.rows[1].existingId, 'SKU-200');
    assert.equal((plan.rows[1].payload as CsvProductImportPayload).publicProduct.id, 'SKU-200');
    assert.equal((plan.rows[1].payload as CsvProductImportPayload).publicProduct.ncm, '40103100');

    assert.equal(plan.rows[2].matchedBy, 'name');
    assert.equal(plan.rows[2].existingId, 'SKU-300');
    assert.equal((plan.rows[2].payload as CsvProductImportPayload).publicProduct.id, 'SKU-300');
    assert.equal((plan.rows[2].payload as CsvProductImportPayload).publicProduct.stock, 25);

    // Isolamento estrito de costPrice: usuário autorizado (Proprietário/Gerente/Financeiro)
    const writesAuthorized = buildProductImportFirestoreWrites(plan, {
      actorUid: 'uid-owner',
      actorEmail: 'owner@empresa.com',
      canWriteInternalCosts: true,
      nowIso: '2026-12-16T10:00:00.000Z',
    });

    assert.equal(writesAuthorized.publicProductWrites.length, 4);
    assert.equal(writesAuthorized.privateCostWrites.length, 4);
    for (const pub of writesAuthorized.publicProductWrites) {
      assert.equal(pub.collection, 'products');
      const rawObj = pub.data as unknown as Record<string, unknown>;
      assert.equal('costPrice' in rawObj, false);
      assert.equal('ean' in rawObj, false);
    }
    assert.equal(writesAuthorized.privateCostWrites[0].collection, 'product_internal_costs');
    assert.equal(writesAuthorized.privateCostWrites[0].docId, 'SKU-100');
    assert.equal(writesAuthorized.privateCostWrites[0].data.costPrice, 42.5);
    assert.equal(writesAuthorized.privateCostWrites[1].docId, 'SKU-200');
    assert.equal(writesAuthorized.privateCostWrites[1].data.costPrice, 31);

    // Isolamento estrito de costPrice: usuário sem permissão (ex.: estoquista)
    const writesRestricted = buildProductImportFirestoreWrites(plan, {
      actorUid: 'uid-estoquista',
      actorEmail: 'estoque@empresa.com',
      canWriteInternalCosts: false,
      nowIso: '2026-12-16T10:00:00.000Z',
    });
    assert.equal(writesRestricted.publicProductWrites.length, 4);
    assert.equal(writesRestricted.privateCostWrites.length, 0);
  });

  it('deduplica clientes e fornecedores por CPF/CNPJ limpo (com máscara, sem máscara e recuperação de zero à esquerda) sem colidir documentos distintos', () => {
    // Valida normalização de zero à esquerda perdido pelo Excel em CNPJ válido (03155926000144 -> 3155926000144)
    assert.equal(normalizeBrazilianDocumentDigits('3155926000144'), '03155926000144');
    assert.equal(normalizeBrazilianDocumentDigits('03.155.926/0001-44'), '03155926000144');

    const existingCustomers: CustomerItem[] = [
      {
        id: 'CLI-56994803000163',
        customerType: 'empresa_privada',
        name: 'AUTO PECAS BAHIA ANTIGO',
        document: '56.994.803/0001-63',
        fleet: [],
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'CLI-52998224725',
        customerType: 'consumidor_pf',
        name: 'JOSE CARLOS PEREIRA',
        document: '529.982.247-25',
        fleet: [],
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const customerCsv = [
      'RAZAO_SOCIAL;CPF_CNPJ;IE;TELEFONE;EMAIL;ENDERECO;NUMERO;COMPLEMENTO;BAIRRO;CIDADE;UF',
      // Mesmo CNPJ sem máscara -> deve atualizar CLI-56994803000163 sem duplicar
      'AUTO PECAS BAHIA LTDA;56994803000163;221754243;(71) 3333-4444;fiscal@bahiapecas.com.br;Av Paralela;1500;Galpao B;Imbui;Salvador;BA',
      // Mesmo nome do cliente existente mas CPF diferente -> NÃO deve colidir, deve criar novo
      'JOSE CARLOS PEREIRA;11144477735;;(71) 98888-1111;jose2@email.com;Rua Nova;22;;Pituba;Salvador;BA',
      // Duplicata intra-planilha do mesmo CNPJ com máscara -> deve atualizar o mesmo ID
      'AUTO PECAS BAHIA LTDA FILIAL;56.994.803/0001-63;221754243;(71) 3333-9999;compras@bahiapecas.com.br;Av Paralela;1500;;Imbui;Salvador;BA',
    ].join('\n');

    const custTable = parseSpreadsheetText(customerCsv);
    const custPlan = buildCsvImportPreview({
      entityType: 'customers',
      rows: custTable.rows,
      mapping: autoDetectColumnMapping('customers', custTable.headers),
      duplicatePolicy: 'update_existing',
      products: [],
      productCodeLastNumber: 0,
      customers: existingCustomers,
      suppliers: [],
      financialEntries: [],
    });

    assert.equal(custPlan.stats.updateCount, 2);
    assert.equal(custPlan.stats.createCount, 1);
    assert.equal(custPlan.rows[0].matchedBy, 'document');
    assert.equal((custPlan.rows[0].payload as CustomerItem).id, 'CLI-56994803000163');
    assert.equal((custPlan.rows[0].payload as CustomerItem).stateRegistration, '221754243');
    assert.equal((custPlan.rows[0].payload as CustomerItem).email, 'fiscal@bahiapecas.com.br');
    assert.equal((custPlan.rows[0].payload as CustomerItem).address, 'Av Paralela, 1500 - Galpao B');

    assert.equal(custPlan.rows[1].status, 'create');
    assert.equal((custPlan.rows[1].payload as CustomerItem).id, 'CLI-11144477735');
    assert.equal((custPlan.rows[2].payload as CustomerItem).id, 'CLI-56994803000163');

    // Fornecedores deduplicando por CNPJ limpo com razão social, nome fantasia, IE, telefone, email e endereço
    const existingSuppliers: SupplierItem[] = [
      {
        id: 'FORN-61064911000177',
        name: 'PARKER HANNIFIN ANTIGO',
        document: '61.064.911/0001-77',
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const supplierCsv = [
      'RAZAO_SOCIAL;NOME_FANTASIA;CNPJ;IE;TELEFONE;EMAIL;ENDERECO;NUMERO;CIDADE;UF',
      'PARKER HANNIFIN IND E COM LTDA;PARKER BRASIL;61064911000177;381010101;(11) 4000-1000;vendas@parker.com.br;Av Lucas Nogueira Garcez;2181;Jacarei;SP',
      'GATES DO BRASIL LTDA;GATES;59105999000186;110220330;(11) 3900-2000;contato@gates.com.br;Rua Industrial;500;Sao Paulo;SP',
    ].join('\n');

    const supTable = parseSpreadsheetText(supplierCsv);
    const supPlan = buildCsvImportPreview({
      entityType: 'suppliers',
      rows: supTable.rows,
      mapping: autoDetectColumnMapping('suppliers', supTable.headers),
      duplicatePolicy: 'update_existing',
      products: [],
      productCodeLastNumber: 0,
      customers: [],
      suppliers: existingSuppliers,
      financialEntries: [],
    });

    assert.equal(supPlan.stats.updateCount, 1);
    assert.equal(supPlan.stats.createCount, 1);
    assert.equal(supPlan.rows[0].matchedBy, 'document');
    const updatedSup = supPlan.rows[0].payload as SupplierItem;
    assert.equal(updatedSup.id, 'FORN-61064911000177');
    assert.equal(updatedSup.tradeName, 'PARKER BRASIL');
    assert.equal(updatedSup.stateRegistration, '381010101');
    assert.equal(updatedSup.email, 'vendas@parker.com.br');
    assert.equal(updatedSup.address, 'Av Lucas Nogueira Garcez, 2181');
    assert.equal(updatedSup.cityState, 'Jacarei/SP');

    const createdSup = supPlan.rows[1].payload as SupplierItem;
    assert.equal(createdSup.id, 'FORN-59105999000186');
    assert.equal(createdSup.document, '59.105.999/0001-86');
  });

  it('lê planilhas .XLSX reais (OOXML comprimido com deflate) exportadas do Matrix/Excel', async () => {
    const xlsxBuffer = buildMinimalZipBuffer({
      'xl/workbook.xml':
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="EstoqueMatrix" sheetId="1" r:id="rId1"/></sheets>' +
        '</workbook>',
      'xl/_rels/workbook.xml.rels':
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '</Relationships>',
      'xl/sharedStrings.xml':
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="7" uniqueCount="7">' +
        '<si><t>CODPROD</t></si>' +
        '<si><t>DESCRICAO</t></si>' +
        '<si><t>ESTOQUE</t></si>' +
        '<si><t>PRECOCUSTO</t></si>' +
        '<si><t>PRECOVENDA</t></si>' +
        '<si><t>MANG-XLSX-01</t></si>' +
        '<si><t>MANGUEIRA HIDRAULICA R2AT 1/2&quot; &amp; CONEXAO</t></si>' +
        '</sst>',
      'xl/worksheets/sheet1.xml':
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<sheetData>' +
        '<row r="1">' +
        '<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c>' +
        '</row>' +
        '<row r="2">' +
        '<c r="A2" t="s"><v>5</v></c><c r="B2" t="s"><v>6</v></c><c r="C2"><v>18</v></c><c r="D2"><v>45.5</v></c><c r="E2"><v>98.9</v></c>' +
        '</row>' +
        '</sheetData>' +
        '</worksheet>',
    });

    const parsed = await parseSpreadsheetFileBuffer(xlsxBuffer, 'matrix_pecas.xlsx');
    assert.equal(parsed.sourceFormat, 'xlsx');
    assert.equal(parsed.sheetName, 'EstoqueMatrix');
    assert.deepEqual(parsed.headers, [
      'CODPROD',
      'DESCRICAO',
      'ESTOQUE',
      'PRECOCUSTO',
      'PRECOVENDA',
    ]);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0][0], 'MANG-XLSX-01');
    assert.equal(parsed.rows[0][1], 'MANGUEIRA HIDRAULICA R2AT 1/2" & CONEXAO');
    assert.equal(parsed.rows[0][2], '18');
    assert.equal(parsed.rows[0][3], '45.5');
    assert.equal(parsed.rows[0][4], '98.9');
  });

  it('importa clientes e fornecedores inferindo Órgão Público, PF e PJ e respeitando skip_existing', () => {
    const csv = [
      'RAZAO_SOCIAL;CGC_CPF;CIDADE;UF;FONE;ENDERECO;NUMERO',
      'PREFEITURA MUNICIPAL DE DOURADOS;03155926000144;Dourados;MS;6734117000;Rua Coronel Ponciano;1700',
      'JOAO DA SILVA;12345678901;Campo Grande;MS;67999990000;Rua 14 de Julho;500',
      'EMPRESA EXISTENTE LTDA;11222333000144;Bonito;MS;;Av Principal;10',
    ].join('\n');

    const table = parseSpreadsheetText(csv);
    const mapping = autoDetectColumnMapping('customers', table.headers);
    const existingCustomers: CustomerItem[] = [
      {
        id: 'CLI-11222333000144',
        customerType: 'empresa_privada',
        name: 'EMPRESA EXISTENTE LTDA',
        document: '11.222.333/0001-44',
        fleet: [],
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const plan = buildCsvImportPreview({
      entityType: 'customers',
      rows: table.rows,
      mapping,
      duplicatePolicy: 'skip_existing',
      products: [],
      productCodeLastNumber: 0,
      customers: existingCustomers,
      suppliers: [],
      financialEntries: [],
    });

    assert.equal(plan.stats.createCount, 2);
    assert.equal(plan.stats.skipCount, 1);

    const pref = plan.rows[0].payload as CustomerItem;
    assert.equal(pref.customerType, 'orgao_publico');
    assert.equal(pref.cityState, 'Dourados/MS');
    assert.equal(pref.address, 'Rua Coronel Ponciano, 1700');

    const pf = plan.rows[1].payload as CustomerItem;
    assert.equal(pf.customerType, 'consumidor_pf');
    assert.equal(pf.document, '123.456.789-01');

    // Fornecedores
    const supCsv = 'FORNECEDOR;CNPJ;COND_PAGTO\nPARKER DO BRASIL;61064911000177;28/56 DDL';
    const supTable = parseSpreadsheetText(supCsv);
    const supPlan = buildCsvImportPreview({
      entityType: 'suppliers',
      rows: supTable.rows,
      mapping: autoDetectColumnMapping('suppliers', supTable.headers),
      duplicatePolicy: 'update_existing',
      products: [],
      productCodeLastNumber: 0,
      customers: [],
      suppliers: [] as SupplierItem[],
      financialEntries: [],
    });
    assert.equal(supPlan.stats.createCount, 1);
    const sup = supPlan.rows[0].payload as SupplierItem;
    assert.equal(sup.paymentTerms, '28/56 DDL');
  });

  it('importa contas a pagar e receber do CSV respeitando quitação e limites de paidAmount', () => {
    const csv = [
      'TIPO;DESCRICAO;CLIENTE_FORNECEDOR;EMISSAO;VENCIMENTO;VALOR;VALOR_PAGO;SITUACAO',
      'PAGAR;NF 8810 Mangueiras;HIDRAULICA SUL;01/04/2026;30/04/2026;1.500,00;2.000,00;PAGO',
      'RECEBER;Duplicata 301;TRANSPORTADORA ABC;02.04.2026;15.05.2026;980,50;300,00;ABERTO',
    ].join('\n');

    const table = parseSpreadsheetText(csv);
    const plan = buildCsvImportPreview({
      entityType: 'financial',
      rows: table.rows,
      mapping: autoDetectColumnMapping('financial', table.headers),
      duplicatePolicy: 'update_existing',
      products: [],
      productCodeLastNumber: 0,
      customers: [],
      suppliers: [],
      financialEntries: [] as FinancialEntry[],
    });

    assert.equal(plan.stats.createCount, 2);
    const e1 = plan.rows[0].payload as FinancialEntry;
    assert.equal(e1.type, 'payable');
    assert.equal(e1.status, 'paid');
    assert.equal(e1.amount, 1500);
    assert.equal(e1.paidAmount, 1500);

    const e2 = plan.rows[1].payload as FinancialEntry;
    assert.equal(e2.type, 'receivable');
    assert.equal(e2.status, 'partial');
    assert.equal(e2.dueDate, '2026-05-15');
    assert.equal(e2.paidAmount, 300);
  });

  it('gera planilhas modelo CSV válidas para todos os 4 módulos', () => {
    for (const entity of [
      'products',
      'customers',
      'suppliers',
      'financial',
    ] as const) {
      const tpl = generateCsvTemplate(entity);
      const parsed = parseSpreadsheetText(tpl.content);
      assert.ok(parsed.headers.length >= 6);
      assert.ok(parsed.rows.length >= 1);
    }
  });
});
