import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDecimalForEdit,
  formatPdfQuantity,
  parseBrazilianDecimalInput,
  parseFlexibleQuantity,
  sanitizeDecimalInputDraft,
} from './numericInputUtils';
import { buildQuotePdfDocumentModel } from './quotePdfGenerator';
import { buildBidProposalPdfModel } from './biddingPdfGenerator';
import { DEFAULT_COMPANY_PROFILE } from './serviceCatalog';

describe('Etapa 2 — Entrada numérica direta (inteiros grandes e decimais BR) e PDFs decimais', () => {
  it('sanitiza e interpreta inteiros (30, 100) e decimais BR/internacionais (1,5 / 0,25 / 1.250,90)', () => {
    assert.equal(sanitizeDecimalInputDraft('30'), '30');
    assert.equal(sanitizeDecimalInputDraft('100'), '100');
    assert.equal(sanitizeDecimalInputDraft('1,5'), '1,5');
    assert.equal(sanitizeDecimalInputDraft('1,5,2'), '1,52');
    assert.equal(sanitizeDecimalInputDraft('1.250,90'), '1.250,90');
    assert.equal(sanitizeDecimalInputDraft('abc45,90xyz'), '45,90');

    assert.equal(parseBrazilianDecimalInput('30'), 30);
    assert.equal(parseBrazilianDecimalInput('100'), 100);
    assert.equal(parseBrazilianDecimalInput('1,5'), 1.5);
    assert.equal(parseBrazilianDecimalInput('0,25'), 0.25);
    assert.equal(parseBrazilianDecimalInput('1.250,90'), 1250.9);
    assert.equal(parseBrazilianDecimalInput('1250.90'), 1250.9);
    assert.equal(parseBrazilianDecimalInput(''), null);
    assert.equal(parseBrazilianDecimalInput(','), null);

    assert.equal(parseFlexibleQuantity('30'), 30);
    assert.equal(parseFlexibleQuantity('1,5'), 1.5);
    assert.equal(parseFlexibleQuantity('0,5'), 0.5);
    assert.equal(parseFlexibleQuantity('0'), 1);
    assert.equal(parseFlexibleQuantity(''), 1);

    assert.equal(formatDecimalForEdit(1.5), '1,5');
    assert.equal(formatDecimalForEdit(30), '30');
    assert.equal(formatDecimalForEdit(38.4, { fixedDecimals: 2 }), '38,40');
    assert.equal(formatDecimalForEdit(0, { fixedDecimals: 2, blankWhenZero: true }), '');
  });

  it('formata quantidades no PDF mantendo zero à esquerda em inteiros curtos e vírgula em decimais', () => {
    assert.equal(formatPdfQuantity(2), '02');
    assert.equal(formatPdfQuantity(30), '30');
    assert.equal(formatPdfQuantity(100), '100');
    assert.equal(formatPdfQuantity(1.5), '1,5');
    assert.equal(formatPdfQuantity(0.25), '0,25');
  });

  it('gera modelo de PDF de orçamento preservando quantidades decimais e valores exatos em centavos', () => {
    const model = buildQuotePdfDocumentModel({
      protocol: '#COT-0099',
      vehicleInfo: 'ESCAVADEIRA CAT 320',
      customerName: 'SECRETARIA DE OBRAS',
      items: [
        {
          sku: '000010',
          name: 'MANGUEIRA HIDRÁULICA 1/2 R2AT',
          quantity: 1.5,
          unitPrice: 45.5,
          itemType: 'part',
        },
        {
          sku: '000011',
          name: 'CONEXÃO PRENSÁVEL 1/2',
          quantity: 30,
          unitPrice: 18.2,
          itemType: 'part',
        },
      ],
      companyProfile: DEFAULT_COMPANY_PROFILE,
    });

    assert.equal(model.rows.length, 2);
    assert.equal(model.rows[0].quantityFormatted, '1,5');
    assert.equal(model.rows[0].lineTotal, 68.25);
    assert.equal(model.rows[1].quantityFormatted, '30');
    assert.equal(model.rows[1].lineTotal, 546);
    assert.equal(model.finalTotal, 614.25);
  });

  it('gera modelo de PDF de proposta de licitação preservando quantidades decimais e grandes inteiros', () => {
    const model = buildBidProposalPdfModel(
      {
        id: 'bid-dec-1',
        processNumber: 'PE 12/2026',
        modality: 'pregao_eletronico',
        agencyName: 'PREFEITURA MUNICIPAL',
        objectSummary: 'FORNECIMENTO DE MANGUEIRAS E CONEXÕES',
        status: 'proposta_enviada',
        proposalValidityDays: 60,
        items: [
          {
            id: 'line-1',
            itemNumber: '01',
            description: 'MANGUEIRA HIDRÁULICA 3/4',
            brandModel: 'GATES',
            unit: 'MT',
            quantity: 2.5,
            referenceUnitPrice: 50,
            costUnitPrice: 28.4,
            bidUnitPrice: 42.5,
            itemType: 'part',
          },
          {
            id: 'line-2',
            itemNumber: '02',
            description: 'ABRAÇADEIRA INOX',
            brandModel: 'WURTH',
            unit: 'UN',
            quantity: 100,
            referenceUnitPrice: 4.5,
            costUnitPrice: 2.1,
            bidUnitPrice: 3.75,
            itemType: 'part',
          },
        ],
        createdAt: '2026-12-12T10:00:00.000Z',
        updatedAt: '2026-12-12T10:00:00.000Z',
      },
      DEFAULT_COMPANY_PROFILE
    );

    assert.equal(model.rows[0].quantityFormatted, '2,5');
    assert.equal(model.rows[0].lineTotalFormatted, 'R$ 106,25');
    assert.equal(model.rows[1].quantityFormatted, '100');
    assert.equal(model.rows[1].lineTotalFormatted, 'R$ 375,00');
    assert.equal(model.offeredTotal, 481.25);
  });
});
