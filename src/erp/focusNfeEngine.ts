/**
 * Motor puro de integração Focus NFe v2 (NF-e Modelo 55, NFS-e Salvador/BA e DistDF-e)
 * com Simulador Local (Sandbox) determinístico e validação fiscal estrita.
 *
 * Compartilhado entre o backend (`server.ts`) e os testes unitários (`node:test`).
 * Nunca expõe tokens da Focus NFe ao navegador; toda leitura de credenciais ocorre
 * exclusivamente no servidor via `buildFocusNfeServerRequestConfig`.
 */

import {
  DEFAULT_FISCAL_CONFIG,
  normalizeFiscalConfig,
  onlyDigits,
  type FiscalConfig,
  type FiscalOperationMode,
} from './fiscalConfigService';

export type FiscalDocumentKind = 'nfe' | 'nfse';

export type FiscalEmissionStatus =
  | 'processando_autorizacao'
  | 'autorizado'
  | 'erro_autorizacao'
  | 'rejeitado'
  | 'cancelado';

export interface FiscalValidationIssue {
  field: string;
  itemIndex?: number;
  sku?: string;
  message: string;
}

export interface NfeEmissionOrderItemInput {
  sku?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  unit?: string;
  ncm?: string;
  cest?: string;
  cfop?: string;
  csosn?: string;
  icmsOrigem?: string;
}

export interface NfeEmissionInput {
  ref?: string;
  orderId: string;
  protocol?: string;
  naturezaOperacao?: string;
  customer: {
    name: string;
    document?: string;
    stateRegistration?: string;
    phone?: string;
    email?: string;
    address?: string;
    number?: string;
    neighborhood?: string;
    city?: string;
    uf?: string;
    zipCode?: string;
  };
  items: NfeEmissionOrderItemInput[];
  freightCost?: number;
  discountValue?: number;
  paymentTerms?: string;
  additionalInfo?: string;
  fiscalConfig?: Partial<FiscalConfig>;
  issueDateIso?: string;
}

export interface NfseEmissionServiceItemInput {
  description: string;
  quantity: number;
  unitPrice: number;
}

export interface NfseEmissionInput {
  ref?: string;
  serviceOrderId: string;
  osNumber?: string;
  customer: {
    name: string;
    document?: string;
    phone?: string;
    email?: string;
    address?: string;
    number?: string;
    neighborhood?: string;
    city?: string;
    uf?: string;
    zipCode?: string;
  };
  serviceItems: NfseEmissionServiceItemInput[];
  discountValue?: number;
  vehicleSummary?: string;
  serviceCode?: string;
  issRate?: number;
  additionalInfo?: string;
  fiscalConfig?: Partial<FiscalConfig>;
  issueDateIso?: string;
}

export interface FocusNfeV2ItemPayload {
  numero_item: string;
  codigo_produto: string;
  descricao: string;
  cfop: string;
  unidade_comercial: string;
  quantidade_comercial: number;
  valor_unitario_comercial: number;
  unidade_tributavel: string;
  quantidade_tributavel: number;
  valor_unitario_tributavel: number;
  valor_bruto: number;
  valor_desconto?: number;
  valor_frete?: number;
  codigo_ncm: string;
  cest?: string;
  icms_origem: string;
  icms_situacao_tributaria: string;
  pis_situacao_tributaria: string;
  cofins_situacao_tributaria: string;
  inclui_no_total: string;
}

export interface FocusNfeV2PaymentPayload {
  indicador_pagamento: '0' | '1';
  forma_pagamento: string;
  valor_pagamento: number;
  descricao_pagamento?: string;
}

export interface FocusNfeV2Payload {
  natureza_operacao: string;
  data_emissao: string;
  tipo_documento: string;
  finalidade_emissao: string;
  local_destino: string;
  consumidor_final: string;
  presenca_comprador: string;
  serie: string;
  numero: string;
  cnpj_emitente: string;
  nome_emitente: string;
  nome_fantasia_emitente: string;
  inscricao_estadual_emitente: string;
  regime_tributario_emitente: string;
  logradouro_emitente: string;
  numero_emitente: string;
  bairro_emitente: string;
  municipio_emitente: string;
  uf_emitente: string;
  cep_emitente: string;
  nome_destinatario: string;
  cpf_destinatario?: string;
  cnpj_destinatario?: string;
  inscricao_estadual_destinatario?: string;
  indicador_inscricao_estadual_destinatario: string;
  logradouro_destinatario: string;
  numero_destinatario: string;
  bairro_destinatario: string;
  municipio_destinatario: string;
  uf_destinatario: string;
  cep_destinatario: string;
  telefone_destinatario?: string;
  valor_produtos: number;
  valor_frete: number;
  valor_desconto: number;
  valor_total: number;
  modalidade_frete: string;
  informacoes_adicionais_contribuinte: string;
  items: FocusNfeV2ItemPayload[];
  formas_pagamento: FocusNfeV2PaymentPayload[];
}

export interface FocusNfseSalvadorV2Payload {
  data_emissao: string;
  natureza_operacao: string;
  optante_simples_nacional: boolean;
  prestador: {
    cnpj: string;
    inscricao_municipal: string;
    codigo_municipio: string;
  };
  tomador: {
    cpf?: string;
    cnpj?: string;
    razao_social: string;
    email?: string;
    telefone?: string;
    endereco: {
      logradouro: string;
      numero: string;
      bairro: string;
      codigo_municipio: string;
      uf: string;
      cep: string;
    };
  };
  servico: {
    aliquota: number;
    discriminacao: string;
    iss_retido: boolean;
    item_lista_servico: string;
    codigo_cnae: string;
    codigo_tributario_municipio: string;
    valor_servicos: number;
    valor_iss: number;
    base_calculo: number;
    valor_liquido_nfse: number;
    codigo_municipio: string;
  };
}

export interface FiscalEmissionResult {
  ok: boolean;
  ref: string;
  kind: FiscalDocumentKind;
  mode: FiscalOperationMode;
  status: FiscalEmissionStatus;
  statusSefaz: string;
  mensagemSefaz: string;
  numero: string;
  serie: string;
  chaveAcesso?: string;
  codigoVerificacao?: string;
  protocolo?: string;
  dataEmissao: string;
  valorTotal: number;
  xmlUrl?: string;
  danfeUrl?: string;
  payloadEnviado?: FocusNfeV2Payload | FocusNfseSalvadorV2Payload;
  rejectionReasons?: FiscalValidationIssue[];
}

export interface FiscalCancelResult {
  ok: boolean;
  ref: string;
  kind: FiscalDocumentKind;
  mode: FiscalOperationMode;
  status: FiscalEmissionStatus;
  statusSefaz: string;
  mensagemSefaz: string;
  protocolo?: string;
  justificativa: string;
  canceledAt: string;
}

export interface FiscalCorrectionLetterResult {
  ok: boolean;
  ref: string;
  mode: FiscalOperationMode;
  status: string;
  statusSefaz: string;
  mensagemSefaz: string;
  numeroCartaCorrecao: number;
  correcao: string;
  protocolo?: string;
  dataEvento: string;
  xmlUrl?: string;
  pdfUrl?: string;
}

export interface SandboxStoredFiscalRecord {
  result: FiscalEmissionResult;
  xmlContent: string;
  danfeHtml: string;
  createdAt: string;
  correctionCount?: number;
  cancelReason?: string;
  canceledAt?: string;
}

