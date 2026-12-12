/**
 * Motor de Precificação em Centavos Inteiros (por lineId), Validação Estrita de Telefone Brasileiro
 * e Resumo Comercial Pós-Salvamento — Missão 05/08 (gestao-tem-de-tudo).
 *
 * Princípios:
 * 1. Toda aritmética monetária é realizada em centavos inteiros (zero erro de ponto flutuante).
 * 2. Cada linha de orçamento possui identificador único `lineId` (zero colisão mesmo com SKUs repetidos).
 * 3. Valores negativos, NaN, Infinity ou fora de faixa são estritamente rejeitados.
 * 4. Descontos de 0% a 100% são permitidos, com cálculo transparente de Custo Interno, Margem,
 *    Preço de Venda e Lucro Líquido — emitindo alerta visual quando houver prejuízo (`isBelowCost`).
 * 5. Validação rigorosa de telefone brasileiro (DDD ANATEL + 10 ou 11 dígitos), sem NENHUM fallback fictício.
 */

export const VALID_BRAZILIAN_DDDS = new Set<string>([
  // SP
  '11', '12', '13', '14', '15', '16', '17', '18', '19',
  // RJ / ES
  '21', '22', '24', '27', '28',
  // MG
  '31', '32', '33', '34', '35', '37', '38',
  // PR / SC
  '41', '42', '43', '44', '45', '46', '47', '48', '49',
  // RS
  '51', '53', '54', '55',
  // DF / GO / TO / MT / MS / AC / RO
  '61', '62', '63', '64', '65', '66', '67', '68', '69',
  // BA / SE
  '71', '73', '74', '75', '77', '79',
  // PE / AL / PB / RN / CE / PI
  '81', '82', '83', '84', '85', '86', '87', '88', '89',
  // PA / AM / RR / AP / MA
  '91', '92', '93', '94', '95', '96', '97', '98', '99',
]);

export const MAX_MONETARY_REAIS = 100_000_000;
export const MAX_DISCOUNT_PERCENT = 100;

export interface MonetaryValidationResult {
  valid: boolean;
  value: number;
  cents: number;
  error?: string;
}

/**
 * Faz o parse estrito de valores monetários ou numéricos (aceita vírgula BR ou ponto).
 * Rejeita NaN, Infinity, valores negativos ou acima do limite.
 */
export function parseStrictFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return 0;
    // Remove símbolos de moeda e espaços; normaliza separador BR se houver vírgula
    let normalized = trimmed.replace(/[R$\s]/g, '');
    if (normalized.includes(',') && normalized.includes('.')) {
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else if (normalized.includes(',')) {
      normalized = normalized.replace(',', '.');
    }
    if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
      return null;
    }
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Converte um valor em Reais para centavos inteiros com arredondamento seguro
 * (mitigando imprecisões IEEE 754 como 1.005 * 100 = 100.49999999999999).
 */
export function toCents(reais: number): number {
  if (!Number.isFinite(reais)) {
    throw new RangeError(`Valor monetário não finito: ${String(reais)}`);
  }
  return Math.round((reais + Number.EPSILON * Math.sign(reais)) * 100);
}

/**
 * Converte centavos inteiros de volta para Reais com exatamente 2 casas decimais.
 */
export function fromCents(cents: number): number {
  if (!Number.isFinite(cents)) {
    throw new RangeError(`Centavos não finitos: ${String(cents)}`);
  }
  return Math.round(cents) / 100;
}

/**
 * Valida entrada monetária (unitPrice, unitCost, freightCost) em Reais.
 */
export function validateMonetaryInput(
  raw: unknown,
  options: {
    label: string;
    min?: number;
    max?: number;
    allowZero?: boolean;
  }
): MonetaryValidationResult {
  const min = options.min ?? 0;
  const max = options.max ?? MAX_MONETARY_REAIS;
  const allowZero = options.allowZero ?? true;

  const parsed = parseStrictFiniteNumber(raw);
  if (parsed === null || !Number.isFinite(parsed)) {
    return {
      valid: false,
      value: 0,
      cents: 0,
      error: `${options.label} inválido ou não numérico.`,
    };
  }
  if (parsed < min) {
    return {
      valid: false,
      value: parsed,
      cents: 0,
      error: `${options.label} não pode ser negativo.`,
    };
  }
  if (!allowZero && parsed === 0) {
    return {
      valid: false,
      value: 0,
      cents: 0,
      error: `${options.label} deve ser maior que zero.`,
    };
  }
  if (parsed > max) {
    return {
      valid: false,
      value: parsed,
      cents: 0,
      error: `${options.label} excede o limite máximo permitido.`,
    };
  }

  const cents = toCents(parsed);
  return {
    valid: true,
    value: fromCents(cents),
    cents,
  };
}

