import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FISCAL_CONFIG,
  canManageFiscalConfig,
  validateFiscalConfig,
} from './fiscalConfigService';
import {
  buildFocusNfeServerRequestConfig,
  calculateNfeAccessKeyMod11,
  createSandboxEmissionStore,
  getFocusNfeServerTokenStatus,
  isValidFiscalRef,
  validateAndBuildNfePayload,
  validateAndBuildNfsePayload,
} from './focusNfeEngine';

// CNPJ válido (própria emitente) e CPF válido matematicamente para testes
const VALID_CNPJ = '56.994.803/0001-63';
const VALID_CPF = '529.982.247-25';

test('RBAC fiscal: somente proprietario e gerente podem acessar Parâmetros Fiscais & Focus NFe', () => {
  assert.equal(canManageFiscalConfig('proprietario'), true);
  assert.equal(canManageFiscalConfig('gerente'), true);
  assert.equal(canManageFiscalConfig('vendedor'), false);
  assert.equal(canManageFiscalConfig('estoquista'), false);
  assert.equal(canManageFiscalConfig('mecanico'), false);
  assert.equal(canManageFiscalConfig('financeiro'), false);
  assert.equal(canManageFiscalConfig('licitacoes'), false);
  assert.equal(canManageFiscalConfig(null), false);
});

test('validateFiscalConfig aprova configuração padrão da Mangueiras Auto Peças e rejeita parâmetros inválidos', () => {
  const ok = validateFiscalConfig(DEFAULT_FISCAL_CONFIG);
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.errors, {});

  const bad = validateFiscalConfig({
    ...DEFAULT_FISCAL_CONFIG,
    defaultCfopInternal: '1102', // CFOP de entrada (inválido para saída)
    nfseIssRate: 18, // acima do limite 10%
    defaultCsosn: '9', // 1 dígito inválido
  });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.defaultCfopInternal);
  assert.ok(bad.errors.nfseIssRate);
  assert.ok(bad.errors.defaultCsosn);
});

