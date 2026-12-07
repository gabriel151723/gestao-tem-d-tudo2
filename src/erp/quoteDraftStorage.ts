import type { OrderItem } from './erpLogic';
import type { NfeStatus } from './serviceCatalog';
import type { OperationNatureType } from './auxiliaryRegistrations';

export const QUOTE_PRICING_DRAFT_STORAGE_PREFIX =
  'temdetudo_quote_pricing_draft_v1:';
export const QUOTE_PRICING_DRAFT_EVENT = 'temdetudo:quote-draft-changed';

export interface QuotePricingDraftPayload {
  schemaVersion: 1;
  canonicalId: string;
  baseVersion: number;
  savedAtIso: string;
  editableItems: OrderItem[];
  priceInputsByLine: Record<string, string>;
  costInputsByLine: Record<string, string>;
  qtyInputsByLine: Record<string, string>;
  discountInput: string;
  freightInput: string;
  paymentTerms: string;
  isCustomPaymentTerms: boolean;
  deliveryLeadTime: string;
  sellerNote: string;
  vehicleModel: string;
  vehicleEngine: string;
  vehicleYear: string;
  licensePlate: string;
  chassis: string;
  customerName?: string;
  customerPhone?: string;
  customerDocument: string;
  customerContact: string;
  customerAddress: string;
  customerNeighborhood: string;
  customerZipCode: string;
  customerCityState: string;
  sellerName: string;
  isCustomSellerInput: boolean;
  validityDate: string;
  invoicePaymentType: string;
  paymentInstallments: number;
  paymentCardBrand: string;
  isCustomCardBrand: boolean;
  invoiceDescription: string;
  nfeNumber: string;
  nfeStatus: NfeStatus;
  operationNatureId: string;
  operationNatureDescription: string;
  operationCfop: string;
  operationNatureType?: OperationNatureType;
}

export interface MinimalStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): MinimalStorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function dispatchDraftChangedEvent(canonicalId: string): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent(QUOTE_PRICING_DRAFT_EVENT, {
          detail: { canonicalId },
        })
      );
    }
  } catch {
    // Ambiente sem DOM (ex.: testes Node)
  }
}

export function getQuotePricingDraftKey(canonicalId: string): string {
  return `${QUOTE_PRICING_DRAFT_STORAGE_PREFIX}${String(canonicalId || '').trim()}`;
}

export function saveQuotePricingDraft(
  canonicalId: string,
  draft: Omit<QuotePricingDraftPayload, 'schemaVersion' | 'canonicalId' | 'savedAtIso'> & {
    savedAtIso?: string;
  },
  storage: MinimalStorageLike | null = getDefaultStorage()
): QuotePricingDraftPayload | null {
  const cleanId = String(canonicalId || '').trim();
  if (!cleanId || !storage) return null;

  const payload: QuotePricingDraftPayload = {
    ...draft,
    schemaVersion: 1,
    canonicalId: cleanId,
    savedAtIso: draft.savedAtIso || new Date().toISOString(),
  };

  try {
    storage.setItem(getQuotePricingDraftKey(cleanId), JSON.stringify(payload));
    dispatchDraftChangedEvent(cleanId);
    return payload;
  } catch {
    return null;
  }
}

export function loadQuotePricingDraft(
  canonicalId: string,
  storage: MinimalStorageLike | null = getDefaultStorage()
): QuotePricingDraftPayload | null {
  const cleanId = String(canonicalId || '').trim();
  if (!cleanId || !storage) return null;

  try {
    const raw = storage.getItem(getQuotePricingDraftKey(cleanId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<QuotePricingDraftPayload>;
    if (
      !parsed ||
      parsed.schemaVersion !== 1 ||
      parsed.canonicalId !== cleanId ||
      !Array.isArray(parsed.editableItems)
    ) {
      return null;
    }
    return parsed as QuotePricingDraftPayload;
  } catch {
    return null;
  }
}

export function clearQuotePricingDraft(
  canonicalId: string,
  storage: MinimalStorageLike | null = getDefaultStorage()
): void {
  const cleanId = String(canonicalId || '').trim();
  if (!cleanId || !storage) return;
  try {
    storage.removeItem(getQuotePricingDraftKey(cleanId));
    dispatchDraftChangedEvent(cleanId);
  } catch {
    // Ignora falha de acesso ao storage
  }
}

export function hasQuotePricingDraft(
  canonicalId: string,
  storage: MinimalStorageLike | null = getDefaultStorage()
): boolean {
  return loadQuotePricingDraft(canonicalId, storage) !== null;
}

export function getQuotePricingDraftTimestamp(
  canonicalId: string,
  storage: MinimalStorageLike | null = getDefaultStorage()
): string | null {
  const draft = loadQuotePricingDraft(canonicalId, storage);
  return draft?.savedAtIso ?? null;
}

export function formatDraftSavedTimePtBr(isoString: string | null): string {
  if (!isoString) return '';
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}