export const MIN_LINE_QUANTITY = 0.001;
export const MAX_LINE_QUANTITY = 100_000;

/**
 * Arredonda quantidades fracionadas (ex.: 1,5 m; 2,25 L; 0,5 kg) eliminando
 * ruído de ponto flutuante IEEE 754 (ex.: 10 - 1.3 = 8.700000000000001 -> 8.7).
 */
export function roundQuantity(value: number, maxDecimals = 4): number {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, Math.max(0, Math.min(6, Math.floor(maxDecimals))));
  const rounded = Math.round((value + Number.EPSILON * Math.sign(value)) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Formata uma quantidade inteira ou fracionada no padrão brasileiro
 * (ex.: 30 -> "30", 1.5 -> "1,5", 2.25 -> "2,25").
 */
export function formatQuantityBr(value: number, maxDecimals = 3): string {
  const safe = roundQuantity(Number.isFinite(value) ? value : 0, maxDecimals);
  return safe.toLocaleString('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: Math.max(0, Math.min(4, maxDecimals)),
  });
}

/**
 * Valida quantidade positiva (inteira ou fracionada, ex.: 30, 1,5, 0,25) de uma linha de orçamento.
 */
export function validateLineQuantity(raw: unknown, label = 'Quantidade'): {
  valid: boolean;
  quantity: number;
  error?: string;
} {
  const parsed = parseStrictFiniteNumber(raw);
  if (parsed === null || !Number.isFinite(parsed)) {
    return { valid: false, quantity: 0, error: `${label} inválida ou não numérica.` };
  }
  if (parsed <= 0) {
    return { valid: false, quantity: parsed, error: `${label} deve ser maior que zero.` };
  }
  const rounded = roundQuantity(parsed, 4);
  if (rounded < MIN_LINE_QUANTITY) {
    return {
      valid: false,
      quantity: rounded,
      error: `${label} deve ser no mínimo ${formatQuantityBr(MIN_LINE_QUANTITY, 3)}.`,
    };
  }
  if (rounded > MAX_LINE_QUANTITY) {
    return {
      valid: false,
      quantity: rounded,
      error: `${label} excede o limite de 100.000 unidades.`,
    };
  }
  return { valid: true, quantity: rounded };
}

/**
 * Valida desconto percentual (0% a 100%, aceitando decimais finitos como 12.5%).
 */
export function validateDiscountPercent(raw: unknown): {
  valid: boolean;
  discountPercent: number;
  error?: string;
} {
  const parsed = parseStrictFiniteNumber(raw);
  if (parsed === null || !Number.isFinite(parsed)) {
    return {
      valid: false,
      discountPercent: 0,
      error: 'Desconto percentual inválido ou não numérico.',
    };
  }
  if (parsed < 0) {
    return {
      valid: false,
      discountPercent: parsed,
      error: 'Desconto não pode ser negativo.',
    };
  }
  if (parsed > MAX_DISCOUNT_PERCENT) {
    return {
      valid: false,
      discountPercent: parsed,
      error: `Desconto não pode exceder ${MAX_DISCOUNT_PERCENT}%.`,
    };
  }
  return {
    valid: true,
    discountPercent: Math.round(parsed * 100) / 100,
  };
}

/**
 * Gera um identificador único e estável para linha de orçamento (evita colisões por SKU).
 */
export function generateQuoteLineId(index?: number): string {
  const idxPart = typeof index === 'number' && index >= 0 ? `${index + 1}` : 'x';
  const randPart = Math.random().toString(36).slice(2, 8);
  return `line-${idxPart}-${Date.now().toString(36)}-${randPart}`;
}