export const FOCUS_NFE_HOSTS = {
  homologacao: 'https://homologacao.focusnfe.com.br',
  producao: 'https://api.focusnfe.com.br',
} as const;

const VALID_UFS = new Set([
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS',
  'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC',
  'SE', 'SP', 'TO',
]);

export const HOMOLOGACAO_RECIPIENT_NAME =
  'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL';

function roundMoney(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Number(Math.max(0, val).toFixed(2));
}

function roundQty(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Number(Math.max(0, val).toFixed(4));
}

/**
 * Formata a data/hora de emissão em ISO-8601 no fuso oficial da Bahia/Brasília (-03:00),
 * evitando rejeição SEFAZ 703/704 por diferença de fuso UTC.
 */
export function formatNfeIssueDateBahia(rawIso?: string): string {
  const raw = String(rawIso || '').trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(raw)) {
    return raw;
  }
  const date = raw ? new Date(raw) : new Date();
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const shifted = new Date(safeDate.getTime() - 3 * 60 * 60 * 1000);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(
    shifted.getUTCDate()
  )}T${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}:${pad2(
    shifted.getUTCSeconds()
  )}-03:00`;
}

/**
 * Mapeia condições de pagamento do pedido para o array oficial `formas_pagamento`
 * da Focus NFe v2 (sem usar tags XML cruas e respeitando exigência de `descricao_pagamento`
 * apenas para `forma_pagamento === '99'`).
 */
export function buildFocusNfePayments(
  paymentTerms: string | undefined,
  valorTotal: number
): FocusNfeV2PaymentPayload[] {
  const safeTotal = roundMoney(valorTotal);
  const norm = String(paymentTerms || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (norm.includes('boleto') || norm.includes('duplicata') || norm.includes('ddl') || norm.includes('faturado')) {
    return [
      {
        indicador_pagamento: '1',
        forma_pagamento: '15',
        valor_pagamento: safeTotal,
      },
    ];
  }
  if (norm.includes('pix')) {
    return [
      {
        indicador_pagamento: '0',
        forma_pagamento: '17',
        valor_pagamento: safeTotal,
      },
    ];
  }
  if (norm.includes('dinheiro') || norm.includes('especie')) {
    return [
      {
        indicador_pagamento: '0',
        forma_pagamento: '01',
        valor_pagamento: safeTotal,
      },
    ];
  }
  if (norm.includes('transferencia') || norm.includes('ted') || norm.includes('doc') || norm.includes('deposito')) {
    return [
      {
        indicador_pagamento: '0',
        forma_pagamento: '18',
        valor_pagamento: safeTotal,
      },
    ];
  }

  // Fallback seguro (tPag=99 com xPag obrigatório conforme NT 2020.006, evita Rejeição 391 de cartão sem dados TEF)
  return [
    {
      indicador_pagamento: '0',
      forma_pagamento: '99',
      descricao_pagamento: 'OUTROS MEIOS DE PAGAMENTO',
      valor_pagamento: safeTotal,
    },
  ];
}

function distributeCentsProportionally(
  itemGrossCents: number[],
  totalToDistributeCents: number
): number[] {
  if (totalToDistributeCents <= 0 || itemGrossCents.length === 0) {
    return itemGrossCents.map(() => 0);
  }
  const grossSum = itemGrossCents.reduce((acc, v) => acc + v, 0);
  if (grossSum <= 0) {
    return itemGrossCents.map(() => 0);
  }
  const shares = itemGrossCents.map((gross) =>
    Math.floor((gross * totalToDistributeCents) / grossSum)
  );
  const allocated = shares.reduce((acc, v) => acc + v, 0);
  const remainder = totalToDistributeCents - allocated;
  if (remainder !== 0) {
    shares[shares.length - 1] += remainder;
  }
  return shares;
}

export function isValidFiscalRef(ref: unknown): ref is string {
  return typeof ref === 'string' && /^[A-Za-z0-9_-]{3,80}$/.test(ref.trim());
}

export function validateFiscalCancelJustification(raw: unknown): {
  ok: boolean;
  value: string;
  error?: string;
} {
  const cleaned = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (cleaned.length < 15) {
    return {
      ok: false,
      value: cleaned,
      error:
        'A justificativa de cancelamento exige no mínimo 15 caracteres (regra obrigatória SEFAZ/Prefeitura).',
    };
  }
  if (cleaned.length > 255) {
    return {
      ok: false,
      value: cleaned.slice(0, 255),
      error: 'A justificativa de cancelamento deve ter no máximo 255 caracteres.',
    };
  }
  return { ok: true, value: cleaned };
}

export function validateNfeCorrectionText(raw: unknown): {
  ok: boolean;
  value: string;
  error?: string;
} {
  const cleaned = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (cleaned.length < 15) {
    return {
      ok: false,
      value: cleaned,
      error:
        'O texto da Carta de Correção (CC-e) exige no mínimo 15 caracteres conforme norma da SEFAZ.',
    };
  }
  if (cleaned.length > 1000) {
    return {
      ok: false,
      value: cleaned.slice(0, 1000),
      error: 'O texto da Carta de Correção (CC-e) deve ter no máximo 1000 caracteres.',
    };
  }
  return { ok: true, value: cleaned };
}

export function sanitizeFiscalRef(raw: string | undefined, prefix: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  if (cleaned.length >= 3) return cleaned;
  return `${prefix}-${Date.now()}`;
}

export function isValidCpfDigits(digits: string): boolean {
  if (!/^\d{11}$/.test(digits)) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(digits[i]) * (10 - i);
  }
  let check1 = (sum * 10) % 11;
  if (check1 === 10) check1 = 0;
  if (check1 !== Number(digits[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i += 1) {
    sum += Number(digits[i]) * (11 - i);
  }
  let check2 = (sum * 10) % 11;
  if (check2 === 10) check2 = 0;
  return check2 === Number(digits[10]);
}

export function isValidCnpjDigits(digits: string): boolean {
  if (!/^\d{14}$/.test(digits)) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;
  const calc = (base: string, weights: number[]): number => {
    let sum = 0;
    for (let i = 0; i < weights.length; i += 1) {
      sum += Number(base[i]) * weights[i];
    }
    const rem = sum % 11;
    return rem < 2 ? 0 : 11 - rem;
  };
  const d1 = calc(digits.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (d1 !== Number(digits[12])) return false;
  const d2 = calc(digits.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d2 === Number(digits[13]);
}

export function validateRecipientDocument(rawDoc?: string): {
  ok: boolean;
  type?: 'cpf' | 'cnpj';
  digits?: string;
  error?: string;
} {
  const digits = onlyDigits(rawDoc);
  if (!digits) {
    return {
      ok: false,
      error:
        'CPF ou CNPJ do destinatário/tomador não informado no cadastro do cliente ou orçamento.',
    };
  }
  if (digits.length === 11) {
    if (!isValidCpfDigits(digits)) {
      return {
        ok: false,
        error: `CPF "${rawDoc}" inválido (dígitos verificadores incorretos).`,
      };
    }
    return { ok: true, type: 'cpf', digits };
  }
  if (digits.length === 14) {
    if (!isValidCnpjDigits(digits)) {
      return {
        ok: false,
        error: `CNPJ "${rawDoc}" inválido (dígitos verificadores incorretos).`,
      };
    }
    return { ok: true, type: 'cnpj', digits };
  }
  return {
    ok: false,
    error: `Documento "${rawDoc}" deve ter 11 dígitos (CPF) ou 14 dígitos (CNPJ).`,
  };
}

export function parseCityUf(
  cityState?: string,
  fallbackCity = 'SALVADOR',
  fallbackUf = 'BA'
): { city: string; uf: string } {
  const raw = String(cityState || '').trim();
  if (!raw) return { city: fallbackCity, uf: fallbackUf };
  const match = raw.match(/^(.*?)[\s/-]+([A-Za-z]{2})$/);
  if (match) {
    const candidateUf = match[2].toUpperCase();
    const candidateCity = match[1].trim().toUpperCase() || fallbackCity;
    if (VALID_UFS.has(candidateUf)) {
      return { city: candidateCity.slice(0, 60), uf: candidateUf };
    }
  }
  return { city: raw.toUpperCase().slice(0, 60), uf: fallbackUf };
}

/**
 * Valida estritamente os dados obrigatórios e monta o JSON oficial Focus NFe v2 (NF-e modelo 55).
 */
export function validateAndBuildNfePayload(input: NfeEmissionInput): {
  ok: true;
  ref: string;
  config: FiscalConfig;
  payload: FocusNfeV2Payload;
} | {
  ok: false;
  ref: string;
  errors: FiscalValidationIssue[];
} {
  const config = normalizeFiscalConfig(input.fiscalConfig || DEFAULT_FISCAL_CONFIG);
  const ref = sanitizeFiscalRef(
    input.ref || `NFE-${input.orderId}`,
    'NFE'
  );
  const errors: FiscalValidationIssue[] = [];

  const issuerCnpj = onlyDigits(config.cnpj);
  if (issuerCnpj.length !== 14) {
    errors.push({
      field: 'emitente.cnpj',
      message: 'CNPJ da empresa emitente inválido nos Parâmetros Fiscais.',
    });
  }
  const issuerIe = onlyDigits(config.inscricaoEstadual);
  if (issuerIe.length < 6) {
    errors.push({
      field: 'emitente.inscricao_estadual',
      message: 'Inscrição Estadual da emitente inválida nos Parâmetros Fiscais.',
    });
  }

  const customerName = String(input.customer?.name || '').trim();
  if (customerName.length < 2) {
    errors.push({
      field: 'destinatario.nome',
      message: 'Nome ou Razão Social do destinatário é obrigatório.',
    });
  }

  const docCheck = validateRecipientDocument(input.customer?.document);
  if (!docCheck.ok) {
    errors.push({
      field: 'destinatario.documento',
      message: docCheck.error || 'CPF/CNPJ do destinatário inválido.',
    });
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    errors.push({
      field: 'items',
      message:
        'Nenhum item de peça/mercadoria encontrado para compor a NF-e modelo 55.',
    });
  } else if (input.items.length > 200) {
    errors.push({
      field: 'items',
      message: 'Limite máximo de 200 itens por NF-e excedido.',
    });
  }

  const destUf =
    input.customer?.uf && VALID_UFS.has(input.customer.uf.toUpperCase())
      ? input.customer.uf.toUpperCase()
      : config.uf;
  const isInterstate = destUf !== config.uf;

  const builtItems: FocusNfeV2ItemPayload[] = [];
  let valorProdutosCents = 0;

  for (let idx = 0; idx < (input.items || []).length; idx += 1) {
    const rawItem = input.items[idx];
    const itemNum = idx + 1;
    const sku = String(rawItem.sku || `ITEM-${itemNum}`).trim().slice(0, 60);
    const desc = String(rawItem.description || '').trim().slice(0, 120);

    if (desc.length < 2) {
      errors.push({
        field: `items[${idx}].descricao`,
        itemIndex: itemNum,
        sku,
        message: `Item #${itemNum} (${sku}): descrição do produto ausente.`,
      });
    }

    const qty = roundQty(Number(rawItem.quantity));
    if (!Number.isFinite(qty) || qty <= 0) {
      errors.push({
        field: `items[${idx}].quantidade`,
        itemIndex: itemNum,
        sku,
        message: `Item #${itemNum} (${sku}): quantidade deve ser maior que zero.`,
      });
    }

    const unitPrice = roundMoney(Number(rawItem.unitPrice));
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      errors.push({
        field: `items[${idx}].valor_unitario`,
        itemIndex: itemNum,
        sku,
        message: `Item #${itemNum} (${sku}): valor unitário deve ser maior que R$ 0,00.`,
      });
    }

    const ncmDigits = onlyDigits(rawItem.ncm);
    if (!/^\d{8}$/.test(ncmDigits)) {
      errors.push({
        field: `items[${idx}].codigo_ncm`,
        itemIndex: itemNum,
        sku,
        message: `Item #${itemNum} (${sku} — ${desc || 'sem descrição'}): NCM obrigatório com 8 dígitos numéricos (encontrado: "${rawItem.ncm || 'vazio'}").`,
      });
    }

    const fallbackCfop = isInterstate
      ? config.defaultCfopInterstate
      : config.defaultCfopInternal;
    const cfopDigits = onlyDigits(rawItem.cfop || fallbackCfop);
    if (!/^[56]\d{3}$/.test(cfopDigits)) {
      errors.push({
        field: `items[${idx}].cfop`,
        itemIndex: itemNum,
        sku,
        message: `Item #${itemNum} (${sku}): CFOP de saída inválido ("${rawItem.cfop || fallbackCfop}"). Use 4 dígitos iniciando em 5 ou 6 (ex.: 5102, 5405).`,
      });
    }

    const isStCfop = cfopDigits === '5405' || cfopDigits === '6404';
    const csosnDigits = onlyDigits(
      rawItem.csosn || (isStCfop ? config.defaultCsosnSt : config.defaultCsosn)
    );
    if (!/^\d{2,3}$/.test(csosnDigits)) {
      errors.push({
        field: `items[${idx}].icms_situacao_tributaria`,
        itemIndex: itemNum,
        sku,
        message: `Item #${itemNum} (${sku}): CSOSN/CST inválido ("${csosnDigits || 'vazio'}").`,
      });
    }

    const cestDigits = onlyDigits(rawItem.cest);
    const originDigit = /^[0-8]$/.test(String(rawItem.icmsOrigem || '').trim())
      ? String(rawItem.icmsOrigem).trim()
      : '0';
    const unit = String(rawItem.unit || 'UN').trim().toUpperCase().slice(0, 6) || 'UN';
    const lineTotal = roundMoney(qty * unitPrice);
    valorProdutosCents += Math.round(lineTotal * 100);

    builtItems.push({
      numero_item: String(itemNum),
      codigo_produto: sku,
      descricao: desc,
      cfop: cfopDigits,
      unidade_comercial: unit,
      quantidade_comercial: qty,
      valor_unitario_comercial: unitPrice,
      unidade_tributavel: unit,
      quantidade_tributavel: qty,
      valor_unitario_tributavel: unitPrice,
      valor_bruto: lineTotal,
      codigo_ncm: ncmDigits,
      ...(cestDigits.length === 7 ? { cest: cestDigits } : {}),
      icms_origem: originDigit,
      icms_situacao_tributaria: csosnDigits,
      pis_situacao_tributaria: config.crt === '1' || config.crt === '4' ? '49' : '01',
      cofins_situacao_tributaria: config.crt === '1' || config.crt === '4' ? '49' : '01',
      inclui_no_total: '1',
    });
  }

  if (errors.length > 0) {
    return { ok: false, ref, errors };
  }

  const valorProdutos = roundMoney(valorProdutosCents / 100);
  const valorFrete = roundMoney(Number(input.freightCost || 0));
  const valorDesconto = Math.min(
    valorProdutos,
    roundMoney(Number(input.discountValue || 0))
  );
  const valorTotal = roundMoney(valorProdutos + valorFrete - valorDesconto);

  // Rateia desconto e frete proporcionalmente nos itens para o somatório bater 100% com o total da NF-e na SEFAZ
  const itemGrossCents = builtItems.map((it) => Math.round(it.valor_bruto * 100));
  if (valorDesconto > 0) {
    const discountShares = distributeCentsProportionally(
      itemGrossCents,
      Math.round(valorDesconto * 100)
    );
    builtItems.forEach((it, idx) => {
      if (discountShares[idx] > 0) {
        it.valor_desconto = roundMoney(discountShares[idx] / 100);
      }
    });
  }
  if (valorFrete > 0) {
    const freightShares = distributeCentsProportionally(
      itemGrossCents,
      Math.round(valorFrete * 100)
    );
    builtItems.forEach((it, idx) => {
      if (freightShares[idx] > 0) {
        it.valor_frete = roundMoney(freightShares[idx] / 100);
      }
    });
  }

  const destIeDigits = onlyDigits(input.customer.stateRegistration);
  const indicadorIe =
    docCheck.type === 'cnpj' && destIeDigits.length >= 6 ? '1' : '9';

  const issueIso = formatNfeIssueDateBahia(input.issueDateIso);
  const destCity = String(input.customer.city || config.municipio)
    .trim()
    .toUpperCase()
    .slice(0, 60);
  const destCep = onlyDigits(input.customer.zipCode || config.cep).padStart(8, '0').slice(0, 8);
  const destPhone = onlyDigits(input.customer.phone).slice(0, 14);

  const combinedAdditionalInfo = [
    config.defaultAdditionalInfo,
    input.protocol ? `Pedido/Orçamento ERP: ${input.protocol}` : '',
    input.additionalInfo?.trim() || '',
  ]
    .filter(Boolean)
    .join(' | ')
    .slice(0, 1500);

  // Regra obrigatória SEFAZ (Rejeição 598): em Homologação o destinatário deve usar a razão social padrão de teste
  const effectiveRecipientName =
    config.mode === 'homologacao'
      ? HOMOLOGACAO_RECIPIENT_NAME
      : customerName.slice(0, 60);

  const payload: FocusNfeV2Payload = {
    natureza_operacao: String(
      input.naturezaOperacao || config.defaultNaturezaOperacao || 'VENDA DE MERCADORIA'
    )
      .trim()
      .toUpperCase()
      .slice(0, 60),
    data_emissao: issueIso,
    tipo_documento: '1', // 1 = Saída
    finalidade_emissao: '1', // 1 = NF-e Normal
    local_destino: isInterstate ? '2' : '1', // 1 = Interna, 2 = Interestadual
    consumidor_final: indicadorIe === '9' ? '1' : '0',
    presenca_comprador: '1', // 1 = Operação presencial
    serie: config.nfeSeries,
    numero: String(config.nextNfeNumber),
    cnpj_emitente: issuerCnpj,
    nome_emitente: config.razaoSocial,
    nome_fantasia_emitente: config.nomeFantasia,
    inscricao_estadual_emitente: issuerIe,
    regime_tributario_emitente: config.crt,
    logradouro_emitente: config.logradouro,
    numero_emitente: config.numero,
    bairro_emitente: config.bairro,
    municipio_emitente: config.municipio,
    uf_emitente: config.uf,
    cep_emitente: onlyDigits(config.cep).slice(0, 8),
    nome_destinatario: effectiveRecipientName,
    ...(docCheck.type === 'cpf'
      ? { cpf_destinatario: docCheck.digits }
      : { cnpj_destinatario: docCheck.digits }),
    ...(indicadorIe === '1'
      ? { inscricao_estadual_destinatario: destIeDigits }
      : {}),
    indicador_inscricao_estadual_destinatario: indicadorIe,
    logradouro_destinatario:
      String(input.customer.address || 'NÃO INFORMADO').trim().slice(0, 60),
    numero_destinatario:
      String(input.customer.number || 'S/N').trim().slice(0, 20),
    bairro_destinatario:
      String(input.customer.neighborhood || 'CENTRO').trim().slice(0, 60),
    municipio_destinatario: destCity,
    uf_destinatario: destUf,
    cep_destinatario: destCep,
    ...(destPhone.length >= 10 ? { telefone_destinatario: destPhone } : {}),
    valor_produtos: valorProdutos,
    valor_frete: valorFrete,
    valor_desconto: valorDesconto,
    valor_total: valorTotal,
    modalidade_frete: valorFrete > 0 ? '0' : '9',
    informacoes_adicionais_contribuinte: combinedAdditionalInfo,
    items: builtItems,
    formas_pagamento: buildFocusNfePayments(input.paymentTerms, valorTotal),
  };

  return { ok: true, ref, config, payload };
}

