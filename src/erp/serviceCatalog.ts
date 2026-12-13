/**
 * Módulo de Cadastro de Serviços Automotivos & Perfil Empresarial/Fiscal para PDF e NF-e.
 *
 * Princípios:
 * - Serviços nunca consomem estoque físico (sempre marcados com `itemType: 'service'` e `madeToOrder: true`).
 * - Perfil empresarial vem pré-configurado com os dados oficiais do cabeçalho do orçamento
 *   e pode ser editado a qualquer momento em Configurações, persistindo em `/erp_metadata/company_profile`.
 */

export const SERVICES_STORAGE_KEY = 'tem_de_tudo_services_db_v1';
export const COMPANY_PROFILE_STORAGE_KEY = 'tem_de_tudo_company_profile_v1';

export const SERVICE_CATEGORIES: string[] = [
  'Freios',
  'Motor e Revisão',
  'Suspensão e Direção',
  'Ar Condicionado',
  'Elétrica e Diagnóstico',
  'Mangueiras e Hidráulica',
  'Transmissão e Embreagem',
  'Arrefecimento',
  'Mão de Obra Geral',
];

export const INVOICE_PAYMENT_TYPES: string[] = [
  'FATURA NFE ELETRONICA',
  'PIX À VISTA',
  'CARTÃO DE CRÉDITO',
  'CARTÃO DE DÉBITO',
  'BOLETO BANCÁRIO',
  'DINHEIRO',
  'TRANSFERÊNCIA / TED',
];

export const CARD_BRANDS: string[] = [
  'Visa',
  'Mastercard',
  'Elo',
  'American Express',
  'Hipercard',
  'Cabal',
  'Diners Club',
  'Alelo / Ticket / VR',
  'Outra',
];

export const CUSTOM_PAYMENT_OPTION = '__CUSTOM_PAYMENT__';

export const DEFAULT_QUOTE_VALIDITY_DAYS = 10;

export const DEFAULT_DELIVERY_LEAD_TIME = 'Pronta entrega';

export const DELIVERY_LEAD_TIME_OPTIONS: string[] = [
  'Pronta entrega',
  '3 dias úteis',
  '5 dias úteis',
  '7 dias úteis',
  '12 dias úteis',
];

export const CUSTOM_DELIVERY_LEAD_TIME_OPTION = '__CUSTOM_DELIVERY_LEAD_TIME__';

function normalizeOptionLookupKey(raw?: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export function matchStandardDeliveryLeadTime(value?: string): string {
  const target = normalizeOptionLookupKey(value);
  if (!target) return '';
  return (
    DELIVERY_LEAD_TIME_OPTIONS.find(
      (opt) => normalizeOptionLookupKey(opt) === target
    ) || ''
  );
}

/**
 * Formata uma data futura somando `days` dias corridos (padrão: 10 dias corridos)
 * sempre no padrão brasileiro DD/MM/AAAA.
 */
export function formatDefaultValidityPtBr(
  days: number = DEFAULT_QUOTE_VALIDITY_DAYS,
  baseDate: Date = new Date()
): string {
  const safeDays = Number.isFinite(days) ? Math.max(0, Math.floor(days)) : DEFAULT_QUOTE_VALIDITY_DAYS;
  const future = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate() + safeDays
  );
  const dd = String(future.getDate()).padStart(2, '0');
  const mm = String(future.getMonth() + 1).padStart(2, '0');
  const yyyy = String(future.getFullYear());
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Converte qualquer data de validade (ISO `YYYY-MM-DD`, ISO timestamp, `D/M/YYYY`,
 * `DD-MM-YYYY` ou vazia) para o padrão brasileiro `DD/MM/AAAA`.
 * Quando vazia, gera automaticamente a validade padrão de 10 dias corridos.
 */
export function formatValidityDatePtBr(
  raw?: string | null,
  fallbackDays: number = DEFAULT_QUOTE_VALIDITY_DAYS,
  baseDate: Date = new Date()
): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return formatDefaultValidityPtBr(fallbackDays, baseDate);
  }

  // ISO YYYY-MM-DD (com ou sem hora T...)
  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const [, yyyy, mm, dd] = isoMatch;
    return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
  }

  // Padrão brasileiro DD/MM/AAAA ou DD-MM-AAAA (com ou sem zeros à esquerda)
  const brMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (brMatch) {
    const [, dd, mm, yyyy] = brMatch;
    return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
  }

  return trimmed;
}