/**
 * Garante um `lineId` determinístico para itens legados sem `lineId` gravado,
 * preservando sempre o SKU original sem mutação destrutiva.
 */
export function ensureQuoteLineId(
  existingLineId: unknown,
  index: number
): string {
  if (typeof existingLineId === 'string' && existingLineId.trim().length > 0) {
    return existingLineId.trim().slice(0, 80);
  }
  return `line-${index + 1}`;
}

export interface PricedQuoteLineInput {
  lineId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  unitCost?: number;
  madeToOrder?: boolean;
  itemType?: 'part' | 'service';
  brand?: string;
  serviceId?: string;
  catalogProductId?: string;
  catalogSku?: string;
}

export interface ComputedQuoteLineFinancials {
  lineId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  unitPrice: number;
  lineSubtotalCents: number;
  lineSubtotal: number;
  unitCostCents: number;
  unitCost: number;
  lineCostCents: number;
  lineCost: number;
  lineProfitBeforeDiscountCents: number;
  lineProfitBeforeDiscount: number;
  lineMarginBeforeDiscountPercent: number;
  isLineBelowCost: boolean;
  madeToOrder: boolean;
  itemType: 'part' | 'service';
  brand?: string;
  serviceId?: string;
}

export interface ProposalFinancialSummary {
  valid: boolean;
  errors: string[];
  lineErrors: Record<string, string[]>;
  lines: ComputedQuoteLineFinancials[];
  totalUnits: number;
  itemsSubtotalCents: number;
  itemsSubtotal: number;
  partsSubtotalCents: number;
  partsSubtotal: number;
  servicesSubtotalCents: number;
  servicesSubtotal: number;
  partsLineCount: number;
  servicesLineCount: number;
  discountPercent: number;
  discountAmountCents: number;
  discountAmount: number;
  netItemsCents: number;
  netItemsTotal: number;
  freightCents: number;
  freightCost: number;
  finalTotalCents: number;
  finalTotal: number;
  internalCostTotalCents: number;
  internalCostTotal: number;
  grossProfitCents: number;
  grossProfit: number;
  /** Margem efetiva sobre a receita líquida de peças: (lucro / receita líquida) * 100 */
  effectiveMarginPercent: number;
  /** Markup efetivo sobre o custo interno: (lucro / custo interno) * 100 */
  effectiveMarkupPercent: number | null;
  /** True quando há custo interno informado (> 0) e a receita líquida das peças fica abaixo do custo */
  isBelowCost: boolean;
  hasAnyLineBelowCost: boolean;
  hasAnyCostInformed: boolean;
  madeToOrderCount: number;
  physicalStockLineCount: number;
}

/**
 * Calcula todos os totais da proposta em centavos inteiros, indexando cada linha por `lineId`.
 * Valida preço unitário, custo interno, quantidade, desconto (0% a 100%) e frete (>= 0).
 */
