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

export const QUOTE_PRICING_DRAFT_EXPORT_FORMAT =
  'temdetudo-quote-draft-backup-v1';

export interface QuotePricingDraftExportEnvelope {
  format: typeof QUOTE_PRICING_DRAFT_EXPORT_FORMAT;
  exportedAtIso: string;
  protocol?: string;
  customerName?: string;
  draft: QuotePricingDraftPayload;
}

export type QuotePricingDraftImportResult =
  | {
      ok: true;
      draft: QuotePricingDraftPayload;
      sourceCanonicalId: string;
      crossQuoteRemapped: boolean;
      protocol?: string;
      customerName?: string;
      exportedAtIso?: string;
    }
  | {
      ok: false;
      error: string;
    };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeStringRecord(value: unknown): Record<string, string> {
  if (!isPlainRecord(value)) return {};
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string') {
      result[k] = v;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      result[k] = String(v);
    }
  }
  return result;
}

export function serializeQuotePricingDraftExport(
  draft: QuotePricingDraftPayload,
  metadata?: { protocol?: string; customerName?: string }
): string {
  const envelope: QuotePricingDraftExportEnvelope = {
    format: QUOTE_PRICING_DRAFT_EXPORT_FORMAT,
    exportedAtIso: new Date().toISOString(),
    ...(metadata?.protocol ? { protocol: metadata.protocol.trim() } : {}),
    ...(metadata?.customerName
      ? { customerName: metadata.customerName.trim() }
      : {}),
    draft: {
      ...draft,
      schemaVersion: 1,
      canonicalId: String(draft.canonicalId || '').trim(),
      savedAtIso: draft.savedAtIso || new Date().toISOString(),
    },
  };
  return JSON.stringify(envelope, null, 2);
}