/**
 * Valida estritamente os dados obrigatórios e monta o JSON oficial Focus NFe v2 (NFS-e Salvador/BA).
 */
export function validateAndBuildNfsePayload(input: NfseEmissionInput): {
  ok: true;
  ref: string;
  config: FiscalConfig;
  payload: FocusNfseSalvadorV2Payload;
} | {
  ok: false;
  ref: string;
  errors: FiscalValidationIssue[];
} {
  const config = normalizeFiscalConfig(input.fiscalConfig || DEFAULT_FISCAL_CONFIG);
  const ref = sanitizeFiscalRef(
    input.ref || `NFSE-${input.osNumber || input.serviceOrderId}`,
    'NFSE'
  );
  const errors: FiscalValidationIssue[] = [];

  const prestadorCnpj = onlyDigits(config.cnpj);
  if (prestadorCnpj.length !== 14) {
    errors.push({
      field: 'prestador.cnpj',
      message: 'CNPJ do prestador inválido nos Parâmetros Fiscais.',
    });
  }

  const prestadorIm = onlyDigits(config.inscricaoMunicipal);
  if (prestadorIm.length < 5) {
    errors.push({
      field: 'prestador.inscricao_municipal',
      message:
        'Inscrição Municipal (Salvador/BA) obrigatória nos Parâmetros Fiscais para emissão de NFS-e.',
    });
  }

  const customerName = String(input.customer?.name || '').trim();
  if (customerName.length < 2) {
    errors.push({
      field: 'tomador.razao_social',
      message: 'Nome ou Razão Social do tomador do serviço é obrigatório.',
    });
  }

  const docCheck = validateRecipientDocument(input.customer?.document);
  if (!docCheck.ok) {
    errors.push({
      field: 'tomador.documento',
      message: docCheck.error || 'CPF/CNPJ do tomador inválido.',
    });
  }

  const validServices = (input.serviceItems || []).filter(
    (s) => String(s.description || '').trim().length > 0
  );
  if (validServices.length === 0) {
    errors.push({
      field: 'serviceItems',
      message:
        'A Ordem de Serviço não possui itens de mão de obra / serviços para emissão de NFS-e.',
    });
  }

  let servicesCents = 0;
  const descLines: string[] = [];
  for (let idx = 0; idx < validServices.length; idx += 1) {
    const srv = validServices[idx];
    const qty = roundQty(Number(srv.quantity));
    const unitPrice = roundMoney(Number(srv.unitPrice));
    if (qty <= 0 || unitPrice <= 0) {
      errors.push({
        field: `serviceItems[${idx}]`,
        itemIndex: idx + 1,
        message: `Serviço #${idx + 1} ("${srv.description}"): quantidade e valor unitário devem ser maiores que zero.`,
      });
    } else {
      const lineVal = roundMoney(qty * unitPrice);
      servicesCents += Math.round(lineVal * 100);
      descLines.push(
        `${qty}x ${srv.description.trim()} — R$ ${lineVal.toFixed(2).replace('.', ',')}`
      );
    }
  }

  const serviceCode = String(
    input.serviceCode || config.nfseServiceCode || ''
  ).trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(serviceCode)) {
    errors.push({
      field: 'servico.item_lista_servico',
      message: `Código de serviço LC 116 inválido ("${serviceCode || 'vazio'}"). Exemplo: 14.01.`,
    });
  }

  const issRate =
    typeof input.issRate === 'number' && Number.isFinite(input.issRate)
      ? input.issRate
      : config.nfseIssRate;
  if (!Number.isFinite(issRate) || issRate < 0 || issRate > 10) {
    errors.push({
      field: 'servico.aliquota',
      message: 'Alíquota de ISS (Salvador/BA) deve estar entre 0% e 10%.',
    });
  }

  const grossServices = roundMoney(servicesCents / 100);
  const discount = Math.min(
    grossServices,
    roundMoney(Number(input.discountValue || 0))
  );
  const valorServicos = roundMoney(grossServices - discount);
  if (validServices.length > 0 && valorServicos <= 0) {
    errors.push({
      field: 'servico.valor_servicos',
      message: 'Valor líquido dos serviços deve ser maior que R$ 0,00.',
    });
  }

  if (errors.length > 0) {
    return { ok: false, ref, errors };
  }

  const valorIss = roundMoney((valorServicos * issRate) / 100);
  const issueIso = input.issueDateIso || new Date().toISOString();
  const destUf =
    input.customer.uf && VALID_UFS.has(input.customer.uf.toUpperCase())
      ? input.customer.uf.toUpperCase()
      : 'BA';
  const destCep = onlyDigits(input.customer.zipCode || config.cep)
    .padStart(8, '0')
    .slice(0, 8);
  const destPhone = onlyDigits(input.customer.phone).slice(0, 14);

  const discriminacaoParts = [
    input.osNumber ? `Ref.: ${input.osNumber}` : '',
    input.vehicleSummary ? `Veículo: ${input.vehicleSummary}` : '',
    ...descLines,
    input.additionalInfo?.trim() || '',
    config.defaultAdditionalInfo,
  ].filter(Boolean);

  const payload: FocusNfseSalvadorV2Payload = {
    data_emissao: issueIso,
    natureza_operacao: '1', // 1 = Tributação no município (Salvador/BA)
    optante_simples_nacional: config.crt === '1' || config.crt === '2' || config.crt === '4',
    prestador: {
      cnpj: prestadorCnpj,
      inscricao_municipal: prestadorIm,
      codigo_municipio: config.codigoMunicipioIbge || '2927408',
    },
    tomador: {
      ...(docCheck.type === 'cpf'
        ? { cpf: docCheck.digits }
        : { cnpj: docCheck.digits }),
      razao_social: customerName.slice(0, 115),
      ...(input.customer.email?.trim()
        ? { email: input.customer.email.trim().slice(0, 80) }
        : {}),
      ...(destPhone.length >= 10 ? { telefone: destPhone } : {}),
      endereco: {
        logradouro: String(input.customer.address || 'NÃO INFORMADO').trim().slice(0, 125),
        numero: String(input.customer.number || 'S/N').trim().slice(0, 10),
        bairro: String(input.customer.neighborhood || 'CENTRO').trim().slice(0, 60),
        codigo_municipio: config.codigoMunicipioIbge || '2927408',
        uf: destUf,
        cep: destCep,
      },
    },
    servico: {
      aliquota: Number((issRate / 100).toFixed(4)),
      discriminacao: discriminacaoParts.join('\n').slice(0, 2000),
      iss_retido: false,
      item_lista_servico: serviceCode,
      codigo_cnae: onlyDigits(config.nfseCnae) || '4520001',
      codigo_tributario_municipio:
        config.nfseCodigoTributarioMunicipio || serviceCode.replace('.', ''),
      valor_servicos: valorServicos,
      valor_iss: valorIss,
      base_calculo: valorServicos,
      valor_liquido_nfse: valorServicos,
      codigo_municipio: config.codigoMunicipioIbge || '2927408',
    },
  };

  return { ok: true, ref, config, payload };
}

