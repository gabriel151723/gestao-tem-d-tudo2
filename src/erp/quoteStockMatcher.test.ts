import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractYearRanges,
  matchQuoteItemToCatalogStock,
} from './quoteStockMatcher';
import type { Product } from './erpLogic';

function makeProduct(overrides: Partial<Product> & { id: string; sku: string; name: string }): Product {
  return {
    id: overrides.id,
    sku: overrides.sku,
    name: overrides.name,
    oem: overrides.oem ?? '',
    category: overrides.category || 'Peças',
    system: overrides.system || 'Geral',
    application: overrides.application || '',
    stock: overrides.stock ?? 5,
    demo: overrides.demo ?? false,
    vehicleModel: overrides.vehicleModel ?? 'Universal',
    vehicleYear: overrides.vehicleYear ?? '',
    brand: overrides.brand,
    referencePrice: overrides.referencePrice ?? 250,
    costPrice: overrides.costPrice ?? 140,
    madeToOrder: overrides.madeToOrder ?? false,
  };
}

const SAMPLE_CATALOG: Product[] = [
  makeProduct({
    id: 'p-volvo-rad',
    sku: 'RAD-FH460-15',
    oem: '21504536',
    name: 'Mangueira Inferior do Radiador Volvo FH 460',
    category: 'Arrefecimento',
    vehicleModel: 'Volvo FH 460',
    vehicleYear: '2014/2019',
    stock: 4,
    referencePrice: 420,
  }),
  makeProduct({
    id: 'p-scania-rad',
    sku: 'RAD-R440-16',
    oem: '1875420',
    name: 'Mangueira Inferior do Radiador Scania R440',
    category: 'Arrefecimento',
    vehicleModel: 'Scania R440',
    vehicleYear: '2012/2018',
    stock: 3,
    referencePrice: 390,
  }),
  makeProduct({
    id: 'p-hilux-2010',
    sku: 'PAS-HLX-10',
    name: 'Jogo de Pastilha de Freio Dianteira Hilux',
    category: 'Freios',
    vehicleModel: 'Toyota Hilux',
    vehicleYear: '2006/2015',
    stock: 8,
    referencePrice: 280,
  }),
  makeProduct({
    id: 'p-hilux-2020',
    sku: 'PAS-HLX-20',
    name: 'Jogo de Pastilha de Freio Dianteira Hilux',
    category: 'Freios',
    vehicleModel: 'Toyota Hilux',
    vehicleYear: '2016/2023',
    stock: 6,
    referencePrice: 340,
  }),
  makeProduct({
    id: 'p-filtro-ar-actros',
    sku: 'FLT-ACT-2651',
    name: 'Filtro de Ar Primário Mercedes Actros 2651',
    category: 'Filtros',
    vehicleModel: 'Mercedes Actros 2651',
    vehicleYear: '2018/2024',
    stock: 2,
    referencePrice: 310,
  }),
];

test('extractYearRanges interpreta intervalos e anos isolados corretamente', () => {
  assert.deepEqual(extractYearRanges('2014/2019'), [{ min: 2014, max: 2019 }]);
  assert.deepEqual(extractYearRanges('2014/18'), [{ min: 2014, max: 2018 }]);
  assert.deepEqual(extractYearRanges('Hilux SRX 2021 Diesel'), [
    { min: 2021, max: 2021 },
  ]);
});

test('pré-seleciona automaticamente (high) por código OEM ou SKU real exato', () => {
  const result = matchQuoteItemToCatalogStock(
    {
      name: 'Mangueira radiador',
      sku: '21504536',
      itemType: 'part',
    },
    { vehicleModel: 'Volvo FH 460', vehicleYear: '2017' },
    SAMPLE_CATALOG
  );

  assert.equal(result.confidence, 'high');
  assert.equal(result.bestMatch?.product.id, 'p-volvo-rad');
});

test('pré-seleciona automaticamente (high) cruzando peça solicitada + modelo e ano do veículo', () => {
  const result = matchQuoteItemToCatalogStock(
    {
      name: 'Mangueira inferior do radiador',
      sku: 'SOL-01',
      itemType: 'part',
    },
    {
      vehicleModel: 'Volvo FH 460',
      vehicleYear: '2017',
      vehicleInfo: 'Volvo FH 460 2017',
    },
    SAMPLE_CATALOG
  );

  assert.equal(result.confidence, 'high');
  assert.equal(result.bestMatch?.product.id, 'p-volvo-rad');
});

test('diferencia corretamente anos do mesmo modelo e pré-seleciona o ano compatível', () => {
  const res2021 = matchQuoteItemToCatalogStock(
    {
      name: 'Pastilha de freio dianteira',
      sku: 'SOL-02',
      itemType: 'part',
    },
    { vehicleModel: 'Toyota Hilux', vehicleYear: '2021' },
    SAMPLE_CATALOG
  );
  assert.equal(res2021.confidence, 'high');
  assert.equal(res2021.bestMatch?.product.id, 'p-hilux-2020');

  const res2012 = matchQuoteItemToCatalogStock(
    {
      name: 'Pastilha de freio dianteira',
      sku: 'SOL-02',
      itemType: 'part',
    },
    { vehicleModel: 'Toyota Hilux', vehicleYear: '2012' },
    SAMPLE_CATALOG
  );
  assert.equal(res2012.confidence, 'high');
  assert.equal(res2012.bestMatch?.product.id, 'p-hilux-2010');
});

test('NÃO vincula automaticamente quando há ambiguidade (ex.: Hilux sem ano informado)', () => {
  const ambiguous = matchQuoteItemToCatalogStock(
    {
      name: 'Pastilha de freio dianteira',
      sku: 'SOL-03',
      itemType: 'part',
    },
    { vehicleModel: 'Toyota Hilux', vehicleYear: '' },
    SAMPLE_CATALOG
  );

  assert.equal(ambiguous.confidence, 'medium');
  assert.equal(ambiguous.bestMatch, null);
  assert.ok(ambiguous.suggestions.length >= 2);
});

test('NÃO vincula peça de outro veículo (conflito de modelo/ano) e mantém vazio para PC-AV', () => {
  const wrongVehicle = matchQuoteItemToCatalogStock(
    {
      name: 'Mangueira inferior do radiador',
      sku: 'SOL-04',
      itemType: 'part',
    },
    { vehicleModel: 'Iveco Stralis', vehicleYear: '2022' },
    SAMPLE_CATALOG
  );

  assert.notEqual(wrongVehicle.confidence, 'high');
  assert.equal(wrongVehicle.bestMatch, null);

  const missingPart = matchQuoteItemToCatalogStock(
    {
      name: 'Bomba injetora eletrônica especial',
      sku: 'SOL-05',
      itemType: 'part',
    },
    { vehicleModel: 'CAT 320D', vehicleYear: '2019' },
    SAMPLE_CATALOG
  );

  assert.equal(missingPart.confidence, 'none');
  assert.equal(missingPart.bestMatch, null);
  assert.equal(missingPart.suggestions.length, 0);
});

test('ignora linhas do tipo serviço', () => {
  const serviceRes = matchQuoteItemToCatalogStock(
    {
      name: 'Troca de pastilha de freio Hilux',
      sku: 'SRV-01',
      itemType: 'service',
    },
    { vehicleModel: 'Toyota Hilux', vehicleYear: '2021' },
    SAMPLE_CATALOG
  );
  assert.equal(serviceRes.confidence, 'none');
  assert.equal(serviceRes.bestMatch, null);
});
