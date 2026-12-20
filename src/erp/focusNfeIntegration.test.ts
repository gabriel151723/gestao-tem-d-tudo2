import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FISCAL_CONFIG,
  canManageFiscalConfig,
  normalizeFiscalConfig,
  validateFiscalConfig,
} from './fiscalConfigService';
import {
  HOMOLOGACAO_RECIPIENT_NAME,
  buildFocusNfeServerRequestConfig,
  calculateNfeAccessKeyMod11,
  createSandboxEmissionStore,
  getFocusNfeServerTokenStatus,
  isValidFiscalRef,
  validateAndBuildNfePayload,
  validateAndBuildNfsePayload,
} from './focusNfeEngine';
import {
  DISTDFE_COOLDOWN_MS,
  handleDistDfeSincronizar,
  handleNfeConsultar,
  handleNfeEmitir,
  isAllowedFiscalOrigin,
  resetDistDfeCooldownForTesting,
  resolveFocusArtifactUrl,
  type VercelLikeResponse,
} from '../server/fiscalServerless';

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

test('validateFiscalConfig aprova configuração padrão da Mangueiras Auto Peças (IE dígitos, CRT 1, Série 2) e rejeita parâmetros inválidos', () => {
  const ok = validateFiscalConfig(DEFAULT_FISCAL_CONFIG);
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.errors, {});
  assert.equal(DEFAULT_FISCAL_CONFIG.inscricaoEstadual, '221754243');
  assert.equal(DEFAULT_FISCAL_CONFIG.crt, '1');
  assert.equal(DEFAULT_FISCAL_CONFIG.nfeSeries, '2');
  assert.equal(
    normalizeFiscalConfig({ inscricaoEstadual: '221.754.243 ME' }).inscricaoEstadual,
    '221754243'
  );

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

test('Segurança backend Focus NFe: usa exclusivamente FOCUS_NFE_TOKEN com URL base dinâmica e rejeita refs maliciosas', () => {
  // Sem FOCUS_NFE_TOKEN configurado no servidor -> bloqueia sem vazar segredos
  const missing = buildFocusNfeServerRequestConfig({
    mode: 'homologacao',
    endpointPath: '/v2/nfe?ref=TESTE',
    env: {},
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.missingEnvVar, 'FOCUS_NFE_TOKEN');
  }

  // URL base dinâmica: homologacao vs producao usando exclusivamente FOCUS_NFE_TOKEN via Basic Auth
  const homologCfg = buildFocusNfeServerRequestConfig({
    mode: 'homologacao',
    endpointPath: '/v2/nfe?ref=PED-HML',
    env: { FOCUS_NFE_TOKEN: 'tok_focus_server_only' },
  });
  assert.equal(homologCfg.ok, true);
  if (homologCfg.ok) {
    assert.equal(
      homologCfg.url,
      'https://homologacao.focusnfe.com.br/v2/nfe?ref=PED-HML'
    );
    assert.equal(
      homologCfg.authHeader,
      `Basic ${Buffer.from('tok_focus_server_only:', 'utf8').toString('base64')}`
    );
  }

  const prodCfg = buildFocusNfeServerRequestConfig({
    mode: 'producao',
    endpointPath: '/v2/nfe?ref=PED-10',
    env: { FOCUS_NFE_TOKEN: 'tok_focus_server_only' },
  });
  assert.equal(prodCfg.ok, true);
  if (prodCfg.ok) {
    assert.equal(prodCfg.url, 'https://api.focusnfe.com.br/v2/nfe?ref=PED-10');
    assert.equal(
      prodCfg.authHeader,
      `Basic ${Buffer.from('tok_focus_server_only:', 'utf8').toString('base64')}`
    );
  }

  // Status de credenciais retorna apenas booleanos
  assert.deepEqual(getFocusNfeServerTokenStatus({}), {
    homologacaoConfigured: false,
    producaoConfigured: false,
    distDfeReady: false,
  });
  assert.deepEqual(
    getFocusNfeServerTokenStatus({ FOCUS_NFE_TOKEN: 'tok_vercel_unified' }),
    {
      homologacaoConfigured: true,
      producaoConfigured: true,
      distDfeReady: true,
    }
  );

  // Validação anti-traversal / anti-SSRF no parâmetro :ref e em URLs de artefatos
  assert.equal(isValidFiscalRef('NFE-PED-1001'), true);
  assert.equal(isValidFiscalRef('../etc/passwd'), false);
  assert.equal(isValidFiscalRef('ref?admin=true'), false);
  assert.equal(isValidFiscalRef('a'), false);

  assert.equal(
    resolveFocusArtifactUrl('homologacao', '/arquivos/12345/nota.xml'),
    'https://homologacao.focusnfe.com.br/arquivos/12345/nota.xml'
  );
  assert.equal(
    resolveFocusArtifactUrl('producao', '/arquivos/12345/danfe.pdf'),
    'https://api.focusnfe.com.br/arquivos/12345/danfe.pdf'
  );
  assert.equal(
    resolveFocusArtifactUrl('homologacao', 'https://evil.example.com/steal.xml'),
    null
  );
  assert.equal(
    resolveFocusArtifactUrl('homologacao', 'http://homologacao.focusnfe.com.br/a.xml'),
    null
  );
});

function createMockVercelResponse() {
  const headers: Record<string, string | string[]> = {};
  let statusCode = 200;
  let body: unknown = null;
  let rawBody: Buffer | string | null = null;
  const res: VercelLikeResponse = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
    send(payload: unknown) {
      rawBody =
        Buffer.isBuffer(payload) || typeof payload === 'string'
          ? payload
          : String(payload ?? '');
      return res;
    },
    end(payload?: unknown) {
      if (payload !== undefined) {
        rawBody =
          Buffer.isBuffer(payload) || typeof payload === 'string'
            ? payload
            : String(payload);
      }
      return res;
    },
    setHeader(name: string, value: string | string[]) {
      headers[name.toLowerCase()] = value;
      return res;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body as Record<string, unknown>,
    getRawBody: () => rawBody,
    getHeaders: () => headers,
  };
}

test('Vercel Serverless Fiscal: CORS restrito às origens oficiais e rejeição de origens maliciosas', () => {
  assert.equal(
    isAllowedFiscalOrigin('https://erp.temdetudopecas-servicos.com.br'),
    true
  );
  assert.equal(
    isAllowedFiscalOrigin('https://gestao-tem-d-tudo2.vercel.app'),
    true
  );
  assert.equal(
    isAllowedFiscalOrigin('https://preview-abc-123.vercel.app'),
    true
  );
  assert.equal(isAllowedFiscalOrigin('http://localhost:3000'), true);
  assert.equal(isAllowedFiscalOrigin('http://127.0.0.1:5173'), true);

  // Origens bloqueadas (incluindo bypass de sufixo e HTTP inseguro em produção)
  assert.equal(isAllowedFiscalOrigin('https://evilvercel.app'), false);
  assert.equal(isAllowedFiscalOrigin('http://gestao-tem-d-tudo2.vercel.app'), false);
  assert.equal(
    isAllowedFiscalOrigin('http://erp.temdetudopecas-servicos.com.br'),
    false
  );
  assert.equal(isAllowedFiscalOrigin('https://attacker.example.com'), false);
});

test('Vercel Serverless DistDF-e: aplica trava anti-consumo indevido de 65 minutos (prevenção Rejeição 656 SEFAZ)', async () => {
  resetDistDfeCooldownForTesting();
  let fakeNow = Date.parse('2026-12-16T12:00:00.000Z');

  // 1) Origem não autorizada deve ser bloqueada com 403 antes de processar
  const blockedCors = createMockVercelResponse();
  await handleDistDfeSincronizar(
    {
      method: 'POST',
      headers: { origin: 'https://evil.example.com' },
      body: { mode: 'simulacao_sandbox', cnpj: '56994803000163' },
    },
    blockedCors.res,
    { skipAuthForUnitTest: true, nowMs: () => fakeNow }
  );
  assert.equal(blockedCors.getStatus(), 403);

  // 2) Primeira sincronização (origem produção oficial) deve suceder e gravar janela de 65 min
  const firstSync = createMockVercelResponse();
  await handleDistDfeSincronizar(
    {
      method: 'POST',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      body: { mode: 'simulacao_sandbox', cnpj: '56994803000163' },
    },
    firstSync.res,
    { skipAuthForUnitTest: true, nowMs: () => fakeNow }
  );
  assert.equal(firstSync.getStatus(), 200);
  assert.equal(firstSync.getBody().ok, true);
  assert.equal(firstSync.getBody().cooldownMinutes, 65);
  assert.equal(
    firstSync.getHeaders()['access-control-allow-origin'],
    'https://erp.temdetudopecas-servicos.com.br'
  );

  // 3) Segunda chamada 30 minutos depois deve ser bloqueada com HTTP 429 e Retry-After > 0
  fakeNow += 30 * 60 * 1000;
  const secondSync = createMockVercelResponse();
  await handleDistDfeSincronizar(
    {
      method: 'POST',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      body: { mode: 'simulacao_sandbox', cnpj: '56994803000163' },
    },
    secondSync.res,
    { skipAuthForUnitTest: true, nowMs: () => fakeNow }
  );
  assert.equal(secondSync.getStatus(), 429);
  assert.equal(secondSync.getBody().blockedByCooldown, true);
  assert.equal(secondSync.getBody().code, 'DISTDFE_COOLDOWN_ACTIVE');
  assert.ok(Number(secondSync.getHeaders()['retry-after']) >= 34 * 60);

  // 4) Após 65 minutos completos, a nova sincronização é liberada normalmente
  fakeNow += DISTDFE_COOLDOWN_MS - 30 * 60 * 1000 + 1000;
  const thirdSync = createMockVercelResponse();
  await handleDistDfeSincronizar(
    {
      method: 'POST',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      body: { mode: 'simulacao_sandbox', cnpj: '56994803000163' },
    },
    thirdSync.res,
    { skipAuthForUnitTest: true, nowMs: () => fakeNow }
  );
  assert.equal(thirdSync.getStatus(), 200);
  assert.equal(thirdSync.getBody().ok, true);

  // 5) Fluxo emitir + consultar via query ?ref= no padrão Vercel Serverless
  const sandboxStore = createSandboxEmissionStore();
  const emitRes = createMockVercelResponse();
  await handleNfeEmitir(
    {
      method: 'POST',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      body: {
        ref: 'NFE-VERCEL-01',
        orderId: 'ORD-V1',
        customer: { name: 'CLIENTE VERCEL', document: VALID_CPF },
        items: [
          {
            sku: 'MANG-01',
            description: 'MANGUEIRA TESTE',
            quantity: 1,
            unitPrice: 120,
            ncm: '40092110',
            cfop: '5102',
          },
        ],
        fiscalConfig: { ...DEFAULT_FISCAL_CONFIG, mode: 'simulacao_sandbox' },
      },
    },
    emitRes.res,
    { skipAuthForUnitTest: true, sandboxStore }
  );
  assert.equal(emitRes.getStatus(), 200);
  assert.equal(emitRes.getBody().status, 'autorizado');

  const consultRes = createMockVercelResponse();
  await handleNfeConsultar(
    {
      method: 'GET',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      query: { ref: 'NFE-VERCEL-01', tipo: 'nfe', mode: 'simulacao_sandbox' },
    },
    consultRes.res,
    { skipAuthForUnitTest: true, sandboxStore }
  );
  assert.equal(consultRes.getStatus(), 200);
  assert.equal(consultRes.getBody().ref, 'NFE-VERCEL-01');
});

test('Focus NFe v2 Homologação (payload oficial): formas_pagamento, fuso -03:00, destinatário homologação, rateio desconto/frete e sem tags XML cruas', () => {
  const res = validateAndBuildNfePayload({
    ref: 'NFE-HML-2026',
    orderId: 'ORD-HML-1',
    protocol: '#COT-HML',
    customer: {
      name: 'CLIENTE REAL LTDA',
      document: VALID_CNPJ,
      address: 'AV ACM 500',
      neighborhood: 'ITAIGARA',
      city: 'SALVADOR',
      uf: 'BA',
      zipCode: '41825-000',
    },
    items: [
      {
        sku: 'MANG-01',
        description: 'MANGUEIRA HIDRÁULICA',
        quantity: 2,
        unitPrice: 100,
        ncm: '40092110',
        cfop: '5102',
        csosn: '102',
      },
      {
        sku: 'FILT-02',
        description: 'FILTRO DE ÓLEO',
        quantity: 1,
        unitPrice: 100,
        ncm: '84212300',
        cfop: '5102',
        csosn: '102',
      },
    ],
    freightCost: 30,
    discountValue: 15,
    paymentTerms: 'PIX à vista',
    fiscalConfig: {
      ...DEFAULT_FISCAL_CONFIG,
      mode: 'homologacao',
    },
    issueDateIso: '2026-12-16T15:30:00.000Z',
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;

  assert.equal(res.payload.serie, '2');
  assert.equal(res.payload.inscricao_estadual_emitente, '221754243');
  assert.equal(res.payload.regime_tributario_emitente, '1');
  assert.equal(res.payload.data_emissao, '2026-12-16T12:30:00-03:00');
  assert.equal(res.payload.nome_destinatario, HOMOLOGACAO_RECIPIENT_NAME);

  // Rateio exato de desconto e frete nos itens para bater com o cabeçalho na SEFAZ
  const sumDiscount = Number(
    res.payload.items.reduce((acc, it) => acc + (it.valor_desconto || 0), 0).toFixed(2)
  );
  const sumFreight = Number(
    res.payload.items.reduce((acc, it) => acc + (it.valor_frete || 0), 0).toFixed(2)
  );
  assert.equal(sumDiscount, 15);
  assert.equal(sumFreight, 30);
  assert.equal(res.payload.valor_total, 315);

  // formas_pagamento oficial Focus NFe v2
  assert.deepEqual(res.payload.formas_pagamento, [
    {
      indicador_pagamento: '0',
      forma_pagamento: '17',
      valor_pagamento: 315,
    },
  ]);

  // Garante ausência de nomes crus de XML, autXML hardcoded ou IBS/CBS
  const serialized = JSON.stringify(res.payload);
  assert.equal(serialized.includes('"indIEDest"'), false);
  assert.equal(serialized.includes('"infCpl"'), false);
  assert.equal(serialized.includes('"tPag"'), false);
  assert.equal(serialized.includes('autXML'), false);
  assert.equal(serialized.includes('pessoas_autorizadas'), false);
  assert.equal(serialized.includes('IBS'), false);
  assert.equal(serialized.includes('CBS'), false);
});

test('Focus NFe v2 Homologação ponta a ponta: envio assíncrono (202 processando_autorizacao), consulta, erro_autorizacao, download XML/DANFE proxy e bloqueio anônimo 401', async () => {
  // 0) Chamada anônima sem Bearer deve ser bloqueada com HTTP 401
  const anonRes = createMockVercelResponse();
  await handleNfeEmitir(
    {
      method: 'POST',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      body: {},
    },
    anonRes.res,
    { env: { FOCUS_NFE_TOKEN: 'tok_hml_123' } }
  );
  assert.equal(anonRes.getStatus(), 401);

  const capturedCalls: Array<{ url: string; method: string; auth: string | null }> = [];
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const headersMap = (init?.headers || {}) as Record<string, string>;
    const auth = headersMap.Authorization || headersMap.authorization || null;
    capturedCalls.push({ url, method, auth });

    // POST /v2/nfe -> HTTP 202 assíncrono (processando_autorizacao)
    if (method === 'POST' && url.includes('/v2/nfe?ref=NFE-ASYNC-01')) {
      return new Response(
        JSON.stringify({
          status: 'processando_autorizacao',
          cnpj_emitente: '56994803000163',
          ref: 'NFE-ASYNC-01',
        }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // GET /v2/nfe/NFE-ASYNC-01?completa=1 -> autorizado com caminhos relativos /arquivos/...
    if (method === 'GET' && url.includes('/v2/nfe/NFE-ASYNC-01?completa=1')) {
      return new Response(
        JSON.stringify({
          status: 'autorizado',
          status_sefaz: '100',
          mensagem_sefaz: 'Autorizado o uso da NF-e',
          chave_nfe: 'NFe29261256994803000163550020000000101000000109',
          numero: '10',
          serie: '2',
          caminho_xml_nota_fiscal: '/arquivos/56994803000163/202612/NFE-ASYNC-01.xml',
          caminho_danfe: '/arquivos/56994803000163/202612/NFE-ASYNC-01.pdf',
          protocolo_nota_fiscal: {
            protNFe: { infProt: { nProt: '129260000999888' } },
          },
          requisicao_nota_fiscal: {
            numero: '10',
            serie: '2',
            valor_total: 150,
            data_emissao: '2026-12-16T12:30:00-03:00',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Download autenticado do XML e DANFE PDF no host oficial da Focus NFe
    if (url === 'https://homologacao.focusnfe.com.br/arquivos/56994803000163/202612/NFE-ASYNC-01.xml') {
      return new Response('<nfeProc><NFe/></nfeProc>', {
        status: 200,
        headers: { 'Content-Type': 'application/xml' },
      });
    }
    if (url === 'https://homologacao.focusnfe.com.br/arquivos/56994803000163/202612/NFE-ASYNC-01.pdf') {
      return new Response('%PDF-1.4 MOCK DANFE', {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      });
    }

    // Consulta de nota com erro_autorizacao + erros[]
    if (method === 'GET' && url.includes('/v2/nfe/NFE-ERR-01?completa=1')) {
      return new Response(
        JSON.stringify({
          status: 'erro_autorizacao',
          status_sefaz: '598',
          mensagem_sefaz: 'Rejeição: NF-e emitida em ambiente de homologação com razão social inválida',
          erros: [{ campo: 'nome_destinatario', mensagem: 'Valor inválido em homologação' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Consulta com URL externa maliciosa para validar proteção anti-SSRF
    if (method === 'GET' && url.includes('/v2/nfe/NFE-SSRF-01?completa=1')) {
      return new Response(
        JSON.stringify({
          status: 'autorizado',
          caminho_xml_nota_fiscal: 'https://attacker.example.com/exfiltrate.xml',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ mensagem: 'Not found' }), { status: 404 });
  }) as unknown as typeof fetch;

  const expectedBasic = `Basic ${Buffer.from('tok_hml_123:', 'utf8').toString('base64')}`;

  // 1) Emissão assíncrona em Homologação
  const emitRes = createMockVercelResponse();
  await handleNfeEmitir(
    {
      method: 'POST',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      body: {
        ref: 'NFE-ASYNC-01',
        orderId: 'ORD-HML-99',
        customer: { name: 'CLIENTE HOMOLOGACAO', document: VALID_CPF },
        items: [
          {
            sku: 'MANG-01',
            description: 'MANGUEIRA TESTE HML',
            quantity: 1,
            unitPrice: 150,
            ncm: '40092110',
            cfop: '5102',
            csosn: '102',
          },
        ],
        fiscalConfig: { ...DEFAULT_FISCAL_CONFIG, mode: 'homologacao' },
      },
    },
    emitRes.res,
    {
      skipAuthForUnitTest: true,
      env: { FOCUS_NFE_TOKEN: 'tok_hml_123' },
      fetchImpl: mockFetch,
    }
  );
  assert.equal(emitRes.getStatus(), 200);
  assert.equal(emitRes.getBody().ok, true);
  assert.equal(emitRes.getBody().status, 'processando_autorizacao');
  assert.equal(emitRes.getBody().statusSefaz, 'processando');
  assert.match(String(emitRes.getBody().mensagemSefaz), /Consultar SEFAZ/);
  assert.equal(
    capturedCalls[0].url,
    'https://homologacao.focusnfe.com.br/v2/nfe?ref=NFE-ASYNC-01'
  );
  assert.equal(capturedCalls[0].auth, expectedBasic);

  // 2) Consulta posterior -> autorizado com chave, protocolo, total e links de proxy autenticados
  const consultOkRes = createMockVercelResponse();
  await handleNfeConsultar(
    {
      method: 'GET',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      query: { ref: 'NFE-ASYNC-01', tipo: 'nfe', mode: 'homologacao' },
    },
    consultOkRes.res,
    {
      skipAuthForUnitTest: true,
      env: { FOCUS_NFE_TOKEN: 'tok_hml_123' },
      fetchImpl: mockFetch,
    }
  );
  assert.equal(consultOkRes.getStatus(), 200);
  assert.equal(consultOkRes.getBody().ok, true);
  assert.equal(consultOkRes.getBody().status, 'autorizado');
  assert.equal(
    consultOkRes.getBody().chaveAcesso,
    '29261256994803000163550020000000101000000109'
  );
  assert.equal(consultOkRes.getBody().protocolo, '129260000999888');
  assert.equal(consultOkRes.getBody().valorTotal, 150);
  assert.equal(
    consultOkRes.getBody().xmlUrl,
    '/api/fiscal/nfe/consultar?ref=NFE-ASYNC-01&tipo=nfe&mode=homologacao&download=xml'
  );
  assert.equal(
    consultOkRes.getBody().danfeUrl,
    '/api/fiscal/nfe/consultar?ref=NFE-ASYNC-01&tipo=nfe&mode=homologacao&download=danfe'
  );

  // 3) Download XML e DANFE via proxy autenticado
  const xmlDownloadRes = createMockVercelResponse();
  await handleNfeConsultar(
    {
      method: 'GET',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      query: {
        ref: 'NFE-ASYNC-01',
        tipo: 'nfe',
        mode: 'homologacao',
        download: 'xml',
      },
    },
    xmlDownloadRes.res,
    {
      skipAuthForUnitTest: true,
      env: { FOCUS_NFE_TOKEN: 'tok_hml_123' },
      fetchImpl: mockFetch,
    }
  );
  assert.equal(xmlDownloadRes.getStatus(), 200);
  assert.match(String(xmlDownloadRes.getHeaders()['content-type']), /application\/xml/);
  assert.equal(
    Buffer.from(xmlDownloadRes.getRawBody() || '').toString('utf8'),
    '<nfeProc><NFe/></nfeProc>'
  );

  const danfeDownloadRes = createMockVercelResponse();
  await handleNfeConsultar(
    {
      method: 'GET',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      query: {
        ref: 'NFE-ASYNC-01',
        tipo: 'nfe',
        mode: 'homologacao',
        download: 'danfe',
      },
    },
    danfeDownloadRes.res,
    {
      skipAuthForUnitTest: true,
      env: { FOCUS_NFE_TOKEN: 'tok_hml_123' },
      fetchImpl: mockFetch,
    }
  );
  assert.equal(danfeDownloadRes.getStatus(), 200);
  assert.match(String(danfeDownloadRes.getHeaders()['content-type']), /application\/pdf/);
  assert.match(
    String(danfeDownloadRes.getHeaders()['content-disposition']),
    /DANFE-NFE-ASYNC-01\.pdf/
  );

  // 4) Consulta de nota rejeitada (erro_autorizacao) expõe motivo SEFAZ + erros[]
  const consultErrRes = createMockVercelResponse();
  await handleNfeConsultar(
    {
      method: 'GET',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      query: { ref: 'NFE-ERR-01', tipo: 'nfe', mode: 'homologacao' },
    },
    consultErrRes.res,
    {
      skipAuthForUnitTest: true,
      env: { FOCUS_NFE_TOKEN: 'tok_hml_123' },
      fetchImpl: mockFetch,
    }
  );
  assert.equal(consultErrRes.getStatus(), 200);
  assert.equal(consultErrRes.getBody().ok, false);
  assert.equal(consultErrRes.getBody().status, 'erro_autorizacao');
  assert.equal(consultErrRes.getBody().statusSefaz, '598');
  assert.match(
    String(consultErrRes.getBody().mensagemSefaz),
    /nome_destinatario: Valor inválido em homologação/
  );

  // 5) Proteção anti-SSRF bloqueia URL de artefato fora dos hosts oficiais Focus NFe
  const ssrfRes = createMockVercelResponse();
  await handleNfeConsultar(
    {
      method: 'GET',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      query: {
        ref: 'NFE-SSRF-01',
        tipo: 'nfe',
        mode: 'homologacao',
        download: 'xml',
      },
    },
    ssrfRes.res,
    {
      skipAuthForUnitTest: true,
      env: { FOCUS_NFE_TOKEN: 'tok_hml_123' },
      fetchImpl: mockFetch,
    }
  );
  assert.equal(ssrfRes.getStatus(), 422);
});

test('DistDF-e NF-es Recebidas (Focus NFe v2): normaliza lista, registra manifestação e baixa XML autenticado sem burlar trava de 65 min', async () => {
  resetDistDfeCooldownForTesting();
  const sampleKey = '29261256994803000163550020000000021226310010';
  const expectedBasic = `Basic ${Buffer.from('tok_prod_distdfe:', 'utf8').toString('base64')}`;

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const headersMap = (init?.headers || {}) as Record<string, string>;
    assert.equal(headersMap.Authorization, expectedBasic);

    if (method === 'GET' && url === 'https://api.focusnfe.com.br/v2/nfes_recebidas?cnpj=56994803000163') {
      return new Response(
        JSON.stringify([
          {
            chave_nfe: sampleKey,
            nome_emitente: 'DISTRIBUIDORA AUTO PECAS BAHIA LTDA',
            documento_emitente: '12345678000199',
            cnpj_destinatario: '56994803000163',
            data_emissao: '2026-12-17T10:00:00-03:00',
            valor_total: '1280.50',
            situacao: 'autorizada',
            nfe_completa: false,
            versao: 18,
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (method === 'POST' && url === `https://api.focusnfe.com.br/v2/nfes_recebidas/${sampleKey}/manifesto`) {
      const parsedBody = JSON.parse(String(init?.body || '{}')) as { tipo?: string };
      assert.equal(parsedBody.tipo, 'ciencia');
      return new Response(
        JSON.stringify({
          status: 'evento_registrado',
          status_sefaz: '135',
          mensagem_sefaz: 'Evento registrado e vinculado a NF-e',
          protocolo: '891170005150285',
          tipo: 'ciencia',
          data_manifesto: '2026-12-17T10:05:00-03:00',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (method === 'GET' && url === `https://api.focusnfe.com.br/v2/nfes_recebidas/${sampleKey}.xml`) {
      return new Response('<nfeProc><NFe><infNFe/></NFe></nfeProc>', {
        status: 200,
        headers: { 'Content-Type': 'application/xml' },
      });
    }

    return new Response(JSON.stringify({ mensagem: 'Not found' }), { status: 404 });
  }) as unknown as typeof fetch;

  const nowMs = Date.parse('2026-12-17T13:00:00.000Z');

  // 1) Sincronização inicial normaliza lista real da Focus NFe v2 e deriva nº/série pela chave
  const syncRes = createMockVercelResponse();
  await handleDistDfeSincronizar(
    {
      method: 'POST',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      body: { action: 'sync', mode: 'producao', cnpj: '56.994.803/0001-63' },
    },
    syncRes.res,
    {
      skipAuthForUnitTest: true,
      nowMs: () => nowMs,
      env: { FOCUS_NFE_TOKEN: 'tok_prod_distdfe' },
      fetchImpl: mockFetch,
    }
  );
  assert.equal(syncRes.getStatus(), 200);
  assert.equal(syncRes.getBody().ok, true);
  assert.equal(syncRes.getBody().ultimoNsu, '18');
  const docs = syncRes.getBody().documentos as Array<Record<string, unknown>>;
  assert.equal(docs.length, 1);
  assert.equal(docs[0].chaveNfe, sampleKey);
  assert.equal(docs[0].nomeEmitente, 'DISTRIBUIDORA AUTO PECAS BAHIA LTDA');
  assert.equal(docs[0].valorTotal, 1280.5);
  assert.equal(docs[0].numero, '2');
  assert.equal(docs[0].serie, '2');
  assert.equal(docs[0].nfeCompleta, false);

  // 2) Manifestação de ciência funciona mesmo com a trava de 65 min ativa para sync
  const manifestRes = createMockVercelResponse();
  await handleDistDfeSincronizar(
    {
      method: 'POST',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      body: {
        action: 'manifest',
        mode: 'producao',
        chaveNfe: sampleKey,
        tipo: 'ciencia',
      },
    },
    manifestRes.res,
    {
      skipAuthForUnitTest: true,
      nowMs: () => nowMs + 60_000,
      env: { FOCUS_NFE_TOKEN: 'tok_prod_distdfe' },
      fetchImpl: mockFetch,
    }
  );
  assert.equal(manifestRes.getStatus(), 200);
  assert.equal(manifestRes.getBody().ok, true);
  assert.equal(manifestRes.getBody().protocolo, '891170005150285');

  // 3) Download autenticado do XML completo da NF-e recebida
  const xmlRes = createMockVercelResponse();
  await handleDistDfeSincronizar(
    {
      method: 'GET',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      query: { action: 'xml', mode: 'producao', chaveNfe: sampleKey },
    },
    xmlRes.res,
    {
      skipAuthForUnitTest: true,
      nowMs: () => nowMs + 120_000,
      env: { FOCUS_NFE_TOKEN: 'tok_prod_distdfe' },
      fetchImpl: mockFetch,
    }
  );
  assert.equal(xmlRes.getStatus(), 200);
  assert.match(String(xmlRes.getHeaders()['content-type']), /application\/xml/);
  assert.equal(
    Buffer.from(xmlRes.getRawBody() || '').toString('utf8'),
    '<nfeProc><NFe><infNFe/></NFe></nfeProc>'
  );

  // 4) Rejeita chave inválida / path traversal com HTTP 400
  const badKeyRes = createMockVercelResponse();
  await handleDistDfeSincronizar(
    {
      method: 'GET',
      headers: { origin: 'https://erp.temdetudopecas-servicos.com.br' },
      query: { action: 'xml', mode: 'producao', chaveNfe: '../etc/passwd' },
    },
    badKeyRes.res,
    {
      skipAuthForUnitTest: true,
      env: { FOCUS_NFE_TOKEN: 'tok_prod_distdfe' },
      fetchImpl: mockFetch,
    }
  );
  assert.equal(badKeyRes.getStatus(), 400);
});


