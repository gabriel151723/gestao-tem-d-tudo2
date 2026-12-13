import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CARD_BRANDS,
  DEFAULT_COMPANY_PROFILE,
  DEFAULT_DELIVERY_LEAD_TIME,
  DEFAULT_QUOTE_VALIDITY_DAYS,
  DELIVERY_LEAD_TIME_OPTIONS,
  INVOICE_PAYMENT_TYPES,
  formatDefaultValidityPtBr,
  formatInstallmentOptionLabel,
  formatPaymentDetailsSummary,
  formatValidityDatePtBr,
  getMaxInstallmentsForPaymentType,
  getNextSequentialServiceCode,
  matchStandardDeliveryLeadTime,
  normalizeCompanyProfile,
  normalizeFirestoreService,
  normalizeServiceId,
  sanitizeCardBrand,
  sanitizePaymentInstallments,
  supportsCardBrandForPaymentType,
  toFirestoreCompanyProfilePayload,
  toFirestoreServicePayload,
  validateServiceDraft,
} from './serviceCatalog';
import { calculateProposalFinancials } from './pricingAndWhatsApp';
import {
  deriveCatalogLinks,
  formatSequentialQuoteId,
  formatSequentialQuoteProtocol,
  generateCanonicalQuoteId,
  getHighestSequentialQuoteNumber,
  getNextAdhocItemCode,
  normalizeRawToCanonicalQuote,
  parseSequentialQuoteNumber,
  serializeCanonicalToSolicitacaoDoc,
  serializeCanonicalToOrderMirrorDoc,
} from './canonicalContract';
import {
  createSecuritySettingsPayload,
  validateNewDeletePassword,
  verifyQuoteDeletePassword,
} from './securitySettings';
import {
  appendAuthDiagnosticToErrorMessage,
  createInMemoryCanonicalAdapter,
  executeCanonicalCreateQuote,
  executeCanonicalProposalSave,
  executeCanonicalStatusTransition,
  formatFirestoreProposalSaveError,
  isFirestorePermissionDeniedText,
} from './canonicalSyncEngine';
import {
  buildNfeSummaryText,
  buildQuotePdfDocumentModel,
  sanitizePdfItemDescription,
  stripMadeToOrderFromText,
  toPdfUpper,
} from './quotePdfGenerator';
import {
  clearQuotePricingDraft,
  getQuotePricingDraftKey,
  getQuotePricingDraftTimestamp,
  hasQuotePricingDraft,
  loadQuotePricingDraft,
  parseQuotePricingDraftImport,
  saveQuotePricingDraft,
  serializeQuotePricingDraftExport,
  type MinimalStorageLike,
} from './quoteDraftStorage';
import {
  canonicalQuoteToOrder,
  deductCatalogStockForOrder,
  filterProducts,
  generateWhatsAppQuoteMessage,
  normalizeFirestoreProduct,
  toFirestoreProductPayload,
  validateProductInput,
  type Product,
} from './erpLogic';
import {
  formatCfopInput,
  normalizeFirestoreOperationNature,
  normalizeFirestoreSeller,
  toFirestoreOperationNaturePayload,
  toFirestoreSellerPayload,
  validateOperationNatureDraft,
  validateSellerDraft,
} from './auxiliaryRegistrations';