export function calculateProposalFinancials(
  items: PricedQuoteLineInput[],
  discountPercentRaw: unknown = 0,
  freightCostRaw: unknown = 0
): ProposalFinancialSummary {
  const errors: string[] = [];
  const lineErrors: Record<string, string[]> = {};
  const lines: ComputedQuoteLineFinancials[] = [];

  if (!Array.isArray(items) || items.length === 0) {
    errors.push('A proposta deve conter pelo menos 1 item.');
  }

  const seenLineIds = new Set<string>();
  let totalUnits = 0;
  let itemsSubtotalCents = 0;
  let partsSubtotalCents = 0;
  let servicesSubtotalCents = 0;
  let partsLineCount = 0;
  let servicesLineCount = 0;
  let internalCostTotalCents = 0;
  let madeToOrderCount = 0;
  let physicalStockLineCount = 0;
  let hasAnyLineBelowCost = false;
  let hasAnyCostInformed = false;

  for (let idx = 0; idx < (items?.length || 0); idx++) {
    const rawItem = items[idx];
    const lineId = ensureQuoteLineId(rawItem?.lineId, idx);
    const currentLineErrors: string[] = [];

    if (seenLineIds.has(lineId)) {
      currentLineErrors.push(`Identificador de linha duplicado (${lineId}).`);
    }
    seenLineIds.add(lineId);

    const qtyCheck = validateLineQuantity(rawItem?.quantity, `Quantidade da linha #${idx + 1}`);
    if (!qtyCheck.valid && qtyCheck.error) {
      currentLineErrors.push(qtyCheck.error);
    }

    const priceCheck = validateMonetaryInput(rawItem?.unitPrice ?? 0, {
      label: `Preço unitário da linha #${idx + 1}`,
      min: 0,
    });
    if (!priceCheck.valid && priceCheck.error) {
      currentLineErrors.push(priceCheck.error);
    }

    const costCheck = validateMonetaryInput(rawItem?.unitCost ?? 0, {
      label: `Custo interno da linha #${idx + 1}`,
      min: 0,
    });
    if (!costCheck.valid && costCheck.error) {
      currentLineErrors.push(costCheck.error);
    }

    if (currentLineErrors.length > 0) {
      lineErrors[lineId] = currentLineErrors;
      errors.push(...currentLineErrors);
    }

    const safeQty = qtyCheck.valid ? qtyCheck.quantity : 0;
    const unitPriceCents = priceCheck.valid ? priceCheck.cents : 0;
    const unitCostCents = costCheck.valid ? costCheck.cents : 0;
    const lineSubtotalCents = Math.round(unitPriceCents * safeQty);
    const lineCostCents = Math.round(unitCostCents * safeQty);
    const lineProfitBeforeDiscountCents = lineSubtotalCents - lineCostCents;
    const lineMarginBeforeDiscountPercent =
      lineSubtotalCents > 0
        ? Math.round((lineProfitBeforeDiscountCents / lineSubtotalCents) * 10000) / 100
        : unitCostCents > 0
          ? -100
          : 0;
    const isLineBelowCost = lineCostCents > 0 && lineSubtotalCents < lineCostCents;

    if (lineCostCents > 0) hasAnyCostInformed = true;
    if (isLineBelowCost) hasAnyLineBelowCost = true;

    const itemType: 'part' | 'service' =
      rawItem?.itemType === 'service' ? 'service' : 'part';
    const madeToOrder = itemType === 'service' ? true : Boolean(rawItem?.madeToOrder);
    if (madeToOrder) {
      madeToOrderCount += 1;
    } else {
      physicalStockLineCount += 1;
    }

    if (itemType === 'service') {
      servicesSubtotalCents += lineSubtotalCents;
      servicesLineCount += 1;
    } else {
      partsSubtotalCents += lineSubtotalCents;
      partsLineCount += 1;
    }

    totalUnits = roundQuantity(totalUnits + safeQty, 4);
    itemsSubtotalCents += lineSubtotalCents;
    internalCostTotalCents += lineCostCents;

    lines.push({
      lineId,
      sku: String(rawItem?.sku || `PECA-${idx + 1}`).trim(),
      name: String(rawItem?.name || `Peça #${idx + 1}`).trim(),
      quantity: safeQty,
      unitPriceCents,
      unitPrice: fromCents(unitPriceCents),
      lineSubtotalCents,
      lineSubtotal: fromCents(lineSubtotalCents),
      unitCostCents,
      unitCost: fromCents(unitCostCents),
      lineCostCents,
      lineCost: fromCents(lineCostCents),
      lineProfitBeforeDiscountCents,
      lineProfitBeforeDiscount: fromCents(lineProfitBeforeDiscountCents),
      lineMarginBeforeDiscountPercent,
      isLineBelowCost,
      madeToOrder,
      itemType,
      ...(typeof rawItem?.brand === 'string' && rawItem.brand.trim()
        ? { brand: rawItem.brand.trim().slice(0, 60) }
        : {}),
      ...(typeof rawItem?.serviceId === 'string' && rawItem.serviceId.trim()
        ? { serviceId: rawItem.serviceId.trim().slice(0, 128) }
        : {}),
    });
  }

  const discountCheck = validateDiscountPercent(discountPercentRaw);
  if (!discountCheck.valid && discountCheck.error) {
    errors.push(discountCheck.error);
  }

  const freightCheck = validateMonetaryInput(freightCostRaw ?? 0, {
    label: 'Frete',
    min: 0,
  });
  if (!freightCheck.valid && freightCheck.error) {
    errors.push(freightCheck.error);
  }

  const safeDiscountPercent = discountCheck.valid ? discountCheck.discountPercent : 0;
  // Cálculo exato em centavos: arredonda o valor do desconto sobre o subtotal das peças
  const discountAmountCents = Math.round(
    (itemsSubtotalCents * safeDiscountPercent) / 100
  );
  const netItemsCents = Math.max(0, itemsSubtotalCents - discountAmountCents);
  const freightCents = freightCheck.valid ? freightCheck.cents : 0;
  const finalTotalCents = netItemsCents + freightCents;

  // Lucro bruto das peças = receita líquida das peças (após desconto) - custo interno total
  const grossProfitCents = netItemsCents - internalCostTotalCents;
  const effectiveMarginPercent =
    netItemsCents > 0
      ? Math.round((grossProfitCents / netItemsCents) * 10000) / 100
      : internalCostTotalCents > 0
        ? -100
        : 0;
  const effectiveMarkupPercent =
    internalCostTotalCents > 0
      ? Math.round((grossProfitCents / internalCostTotalCents) * 10000) / 100
      : null;

  const isBelowCost =
    internalCostTotalCents > 0 && netItemsCents < internalCostTotalCents;

  return {
    valid: errors.length === 0,
    errors,
    lineErrors,
    lines,
    totalUnits,
    itemsSubtotalCents,
    itemsSubtotal: fromCents(itemsSubtotalCents),
    partsSubtotalCents,
    partsSubtotal: fromCents(partsSubtotalCents),
    servicesSubtotalCents,
    servicesSubtotal: fromCents(servicesSubtotalCents),
    partsLineCount,
    servicesLineCount,
    discountPercent: safeDiscountPercent,
    discountAmountCents,
    discountAmount: fromCents(discountAmountCents),
    netItemsCents,
    netItemsTotal: fromCents(netItemsCents),
    freightCents,
    freightCost: fromCents(freightCents),
    finalTotalCents,
    finalTotal: fromCents(finalTotalCents),
    internalCostTotalCents,
    internalCostTotal: fromCents(internalCostTotalCents),
    grossProfitCents,
    grossProfit: fromCents(grossProfitCents),
    effectiveMarginPercent,
    effectiveMarkupPercent,
    isBelowCost,
    hasAnyLineBelowCost,
    hasAnyCostInformed,
    madeToOrderCount,
    physicalStockLineCount,
  };
}

