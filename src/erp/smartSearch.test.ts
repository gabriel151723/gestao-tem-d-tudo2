import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterProducts,
  type Product,
} from './erpLogic';
import type { ServiceItem } from './serviceCatalog';
import {
  getHighlightSegments,
  normalizeCompactCode,
  normalizeSearchText,
  smartSearchCatalogUnified,
  smartSearchProducts,
  smartSearchServices,
  tokenizeSearchQuery,
} from './smartSearch';

const SAMPLE_PRODUCTS: Product[] = [
  {
    id: 'p-1',
    sku: 'OUF-3136',
    oem: '51839481',
    name: 'Mangueira Superior do Radiador',
    brand: 'Gates',
    category: 'Utilitários (Pick-ups e Vans)',
    system: 'Arrefecimento',
    vehicleModel: 'Fiat Doblò 1.8',
    vehicleYear: '2014 a 2021',
    licensePlate: 'RTA4B18',
    chassis: '9BD11960SG1134502',
    application: 'Motor E-torQ 1.8 16V Flex - Tubulação superior',
    stock: 7,
    stockStatus: 'Disponível para Cotação',
    referencePrice: 129.9,
    costPrice: 74.5,
    demo: false,
  },
  {
    id: 'p-2',
    sku: 'LUB-5W30',
    oem: 'DEXOS1-5W30',
    name: 'Óleo Lubrificante Sintético 5W30 1L',
    brand: 'ACDelco',
    category: 'Linha Leve (Carros de Passeio)',
    system: 'Componentes de Motor',
    vehicleModel: 'GM Onix / Tracker / Cruze',
    vehicleYear: '2016 a 2024',
    application: 'Lubrificação de motor flex/turbo API SP',
    stock: 24,
    stockStatus: 'Disponível para Cotação',
    referencePrice: 54.0,
    costPrice: 31.2,
    demo: false,
  },
  {
    id: 'p-3',
    sku: 'FR-0082',
    oem: 'N-852',
    name: 'Jogo Pastilha de Freio Dianteira',
    brand: 'Cobreq',
    category: 'Linha Leve (Carros de Passeio)',
    system: 'Sistemas de Freio',
    vehicleModel: 'VW Gol / Voyage / Saveiro G6',
    vehicleYear: '2013 a 2022',
    application: 'Sistema Teves eixo dianteiro com sensor',
    stock: 0,
    stockStatus: 'Sob Encomenda',
    referencePrice: 148.5,
    costPrice: 89.0,
    demo: false,
  },
  {
    id: 'p-4',
    sku: 'SUS-410',
    oem: 'GP33102',
    name: 'Amortecedor Dianteiro Pressurizado',
    brand: 'Cofap',
    category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
    system: 'Suspensão e Direção',
    vehicleModel: 'Scania R440 Streamline',
    vehicleYear: '2015 a 2019',
    application: 'Cabine dianteira linha pesada',
    stock: 3,
    stockStatus: 'Disponível para Cotação',
    referencePrice: 680.0,
    costPrice: 420.0,
    demo: false,
  },
];

