import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBidFinancials,
  getCertificateExpiryStatus,
  getDeliveryDeadlineStatus,
  normalizeFirestoreCertificate,
  normalizeFirestorePublicBid,
  numberToPortugueseCurrencyWords,
  toFirestoreCertificatePayload,
  toFirestorePublicBidPayload,
  validateCertificateDraft,
  validatePublicBidDraft,
  type BidLineItem,
  type PublicBidItem,
} from './biddingModule';
import { buildBidProposalPdfModel } from './biddingPdfGenerator';
import {
  createInMemoryCanonicalAdapter,
  executeCanonicalCreateQuote,
  executeCanonicalProposalSave,
} from './canonicalSyncEngine';

describe('Fase 2 — Licitações, Empenhos & Certidões (biddingModule)', () => {
  it('calcula totais financeiros em centavos inteiros (desconto s/ edital e margem)', () => {
    const items: BidLineItem[] = [
      {
        id: 'BLI-1',
        itemNumber: '01',
        description: 'Mangueira Hidráulica R2AT 1/2"',
        brandModel: 'Gates',
        unit: 'UN',
        quantity: 10,
        referenceUnitPrice: 200.0,
        costUnitPrice: 100.0,
        bidUnitPrice: 150.0,
        itemType: 'part',
      },
      {
        id: 'BLI-2',
        itemNumber: '02',
        description: 'Prensagem e Instalação Hidráulica',
        brandModel: 'SERVIÇO',
        unit: 'SV',
        quantity: 2,
        referenceUnitPrice: 250.0,
        costUnitPrice: 50.0,
        bidUnitPrice: 200.0,
        itemType: 'service',
      },
    ];

    const fin = calculateBidFinancials(items);
    assert.equal(fin.referenceTotal, 2500);
    assert.equal(fin.offeredTotal, 1900);
    assert.equal(fin.costTotal, 1100);
    assert.equal(fin.grossProfit, 800);
    assert.equal(fin.partsTotal, 1500);
    assert.equal(fin.servicesTotal, 400);
    assert.equal(fin.discountVsReferencePercent, 24);
    assert.equal(fin.marginPercent, 42.11);
  });

  it('converte valores monetários em português por extenso (exigido em propostas)', () => {
    assert.equal(numberToPortugueseCurrencyWords(0), 'ZERO REAIS');
    assert.equal(numberToPortugueseCurrencyWords(1), 'UM REAL');
    assert.equal(numberToPortugueseCurrencyWords(100), 'CEM REAIS');
    assert.equal(
      numberToPortugueseCurrencyWords(1250.5),
      'MIL, DUZENTOS E CINQUENTA REAIS E CINQUENTA CENTAVOS'
    );
    assert.equal(
      numberToPortugueseCurrencyWords(1000000),
      'UM MILHÃO DE REAIS'
    );
    assert.equal(
      numberToPortugueseCurrencyWords(1000001.01),
      'UM MILHÃO E UM REAIS E UM CENTAVO'
    );
  });

  it('classifica vencimento de certidões (vencida, vence hoje, <=15d, válida)', () => {
    const fixedNow = new Date(2026, 5, 15); // 2026-06-15

    const expired = getCertificateExpiryStatus('2026-06-10', fixedNow);
    assert.equal(expired.status, 'expired');
    assert.equal(expired.daysRemaining, -5);

    const today = getCertificateExpiryStatus('2026-06-15', fixedNow);
    assert.equal(today.status, 'expiring_soon');
    assert.equal(today.daysRemaining, 0);

    const soon = getCertificateExpiryStatus('2026-06-25', fixedNow);
    assert.equal(soon.status, 'expiring_soon');
    assert.equal(soon.daysRemaining, 10);

    const valid = getCertificateExpiryStatus('2026-08-01', fixedNow);
    assert.equal(valid.status, 'valid');
    assert.ok((valid.daysRemaining ?? 0) > 15);
  });

  it('monitora prazo de entrega e suprime alerta em licitações encerradas', () => {
    const fixedNow = new Date(2026, 5, 15);

    const overdue = getDeliveryDeadlineStatus('2026-06-12', 'empenhado', fixedNow);
    assert.equal(overdue.overdue, true);
    assert.equal(overdue.urgent, true);

    const urgent = getDeliveryDeadlineStatus('2026-06-18', 'em_entrega', fixedNow);
    assert.equal(urgent.overdue, false);
    assert.equal(urgent.urgent, true);

    const done = getDeliveryDeadlineStatus('2026-06-12', 'pago_concluido', fixedNow);
    assert.equal(done.overdue, false);
    assert.equal(done.urgent, false);
    assert.equal(done.label, '');
  });

  it('normaliza, serializa e valida licitações e certidões para Firestore sem undefined', () => {
    const bidValidationBad = validatePublicBidDraft({
      processNumber: '',
      agencyName: '',
      objectSummary: '',
      modality: 'invalida',
      status: 'invalido',
    });
    assert.equal(bidValidationBad.valid, false);
    assert.ok(bidValidationBad.errors.processNumber);
    assert.ok(bidValidationBad.errors.agencyName);

    const normalizedBid = normalizeFirestorePublicBid('LIC-01', {
      processNumber: 'PE 045/2026',
      modality: 'pregao_eletronico',
      status: 'empenhado',
      agencyName: 'Prefeitura Municipal de Ananindeua',
      agencyCnpj: '05.058.441/0001-68',
      objectSummary: 'Aquisição de peças hidráulicas',
      commitmentNumber: '2026NE000123',
      items: [
        {
          id: 'BLI-1',
          itemNumber: '01',
          description: 'Filtro de óleo hidráulico',
          brandModel: 'Tecfil',
          unit: 'un',
          quantity: 4,
          referenceUnitPrice: 120,
          costUnitPrice: 60,
          bidUnitPrice: 95,
          itemType: 'part',
        },
      ],
    });
    const bidPayload = toFirestorePublicBidPayload(normalizedBid);
    assert.equal(bidPayload.processNumber, 'PE 045/2026');
    assert.equal(bidPayload.modality, 'pregao_eletronico');
    assert.equal(bidPayload.status, 'empenhado');
    assert.ok(!Object.values(bidPayload).includes(undefined));

    const certBad = validateCertificateDraft({
      name: '',
      issuer: '',
      expiryDate: '15/06/2026',
    });
    assert.equal(certBad.valid, false);

    const normCert = normalizeFirestoreCertificate('CERT-1', {
      name: 'CRF FGTS',
      issuer: 'Caixa Econômica Federal',
      expiryDate: '2026-07-10',
      active: true,
    });
    const certPayload = toFirestoreCertificatePayload(normCert);
    assert.equal(certPayload.name, 'CRF FGTS');
    assert.equal(certPayload.active, true);
    assert.ok(!Object.values(certPayload).includes(undefined));
  });

  it('gera modelo PDF oficial 100% MAIÚSCULO com valor por extenso', () => {
    const bid: PublicBidItem = {
      id: 'LIC-PDF-1',
      processNumber: 'PE 099/2026',
      modality: 'pregao_eletronico',
      status: 'em_montagem',
      uasgOrPortal: 'Compras.gov · UASG 980001',
      objectSummary: 'Fornecimento de mangueiras e filtros para frota municipal',
      agencyName: 'Secretaria Estadual de Obras',
      agencyCnpj: '11.222.333/0001-81',
      agencyCityState: 'Belém - PA',
      proposalValidityDays: 60,
      items: [
        {
          id: 'BLI-A',
          itemNumber: '01',
          description: 'Mangueira hidráulica R2AT 3/4"',
          brandModel: 'Gates',
          unit: 'UN',
          quantity: 5,
          referenceUnitPrice: 300,
          costUnitPrice: 150,
          bidUnitPrice: 250,
          itemType: 'part',
        },
      ],
      createdAt: '2026-06-01T10:00:00.000Z',
      updatedAt: '2026-06-01T10:00:00.000Z',
    };

    const model = buildBidProposalPdfModel(bid);
    assert.equal(model.filename, 'PROPOSTA_LICITACAO_PE_099_2026.pdf');
    assert.equal(model.agencyName, 'SECRETARIA ESTADUAL DE OBRAS');
    assert.equal(model.offeredTotal, 1250);
    assert.equal(model.offeredTotalWords, 'MIL, DUZENTOS E CINQUENTA REAIS');
    assert.equal(model.rows.length, 1);
    assert.equal(model.rows[0].brandModel, 'GATES');
  });

  it('preserva e permite atualizar Nome/Empresa e Telefone do cliente ao salvar proposta canônica', async () => {
    const adapter = createInMemoryCanonicalAdapter();
    const actor = { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com', role: 'admin' as const };
    const created = await executeCanonicalCreateQuote(
      adapter,
      {
        canonicalId: 'COT-0099',
        protocol: '#COT-0099',
        origin: 'erp_manual',
        customerName: 'Gustavo Oficina',
        customerPhone: '(91) 98888-1111',
        customerDocument: '12.345.678/0001-99',
        vehicleSummary: 'Caminhão Mercedes 1620',
        rawPartsText: 'Mangueira de direção',
      },
      actor
    );
    assert.equal(created.ok, true);
    assert.ok(created.record);

    const saved = await executeCanonicalProposalSave(adapter, {
      canonicalId: 'COT-0099',
      expectedVersion: created.record.version,
      targetStatus: 'proposta_preparada',
      items: [
        {
          lineId: 'L1',
          sku: 'PC-AV-01',
          name: 'Mangueira de direção hidráulica',
          quantity: 1,
          unitPrice: 320,
          itemType: 'part',
        },
      ],
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: 'À vista',
      deliveryLeadTime: 'Imediato',
      customerDetails: {
        name: 'Gustavo Transportes e Logística LTDA',
        phone: '(91) 99999-2222',
        document: '12.345.678/0001-99',
        contactName: 'Gustavo',
        address: 'Av. Augusto Montenegro, 1500',
        neighborhood: 'Parque Verde',
        zipCode: '66635-110',
        cityState: 'Belém - PA',
      },
      actor,
    });

    assert.equal(saved.ok, true);
    assert.equal(saved.record?.customer.name, 'Gustavo Transportes e Logística LTDA');
    assert.equal(saved.record?.customer.phone, '(91) 99999-2222');
    assert.equal(saved.record?.customer.phoneNormalized55, '5591999992222');
    assert.equal(saved.record?.customer.address, 'Av. Augusto Montenegro, 1500');
    assert.equal(saved.record?.customer.zipCode, '66635-110');
  });
});