test('validateAndBuildNfePayload monta JSON oficial Focus NFe v2 completo com emitente, destinatário e itens', () => {
  const res = validateAndBuildNfePayload({
    ref: 'NFE-PED-1001',
    orderId: 'PED-1001',
    protocol: '#COT-1001',
    customer: {
      name: 'TRANSPORTADORA BAHIA LOG LTDA',
      document: VALID_CNPJ,
      address: 'AV PARALELA 1500',
      neighborhood: 'IMBUÍ',
      city: 'SALVADOR',
      uf: 'BA',
      zipCode: '41720-000',
    },
    items: [
      {
        sku: 'MANG-R2AT-34',
        description: 'MANGUEIRA HIDRÁULICA R2AT 3/4"',
        quantity: 2,
        unitPrice: 145.5,
        unit: 'MT',
        ncm: '40092110',
        cest: '0100100',
        cfop: '5405',
        csosn: '500',
        icmsOrigem: '0',
      },
      {
        sku: 'TERM-JIC-34',
        description: 'TERMINAL PRENSÁVEL JIC 3/4" FÊMEA',
        quantity: 4,
        unitPrice: 32.25,
        unit: 'UN',
        ncm: '73079900',
        cfop: '5102',
        csosn: '102',
      },
    ],
    freightCost: 25,
    discountValue: 10,
    additionalInfo: 'Placa ABC1D23',
    fiscalConfig: {
      ...DEFAULT_FISCAL_CONFIG,
      nfeSeries: '1',
      nextNfeNumber: 42,
    },
    issueDateIso: '2026-12-15T14:00:00.000Z',
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;

  assert.equal(res.ref, 'NFE-PED-1001');
  assert.equal(res.payload.cnpj_emitente, '56994803000163');
  assert.equal(res.payload.inscricao_estadual_emitente, '221754243');
  assert.equal(res.payload.regime_tributario_emitente, '1');
  assert.equal(res.payload.serie, '1');
  assert.equal(res.payload.numero, '42');
  assert.equal(res.payload.cnpj_destinatario, '56994803000163');
  assert.equal(res.payload.items.length, 2);
  assert.equal(res.payload.items[0].codigo_ncm, '40092110');
  assert.equal(res.payload.items[0].cfop, '5405');
  assert.equal(res.payload.items[0].icms_situacao_tributaria, '500');
  assert.equal(res.payload.items[0].valor_bruto, 291);
  assert.equal(res.payload.items[1].codigo_ncm, '73079900');
  assert.equal(res.payload.items[1].valor_bruto, 129);
  assert.equal(res.payload.valor_produtos, 420);
  assert.equal(res.payload.valor_frete, 25);
  assert.equal(res.payload.valor_desconto, 10);
  assert.equal(res.payload.valor_total, 435);
  assert.match(res.payload.informacoes_adicionais_contribuinte, /SIMPLES NACIONAL/);
  assert.match(res.payload.informacoes_adicionais_contribuinte, /#COT-1001/);
});

test('validateAndBuildNfePayload bloqueia emissão quando faltar CPF/CNPJ, NCM ou CFOP válido', () => {
  const res = validateAndBuildNfePayload({
    orderId: 'PED-ERR-1',
    customer: {
      name: 'Cliente Sem Documento',
      document: '', // ausente
    },
    items: [
      {
        sku: 'PC-01',
        description: 'FILTRO DE ÓLEO',
        quantity: 1,
        unitPrice: 55,
        ncm: '8421', // inválido (menos de 8 dígitos)
        cfop: '1102', // inválido (entrada em vez de saída)
      },
    ],
  });

  assert.equal(res.ok, false);
  if (res.ok) return;

  const fields = res.errors.map((e) => e.field);
  assert.ok(fields.includes('destinatario.documento'));
  assert.ok(fields.includes('items[0].codigo_ncm'));
  assert.ok(fields.includes('items[0].cfop'));
});

test('validateAndBuildNfePayload bloqueia CPF com dígitos verificadores inválidos', () => {
  const res = validateAndBuildNfePayload({
    orderId: 'PED-ERR-CPF',
    customer: {
      name: 'João Teste',
      document: '123.456.789-00',
    },
    items: [
      {
        sku: 'PC-02',
        description: 'CORREIA ALTERNADOR',
        quantity: 1,
        unitPrice: 90,
        ncm: '40103900',
        cfop: '5102',
      },
    ],
  });

  assert.equal(res.ok, false);
  if (res.ok) return;
  assert.ok(res.errors.some((e) => e.field === 'destinatario.documento'));
});

test('validateAndBuildNfsePayload monta JSON oficial Focus NFe v2 (NFS-e Salvador/BA) a partir de OS', () => {
  const res = validateAndBuildNfsePayload({
    ref: 'NFSE-OS-0015',
    serviceOrderId: 'os-15',
    osNumber: 'OS-0015',
    customer: {
      name: 'CARLOS EDUARDO SILVA',
      document: VALID_CPF,
      address: 'RUA DAS FLORES 100',
      neighborhood: 'PITUBA',
      city: 'SALVADOR',
      uf: 'BA',
      zipCode: '41810-000',
    },
    serviceItems: [
      {
        description: 'CONFECÇÃO / PRENSAGEM DE MANGUEIRA HIDRÁULICA',
        quantity: 2,
        unitPrice: 150,
      },
      {
        description: 'TROCA DE ÓLEO E FILTRO',
        quantity: 1,
        unitPrice: 80,
      },
    ],
    vehicleSummary: 'Volvo FH 540 · Placa QWE1R23',
    fiscalConfig: DEFAULT_FISCAL_CONFIG,
    issueDateIso: '2026-12-15T15:30:00.000Z',
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;

  assert.equal(res.payload.prestador.cnpj, '56994803000163');
  assert.equal(res.payload.prestador.inscricao_municipal, '0003365300197');
  assert.equal(res.payload.prestador.codigo_municipio, '2927408');
  assert.equal(res.payload.tomador.cpf, '52998224725');
  assert.equal(res.payload.servico.item_lista_servico, '14.01');
  assert.equal(res.payload.servico.aliquota, 0.05);
  assert.equal(res.payload.servico.valor_servicos, 380);
  assert.equal(res.payload.servico.valor_iss, 19);
  assert.match(res.payload.servico.discriminacao, /OS-0015/);
  assert.match(res.payload.servico.discriminacao, /Volvo FH 540/);
});

test('Fluxo completo simulacao_sandbox: emite NF-e e NFS-e, gera chave 44 dígitos válida, consulta por ref e sanitiza XML/DANFE', () => {
  const store = createSandboxEmissionStore();

  const nfeResult = store.emitNfe({
    ref: 'NFE-SANDBOX-01',
    orderId: 'ORD-01',
    customer: {
      name: 'Cliente <script>alert(1)</script> & Cia',
      document: VALID_CPF,
    },
    items: [
      {
        sku: 'MANG-01',
        description: 'MANGUEIRA <R2AT> 1/2"',
        quantity: 3,
        unitPrice: 100,
        ncm: '40092110',
        cfop: '5102',
      },
    ],
    fiscalConfig: {
      ...DEFAULT_FISCAL_CONFIG,
      mode: 'simulacao_sandbox',
      nextNfeNumber: 77,
    },
    issueDateIso: '2026-12-15T16:00:00.000Z',
  });

  assert.equal(nfeResult.ok, true);
  assert.equal(nfeResult.status, 'autorizado');
  assert.equal(nfeResult.statusSefaz, '100');
  assert.equal(nfeResult.numero, '77');
  assert.ok(nfeResult.chaveAcesso);
  assert.equal(nfeResult.chaveAcesso!.length, 44);
  // Verifica dígito verificador Módulo 11 da chave de acesso gerada
  assert.equal(
    calculateNfeAccessKeyMod11(nfeResult.chaveAcesso!.slice(0, 43)),
    nfeResult.chaveAcesso
  );
  assert.ok(nfeResult.protocolo);
  assert.equal(nfeResult.xmlUrl, '/api/fiscal/documento/NFE-SANDBOX-01/xml');
  assert.equal(nfeResult.danfeUrl, '/api/fiscal/documento/NFE-SANDBOX-01/danfe');

  // Consulta por referência no Simulador Local
  const consulted = store.consult('NFE-SANDBOX-01');
  assert.ok(consulted);
  assert.equal(consulted!.result.chaveAcesso, nfeResult.chaveAcesso);
  // Verifica escape anti-XSS/XML Injection
  assert.equal(consulted!.danfeHtml.includes('<script>'), false);
  assert.equal(consulted!.danfeHtml.includes('&lt;script&gt;'), true);
  assert.equal(consulted!.xmlContent.includes('&lt;R2AT&gt;'), true);

  // Fluxo NFS-e Salvador em Sandbox
  const nfseResult = store.emitNfse({
    ref: 'NFSE-SANDBOX-01',
    serviceOrderId: 'OS-99',
    osNumber: 'OS-0099',
    customer: {
      name: 'MARIA OFICINA',
      document: VALID_CPF,
    },
    serviceItems: [
      {
        description: 'ALINHAMENTO DE DIREÇÃO',
        quantity: 1,
        unitPrice: 120,
      },
    ],
    fiscalConfig: DEFAULT_FISCAL_CONFIG,
  });

  assert.equal(nfseResult.ok, true);
  assert.equal(nfseResult.status, 'autorizado');
  assert.ok(nfseResult.codigoVerificacao);
  const consultedNfse = store.consult('NFSE-SANDBOX-01');
  assert.ok(consultedNfse);
  assert.match(consultedNfse!.xmlContent, /<ItemListaServico>14\.01<\/ItemListaServico>/);
});

test('Segurança backend Focus NFe: resolve hosts oficiais via env do servidor e rejeita refs maliciosas', () => {
  // Sem token configurado no servidor -> bloqueia sem vazar segredos
  const missing = buildFocusNfeServerRequestConfig({
    mode: 'homologacao',
    endpointPath: '/v2/nfe?ref=TESTE',
    env: {},
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.missingEnvVar, 'FOCUS_NFE_TOKEN_HOMOLOGACAO');
  }

  // Com token configurado apenas no env do servidor -> monta Basic Auth para host oficial
  const ready = buildFocusNfeServerRequestConfig({
    mode: 'producao',
    endpointPath: '/v2/nfe?ref=PED-10',
    env: { FOCUS_NFE_TOKEN_PRODUCAO: 'tok_test_server_only' },
  });
  assert.equal(ready.ok, true);
  if (ready.ok) {
    assert.equal(ready.url, 'https://api.focusnfe.com.br/v2/nfe?ref=PED-10');
    assert.equal(
      ready.authHeader,
      `Basic ${Buffer.from('tok_test_server_only:', 'utf8').toString('base64')}`
    );
  }

  // Status de credenciais retorna apenas booleanos
  const status = getFocusNfeServerTokenStatus({
    FOCUS_NFE_TOKEN_HOMOLOGACAO: 'abc',
  });
  assert.deepEqual(status, {
    homologacaoConfigured: true,
    producaoConfigured: false,
    distDfeReady: true,
  });

  // Validação anti-traversal / anti-SSRF no parâmetro :ref
  assert.equal(isValidFiscalRef('NFE-PED-1001'), true);
  assert.equal(isValidFiscalRef('../etc/passwd'), false);
  assert.equal(isValidFiscalRef('ref?admin=true'), false);
  assert.equal(isValidFiscalRef('a'), false);
});