export function parseQuotePricingDraftImport(
  rawJson: string,
  expectedCanonicalId?: string
): QuotePricingDraftImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(rawJson || ''));
  } catch {
    return {
      ok: false,
      error:
        'Arquivo JSON inválido. Selecione o backup de rascunho (.json) gerado pelo sistema.',
    };
  }

  if (!isPlainRecord(parsed)) {
    return {
      ok: false,
      error: 'Estrutura de arquivo de rascunho não reconhecida.',
    };
  }

  let candidateDraft: unknown = parsed;
  let protocol: string | undefined;
  let customerName: string | undefined;
  let exportedAtIso: string | undefined;

  if (parsed.format === QUOTE_PRICING_DRAFT_EXPORT_FORMAT) {
    candidateDraft = parsed.draft;
    protocol =
      typeof parsed.protocol === 'string' ? parsed.protocol.trim() : undefined;
    customerName =
      typeof parsed.customerName === 'string'
        ? parsed.customerName.trim()
        : undefined;
    exportedAtIso =
      typeof parsed.exportedAtIso === 'string'
        ? parsed.exportedAtIso
        : undefined;
  }

  if (!isPlainRecord(candidateDraft)) {
    return {
      ok: false,
      error: 'O arquivo não contém os dados do rascunho da cotação.',
    };
  }

  const rawItems = candidateDraft.editableItems;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return {
      ok: false,
      error: 'O rascunho importado não possui itens válidos.',
    };
  }

  const cleanItems: OrderItem[] = [];
  for (let idx = 0; idx < rawItems.length; idx++) {
    const rawItem = rawItems[idx];
    if (!isPlainRecord(rawItem)) {
      return {
        ok: false,
        error: `Item #${idx + 1} do rascunho está corrompido.`,
      };
    }
    const name = typeof rawItem.name === 'string' ? rawItem.name.trim() : '';
    if (!name) {
      return {
        ok: false,
        error: `Item #${idx + 1} do rascunho está sem descrição/nome.`,
      };
    }
    const qtyNum = Number(rawItem.quantity);
    const priceNum = Number(rawItem.unitPrice ?? 0);
    const costNum =
      rawItem.unitCost !== undefined ? Number(rawItem.unitCost) : undefined;
    cleanItems.push({
      lineId:
        typeof rawItem.lineId === 'string' && rawItem.lineId.trim()
          ? rawItem.lineId.trim()
          : `line-${idx + 1}`,
      sku:
        typeof rawItem.sku === 'string' && rawItem.sku.trim()
          ? rawItem.sku.trim()
          : `ITEM-${idx + 1}`,
      name,
      ...(typeof rawItem.description === 'string' && rawItem.description.trim()
        ? { description: rawItem.description.trim() }
        : {}),
      quantity: Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1,
      unitPrice: Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : 0,
      ...(costNum !== undefined && Number.isFinite(costNum) && costNum > 0
        ? { unitCost: costNum }
        : {}),
      ...(rawItem.madeToOrder ? { madeToOrder: true } : {}),
      ...(rawItem.itemType === 'service'
        ? { itemType: 'service' as const }
        : rawItem.itemType === 'part'
          ? { itemType: 'part' as const }
          : {}),
      ...(typeof rawItem.brand === 'string' && rawItem.brand.trim()
        ? { brand: rawItem.brand.trim() }
        : {}),
      ...(typeof rawItem.serviceId === 'string' && rawItem.serviceId.trim()
        ? { serviceId: rawItem.serviceId.trim() }
        : {}),
      ...(typeof rawItem.catalogProductId === 'string' &&
      rawItem.catalogProductId.trim()
        ? { catalogProductId: rawItem.catalogProductId.trim() }
        : {}),
      ...(typeof rawItem.catalogSku === 'string' && rawItem.catalogSku.trim()
        ? { catalogSku: rawItem.catalogSku.trim() }
        : {}),
    });
  }

  const sourceCanonicalId =
    typeof candidateDraft.canonicalId === 'string'
      ? candidateDraft.canonicalId.trim()
      : '';
  const cleanExpected = expectedCanonicalId?.trim() || '';
  const targetCanonicalId = cleanExpected || sourceCanonicalId;
  if (!targetCanonicalId) {
    return {
      ok: false,
      error: 'Não foi possível identificar o código do orçamento no rascunho.',
    };
  }

  const crossQuoteRemapped = Boolean(
    cleanExpected && sourceCanonicalId && cleanExpected !== sourceCanonicalId
  );

  const rawNfeStatus = candidateDraft.nfeStatus;
  const nfeStatus: NfeStatus =
    rawNfeStatus === 'emitida' || rawNfeStatus === 'solicitada'
      ? rawNfeStatus
      : 'nao_emitida';

  const rawOpType = candidateDraft.operationNatureType;
  const operationNatureType: OperationNatureType | undefined =
    rawOpType === 'peca' || rawOpType === 'servico' || rawOpType === 'ambos'
      ? rawOpType
      : undefined;

  const baseVersionRaw = Number(candidateDraft.baseVersion ?? 1);
  const installmentsRaw = Number(candidateDraft.paymentInstallments ?? 1);

  const normalizedDraft: QuotePricingDraftPayload = {
    schemaVersion: 1,
    canonicalId: targetCanonicalId,
    baseVersion:
      Number.isFinite(baseVersionRaw) && baseVersionRaw >= 1
        ? Math.floor(baseVersionRaw)
        : 1,
    savedAtIso:
      typeof candidateDraft.savedAtIso === 'string' && candidateDraft.savedAtIso
        ? candidateDraft.savedAtIso
        : new Date().toISOString(),
    editableItems: cleanItems,
    priceInputsByLine: sanitizeStringRecord(candidateDraft.priceInputsByLine),
    costInputsByLine: sanitizeStringRecord(candidateDraft.costInputsByLine),
    qtyInputsByLine: sanitizeStringRecord(candidateDraft.qtyInputsByLine),
    discountInput:
      typeof candidateDraft.discountInput === 'string'
        ? candidateDraft.discountInput
        : String(candidateDraft.discountInput ?? ''),
    freightInput:
      typeof candidateDraft.freightInput === 'string'
        ? candidateDraft.freightInput
        : String(candidateDraft.freightInput ?? ''),
    paymentTerms:
      typeof candidateDraft.paymentTerms === 'string' &&
      candidateDraft.paymentTerms.trim()
        ? candidateDraft.paymentTerms
        : 'PIX À VISTA',
    isCustomPaymentTerms: Boolean(candidateDraft.isCustomPaymentTerms),
    deliveryLeadTime:
      typeof candidateDraft.deliveryLeadTime === 'string' &&
      candidateDraft.deliveryLeadTime.trim()
        ? candidateDraft.deliveryLeadTime
        : 'Pronta entrega — Envio imediato após confirmação',
    sellerNote:
      typeof candidateDraft.sellerNote === 'string'
        ? candidateDraft.sellerNote
        : '',
    vehicleModel:
      typeof candidateDraft.vehicleModel === 'string'
        ? candidateDraft.vehicleModel
        : '',
    vehicleEngine:
      typeof candidateDraft.vehicleEngine === 'string'
        ? candidateDraft.vehicleEngine
        : '',
    vehicleYear:
      typeof candidateDraft.vehicleYear === 'string'
        ? candidateDraft.vehicleYear
        : '',
    licensePlate:
      typeof candidateDraft.licensePlate === 'string'
        ? candidateDraft.licensePlate
        : '',
    chassis:
      typeof candidateDraft.chassis === 'string' ? candidateDraft.chassis : '',
    ...(typeof candidateDraft.customerName === 'string'
      ? { customerName: candidateDraft.customerName }
      : {}),
    ...(typeof candidateDraft.customerPhone === 'string'
      ? { customerPhone: candidateDraft.customerPhone }
      : {}),
    customerDocument:
      typeof candidateDraft.customerDocument === 'string'
        ? candidateDraft.customerDocument
        : '',
    customerContact:
      typeof candidateDraft.customerContact === 'string'
        ? candidateDraft.customerContact
        : '',
    customerAddress:
      typeof candidateDraft.customerAddress === 'string'
        ? candidateDraft.customerAddress
        : '',
    customerNeighborhood:
      typeof candidateDraft.customerNeighborhood === 'string'
        ? candidateDraft.customerNeighborhood
        : '',
    customerZipCode:
      typeof candidateDraft.customerZipCode === 'string'
        ? candidateDraft.customerZipCode
        : '',
    customerCityState:
      typeof candidateDraft.customerCityState === 'string'
        ? candidateDraft.customerCityState
        : '',
    sellerName:
      typeof candidateDraft.sellerName === 'string'
        ? candidateDraft.sellerName
        : '',
    isCustomSellerInput: Boolean(candidateDraft.isCustomSellerInput),
    validityDate:
      typeof candidateDraft.validityDate === 'string'
        ? candidateDraft.validityDate
        : '',
    invoicePaymentType:
      typeof candidateDraft.invoicePaymentType === 'string'
        ? candidateDraft.invoicePaymentType
        : '',
    paymentInstallments:
      Number.isFinite(installmentsRaw) && installmentsRaw >= 1
        ? Math.floor(installmentsRaw)
        : 1,
    paymentCardBrand:
      typeof candidateDraft.paymentCardBrand === 'string'
        ? candidateDraft.paymentCardBrand
        : '',
    isCustomCardBrand: Boolean(candidateDraft.isCustomCardBrand),
    invoiceDescription:
      typeof candidateDraft.invoiceDescription === 'string'
        ? candidateDraft.invoiceDescription
        : '',
    nfeNumber:
      typeof candidateDraft.nfeNumber === 'string'
        ? candidateDraft.nfeNumber
        : '',
    nfeStatus,
    operationNatureId:
      typeof candidateDraft.operationNatureId === 'string'
        ? candidateDraft.operationNatureId
        : '',
    operationNatureDescription:
      typeof candidateDraft.operationNatureDescription === 'string'
        ? candidateDraft.operationNatureDescription
        : '',
    operationCfop:
      typeof candidateDraft.operationCfop === 'string'
        ? candidateDraft.operationCfop
        : '',
    ...(operationNatureType ? { operationNatureType } : {}),
  };

  return {
    ok: true,
    draft: normalizedDraft,
    sourceCanonicalId: sourceCanonicalId || targetCanonicalId,
    crossQuoteRemapped,
    ...(protocol ? { protocol } : {}),
    ...(customerName ? { customerName } : {}),
    ...(exportedAtIso ? { exportedAtIso } : {}),
  };
}

export function buildQuoteDraftExportFilename(
  canonicalId: string,
  protocol?: string
): string {
  const token = String(protocol || canonicalId || 'orcamento')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();
  const now = new Date();
  const dateTag = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return `rascunho-${token || 'COTACAO'}-${dateTag}.json`;
}

export function downloadQuotePricingDraftJson(
  draft: QuotePricingDraftPayload,
  metadata?: { protocol?: string; customerName?: string }
): string {
  const content = serializeQuotePricingDraftExport(draft, metadata);
  const filename = buildQuoteDraftExportFilename(
    draft.canonicalId,
    metadata?.protocol
  );
  if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return filename;
}

