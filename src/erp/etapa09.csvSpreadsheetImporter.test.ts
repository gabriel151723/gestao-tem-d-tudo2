import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  autoDetectColumnMapping,
  buildCsvImportPreview,
  decodeSpreadsheetBuffer,
  generateCsvTemplate,
  parseFlexibleDateToIso,
  parsePtBrNumber,
  parseSpreadsheetText,
  type CsvProductImportPayload,
} from './csvSpreadsheetImporter';
import type { Product } from './erpLogic';
import type { CustomerItem, SupplierItem } from './customerSupplierRegistrations';
import type { FinancialEntry } from './financialModule';

describe('Etapa 09 · Importador CSV / Matrix / IBExpert / Excel', () => {
  it('decodifica arquivos Windows-1252 exportados do IBExpert preservando acentuação PT-BR', () => {
    // Texto "DESCRIÇÃO;APLICAÇÃO;AÇO" codificado em bytes Windows-1252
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
    // Preserva aplicação rica existente quando não mapeada no CSV
    assert.match(
      updatedPayload.publicProduct.application,
      /Aplicação já detalhada no ERP/
    );

    const createdPayload = plan.rows[1].payload as CsvProductImportPayload;
    assert.equal(createdPayload.publicProduct.sku, '06');
    assert.equal(createdPayload.allocatedSeqNumber, 6);
    assert.equal(plan.highestAllocatedSeqNumber, 6);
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
    assert.equal(e1.paidAmount, 1500); // Nunca excede amount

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