// =============================================================================
// VALIDAÇÃO ESTRITA DE TELEFONE BRASILEIRO E WHATSAPP (ZERO FALLBACK FICTÍCIO)
// =============================================================================

export interface BrazilianPhoneValidationResult {
  valid: boolean;
  /** Formato E.164 somente dígitos com DDI 55 (ex: 5511987654321), ou null se inválido */
  e164Digits: string | null;
  /** Número nacional sem DDI 55 (10 ou 11 dígitos), ou null se inválido */
  nationalDigits: string | null;
  /** Exibição formatada para operador (ex: (11) 98765-4321), ou null se inválido */
  formattedDisplay: string | null;
  /** Tipo de linha brasileira detectada */
  lineType: 'mobile' | 'landline' | null;
  errorMessage?: string;
}

/**
 * Valida estritamente um número de telefone/WhatsApp brasileiro.
 * Aceita 10 dígitos (DDD + fixo iniciando em 2-5) ou 11 dígitos (DDD + 9 + 8 dígitos),
 * com ou sem prefixo internacional 55.
 * NUNCA inventa número fictício quando vazio ou inválido.
 */
export function validateBrazilianWhatsAppPhone(
  rawPhone: unknown
): BrazilianPhoneValidationResult {
  const rawStr = typeof rawPhone === 'string' ? rawPhone.trim() : String(rawPhone ?? '').trim();
  const digitsOnly = rawStr.replace(/\D/g, '');

  if (!digitsOnly) {
    return {
      valid: false,
      e164Digits: null,
      nationalDigits: null,
      formattedDisplay: null,
      lineType: null,
      errorMessage: 'Telefone/WhatsApp não informado para este cliente.',
    };
  }

  let national = digitsOnly;
  // Remove 0 inicial comum em discagem interurbana (ex: 011987654321 -> 11987654321)
  if ((national.length === 11 || national.length === 12) && national.startsWith('0')) {
    national = national.slice(1);
  }
  // Remove DDI 55 quando informado com 12 ou 13 dígitos
  if ((national.length === 12 || national.length === 13) && national.startsWith('55')) {
    national = national.slice(2);
  }

  if (national.length !== 10 && national.length !== 11) {
    return {
      valid: false,
      e164Digits: null,
      nationalDigits: null,
      formattedDisplay: null,
      lineType: null,
      errorMessage: `Telefone brasileiro inválido (${digitsOnly.length} dígitos). Informe DDD + 8 ou 9 dígitos.`,
    };
  }

  // Rejeita sequências obviamente inválidas com todos os dígitos iguais (ex: 11999999999, 00000000000)
  if (/^(\d)\1+$/.test(national)) {
    return {
      valid: false,
      e164Digits: null,
      nationalDigits: null,
      formattedDisplay: null,
      lineType: null,
      errorMessage: 'Número de telefone inválido (sequência repetida).',
    };
  }

  const ddd = national.slice(0, 2);
  const subscriber = national.slice(2);

  if (!VALID_BRAZILIAN_DDDS.has(ddd)) {
    return {
      valid: false,
      e164Digits: null,
      nationalDigits: null,
      formattedDisplay: null,
      lineType: null,
      errorMessage: `DDD brasileiro "${ddd}" inválido.`,
    };
  }

  // Rejeita assinante com todos os dígitos repetidos (ex: 999999999 ou 00000000)
  if (/^(\d)\1+$/.test(subscriber)) {
    return {
      valid: false,
      e164Digits: null,
      nationalDigits: null,
      formattedDisplay: null,
      lineType: null,
      errorMessage: 'Número de telefone inválido (assinante fictício ou repetido).',
    };
  }

  if (national.length === 11) {
    if (!subscriber.startsWith('9')) {
      return {
        valid: false,
        e164Digits: null,
        nationalDigits: null,
        formattedDisplay: null,
        lineType: null,
        errorMessage: 'Celular brasileiro de 11 dígitos deve iniciar com o dígito 9 após o DDD.',
      };
    }
    const formatted = `(${ddd}) ${subscriber.slice(0, 5)}-${subscriber.slice(5)}`;
    return {
      valid: true,
      e164Digits: `55${national}`,
      nationalDigits: national,
      formattedDisplay: formatted,
      lineType: 'mobile',
    };
  }

  // 10 dígitos: telefone fixo brasileiro inicia com 2, 3, 4 ou 5
  const firstSubscriberDigit = subscriber[0];
  if (!['2', '3', '4', '5'].includes(firstSubscriberDigit)) {
    return {
      valid: false,
      e164Digits: null,
      nationalDigits: null,
      formattedDisplay: null,
      lineType: null,
      errorMessage:
        'Telefone de 10 dígitos deve ser fixo válido (iniciar em 2-5) ou celular com dígito 9.',
    };
  }

  const formatted = `(${ddd}) ${subscriber.slice(0, 4)}-${subscriber.slice(4)}`;
  return {
    valid: true,
    e164Digits: `55${national}`,
    nationalDigits: national,
    formattedDisplay: formatted,
    lineType: 'landline',
  };
}

