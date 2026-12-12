import {
  MIN_LINE_QUANTITY,
  MAX_LINE_QUANTITY,
  roundQuantity,
} from './pricingAndWhatsApp';

/**
 * Remove caracteres inválidos mantendo apenas dígitos e separadores decimais (, ou .).
 * Permite apenas um separador decimal (ou ponto de milhar seguido de vírgula).
 */
export function sanitizeDecimalInputDraft(raw: string): string {
  const cleaned = String(raw ?? '').replace(/[^0-9.,]/g, '');
  if (!cleaned) return '';

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  // Formato BR com milhar + vírgula (ex.: 1.250,50)
  if (hasComma && hasDot) {
    const firstComma = cleaned.indexOf(',');
    const intPart = cleaned.slice(0, firstComma).replace(/,/g, '');
    const decPart = cleaned.slice(firstComma + 1).replace(/[.,]/g, '');
    return `${intPart},${decPart}`;
  }

  // Apenas um separador permitido
  const sep = hasComma ? ',' : hasDot ? '.' : '';
  if (!sep) return cleaned;
  const firstIdx = cleaned.indexOf(sep);
  const intPart = cleaned.slice(0, firstIdx);
  const decPart = cleaned.slice(firstIdx + 1).replace(/[.,]/g, '');
  return `${intPart}${sep}${decPart}`;
}

/**
 * Faz parse tolerante de números digitados em padrão brasileiro ou internacional:
 * - "30" -> 30
 * - "1,5" -> 1.5
 * - "1.5" -> 1.5
 * - "1.250,90" -> 1250.9
 * - "0,25" -> 0.25
 * - "" ou "," ou "." -> null
 */
export function parseBrazilianDecimalInput(raw: string): number | null {
  const trimmed = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!trimmed) return null;

  let normalized = trimmed;
  if (trimmed.includes(',') && trimmed.includes('.')) {
    const lastComma = trimmed.lastIndexOf(',');
    const lastDot = trimmed.lastIndexOf('.');
    if (lastComma > lastDot) {
      // Ex.: 1.250,50 -> 1250.50
      normalized = trimmed.replace(/\./g, '').replace(',', '.');
    } else {
      // Ex.: 1,250.50 -> 1250.50
      normalized = trimmed.replace(/,/g, '');
    }
  } else if (trimmed.includes(',')) {
    normalized = trimmed.replace(',', '.');
  }

  if (normalized === '.' || normalized === '-' || normalized === '+') {
    return null;
  }
  if (!/^\d*(?:\.\d*)?$/.test(normalized)) {
    return null;
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Normaliza quantidade positiva (aceitando decimais como 0,5 / 1,5 / 2,25 ou inteiros como 30 / 100).
 */
export function parseFlexibleQuantity(
  raw: unknown,
  fallback = 1
): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < MIN_LINE_QUANTITY) return fallback;
    return Math.min(MAX_LINE_QUANTITY, roundQuantity(raw, 4));
  }
  const parsed = parseBrazilianDecimalInput(String(raw ?? ''));
  if (parsed === null || parsed < MIN_LINE_QUANTITY) return fallback;
  return Math.min(MAX_LINE_QUANTITY, roundQuantity(parsed, 4));
}

/**
 * Formata valor decimal para edição em input (usa vírgula no padrão BR, sem separador de milhar
 * para não atrapalhar digitação/seleção).
 */
export function formatDecimalForEdit(
  value: number | null | undefined,
  options?: {
    fixedDecimals?: number;
    maxDecimals?: number;
    blankWhenZero?: boolean;
  }
): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  if (options?.blankWhenZero && num === 0) return '';
  if (typeof options?.fixedDecimals === 'number') {
    return num.toFixed(options.fixedDecimals).replace('.', ',');
  }
  const maxDecimals = options?.maxDecimals ?? 4;
  const rounded = roundQuantity(num, maxDecimals);
  return String(rounded).replace('.', ',');
}

/**
 * Formata quantidade para PDF (mantém zero à esquerda para inteiros 1..9 como "02",
 * e usa vírgula brasileira para frações como "1,5" ou "0,25").
 */
export function formatPdfQuantity(qty: number): string {
  const safe = Number.isFinite(qty) && qty > 0 ? roundQuantity(qty, 4) : 1;
  if (Number.isInteger(safe)) {
    return String(safe).padStart(2, '0');
  }
  return String(safe).replace('.', ',');
}