const SAMPLE_SERVICES: ServiceItem[] = [
  {
    id: 's-1',
    code: 'SRV-001',
    name: 'Higienização do Ar-Condicionado com Ozônio',
    category: 'Ar-Condicionado',
    defaultPrice: 140,
    estimatedDuration: '45 min',
    description: 'Limpeza completa de dutos e troca do filtro de cabine',
    active: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 's-2',
    code: 'SRV-002',
    name: 'Troca de Óleo e Filtros',
    category: 'Revisão Preventiva',
    defaultPrice: 95,
    estimatedDuration: '40 min',
    description: 'Substituição de lubrificante do motor e filtro de óleo',
    active: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 's-3',
    code: 'SRV-003',
    name: 'Alinhamento e Geometria de Direção',
    category: 'Suspensão e Direção',
    defaultPrice: 120,
    estimatedDuration: '1h',
    description: 'Ajuste computadorizado de convergência e cambagem',
    active: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 's-4',
    code: 'SRV-004',
    name: 'Serviço Desativado Legado',
    category: 'Outros',
    defaultPrice: 50,
    estimatedDuration: '30 min',
    description: 'Item inativo que não deve aparecer no orçamento por padrão',
    active: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

describe('smartSearch normalization and tokenization', () => {
  it('folds accents, case and punctuation cleanly', () => {
    assert.equal(normalizeSearchText('Óleo Direção — Doblò 1.8'), 'oleo direcao doblo 1 8');
    assert.equal(normalizeCompactCode('OUF-3136 / A'), 'ouf3136a');
  });

  it('strips Portuguese stopwords when meaningful tokens exist', () => {
    assert.deepEqual(tokenizeSearchQuery('mangueira do radiador para doblo'), [
      'mangueira',
      'radiador',
      'doblo',
    ]);
  });
});

describe('smartSearchProducts', () => {
  it('matches across fields regardless of word order and accents', () => {
    const results = smartSearchProducts(SAMPLE_PRODUCTS, 'gates doblo mangueira');
    assert.equal(results.length, 1);
    assert.equal(results[0].product.sku, 'OUF-3136');
    assert.ok(results[0].matchedFields.includes('Marca'));
    assert.ok(results[0].matchedFields.includes('Modelo'));
  });

  it('tolerates light typos in automotive terms without false positives', () => {
    const radiatorResults = smartSearchProducts(SAMPLE_PRODUCTS, 'mangera radiado');
    assert.equal(radiatorResults.length, 1);
    assert.equal(radiatorResults[0].product.sku, 'OUF-3136');

    const shockResults = smartSearchProducts(SAMPLE_PRODUCTS, 'amortecedo scania');
    assert.equal(shockResults.length, 1);
    assert.equal(shockResults[0].product.sku, 'SUS-410');

    const oilResults = smartSearchProducts(SAMPLE_PRODUCTS, 'oleo');
    assert.equal(oilResults.length, 1);
    assert.equal(oilResults[0].product.sku, 'LUB-5W30');
  });

  it('supports compact SKU/OEM/plate matching ignoring hyphens', () => {
    const bySku = smartSearchProducts(SAMPLE_PRODUCTS, 'ouf3136');
    assert.equal(bySku.length, 1);
    assert.equal(bySku[0].product.id, 'p-1');

    const byPlate = smartSearchProducts(SAMPLE_PRODUCTS, 'RTA-4B18');
    assert.equal(byPlate.length, 1);
    assert.equal(byPlate[0].product.id, 'p-1');
  });

  it('understands workshop synonyms like jg -> jogo and diant -> dianteiro', () => {
    const results = smartSearchProducts(SAMPLE_PRODUCTS, 'jg pastilha diant');
    assert.equal(results.length, 1);
    assert.equal(results[0].product.sku, 'FR-0082');
  });

  it('integrates with filterProducts while preserving structured filters', () => {
    const filtered = filterProducts(SAMPLE_PRODUCTS, {
      search: 'oleo sintetico 5w30',
      category: 'Linha Leve (Carros de Passeio)',
      system: 'ALL',
      stockStatus: 'Disponível para Cotação',
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].sku, 'LUB-5W30');

    const excludedByStock = filterProducts(SAMPLE_PRODUCTS, {
      search: 'jg pastilha cobreq',
      category: 'ALL',
      system: 'ALL',
      stockStatus: 'Disponível para Cotação',
    });
    assert.equal(excludedByStock.length, 0);
  });
});

describe('smartSearchServices', () => {
  it('matches accents, typo (higenizacao) and abbreviation (acd)', () => {
    const byTypo = smartSearchServices(SAMPLE_SERVICES, 'higenizacao ozonio');
    assert.equal(byTypo.length, 1);
    assert.equal(byTypo[0].service.code, 'SRV-001');

    const byAbbrev = smartSearchServices(SAMPLE_SERVICES, 'acd');
    assert.equal(byAbbrev.length, 1);
    assert.equal(byAbbrev[0].service.code, 'SRV-001');
  });

  it('matches by duration and description', () => {
    const results = smartSearchServices(SAMPLE_SERVICES, 'cambagem direcao');
    assert.equal(results.length, 1);
    assert.equal(results[0].service.code, 'SRV-003');
  });
});

describe('smartSearchCatalogUnified', () => {
  it('returns both parts and active services for shared keywords like oleo', () => {
    const allMatches = smartSearchCatalogUnified(
      SAMPLE_PRODUCTS,
      SAMPLE_SERVICES,
      'oleo',
      'all',
      { activeServicesOnly: true }
    );
    assert.equal(allMatches.length, 2);
    const types = new Set(allMatches.map((m) => m.type));
    assert.ok(types.has('part'));
    assert.ok(types.has('service'));

    const partsOnly = smartSearchCatalogUnified(
      SAMPLE_PRODUCTS,
      SAMPLE_SERVICES,
      'oleo',
      'part'
    );
    assert.equal(partsOnly.length, 1);
    assert.equal(partsOnly[0].type, 'part');

    const servicesOnly = smartSearchCatalogUnified(
      SAMPLE_PRODUCTS,
      SAMPLE_SERVICES,
      'oleo',
      'service'
    );
    assert.equal(servicesOnly.length, 1);
    assert.equal(servicesOnly[0].type, 'service');
  });

  it('excludes inactive services by default in unified quote search', () => {
    const results = smartSearchCatalogUnified(
      SAMPLE_PRODUCTS,
      SAMPLE_SERVICES,
      'desativado legado',
      'all',
      { activeServicesOnly: true }
    );
    assert.equal(results.length, 0);
  });
});

describe('getHighlightSegments', () => {
  it('preserves accented characters while highlighting normalized matches', () => {
    const segments = getHighlightSegments('Óleo Lubrificante Sintético 5W30', 'oleo sintetico');
    const reconstructed = segments.map((s) => s.text).join('');
    assert.equal(reconstructed, 'Óleo Lubrificante Sintético 5W30');

    const highlightedTexts = segments.filter((s) => s.highlight).map((s) => s.text);
    assert.ok(highlightedTexts.includes('Óleo'));
    assert.ok(highlightedTexts.includes('Sintético'));
  });
});