export interface ValidatedWhatsAppLinkResult {
  ok: boolean;
  url: string | null;
  e164Digits: string | null;
  formattedDisplay: string | null;
  errorMessage?: string;
}

/**
 * Gera link oficial `https://wa.me/{e164}?text=...` SOMENTE para telefones brasileiros válidos.
 * Nunca produz link para número fictício.
 */
export function buildValidatedWhatsAppLink(
  rawPhone: unknown,
  message: string
): ValidatedWhatsAppLinkResult {
  const phoneCheck = validateBrazilianWhatsAppPhone(rawPhone);
  if (!phoneCheck.valid || !phoneCheck.e164Digits) {
    return {
      ok: false,
      url: null,
      e164Digits: null,
      formattedDisplay: null,
      errorMessage: phoneCheck.errorMessage || 'Número de WhatsApp inválido.',
    };
  }

  return {
    ok: true,
    url: `https://wa.me/${phoneCheck.e164Digits}?text=${encodeURIComponent(message)}`,
    e164Digits: phoneCheck.e164Digits,
    formattedDisplay: phoneCheck.formattedDisplay,
  };
}

// =============================================================================
// RESUMO COMERCIAL ESTRUTURADO PÓS-SALVAMENTO
// =============================================================================

export interface CommercialProposalSummaryView {
  proposalVersionNumber: number;
  savedAt: string;
  statusLabel: string;
  finalTotal: number;
  itemsSubtotal: number;
  discountPercent: number;
  discountAmount: number;
  freightCost: number;
  paymentTerms: string;
  deliveryLeadTime: string;
  internalCostTotal: number;
  grossProfit: number;
  effectiveMarginPercent: number;
  isBelowCost: boolean;
  items: Array<{
    lineId: string;
    sku: string;
    name: string;
    quantity: number;
    unitPrice: number;
    lineSubtotal: number;
    madeToOrder: boolean;
  }>;
  nextRequiredAction: string;
  whatsappReady: boolean;
  whatsappError?: string;
}