describe('Cadastro de Serviços, Orçamentos Mistos (Peças + Serviços) & PDF do Cliente', () => {
  it('valida rascunho de serviço, gera código sequencial e sanitiza payload Firestore', () => {
    const invalid = validateServiceDraft({
      code: '',
      name: 'AB',
      category: '',
      defaultPrice: -10,
    });
    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors.code);
    assert.ok(invalid.errors.name);
    assert.ok(invalid.errors.defaultPrice);

    const nextCode = getNextSequentialServiceCode([
      { code: 'SRV-001' },
      { code: 'SRV-007' },
    ]);
    assert.equal(nextCode, 'SRV-08');
    assert.equal(normalizeServiceId('SRV 008 / TESTE'), 'SRV-008-TESTE');

    const payload = toFirestoreServicePayload({
      id: 'SRV-08',
      code: 'SRV-08',
      name: 'Serviço de troca de amortecedores',
      category: 'Suspensão e Direção',
      defaultPrice: 350.5,
      estimatedDuration: '2h',
      description: 'Mão de obra completa dianteira',
      active: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    const normalized = normalizeFirestoreService('SRV-08', payload);
    assert.equal(normalized.code, 'SRV-08');
    assert.equal(normalized.defaultPrice, 350.5);
    assert.equal(normalized.estimatedDuration, '2h');
    assert.equal(normalized.active, true);
  });

  it('normaliza e sanitiza perfil da empresa para cabeçalho do PDF', () => {
    const payload = toFirestoreCompanyProfilePayload({
      ...DEFAULT_COMPANY_PROFILE,
      companyName: 'MANGUEIRAS AUTO PEÇAS E SERVIÇOS LTDA',
      defaultSeller: 'MARCIO',
    });
    const normalized = normalizeCompanyProfile(payload);
    assert.equal(normalized.companyName, 'MANGUEIRAS AUTO PEÇAS E SERVIÇOS LTDA');
    assert.equal(normalized.defaultSeller, 'MARCIO');
    assert.equal(normalized.cnpj, DEFAULT_COMPANY_PROFILE.cnpj);
  });

  it('calcula totais separados de Peças e Serviços em centavos e ignora serviços na baixa de estoque', async () => {
    const financials = calculateProposalFinancials(
      [
        {
          lineId: 'line-1',
          sku: 'P-001',
          name: 'OLEO DE MOTOR 5W30',
          quantity: 4,
          unitPrice: 48.0,
          unitCost: 30.0,
          itemType: 'part',
          catalogProductId: 'prod-1',
          catalogSku: 'P-001',
        },
        {
          lineId: 'line-2',
          sku: 'SRV-001',
          name: 'SERVIÇO DE TROCA DE ÓLEO E FILTRO',
          quantity: 1,
          unitPrice: 120.0,
          unitCost: 0,
          itemType: 'service',
          serviceId: 'SRV-001',
        },
      ],
      0,
      0
    );

    assert.equal(financials.valid, true);
    assert.equal(financials.partsSubtotal, 192);
    assert.equal(financials.servicesSubtotal, 120);
    assert.equal(financials.itemsSubtotal, 312);
    assert.equal(financials.finalTotal, 312);
    assert.equal(financials.partsLineCount, 1);
    assert.equal(financials.servicesLineCount, 1);

    // deriveCatalogLinks nunca vincula serviço ao estoque físico
    const links = deriveCatalogLinks([
      {
        sku: 'P-001',
        name: 'OLEO DE MOTOR 5W30',
        quantity: 4,
        unitPrice: 48,
        itemType: 'part',
        catalogProductId: 'prod-1',
        catalogSku: 'P-001',
      },
      {
        sku: 'SRV-001',
        name: 'SERVIÇO DE TROCA DE ÓLEO',
        quantity: 1,
        unitPrice: 120,
        itemType: 'service',
        catalogProductId: 'prod-1', // mesmo se vier poluído, deve ignorar!
        catalogSku: 'P-001',
      },
    ]);
    assert.equal(links.length, 1);
    assert.equal(links[0].productId, 'prod-1');

    // deductCatalogStockForOrder também ignora serviços
    const mockProducts: Product[] = [
      {
        id: 'prod-1',
        sku: 'P-001',
        name: 'OLEO DE MOTOR 5W30',
        oem: '5W30-OEM',
        category: 'Linha Leve',
        system: 'Componentes de Motor',
        application: 'Fiat Doblo 1.4 Flex',
        stock: 10,
        demo: false,
        referencePrice: 48,
        costPrice: 30,
        stockStatus: 'Disponível para Cotação',
        vehicleModel: 'Doblo',
        vehicleYear: '2013',
      },
    ];
    const deduction = deductCatalogStockForOrder(mockProducts, [
      {
        sku: 'P-001',
        name: 'OLEO DE MOTOR 5W30',
        quantity: 4,
        unitPrice: 48,
        itemType: 'part',
        catalogProductId: 'prod-1',
        catalogSku: 'P-001',
      },
      {
        sku: 'P-001',
        name: 'SERVIÇO AVULSO',
        quantity: 3,
        unitPrice: 100,
        itemType: 'service',
      },
    ]);
    assert.equal(deduction.updatedProducts[0].stock, 6);

    // Fluxo canônico completo: salvar proposta mista + concluir venda baixa apenas a peça física
    const initialRaw = {
      id: 'quote-doblo-1',
      protocolo: '#COT-DOBLO-01',
      nome_cliente: 'PRIME BENEFICIOS EM CARTAO LTDA',
      whatsapp: '71987491709',
      dados_veiculo: 'FIAT DOBLO ATRACTIVE FIRE 1.4 FLEX 2013/2013',
      peca_solicitada: 'OLEO DE MOTOR 5W30',
      status: 'pendente',
      data_criacao: '2026-03-01T14:53:00.000Z',
    };
    const canonicalInit = normalizeRawToCanonicalQuote(
      'quote-doblo-1',
      initialRaw,
      'solicitacoes_orcamento'
    );
    const adapter = createInMemoryCanonicalAdapter({
      solicitacoes_orcamento: {
        'quote-doblo-1': serializeCanonicalToSolicitacaoDoc(canonicalInit),
      },
      orders: {
        'quote-doblo-1': serializeCanonicalToOrderMirrorDoc(canonicalInit),
      },
      products: {
        'prod-1': { ...mockProducts[0] },
      },
    });

    const saveRes = await executeCanonicalProposalSave(adapter, {
      canonicalId: 'quote-doblo-1',
      expectedVersion: canonicalInit.version,
      targetStatus: 'proposta_enviada_confirmada',
      items: [
        {
          lineId: 'l-part-1',
          sku: 'P-001',
          name: 'OLEO DE MOTOR 5W30',
          quantity: 4,
          unitPrice: 48,
          unitCost: 30,
          itemType: 'part',
          brand: 'NOVO',
          catalogProductId: 'prod-1',
          catalogSku: 'P-001',
        },
        {
          lineId: 'l-srv-1',
          sku: 'SRV-001',
          name: 'SERVIÇO DE TROCA DE ÓLEO',
          quantity: 1,
          unitPrice: 120,
          itemType: 'service',
          brand: 'SERVIÇO',
          serviceId: 'SRV-001',
        },
      ],
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: 'FATURA NFE ELETRONICA',
      deliveryLeadTime: 'Imediato',
      customerDetails: {
        document: '05.340.639/0001-30',
        contactName: 'RENATO',
        address: 'RUA CALAZANS NETO 12',
        neighborhood: 'ITAPUA',
        zipCode: '41610-000',
        cityState: 'SALVADOR / BA',
      },
      vehicleDetails: {
        model: 'FIAT DOBLO ATRACTIVE',
        engine: '1.4 FIRE FLEX',
        year: '2013/2013',
        licensePlate: 'OUF3136',
        chassis: '9BD119609D1099788',
      },
      invoiceDetails: {
        sellerName: 'MARCIO',
        validityDate: '15/03/2026',
        invoicePaymentType: 'FATURA NFE ELETRONICA',
        invoiceDescription: 'PRIME GERENCIADORA',
        nfeNumber: '000458',
        nfeStatus: 'emitida',
      },
      actor: { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com', role: 'admin' },
    });

    assert.equal(saveRes.ok, true);
    assert.equal(saveRes.record?.proposal.partsSubtotal, 192);
    assert.equal(saveRes.record?.proposal.servicesSubtotal, 120);
    assert.equal(saveRes.record?.vehicle.model, 'FIAT DOBLO ATRACTIVE');
    assert.equal(saveRes.record?.vehicle.engine, '1.4 FIRE FLEX');
    assert.equal(saveRes.record?.vehicle.year, '2013/2013');
    assert.equal(saveRes.record?.vehicle.licensePlate, 'OUF3136');
    assert.equal(saveRes.record?.customer.document, '05.340.639/0001-30');
    assert.equal(saveRes.record?.proposal.nfeNumber, '000458');
    assert.equal(saveRes.record?.proposal.nfeStatus, 'emitida');

    // Conclui venda: deve baixar 4 un. de prod-1 (10 -> 6) e ignorar o serviço
    const completeRes = await executeCanonicalStatusTransition(adapter, {
      canonicalId: 'quote-doblo-1',
      targetStatus: 'venda_concluida',
      expectedVersion: saveRes.record!.version,
      actor: { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com', role: 'admin' },
    });
    assert.equal(completeRes.ok, true);
    assert.equal(adapter.collections.products.get('prod-1')?.stock, 6);

    // Verifica projeção Order e WhatsApp com serviços separados
    const projectedOrder = canonicalQuoteToOrder(saveRes.record!);
    assert.equal(projectedOrder.vehicleModel, 'FIAT DOBLO ATRACTIVE');
    assert.equal(projectedOrder.vehicleEngine, '1.4 FIRE FLEX');
    assert.equal(projectedOrder.vehicleYear, '2013/2013');
    assert.equal(projectedOrder.licensePlate, 'OUF3136');
    assert.equal(projectedOrder.partsSubtotal, 192);
    assert.equal(projectedOrder.servicesSubtotal, 120);

    const waMsg = generateWhatsAppQuoteMessage(projectedOrder);
    assert.ok(waMsg.includes('*PEÇAS, SERVIÇOS E VALORES:*'));
    assert.ok(waMsg.includes('[SERVIÇO]'));
    assert.ok(waMsg.includes('*Total de Peças:*'));
    assert.ok(waMsg.includes('*Valor Serviços:*'));
  });

  it('monta modelo de PDF fiel ao layout da oficina (peças antes de serviços, qtde com zero à esquerda, apenas PEÇA/SERVIÇO sem marca e totais separados)', () => {
    const model = buildQuotePdfDocumentModel({
      protocol: '#COT-1234',
      createdAt: '05/03/2026 14:53',
      validityDate: '12/03/2026',
      vehicleInfo: 'FIAT DOBLO ATRACTIVE · Motor 1.4 FIRE FLEX · Ano 2013/2013 · Placa OUF3136',
      vehicleModel: 'Fiat Doblo Atractive',
      vehicleEngine: '1.4 Fire Flex',
      vehicleYear: '2013/2013',
      licensePlate: 'ouf3136',
      chassis: '9bd119609d1099788',
      customerName: 'PRIME BENEFICIOS EM CARTAO LTDA',
      customerDocument: '05.340.639/0001-30',
      customerPhone: '(71) 98749-1709',
      invoicePaymentType: 'FATURA NFE ELETRONICA',
      invoiceDescription: 'PRIME GERENCIADORA',
      nfeNumber: '000458',
      nfeStatus: 'emitida',
      items: [
        // Inserindo serviço primeiro propositalmente para testar ordenação (peças primeiro, serviços depois)
        {
          sku: 'SRV-001',
          name: 'SERVIÇO DE TROCA DA CORREIA DENTADA',
          quantity: 1,
          unitPrice: 180,
          itemType: 'service',
        },
        {
          sku: 'KIT-01',
          name: 'KIT CORREIA DENTADA',
          brand: 'GATES',
          quantity: 1,
          unitPrice: 195,
          itemType: 'part',
        },
        {
          sku: 'OL-5W30',
          name: 'OLEO DE MOTOR 5W30',
          quantity: 4,
          unitPrice: 48,
          itemType: 'part',
        },
      ],
    });

    assert.equal(model.filename, 'ORCAMENTO_OUF3136.pdf');
    assert.equal(model.vehicleModel, 'FIAT DOBLO ATRACTIVE');
    assert.equal(model.vehicleEngine, '1.4 FIRE FLEX');
    assert.equal(model.vehicleYear, '2013/2013');
    assert.equal(model.licensePlate, 'OUF3136');
    assert.equal(model.chassis, '9BD119609D1099788');
    assert.equal(model.rows.length, 3);
    // Peças vêm antes dos serviços e coluna Tipo exibe apenas PEÇA/SERVIÇO (sem marca no PDF)
    assert.equal(model.rows[0].isService, false);
    assert.equal(model.rows[0].brand, 'PEÇA');
    assert.equal(model.rows[0].quantityFormatted, '01');
    assert.equal(model.rows[1].isService, false);
    assert.equal(model.rows[1].brand, 'PEÇA');
    assert.equal(model.rows[1].quantityFormatted, '04');
    // Serviço por último com Tipo = SERVIÇO
    assert.equal(model.rows[2].isService, true);
    assert.equal(model.rows[2].brand, 'SERVIÇO');
    assert.equal(model.rows[2].quantityFormatted, '01');

    assert.equal(model.partsSubtotal, 387);
    assert.equal(model.servicesSubtotal, 180);
    assert.equal(model.finalTotal, 567);

    const nfeText = buildNfeSummaryText({
      protocol: '#COT-1234',
      vehicleInfo: 'FIAT DOBLO ATRACTIVE FIRE 1.4 FLEX 2013/2013',
      licensePlate: 'OUF3136',
      customerName: 'PRIME BENEFICIOS EM CARTAO LTDA',
      customerDocument: '05.340.639/0001-30',
      invoicePaymentType: 'FATURA NFE ELETRONICA',
      invoiceDescription: 'PRIME GERENCIADORA',
      nfeNumber: '000458',
      nfeStatus: 'emitida',
      items: [
        { sku: 'KIT-01', name: 'KIT CORREIA DENTADA', quantity: 1, unitPrice: 195, itemType: 'part' },
        { sku: 'SRV-001', name: 'SERVIÇO DE TROCA DA CORREIA DENTADA', quantity: 1, unitPrice: 180, itemType: 'service' },
      ],
    });
    assert.ok(nfeText.includes('PEÇAS (NF-e Produtos'));
    assert.ok(nfeText.includes('SERVIÇOS (NFS-e Mão de Obra'));
    assert.ok(nfeText.includes('Subtotal Peças: R$ 195,00'));
    assert.ok(nfeText.includes('Subtotal Serviços: R$ 180,00'));
    assert.ok(nfeText.includes('TOTAL GERAL: R$ 375,00'));

    // Fallback para orçamento legado + garante que dados do site (Forma de Pagamento / Sob Encomenda) entram limpos sem textos fixos antigos
    const legacyModel = buildQuotePdfDocumentModel({
      protocol: '#COT-9999',
      vehicleInfo: 'Toyota Hilux · Motor 2.8 Diesel · Ano 2021 · Placa ABC1D23 · Chassi 9AJ000111',
      customerName: 'OFICINA SILVA',
      paymentTerms: 'PIX à vista ou Faturamento mediante cadastro',
      deliveryLeadTime: 'Pronta entrega — Envio imediato após confirmação',
      items: [
        { sku: 'FIL-1', name: 'FILTRO DE OLEO', quantity: 1, unitPrice: 80, madeToOrder: true },
      ],
    });
    assert.equal(legacyModel.vehicleModel, 'TOYOTA HILUX');
    assert.equal(legacyModel.vehicleEngine, '2.8 DIESEL');
    assert.equal(legacyModel.vehicleYear, '2021');
    assert.equal(legacyModel.licensePlate, 'ABC1D23');
    assert.equal(legacyModel.chassis, '9AJ000111');
    assert.equal(
      legacyModel.paymentTerms,
      'PIX À VISTA OU FATURAMENTO MEDIANTE CADASTRO'
    );
    assert.equal(legacyModel.paymentDescription, '');
    assert.equal(legacyModel.sellerName, '');
    assert.equal(legacyModel.rows[0].description, 'FILTRO DE OLEO');
    assert.equal(legacyModel.rows[0].madeToOrder, true);
  });

  it('valida cadastros de Vendedores, Natureza de Operação (NF-e) e Marca opcional em Produtos', () => {
    // Vendedores
    const badSeller = validateSellerDraft({ name: 'A', email: 'email-invalido' });
    assert.equal(badSeller.valid, false);
    assert.ok(badSeller.errors.name);
    assert.ok(badSeller.errors.email);

    const sellerPayload = toFirestoreSellerPayload({
      id: 'VND-PAULO',
      name: 'Paulo Silva',
      phone: '(71) 98749-1709',
      email: 'paulo@mangueiras.com.br',
      active: true,
      createdAt: '2026-04-01T10:00:00.000Z',
      updatedAt: '2026-04-01T10:00:00.000Z',
    });
    const normSeller = normalizeFirestoreSeller('VND-PAULO', sellerPayload);
    assert.equal(normSeller.name, 'Paulo Silva');
    assert.equal(normSeller.phone, '(71) 98749-1709');
    assert.equal(normSeller.email, 'paulo@mangueiras.com.br');
    assert.equal(normSeller.active, true);

    // Natureza de Operação
    assert.equal(formatCfopInput('5.102-abc'), '5102');
    const badNature = validateOperationNatureDraft({
      description: 'OK',
      cfop: '51',
      type: 'peca',
    });
    assert.equal(badNature.valid, false);
    assert.ok(badNature.errors.description);
    assert.ok(badNature.errors.cfop);

    const naturePayload = toFirestoreOperationNaturePayload({
      id: 'NAT-5102',
      description: 'Venda de mercadoria',
      cfop: '5.102',
      type: 'peca',
      active: true,
      createdAt: '2026-04-01T10:00:00.000Z',
      updatedAt: '2026-04-01T10:00:00.000Z',
    });
    const normNature = normalizeFirestoreOperationNature('NAT-5102', naturePayload);
    assert.equal(normNature.cfop, '5102');
    assert.equal(normNature.type, 'peca');
    assert.equal(normNature.description, 'Venda de mercadoria');

    // Produto com marca opcional
    const validProd = validateProductInput({
      sku: 'P-100',
      name: 'Mangueira do Radiador Superior',
      brand: 'Gates',
      oem: '51842312',
      category: 'Linha Leve',
      system: 'Arrefecimento',
      vehicleModel: 'Fiat Doblo',
      vehicleYear: '2013',
      application: 'Fiat Doblo 1.4',
      stock: 5,
    });
    assert.equal(validProd.valid, true);

    const prodPayload = toFirestoreProductPayload({
      id: 'P-100',
      sku: 'P-100',
      name: 'Mangueira do Radiador Superior',
      brand: 'Gates',
      oem: '51842312',
      category: 'Linha Leve',
      system: 'Arrefecimento',
      application: 'Fiat Doblo 1.4',
      stock: 5,
      demo: false,
    });
    assert.equal(prodPayload.brand, 'Gates');
    const normProd = normalizeFirestoreProduct(
      'P-100',
      prodPayload as unknown as Record<string, unknown>
    );
    assert.equal(normProd.brand, 'Gates');

    // Busca no catálogo encontra produto pela marca
    const filtered = filterProducts([normProd], {
      search: 'gates',
      category: 'ALL',
      system: 'ALL',
      stockStatus: 'ALL',
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].sku, 'P-100');
  });

  it('persiste Endereço/Bairro/Contato/Vendedor no orçamento manual e mantém Natureza de Operação/CFOP apenas na NF-e (fora do PDF)', async () => {
    const adapter = createInMemoryCanonicalAdapter();
    const createRes = await executeCanonicalCreateQuote(
      adapter,
      {
        origin: 'erp_manual',
        customerName: 'Auto Mecânica Central',
        customerDocument: '12.345.678/0001-99',
        customerContact: 'Carlos',
        customerPhone: '(71) 99999-1234',
        customerAddress: 'Av. Paralela, 1500',
        customerNeighborhood: 'Pituba',
        customerZipCode: '41810-000',
        cityState: 'Salvador / BA',
        sellerName: 'PAULO',
        vehicleSummary: 'Fiat Strada · Motor 1.3 Firefly · Ano 2022',
        vehicleModel: 'Fiat Strada',
        vehicleEngine: '1.3 Firefly',
        vehicleYear: '2022',
        licensePlate: 'PQR1A23',
        chassis: '9BD281000N1234567',
        rawPartsText: 'Mangueira do Radiador Superior',
        items: [
          {
            sku: 'P-100',
            name: 'Mangueira do Radiador Superior',
            brand: 'Gates',
            quantity: 2,
            unitPrice: 110,
            itemType: 'part',
          },
        ],
      },
      { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com' }
    );

    assert.equal(createRes.ok, true);
    assert.equal(createRes.record?.customer.address, 'Av. Paralela, 1500');
    assert.equal(createRes.record?.customer.neighborhood, 'Pituba');
    assert.equal(createRes.record?.customer.contactName, 'Carlos');
    assert.equal(createRes.record?.proposal.sellerName, 'PAULO');

    // Salva proposta vinculando Natureza de Operação + CFOP para NF-e
    const saveRes = await executeCanonicalProposalSave(adapter, {
      canonicalId: createRes.record!.id,
      expectedVersion: createRes.record!.version,
      targetStatus: 'proposta_enviada_confirmada',
      items: [
        {
          lineId: 'l-1',
          sku: 'P-100',
          name: 'Mangueira do Radiador Superior',
          brand: 'Gates',
          quantity: 2,
          unitPrice: 110,
          itemType: 'part',
        },
      ],
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: 'PIX à vista',
      deliveryLeadTime: 'Pronta entrega',
      notes: 'Garantia de 90 dias para peças e serviços. Retirada no balcão.',
      invoiceDetails: {
        sellerName: 'PAULO',
        operationNatureId: 'NAT-5102',
        operationNatureDescription: 'Venda de mercadoria',
        operationCfop: '5102',
        operationNatureType: 'peca',
      },
      actor: { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com', role: 'admin' },
    });

    assert.equal(saveRes.ok, true);
    assert.equal(saveRes.record?.proposal.operationNatureId, 'NAT-5102');
    assert.equal(saveRes.record?.proposal.operationNatureDescription, 'Venda de mercadoria');
    assert.equal(saveRes.record?.proposal.operationCfop, '5102');
    assert.equal(
      saveRes.record?.proposal.notes,
      'Garantia de 90 dias para peças e serviços. Retirada no balcão.'
    );

    const order = canonicalQuoteToOrder(saveRes.record!);
    assert.equal(order.customerAddress, 'Av. Paralela, 1500');
    assert.equal(order.customerNeighborhood, 'Pituba');
    assert.equal(order.customerContact, 'Carlos');
    assert.equal(order.sellerName, 'PAULO');
    assert.equal(order.operationCfop, '5102');
    assert.equal(
      order.notes,
      'Garantia de 90 dias para peças e serviços. Retirada no balcão.'
    );

    // Modelo do PDF contém Endereço, Bairro, Contato, Vendedor, Informações Complementares e TIPO=PEÇA (sem marca), mas NÃO contém Natureza de Operação nem CFOP
    const pdfModel = buildQuotePdfDocumentModel({
      protocol: order.protocol,
      vehicleInfo: order.vehicleInfo,
      vehicleModel: order.vehicleModel,
      vehicleEngine: order.vehicleEngine,
      vehicleYear: order.vehicleYear,
      licensePlate: order.licensePlate,
      chassis: order.chassis,
      customerName: order.customerName,
      customerDocument: order.customerDocument,
      customerContact: order.customerContact,
      customerPhone: order.customerPhone,
      customerAddress: order.customerAddress,
      customerNeighborhood: order.customerNeighborhood,
      customerZipCode: order.customerZipCode,
      cityState: order.cityState,
      sellerName: order.sellerName,
      paymentTerms: order.paymentTerms,
      deliveryLeadTime: order.deliveryLeadTime,
      notes: order.notes,
      items: order.items.map((it) => ({
        sku: it.sku,
        name: it.name,
        brand: it.brand,
        quantity: it.quantity,
        unitPrice: it.unitPrice ?? 0,
        itemType: it.itemType,
      })),
    });
    assert.equal(pdfModel.customerAddress, 'AV. PARALELA, 1500');
    assert.equal(pdfModel.customerNeighborhood, 'PITUBA');
    assert.equal(pdfModel.customerContact, 'CARLOS');
    assert.equal(pdfModel.sellerName, 'PAULO');
    assert.equal(
      pdfModel.notes,
      'GARANTIA DE 90 DIAS PARA PEÇAS E SERVIÇOS. RETIRADA NO BALCÃO.'
    );
    assert.equal(pdfModel.rows[0].brand, 'PEÇA');
    assert.equal('operationCfop' in pdfModel, false);
    assert.equal('operationNatureDescription' in pdfModel, false);

    // Resumo fiscal NF-e inclui Natureza de Operação, CFOP e Informações Complementares
    const nfeText = buildNfeSummaryText({
      protocol: order.protocol,
      vehicleInfo: order.vehicleInfo,
      customerName: order.customerName,
      customerAddress: order.customerAddress,
      customerNeighborhood: order.customerNeighborhood,
      customerContact: order.customerContact,
      sellerName: order.sellerName,
      notes: order.notes,
      operationNatureDescription: order.operationNatureDescription,
      operationCfop: order.operationCfop,
      operationNatureType: order.operationNatureType,
      items: order.items.map((it) => ({
        sku: it.sku,
        name: it.name,
        brand: it.brand,
        quantity: it.quantity,
        unitPrice: it.unitPrice ?? 0,
        itemType: it.itemType,
      })),
    });
    assert.ok(nfeText.includes('Natureza de Operação: Venda de mercadoria | CFOP: 5102 (Peças (NF-e))'));
    assert.ok(nfeText.includes('Vendedor: PAULO'));
    assert.ok(nfeText.includes('Marca: GATES'));
    assert.ok(
      nfeText.includes(
        'Informações Complementares: Garantia de 90 dias para peças e serviços. Retirada no balcão.'
      )
    );
  });

  it('remove FATURAMENTO 28 DDL, calcula parcelas sem juros (12x Crédito / 6x Boleto), suporta Bandeiras em Crédito/Débito e persiste no PDF, WhatsApp e NF-e', async () => {
    // 1. FATURAMENTO 28 DDL removido das opções oficiais e sanitizado no perfil legado
    assert.equal(INVOICE_PAYMENT_TYPES.includes('FATURAMENTO 28 DDL'), false);
    assert.ok(INVOICE_PAYMENT_TYPES.includes('CARTÃO DE CRÉDITO'));
    assert.ok(INVOICE_PAYMENT_TYPES.includes('CARTÃO DE DÉBITO'));
    assert.ok(INVOICE_PAYMENT_TYPES.includes('BOLETO BANCÁRIO'));

    const cleanedProfile = normalizeCompanyProfile({
      defaultInvoicePaymentType: 'FATURAMENTO 28 DDL',
    });
    assert.equal(cleanedProfile.defaultInvoicePaymentType, '');

    // 2. Bandeiras comerciais padrão e limites de parcelas
    assert.ok(CARD_BRANDS.includes('Visa'));
    assert.ok(CARD_BRANDS.includes('Mastercard'));
    assert.ok(CARD_BRANDS.includes('Elo'));
    assert.ok(CARD_BRANDS.includes('American Express'));
    assert.ok(CARD_BRANDS.includes('Hipercard'));

    assert.equal(getMaxInstallmentsForPaymentType('CARTÃO DE CRÉDITO'), 12);
    assert.equal(getMaxInstallmentsForPaymentType('BOLETO BANCÁRIO'), 6);
    assert.equal(getMaxInstallmentsForPaymentType('CARTÃO DE DÉBITO'), 1);
    assert.equal(getMaxInstallmentsForPaymentType('PIX À VISTA'), 1);

    assert.equal(supportsCardBrandForPaymentType('CARTÃO DE CRÉDITO'), true);
    assert.equal(supportsCardBrandForPaymentType('CARTÃO DE DÉBITO'), true);
    assert.equal(supportsCardBrandForPaymentType('BOLETO BANCÁRIO'), false);
    assert.equal(supportsCardBrandForPaymentType('PIX À VISTA'), false);

    assert.equal(sanitizePaymentInstallments(18, 'CARTÃO DE CRÉDITO'), 12);
    assert.equal(sanitizePaymentInstallments(10, 'BOLETO BANCÁRIO'), 6);
    assert.equal(sanitizePaymentInstallments(3, 'PIX À VISTA'), undefined);
    assert.equal(sanitizeCardBrand('Visa', 'BOLETO BANCÁRIO'), undefined);
    assert.equal(sanitizeCardBrand('Mastercard', 'CARTÃO DE DÉBITO'), 'Mastercard');

    // 3. Cálculo exato sem juros e formatação unificada
    assert.equal(
      formatInstallmentOptionLabel(12, 1200),
      '12x de R$ 100,00 sem juros'
    );
    assert.equal(
      formatInstallmentOptionLabel(6, 1200),
      '6x de R$ 200,00 sem juros'
    );
    assert.equal(
      formatPaymentDetailsSummary({
        paymentTerms: 'CARTÃO DE CRÉDITO',
        invoicePaymentType: 'CARTÃO DE CRÉDITO',
        paymentInstallments: 12,
        paymentCardBrand: 'Visa',
        finalTotal: 1200,
      }),
      'CARTÃO DE CRÉDITO (Visa) — 12x de R$ 100,00 sem juros'
    );
    assert.equal(
      formatPaymentDetailsSummary({
        paymentTerms: 'CARTÃO DE DÉBITO',
        invoicePaymentType: 'CARTÃO DE DÉBITO',
        paymentCardBrand: 'Elo',
        finalTotal: 350,
      }),
      'CARTÃO DE DÉBITO (Elo)'
    );
    assert.equal(
      formatPaymentDetailsSummary({
        paymentTerms: 'BOLETO BANCÁRIO',
        invoicePaymentType: 'BOLETO BANCÁRIO',
        paymentInstallments: 6,
        finalTotal: 1200,
      }),
      'BOLETO BANCÁRIO — 6x de R$ 200,00 sem juros'
    );

    // 4. Persistência canônica -> Order -> PDF -> WhatsApp -> Resumo NF-e
    const adapter = createInMemoryCanonicalAdapter();
    const createRes = await executeCanonicalCreateQuote(
      adapter,
      {
        origin: 'erp_manual',
        customerName: 'Transportadora Bahia Sul',
        customerPhone: '71987491709',
        vehicleSummary: 'Scania R440',
        rawPartsText: 'Kit Embreagem Pesada',
        items: [
          {
            sku: '01',
            name: 'Kit Embreagem Pesada',
            quantity: 1,
            unitPrice: 1200,
          },
        ],
      },
      { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com' }
    );
    assert.equal(createRes.ok, true);

    const saveRes = await executeCanonicalProposalSave(adapter, {
      canonicalId: createRes.record!.canonicalId,
      expectedVersion: createRes.record!.version,
      targetStatus: 'proposta_preparada',
      items: [
        {
          sku: '01',
          name: 'Kit Embreagem Pesada',
          quantity: 1,
          unitPrice: 1200,
          itemType: 'part',
        },
      ],
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: 'CARTÃO DE CRÉDITO',
      deliveryLeadTime: 'Pronta entrega',
      invoiceDetails: {
        invoicePaymentType: 'CARTÃO DE CRÉDITO',
        paymentInstallments: 10,
        paymentCardBrand: 'Mastercard',
      },
      actor: { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com', role: 'admin' },
    });
    assert.equal(saveRes.ok, true);
    assert.equal(saveRes.record?.proposal.paymentInstallments, 10);
    assert.equal(saveRes.record?.proposal.paymentCardBrand, 'Mastercard');

    const order = canonicalQuoteToOrder(saveRes.record!);
    assert.equal(order.paymentInstallments, 10);
    assert.equal(order.paymentCardBrand, 'Mastercard');

    const pdfModel = buildQuotePdfDocumentModel({
      protocol: order.protocol,
      vehicleInfo: order.vehicleInfo,
      customerName: order.customerName,
      paymentTerms: order.paymentTerms,
      invoicePaymentType: order.invoicePaymentType,
      paymentInstallments: order.paymentInstallments,
      paymentCardBrand: order.paymentCardBrand,
      items: order.items.map((it) => ({
        sku: it.sku,
        name: it.name,
        quantity: it.quantity,
        unitPrice: it.unitPrice ?? 0,
      })),
    });
    assert.equal(
      pdfModel.paymentTerms,
      'CARTÃO DE CRÉDITO (MASTERCARD) — 10X DE R$ 120,00 SEM JUROS'
    );

    const waMessage = generateWhatsAppQuoteMessage(order);
    assert.ok(
      waMessage.includes(
        '*Condição de Pagamento:* CARTÃO DE CRÉDITO (Mastercard) — 10x de R$ 120,00 sem juros'
      )
    );

    const nfeText = buildNfeSummaryText({
      protocol: order.protocol,
      vehicleInfo: order.vehicleInfo,
      customerName: order.customerName,
      paymentTerms: order.paymentTerms,
      invoicePaymentType: order.invoicePaymentType,
      paymentInstallments: order.paymentInstallments,
      paymentCardBrand: order.paymentCardBrand,
      items: order.items.map((it) => ({
        sku: it.sku,
        name: it.name,
        quantity: it.quantity,
        unitPrice: it.unitPrice ?? 0,
      })),
    });
    assert.ok(
      nfeText.includes(
        'Pagamento / NF-e: CARTÃO DE CRÉDITO (Mastercard) — 10x de R$ 120,00 sem juros'
      )
    );
  });

  it('cria orçamento manual já vinculado a peças do estoque, serviços e item avulso com totais imediatos', async () => {
    const adapter = createInMemoryCanonicalAdapter();
    const createRes = await executeCanonicalCreateQuote(
      adapter,
      {
        origin: 'erp_manual',
        customerName: 'Auto Center Salvador',
        customerPhone: '71999112233',
        vehicleSummary: 'Fiat Doblo 1.4 · Placa OUF3136',
        vehicleModel: 'Fiat Doblo',
        licensePlate: 'OUF3136',
        rawPartsText:
          '2x Filtro de Óleo Tecfil | 1x Troca de Óleo Completa | 1x Abraçadeira Especial Inox',
        items: [
          {
            lineId: 'line-1',
            sku: '0012',
            catalogProductId: 'prod-12',
            catalogSku: '0012',
            name: 'Filtro de Óleo Tecfil',
            brand: 'Tecfil',
            quantity: 2,
            unitPrice: 45,
            unitCost: 22,
            itemType: 'part',
          },
          {
            lineId: 'line-2',
            sku: 'SRV-01',
            serviceId: 'srv-1',
            name: 'Troca de Óleo Completa',
            brand: 'SERVIÇO',
            quantity: 1,
            unitPrice: 120,
            itemType: 'service',
            madeToOrder: true,
          },
          {
            lineId: 'line-3',
            sku: 'PECA-AV-01',
            name: 'Abraçadeira Especial Inox',
            quantity: 1,
            unitPrice: 30,
            itemType: 'part',
          },
        ],
        notes: 'Retirada no balcão em 2 horas.',
      },
      { uid: 'admin-1', email: 'gabriel.gold1709@gmail.com' }
    );

    assert.equal(createRes.ok, true);
    assert.ok(createRes.record);
    assert.equal(createRes.record.items.length, 3);
    assert.equal(createRes.record.itemsCount, 4);

    const order = canonicalQuoteToOrder(createRes.record);
    assert.equal(order.items[0].catalogProductId, 'prod-12');
    assert.equal(order.items[0].catalogSku, '0012');
    assert.equal(order.items[0].brand, 'Tecfil');
    assert.equal(order.items[0].unitPrice, 45);
    assert.equal(order.items[0].unitCost, 22);
    assert.equal(order.items[1].serviceId, 'srv-1');
    assert.equal(order.items[1].itemType, 'service');
    assert.equal(order.items[1].madeToOrder, true);
    assert.equal(order.items[2].catalogProductId, undefined);
    assert.equal(order.finalTotal, 240);

    // Verifica unificação de pagamento (Boleto 4x sem juros herdado em PDF, WhatsApp e NF-e)
    const pdfModel = buildQuotePdfDocumentModel({
      protocol: order.protocol,
      vehicleInfo: order.vehicleInfo,
      customerName: order.customerName,
      paymentTerms: 'BOLETO BANCÁRIO',
      invoicePaymentType: 'BOLETO BANCÁRIO',
      paymentInstallments: 4,
      items: order.items.map((it) => ({
        sku: it.sku,
        catalogSku: it.catalogSku,
        name: it.name,
        brand: it.brand,
        quantity: it.quantity,
        unitPrice: it.unitPrice ?? 0,
        itemType: it.itemType,
      })),
    });
    assert.equal(pdfModel.partsSubtotal, 120);
    assert.equal(pdfModel.servicesSubtotal, 120);
    assert.equal(pdfModel.finalTotal, 240);
    assert.equal(
      pdfModel.paymentTerms,
      'BOLETO BANCÁRIO — 4X DE R$ 60,00 SEM JUROS'
    );
    assert.equal(pdfModel.rows[0].brand, 'PEÇA');
    assert.equal(pdfModel.rows[1].brand, 'PEÇA');
    assert.equal(pdfModel.rows[2].brand, 'SERVIÇO');
  });

  it('gera modelo de PDF jurídico 100% em letras maiúsculas (pt-BR) com PEÇA para avulsos sem marca', () => {
    const model = buildQuotePdfDocumentModel({
      protocol: '#cot-jur-01',
      createdAt: '06/12/2026 09:30',
      validityDate: '13/12/2026',
      vehicleInfo: 'Volkswagen Gol 1.6 Flex · Ano 2019 · Placa abc1d23',
      vehicleModel: 'Volkswagen Gol',
      vehicleEngine: '1.6 msi flex',
      vehicleYear: '2019/2020',
      licensePlate: 'abc1d23',
      chassis: '9bwab45u7kp000123',
      customerName: 'José Antônio da Silva — Oficina São João',
      customerDocument: '12.345.678/0001-99',
      customerContact: 'João Pedro',
      customerPhone: '(71) 99988-7766',
      customerAddress: 'Av. Luís Viana Filho, nº 200',
      customerNeighborhood: 'São Marcos',
      customerZipCode: '41250-000',
      cityState: 'Salvador / ba',
      sellerName: 'Márcio Oliveira',
      paymentTerms: 'Cartão de Crédito',
      invoicePaymentType: 'CARTÃO DE CRÉDITO',
      paymentInstallments: 6,
      paymentCardBrand: 'Mastercard',
      deliveryLeadTime: 'Pronta entrega — retirada no balcão',
      notes: 'Garantia legal de 90 dias conforme código de defesa do consumidor.',
      companyProfile: {
        ...DEFAULT_COMPANY_PROFILE,
        companyName: 'Mangueiras Auto Peças e Serviços Ltda',
        addressLine1: 'Rua da Conceição, 45 - Loja B',
        addressLine2: 'Salvador - Bahia',
        footerMessage: 'Agradecemos a preferência! Orçamento sujeito à disponibilidade.',
      },
      items: [
        {
          sku: 'P-10',
          name: 'Mangueira de arrefecimento superior',
          brand: 'Gates',
          quantity: 2,
          unitPrice: 120,
          itemType: 'part',
        },
        {
          sku: 'PECA-AV-01',
          name: 'Abraçadeira avulsa sem marca',
          quantity: 3,
          unitPrice: 15,
          itemType: 'part',
        },
        {
          sku: 'PECA-LEG-02',
          name: 'Parafuso legado com marcador antigo',
          brand: 'NOVO',
          quantity: 1,
          unitPrice: 15,
          itemType: 'part',
        },
        {
          sku: 'SRV-01',
          name: 'Serviço de instalação hidráulica',
          quantity: 1,
          unitPrice: 100,
          itemType: 'service',
        },
      ],
    });

    const hasLowercase = (val: string) => /[a-zà-öø-ÿ]/.test(val);
    const fieldsToVerify: string[] = [
      model.company.companyName,
      model.company.cnpj,
      model.company.stateRegistration,
      model.company.municipalRegistration,
      model.company.addressLine1,
      model.company.addressLine2,
      model.company.phones,
      model.company.footerMessage,
      model.protocol,
      model.dateTimeLabel,
      model.validityLabel,
      model.vehicleTitle,
      model.vehicleModel,
      model.vehicleEngine,
      model.vehicleYear,
      model.licensePlate,
      model.chassis,
      model.customerName,
      model.customerDocument,
      model.customerContact,
      model.customerPhone,
      model.customerAddress,
      model.customerNeighborhood,
      model.cepCityState,
      model.sellerName,
      model.paymentTerms,
      model.paymentType,
      model.paymentCardBrand,
      model.deliveryLeadTime,
      model.notes,
      ...model.rows.flatMap((r) => [r.description, r.code, r.brand]),
    ];

    for (const field of fieldsToVerify) {
      assert.equal(
        hasLowercase(field),
        false,
        `Esperava texto 100% maiúsculo no PDF, mas recebeu: "${field}"`
      );
    }

    assert.equal(toPdfUpper('ação / óleo / são joão'), 'AÇÃO / ÓLEO / SÃO JOÃO');
    assert.equal(model.rows[0].brand, 'PEÇA');
    assert.equal(model.rows[1].brand, 'PEÇA');
    assert.equal(model.rows[2].brand, 'PEÇA');
    assert.equal(model.rows[3].brand, 'SERVIÇO');
    assert.equal(
      model.paymentTerms,
      'CARTÃO DE CRÉDITO (MASTERCARD) — 6X DE R$ 66,67 SEM JUROS'
    );
  });

  it('salva, restaura, valida e descarta rascunhos locais da tela de Ajustar Preço sem perda de dados', () => {
    const storeMap = new Map<string, string>();
    const memoryStorage: MinimalStorageLike = {
      getItem: (key) => storeMap.get(key) ?? null,
      setItem: (key, val) => {
        storeMap.set(key, val);
      },
      removeItem: (key) => {
        storeMap.delete(key);
      },
    };

    const canonicalId = 'quote-draft-test-01';
    assert.equal(hasQuotePricingDraft(canonicalId, memoryStorage), false);
    assert.equal(loadQuotePricingDraft(canonicalId, memoryStorage), null);

    const saved = saveQuotePricingDraft(
      canonicalId,
      {
        baseVersion: 2,
        editableItems: [
          {
            lineId: 'line-1',
            sku: 'P-100',
            name: 'Mangueira Hidráulica',
            quantity: 3,
            unitPrice: 145.5,
            itemType: 'part',
          },
        ],
        priceInputsByLine: { 'line-1': '145.5' },
        costInputsByLine: { 'line-1': '80' },
        qtyInputsByLine: { 'line-1': '3' },
        discountInput: '5',
        freightInput: '25',
        paymentTerms: 'CARTÃO DE CRÉDITO',
        isCustomPaymentTerms: false,
        deliveryLeadTime: 'Pronta entrega',
        sellerNote: 'Cliente pediu entrega amanhã',
        vehicleModel: 'Fiat Doblo',
        vehicleEngine: '1.4 Fire',
        vehicleYear: '2013',
        licensePlate: 'OUF3136',
        chassis: '9BD119',
        customerDocument: '12.345.678/0001-99',
        customerContact: 'Carlos',
        customerAddress: 'Av. Paralela, 100',
        customerNeighborhood: 'Pituba',
        customerZipCode: '41810-000',
        customerCityState: 'Salvador / BA',
        sellerName: 'PAULO',
        isCustomSellerInput: false,
        validityDate: '15/12/2026',
        invoicePaymentType: 'CARTÃO DE CRÉDITO',
        paymentInstallments: 6,
        paymentCardBrand: 'Visa',
        isCustomCardBrand: false,
        invoiceDescription: '',
        nfeNumber: '',
        nfeStatus: 'nao_emitida',
        operationNatureId: '',
        operationNatureDescription: '',
        operationCfop: '',
      },
      memoryStorage
    );

    assert.ok(saved);
    assert.equal(hasQuotePricingDraft(canonicalId, memoryStorage), true);
    assert.equal(
      getQuotePricingDraftTimestamp(canonicalId, memoryStorage),
      saved.savedAtIso
    );

    const loaded = loadQuotePricingDraft(canonicalId, memoryStorage);
    assert.ok(loaded);
    assert.equal(loaded.priceInputsByLine['line-1'], '145.5');
    assert.equal(loaded.paymentInstallments, 6);
    assert.equal(loaded.paymentCardBrand, 'Visa');
    assert.equal(loaded.sellerNote, 'Cliente pediu entrega amanhã');

    // Proteção contra JSON corrompido
    memoryStorage.setItem(getQuotePricingDraftKey('corrupted-id'), '{not-valid-json');
    assert.equal(loadQuotePricingDraft('corrupted-id', memoryStorage), null);

    // Descarte limpa completamente
    clearQuotePricingDraft(canonicalId, memoryStorage);
    assert.equal(hasQuotePricingDraft(canonicalId, memoryStorage), false);
    assert.equal(loadQuotePricingDraft(canonicalId, memoryStorage), null);
  });

  it('gera códigos PC-AV-XX / SVR-AV-XX sem colisões e exibe Nome em destaque + Descrição no PDF 100% maiúsculo', () => {
    const items: Array<{ sku: string; itemType?: 'part' | 'service' }> = [];
    const p1 = getNextAdhocItemCode(items, 'part');
    assert.equal(p1, 'PC-AV-01');
    items.push({ sku: p1, itemType: 'part' });

    const p2 = getNextAdhocItemCode(items, 'part');
    assert.equal(p2, 'PC-AV-02');
    items.push({ sku: p2, itemType: 'part' });

    const s1 = getNextAdhocItemCode(items, 'service');
    assert.equal(s1, 'SVR-AV-01');
    items.push({ sku: s1, itemType: 'service' });

    // Mesmo após remover item 01 e existir gap ou código legado, gera próximo sem repetir
    const withGap = [
      { sku: 'PC-AV-03', itemType: 'part' as const },
      { sku: 'SVR-AV-02', itemType: 'service' as const },
    ];
    assert.equal(getNextAdhocItemCode(withGap, 'part'), 'PC-AV-04');
    assert.equal(getNextAdhocItemCode(withGap, 'service'), 'SVR-AV-03');

    const pdfModel = buildQuotePdfDocumentModel({
      protocol: '#COT-0007',
      vehicleInfo: 'Toyota Hilux 2.8 Diesel',
      customerName: 'Transportadora Bahia',
      items: [
        {
          sku: 'PC-AV-01',
          name: 'Mangueira de alta pressão',
          description: 'Prensada com terminal JIC 3/4 de 1,5m',
          quantity: 2,
          unitPrice: 150,
          itemType: 'part',
        },
        {
          sku: 'PC-AV-02',
          name: 'Filtro separador de água',
          description: 'Elemento blindado diesel',
          brand: 'Racor',
          quantity: 1,
          unitPrice: 95,
          itemType: 'part',
        },
        {
          sku: 'SVR-AV-01',
          name: 'Serviço de prensagem e teste',
          description: 'Teste hidrostático em bancada até 350 bar',
          quantity: 1,
          unitPrice: 120,
          itemType: 'service',
        },
      ],
    });

    assert.equal(pdfModel.rows[0].code, 'PC-AV-01');
    assert.equal(pdfModel.rows[0].brand, 'PEÇA');
    assert.equal(pdfModel.rows[0].itemTitle, 'MANGUEIRA DE ALTA PRESSÃO');
    assert.equal(
      pdfModel.rows[0].itemDescription,
      'PRENSADA COM TERMINAL JIC 3/4 DE 1,5M'
    );

    assert.equal(pdfModel.rows[1].code, 'PC-AV-02');
    assert.equal(pdfModel.rows[1].brand, 'PEÇA');
    assert.equal(pdfModel.rows[1].itemTitle, 'FILTRO SEPARADOR DE ÁGUA');
    assert.equal(pdfModel.rows[1].itemDescription, 'ELEMENTO BLINDADO DIESEL');

    assert.equal(pdfModel.rows[2].code, 'SVR-AV-01');
    assert.equal(pdfModel.rows[2].brand, 'SERVIÇO');
    assert.equal(pdfModel.rows[2].itemTitle, 'SERVIÇO DE PRENSAGEM E TESTE');
    assert.equal(
      pdfModel.rows[2].itemDescription,
      'TESTE HIDROSTÁTICO EM BANCADA ATÉ 350 BAR'
    );
  });

  it('gera códigos curtos sequenciais (#COT-0001, #COT-0002) sem data e ignora códigos legados com data', () => {
    assert.equal(formatSequentialQuoteId(1), 'COT-0001');
    assert.equal(formatSequentialQuoteProtocol(1), '#COT-0001');
    assert.equal(formatSequentialQuoteId(42), 'COT-0042');
    assert.equal(formatSequentialQuoteProtocol(10005), '#COT-10005');

    assert.equal(parseSequentialQuoteNumber('#COT-0001'), 1);
    assert.equal(parseSequentialQuoteNumber('COT-0029'), 29);
    // Legados com data não interferem na sequência curta
    assert.equal(parseSequentialQuoteNumber('COT-20261206-ABCDEF'), null);
    assert.equal(parseSequentialQuoteNumber('#COT-20261206-ABCDEF'), null);

    const highest = getHighestSequentialQuoteNumber(
      [
        { canonicalId: 'COT-20261206-999999', protocol: '#COT-20261206-999999' },
        { canonicalId: 'COT-0003', protocol: '#COT-0003' },
        { canonicalId: 'COT-0008', protocol: '#COT-0008' },
      ],
      5
    );
    assert.equal(highest, 8);

    const fallbackShortId = generateCanonicalQuoteId();
    assert.match(fallbackShortId, /^COT-[A-Z0-9]{4,6}$/);
    assert.equal(fallbackShortId.includes('2026'), false);
  });

  it('valida senha de exclusão inicial (123) e hash SHA-256 com salt após alteração pelo admin principal', async () => {
    // Sem documento no banco, aceita senha inicial padrão '123'
    assert.equal(await verifyQuoteDeletePassword('123', null), true);
    assert.equal(await verifyQuoteDeletePassword('999', null), false);
    assert.equal(await verifyQuoteDeletePassword('', null), false);

    // Validação de nova senha
    assert.equal(validateNewDeletePassword('12', '12').ok, false);
    assert.equal(validateNewDeletePassword('abc123', 'abc999').ok, false);
    assert.equal(validateNewDeletePassword('segura2026', 'segura2026').ok, true);

    // Cria payload com hash SHA-256 + salt (nunca armazena senha em texto plano)
    const payload = await createSecuritySettingsPayload(
      'segura2026',
      'gabriel.gold1709@gmail.com'
    );
    assert.notEqual(payload.deletePasswordHash, 'segura2026');
    assert.equal(payload.deletePasswordHash.length, 64);
    assert.ok(payload.deletePasswordSalt.length >= 16);

    // Após alterada, '123' não funciona mais e apenas a nova senha é aceita
    assert.equal(await verifyQuoteDeletePassword('123', payload), false);
    assert.equal(await verifyQuoteDeletePassword('errada', payload), false);
    assert.equal(await verifyQuoteDeletePassword('segura2026', payload), true);
  });

  it('remove (Sob Encomenda), metadados internos de entrada NF-e e Marca no PDF deixando apenas dados da peça e PEÇA/SERVIÇO', () => {
    assert.equal(
      stripMadeToOrderFromText('FILTRO ACD FRONTIER 2.5 16V 09/... (SOB ENCOMENDA)'),
      'FILTRO ACD FRONTIER 2.5 16V 09/...'
    );
    assert.equal(
      sanitizePdfItemDescription(
        'ENTRADA VIA NF-E Nº 2 (GABRIEL HENRIQUE LIMA GONCALVES). CÓD. FORN.: 000002782.'
      ),
      ''
    );
    assert.equal(
      sanitizePdfItemDescription(
        'Entrada via NF-e nº 14 (AUTO PECAS S.A.). Cód. Forn.: ABC-123. Frontier 2.5 16V 09/12'
      ),
      'Frontier 2.5 16V 09/12'
    );
    assert.equal(
      sanitizePdfItemDescription('Aplicação sob consulta técnica.'),
      ''
    );

    const model = buildQuotePdfDocumentModel({
      protocol: '#COT-0100',
      vehicleInfo: 'NISSAN FRONTIER 2.5 16V',
      customerName: 'IFBA - INSTITUTO FEDERAL DA BAHIA',
      items: [
        {
          sku: '01',
          name: 'FILTRO ACD FRONTIER 2.5 16V 09/... (Sob Encomenda)',
          description:
            'ENTRADA VIA NF-E Nº 2 (GABRIEL HENRIQUE LIMA GONCALVES). CÓD. FORN.: 000002782.',
          brand: 'WEGA',
          quantity: 1,
          unitPrice: 99.89,
          itemType: 'part',
          madeToOrder: true,
        },
        {
          sku: '02',
          name: 'FILTRO AR FRONTIER 2.5 16V 08/...',
          description: 'Aplicação: Frontier 2.5 16V Diesel [Sob Encomenda]',
          brand: 'MANN-FILTER',
          quantity: 1,
          unitPrice: 99.74,
          itemType: 'part',
          madeToOrder: true,
        },
        {
          sku: 'SRV-01',
          name: 'SERVIÇO DE TROCA DE FILTROS',
          brand: 'OFICINA',
          quantity: 1,
          unitPrice: 120,
          itemType: 'service',
          madeToOrder: true,
        },
      ],
    });

    assert.equal(model.rows.length, 3);
    // 1. Sem (SOB ENCOMENDA), sem metadado de NF-e/Fornecedor, e Tipo = PEÇA (sem marca)
    assert.equal(model.rows[0].itemTitle, 'FILTRO ACD FRONTIER 2.5 16V 09/...');
    assert.equal(model.rows[0].itemDescription, '');
    assert.equal(model.rows[0].description, 'FILTRO ACD FRONTIER 2.5 16V 09/...');
    assert.equal(model.rows[0].brand, 'PEÇA');

    // 2. Preserva apenas a informação técnica real da peça, remove [Sob Encomenda] e oculta marca
    assert.equal(model.rows[1].itemTitle, 'FILTRO AR FRONTIER 2.5 16V 08/...');
    assert.equal(model.rows[1].itemDescription, 'APLICAÇÃO: FRONTIER 2.5 16V DIESEL');
    assert.equal(model.rows[1].brand, 'PEÇA');

    // 3. Serviço sempre exibe SERVIÇO
    assert.equal(model.rows[2].brand, 'SERVIÇO');
    assert.equal(model.rows[2].itemTitle, 'SERVIÇO DE TROCA DE FILTROS');
  });

  it('exporta e reimporta rascunhos locais em JSON preservando itens, preços e remapeando entre orçamentos quando necessário', () => {
    const storeMap = new Map<string, string>();
    const memoryStorage: MinimalStorageLike = {
      getItem: (key) => storeMap.get(key) ?? null,
      setItem: (key, val) => {
        storeMap.set(key, val);
      },
      removeItem: (key) => {
        storeMap.delete(key);
      },
    };

    const saved = saveQuotePricingDraft(
      'COT-0004',
      {
        baseVersion: 1,
        editableItems: [
          {
            lineId: 'line-1',
            sku: 'PECA-01',
            name: 'BOMBA DE ALTA PRESSÃO',
            quantity: 1,
            unitPrice: 24207.85,
            itemType: 'part',
          },
        ],
        priceInputsByLine: { 'line-1': '24207.85' },
        costInputsByLine: { 'line-1': '15000' },
        qtyInputsByLine: { 'line-1': '1' },
        discountInput: '0',
        freightInput: '0',
        paymentTerms: 'PIX À VISTA',
        isCustomPaymentTerms: false,
        deliveryLeadTime: 'Pronta entrega',
        sellerNote: 'Venda IFBA',
        vehicleModel: 'NISSAN FRONTIER',
        vehicleEngine: '2.5 16V',
        vehicleYear: '2013/2014',
        licensePlate: 'OUK8143',
        chassis: '94DVCUD40EJ653973',
        customerName: 'INSTITUTO FEDERAL DE EDUCACAO DA BAHIA',
        customerDocument: '10.764.307/0001-12',
        customerContact: 'CLEIDISON',
        customerAddress: 'AVENIDA ARAUJO PINHO, 39',
        customerNeighborhood: 'CANELA',
        customerZipCode: '40110-150',
        customerCityState: 'SALVADOR - BA',
        sellerName: 'CLEIDISON GONÇALVES',
        isCustomSellerInput: false,
        validityDate: '19/12/2026',
        invoicePaymentType: 'PIX À VISTA',
        paymentInstallments: 1,
        paymentCardBrand: '',
        isCustomCardBrand: false,
        invoiceDescription: '',
        nfeNumber: '',
        nfeStatus: 'nao_emitida',
        operationNatureId: '',
        operationNatureDescription: '',
        operationCfop: '',
      },
      memoryStorage
    );
    assert.ok(saved);

    const exportedJson = serializeQuotePricingDraftExport(saved, {
      protocol: '#COT-0004',
      customerName: 'IFBA',
    });

    const parsedSame = parseQuotePricingDraftImport(exportedJson, 'COT-0004');
    assert.equal(parsedSame.ok, true);
    if (parsedSame.ok) {
      assert.equal(parsedSame.crossQuoteRemapped, false);
      assert.equal(parsedSame.draft.canonicalId, 'COT-0004');
      assert.equal(parsedSame.draft.priceInputsByLine['line-1'], '24207.85');
      assert.equal(parsedSame.draft.editableItems[0].unitPrice, 24207.85);
    }

    const parsedRemapped = parseQuotePricingDraftImport(exportedJson, 'COT-0005');
    assert.equal(parsedRemapped.ok, true);
    if (parsedRemapped.ok) {
      assert.equal(parsedRemapped.crossQuoteRemapped, true);
      assert.equal(parsedRemapped.sourceCanonicalId, 'COT-0004');
      assert.equal(parsedRemapped.draft.canonicalId, 'COT-0005');
    }

    const badJson = parseQuotePricingDraftImport('{invalid', 'COT-0004');
    assert.equal(badJson.ok, false);
    const emptyItems = parseQuotePricingDraftImport(
      JSON.stringify({ schemaVersion: 1, canonicalId: 'COT-0004', editableItems: [] }),
      'COT-0004'
    );
    assert.equal(emptyItems.ok, false);
  });

  it('traduz erros do Firestore ao salvar proposta preservando o código original e garantia do rascunho local', async () => {
    const permErr = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    const permMsg = formatFirestoreProposalSaveError(permErr);
    assert.ok(permMsg.startsWith('Falha ao salvar proposta no banco de dados:'));
    assert.ok(permMsg.includes('Sem permissão de gravação'));
    assert.ok(permMsg.includes('permission-denied'));
    assert.ok(permMsg.includes('rascunho local foi mantido'));

    const offlineErr = Object.assign(
      new Error('Failed to get document because the client is offline.'),
      { code: 'unavailable' }
    );
    const offlineMsg = formatFirestoreProposalSaveError(offlineErr);
    assert.ok(offlineMsg.includes('Sem conexão estável'));
    assert.ok(offlineMsg.includes('unavailable'));

    const quotaErr = Object.assign(new Error('Quota exceeded.'), {
      code: 'resource-exhausted',
    });
    assert.ok(
      formatFirestoreProposalSaveError(quotaErr).includes('Cota diária')
    );

    const adapter = createInMemoryCanonicalAdapter();
    const created = await executeCanonicalCreateQuote(
      adapter,
      {
        origin: 'erp_manual',
        customerName: 'IFBA Teste',
        customerPhone: '(71) 99999-0000',
        vehicleSummary: 'Nissan Frontier',
        rawPartsText: 'Filtro',
        items: [{ sku: 'P-1', name: 'Filtro', quantity: 1, unitPrice: 100 }],
      },
      { uid: 'adm-1', email: 'gabriel.gold1709@gmail.com' }
    );
    assert.ok(created.record);

    adapter.failNextTransactionCommit = true;
    const failedSave = await executeCanonicalProposalSave(adapter, {
      canonicalId: created.record.canonicalId,
      expectedVersion: created.record.version,
      targetStatus: 'proposta_preparada',
      items: [{ lineId: 'l-1', sku: 'P-1', name: 'Filtro', quantity: 1, unitPrice: 150 }],
      discountPercent: 0,
      freightCost: 0,
      paymentTerms: 'PIX À VISTA',
      deliveryLeadTime: 'Pronta entrega',
      actor: { uid: 'adm-1', email: 'gabriel.gold1709@gmail.com', role: 'admin' },
    });
    assert.equal(failedSave.ok, false);
    assert.equal(failedSave.errorCode, 'WRITE_ERROR');
    assert.ok(failedSave.message?.includes('SIMULATED_TRANSACTION_FAILURE'));
    assert.ok(failedSave.message?.includes('rascunho local foi mantido'));
  });

  it('inclui diagnóstico de sessão em permission-denied e garante login Google sem escopo restrito do Calendar', () => {
    const permErr = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });

    assert.equal(isFirestorePermissionDeniedText('permission-denied'), true);
    assert.equal(
      isFirestorePermissionDeniedText('Sem permissão de gravação no Firestore'),
      true
    );
    assert.equal(isFirestorePermissionDeniedText('unavailable'), false);

    const unverifiedMsg = formatFirestoreProposalSaveError(permErr, {
      email: 'cleidison_1000@hotmail.com',
      uid: 'A7jcznjPuGPx123456',
      tokenEmailVerified: false,
      isPrimaryAdmin: false,
      adminDocExists: true,
    });
    assert.ok(unverifiedMsg.includes('e-mail desta conta ainda não está marcado como verificado'));
    assert.ok(unverifiedMsg.includes('cleidison_1000@hotmail.com'));
    assert.ok(unverifiedMsg.includes('UID A7jcznjPuG...'));
    assert.ok(unverifiedMsg.includes('E-mail verificado: não'));

    const missingAdminMsg = formatFirestoreProposalSaveError(permErr, {
      email: 'novo@gmail.com',
      uid: 'UID999888777666',
      tokenEmailVerified: true,
      isPrimaryAdmin: false,
      adminDocExists: false,
    });
    assert.ok(missingAdminMsg.includes('não está liberado na lista de administradores'));
    assert.ok(missingAdminMsg.includes('Admin liberado: não cadastrado para este UID'));

    const baseMsg = formatFirestoreProposalSaveError(permErr);
    const enriched = appendAuthDiagnosticToErrorMessage(baseMsg, {
      email: 'cleidison_1000@hotmail.com',
      uid: 'A7jcznjPuGPx123456',
      tokenEmailVerified: true,
      isPrimaryAdmin: false,
      adminDocExists: true,
    });
    assert.ok(enriched.includes('Diagnóstico da sessão: cleidison_1000@hotmail.com'));
    assert.ok(enriched.endsWith('Seu rascunho local foi mantido.'));
    // Idempotente se chamado duas vezes
    assert.equal(
      appendAuthDiagnosticToErrorMessage(enriched, {
        email: 'cleidison_1000@hotmail.com',
        uid: 'A7jcznjPuGPx123456',
      }),
      enriched
    );

    // Garante que o googleProvider principal do login NÃO adiciona escopos restritos (calendar.events)
    const firebaseSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/firebase.ts'),
      'utf8'
    );
    assert.equal(
      /googleProvider\.addScope\s*\(/.test(firebaseSrc),
      false,
      'googleProvider principal não pode adicionar escopo calendar.events para não bloquear login Google em modo Teste'
    );
    assert.ok(
      firebaseSrc.includes('export async function connectGoogleCalendarAccess'),
      'connectGoogleCalendarAccess deve continuar disponível sob demanda para Google Agenda'
    );
  });

  it('formata validade do PDF sempre em DD/MM/AAAA com padrão de 10 dias corridos e padroniza opções de prazo de entrega', () => {
    assert.equal(DEFAULT_QUOTE_VALIDITY_DAYS, 10);
    assert.equal(DEFAULT_DELIVERY_LEAD_TIME, 'Pronta entrega');
    assert.deepEqual(DELIVERY_LEAD_TIME_OPTIONS, [
      'Pronta entrega',
      '3 dias úteis',
      '5 dias úteis',
      '7 dias úteis',
      '12 dias úteis',
    ]);

    assert.equal(matchStandardDeliveryLeadTime('pronta entrega'), 'Pronta entrega');
    assert.equal(matchStandardDeliveryLeadTime('3 dias uteis'), '3 dias úteis');
    assert.equal(matchStandardDeliveryLeadTime('5 DIAS ÚTEIS'), '5 dias úteis');
    assert.equal(matchStandardDeliveryLeadTime('7 dias uteis'), '7 dias úteis');
    assert.equal(matchStandardDeliveryLeadTime('12 dias úteis'), '12 dias úteis');
    assert.equal(matchStandardDeliveryLeadTime('Sob consulta especial'), '');

    // Virada de mês/ano para 10 dias corridos
    const dec25 = new Date(2026, 11, 25); // 25/12/2026
    assert.equal(formatDefaultValidityPtBr(10, dec25), '04/01/2027');
    assert.equal(formatValidityDatePtBr('', 10, dec25), '04/01/2027');
    assert.equal(formatValidityDatePtBr('2026-12-19'), '19/12/2026');
    assert.equal(formatValidityDatePtBr('2026-12-19T19:21:00Z'), '19/12/2026');
    assert.equal(formatValidityDatePtBr('5/3/2026'), '05/03/2026');
    assert.equal(formatValidityDatePtBr('22-12-2026'), '22/12/2026');

    // Modelo de PDF converte ISO legado (2026-12-19) para DD/MM/AAAA e usa 10 dias corridos no fallback
    const pdfFromIso = buildQuotePdfDocumentModel({
      protocol: '#COT-0004',
      createdAt: '12/12/2026 às 19:21',
      validityDate: '2026-12-19',
      vehicleInfo: 'NISSAN FRONTIER 2.5 16V',
      customerName: 'IFBA',
      customerPhone: '(71) 2102-0426',
      deliveryLeadTime: '7 dias úteis',
      items: [{ sku: '01', name: 'FILTRO AR', quantity: 1, unitPrice: 99.74 }],
    });
    assert.equal(pdfFromIso.validityLabel, '19/12/2026');
    assert.equal(pdfFromIso.deliveryLeadTime, '7 DIAS ÚTEIS');

    const pdfDefaultValidity = buildQuotePdfDocumentModel({
      protocol: '#COT-0005',
      vehicleInfo: 'NISSAN FRONTIER',
      customerName: 'IFBA',
      customerPhone: '(71) 2102-0426',
      deliveryLeadTime: '12 dias úteis',
      items: [{ sku: '01', name: 'FILTRO AR', quantity: 1, unitPrice: 99.74 }],
    });
    assert.equal(
      pdfDefaultValidity.validityLabel,
      formatDefaultValidityPtBr(10)
    );
    assert.match(pdfDefaultValidity.validityLabel, /^\d{2}\/\d{2}\/\d{4}$/);
    assert.equal(pdfDefaultValidity.deliveryLeadTime, '12 DIAS ÚTEIS');
  });
});