function normalizePaymentTypeKey(paymentType?: string): string {
  return String(paymentType || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

export function isStandardPaymentOption(value?: string): boolean {
  const target = normalizePaymentTypeKey(value);
  if (!target) return false;
  return INVOICE_PAYMENT_TYPES.some(
    (opt) => normalizePaymentTypeKey(opt) === target
  );
}

export function matchStandardPaymentOption(value?: string): string {
  const target = normalizePaymentTypeKey(value);
  if (!target) return '';
  return (
    INVOICE_PAYMENT_TYPES.find(
      (opt) => normalizePaymentTypeKey(opt) === target
    ) || ''
  );
}

/**
 * Retorna o número máximo de parcelas permitido conforme o Tipo de Pagamento:
 * - Cartão de Crédito: até 12x sem juros
 * - Boleto Bancário: até 6x sem juros
 * - Demais modalidades: 1 (à vista)
 */
export function getMaxInstallmentsForPaymentType(paymentType?: string): number {
  const key = normalizePaymentTypeKey(paymentType);
  if (key === 'CARTAO DE CREDITO') return 12;
  if (key === 'BOLETO BANCARIO') return 6;
  return 1;
}

/**
 * Indica se o Tipo de Pagamento exige/habilita a seção de Bandeiras do Cartão.
 */
export function supportsCardBrandForPaymentType(paymentType?: string): boolean {
  const key = normalizePaymentTypeKey(paymentType);
  return key === 'CARTAO DE CREDITO' || key === 'CARTAO DE DEBITO';
}

/**
 * Sanitiza e limita o número de parcelas conforme o teto da modalidade.
 * Retorna undefined quando a modalidade não suporta parcelamento.
 */
export function sanitizePaymentInstallments(
  installments: unknown,
  paymentType?: string
): number | undefined {
  const max = getMaxInstallmentsForPaymentType(paymentType);
  if (max <= 1) return undefined;
  const parsed = Math.floor(Number(installments));
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(max, Math.max(1, parsed));
}

/**
 * Sanitiza a bandeira do cartão somente quando o tipo for Crédito ou Débito.
 */
export function sanitizeCardBrand(
  brand: unknown,
  paymentType?: string
): string | undefined {
  if (!supportsCardBrandForPaymentType(paymentType)) return undefined;
  if (typeof brand !== 'string') return undefined;
  const cleaned = brand.trim().slice(0, 60);
  return cleaned.length > 0 ? cleaned : undefined;
}

function formatMoneyBrlFromCents(cents: number): string {
  const value = Math.max(0, Math.round(cents)) / 100;
  return `R$ ${value.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Calcula o valor de cada parcela em centavos inteiros (sem juros) sobre o Total Geral.
 */
export function calculateEqualInstallmentCents(
  finalTotal: number,
  installments: number
): number {
  const safeTotalCents = Math.max(
    0,
    Math.round((Number.isFinite(finalTotal) ? finalTotal : 0) * 100)
  );
  const safeCount = Math.max(1, Math.floor(Number(installments) || 1));
  return Math.round(safeTotalCents / safeCount);
}

/**
 * Formata o rótulo de uma opção de parcelamento (ex.: "6x de R$ 200,00 sem juros").
 */
export function formatInstallmentOptionLabel(
  installments: number,
  finalTotal?: number
): string {
  const count = Math.max(1, Math.floor(Number(installments) || 1));
  const hasTotal =
    typeof finalTotal === 'number' &&
    Number.isFinite(finalTotal) &&
    finalTotal > 0;

  if (!hasTotal) {
    return count === 1 ? '1x (à vista)' : `${count}x sem juros`;
  }

  const installmentCents = calculateEqualInstallmentCents(finalTotal, count);
  const formattedEach = formatMoneyBrlFromCents(installmentCents);
  return count === 1
    ? `1x de ${formattedEach} (à vista)`
    : `${count}x de ${formattedEach} sem juros`;
}

/**
 * Monta o texto consolidado de pagamento para interface, PDF do cliente, WhatsApp e NF-e,
 * preservando integralmente textos legados quando não há parcelas/bandeira detalhadas.
 */
export function formatPaymentDetailsSummary(params: {
  paymentTerms?: string;
  invoicePaymentType?: string;
  paymentInstallments?: number;
  paymentCardBrand?: string;
  finalTotal?: number;
}): string {
  const rawTerms = String(params.paymentTerms || '').trim();
  const rawType = String(params.invoicePaymentType || '').trim();
  const effectiveType = rawType || rawTerms;

  const maxInstallments = getMaxInstallmentsForPaymentType(effectiveType);
  const safeInstallments =
    maxInstallments > 1 &&
    typeof params.paymentInstallments === 'number' &&
    Number.isFinite(params.paymentInstallments) &&
    params.paymentInstallments >= 1
      ? Math.min(maxInstallments, Math.floor(params.paymentInstallments))
      : undefined;

  const safeBrand = sanitizeCardBrand(params.paymentCardBrand, effectiveType);

  const hasDetailEnrichment = Boolean(safeBrand || safeInstallments);

  // Compatibilidade 100% com textos livres/legados sem detalhes de parcela/bandeira
  if (!hasDetailEnrichment) {
    return rawTerms || rawType || 'A combinar';
  }

  const buildDetailedBlock = (label: string): string => {
    const withBrand = safeBrand ? `${label} (${safeBrand})` : label;
    if (safeInstallments) {
      return `${withBrand} — ${formatInstallmentOptionLabel(
        safeInstallments,
        params.finalTotal
      )}`;
    }
    return withBrand;
  };

  // Se Forma de Pagamento for texto personalizado diferente do Tipo de Pagamento, exibe ambos sem perder detalhes
  if (
    rawTerms &&
    rawType &&
    normalizePaymentTypeKey(rawTerms) !== normalizePaymentTypeKey(rawType) &&
    !isStandardPaymentOption(rawTerms)
  ) {
    return `${rawTerms} (${buildDetailedBlock(rawType)})`;
  }

  return buildDetailedBlock(effectiveType || 'A combinar');
}

export type NfeStatus = 'nao_emitida' | 'solicitada' | 'emitida';

export const NFE_STATUS_LABELS: Record<NfeStatus, string> = {
  nao_emitida: 'Não emitida',
  solicitada: 'Pronta / Aguardando emissão',
  emitida: 'NF-e Emitida',
};

export interface ServiceItem {
  id: string;
  code: string;
  name: string;
  category: string;
  defaultPrice: number;
  estimatedDuration?: string;
  description?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyProfile {
  companyName: string;
  cnpj: string;
  stateRegistration: string;
  municipalRegistration: string;
  addressLine1: string;
  addressLine2: string;
  phones: string;
  defaultSeller: string;
  defaultInvoicePaymentType: string;
  defaultInvoiceDescription: string;
  footerMessage: string;
  updatedAt: string;
}

export const DEFAULT_COMPANY_PROFILE: CompanyProfile = {
  companyName: 'MANGUEIRAS AUTO PEÇAS E SERVIÇOS LTDA',
  cnpj: '56.994.803/0001-63',
  stateRegistration: '221.754.243 ME',
  municipalRegistration: '00.033.653/001-97',
  addressLine1: 'AV SÃO RAFAEL N°180 SÃO MARCOS',
  addressLine2: 'SALVADOR BAHIA CEP 41253-190',
  phones: '(71) 98749-1709  98192-4297  98339-7975  98952-1165',
  defaultSeller: '',
  defaultInvoicePaymentType: '',
  defaultInvoiceDescription: '',
  footerMessage:
    'Somos todos iguais sem distinção de cor, raça, gênero, fé ou poder aquisitivo. Principalmente perante o Altíssimo DEUS.',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

/**
 * Sugestões opcionais (inseridas somente mediante clique explícito do usuário — nunca auto-seed)
 * inspiradas nos serviços reais da oficina.
 */
export const SUGGESTED_WORKSHOP_SERVICES: Array<
  Omit<ServiceItem, 'id' | 'code' | 'createdAt' | 'updatedAt'>
> = [
  {
    name: 'SERVIÇO TROCA DE ÓLEO E FILTRO',
    category: 'Motor e Revisão',
    defaultPrice: 80,
    estimatedDuration: '40 min',
    description: 'Substituição de óleo lubrificante do motor e filtro de óleo.',
    active: true,
  },
  {
    name: 'SERVIÇO TROCA TAMBOR E LONAS DE FREIO',
    category: 'Freios',
    defaultPrice: 280,
    estimatedDuration: '2h',
    description: 'Desmontagem, limpeza, troca de tambor/sapata e regulagem.',
    active: true,
  },
  {
    name: 'SERVIÇO TROCA PASTILHAS E DISCOS DE FREIO',
    category: 'Freios',
    defaultPrice: 220,
    estimatedDuration: '1h30',
    description: 'Substituição de pastilhas/discos dianteiros e revisão do sistema.',
    active: true,
  },
  {
    name: 'ALINHAMENTO DE DIREÇÃO',
    category: 'Suspensão e Direção',
    defaultPrice: 120,
    estimatedDuration: '45 min',
    description: 'Alinhamento computadorizado de geometria dianteira.',
    active: true,
  },
  {
    name: 'BALANCEAMENTO DAS RODAS',
    category: 'Suspensão e Direção',
    defaultPrice: 100,
    estimatedDuration: '40 min',
    description: 'Balanceamento completo do jogo de rodas.',
    active: true,
  },
  {
    name: 'SERVIÇO TROCA AMORTECEDOR E COXIM',
    category: 'Suspensão e Direção',
    defaultPrice: 240,
    estimatedDuration: '2h',
    description: 'Remoção e instalação de amortecedores, batentes e coxins.',
    active: true,
  },
  {
    name: 'HIGIENIZAÇÃO E CARGA DE GÁS AR CONDICIONADO',
    category: 'Ar Condicionado',
    defaultPrice: 260,
    estimatedDuration: '1h30',
    description: 'Vácuo, teste de estanqueidade, recarga de gás e higienização.',
    active: true,
  },
  {
    name: 'CONFECÇÃO / PRENSAGEM DE MANGUEIRA HIDRÁULICA',
    category: 'Mangueiras e Hidráulica',
    defaultPrice: 150,
    estimatedDuration: '45 min',
    description: 'Corte, prensagem de terminais e teste de pressão sob medida.',
    active: true,
  },
];

export function normalizeServiceId(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 128);
  return cleaned || `SRV-${Date.now()}`;
}

export function getNextSequentialServiceCode(
  services: ReadonlyArray<Pick<ServiceItem, 'code'>>
): string {
  let highest = 0;
  for (const srv of services) {
    const match = String(srv.code || '').match(/(\d+)$/);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > highest) highest = n;
    }
  }
  return `SRV-${String(highest + 1).padStart(2, '0')}`;
}

export function normalizeFirestoreService(
  docId: string,
  raw: Record<string, unknown>
): ServiceItem {
  const nowIso = new Date().toISOString();
  const safePrice = Number(raw.defaultPrice ?? 0);
  return {
    id: normalizeServiceId(String(raw.id || docId)),
    code: String(raw.code || docId).trim().slice(0, 40) || 'SRV-01',
    name: String(raw.name || 'Serviço Automotivo').trim().slice(0, 200),
    category: String(raw.category || 'Mão de Obra Geral').trim().slice(0, 120),
    defaultPrice:
      Number.isFinite(safePrice) && safePrice >= 0
        ? Math.min(10_000_000, Number(safePrice.toFixed(2)))
        : 0,
    ...(typeof raw.estimatedDuration === 'string' && raw.estimatedDuration.trim()
      ? { estimatedDuration: raw.estimatedDuration.trim().slice(0, 80) }
      : {}),
    ...(typeof raw.description === 'string' && raw.description.trim()
      ? { description: raw.description.trim().slice(0, 500) }
      : {}),
    active: typeof raw.active === 'boolean' ? raw.active : true,
    createdAt:
      typeof raw.createdAt === 'string' && raw.createdAt.trim()
        ? raw.createdAt.trim().slice(0, 80)
        : nowIso,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt.trim().slice(0, 80)
        : nowIso,
  };
}

export function toFirestoreServicePayload(
  service: ServiceItem
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const safeId = normalizeServiceId(service.id);
  const safePrice = Number.isFinite(Number(service.defaultPrice))
    ? Math.min(10_000_000, Math.max(0, Number(Number(service.defaultPrice).toFixed(2))))
    : 0;

  return {
    id: safeId,
    code: String(service.code || 'SRV-01').trim().slice(0, 40),
    name: String(service.name || '').trim().slice(0, 200),
    category: String(service.category || 'Mão de Obra Geral').trim().slice(0, 120),
    defaultPrice: safePrice,
    ...(service.estimatedDuration?.trim()
      ? { estimatedDuration: service.estimatedDuration.trim().slice(0, 80) }
      : {}),
    ...(service.description?.trim()
      ? { description: service.description.trim().slice(0, 500) }
      : {}),
    active: Boolean(service.active),
    createdAt: (service.createdAt || nowIso).slice(0, 80),
    updatedAt: (service.updatedAt || nowIso).slice(0, 80),
  };
}

export function validateServiceDraft(draft: {
  code: string;
  name: string;
  category: string;
  defaultPrice: number | string;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!draft.code.trim() || draft.code.trim().length < 2) {
    errors.code = 'Informe um código com pelo menos 2 caracteres (ex.: SRV-01).';
  }
  if (!draft.name.trim() || draft.name.trim().length < 3) {
    errors.name = 'Informe o nome do serviço (mínimo 3 caracteres).';
  }
  if (!draft.category.trim() || draft.category.trim().length < 2) {
    errors.category = 'Selecione uma categoria para o serviço.';
  }
  const priceNum = Number(String(draft.defaultPrice).replace(',', '.'));
  if (!Number.isFinite(priceNum) || priceNum < 0 || priceNum > 10_000_000) {
    errors.defaultPrice = 'Informe um valor válido (maior ou igual a R$ 0,00).';
  }
  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function normalizeCompanyProfile(
  raw?: Record<string, unknown> | null
): CompanyProfile {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_COMPANY_PROFILE };
  }
  const pickStr = (
    key: keyof CompanyProfile,
    maxLen: number,
    fallback: string
  ): string => {
    const val = raw[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim().slice(0, maxLen);
    }
    return fallback;
  };

  return {
    companyName: pickStr('companyName', 160, DEFAULT_COMPANY_PROFILE.companyName),
    cnpj: pickStr('cnpj', 40, DEFAULT_COMPANY_PROFILE.cnpj),
    stateRegistration: pickStr(
      'stateRegistration',
      60,
      DEFAULT_COMPANY_PROFILE.stateRegistration
    ),
    municipalRegistration: pickStr(
      'municipalRegistration',
      60,
      DEFAULT_COMPANY_PROFILE.municipalRegistration
    ),
    addressLine1: pickStr('addressLine1', 200, DEFAULT_COMPANY_PROFILE.addressLine1),
    addressLine2: pickStr('addressLine2', 200, DEFAULT_COMPANY_PROFILE.addressLine2),
    phones: pickStr('phones', 200, DEFAULT_COMPANY_PROFILE.phones),
    defaultSeller:
      typeof raw.defaultSeller === 'string'
        ? raw.defaultSeller.trim().slice(0, 80)
        : DEFAULT_COMPANY_PROFILE.defaultSeller,
    defaultInvoicePaymentType:
      typeof raw.defaultInvoicePaymentType === 'string' &&
      normalizePaymentTypeKey(raw.defaultInvoicePaymentType) !==
        'FATURAMENTO 28 DDL'
        ? raw.defaultInvoicePaymentType.trim().slice(0, 120)
        : DEFAULT_COMPANY_PROFILE.defaultInvoicePaymentType,
    defaultInvoiceDescription:
      typeof raw.defaultInvoiceDescription === 'string'
        ? raw.defaultInvoiceDescription.trim().slice(0, 160)
        : DEFAULT_COMPANY_PROFILE.defaultInvoiceDescription,
    footerMessage:
      typeof raw.footerMessage === 'string'
        ? raw.footerMessage.trim().slice(0, 400)
        : DEFAULT_COMPANY_PROFILE.footerMessage,
    updatedAt: pickStr('updatedAt', 80, new Date().toISOString()),
  };
}

export function toFirestoreCompanyProfilePayload(
  profile: CompanyProfile
): Record<string, unknown> {
  const normalized = normalizeCompanyProfile(
    profile as unknown as Record<string, unknown>
  );
  return {
    ...normalized,
    updatedAt: new Date().toISOString(),
  };
}
