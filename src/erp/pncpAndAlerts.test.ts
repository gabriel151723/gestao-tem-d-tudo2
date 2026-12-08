import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterAndNormalizePncpSearchResults,
  mapPncpPayloadToImportedProcurement,
  matchPncpItemToCatalog,
  parsePncpIdentifier,
} from './pncpClient';
import { evaluateBiddingAndCertificateAlerts } from './browserNotifications';
import type { Product } from './erpLogic';
import type { ServiceItem } from './serviceCatalog';
import type { CompanyCertificateItem, PublicBidItem } from './biddingModule';

const SAMPLE_PRODUCTS: Product[] = [
  {
    id: 'prod-r2at-12',
    name: 'Mangueira Hidráulica R2AT 1/2 Alta Pressão',
    sku: 'MANG-R2AT-12',
    brand: 'Gates',
    oem: 'R2AT12',
    category: 'Mangueiras Hidráulicas',
    system: 'Hidráulico',
    application: 'Escavadeira e Linha Pesada',
    vehicleModel: 'Universal',
    vehicleYear: '2026',
    demo: false,
    stock: 40,
    costPrice: 38.5,
    referencePrice: 65,
  },
  {
    id: 'prod-filtro-tec',
    name: 'Filtro de Óleo Lubrificante PSL55',
    sku: 'FIL-PSL55',
    brand: 'Tecfil',
    oem: 'PSL55',
    category: 'Filtros',
    system: 'Motor',
    application: 'Frota Pesada',
    vehicleModel: 'Universal',
    vehicleYear: '2026',
    demo: false,
    stock: 25,
    costPrice: 22,
    referencePrice: 45,
  },
];

