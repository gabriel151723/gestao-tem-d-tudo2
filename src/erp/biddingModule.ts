/**
 * Módulo Fase 2 — Licitações, Empenhos, Contratos & Certidões (Lei nº 14.133/2021):
 * - /public_bids/{bidId}: Processos licitatórios (Pregão, Dispensa, ARP, Inexigibilidade, Empenho)
 * - /company_certificates/{certId}: Controle de validade de CNDs e documentos de habilitação
 *
 * Ambas as coleções são estritamente administrativas (somente isAdmin()).
 */

import {
  formatCfopInput,
  isValidOperationNatureType,
  normalizeRegistrationDocId,
  type OperationNatureType,
} from './auxiliaryRegistrations';
import {
  MIN_LINE_QUANTITY,
  fromCents,
  roundQuantity,
  toCents,
} from './pricingAndWhatsApp';

export const PUBLIC_BIDS_STORAGE_KEY = 'tem_de_tudo_public_bids_v1';
export const CERTIFICATES_STORAGE_KEY = 'tem_de_tudo_certificates_v1';
export const MAX_BID_ITEMS = 300;

export type BidModality =
  | 'pregao_eletronico'
  | 'dispensa_eletronica'
  | 'inexigibilidade'
  | 'ata_registro_precos'
  | 'cotacao_direta';

export const BID_MODALITY_LABELS: Record<BidModality, string> = {
  pregao_eletronico: 'Pregão Eletrônico',
  dispensa_eletronica: 'Dispensa de Licitação',
  inexigibilidade: 'Inexigibilidade',
  ata_registro_precos: 'Ata de Registro de Preços (ARP)',
  cotacao_direta: 'Cotação Direta / Órgão Público',
};

export type BidStatus =
  | 'captado'
  | 'em_montagem'
  | 'proposta_enviada'
  | 'em_disputa'
  | 'homologado_aguardando_empenho'
  | 'empenhado'
  | 'em_entrega'
  | 'faturado_aguardando_pagamento'
  | 'pago_concluido'
  | 'perdido_desclassificado'
  | 'cancelado';

export const BID_STATUS_ORDER: readonly BidStatus[] = [
  'captado',
  'em_montagem',
  'proposta_enviada',
  'em_disputa',
  'homologado_aguardando_empenho',
  'empenhado',
  'em_entrega',
  'faturado_aguardando_pagamento',
  'pago_concluido',
  'perdido_desclassificado',
  'cancelado',
];

export const BID_STATUS_LABELS: Record<BidStatus, string> = {
  captado: 'Captado / Em Análise',
  em_montagem: 'Montando Proposta',
  proposta_enviada: 'Proposta Enviada',
  em_disputa: 'Em Disputa / Lances',
  homologado_aguardando_empenho: 'Homologado (Aguard. Empenho)',
  empenhado: 'Empenhado (NE Recebida)',
  em_entrega: 'Em Entrega / Execução',
  faturado_aguardando_pagamento: 'Faturado (Aguard. Pagamento)',
  pago_concluido: 'Pago / Concluído',
  perdido_desclassificado: 'Perdido / Desclassificado',
  cancelado: 'Cancelado / Revogado',
};

export const TERMINAL_BID_STATUSES: readonly BidStatus[] = [
  'pago_concluido',
  'perdido_desclassificado',
  'cancelado',
];

export function isTerminalBidStatus(status: BidStatus): boolean {
  return TERMINAL_BID_STATUSES.includes(status);
}

export function isValidBidModality(val: unknown): val is BidModality {
  return typeof val === 'string' && val in BID_MODALITY_LABELS;
}

export function isValidBidStatus(val: unknown): val is BidStatus {
  return typeof val === 'string' && val in BID_STATUS_LABELS;
}

export interface BidLineItem {
  id: string;
  itemNumber: string;
  description: string;
  brandModel?: string;
  unit: string;
  quantity: number;
  referenceUnitPrice: number;
  costUnitPrice: number;
  bidUnitPrice: number;
  itemType: 'part' | 'service';
  catalogProductId?: string;
  catalogSku?: string;
  serviceId?: string;
}