/**
 * Calcula o dígito verificador Módulo 11 oficial da Chave de Acesso da NF-e (44 dígitos).
 */
export function calculateNfeAccessKeyMod11(base43: string): string {
  const clean = onlyDigits(base43).padStart(43, '0').slice(0, 43);
  let weight = 2;
  let sum = 0;
  for (let i = clean.length - 1; i >= 0; i -= 1) {
    sum += Number(clean[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rem = sum % 11;
  const dv = rem === 0 || rem === 1 ? 0 : 11 - rem;
  return `${clean}${dv}`;
}

export function generateSimulatedNfeAccessKey(params: {
  ufCode?: string;
  issueDateIso: string;
  cnpjEmitente: string;
  serie: string;
  numero: string;
  refSeed: string;
}): string {
  const cUF = onlyDigits(params.ufCode || '29').padStart(2, '0').slice(0, 2); // 29 = BA
  const date = new Date(params.issueDateIso);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const aamm = `${String(safeDate.getUTCFullYear()).slice(-2)}${String(
    safeDate.getUTCMonth() + 1
  ).padStart(2, '0')}`;
  const cnpj = onlyDigits(params.cnpjEmitente).padStart(14, '0').slice(0, 14);
  const mod = '55';
  const serie = onlyDigits(params.serie).padStart(3, '0').slice(-3);
  const nNF = onlyDigits(params.numero).padStart(9, '0').slice(-9);
  const tpEmis = '1';
  let hash = 0;
  for (let i = 0; i < params.refSeed.length; i += 1) {
    hash = (hash * 31 + params.refSeed.charCodeAt(i)) % 100_000_000;
  }
  const cNF = String(Math.abs(hash)).padStart(8, '0').slice(0, 8);
  return calculateNfeAccessKeyMod11(`${cUF}${aamm}${cnpj}${mod}${serie}${nNF}${tpEmis}${cNF}`);
}

export function escapeXml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildSimulatedNfeXml(
  payload: FocusNfeV2Payload,
  chaveAcesso: string,
  protocolo: string
): string {
  const itemsXml = payload.items
    .map(
      (item) => `      <det nItem="${escapeXml(item.numero_item)}">
        <prod>
          <cProd>${escapeXml(item.codigo_produto)}</cProd>
          <xProd>${escapeXml(item.descricao)}</xProd>
          <NCM>${escapeXml(item.codigo_ncm)}</NCM>
          ${item.cest ? `<CEST>${escapeXml(item.cest)}</CEST>` : ''}
          <CFOP>${escapeXml(item.cfop)}</CFOP>
          <uCom>${escapeXml(item.unidade_comercial)}</uCom>
          <qCom>${item.quantidade_comercial.toFixed(4)}</qCom>
          <vUnCom>${item.valor_unitario_comercial.toFixed(2)}</vUnCom>
          <vProd>${item.valor_bruto.toFixed(2)}</vProd>
        </prod>
        <imposto>
          <ICMS>
            <ICMSSN>
              <orig>${escapeXml(item.icms_origem)}</orig>
              <CSOSN>${escapeXml(item.icms_situacao_tributaria)}</CSOSN>
            </ICMSSN>
          </ICMS>
        </imposto>
      </det>`
    )
    .join('\n');

  const destDocTag = payload.cnpj_destinatario
    ? `<CNPJ>${escapeXml(payload.cnpj_destinatario)}</CNPJ>`
    : `<CPF>${escapeXml(payload.cpf_destinatario || '')}</CPF>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe>
    <infNFe Id="NFe${escapeXml(chaveAcesso)}" versao="4.00">
      <ide>
        <cUF>29</cUF>
        <natOp>${escapeXml(payload.natureza_operacao)}</natOp>
        <mod>55</mod>
        <serie>${escapeXml(payload.serie)}</serie>
        <nNF>${escapeXml(payload.numero)}</nNF>
        <dhEmi>${escapeXml(payload.data_emissao)}</dhEmi>
        <tpAmb>2</tpAmb>
      </ide>
      <emit>
        <CNPJ>${escapeXml(payload.cnpj_emitente)}</CNPJ>
        <xNome>${escapeXml(payload.nome_emitente)}</xNome>
        <IE>${escapeXml(payload.inscricao_estadual_emitente)}</IE>
        <CRT>${escapeXml(payload.regime_tributario_emitente)}</CRT>
      </emit>
      <dest>
        ${destDocTag}
        <xNome>${escapeXml(payload.nome_destinatario)}</xNome>
      </dest>
${itemsXml}
      <total>
        <ICMSTot>
          <vProd>${payload.valor_produtos.toFixed(2)}</vProd>
          <vFrete>${payload.valor_frete.toFixed(2)}</vFrete>
          <vDesc>${payload.valor_desconto.toFixed(2)}</vDesc>
          <vNF>${payload.valor_total.toFixed(2)}</vNF>
        </ICMSTot>
      </total>
      <infAdic>
        <infCpl>${escapeXml(payload.informacoes_adicionais_contribuinte)} [SIMULAÇÃO SANDBOX SEM VALOR FISCAL]</infCpl>
      </infAdic>
    </infNFe>
  </NFe>
  <protNFe versao="4.00">
    <infProt>
      <tpAmb>2</tpAmb>
      <chNFe>${escapeXml(chaveAcesso)}</chNFe>
      <nProt>${escapeXml(protocolo)}</nProt>
      <cStat>100</cStat>
      <xMotivo>Autorizado o uso da NF-e (SIMULAÇÃO SANDBOX LOCAL)</xMotivo>
    </infProt>
  </protNFe>
</nfeProc>`;
}

export function buildSimulatedDanfeHtml(
  payload: FocusNfeV2Payload,
  chaveAcesso: string,
  protocolo: string
): string {
  const rows = payload.items
    .map(
      (it) => `<tr>
        <td>${escapeHtml(it.codigo_produto)}</td>
        <td>${escapeHtml(it.descricao)}</td>
        <td>${escapeHtml(it.codigo_ncm)}</td>
        <td>${escapeHtml(it.cfop)}</td>
        <td>${escapeHtml(it.icms_situacao_tributaria)}</td>
        <td style="text-align:right">${it.quantidade_comercial}</td>
        <td style="text-align:right">R$ ${it.valor_unitario_comercial.toFixed(2).replace('.', ',')}</td>
        <td style="text-align:right">R$ ${it.valor_bruto.toFixed(2).replace('.', ',')}</td>
      </tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>DANFE Simulado — NF-e ${escapeHtml(payload.numero)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #111; margin: 24px; font-size: 12px; }
    .banner { background: #fef3c7; border: 2px solid #d97706; color: #92400e; padding: 10px; font-weight: bold; text-align: center; margin-bottom: 16px; }
    .box { border: 1px solid #333; padding: 10px; margin-bottom: 12px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #333; padding: 5px; font-size: 11px; }
    th { background: #f3f4f6; text-align: left; }
    .mono { font-family: monospace; letter-spacing: 0.5px; }
  </style>
</head>
<body>
  <div class="banner">AMBIENTE SIMULADOR LOCAL (SANDBOX) — SEM VALOR FISCAL</div>
  <div class="box">
    <strong>EMITENTE:</strong> ${escapeHtml(payload.nome_emitente)}<br />
    CNPJ: ${escapeHtml(payload.cnpj_emitente)} | IE: ${escapeHtml(payload.inscricao_estadual_emitente)} | CRT: ${escapeHtml(payload.regime_tributario_emitente)}<br />
    ${escapeHtml(payload.logradouro_emitente)}, ${escapeHtml(payload.numero_emitente)} — ${escapeHtml(payload.bairro_emitente)} — ${escapeHtml(payload.municipio_emitente)}/${escapeHtml(payload.uf_emitente)}
  </div>
  <div class="box">
    <strong>NF-e Nº ${escapeHtml(payload.numero)} — Série ${escapeHtml(payload.serie)}</strong> | Natureza: ${escapeHtml(payload.natureza_operacao)}<br />
    <strong>Chave de Acesso:</strong> <span class="mono">${escapeHtml(chaveAcesso)}</span><br />
    <strong>Protocolo SEFAZ (Simulado):</strong> <span class="mono">${escapeHtml(protocolo)}</span>
  </div>
  <div class="box">
    <strong>DESTINATÁRIO:</strong> ${escapeHtml(payload.nome_destinatario)}<br />
    Documento: ${escapeHtml(payload.cnpj_destinatario || payload.cpf_destinatario || '')} | ${escapeHtml(payload.municipio_destinatario)}/${escapeHtml(payload.uf_destinatario)}
  </div>
  <table>
    <thead>
      <tr>
        <th>Código</th><th>Descrição</th><th>NCM</th><th>CFOP</th><th>CSOSN/CST</th><th>Qtd</th><th>V. Unit.</th><th>V. Total</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="box" style="margin-top:12px;">
    <strong>Valor Produtos:</strong> R$ ${payload.valor_produtos.toFixed(2).replace('.', ',')} |
    <strong>Frete:</strong> R$ ${payload.valor_frete.toFixed(2).replace('.', ',')} |
    <strong>Desconto:</strong> R$ ${payload.valor_desconto.toFixed(2).replace('.', ',')} |
    <strong>TOTAL NF-e:</strong> R$ ${payload.valor_total.toFixed(2).replace('.', ',')}
  </div>
  <div class="box">
    <strong>Informações Complementares:</strong><br />
    ${escapeHtml(payload.informacoes_adicionais_contribuinte)}
  </div>
</body>
</html>`;
}

export function buildSimulatedNfseXml(
  payload: FocusNfseSalvadorV2Payload,
  numeroNfse: string,
  codigoVerificacao: string
): string {
  const tomadorDoc = payload.tomador.cnpj
    ? `<Cnpj>${escapeXml(payload.tomador.cnpj)}</Cnpj>`
    : `<Cpf>${escapeXml(payload.tomador.cpf || '')}</Cpf>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<CompNfse xmlns="http://www.abrasf.org.br/nfse.xsd">
  <Nfse versao="2.04">
    <InfNfse>
      <Numero>${escapeXml(numeroNfse)}</Numero>
      <CodigoVerificacao>${escapeXml(codigoVerificacao)}</CodigoVerificacao>
      <DataEmissao>${escapeXml(payload.data_emissao)}</DataEmissao>
      <PrestadorServico>
        <IdentificacaoPrestador>
          <Cnpj>${escapeXml(payload.prestador.cnpj)}</Cnpj>
          <InscricaoMunicipal>${escapeXml(payload.prestador.inscricao_municipal)}</InscricaoMunicipal>
        </IdentificacaoPrestador>
      </PrestadorServico>
      <TomadorServico>
        <IdentificacaoTomador>${tomadorDoc}</IdentificacaoTomador>
        <RazaoSocial>${escapeXml(payload.tomador.razao_social)}</RazaoSocial>
      </TomadorServico>
      <Servico>
        <ItemListaServico>${escapeXml(payload.servico.item_lista_servico)}</ItemListaServico>
        <CodigoMunicipio>${escapeXml(payload.servico.codigo_municipio)}</CodigoMunicipio>
        <Discriminacao>${escapeXml(payload.servico.discriminacao)} [SIMULAÇÃO SANDBOX]</Discriminacao>
        <Valores>
          <ValorServicos>${payload.servico.valor_servicos.toFixed(2)}</ValorServicos>
          <Aliquota>${payload.servico.aliquota.toFixed(4)}</Aliquota>
          <ValorIss>${payload.servico.valor_iss.toFixed(2)}</ValorIss>
          <ValorLiquidoNfse>${payload.servico.valor_liquido_nfse.toFixed(2)}</ValorLiquidoNfse>
        </Valores>
      </Servico>
    </InfNfse>
  </Nfse>
</CompNfse>`;
}

export function buildSimulatedNfseHtml(
  payload: FocusNfseSalvadorV2Payload,
  numeroNfse: string,
  codigoVerificacao: string
): string {
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>NFS-e Salvador (Simulada) Nº ${escapeHtml(numeroNfse)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #111; margin: 24px; font-size: 12px; }
    .banner { background: #fef3c7; border: 2px solid #d97706; color: #92400e; padding: 10px; font-weight: bold; text-align: center; margin-bottom: 16px; }
    .box { border: 1px solid #333; padding: 10px; margin-bottom: 12px; }
    pre { white-space: pre-wrap; font-family: Arial, sans-serif; margin: 6px 0 0; }
  </style>
</head>
<body>
  <div class="banner">NFS-e SALVADOR/BA — SIMULADOR LOCAL (SANDBOX) SEM VALOR FISCAL</div>
  <div class="box">
    <strong>NFS-e Nº ${escapeHtml(numeroNfse)}</strong> | Código de Verificação: <strong>${escapeHtml(codigoVerificacao)}</strong><br />
    Emissão: ${escapeHtml(payload.data_emissao)} | Município: Salvador/BA (IBGE ${escapeHtml(payload.prestador.codigo_municipio)})
  </div>
  <div class="box">
    <strong>PRESTADOR:</strong> MANGUEIRAS AUTO PEÇAS E SERVIÇOS LTDA<br />
    CNPJ: ${escapeHtml(payload.prestador.cnpj)} | Inscrição Municipal: ${escapeHtml(payload.prestador.inscricao_municipal)}
  </div>
  <div class="box">
    <strong>TOMADOR:</strong> ${escapeHtml(payload.tomador.razao_social)}<br />
    CPF/CNPJ: ${escapeHtml(payload.tomador.cnpj || payload.tomador.cpf || '')}
  </div>
  <div class="box">
    <strong>DISCRIMINAÇÃO DOS SERVIÇOS (LC 116: ${escapeHtml(payload.servico.item_lista_servico)}):</strong>
    <pre>${escapeHtml(payload.servico.discriminacao)}</pre>
  </div>
  <div class="box">
    <strong>Valor dos Serviços:</strong> R$ ${payload.servico.valor_servicos.toFixed(2).replace('.', ',')} |
    <strong>Alíquota ISS:</strong> ${(payload.servico.aliquota * 100).toFixed(2)}% |
    <strong>Valor ISS:</strong> R$ ${payload.servico.valor_iss.toFixed(2).replace('.', ',')}
  </div>
</body>
</html>`;
}

export interface SandboxEmissionStore {
  emitNfe(input: NfeEmissionInput): FiscalEmissionResult;
  emitNfse(input: NfseEmissionInput): FiscalEmissionResult;
  cancel(ref: string, justificativa: string): FiscalCancelResult | null;
  cartaCorrecao(ref: string, correcao: string): FiscalCorrectionLetterResult | null;
  consult(ref: string): SandboxStoredFiscalRecord | null;
  listAll(): FiscalEmissionResult[];
  clear(): void;
}

/**
 * Armazenamento em memória do Simulador Local (Sandbox) da Focus NFe.
 * Permite emitir, consultar por `ref`, baixar XML e visualizar DANFE/NFS-e de ponta a ponta.
 */
export function createSandboxEmissionStore(): SandboxEmissionStore {
  const records = new Map<string, SandboxStoredFiscalRecord>();

  const trimIfNeeded = () => {
    if (records.size > 300) {
      const oldestKey = records.keys().next().value;
      if (oldestKey) records.delete(oldestKey);
    }
  };

  return {
    emitNfe(input: NfeEmissionInput): FiscalEmissionResult {
      const validation = validateAndBuildNfePayload(input);
      if (!validation.ok) {
        return {
          ok: false,
          ref: validation.ref,
          kind: 'nfe',
          mode: 'simulacao_sandbox',
          status: 'rejeitado',
          statusSefaz: '422',
          mensagemSefaz: validation.errors.map((e) => e.message).join(' '),
          numero: '',
          serie: '',
          dataEmissao: new Date().toISOString(),
          valorTotal: 0,
          rejectionReasons: validation.errors,
        };
      }

      const { ref, payload } = validation;
      const chaveAcesso = generateSimulatedNfeAccessKey({
        ufCode: '29',
        issueDateIso: payload.data_emissao,
        cnpjEmitente: payload.cnpj_emitente,
        serie: payload.serie,
        numero: payload.numero,
        refSeed: ref,
      });
      const protocolo = `129${String(Date.now()).slice(-12)}`;
      const xmlContent = buildSimulatedNfeXml(payload, chaveAcesso, protocolo);
      const danfeHtml = buildSimulatedDanfeHtml(payload, chaveAcesso, protocolo);

      const result: FiscalEmissionResult = {
        ok: true,
        ref,
        kind: 'nfe',
        mode: 'simulacao_sandbox',
        status: 'autorizado',
        statusSefaz: '100',
        mensagemSefaz:
          'Autorizado o uso da NF-e (Simulador Local Sandbox — sem valor fiscal).',
        numero: payload.numero,
        serie: payload.serie,
        chaveAcesso,
        protocolo,
        dataEmissao: payload.data_emissao,
        valorTotal: payload.valor_total,
        xmlUrl: `/api/fiscal/documento/${encodeURIComponent(ref)}/xml`,
        danfeUrl: `/api/fiscal/documento/${encodeURIComponent(ref)}/danfe`,
        payloadEnviado: payload,
      };

      trimIfNeeded();
      records.set(ref, {
        result,
        xmlContent,
        danfeHtml,
        createdAt: new Date().toISOString(),
      });
      return result;
    },

    emitNfse(input: NfseEmissionInput): FiscalEmissionResult {
      const validation = validateAndBuildNfsePayload(input);
      if (!validation.ok) {
        return {
          ok: false,
          ref: validation.ref,
          kind: 'nfse',
          mode: 'simulacao_sandbox',
          status: 'rejeitado',
          statusSefaz: '422',
          mensagemSefaz: validation.errors.map((e) => e.message).join(' '),
          numero: '',
          serie: '',
          dataEmissao: new Date().toISOString(),
          valorTotal: 0,
          rejectionReasons: validation.errors,
        };
      }

      const { ref, config, payload } = validation;
      const numeroNfse = String(config.nextRpsNumber);
      const codigoVerificacao = `SSA-${String(Date.now()).slice(-6).toUpperCase()}`;
      const protocolo = `NFS2927408${String(Date.now()).slice(-8)}`;
      const xmlContent = buildSimulatedNfseXml(
        payload,
        numeroNfse,
        codigoVerificacao
      );
      const danfeHtml = buildSimulatedNfseHtml(
        payload,
        numeroNfse,
        codigoVerificacao
      );

      const result: FiscalEmissionResult = {
        ok: true,
        ref,
        kind: 'nfse',
        mode: 'simulacao_sandbox',
        status: 'autorizado',
        statusSefaz: '100',
        mensagemSefaz:
          'NFS-e Salvador/BA autorizada (Simulador Local Sandbox — sem valor fiscal).',
        numero: numeroNfse,
        serie: config.nfseSeriesRps,
        codigoVerificacao,
        protocolo,
        dataEmissao: payload.data_emissao,
        valorTotal: payload.servico.valor_servicos,
        xmlUrl: `/api/fiscal/documento/${encodeURIComponent(ref)}/xml`,
        danfeUrl: `/api/fiscal/documento/${encodeURIComponent(ref)}/danfe`,
        payloadEnviado: payload,
      };

      trimIfNeeded();
      records.set(ref, {
        result,
        xmlContent,
        danfeHtml,
        createdAt: new Date().toISOString(),
      });
      return result;
    },

    cancel(ref: string, justificativa: string): FiscalCancelResult | null {
      const existing = records.get(ref);
      if (!existing) return null;
      const nowIso = new Date().toISOString();
      const protocolo = `135${String(Date.now()).slice(-12)}`;
      existing.result = {
        ...existing.result,
        status: 'cancelado',
        statusSefaz: '135',
        mensagemSefaz: `Cancelamento homologado (Simulador Local Sandbox): ${justificativa}`,
        protocolo,
      };
      existing.cancelReason = justificativa;
      existing.canceledAt = nowIso;
      records.set(ref, existing);
      return {
        ok: true,
        ref,
        kind: existing.result.kind,
        mode: 'simulacao_sandbox',
        status: 'cancelado',
        statusSefaz: '135',
        mensagemSefaz: `Evento de cancelamento registrado e vinculado à ${existing.result.kind.toUpperCase()} (Simulador Local Sandbox).`,
        protocolo,
        justificativa,
        canceledAt: nowIso,
      };
    },

    cartaCorrecao(
      ref: string,
      correcao: string
    ): FiscalCorrectionLetterResult | null {
      const existing = records.get(ref);
      if (!existing || existing.result.kind !== 'nfe') return null;
      if (existing.result.status === 'cancelado') {
        return {
          ok: false,
          ref,
          mode: 'simulacao_sandbox',
          status: 'erro_autorizacao',
          statusSefaz: '573',
          mensagemSefaz:
            'Não é possível emitir Carta de Correção (CC-e) para uma NF-e já cancelada.',
          numeroCartaCorrecao: existing.correctionCount || 0,
          correcao,
          dataEvento: new Date().toISOString(),
        };
      }
      const nextNum = (existing.correctionCount || 0) + 1;
      if (nextNum > 20) {
        return {
          ok: false,
          ref,
          mode: 'simulacao_sandbox',
          status: 'erro_autorizacao',
          statusSefaz: '594',
          mensagemSefaz: 'Limite máximo de 20 Cartas de Correção por NF-e atingido.',
          numeroCartaCorrecao: existing.correctionCount || 20,
          correcao,
          dataEvento: new Date().toISOString(),
        };
      }
      existing.correctionCount = nextNum;
      records.set(ref, existing);
      return {
        ok: true,
        ref,
        mode: 'simulacao_sandbox',
        status: 'autorizado',
        statusSefaz: '135',
        mensagemSefaz: `Carta de Correção nº ${nextNum} registrada e vinculada à NF-e (Simulador Local Sandbox).`,
        numeroCartaCorrecao: nextNum,
        correcao,
        protocolo: `135CCE${String(Date.now()).slice(-9)}`,
        dataEvento: new Date().toISOString(),
      };
    },

    consult(ref: string): SandboxStoredFiscalRecord | null {
      return records.get(ref) || null;
    },

    listAll(): FiscalEmissionResult[] {
      return Array.from(records.values()).map((r) => r.result);
    },

    clear(): void {
      records.clear();
    },
  };
}

/**
 * Resolve host oficial Focus NFe (homologação vs produção) e cabeçalho HTTP Basic Auth
 * exclusivamente a partir de `process.env.FOCUS_NFE_TOKEN` (token como usuário, senha em branco).
 * Nunca deve ser chamado com dados do cliente.
 */
export function buildFocusNfeServerRequestConfig(params: {
  mode: Exclude<FiscalOperationMode, 'simulacao_sandbox'>;
  endpointPath: string;
  env?: Record<string, string | undefined>;
}):
  | { ok: true; url: string; authHeader: string }
  | { ok: false; error: string; missingEnvVar: string } {
  const env = params.env || {};
  const isProd = params.mode === 'producao';
  const token = String(env.FOCUS_NFE_TOKEN || '').trim();

  if (!token) {
    return {
      ok: false,
      missingEnvVar: 'FOCUS_NFE_TOKEN',
      error:
        'Credencial do servidor "FOCUS_NFE_TOKEN" não configurada. Cadastre a variável de ambiente FOCUS_NFE_TOKEN na Vercel/backend ou utilize o modo "Simulador Local (Sandbox)".',
    };
  }

  const baseUrl = isProd
    ? FOCUS_NFE_HOSTS.producao
    : FOCUS_NFE_HOSTS.homologacao;
  const cleanPath = params.endpointPath.startsWith('/')
    ? params.endpointPath
    : `/${params.endpointPath}`;
  const basic = Buffer.from(`${token}:`, 'utf8').toString('base64');

  return {
    ok: true,
    url: `${baseUrl}${cleanPath}`,
    authHeader: `Basic ${basic}`,
  };
}

export function getFocusNfeServerTokenStatus(
  env: Record<string, string | undefined>
): {
  homologacaoConfigured: boolean;
  producaoConfigured: boolean;
  distDfeReady: boolean;
} {
  const configured = Boolean(String(env.FOCUS_NFE_TOKEN || '').trim());
  return {
    homologacaoConfigured: configured,
    producaoConfigured: configured,
    distDfeReady: configured,
  };
}