export function buildCommercialProposalSummary(params: {
  proposalVersionNumber: number;
  savedAt: string;
  canonicalStatus: string;
  statusLabel: string;
  financials: ProposalFinancialSummary;
  paymentTerms: string;
  deliveryLeadTime: string;
  customerPhone: string;
  whatsappOpenedLocally?: boolean;
}): CommercialProposalSummaryView {
  const phoneCheck = validateBrazilianWhatsAppPhone(params.customerPhone);

  let nextRequiredAction: string;
  if (params.canonicalStatus === 'proposta_enviada_confirmada') {
    nextRequiredAction =
      'Envio confirmado pelo operador. Aguarde retorno do cliente ou registre a conclusão da venda após aprovação.';
  } else if (params.canonicalStatus === 'venda_concluida') {
    nextRequiredAction =
      'Venda concluída. Proposta mantida para consulta comercial e histórico.';
  } else if (!phoneCheck.valid) {
    nextRequiredAction =
      'Telefone do cliente inválido ou ausente: copie a proposta para enviar por outro canal ou corrija o WhatsApp antes de confirmar o envio.';
  } else if (params.whatsappOpenedLocally) {
    nextRequiredAction =
      'WhatsApp aberto. Após concluir o disparo da mensagem ao cliente, clique em "Confirmar envio realizado" para registrar o envio oficial.';
  } else {
    nextRequiredAction =
      'Revise os valores abaixo, abra o WhatsApp (ou copie a proposta) para enviar ao cliente e clique em "Confirmar envio realizado" após o envio efetivo.';
  }

  return {
    proposalVersionNumber: params.proposalVersionNumber,
    savedAt: params.savedAt,
    statusLabel: params.statusLabel,
    finalTotal: params.financials.finalTotal,
    itemsSubtotal: params.financials.itemsSubtotal,
    discountPercent: params.financials.discountPercent,
    discountAmount: params.financials.discountAmount,
    freightCost: params.financials.freightCost,
    paymentTerms: params.paymentTerms.trim() || 'À combinar',
    deliveryLeadTime: params.deliveryLeadTime.trim() || 'A confirmar',
    internalCostTotal: params.financials.internalCostTotal,
    grossProfit: params.financials.grossProfit,
    effectiveMarginPercent: params.financials.effectiveMarginPercent,
    isBelowCost: params.financials.isBelowCost,
    items: params.financials.lines.map((l) => ({
      lineId: l.lineId,
      sku: l.sku,
      name: l.name,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      lineSubtotal: l.lineSubtotal,
      madeToOrder: l.madeToOrder,
    })),
    nextRequiredAction,
    whatsappReady: phoneCheck.valid,
    ...(phoneCheck.valid ? {} : { whatsappError: phoneCheck.errorMessage }),
  };
}