const SAMPLE_SERVICES: ServiceItem[] = [
  {
    id: 'srv-prensagem',
    code: 'SRV-PRENS-01',
    name: 'Prensagem de Mangueira Hidráulica',
    category: 'Hidráulica',
    description: 'Serviço de prensagem técnica com terminais',
    defaultPrice: 40,
    estimatedDuration: '30 min',
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

describe('Etapa 1 — Integração PNCP e Alertas Automáticos de Certidões/Pregões', () => {
  it('interpreta links oficiais do portal PNCP, códigos de controle e formatos curtos', () => {
    const fromPortalUrl = parsePncpIdentifier(
      'https://pncp.gov.br/app/editais/00394460000141/2026/12'
    );
    assert.deepEqual(fromPortalUrl, {
      cnpj: '00394460000141',
      ano: 2026,
      sequencial: 12,
      canonicalCode: '00394460000141-1-000012/2026',
      portalUrl: 'https://pncp.gov.br/app/editais/00394460000141/2026/12',
    });

    const fromControlCode = parsePncpIdentifier(
      '00.394.460/0001-41-1-000045/2026'
    );
    assert.equal(fromControlCode?.cnpj, '00394460000141');
    assert.equal(fromControlCode?.ano, 2026);
    assert.equal(fromControlCode?.sequencial, 45);
    assert.equal(
      fromControlCode?.canonicalCode,
      '00394460000141-1-000045/2026'
    );

    const fromShort = parsePncpIdentifier('00394460000141/2026/9');
    assert.equal(fromShort?.sequencial, 9);
    assert.equal(fromShort?.canonicalCode, '00394460000141-1-000009/2026');
  });

  it('vincula itens verbosos de edital do PNCP ao estoque de peças e serviços com valor de referência', () => {
    const matchedPart = matchPncpItemToCatalog(
      {
        numeroItem: 1,
        descricao:
          'FORNECIMENTO DE MANGUEIRA HIDRÁULICA R2AT 1/2 POLEGADA ALTA PRESSÃO CONFORME TERMO DE REFERÊNCIA DO EDITAL',
        unidadeMedida: 'MT',
        quantidade: 30,
        valorUnitarioEstimado: 78.9,
        materialOuServico: 'M',
      },
      SAMPLE_PRODUCTS,
      SAMPLE_SERVICES,
      0
    );

    assert.equal(matchedPart.lineItem.catalogProductId, 'prod-r2at-12');
    assert.equal(matchedPart.lineItem.catalogSku, 'MANG-R2AT-12');
    assert.equal(matchedPart.lineItem.referenceUnitPrice, 78.9);
    assert.equal(matchedPart.lineItem.costUnitPrice, 38.5);
    assert.ok(matchedPart.matchedCatalogLabel?.includes('MANG-R2AT-12'));

    const identifier = parsePncpIdentifier('00394460000141-1-000012/2026')!;
    const imported = mapPncpPayloadToImportedProcurement(
      identifier,
      {
        numeroCompra: '045',
        anoCompra: 2026,
        modalidadeId: 6,
        modalidadeNome: 'Pregão - Eletrônico',
        objetoCompra:
          'Aquisição de mangueiras hidráulicas e filtros para manutenção da frota municipal',
        dataEncerramentoProposta: '2026-12-15T09:00:00',
        orgaoEntidade: {
          cnpj: '00394460000141',
          razaoSocial: 'PREFEITURA MUNICIPAL DE SALVADOR',
        },
        unidadeOrgao: {
          ufSigla: 'BA',
          municipioNome: 'Salvador',
          codigoUnidade: '983849',
        },
      },
      [
        {
          numeroItem: 1,
          descricao: 'MANGUEIRA HIDRAULICA R2AT 1/2 ALTA PRESSAO',
          unidadeMedida: 'UN',
          quantidade: 15,
          valorUnitarioEstimado: 72,
        },
      ],
      SAMPLE_PRODUCTS,
      SAMPLE_SERVICES
    );

    assert.equal(imported.processNumber, 'PE 045/2026');
    assert.equal(imported.agencyCityState, 'Salvador - BA');
    assert.equal(imported.matchedItemsCount, 1);
    assert.equal(imported.items[0].catalogSku, 'MANG-R2AT-12');
  });

  it('filtra resultados de busca do PNCP por palavra-chave e exclui encerrados, suspensos e anulados por padrão', () => {
    const fixedNow = new Date('2026-12-08T15:00:00Z'); // 12:00 BRT
    const rawList = [
      {
        anoCompra: 2026,
        sequencialCompra: 101,
        numeroCompra: '019',
        modalidadeId: 6,
        modalidadeNome: 'Pregão Eletrônico',
        situacaoCompraId: 1,
        objetoCompra: 'Aquisição de mangueira hidráulica e conexões',
        dataEncerramentoProposta: '2026-12-18T09:00:00',
        orgaoEntidade: {
          cnpj: '13937032000160',
          razaoSocial: 'SECRETARIA DE INFRAESTRUTURA DA BAHIA',
        },
        unidadeOrgao: {
          municipioNome: 'Salvador',
          ufSigla: 'BA',
        },
      },
      {
        anoCompra: 2026,
        sequencialCompra: 103,
        numeroCompra: '021',
        modalidadeId: 6,
        modalidadeNome: 'Pregão Eletrônico',
        situacaoCompraId: 1,
        objetoCompra: 'Aquisição urgente de mangueira hidráulica',
        dataEncerramentoProposta: '2026-12-09T09:00:00',
        orgaoEntidade: {
          cnpj: '13937032000160',
          razaoSocial: 'PREFEITURA MUNICIPAL DE SALVADOR',
        },
        unidadeOrgao: {
          municipioNome: 'Salvador',
          ufSigla: 'BA',
        },
      },
      {
        // já encerrado
        anoCompra: 2026,
        sequencialCompra: 104,
        numeroCompra: '022',
        modalidadeId: 6,
        modalidadeNome: 'Pregão Eletrônico',
        situacaoCompraId: 1,
        objetoCompra: 'Mangueira hidráulica já encerrada',
        dataEncerramentoProposta: '2026-12-01T09:00:00',
        orgaoEntidade: {
          cnpj: '13937032000160',
          razaoSocial: 'PREFEITURA MUNICIPAL DE LAURO DE FREITAS',
        },
        unidadeOrgao: {
          municipioNome: 'Lauro de Freitas',
          ufSigla: 'BA',
        },
      },
      {
        // suspensa mesmo com data futura
        anoCompra: 2026,
        sequencialCompra: 105,
        numeroCompra: '023',
        modalidadeId: 6,
        modalidadeNome: 'Pregão Eletrônico',
        situacaoCompraIdPncp: 4,
        situacaoCompraNomePncp: 'Suspensa',
        objetoCompra: 'Mangueira hidráulica suspensa',
        dataEncerramentoPropostaPncp: '2026-12-22T10:00:00',
        orgaoEntidadeCnpj: '13937032000160',
        orgaoEntidadeRazaoSocial: 'PREFEITURA MUNICIPAL DE CAMAÇARI',
        unidadeOrgaoUfSigla: 'BA',
      },
      {
        anoCompra: 2026,
        sequencialCompra: 102,
        numeroCompra: '020',
        modalidadeId: 6,
        modalidadeNome: 'Pregão Eletrônico',
        situacaoCompraId: 1,
        objetoCompra: 'Aquisição de material de expediente escolar',
        dataEncerramentoProposta: '2026-12-15T09:00:00',
        orgaoEntidade: {
          cnpj: '13937032000160',
          razaoSocial: 'SECRETARIA DE EDUCAÇÃO',
        },
        unidadeOrgao: {
          municipioNome: 'Salvador',
          ufSigla: 'BA',
        },
      },
    ];

    const openOnly = filterAndNormalizePncpSearchResults(
      rawList,
      'mangueira hidraulica',
      { now: fixedNow }
    );
    // Só os 2 abertos, ordenados pelo menor prazo primeiro (021 em 09/12 antes de 019 em 18/12)
    assert.equal(openOnly.length, 2);
    assert.equal(openOnly[0].processNumber, 'PE 021/2026');
    assert.equal(openOnly[0].isOpen, true);
    assert.equal(openOnly[0].daysUntilClose, 1);
    assert.equal(openOnly[1].processNumber, 'PE 019/2026');
    assert.equal(openOnly[1].isOpen, true);

    // Com includeClosed: true, abertos continuam primeiro por urgência e encerrados/suspensos vêm abaixo
    const withClosed = filterAndNormalizePncpSearchResults(
      rawList,
      'mangueira hidraulica',
      { includeClosed: true, now: fixedNow }
    );
    assert.equal(withClosed.length, 4);
    assert.equal(withClosed[0].processNumber, 'PE 021/2026');
    assert.equal(withClosed[1].processNumber, 'PE 019/2026');
    assert.equal(withClosed[2].isOpen, false);
    assert.equal(withClosed[3].isOpen, false);
    assert.ok(withClosed.some((r) => r.statusLabel === 'Suspensa'));
    assert.ok(withClosed.some((r) => r.statusLabel === 'Encerrado'));
  });

  it('normaliza registros planos da API Dados Abertos (Compras.gov.br), remove excluídos e deduplica códigos', () => {
    const fixedNow = new Date('2026-12-08T15:00:00Z');
    const dadosAbertosPayload = [
      {
        numeroControlePNCP: '13937032000160-1-000044/2026',
        anoCompraPncp: 2026,
        sequencialCompraPncp: 44,
        numeroCompra: '90012',
        modalidadeIdPncp: 6,
        modalidadeNome: 'Pregão - Eletrônico',
        situacaoCompraIdPncp: 1,
        situacaoCompraNomePncp: 'Divulgada no PNCP',
        objetoCompra:
          'Aquisição de peças automotivas, mangueiras hidráulicas e filtros para frota pesada',
        orgaoEntidadeCnpj: '13937032000160',
        orgaoEntidadeRazaoSocial: 'PREFEITURA MUNICIPAL DE FEIRA DE SANTANA',
        unidadeOrgaoMunicipioNome: 'Feira de Santana',
        unidadeOrgaoUfSigla: 'BA',
        unidadeOrgaoCodigoUnidade: '983515',
        dataEncerramentoPropostaPncp: '2026-12-20T09:00:00',
        valorTotalEstimado: 185400.5,
        contratacaoExcluida: false,
      },
      {
        // registro duplicado do mesmo código PNCP deve ser deduplicado
        numeroControlePNCP: '13937032000160-1-000044/2026',
        anoCompraPncp: 2026,
        sequencialCompraPncp: 44,
        numeroCompra: '90012',
        modalidadeIdPncp: 6,
        situacaoCompraIdPncp: 1,
        objetoCompra: 'Aquisição de peças automotivas e mangueiras hidráulicas',
        orgaoEntidadeCnpj: '13937032000160',
        orgaoEntidadeRazaoSocial: 'PREFEITURA MUNICIPAL DE FEIRA DE SANTANA',
        unidadeOrgaoMunicipioNome: 'Feira de Santana',
        unidadeOrgaoUfSigla: 'BA',
        dataEncerramentoPropostaPncp: '2026-12-20T09:00:00',
        contratacaoExcluida: false,
      },
      {
        // contratação excluída deve ser ignorada
        numeroControlePNCP: '13937032000160-1-000045/2026',
        anoCompraPncp: 2026,
        sequencialCompraPncp: 45,
        numeroCompra: '90013',
        modalidadeIdPncp: 6,
        situacaoCompraIdPncp: 1,
        objetoCompra: 'Aquisição de mangueiras hidráulicas cancelada',
        orgaoEntidadeCnpj: '13937032000160',
        orgaoEntidadeRazaoSocial: 'PREFEITURA MUNICIPAL DE FEIRA DE SANTANA',
        unidadeOrgaoUfSigla: 'BA',
        dataEncerramentoPropostaPncp: '2026-12-20T09:00:00',
        contratacaoExcluida: true,
      },
    ];

    const normalized = filterAndNormalizePncpSearchResults(
      dadosAbertosPayload,
      'mangueira',
      { now: fixedNow }
    );
    assert.equal(normalized.length, 1);
    assert.equal(normalized[0].identifier.canonicalCode, '13937032000160-1-000044/2026');
    assert.equal(normalized[0].processNumber, 'PE 90012/2026');
    assert.equal(normalized[0].agencyName, 'PREFEITURA MUNICIPAL DE FEIRA DE SANTANA');
    assert.equal(normalized[0].agencyCityState, 'Feira de Santana - BA');
    assert.equal(normalized[0].uasgCode, '983515');
    assert.equal(normalized[0].sessionDate, '2026-12-20');
    assert.equal(normalized[0].closingDateTime, '2026-12-20T09:00:00');
    assert.equal(normalized[0].isOpen, true);
    assert.equal(normalized[0].estimatedTotal, 185400.5);
  });

  it('avalia alertas de certidões (vencidas, <=5d, <=15d), pregão no dia e entregas urgentes', () => {
    const now = new Date('2026-12-07T12:00:00Z');
    const certs: CompanyCertificateItem[] = [
      {
        id: 'CERT-1',
        name: 'CND Federal',
        issuer: 'Receita Federal',
        expiryDate: '2026-12-01', // vencida
        active: true,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      {
        id: 'CERT-2',
        name: 'CRF FGTS',
        issuer: 'Caixa',
        expiryDate: '2026-12-10', // vence em 3 dias (<=5d)
        active: true,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      {
        id: 'CERT-3',
        name: 'CNDT Trabalhista',
        issuer: 'TST',
        expiryDate: '2026-12-18', // vence em 11 dias (<=15d)
        active: true,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ];

    const bids: PublicBidItem[] = [
      {
        id: 'LIC-1',
        processNumber: 'PE 088/2026',
        modality: 'pregao_eletronico',
        status: 'proposta_enviada',
        objectSummary: 'Fornecimento de mangueiras hidráulicas',
        agencyName: 'Prefeitura de Feira de Santana',
        sessionDate: '2026-12-07', // HOJE
        proposalValidityDays: 60,
        items: [],
        createdAt: '2026-12-01',
        updatedAt: '2026-12-01',
      },
      {
        id: 'LIC-2',
        processNumber: 'PE 050/2026',
        modality: 'pregao_eletronico',
        status: 'empenhado',
        objectSummary: 'Filtros e lubrificantes',
        agencyName: 'Prefeitura de Camaçari',
        commitmentNumber: '2026NE00120',
        deliveryDeadlineDate: '2026-12-09', // entrega em 2 dias (urgente <=5d)
        proposalValidityDays: 60,
        items: [],
        createdAt: '2026-11-20',
        updatedAt: '2026-11-20',
      },
    ];

    const alerts = evaluateBiddingAndCertificateAlerts(bids, certs, now);
    const categories = alerts.map((a) => a.category);

    assert.ok(categories.includes('certificate_expired'));
    assert.ok(categories.includes('certificate_5d'));
    assert.ok(categories.includes('certificate_15d'));
    assert.ok(categories.includes('bid_session_today'));
    assert.ok(categories.includes('bid_delivery_urgent'));
    assert.equal(alerts.length, 5);
  });
});