export interface PublicBidItem {
  id: string;
  processNumber: string;
  modality: BidModality;
  status: BidStatus;
  uasgOrPortal?: string;
  objectSummary: string;
  customerId?: string;
  agencyName: string;
  agencyCnpj?: string;
  agencyCityState?: string;
  agencyContact?: string;
  agencyPhone?: string;
  sessionDate?: string;
  proposalValidityDays: number;
  contractNumber?: string;
  contractEndDate?: string;
  commitmentNumber?: string;
  commitmentDate?: string;
  deliveryDeadlineDate?: string;
  nfeNumber?: string;
  operationNatureId?: string;
  operationNatureDescription?: string;
  operationCfop?: string;
  operationNatureType?: OperationNatureType;
  paymentForecastDate?: string;
  linkedOrderId?: string;
  items: BidLineItem[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyCertificateItem {
  id: string;
  name: string;
  issuer: string;
  certificateNumber?: string;
  issueDate?: string;
  expiryDate: string;
  portalUrl?: string;
  notes?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BidFinancialSummary {
  referenceTotal: number;
  offeredTotal: number;
  costTotal: number;
  grossProfit: number;
  marginPercent: number;
  discountVsReferencePercent: number;
  partsTotal: number;
  servicesTotal: number;
}

export function generateBidLineId(): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `BLI-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

export function calculateBidFinancials(
  items: ReadonlyArray<BidLineItem>
): BidFinancialSummary {
  let refCents = 0;
  let offeredCents = 0;
  let costCents = 0;
  let partsCents = 0;
  let servicesCents = 0;

  for (const item of items) {
    const rawQty = Number(item.quantity);
    const qty =
      Number.isFinite(rawQty) && rawQty > 0
        ? Math.max(MIN_LINE_QUANTITY, roundQuantity(rawQty, 4))
        : 1;
    const refUnit = Math.max(0, Number(item.referenceUnitPrice) || 0);
    const bidUnit = Math.max(0, Number(item.bidUnitPrice) || 0);
    const costUnit = Math.max(0, Number(item.costUnitPrice) || 0);

    const lineRef = Math.round(toCents(refUnit) * qty);
    const lineBid = Math.round(toCents(bidUnit) * qty);
    const lineCost = Math.round(toCents(costUnit) * qty);

    refCents += lineRef;
    offeredCents += lineBid;
    costCents += lineCost;

    if (item.itemType === 'service') {
      servicesCents += lineBid;
    } else {
      partsCents += lineBid;
    }
  }

  const profitCents = offeredCents - costCents;
  const marginPercent =
    offeredCents > 0 ? Number(((profitCents / offeredCents) * 100).toFixed(2)) : 0;
  const discountVsReferencePercent =
    refCents > 0
      ? Number((((refCents - offeredCents) / refCents) * 100).toFixed(2))
      : 0;

  return {
    referenceTotal: fromCents(refCents),
    offeredTotal: fromCents(offeredCents),
    costTotal: fromCents(costCents),
    grossProfit: fromCents(profitCents),
    marginPercent,
    discountVsReferencePercent,
    partsTotal: fromCents(partsCents),
    servicesTotal: fromCents(servicesCents),
  };
}

function parseIsoDateOnlyToUtcMs(dateStr?: string): number | null {
  const clean = String(dateStr || '').trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return null;
  }
  return Date.UTC(y, m - 1, d);
}

export function getCertificateExpiryStatus(
  expiryDate: string,
  nowDate: Date = new Date()
): {
  status: 'valid' | 'expiring_soon' | 'expired' | 'unknown';
  daysRemaining: number | null;
  label: string;
} {
  const expMs = parseIsoDateOnlyToUtcMs(expiryDate);
  if (expMs === null) {
    return { status: 'unknown', daysRemaining: null, label: 'Sem validade' };
  }
  const todayUtcMs = Date.UTC(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate()
  );
  const daysRemaining = Math.round((expMs - todayUtcMs) / (24 * 60 * 60 * 1000));

  if (daysRemaining < 0) {
    const overdue = Math.abs(daysRemaining);
    return {
      status: 'expired',
      daysRemaining,
      label: `Vencida há ${overdue} dia${overdue === 1 ? '' : 's'}`,
    };
  }
  if (daysRemaining === 0) {
    return { status: 'expiring_soon', daysRemaining: 0, label: 'Vence hoje' };
  }
  if (daysRemaining <= 15) {
    return {
      status: 'expiring_soon',
      daysRemaining,
      label: `Vence em ${daysRemaining} dia${daysRemaining === 1 ? '' : 's'}`,
    };
  }
  return {
    status: 'valid',
    daysRemaining,
    label: `Válida (${daysRemaining} dias)`,
  };
}

export function getDeliveryDeadlineStatus(
  deliveryDeadlineDate: string | undefined,
  bidStatus: BidStatus,
  nowDate: Date = new Date()
): {
  urgent: boolean;
  overdue: boolean;
  daysRemaining: number | null;
  label: string;
} {
  if (!deliveryDeadlineDate || isTerminalBidStatus(bidStatus) || bidStatus === 'faturado_aguardando_pagamento') {
    return { urgent: false, overdue: false, daysRemaining: null, label: '' };
  }
  const expMs = parseIsoDateOnlyToUtcMs(deliveryDeadlineDate);
  if (expMs === null) {
    return { urgent: false, overdue: false, daysRemaining: null, label: '' };
  }
  const todayUtcMs = Date.UTC(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate()
  );
  const daysRemaining = Math.round((expMs - todayUtcMs) / (24 * 60 * 60 * 1000));

  if (daysRemaining < 0) {
    const late = Math.abs(daysRemaining);
    return {
      urgent: true,
      overdue: true,
      daysRemaining,
      label: `Entrega atrasada ${late}d`,
    };
  }
  if (daysRemaining <= 5) {
    return {
      urgent: true,
      overdue: false,
      daysRemaining,
      label: daysRemaining === 0 ? 'Entrega vence hoje' : `Entregar em ${daysRemaining}d`,
    };
  }
  return {
    urgent: false,
    overdue: false,
    daysRemaining,
    label: `Prazo: ${daysRemaining}d`,
  };
}

export function formatIsoDateToPtBr(iso?: string): string {
  const clean = String(iso || '').trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return clean;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

// ============================================================================
// NORMALIZAÇÃO & SERIALIZAÇÃO — LICITAÇÕES (/public_bids)
// ============================================================================

function normalizeBidLineItem(raw: unknown, index: number): BidLineItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const description = String(obj.description || '').trim().slice(0, 300);
  if (!description) return null;

  const id = normalizeRegistrationDocId(
    String(obj.id || `BLI-${index + 1}`),
    'BLI'
  );
  const itemNumber =
    String(obj.itemNumber || String(index + 1).padStart(2, '0'))
      .trim()
      .slice(0, 30) || String(index + 1).padStart(2, '0');
  const brandModel =
    typeof obj.brandModel === 'string' ? obj.brandModel.trim().slice(0, 120) : '';
  const unit = String(obj.unit || 'UN').trim().toUpperCase().slice(0, 16) || 'UN';
  const rawQty = Number(obj.quantity);
  const quantity = Math.min(
    100000,
    Number.isFinite(rawQty) && rawQty > 0
      ? Math.max(MIN_LINE_QUANTITY, roundQuantity(rawQty, 4))
      : 1
  );
  const referenceUnitPrice = Math.min(
    100000000,
    Math.max(0, Number(obj.referenceUnitPrice) || 0)
  );
  const costUnitPrice = Math.min(
    100000000,
    Math.max(0, Number(obj.costUnitPrice) || 0)
  );
  const bidUnitPrice = Math.min(
    100000000,
    Math.max(0, Number(obj.bidUnitPrice) || 0)
  );
  const itemType: 'part' | 'service' =
    obj.itemType === 'service' ? 'service' : 'part';
  const catalogProductId =
    typeof obj.catalogProductId === 'string'
      ? obj.catalogProductId.trim().slice(0, 128)
      : '';
  const catalogSku =
    typeof obj.catalogSku === 'string' ? obj.catalogSku.trim().slice(0, 64) : '';
  const serviceId =
    typeof obj.serviceId === 'string' ? obj.serviceId.trim().slice(0, 128) : '';

  return {
    id,
    itemNumber,
    description,
    ...(brandModel ? { brandModel } : {}),
    unit,
    quantity,
    referenceUnitPrice: Number(referenceUnitPrice.toFixed(2)),
    costUnitPrice: Number(costUnitPrice.toFixed(2)),
    bidUnitPrice: Number(bidUnitPrice.toFixed(2)),
    itemType,
    ...(catalogProductId ? { catalogProductId } : {}),
    ...(catalogSku ? { catalogSku } : {}),
    ...(serviceId ? { serviceId } : {}),
  };
}

function sanitizeBidItems(rawItems: unknown): BidLineItem[] {
  if (!Array.isArray(rawItems)) return [];
  const list: BidLineItem[] = [];
  for (let i = 0; i < rawItems.length && list.length < MAX_BID_ITEMS; i++) {
    const item = normalizeBidLineItem(rawItems[i], i);
    if (item) list.push(item);
  }
  return list;
}

export function normalizeFirestorePublicBid(
  docId: string,
  raw: Record<string, unknown>
): PublicBidItem {
  const nowIso = new Date().toISOString();
  const str = (val: unknown, max: number): string =>
    typeof val === 'string' ? val.trim().slice(0, max) : '';

  const uasgOrPortal = str(raw.uasgOrPortal, 120);
  const customerId = str(raw.customerId, 128);
  const agencyCnpj = str(raw.agencyCnpj, 40);
  const agencyCityState = str(raw.agencyCityState, 120);
  const agencyContact = str(raw.agencyContact, 120);
  const agencyPhone = str(raw.agencyPhone, 40);
  const sessionDate = str(raw.sessionDate, 40);
  const contractNumber = str(raw.contractNumber, 80);
  const contractEndDate = str(raw.contractEndDate, 40);
  const commitmentNumber = str(raw.commitmentNumber, 80);
  const commitmentDate = str(raw.commitmentDate, 40);
  const deliveryDeadlineDate = str(raw.deliveryDeadlineDate, 40);
  const nfeNumber = str(raw.nfeNumber, 60);
  const operationNatureId = str(raw.operationNatureId, 128);
  const operationNatureDescription = str(raw.operationNatureDescription, 200);
  const rawOperationCfop = formatCfopInput(str(raw.operationCfop, 8));
  const operationCfop = rawOperationCfop.length === 4 ? rawOperationCfop : '';
  const operationNatureType = isValidOperationNatureType(raw.operationNatureType)
    ? raw.operationNatureType
    : undefined;
  const paymentForecastDate = str(raw.paymentForecastDate, 40);
  const linkedOrderId = str(raw.linkedOrderId, 128);
  const notes = str(raw.notes, 1000);

  return {
    id: normalizeRegistrationDocId(String(raw.id || docId), 'LIC'),
    processNumber: str(raw.processNumber, 80) || 'SEM NÚMERO',
    modality: isValidBidModality(raw.modality)
      ? raw.modality
      : 'pregao_eletronico',
    status: isValidBidStatus(raw.status) ? raw.status : 'captado',
    ...(uasgOrPortal ? { uasgOrPortal } : {}),
    objectSummary: str(raw.objectSummary, 500) || 'Fornecimento de peças / serviços',
    ...(customerId ? { customerId } : {}),
    agencyName: str(raw.agencyName, 160) || 'Órgão Público',
    ...(agencyCnpj ? { agencyCnpj } : {}),
    ...(agencyCityState ? { agencyCityState } : {}),
    ...(agencyContact ? { agencyContact } : {}),
    ...(agencyPhone ? { agencyPhone } : {}),
    ...(sessionDate ? { sessionDate } : {}),
    proposalValidityDays: Math.min(
      365,
      Math.max(1, Math.floor(Number(raw.proposalValidityDays) || 60))
    ),
    ...(contractNumber ? { contractNumber } : {}),
    ...(contractEndDate ? { contractEndDate } : {}),
    ...(commitmentNumber ? { commitmentNumber } : {}),
    ...(commitmentDate ? { commitmentDate } : {}),
    ...(deliveryDeadlineDate ? { deliveryDeadlineDate } : {}),
    ...(nfeNumber ? { nfeNumber } : {}),
    ...(operationNatureId ? { operationNatureId } : {}),
    ...(operationNatureDescription ? { operationNatureDescription } : {}),
    ...(operationCfop ? { operationCfop } : {}),
    ...(operationNatureType ? { operationNatureType } : {}),
    ...(paymentForecastDate ? { paymentForecastDate } : {}),
    ...(linkedOrderId ? { linkedOrderId } : {}),
    items: sanitizeBidItems(raw.items),
    ...(notes ? { notes } : {}),
    createdAt: str(raw.createdAt, 80) || nowIso,
    updatedAt: str(raw.updatedAt, 80) || nowIso,
  };
}

export function toFirestorePublicBidPayload(
  bid: PublicBidItem
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const safeId = normalizeRegistrationDocId(bid.id, 'LIC');
  const opt = (val: string | undefined, max: number): string =>
    (val || '').trim().slice(0, max);

  const uasgOrPortal = opt(bid.uasgOrPortal, 120);
  const customerId = opt(bid.customerId, 128);
  const agencyCnpj = opt(bid.agencyCnpj, 40);
  const agencyCityState = opt(bid.agencyCityState, 120);
  const agencyContact = opt(bid.agencyContact, 120);
  const agencyPhone = opt(bid.agencyPhone, 40);
  const sessionDate = opt(bid.sessionDate, 40);
  const contractNumber = opt(bid.contractNumber, 80);
  const contractEndDate = opt(bid.contractEndDate, 40);
  const commitmentNumber = opt(bid.commitmentNumber, 80);
  const commitmentDate = opt(bid.commitmentDate, 40);
  const deliveryDeadlineDate = opt(bid.deliveryDeadlineDate, 40);
  const nfeNumber = opt(bid.nfeNumber, 60);
  const operationNatureId = opt(bid.operationNatureId, 128);
  const operationNatureDescription = opt(bid.operationNatureDescription, 200);
  const rawOperationCfop = formatCfopInput(bid.operationCfop || '');
  const operationCfop = rawOperationCfop.length === 4 ? rawOperationCfop : '';
  const operationNatureType = isValidOperationNatureType(bid.operationNatureType)
    ? bid.operationNatureType
    : undefined;
  const paymentForecastDate = opt(bid.paymentForecastDate, 40);
  const linkedOrderId = opt(bid.linkedOrderId, 128);
  const notes = opt(bid.notes, 1000);

  return {
    id: safeId,
    processNumber: opt(bid.processNumber, 80),
    modality: isValidBidModality(bid.modality)
      ? bid.modality
      : 'pregao_eletronico',
    status: isValidBidStatus(bid.status) ? bid.status : 'captado',
    ...(uasgOrPortal ? { uasgOrPortal } : {}),
    objectSummary: opt(bid.objectSummary, 500),
    ...(customerId ? { customerId } : {}),
    agencyName: opt(bid.agencyName, 160),
    ...(agencyCnpj ? { agencyCnpj } : {}),
    ...(agencyCityState ? { agencyCityState } : {}),
    ...(agencyContact ? { agencyContact } : {}),
    ...(agencyPhone ? { agencyPhone } : {}),
    ...(sessionDate ? { sessionDate } : {}),
    proposalValidityDays: Math.min(
      365,
      Math.max(1, Math.floor(Number(bid.proposalValidityDays) || 60))
    ),
    ...(contractNumber ? { contractNumber } : {}),
    ...(contractEndDate ? { contractEndDate } : {}),
    ...(commitmentNumber ? { commitmentNumber } : {}),
    ...(commitmentDate ? { commitmentDate } : {}),
    ...(deliveryDeadlineDate ? { deliveryDeadlineDate } : {}),
    ...(nfeNumber ? { nfeNumber } : {}),
    ...(operationNatureId ? { operationNatureId } : {}),
    ...(operationNatureDescription ? { operationNatureDescription } : {}),
    ...(operationCfop ? { operationCfop } : {}),
    ...(operationNatureType ? { operationNatureType } : {}),
    ...(paymentForecastDate ? { paymentForecastDate } : {}),
    ...(linkedOrderId ? { linkedOrderId } : {}),
    items: sanitizeBidItems(bid.items),
    ...(notes ? { notes } : {}),
    createdAt: (bid.createdAt || nowIso).slice(0, 80),
    updatedAt: (bid.updatedAt || nowIso).slice(0, 80),
  };
}

export function validatePublicBidDraft(draft: {
  processNumber: string;
  agencyName: string;
  objectSummary: string;
  modality: string;
  status: string;
  items?: BidLineItem[];
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  if (!draft.processNumber.trim() || draft.processNumber.trim().length < 2) {
    errors.processNumber = 'Informe o nº do processo / edital (ex.: PE 045/2026).';
  }
  if (!draft.agencyName.trim() || draft.agencyName.trim().length < 2) {
    errors.agencyName = 'Informe o nome do órgão público / comprador.';
  }
  if (!draft.objectSummary.trim() || draft.objectSummary.trim().length < 3) {
    errors.objectSummary = 'Descreva resumidamente o objeto da licitação.';
  }
  if (!isValidBidModality(draft.modality)) {
    errors.modality = 'Selecione uma modalidade válida.';
  }
  if (!isValidBidStatus(draft.status)) {
    errors.status = 'Selecione um status válido.';
  }
  if (draft.items && draft.items.length > MAX_BID_ITEMS) {
    errors.items = `Limite máximo de ${MAX_BID_ITEMS} itens por processo.`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

// ============================================================================
// NORMALIZAÇÃO & SERIALIZAÇÃO — CERTIDÕES (/company_certificates)
// ============================================================================

export function normalizeFirestoreCertificate(
  docId: string,
  raw: Record<string, unknown>
): CompanyCertificateItem {
  const nowIso = new Date().toISOString();
  const str = (val: unknown, max: number): string =>
    typeof val === 'string' ? val.trim().slice(0, max) : '';

  const certificateNumber = str(raw.certificateNumber, 100);
  const issueDate = str(raw.issueDate, 40);
  const portalUrl = str(raw.portalUrl, 300);
  const notes = str(raw.notes, 400);

  return {
    id: normalizeRegistrationDocId(String(raw.id || docId), 'CERT'),
    name: str(raw.name, 160) || 'Certidão',
    issuer: str(raw.issuer, 120) || 'Órgão Emissor',
    ...(certificateNumber ? { certificateNumber } : {}),
    ...(issueDate ? { issueDate } : {}),
    expiryDate: str(raw.expiryDate, 40),
    ...(portalUrl ? { portalUrl } : {}),
    ...(notes ? { notes } : {}),
    active: typeof raw.active === 'boolean' ? raw.active : true,
    createdAt: str(raw.createdAt, 80) || nowIso,
    updatedAt: str(raw.updatedAt, 80) || nowIso,
  };
}

export function toFirestoreCertificatePayload(
  cert: CompanyCertificateItem
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const safeId = normalizeRegistrationDocId(cert.id, 'CERT');
  const opt = (val: string | undefined, max: number): string =>
    (val || '').trim().slice(0, max);

  const certificateNumber = opt(cert.certificateNumber, 100);
  const issueDate = opt(cert.issueDate, 40);
  const portalUrl = opt(cert.portalUrl, 300);
  const notes = opt(cert.notes, 400);

  return {
    id: safeId,
    name: opt(cert.name, 160),
    issuer: opt(cert.issuer, 120),
    ...(certificateNumber ? { certificateNumber } : {}),
    ...(issueDate ? { issueDate } : {}),
    expiryDate: opt(cert.expiryDate, 40),
    ...(portalUrl ? { portalUrl } : {}),
    ...(notes ? { notes } : {}),
    active: Boolean(cert.active),
    createdAt: (cert.createdAt || nowIso).slice(0, 80),
    updatedAt: (cert.updatedAt || nowIso).slice(0, 80),
  };
}

export function validateCertificateDraft(draft: {
  name: string;
  issuer: string;
  expiryDate: string;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!draft.name.trim() || draft.name.trim().length < 2) {
    errors.name = 'Informe o nome da certidão.';
  }
  if (!draft.issuer.trim() || draft.issuer.trim().length < 2) {
    errors.issuer = 'Informe o órgão emissor (ex.: Receita Federal, Caixa, SEFAZ).';
  }
  if (!draft.expiryDate.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(draft.expiryDate.trim())) {
    errors.expiryDate = 'Informe a data de vencimento (AAAA-MM-DD).';
  }
  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export const SUGGESTED_CERTIFICATES: ReadonlyArray<{
  name: string;
  issuer: string;
  portalUrl: string;
  defaultDaysValid: number;
  notes: string;
}> = [
  {
    name: 'CND Federal (Tributos Federais e Dívida Ativa)',
    issuer: 'Receita Federal / PGFN',
    portalUrl: 'https://solucoes.receita.fazenda.gov.br/Servicos/certidaointernet/PJ/Emitir',
    defaultDaysValid: 180,
    notes: 'Obrigatória para habilitação fiscal e recebimento de empenhos.',
  },
  {
    name: 'CRF — Regularidade do FGTS',
    issuer: 'Caixa Econômica Federal',
    portalUrl: 'https://consulta-crf.caixa.gov.br/consultacrf/pages/consultaEmpregador.jsf',
    defaultDaysValid: 30,
    notes: 'Validade curta (30 dias) — renovar antes de faturar nota ao órgão.',
  },
  {
    name: 'CNDT — Débitos Trabalhistas',
    issuer: 'TST — Tribunal Superior do Trabalho',
    portalUrl: 'https://cndt-certidao.tst.jus.br/inicio.faces',
    defaultDaysValid: 180,
    notes: 'Exigida em todos os pregões e dispensas da Lei 14.133/2021.',
  },
  {
    name: 'CND Estadual (ICMS / SEFAZ)',
    issuer: 'Secretaria da Fazenda Estadual (SEFAZ)',
    portalUrl: '',
    defaultDaysValid: 60,
    notes: 'Regularidade fiscal estadual do domicílio da empresa.',
  },
  {
    name: 'CND Municipal (ISS / Tributos Mobiliários)',
    issuer: 'Prefeitura Municipal',
    portalUrl: '',
    defaultDaysValid: 60,
    notes: 'Regularidade fiscal municipal para fornecimento e serviços.',
  },
  {
    name: 'Certidão Negativa de Falência e Recuperação Judicial',
    issuer: 'Tribunal de Justiça Estadual',
    portalUrl: '',
    defaultDaysValid: 90,
    notes: 'Habilitação econômico-financeira exigida em editais.',
  },
  {
    name: 'Cadastro SICAF (Níveis I a VI)',
    issuer: 'Compras.gov.br (Governo Federal)',
    portalUrl: 'https://www3.comprasnet.gov.br/sicaf-web/index.jsf',
    defaultDaysValid: 90,
    notes: 'Manter atualizado para participar de Pregões e Dispensas no Compras.gov.',
  },
];

// ============================================================================
// VALOR POR EXTENSO EM PORTUGUÊS (OBRIGATÓRIO EM PROPOSTAS DE LICITAÇÃO)
// ============================================================================

const UNITS = [
  '',
  'UM',
  'DOIS',
  'TRÊS',
  'QUATRO',
  'CINCO',
  'SEIS',
  'SETE',
  'OITO',
  'NOVE',
];
const TEENS = [
  'DEZ',
  'ONZE',
  'DOZE',
  'TREZE',
  'QUATORZE',
  'QUINZE',
  'DEZESSEIS',
  'DEZESSETE',
  'DEZOITO',
  'DEZENOVE',
];
const TENS = [
  '',
  '',
  'VINTE',
  'TRINTA',
  'QUARENTA',
  'CINQUENTA',
  'SESSENTA',
  'SETENTA',
  'OITENTA',
  'NOVENTA',
];
const HUNDREDS = [
  '',
  'CENTO',
  'DUZENTOS',
  'TREZENTOS',
  'QUATROCENTOS',
  'QUINHENTOS',
  'SEISCENTOS',
  'SETECENTOS',
  'OITOCENTOS',
  'NOVECENTOS',
];

function groupToWords(n: number): string {
  if (n === 0) return '';
  if (n === 100) return 'CEM';
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const parts: string[] = [];
  if (h > 0) parts.push(HUNDREDS[h]);
  if (rem >= 10 && rem <= 19) {
    parts.push(TEENS[rem - 10]);
  } else {
    const t = Math.floor(rem / 10);
    const u = rem % 10;
    if (t > 0) parts.push(TENS[t]);
    if (u > 0) parts.push(UNITS[u]);
  }
  return parts.join(' E ');
}

export function numberToPortugueseCurrencyWords(value: number): string {
  const safe = Math.max(0, Number.isFinite(value) ? value : 0);
  const totalCents = toCents(safe);
  const reais = Math.floor(totalCents / 100);
  const cents = totalCents % 100;

  if (reais === 0 && cents === 0) {
    return 'ZERO REAIS';
  }

  const millions = Math.floor(reais / 1_000_000);
  const thousands = Math.floor((reais % 1_000_000) / 1_000);
  const remainder = reais % 1_000;

  const reaisParts: string[] = [];
  if (millions > 0) {
    reaisParts.push(
      `${groupToWords(millions)} ${millions === 1 ? 'MILHÃO' : 'MILHÕES'}`
    );
  }
  if (thousands > 0) {
    reaisParts.push(thousands === 1 ? 'MIL' : `${groupToWords(thousands)} MIL`);
  }
  if (remainder > 0) {
    reaisParts.push(groupToWords(remainder));
  }

  let reaisText = '';
  if (reais > 0) {
    if (reaisParts.length === 1) {
      reaisText = reaisParts[0];
    } else {
      const last = reaisParts[reaisParts.length - 1];
      const prefix = reaisParts.slice(0, -1).join(', ');
      const useConjunction =
        remainder > 0 && (remainder < 100 || remainder % 100 === 0);
      reaisText = useConjunction ? `${prefix} E ${last}` : `${prefix}, ${last}`;
    }
    const unitWord =
      reais === 1
        ? 'REAL'
        : millions > 0 && thousands === 0 && remainder === 0
        ? 'DE REAIS'
        : 'REAIS';
    reaisText = `${reaisText} ${unitWord}`;
  }

  let centsText = '';
  if (cents > 0) {
    centsText = `${groupToWords(cents)} ${cents === 1 ? 'CENTAVO' : 'CENTAVOS'}`;
  }

  if (reaisText && centsText) {
    return `${reaisText} E ${centsText}`;
  }
  return reaisText || centsText;
}
