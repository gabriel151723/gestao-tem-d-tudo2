/**
 * Contrato Canônico de Dados v2, Máquina de Estados Comercial (8 Etapas),
 * Normalização Lossless, Reconhecimento Não-Destrutivo de Duplicados,
 * Inventário de Migração Reversível e Especificação Técnica para Tem-d-tudo.
 *
 * Fonte canônica principal: coleção `solicitacoes_orcamento/{canonicalId}`
 * Espelho determinístico compatível: coleção `orders/{canonicalId}`
 */

import {
  MIN_LINE_QUANTITY,
  calculateProposalFinancials,
  ensureQuoteLineId,
  roundQuantity,
  validateBrazilianWhatsAppPhone,
} from './pricingAndWhatsApp';

export const CANONICAL_SCHEMA_VERSION = 2;

export const MAX_CANONICAL_ITEMS = 300;
export const MAX_CHANGE_HISTORY_ENTRIES = 50;
export const MAX_PROPOSAL_VERSIONS = 25;
export const MAX_RECOGNIZED_DUPLICATES = 20;

export type CanonicalQuoteStatus =
  | 'novo_pedido'
  | 'em_analise'
  | 'proposta_preparada'
  | 'proposta_disponibilizada'
  | 'proposta_enviada_confirmada'
  | 'aguardando_cliente'
  | 'venda_concluida'
  | 'cancelado';

export type LegacySolicitacaoStatus =
  | 'pendente'
  | 'respondido'
  | 'fechado'
  | 'cancelado';

export type LegacyOrderStatus =
  | 'Pendente de Análise'
  | 'Orçamento Respondido no WhatsApp'
  | 'Venda Concluída'
  | 'Cancelado';

export type CanonicalOrigin =
  | 'site_landing'
  | 'erp_manual'
  | 'whatsapp_balcao'
  | 'legacy_import';

export type MirrorSyncStatus = 'synced' | 'pending_recovery' | 'legacy_unmirrored';

export interface CanonicalStatusMetadata {
  code: CanonicalQuoteStatus;
  label: string;
  shortLabel: string;
  phase: 'entrada' | 'proposta' | 'fechamento';
  isActive: boolean;
  isTerminal: boolean;
  legacySolicitacaoStatus: LegacySolicitacaoStatus;
  legacyOrderStatus: LegacyOrderStatus;
  orderIndex: number;
}

export const CANONICAL_QUOTE_STATUSES: CanonicalQuoteStatus[] = [
  'novo_pedido',
  'em_analise',
  'proposta_preparada',
  'proposta_disponibilizada',
  'proposta_enviada_confirmada',
  'aguardando_cliente',
  'venda_concluida',
  'cancelado',
];

export const ACTIVE_CANONICAL_STATUSES: CanonicalQuoteStatus[] = [
  'novo_pedido',
  'em_analise',
  'proposta_preparada',
  'proposta_disponibilizada',
  'proposta_enviada_confirmada',
  'aguardando_cliente',
];

export const TERMINAL_CANONICAL_STATUSES: CanonicalQuoteStatus[] = [
  'venda_concluida',
  'cancelado',
];

export const CANONICAL_STATUS_METADATA: Record<
  CanonicalQuoteStatus,
  CanonicalStatusMetadata
> = {
  novo_pedido: {
    code: 'novo_pedido',
    label: 'Novo pedido',
    shortLabel: 'Novo pedido',
    phase: 'entrada',
    isActive: true,
    isTerminal: false,
    legacySolicitacaoStatus: 'pendente',
    legacyOrderStatus: 'Pendente de Análise',
    orderIndex: 0,
  },
  em_analise: {
    code: 'em_analise',
    label: 'Em análise',
    shortLabel: 'Em análise',
    phase: 'entrada',
    isActive: true,
    isTerminal: false,
    legacySolicitacaoStatus: 'pendente',
    legacyOrderStatus: 'Pendente de Análise',
    orderIndex: 1,
  },
  proposta_preparada: {
    code: 'proposta_preparada',
    label: 'Proposta preparada',
    shortLabel: 'Proposta preparada',
    phase: 'proposta',
    isActive: true,
    isTerminal: false,
    legacySolicitacaoStatus: 'pendente',
    legacyOrderStatus: 'Pendente de Análise',
    orderIndex: 2,
  },
  proposta_disponibilizada: {
    code: 'proposta_disponibilizada',
    label: 'Proposta disponibilizada',
    shortLabel: 'Disponibilizada',
    phase: 'proposta',
    isActive: true,
    isTerminal: false,
    legacySolicitacaoStatus: 'pendente',
    legacyOrderStatus: 'Pendente de Análise',
    orderIndex: 3,
  },
  proposta_enviada_confirmada: {
    code: 'proposta_enviada_confirmada',
    label: 'Proposta enviada e confirmada pelo operador',
    shortLabel: 'Enviada e confirmada',
    phase: 'proposta',
    isActive: true,
    isTerminal: false,
    legacySolicitacaoStatus: 'respondido',
    legacyOrderStatus: 'Orçamento Respondido no WhatsApp',
    orderIndex: 4,
  },
  aguardando_cliente: {
    code: 'aguardando_cliente',
    label: 'Aguardando cliente',
    shortLabel: 'Aguardando cliente',
    phase: 'proposta',
    isActive: true,
    isTerminal: false,
    legacySolicitacaoStatus: 'respondido',
    legacyOrderStatus: 'Orçamento Respondido no WhatsApp',
    orderIndex: 5,
  },
  venda_concluida: {
    code: 'venda_concluida',
    label: 'Venda concluída',
    shortLabel: 'Venda concluída',
    phase: 'fechamento',
    isActive: false,
    isTerminal: true,
    legacySolicitacaoStatus: 'fechado',
    legacyOrderStatus: 'Venda Concluída',
    orderIndex: 6,
  },
  cancelado: {
    code: 'cancelado',
    label: 'Cancelado',
    shortLabel: 'Cancelado',
    phase: 'fechamento',
    isActive: false,
    isTerminal: true,
    legacySolicitacaoStatus: 'cancelado',
    legacyOrderStatus: 'Cancelado',
    orderIndex: 7,
  },
};

export interface StatusTransitionRule {
  to: CanonicalQuoteStatus;
  requiresAuthorization: boolean;
  description: string;
}

export const ALLOWED_STATUS_TRANSITIONS: Record<
  CanonicalQuoteStatus,
  StatusTransitionRule[]
> = {
  novo_pedido: [
    {
      to: 'em_analise',
      requiresAuthorization: false,
      description: 'Iniciar triagem técnica e verificação de peças.',
    },
    {
      to: 'proposta_preparada',
      requiresAuthorization: false,
      description: 'Salvar precificação e condições comerciais.',
    },
    {
      to: 'proposta_disponibilizada',
      requiresAuthorization: false,
      description: 'Disponibilizar proposta para envio ao cliente.',
    },
    {
      to: 'proposta_enviada_confirmada',
      requiresAuthorization: false,
      description: 'Registrar envio da proposta confirmado pelo operador.',
    },
    {
      to: 'venda_concluida',
      requiresAuthorization: true,
      description: 'Concluir venda direta sem etapa prévia de proposta.',
    },
    {
      to: 'cancelado',
      requiresAuthorization: false,
      description: 'Cancelar pedido antes da elaboração de proposta.',
    },
  ],
  em_analise: [
    {
      to: 'proposta_preparada',
      requiresAuthorization: false,
      description: 'Concluir precificação e preparar proposta comercial.',
    },
    {
      to: 'proposta_disponibilizada',
      requiresAuthorization: false,
      description: 'Disponibilizar proposta pronta ao cliente.',
    },
    {
      to: 'proposta_enviada_confirmada',
      requiresAuthorization: false,
      description: 'Confirmar envio da proposta pelo operador.',
    },
    {
      to: 'aguardando_cliente',
      requiresAuthorization: false,
      description: 'Aguardar retorno técnico ou confirmação do cliente.',
    },
    {
      to: 'venda_concluida',
      requiresAuthorization: true,
      description: 'Concluir venda direta a partir da análise.',
    },
    {
      to: 'cancelado',
      requiresAuthorization: false,
      description: 'Cancelar solicitação durante análise.',
    },
  ],
  proposta_preparada: [
    {
      to: 'em_analise',
      requiresAuthorization: false,
      description: 'Retornar proposta para revisão técnica.',
    },
    {
      to: 'proposta_disponibilizada',
      requiresAuthorization: false,
      description: 'Liberar proposta para entrega ao cliente.',
    },
    {
      to: 'proposta_enviada_confirmada',
      requiresAuthorization: false,
      description: 'Confirmar envio efetivo da proposta ao cliente.',
    },
    {
      to: 'aguardando_cliente',
      requiresAuthorization: false,
      description: 'Marcar como aguardando resposta do cliente.',
    },
    {
      to: 'venda_concluida',
      requiresAuthorization: true,
      description: 'Concluir venda sem confirmação prévia de envio.',
    },
    {
      to: 'cancelado',
      requiresAuthorization: true,
      description: 'Cancelar orçamento após proposta preparada.',
    },
  ],
  proposta_disponibilizada: [
    {
      to: 'proposta_preparada',
      requiresAuthorization: false,
      description: 'Retornar proposta para ajustes de preço/condições.',
    },
    {
      to: 'proposta_enviada_confirmada',
      requiresAuthorization: false,
      description: 'Confirmar envio efetivo pelo operador.',
    },
    {
      to: 'aguardando_cliente',
      requiresAuthorization: false,
      description: 'Aguardar posicionamento do cliente.',
    },
    {
      to: 'venda_concluida',
      requiresAuthorization: true,
      description: 'Concluir venda sem confirmação formal de envio.',
    },
    {
      to: 'cancelado',
      requiresAuthorization: true,
      description: 'Cancelar orçamento após disponibilização da proposta.',
    },
  ],
  proposta_enviada_confirmada: [
    {
      to: 'proposta_preparada',
      requiresAuthorization: false,
      description: 'Revisar proposta para nova versão comercial.',
    },
    {
      to: 'aguardando_cliente',
      requiresAuthorization: false,
      description: 'Acompanhar retorno e decisão do cliente.',
    },
    {
      to: 'venda_concluida',
      requiresAuthorization: false,
      description: 'Fechar venda e acionar baixa idempotente de estoque.',
    },
    {
      to: 'cancelado',
      requiresAuthorization: true,
      description: 'Cancelar orçamento após envio confirmado ao cliente.',
    },
  ],
  aguardando_cliente: [
    {
      to: 'em_analise',
      requiresAuthorization: false,
      description: 'Retornar solicitação para nova análise técnica.',
    },
    {
      to: 'proposta_preparada',
      requiresAuthorization: false,
      description: 'Revisar valores ou itens da proposta.',
    },
    {
      to: 'proposta_enviada_confirmada',
      requiresAuthorization: false,
      description: 'Reenviar proposta atualizada ao cliente.',
    },
    {
      to: 'venda_concluida',
      requiresAuthorization: false,
      description: 'Confirmar fechamento da venda aprovada pelo cliente.',
    },
    {
      to: 'cancelado',
      requiresAuthorization: true,
      description: 'Cancelar negociação em andamento com o cliente.',
    },
  ],
  venda_concluida: [
    {
      to: 'em_analise',
      requiresAuthorization: true,
      description: 'Reabrir venda concluída mediante autorização administrativa.',
    },
    {
      to: 'cancelado',
      requiresAuthorization: true,
      description:
        'Cancelar venda concluída e estornar automaticamente o estoque baixado na mesma transação.',
    },
  ],
  cancelado: [
    {
      to: 'em_analise',
      requiresAuthorization: true,
      description: 'Reabrir orçamento cancelado mediante autorização administrativa.',
    },
  ],
};

export interface TransitionActorContext {
  uid: string;
  email: string;
  role: 'admin' | 'operator';
  reason?: string;
  authorizedByAdmin?: boolean;
}

export interface TransitionValidationResult {
  allowed: boolean;
  requiresAuthorization: boolean;
  authorized: boolean;
  errorCode?:
    | 'SAME_STATUS'
    | 'INVALID_TRANSITION'
    | 'AUTHORIZATION_REQUIRED'
    | 'REASON_REQUIRED';
  message?: string;
  rule?: StatusTransitionRule;
}

export function isCanonicalQuoteStatus(
  value: unknown
): value is CanonicalQuoteStatus {
  return (
    typeof value === 'string' &&
    (CANONICAL_QUOTE_STATUSES as string[]).includes(value)
  );
}

export function getCanonicalStatusLabel(status: CanonicalQuoteStatus): string {
  return CANONICAL_STATUS_METADATA[status]?.label ?? status;
}

export function isCanonicalActiveStatus(status: CanonicalQuoteStatus): boolean {
  return CANONICAL_STATUS_METADATA[status]?.isActive ?? true;
}

export function isCanonicalTerminalStatus(
  status: CanonicalQuoteStatus
): boolean {
  return CANONICAL_STATUS_METADATA[status]?.isTerminal ?? false;
}

export function getAllowedTransitionsForStatus(
  status: CanonicalQuoteStatus
): StatusTransitionRule[] {
  return ALLOWED_STATUS_TRANSITIONS[status] || [];
}

export function validateStatusTransition(
  from: CanonicalQuoteStatus,
  to: CanonicalQuoteStatus,
  actor?: Partial<TransitionActorContext>
): TransitionValidationResult {
  if (from === to) {
    return {
      allowed: false,
      requiresAuthorization: false,
      authorized: true,
      errorCode: 'SAME_STATUS',
      message: 'O orçamento já se encontra neste status.',
    };
  }

  const rule = (ALLOWED_STATUS_TRANSITIONS[from] || []).find(
    (entry) => entry.to === to
  );
  if (!rule) {
    return {
      allowed: false,
      requiresAuthorization: false,
      authorized: false,
      errorCode: 'INVALID_TRANSITION',
      message: `Transição de "${getCanonicalStatusLabel(from)}" para "${getCanonicalStatusLabel(to)}" não é permitida pela máquina de estados.`,
    };
  }

  if (!rule.requiresAuthorization) {
    return {
      allowed: true,
      requiresAuthorization: false,
      authorized: true,
      rule,
    };
  }

  const isAdmin = actor?.role === 'admin' && Boolean(actor?.authorizedByAdmin);
  const cleanReason = String(actor?.reason || '').trim();

  if (!isAdmin) {
    return {
      allowed: false,
      requiresAuthorization: true,
      authorized: false,
      errorCode: 'AUTHORIZATION_REQUIRED',
      message: `A transição para "${getCanonicalStatusLabel(to)}" exige autorização explícita de administrador.`,
      rule,
    };
  }

  if (cleanReason.length < 5) {
    return {
      allowed: false,
      requiresAuthorization: true,
      authorized: false,
      errorCode: 'REASON_REQUIRED',
      message:
        'Informe um motivo detalhado (mínimo de 5 caracteres) para registrar na auditoria desta transição crítica.',
      rule,
    };
  }

  return {
    allowed: true,
    requiresAuthorization: true,
    authorized: true,
    rule,
  };
}

/**
 * Mapeia qualquer status legado (site ou ERP antigo) ou canônico para o estado canônico v2,
 * preservando integralmente o valor histórico original sem apagá-lo.
 */
export function mapLegacyStatusToCanonical(
  rawStatus: unknown,
  rawCanonicalStatus?: unknown
): {
  canonicalStatus: CanonicalQuoteStatus;
  legacyStatusPreserved: string;
} {
  const rawLegacy =
    typeof rawStatus === 'string' && rawStatus.trim()
      ? rawStatus.trim()
      : 'pendente';

  if (isCanonicalQuoteStatus(rawCanonicalStatus)) {
    return {
      canonicalStatus: rawCanonicalStatus,
      legacyStatusPreserved: rawLegacy,
    };
  }

  const normalized = rawLegacy
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  if (isCanonicalQuoteStatus(normalized)) {
    return {
      canonicalStatus: normalized,
      legacyStatusPreserved: rawLegacy,
    };
  }

  if (normalized === 'cancelado' || normalized.includes('cancel')) {
    return {
      canonicalStatus: 'cancelado',
      legacyStatusPreserved: rawLegacy,
    };
  }

  if (
    normalized === 'fechado' ||
    normalized === 'completed' ||
    normalized === 'approved' ||
    normalized.includes('venda concluida') ||
    normalized.includes('conclu') ||
    normalized.includes('fechad')
  ) {
    return {
      canonicalStatus: 'venda_concluida',
      legacyStatusPreserved: rawLegacy,
    };
  }

  if (normalized.includes('aguardando cliente')) {
    return {
      canonicalStatus: 'aguardando_cliente',
      legacyStatusPreserved: rawLegacy,
    };
  }

  if (
    normalized.includes('disponibilizada') ||
    normalized.includes('proposta disponibilizada')
  ) {
    return {
      canonicalStatus: 'proposta_disponibilizada',
      legacyStatusPreserved: rawLegacy,
    };
  }

  if (
    normalized.includes('preparada') ||
    normalized.includes('proposta preparada')
  ) {
    return {
      canonicalStatus: 'proposta_preparada',
      legacyStatusPreserved: rawLegacy,
    };
  }

  if (
    normalized === 'respondido' ||
    normalized === 'replied' ||
    normalized.includes('whatsapp') ||
    normalized.includes('enviada') ||
    normalized.includes('respond')
  ) {
    return {
      canonicalStatus: 'proposta_enviada_confirmada',
      legacyStatusPreserved: rawLegacy,
    };
  }

  if (normalized === 'em analise' || normalized === 'em_analise') {
    return {
      canonicalStatus: 'em_analise',
      legacyStatusPreserved: rawLegacy,
    };
  }

  return {
    canonicalStatus: 'novo_pedido',
    legacyStatusPreserved: rawLegacy,
  };
}

export function projectCanonicalToLegacySolicitacaoStatus(
  status: CanonicalQuoteStatus
): LegacySolicitacaoStatus {
  return CANONICAL_STATUS_METADATA[status].legacySolicitacaoStatus;
}

export function projectCanonicalToLegacyOrderStatus(
  status: CanonicalQuoteStatus
): LegacyOrderStatus {
  return CANONICAL_STATUS_METADATA[status].legacyOrderStatus;
}

// =============================================================================
// MODELO DE DADOS CANÔNICO COMPARTILHADO (SCHEMA V2)
// =============================================================================

export interface CanonicalCustomer {
  name: string;
  phone: string;
  phoneNormalized55: string;
  email?: string;
  cityState: string;
  document?: string;
  contactName?: string;
  address?: string;
  neighborhood?: string;
  zipCode?: string;
}

export interface CanonicalVehicle {
  summary: string;
  model?: string;
  engine?: string;
  year?: string;
  licensePlate?: string;
  chassis?: string;
}

export interface CanonicalItem {
  lineId?: string;
  sku: string;
  name: string;
  description?: string;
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

export interface CanonicalCatalogLink {
  productId: string;
  sku: string;
  itemName: string;
  quantity: number;
}

export interface CanonicalProposal {
  itemsSubtotal: number;
  partsSubtotal?: number;
  servicesSubtotal?: number;
  discountPercent: number;
  discountAmount: number;
  freightCost: number;
  finalTotal: number;
  supplierCost: number;
  profitMarginPercent: number;
  internalCostTotal?: number;
  grossProfit?: number;
  effectiveMarginPercent?: number;
  isBelowCost?: boolean;
  proposalVersionNumber?: number;
  paymentTerms?: string;
  deliveryLeadTime?: string;
  notes?: string;
  sellerName?: string;
  validityDate?: string;
  invoicePaymentType?: string;
  paymentInstallments?: number;
  paymentCardBrand?: string;
  invoiceDescription?: string;
  nfeNumber?: string;
  nfeStatus?: 'nao_emitida' | 'solicitada' | 'emitida';
  operationNatureId?: string;
  operationNatureDescription?: string;
  operationCfop?: string;
  operationNatureType?: 'peca' | 'servico' | 'ambos';
  preparedAt?: string;
  availableAt?: string;
  sentConfirmedAt?: string;
  sentConfirmedBy?: string;
  sentConfirmedChannel?: 'whatsapp_manual_confirmed' | 'manual_confirmed';
}

export interface CanonicalProposalVersionSnapshot {
  versionNumber: number;
  savedAt: string;
  savedByUid: string;
  savedByEmail: string;
  targetStatus: CanonicalQuoteStatus;
  items: CanonicalItem[];
  itemsSubtotal: number;
  discountPercent: number;
  discountAmount: number;
  freightCost: number;
  finalTotal: number;
  internalCostTotal: number;
  grossProfit: number;
  effectiveMarginPercent: number;
  isBelowCost: boolean;
  paymentTerms?: string;
  deliveryLeadTime?: string;
  notes?: string;
  mutationId?: string;
}

export interface StockOperationLineRecord {
  lineId: string;
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  previousStock: number;
  newStock: number;
  madeToOrder: boolean;
}

export interface StockOperationRecord {
  operationId: string;
  type: 'deduction' | 'reversal';
  canonicalQuoteId: string;
  protocol: string;
  relatedOperationId?: string;
  actorUid: string;
  actorEmail: string;
  reason?: string;
  createdAt: string;
  items: StockOperationLineRecord[];
}

export interface CanonicalChangeHistoryEntry {
  id: string;
  timestamp: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  fromStatus: CanonicalQuoteStatus | null;
  toStatus: CanonicalQuoteStatus;
  reason?: string;
  requiresAuthorization: boolean;
  version: number;
  mutationId?: string;
}

export interface CanonicalSyncMeta {
  mirrorCollection: 'orders';
  mirrorDocId: string;
  mirrorStatus: MirrorSyncStatus;
  lastMirroredVersion: number;
  lastMirroredAt?: string;
  lastError?: string;
}

export interface CanonicalMigrationMeta {
  migratedAt: string;
  migratedBy: string;
  sourceCollection: 'solicitacoes_orcamento' | 'orders';
  fromSchemaVersion: number;
  legacySnapshot: Record<string, unknown>;
}

export interface CanonicalQuoteRecord {
  id: string;
  canonicalId: string;
  protocol: string;
  batchId?: string;
  batchCode?: string;
  batchIndex?: number;
  batchTotal?: number;
  batchLabel?: string;
  schemaVersion: number;
  version: number;
  lastMutationId?: string;
  origin: CanonicalOrigin;
  customer: CanonicalCustomer;
  vehicle: CanonicalVehicle;
  items: CanonicalItem[];
  itemsCount: number;
  catalogLinks: CanonicalCatalogLink[];
  canonicalStatus: CanonicalQuoteStatus;
  legacyStatus: string;
  proposal: CanonicalProposal;
  proposalVersions?: CanonicalProposalVersionSnapshot[];
  stockDeducted: boolean;
  activeStockOperationId?: string;
  lastStockReversalOperationId?: string;
  isSimulation?: boolean;
  createdAt: string;
  createdAtMs: number;
  updatedAt: string;
  updatedAtMs: number;
  displayCreatedAt: string;
  rawPartsText: string;
  changeHistory: CanonicalChangeHistoryEntry[];
  linkedOrderId?: string;
  recognizedDuplicateIds: string[];
  syncMeta: CanonicalSyncMeta;
  migrationMeta?: CanonicalMigrationMeta;
}

// =============================================================================
// UTILITÁRIOS DETERMINÍSTICOS DE ID, NORMALIZAÇÃO E SERIALIZAÇÃO DUAL
// =============================================================================

export function normalizeCanonicalDocId(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 128);
  return cleaned || `COT-${Date.now()}`;
}

export function parseSequentialQuoteNumber(codeOrId?: string | null): number | null {
  const cleaned = String(codeOrId || '').trim().toUpperCase();
  const match = cleaned.match(/^#?COT-(\d{1,7})(?:-V\d{1,3})?$/);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return parsed;
}

export function formatSequentialQuoteId(sequenceNumber: number): string {
  const safeNum = Math.max(1, Math.floor(Number(sequenceNumber) || 1));
  return `COT-${String(safeNum).padStart(4, '0')}`;
}

export function formatSequentialQuoteProtocol(sequenceNumber: number): string {
  return `#${formatSequentialQuoteId(sequenceNumber)}`;
}

export function getHighestSequentialQuoteNumber(
  records: ReadonlyArray<{
    id?: string;
    canonicalId?: string;
    protocol?: string;
    protocolo?: string;
  }>,
  persistedLastCode = 0
): number {
  let highest = Math.max(0, Math.floor(Number(persistedLastCode) || 0));
  for (const rec of records) {
    for (const candidate of [rec.id, rec.canonicalId, rec.protocol, rec.protocolo]) {
      const parsed = parseSequentialQuoteNumber(candidate);
      if (parsed !== null && parsed > highest) {
        highest = parsed;
      }
    }
  }
  return highest;
}

/**
 * Gera próximo código sequencial para itens avulsos:
 * - Peça avulsa: PC-AV-01, PC-AV-02, PC-AV-03...
 * - Serviço avulso: SVR-AV-01, SVR-AV-02, SVR-AV-03...
 */
export function getNextAdhocItemCode(
  existingItems: ReadonlyArray<{ sku?: string }>,
  itemType: 'part' | 'service'
): string {
  const prefix = itemType === 'service' ? 'SVR-AV' : 'PC-AV';
  const pattern =
    itemType === 'service'
      ? /^(?:SVR|SRV)-AV-(\d+)$/i
      : /^(?:PC|PECA)-AV-(\d+)$/i;

  let highest = 0;
  for (const item of existingItems) {
    const rawSku = String(item?.sku || '').trim();
    const match = rawSku.match(pattern);
    if (match) {
      const num = Number.parseInt(match[1], 10);
      if (Number.isFinite(num) && num > highest) {
        highest = num;
      }
    }
  }
  return `${prefix}-${String(highest + 1).padStart(2, '0')}`;
}

export function generateCanonicalQuoteId(
  _now: Date = new Date(),
  sequenceNumber?: number
): string {
  if (
    typeof sequenceNumber === 'number' &&
    Number.isFinite(sequenceNumber) &&
    sequenceNumber >= 1
  ) {
    return formatSequentialQuoteId(sequenceNumber);
  }
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, 'X');
  return `COT-${rand}`;
}

export function generateCanonicalProtocol(canonicalId: string): string {
  const clean = normalizeCanonicalDocId(canonicalId).toUpperCase();
  if (clean.startsWith('COT-')) {
    return `#${clean}`;
  }
  return `#COT-${clean.slice(0, 12)}`;
}

export function generateMutationId(prefix = 'mut'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizePhone55(rawPhone: unknown): string {
  const checked = validateBrazilianWhatsAppPhone(rawPhone);
  if (checked.valid && checked.e164Digits) {
    return checked.e164Digits;
  }
  // Nunca gera fallback fictício ('5511999999999'): retorna vazio quando inválido ou ausente.
  return '';
}

export function parseTimestampSafe(rawValue: unknown, fallbackMs?: number): {
  iso: string;
  ms: number;
  displayPtBr: string;
} {
  const toFormatted = (d: Date) => ({
    iso: d.toISOString(),
    ms: d.getTime(),
    displayPtBr: `${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR')}`,
  });

  if (typeof rawValue === 'number' && Number.isFinite(rawValue) && rawValue > 0) {
    return toFormatted(new Date(rawValue));
  }

  if (rawValue && typeof rawValue === 'object') {
    const obj = rawValue as { toDate?: () => Date; seconds?: number };
    if (typeof obj.toDate === 'function') {
      const d = obj.toDate();
      if (!Number.isNaN(d.getTime())) return toFormatted(d);
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      return toFormatted(new Date(obj.seconds * 1000));
    }
  }

  if (typeof rawValue === 'string' && rawValue.trim()) {
    const trimmed = rawValue.trim();
    const brMatch = trimmed.match(
      /(\d{2})\/(\d{2})\/(\d{4})(?:\s*(?:às|as|-|,)?\s*(\d{2}):(\d{2})(?::(\d{2}))?)?/i
    );
    if (brMatch) {
      const dt = new Date(
        Number(brMatch[3]),
        Number(brMatch[2]) - 1,
        Number(brMatch[1]),
        brMatch[4] ? Number(brMatch[4]) : 12,
        brMatch[5] ? Number(brMatch[5]) : 0,
        brMatch[6] ? Number(brMatch[6]) : 0
      );
      if (!Number.isNaN(dt.getTime())) {
        return toFormatted(dt);
      }
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) {
      return toFormatted(new Date(parsed));
    }
  }

  return toFormatted(new Date(fallbackMs && fallbackMs > 0 ? fallbackMs : Date.now()));
}

export function deriveCatalogLinks(
  items: ReadonlyArray<CanonicalItem>
): CanonicalCatalogLink[] {
  const links: CanonicalCatalogLink[] = [];
  for (const item of items) {
    if (item.itemType === 'service') continue;
    if (item.catalogProductId || item.catalogSku) {
      links.push({
        productId: String(item.catalogProductId || item.catalogSku).slice(0, 128),
        sku: String(item.catalogSku || item.catalogProductId || item.sku).slice(0, 64),
        itemName: String(item.name || 'Peça').slice(0, 200),
        quantity:
          Number.isFinite(Number(item.quantity)) && Number(item.quantity) > 0
            ? Math.max(MIN_LINE_QUANTITY, roundQuantity(Number(item.quantity), 4))
            : 1,
      });
    }
  }
  return links.slice(0, MAX_CANONICAL_ITEMS);
}

export function computeCanonicalProposalTotals(
  items: ReadonlyArray<CanonicalItem>,
  discountPercent = 0,
  freightCost = 0,
  supplierCost = 0,
  profitMarginPercent = 35
): {
  itemsSubtotal: number;
  partsSubtotal: number;
  servicesSubtotal: number;
  discountPercent: number;
  discountAmount: number;
  freightCost: number;
  finalTotal: number;
  supplierCost: number;
  profitMarginPercent: number;
  internalCostTotal: number;
  grossProfit: number;
  effectiveMarginPercent: number;
  isBelowCost: boolean;
} {
  const safeDiscount = Number.isFinite(Number(discountPercent))
    ? Math.min(100, Math.max(0, Number(discountPercent)))
    : 0;
  const safeFreight = Number.isFinite(Number(freightCost))
    ? Math.min(10000000, Math.max(0, Number(freightCost)))
    : 0;
  const safeSupplier = Number.isFinite(Number(supplierCost))
    ? Math.min(10000000, Math.max(0, Number(supplierCost)))
    : 0;
  const safeMargin = Number.isFinite(Number(profitMarginPercent))
    ? Math.min(10000, Math.max(0, Number(profitMarginPercent)))
    : 35;

  const pricedLines = items.map((it, idx) => ({
    lineId: ensureQuoteLineId(it.lineId, idx),
    sku: String(it.sku || `PECA-${idx + 1}`),
    name: String(it.name || `Peça #${idx + 1}`),
    quantity:
      Number.isFinite(Number(it.quantity)) && Number(it.quantity) > 0
        ? Math.max(MIN_LINE_QUANTITY, roundQuantity(Number(it.quantity), 4))
        : 1,
    unitPrice:
      Number.isFinite(Number(it.unitPrice)) && Number(it.unitPrice) >= 0
        ? Number(it.unitPrice)
        : 0,
    unitCost:
      Number.isFinite(Number(it.unitCost)) && Number(it.unitCost) >= 0
        ? Number(it.unitCost)
        : 0,
    madeToOrder: it.itemType === 'service' ? true : Boolean(it.madeToOrder),
    itemType: it.itemType === 'service' ? ('service' as const) : ('part' as const),
    brand: it.brand,
    serviceId: it.serviceId,
  }));

  const summary = calculateProposalFinancials(
    pricedLines.length > 0
      ? pricedLines
      : [{ lineId: 'line-1', sku: 'PECA-1', name: 'Item', quantity: 1, unitPrice: 0 }],
    safeDiscount,
    safeFreight
  );

  const effectiveInternalCost =
    summary.internalCostTotal > 0 ? summary.internalCostTotal : safeSupplier;
  const effectiveGrossProfit =
    summary.internalCostTotal > 0
      ? summary.grossProfit
      : Number((summary.netItemsTotal - safeSupplier).toFixed(2));
  const effectiveMargin =
    summary.internalCostTotal > 0
      ? summary.effectiveMarginPercent
      : summary.netItemsTotal > 0 && safeSupplier > 0
        ? Math.round((effectiveGrossProfit / summary.netItemsTotal) * 10000) / 100
        : safeMargin;

  return {
    itemsSubtotal: items.length > 0 ? summary.itemsSubtotal : 0,
    partsSubtotal: items.length > 0 ? summary.partsSubtotal : 0,
    servicesSubtotal: items.length > 0 ? summary.servicesSubtotal : 0,
    discountPercent: summary.discountPercent,
    discountAmount: items.length > 0 ? summary.discountAmount : 0,
    freightCost: summary.freightCost,
    finalTotal: items.length > 0 ? summary.finalTotal : summary.freightCost,
    supplierCost: effectiveInternalCost,
    profitMarginPercent: safeMargin,
    internalCostTotal: summary.internalCostTotal,
    grossProfit: effectiveGrossProfit,
    effectiveMarginPercent: effectiveMargin,
    isBelowCost: summary.isBelowCost,
  };
}

function parseFreeTextPartsToCanonicalItems(
  rawText: string,
  precosItens?: Record<string, number>,
  fallbackSinglePrice = 0
): CanonicalItem[] {
  const clean = String(rawText || '').trim();
  if (!clean) {
    return [
      {
        lineId: 'line-1',
        sku: 'PECA-1',
        name: 'Peça automotiva solicitada',
        quantity: 1,
        unitPrice: fallbackSinglePrice > 0 ? fallbackSinglePrice : 0,
      },
    ];
  }

  const segments = clean
    .split(/\s*\|\s*|\r?\n|\s*;\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length <= 1) {
    const name = (segments[0] || clean).replace(/^\d+[\.\)\-]\s*/, '').trim() || clean;
    const saved =
      precosItens?.['line-1'] ??
      precosItens?.['PECA-1'] ??
      precosItens?.['ITEM-1'] ??
      precosItens?.['PEÇA-SOLICITADA'] ??
      precosItens?.['COT-MURAL'];
    return [
      {
        lineId: 'line-1',
        sku: 'PECA-1',
        name: name.slice(0, 200),
        quantity: 1,
        unitPrice:
          typeof saved === 'number' && Number.isFinite(saved) && saved >= 0
            ? Number(saved.toFixed(2))
            : fallbackSinglePrice > 0
            ? Number(fallbackSinglePrice.toFixed(2))
            : 0,
      },
    ];
  }

  return segments.slice(0, MAX_CANONICAL_ITEMS).map((seg, idx) => {
    const lineId = `line-${idx + 1}`;
    const sku = `PECA-${idx + 1}`;
    const saved =
      precosItens?.[lineId] ?? precosItens?.[sku] ?? precosItens?.[`ITEM-${idx + 1}`];
    return {
      lineId,
      sku,
      name: (seg.replace(/^\d+[\.\)\-]\s*/, '').trim() || seg).slice(0, 200),
      quantity: 1,
      unitPrice:
        typeof saved === 'number' && Number.isFinite(saved) && saved >= 0
          ? Number(saved.toFixed(2))
          : 0,
    };
  });
}

function extractCanonicalVehicle(raw: Record<string, unknown>): CanonicalVehicle {
  if (raw.vehicle && typeof raw.vehicle === 'object' && !Array.isArray(raw.vehicle)) {
    const v = raw.vehicle as Record<string, unknown>;
    const model = typeof v.model === 'string' && v.model.trim() ? v.model.trim().slice(0, 160) : undefined;
    const engine = typeof v.engine === 'string' && v.engine.trim() ? v.engine.trim().slice(0, 80) : undefined;
    const year =
      typeof v.year === 'string' || typeof v.year === 'number'
        ? String(v.year).trim().slice(0, 40)
        : undefined;
    const licensePlate =
      typeof v.licensePlate === 'string' && v.licensePlate.trim()
        ? v.licensePlate.trim().slice(0, 40)
        : undefined;
    const chassis =
      typeof v.chassis === 'string' && v.chassis.trim()
        ? v.chassis.trim().slice(0, 80)
        : undefined;
    const summaryCandidate =
      typeof v.summary === 'string' && v.summary.trim()
        ? v.summary.trim()
        : [
            model,
            engine ? `Motor ${engine}` : null,
            year ? `Ano ${year}` : null,
            licensePlate ? `Placa ${licensePlate}` : null,
            chassis ? `Chassi ${chassis}` : null,
          ]
            .filter(Boolean)
            .join(' · ');

    return {
      summary: (summaryCandidate || 'Veículo/Máquina sob consulta').slice(0, 500),
      ...(model ? { model } : {}),
      ...(engine ? { engine } : {}),
      ...(year ? { year } : {}),
      ...(licensePlate ? { licensePlate } : {}),
      ...(chassis ? { chassis } : {}),
    };
  }

  const nested =
    raw.veiculo && typeof raw.veiculo === 'object' && !Array.isArray(raw.veiculo)
      ? (raw.veiculo as Record<string, unknown>)
      : raw.dados_veiculo &&
        typeof raw.dados_veiculo === 'object' &&
        !Array.isArray(raw.dados_veiculo)
      ? (raw.dados_veiculo as Record<string, unknown>)
      : null;

  const model = String(
    raw.modelo || nested?.modelo || nested?.model || nested?.nome || ''
  )
    .trim()
    .slice(0, 160);
  const engine = String(
    raw.motor || nested?.motor || nested?.engine || ''
  )
    .trim()
    .slice(0, 80);
  const year = String(raw.ano || nested?.ano || nested?.year || '')
    .trim()
    .slice(0, 40);
  const licensePlate = String(raw.placa || nested?.placa || nested?.plate || '')
    .trim()
    .slice(0, 40);
  const chassis = String(raw.chassi || nested?.chassi || nested?.chassis || '')
    .trim()
    .slice(0, 80);

  let summary = '';
  for (const candidate of [
    raw.dados_veiculo,
    raw.vehicleInfo,
    raw.vehicle,
    raw.veiculo,
    raw.machine,
  ]) {
    if (
      typeof candidate === 'string' &&
      candidate.trim() &&
      candidate.trim() !== '[object Object]'
    ) {
      summary = candidate.trim();
      break;
    }
  }

  if (!summary && nested) {
    summary = [
      nested.marca || nested.brand,
      nested.modelo || nested.model || nested.nome,
      engine ? `Motor ${engine}` : null,
      year ? `Ano ${year}` : null,
      licensePlate ? `Placa ${licensePlate}` : null,
      chassis ? `Chassi ${chassis}` : null,
    ]
      .filter(Boolean)
      .map((x) => String(x).trim())
      .join(' · ');
  }

  if (!summary && (model || engine || year || licensePlate || chassis)) {
    summary = [
      model || null,
      engine ? `Motor ${engine}` : null,
      year ? `Ano ${year}` : null,
      licensePlate ? `Placa ${licensePlate}` : null,
      chassis ? `Chassi ${chassis}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
  }

  return {
    summary: (summary || 'Veículo/Máquina sob consulta').slice(0, 500),
    ...(model ? { model } : {}),
    ...(engine ? { engine } : {}),
    ...(year ? { year } : {}),
    ...(licensePlate ? { licensePlate } : {}),
    ...(chassis ? { chassis } : {}),
  };
}

function normalizeOrigin(raw: Record<string, unknown>, sourceCollection: 'solicitacoes_orcamento' | 'orders'): CanonicalOrigin {
  const candidate = String(raw.origin || raw.origem || raw.source || '')
    .toLowerCase()
    .trim();
  if (candidate === 'erp_manual' || candidate.includes('manual') || candidate.includes('erp')) {
    return 'erp_manual';
  }
  if (candidate === 'whatsapp_balcao' || candidate.includes('whatsapp') || candidate.includes('balcao')) {
    return 'whatsapp_balcao';
  }
  if (candidate === 'legacy_import' || candidate.includes('legacy') || candidate.includes('migr')) {
    return 'legacy_import';
  }
  if (candidate === 'site_landing' || candidate.includes('site') || candidate.includes('landing') || candidate.includes('loja')) {
    return 'site_landing';
  }
  return sourceCollection === 'orders' ? 'legacy_import' : 'site_landing';
}

function normalizeChangeHistory(rawHistory: unknown): CanonicalChangeHistoryEntry[] {
  if (!Array.isArray(rawHistory)) return [];
  const entries: CanonicalChangeHistoryEntry[] = [];
  for (let i = 0; i < Math.min(rawHistory.length, MAX_CHANGE_HISTORY_ENTRIES); i++) {
    const item = rawHistory[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const toStatus = mapLegacyStatusToCanonical(obj.toStatus).canonicalStatus;
    const fromStatus = obj.fromStatus
      ? mapLegacyStatusToCanonical(obj.fromStatus).canonicalStatus
      : null;
    entries.push({
      id: String(obj.id || `hist-${i + 1}`).slice(0, 80),
      timestamp: String(obj.timestamp || new Date().toISOString()).slice(0, 80),
      actorUid: String(obj.actorUid || 'system').slice(0, 128),
      actorEmail: String(obj.actorEmail || 'sistema@temdetudo').slice(0, 200),
      action: String(obj.action || 'Alteração registrada').slice(0, 160),
      fromStatus,
      toStatus,
      ...(typeof obj.reason === 'string' && obj.reason.trim()
        ? { reason: obj.reason.trim().slice(0, 500) }
        : {}),
      requiresAuthorization: Boolean(obj.requiresAuthorization ?? false),
      version: Math.max(1, Math.floor(Number(obj.version ?? 1) || 1)),
      ...(typeof obj.mutationId === 'string' && obj.mutationId.trim()
        ? { mutationId: obj.mutationId.trim().slice(0, 128) }
        : {}),
    });
  }
  return entries;
}

/**
 * Normaliza qualquer documento bruto vindo de `solicitacoes_orcamento` ou `orders`
 * (v1 legado do site, v1 do ERP ou v2 canônico) em um `CanonicalQuoteRecord` completo e sem perda.
 */
export function normalizeRawToCanonicalQuote(
  docId: string,
  raw: Record<string, unknown>,
  sourceCollection: 'solicitacoes_orcamento' | 'orders' = 'solicitacoes_orcamento'
): CanonicalQuoteRecord {
  const canonicalId = normalizeCanonicalDocId(
    String(raw.canonicalId || raw.solicitacaoId || raw.id || docId).replace(
      /^ord-from-/,
      ''
    )
  );

  const rawProtocol = String(
    raw.protocol ||
      raw.protocolo ||
      raw.orderCode ||
      generateCanonicalProtocol(canonicalId)
  ).trim();
  const protocol = (
    rawProtocol.startsWith('#') ? rawProtocol : `#${rawProtocol}`
  ).slice(0, 64);

  const schemaVersion = Math.max(
    1,
    Math.floor(Number(raw.schemaVersion ?? 1) || 1)
  );
  const version = Math.max(1, Math.floor(Number(raw.version ?? 1) || 1));

  // Cliente
  const customerObj =
    raw.customer && typeof raw.customer === 'object' && !Array.isArray(raw.customer)
      ? (raw.customer as Record<string, unknown>)
      : null;
  const legacyClienteObj =
    raw.cliente && typeof raw.cliente === 'object' && !Array.isArray(raw.cliente)
      ? (raw.cliente as Record<string, unknown>)
      : null;

  const customerName = String(
    customerObj?.name ||
      raw.nome_cliente ||
      raw.cliente_nome ||
      raw.customerName ||
      raw.name ||
      raw.clientName ||
      legacyClienteObj?.nome ||
      legacyClienteObj?.name ||
      'Cliente Balcão / Online'
  )
    .trim()
    .slice(0, 160);

  const rawPhone = String(
    customerObj?.phone ||
      raw.whatsapp ||
      raw.customerPhone ||
      raw.telefone ||
      raw.phone ||
      legacyClienteObj?.whatsapp ||
      legacyClienteObj?.telefone ||
      legacyClienteObj?.phone ||
      'Não informado'
  )
    .trim()
    .slice(0, 40);

  const customerEmail =
    typeof customerObj?.email === 'string' && customerObj.email.trim()
      ? customerObj.email.trim().slice(0, 200)
      : typeof legacyClienteObj?.email === 'string' && legacyClienteObj.email.trim()
      ? legacyClienteObj.email.trim().slice(0, 200)
      : undefined;

  const cityState = String(
    customerObj?.cityState ||
      raw.cityState ||
      raw.customerCity ||
      raw.cidade ||
      raw.city ||
      'Solicitação Direta / Loja'
  )
    .trim()
    .slice(0, 120);

  const vehicle = extractCanonicalVehicle(raw);

  // Preços legados por item
  const precosItens: Record<string, number> = {};
  if (
    raw.precos_itens &&
    typeof raw.precos_itens === 'object' &&
    !Array.isArray(raw.precos_itens)
  ) {
    for (const [k, v] of Object.entries(raw.precos_itens as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) {
        precosItens[k] = Number(n.toFixed(2));
      }
    }
  }

  // Itens estruturados (v2 `items`, legado `itens_proposta`, ou texto livre `peca_solicitada`)
  const rawItemsSource = Array.isArray(raw.items) && raw.items.length > 0
    ? raw.items
    : Array.isArray(raw.itens_proposta) && raw.itens_proposta.length > 0
    ? raw.itens_proposta
    : Array.isArray(raw.itens) && raw.itens.length > 0
    ? raw.itens
    : null;

  const rawPartsTextCandidate =
    typeof raw.rawPartsText === 'string' && raw.rawPartsText.trim()
      ? raw.rawPartsText.trim()
      : typeof raw.peca_solicitada === 'string' && raw.peca_solicitada.trim()
      ? raw.peca_solicitada.trim()
      : typeof raw.itemsSummary === 'string' && raw.itemsSummary.trim()
      ? raw.itemsSummary.trim()
      : typeof raw.peca === 'string' && raw.peca.trim()
      ? raw.peca.trim()
      : typeof raw.productName === 'string' && raw.productName.trim()
      ? raw.productName.trim()
      : '';

  let items: CanonicalItem[] = [];
  if (rawItemsSource) {
    items = rawItemsSource
      .slice(0, MAX_CANONICAL_ITEMS)
      .map((entry, idx): CanonicalItem => {
        if (typeof entry === 'string') {
          const lineId = `line-${idx + 1}`;
          return {
            lineId,
            sku: `PECA-${idx + 1}`,
            name: entry.trim().slice(0, 200) || `Peça #${idx + 1}`,
            quantity: 1,
            unitPrice: precosItens[lineId] ?? precosItens[`PECA-${idx + 1}`] ?? 0,
          };
        }
        const obj = (entry && typeof entry === 'object'
          ? entry
          : {}) as Record<string, unknown>;
        const lineId = ensureQuoteLineId(obj.lineId, idx);
        const sku = String(obj.sku || obj.id || `PECA-${idx + 1}`)
          .trim()
          .slice(0, 64);
        // Prioriza unitPrice próprio da linha (ou chave por lineId), evitando colisão de SKUs duplicados
        const rawUnitPrice =
          obj.unitPrice ?? obj.price ?? precosItens[lineId] ?? precosItens[sku] ?? 0;
        const unitPrice = Math.max(0, Number(rawUnitPrice) || 0);
        const rawUnitCost = Number(obj.unitCost ?? 0);
        const unitCost =
          Number.isFinite(rawUnitCost) && rawUnitCost >= 0
            ? Number(rawUnitCost.toFixed(2))
            : undefined;
        const itemType: 'part' | 'service' | undefined =
          obj.itemType === 'service'
            ? 'service'
            : obj.itemType === 'part'
              ? 'part'
              : undefined;
        return {
          lineId,
          sku,
          name: String(
            obj.name || obj.nome || obj.title || obj.peca || `Peça #${idx + 1}`
          )
            .trim()
            .slice(0, 200),
          ...(typeof obj.description === 'string' && obj.description.trim()
            ? { description: obj.description.trim().slice(0, 500) }
            : typeof obj.descricao === 'string' && obj.descricao.trim()
              ? { description: obj.descricao.trim().slice(0, 500) }
              : {}),
          quantity:
            Number.isFinite(Number(obj.quantity ?? obj.qty ?? 1)) &&
            Number(obj.quantity ?? obj.qty ?? 1) > 0
              ? Math.max(
                  MIN_LINE_QUANTITY,
                  roundQuantity(Number(obj.quantity ?? obj.qty ?? 1), 4)
                )
              : 1,
          unitPrice: Number(unitPrice.toFixed(2)),
          ...(typeof unitCost === 'number' && unitCost > 0 ? { unitCost } : {}),
          ...(itemType === 'service'
            ? { madeToOrder: true, itemType: 'service' as const }
            : typeof obj.madeToOrder === 'boolean'
              ? { madeToOrder: obj.madeToOrder }
              : {}),
          ...(itemType === 'part' ? { itemType: 'part' as const } : {}),
          ...(typeof obj.brand === 'string' && obj.brand.trim()
            ? { brand: obj.brand.trim().slice(0, 60) }
            : {}),
          ...(typeof obj.serviceId === 'string' && obj.serviceId.trim()
            ? { serviceId: obj.serviceId.trim().slice(0, 128) }
            : {}),
          ...(itemType !== 'service' &&
          typeof obj.catalogProductId === 'string' &&
          obj.catalogProductId.trim()
            ? { catalogProductId: obj.catalogProductId.trim().slice(0, 128) }
            : {}),
          ...(itemType !== 'service' &&
          typeof obj.catalogSku === 'string' &&
          obj.catalogSku.trim()
            ? { catalogSku: obj.catalogSku.trim().slice(0, 64) }
            : {}),
        };
      });
  } else {
    const fallbackSinglePrice = Math.max(0, Number(raw.preco_final ?? 0) || 0);
    items = parseFreeTextPartsToCanonicalItems(
      rawPartsTextCandidate,
      precosItens,
      fallbackSinglePrice
    );
  }

  const itemsCount = Math.min(
    10000,
    Math.max(
      1,
      roundQuantity(
        items.reduce(
          (acc, it) => acc + Math.max(MIN_LINE_QUANTITY, it.quantity || 1),
          0
        ),
        4
      )
    )
  );

  const rawPartsText = (
    rawPartsTextCandidate || items.map((it) => it.name).join(' | ')
  ).slice(0, 5000);

  const catalogLinks = deriveCatalogLinks(items);

  // Status canônico e preservação lossless do legado
  const { canonicalStatus, legacyStatusPreserved } = mapLegacyStatusToCanonical(
    raw.legacyStatus ?? raw.status,
    raw.canonicalStatus
  );

  // Proposta comercial / financeira
  const proposalObj =
    raw.proposal && typeof raw.proposal === 'object' && !Array.isArray(raw.proposal)
      ? (raw.proposal as Record<string, unknown>)
      : null;

  const discountPercent = Number(
    proposalObj?.discountPercent ??
      raw.desconto_percentual ??
      raw.discountPercent ??
      raw.desconto ??
      0
  );
  const freightCost = Number(
    proposalObj?.freightCost ?? raw.frete ?? raw.freightCost ?? 0
  );
  const supplierCost = Number(
    proposalObj?.supplierCost ?? raw.custo_fornecedor ?? 0
  );
  const profitMarginPercent = Number(
    proposalObj?.profitMarginPercent ?? raw.margem_lucro ?? 35
  );

  const totals = computeCanonicalProposalTotals(
    items,
    discountPercent,
    freightCost,
    supplierCost,
    profitMarginPercent
  );

  const explicitFinalTotal = Number(
    proposalObj?.finalTotal ?? raw.preco_final ?? 0
  );
  const finalTotal =
    totals.itemsSubtotal > 0 || totals.freightCost > 0
      ? totals.finalTotal
      : Number.isFinite(explicitFinalTotal) && explicitFinalTotal > 0
      ? Number(explicitFinalTotal.toFixed(2))
      : 0;

  const paymentTerms =
    typeof proposalObj?.paymentTerms === 'string' && proposalObj.paymentTerms.trim()
      ? proposalObj.paymentTerms.trim().slice(0, 240)
      : typeof raw.condicoes_pagamento === 'string' && raw.condicoes_pagamento.trim()
      ? raw.condicoes_pagamento.trim().slice(0, 240)
      : typeof raw.paymentTerms === 'string' && raw.paymentTerms.trim()
      ? raw.paymentTerms.trim().slice(0, 240)
      : undefined;

  const deliveryLeadTime =
    typeof proposalObj?.deliveryLeadTime === 'string' &&
    proposalObj.deliveryLeadTime.trim()
      ? proposalObj.deliveryLeadTime.trim().slice(0, 240)
      : typeof raw.prazo_entrega === 'string' && raw.prazo_entrega.trim()
      ? raw.prazo_entrega.trim().slice(0, 240)
      : typeof raw.deliveryLeadTime === 'string' && raw.deliveryLeadTime.trim()
      ? raw.deliveryLeadTime.trim().slice(0, 240)
      : undefined;

  const notes =
    typeof proposalObj?.notes === 'string' && proposalObj.notes.trim()
      ? proposalObj.notes.trim().slice(0, 1000)
      : typeof raw.observacoes === 'string' && raw.observacoes.trim()
      ? raw.observacoes.trim().slice(0, 1000)
      : typeof raw.notes === 'string' && raw.notes.trim()
      ? raw.notes.trim().slice(0, 1000)
      : undefined;

  const createdTs = parseTimestampSafe(
    raw.createdAt ?? raw.data_criacao ?? raw.timestamp_ms ?? raw.createdAtMs,
    typeof raw.timestamp_ms === 'number' ? raw.timestamp_ms : undefined
  );
  const updatedTs = parseTimestampSafe(
    raw.updatedAt ?? raw.data_atualizacao ?? raw.updatedAtMs ?? createdTs.iso,
    createdTs.ms
  );

  const syncMetaObj =
    raw.syncMeta && typeof raw.syncMeta === 'object' && !Array.isArray(raw.syncMeta)
      ? (raw.syncMeta as Record<string, unknown>)
      : null;

  const mirrorStatus: MirrorSyncStatus =
    syncMetaObj?.mirrorStatus === 'synced' ||
    syncMetaObj?.mirrorStatus === 'pending_recovery' ||
    syncMetaObj?.mirrorStatus === 'legacy_unmirrored'
      ? syncMetaObj.mirrorStatus
      : schemaVersion >= 2
      ? 'synced'
      : 'legacy_unmirrored';

  const syncMeta: CanonicalSyncMeta = {
    mirrorCollection: 'orders',
    mirrorDocId: String(syncMetaObj?.mirrorDocId || canonicalId).slice(0, 128),
    mirrorStatus,
    lastMirroredVersion: Math.max(
      0,
      Math.floor(Number(syncMetaObj?.lastMirroredVersion ?? 0) || 0)
    ),
    ...(typeof syncMetaObj?.lastMirroredAt === 'string'
      ? { lastMirroredAt: syncMetaObj.lastMirroredAt.slice(0, 80) }
      : {}),
    ...(typeof syncMetaObj?.lastError === 'string' && syncMetaObj.lastError
      ? { lastError: syncMetaObj.lastError.slice(0, 300) }
      : {}),
  };

  const recognizedDuplicateIds: string[] = Array.isArray(raw.recognizedDuplicateIds)
    ? raw.recognizedDuplicateIds
        .map((x) => String(x || '').trim())
        .filter(Boolean)
        .slice(0, MAX_RECOGNIZED_DUPLICATES)
    : [];

  let migrationMeta: CanonicalMigrationMeta | undefined;
  if (
    raw.migrationMeta &&
    typeof raw.migrationMeta === 'object' &&
    !Array.isArray(raw.migrationMeta)
  ) {
    const mm = raw.migrationMeta as Record<string, unknown>;
    if (
      mm.legacySnapshot &&
      typeof mm.legacySnapshot === 'object' &&
      !Array.isArray(mm.legacySnapshot)
    ) {
      migrationMeta = {
        migratedAt: String(mm.migratedAt || updatedTs.iso).slice(0, 80),
        migratedBy: String(mm.migratedBy || 'admin').slice(0, 200),
        sourceCollection:
          mm.sourceCollection === 'orders' ? 'orders' : 'solicitacoes_orcamento',
        fromSchemaVersion: Math.max(
          1,
          Math.floor(Number(mm.fromSchemaVersion ?? 1) || 1)
        ),
        legacySnapshot: mm.legacySnapshot as Record<string, unknown>,
      };
    }
  }

  const rawProposalVersions: CanonicalProposalVersionSnapshot[] = Array.isArray(
    raw.proposalVersions
  )
    ? raw.proposalVersions
        .slice(-MAX_PROPOSAL_VERSIONS)
        .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
        .map((v, vIdx) => ({
          versionNumber: Math.max(
            1,
            Math.floor(Number(v.versionNumber ?? vIdx + 1) || vIdx + 1)
          ),
          savedAt: String(v.savedAt || updatedTs.iso).slice(0, 80),
          savedByUid: String(v.savedByUid || 'system').slice(0, 128),
          savedByEmail: String(v.savedByEmail || 'sistema@temdetudo').slice(0, 200),
          targetStatus: mapLegacyStatusToCanonical(v.targetStatus).canonicalStatus,
          items: Array.isArray(v.items)
            ? (v.items as Record<string, unknown>[])
                .slice(0, MAX_CANONICAL_ITEMS)
                .map((it, iIdx) => ({
                  lineId: ensureQuoteLineId(it?.lineId, iIdx),
                  sku: String(it?.sku || `PECA-${iIdx + 1}`).slice(0, 64),
                  name: String(it?.name || `Peça #${iIdx + 1}`).slice(0, 200),
                  ...(typeof it?.description === 'string' && it.description.trim()
                    ? { description: it.description.trim().slice(0, 500) }
                    : {}),
                  quantity:
                    Number.isFinite(Number(it?.quantity ?? 1)) &&
                    Number(it?.quantity ?? 1) > 0
                      ? Math.max(
                          MIN_LINE_QUANTITY,
                          roundQuantity(Number(it?.quantity ?? 1), 4)
                        )
                      : 1,
                  unitPrice: Math.max(0, Number(it?.unitPrice ?? 0) || 0),
                  ...(Number(it?.unitCost) > 0
                    ? { unitCost: Number(Number(it.unitCost).toFixed(2)) }
                    : {}),
                  ...(typeof it?.madeToOrder === 'boolean'
                    ? { madeToOrder: it.madeToOrder }
                    : {}),
                }))
            : [],
          itemsSubtotal: Math.max(0, Number(v.itemsSubtotal ?? 0) || 0),
          discountPercent: Math.min(100, Math.max(0, Number(v.discountPercent ?? 0) || 0)),
          discountAmount: Math.max(0, Number(v.discountAmount ?? 0) || 0),
          freightCost: Math.max(0, Number(v.freightCost ?? 0) || 0),
          finalTotal: Math.max(0, Number(v.finalTotal ?? 0) || 0),
          internalCostTotal: Math.max(0, Number(v.internalCostTotal ?? 0) || 0),
          grossProfit: Number.isFinite(Number(v.grossProfit)) ? Number(v.grossProfit) : 0,
          effectiveMarginPercent: Number.isFinite(Number(v.effectiveMarginPercent))
            ? Number(v.effectiveMarginPercent)
            : 0,
          isBelowCost: Boolean(v.isBelowCost ?? false),
          ...(typeof v.paymentTerms === 'string' && v.paymentTerms
            ? { paymentTerms: v.paymentTerms.slice(0, 240) }
            : {}),
          ...(typeof v.deliveryLeadTime === 'string' && v.deliveryLeadTime
            ? { deliveryLeadTime: v.deliveryLeadTime.slice(0, 240) }
            : {}),
          ...(typeof v.notes === 'string' && v.notes
            ? { notes: v.notes.slice(0, 1000) }
            : {}),
          ...(typeof v.mutationId === 'string' && v.mutationId
            ? { mutationId: v.mutationId.slice(0, 128) }
            : {}),
        }))
    : [];

  const rawBatchId =
    typeof raw.batchId === 'string' && raw.batchId.trim()
      ? normalizeCanonicalDocId(raw.batchId).slice(0, 128)
      : undefined;
  const rawBatchCode =
    typeof raw.batchCode === 'string' && raw.batchCode.trim()
      ? raw.batchCode.trim().slice(0, 64)
      : undefined;
  const rawBatchIndex =
    typeof raw.batchIndex === 'number' &&
    Number.isFinite(raw.batchIndex) &&
    raw.batchIndex >= 1
      ? Math.min(500, Math.floor(raw.batchIndex))
      : undefined;
  const rawBatchTotal =
    typeof raw.batchTotal === 'number' &&
    Number.isFinite(raw.batchTotal) &&
    raw.batchTotal >= 1
      ? Math.min(500, Math.floor(raw.batchTotal))
      : undefined;
  const rawBatchLabel =
    typeof raw.batchLabel === 'string' && raw.batchLabel.trim()
      ? raw.batchLabel.trim().slice(0, 160)
      : undefined;

  return {
    id: canonicalId,
    canonicalId,
    protocol,
    ...(rawBatchId ? { batchId: rawBatchId } : {}),
    ...(rawBatchCode ? { batchCode: rawBatchCode } : {}),
    ...(rawBatchIndex ? { batchIndex: rawBatchIndex } : {}),
    ...(rawBatchTotal ? { batchTotal: rawBatchTotal } : {}),
    ...(rawBatchLabel ? { batchLabel: rawBatchLabel } : {}),
    schemaVersion,
    version,
    ...(typeof raw.lastMutationId === 'string' && raw.lastMutationId.trim()
      ? { lastMutationId: raw.lastMutationId.trim().slice(0, 128) }
      : {}),
    origin: normalizeOrigin(raw, sourceCollection),
    customer: {
      name: customerName,
      phone: rawPhone,
      phoneNormalized55: normalizePhone55(rawPhone),
      ...(customerEmail ? { email: customerEmail } : {}),
      cityState,
      ...(typeof customerObj?.document === 'string' && customerObj.document.trim()
        ? { document: customerObj.document.trim().slice(0, 40) }
        : {}),
      ...(typeof customerObj?.contactName === 'string' && customerObj.contactName.trim()
        ? { contactName: customerObj.contactName.trim().slice(0, 120) }
        : {}),
      ...(typeof customerObj?.address === 'string' && customerObj.address.trim()
        ? { address: customerObj.address.trim().slice(0, 200) }
        : {}),
      ...(typeof customerObj?.neighborhood === 'string' && customerObj.neighborhood.trim()
        ? { neighborhood: customerObj.neighborhood.trim().slice(0, 100) }
        : {}),
      ...(typeof customerObj?.zipCode === 'string' && customerObj.zipCode.trim()
        ? { zipCode: customerObj.zipCode.trim().slice(0, 20) }
        : {}),
    },
    vehicle,
    items,
    itemsCount,
    catalogLinks,
    canonicalStatus,
    legacyStatus: legacyStatusPreserved,
    proposal: {
      itemsSubtotal: totals.itemsSubtotal,
      partsSubtotal: totals.partsSubtotal,
      servicesSubtotal: totals.servicesSubtotal,
      discountPercent: totals.discountPercent,
      discountAmount: totals.discountAmount,
      freightCost: totals.freightCost,
      finalTotal,
      supplierCost: totals.supplierCost,
      profitMarginPercent: totals.profitMarginPercent,
      internalCostTotal: totals.internalCostTotal,
      grossProfit: totals.grossProfit,
      effectiveMarginPercent: totals.effectiveMarginPercent,
      isBelowCost: totals.isBelowCost,
      ...(typeof proposalObj?.proposalVersionNumber === 'number' &&
      proposalObj.proposalVersionNumber > 0
        ? { proposalVersionNumber: Math.floor(proposalObj.proposalVersionNumber) }
        : rawProposalVersions.length > 0
          ? { proposalVersionNumber: rawProposalVersions.length }
          : {}),
      ...(paymentTerms ? { paymentTerms } : {}),
      ...(deliveryLeadTime ? { deliveryLeadTime } : {}),
      ...(notes ? { notes } : {}),
      ...(typeof proposalObj?.sellerName === 'string' && proposalObj.sellerName.trim()
        ? { sellerName: proposalObj.sellerName.trim().slice(0, 80) }
        : {}),
      ...(typeof proposalObj?.validityDate === 'string' && proposalObj.validityDate.trim()
        ? { validityDate: proposalObj.validityDate.trim().slice(0, 40) }
        : {}),
      ...(typeof proposalObj?.invoicePaymentType === 'string' &&
      proposalObj.invoicePaymentType.trim()
        ? { invoicePaymentType: proposalObj.invoicePaymentType.trim().slice(0, 120) }
        : {}),
      ...(typeof proposalObj?.paymentInstallments === 'number' &&
      Number.isFinite(proposalObj.paymentInstallments) &&
      proposalObj.paymentInstallments >= 1 &&
      proposalObj.paymentInstallments <= 12
        ? { paymentInstallments: Math.floor(proposalObj.paymentInstallments) }
        : {}),
      ...(typeof proposalObj?.paymentCardBrand === 'string' &&
      proposalObj.paymentCardBrand.trim()
        ? { paymentCardBrand: proposalObj.paymentCardBrand.trim().slice(0, 60) }
        : {}),
      ...(typeof proposalObj?.invoiceDescription === 'string' &&
      proposalObj.invoiceDescription.trim()
        ? { invoiceDescription: proposalObj.invoiceDescription.trim().slice(0, 160) }
        : {}),
      ...(typeof proposalObj?.nfeNumber === 'string' && proposalObj.nfeNumber.trim()
        ? { nfeNumber: proposalObj.nfeNumber.trim().slice(0, 60) }
        : {}),
      ...(proposalObj?.nfeStatus === 'nao_emitida' ||
      proposalObj?.nfeStatus === 'solicitada' ||
      proposalObj?.nfeStatus === 'emitida'
        ? { nfeStatus: proposalObj.nfeStatus }
        : {}),
      ...(typeof proposalObj?.operationNatureId === 'string' &&
      proposalObj.operationNatureId.trim()
        ? { operationNatureId: proposalObj.operationNatureId.trim().slice(0, 128) }
        : {}),
      ...(typeof proposalObj?.operationNatureDescription === 'string' &&
      proposalObj.operationNatureDescription.trim()
        ? {
            operationNatureDescription: proposalObj.operationNatureDescription
              .trim()
              .slice(0, 200),
          }
        : {}),
      ...(typeof proposalObj?.operationCfop === 'string' &&
      proposalObj.operationCfop.trim()
        ? { operationCfop: proposalObj.operationCfop.trim().slice(0, 10) }
        : {}),
      ...(proposalObj?.operationNatureType === 'peca' ||
      proposalObj?.operationNatureType === 'servico' ||
      proposalObj?.operationNatureType === 'ambos'
        ? { operationNatureType: proposalObj.operationNatureType }
        : {}),
      ...(typeof proposalObj?.preparedAt === 'string'
        ? { preparedAt: proposalObj.preparedAt.slice(0, 80) }
        : {}),
      ...(typeof proposalObj?.availableAt === 'string'
        ? { availableAt: proposalObj.availableAt.slice(0, 80) }
        : {}),
      ...(typeof proposalObj?.sentConfirmedAt === 'string'
        ? { sentConfirmedAt: proposalObj.sentConfirmedAt.slice(0, 80) }
        : {}),
      ...(typeof proposalObj?.sentConfirmedBy === 'string'
        ? { sentConfirmedBy: proposalObj.sentConfirmedBy.slice(0, 200) }
        : {}),
      ...(proposalObj?.sentConfirmedChannel === 'whatsapp_manual_confirmed' ||
      proposalObj?.sentConfirmedChannel === 'manual_confirmed'
        ? { sentConfirmedChannel: proposalObj.sentConfirmedChannel }
        : {}),
    },
    ...(rawProposalVersions.length > 0 ? { proposalVersions: rawProposalVersions } : {}),
    stockDeducted: Boolean(raw.stockDeducted ?? raw.estoque_baixado ?? false),
    ...(typeof raw.activeStockOperationId === 'string' && raw.activeStockOperationId.trim()
      ? { activeStockOperationId: raw.activeStockOperationId.trim().slice(0, 128) }
      : {}),
    ...(typeof raw.lastStockReversalOperationId === 'string' &&
    raw.lastStockReversalOperationId.trim()
      ? {
          lastStockReversalOperationId: raw.lastStockReversalOperationId
            .trim()
            .slice(0, 128),
        }
      : {}),
    ...(typeof raw.isSimulation === 'boolean' ? { isSimulation: raw.isSimulation } : {}),
    createdAt: createdTs.iso,
    createdAtMs: createdTs.ms,
    updatedAt: updatedTs.iso,
    updatedAtMs: updatedTs.ms,
    displayCreatedAt:
      typeof raw.horario_exibicao === 'string' && raw.horario_exibicao.trim()
        ? raw.horario_exibicao.trim().slice(0, 80)
        : createdTs.displayPtBr,
    rawPartsText,
    changeHistory: normalizeChangeHistory(raw.changeHistory),
    ...(typeof raw.linkedOrderId === 'string' && raw.linkedOrderId.trim()
      ? { linkedOrderId: raw.linkedOrderId.trim().slice(0, 128) }
      : {}),
    recognizedDuplicateIds,
    syncMeta,
    ...(migrationMeta ? { migrationMeta } : {}),
  };
}

/**
 * Serializa um `CanonicalQuoteRecord` para o documento canônico em `solicitacoes_orcamento/{id}`
 * mantendo 100% de compatibilidade dual (campos canônicos v2 + aliases v1 do site).
 */
export function serializeCanonicalToSolicitacaoDoc(
  record: CanonicalQuoteRecord
): Record<string, unknown> {
  const cleanId = normalizeCanonicalDocId(record.canonicalId || record.id);
  const safeItems = record.items.slice(0, MAX_CANONICAL_ITEMS).map((it, idx) => ({
    lineId: ensureQuoteLineId(it.lineId, idx),
    sku: String(it.sku || `PECA-${idx + 1}`).trim().slice(0, 64),
    name: String(it.name || 'Peça solicitada').trim().slice(0, 200),
    ...(it.description && String(it.description).trim()
      ? { description: String(it.description).trim().slice(0, 500) }
      : {}),
    quantity:
      Number.isFinite(Number(it.quantity)) && Number(it.quantity) > 0
        ? Math.max(MIN_LINE_QUANTITY, roundQuantity(Number(it.quantity), 4))
        : 1,
    unitPrice: Math.max(0, Number(Number(it.unitPrice ?? 0).toFixed(2)) || 0),
    ...(typeof it.unitCost === 'number' && Number.isFinite(it.unitCost) && it.unitCost > 0
      ? { unitCost: Number(it.unitCost.toFixed(2)) }
      : {}),
    ...(it.itemType === 'service'
      ? { madeToOrder: true, itemType: 'service' as const }
      : typeof it.madeToOrder === 'boolean'
        ? { madeToOrder: it.madeToOrder }
        : {}),
    ...(it.itemType === 'part' ? { itemType: 'part' as const } : {}),
    ...(it.brand ? { brand: String(it.brand).trim().slice(0, 60) } : {}),
    ...(it.serviceId ? { serviceId: String(it.serviceId).trim().slice(0, 128) } : {}),
    ...(it.itemType !== 'service' && it.catalogProductId
      ? { catalogProductId: String(it.catalogProductId).slice(0, 128) }
      : {}),
    ...(it.itemType !== 'service' && it.catalogSku
      ? { catalogSku: String(it.catalogSku).slice(0, 64) }
      : {}),
  }));

  // Indexa precos_itens por lineId (zero colisão entre SKUs duplicados)
  const precosItens: Record<string, number> = {};
  for (const it of safeItems) {
    precosItens[it.lineId] = it.unitPrice;
  }

  const legacyProjectedStatus = projectCanonicalToLegacySolicitacaoStatus(
    record.canonicalStatus
  );

  const safeHistory = record.changeHistory
    .slice(-MAX_CHANGE_HISTORY_ENTRIES)
    .map((entry) => ({
      id: entry.id.slice(0, 80),
      timestamp: entry.timestamp.slice(0, 80),
      actorUid: entry.actorUid.slice(0, 128),
      actorEmail: entry.actorEmail.slice(0, 200),
      action: entry.action.slice(0, 160),
      ...(entry.fromStatus ? { fromStatus: entry.fromStatus } : {}),
      toStatus: entry.toStatus,
      ...(entry.reason ? { reason: entry.reason.slice(0, 500) } : {}),
      requiresAuthorization: Boolean(entry.requiresAuthorization),
      version: Math.max(1, Math.floor(entry.version || 1)),
      ...(entry.mutationId ? { mutationId: entry.mutationId.slice(0, 128) } : {}),
    }));

  const safeCatalogLinks = deriveCatalogLinks(safeItems);

  const payload: Record<string, unknown> = {
    // Identidade & Controle Canônico v2
    id: cleanId,
    canonicalId: cleanId,
    protocol: record.protocol.slice(0, 64),
    protocolo: record.protocol.slice(0, 64),
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    version: Math.max(1, Math.floor(Number(record.version) || 1)),
    origin: record.origin,
    origem: record.origin,
    canonicalStatus: record.canonicalStatus,
    legacyStatus: String(record.legacyStatus || legacyProjectedStatus).slice(0, 80),
    status: legacyProjectedStatus,

    // Blocos Canônicos Estruturados
    customer: {
      name: record.customer.name.slice(0, 160),
      phone: record.customer.phone.slice(0, 40),
      phoneNormalized55: normalizePhone55(record.customer.phone).slice(0, 40),
      ...(record.customer.email
        ? { email: record.customer.email.slice(0, 200) }
        : {}),
      cityState: record.customer.cityState.slice(0, 120),
      ...(record.customer.document
        ? { document: record.customer.document.slice(0, 40) }
        : {}),
      ...(record.customer.contactName
        ? { contactName: record.customer.contactName.slice(0, 120) }
        : {}),
      ...(record.customer.address
        ? { address: record.customer.address.slice(0, 200) }
        : {}),
      ...(record.customer.neighborhood
        ? { neighborhood: record.customer.neighborhood.slice(0, 100) }
        : {}),
      ...(record.customer.zipCode
        ? { zipCode: record.customer.zipCode.slice(0, 20) }
        : {}),
    },
    vehicle: {
      summary: record.vehicle.summary.slice(0, 500),
      ...(record.vehicle.model
        ? { model: record.vehicle.model.slice(0, 160) }
        : {}),
      ...(record.vehicle.engine
        ? { engine: record.vehicle.engine.slice(0, 80) }
        : {}),
      ...(record.vehicle.year ? { year: record.vehicle.year.slice(0, 40) } : {}),
      ...(record.vehicle.licensePlate
        ? { licensePlate: record.vehicle.licensePlate.slice(0, 40) }
        : {}),
      ...(record.vehicle.chassis
        ? { chassis: record.vehicle.chassis.slice(0, 80) }
        : {}),
    },
    items: safeItems,
    itemsCount: Math.min(10000, Math.max(1, record.itemsCount)),
    catalogLinks: safeCatalogLinks,
    proposal: {
      itemsSubtotal: Math.min(100000000, Math.max(0, record.proposal.itemsSubtotal)),
      ...(typeof record.proposal.partsSubtotal === 'number'
        ? { partsSubtotal: Math.min(100000000, Math.max(0, record.proposal.partsSubtotal)) }
        : {}),
      ...(typeof record.proposal.servicesSubtotal === 'number'
        ? { servicesSubtotal: Math.min(100000000, Math.max(0, record.proposal.servicesSubtotal)) }
        : {}),
      discountPercent: Math.min(100, Math.max(0, record.proposal.discountPercent)),
      discountAmount: Math.min(100000000, Math.max(0, record.proposal.discountAmount)),
      freightCost: Math.min(10000000, Math.max(0, record.proposal.freightCost)),
      finalTotal: Math.min(100000000, Math.max(0, record.proposal.finalTotal)),
      supplierCost: Math.min(10000000, Math.max(0, record.proposal.supplierCost)),
      profitMarginPercent: Math.min(
        10000,
        Math.max(0, record.proposal.profitMarginPercent)
      ),
      ...(typeof record.proposal.internalCostTotal === 'number'
        ? { internalCostTotal: Math.max(0, record.proposal.internalCostTotal) }
        : {}),
      ...(typeof record.proposal.grossProfit === 'number' &&
      Number.isFinite(record.proposal.grossProfit)
        ? { grossProfit: record.proposal.grossProfit }
        : {}),
      ...(typeof record.proposal.effectiveMarginPercent === 'number' &&
      Number.isFinite(record.proposal.effectiveMarginPercent)
        ? { effectiveMarginPercent: record.proposal.effectiveMarginPercent }
        : {}),
      ...(typeof record.proposal.isBelowCost === 'boolean'
        ? { isBelowCost: record.proposal.isBelowCost }
        : {}),
      ...(typeof record.proposal.proposalVersionNumber === 'number' &&
      record.proposal.proposalVersionNumber > 0
        ? { proposalVersionNumber: Math.floor(record.proposal.proposalVersionNumber) }
        : {}),
      ...(record.proposal.paymentTerms
        ? { paymentTerms: record.proposal.paymentTerms.slice(0, 240) }
        : {}),
      ...(record.proposal.deliveryLeadTime
        ? { deliveryLeadTime: record.proposal.deliveryLeadTime.slice(0, 240) }
        : {}),
      ...(record.proposal.notes
        ? { notes: record.proposal.notes.slice(0, 1000) }
        : {}),
      ...(record.proposal.sellerName
        ? { sellerName: record.proposal.sellerName.slice(0, 80) }
        : {}),
      ...(record.proposal.validityDate
        ? { validityDate: record.proposal.validityDate.slice(0, 40) }
        : {}),
      ...(record.proposal.invoicePaymentType
        ? { invoicePaymentType: record.proposal.invoicePaymentType.slice(0, 120) }
        : {}),
      ...(typeof record.proposal.paymentInstallments === 'number' &&
      Number.isFinite(record.proposal.paymentInstallments) &&
      record.proposal.paymentInstallments >= 1 &&
      record.proposal.paymentInstallments <= 12
        ? { paymentInstallments: Math.floor(record.proposal.paymentInstallments) }
        : {}),
      ...(record.proposal.paymentCardBrand
        ? { paymentCardBrand: record.proposal.paymentCardBrand.slice(0, 60) }
        : {}),
      ...(record.proposal.invoiceDescription
        ? { invoiceDescription: record.proposal.invoiceDescription.slice(0, 160) }
        : {}),
      ...(record.proposal.nfeNumber
        ? { nfeNumber: record.proposal.nfeNumber.slice(0, 60) }
        : {}),
      ...(record.proposal.nfeStatus
        ? { nfeStatus: record.proposal.nfeStatus }
        : {}),
      ...(record.proposal.operationNatureId
        ? { operationNatureId: record.proposal.operationNatureId.slice(0, 128) }
        : {}),
      ...(record.proposal.operationNatureDescription
        ? {
            operationNatureDescription:
              record.proposal.operationNatureDescription.slice(0, 200),
          }
        : {}),
      ...(record.proposal.operationCfop
        ? { operationCfop: record.proposal.operationCfop.slice(0, 10) }
        : {}),
      ...(record.proposal.operationNatureType
        ? { operationNatureType: record.proposal.operationNatureType }
        : {}),
      ...(record.proposal.preparedAt
        ? { preparedAt: record.proposal.preparedAt.slice(0, 80) }
        : {}),
      ...(record.proposal.availableAt
        ? { availableAt: record.proposal.availableAt.slice(0, 80) }
        : {}),
      ...(record.proposal.sentConfirmedAt
        ? { sentConfirmedAt: record.proposal.sentConfirmedAt.slice(0, 80) }
        : {}),
      ...(record.proposal.sentConfirmedBy
        ? { sentConfirmedBy: record.proposal.sentConfirmedBy.slice(0, 200) }
        : {}),
      ...(record.proposal.sentConfirmedChannel
        ? { sentConfirmedChannel: record.proposal.sentConfirmedChannel }
        : {}),
    },
    changeHistory: safeHistory,
    recognizedDuplicateIds: record.recognizedDuplicateIds.slice(
      0,
      MAX_RECOGNIZED_DUPLICATES
    ),
    syncMeta: {
      mirrorCollection: 'orders',
      mirrorDocId: cleanId,
      mirrorStatus: record.syncMeta.mirrorStatus,
      lastMirroredVersion: Math.max(
        0,
        Math.floor(record.syncMeta.lastMirroredVersion || 0)
      ),
      ...(record.syncMeta.lastMirroredAt
        ? { lastMirroredAt: record.syncMeta.lastMirroredAt.slice(0, 80) }
        : {}),
      ...(record.syncMeta.lastError
        ? { lastError: record.syncMeta.lastError.slice(0, 300) }
        : {}),
    },

    // Datas e Controle de Estoque
    createdAt: record.createdAt.slice(0, 80),
    createdAtMs: Math.floor(record.createdAtMs),
    updatedAt: record.updatedAt.slice(0, 80),
    updatedAtMs: Math.floor(record.updatedAtMs),
    data_criacao: record.createdAt.slice(0, 80),
    data_atualizacao: record.updatedAt.slice(0, 80),
    horario_exibicao: record.displayCreatedAt.slice(0, 80),
    timestamp_ms: Math.floor(record.createdAtMs),
    stockDeducted: Boolean(record.stockDeducted),
    estoque_baixado: Boolean(record.stockDeducted),

    // Aliases Legados Compatíveis com a Loja Atual
    nome_cliente: record.customer.name.slice(0, 160),
    whatsapp: record.customer.phone.slice(0, 40),
    cidade: record.customer.cityState.slice(0, 120),
    dados_veiculo: record.vehicle.summary.slice(0, 500),
    peca_solicitada: (
      record.rawPartsText || safeItems.map((it) => it.name).join(' | ')
    ).slice(0, 5000),
    custo_fornecedor: Math.min(10000000, Math.max(0, record.proposal.supplierCost)),
    margem_lucro: Math.min(10000, Math.max(0, record.proposal.profitMarginPercent)),
    preco_final: Math.min(100000000, Math.max(0, record.proposal.finalTotal)),
    frete: Math.min(10000000, Math.max(0, record.proposal.freightCost)),
    desconto_percentual: Math.min(100, Math.max(0, record.proposal.discountPercent)),
    precos_itens: precosItens,
    itens_proposta: safeItems,
  };

  if (record.proposalVersions && record.proposalVersions.length > 0) {
    payload.proposalVersions = record.proposalVersions.slice(-MAX_PROPOSAL_VERSIONS);
  }
  if (record.activeStockOperationId) {
    payload.activeStockOperationId = record.activeStockOperationId.slice(0, 128);
  }
  if (record.lastStockReversalOperationId) {
    payload.lastStockReversalOperationId = record.lastStockReversalOperationId.slice(0, 128);
  }
  if (typeof record.isSimulation === 'boolean') {
    payload.isSimulation = record.isSimulation;
  }
  if (record.lastMutationId) {
    payload.lastMutationId = record.lastMutationId.slice(0, 128);
  }
  if (record.linkedOrderId) {
    payload.linkedOrderId = record.linkedOrderId.slice(0, 128);
  }
  if (record.proposal.paymentTerms) {
    payload.condicoes_pagamento = record.proposal.paymentTerms.slice(0, 240);
  }
  if (record.proposal.deliveryLeadTime) {
    payload.prazo_entrega = record.proposal.deliveryLeadTime.slice(0, 240);
  }
  if (record.proposal.notes) {
    payload.observacoes = record.proposal.notes.slice(0, 1000);
  }
  if (record.batchId) {
    payload.batchId = normalizeCanonicalDocId(record.batchId).slice(0, 128);
  }
  if (record.batchCode) {
    payload.batchCode = record.batchCode.trim().slice(0, 64);
  }
  if (typeof record.batchIndex === 'number' && record.batchIndex >= 1) {
    payload.batchIndex = Math.min(500, Math.floor(record.batchIndex));
  }
  if (typeof record.batchTotal === 'number' && record.batchTotal >= 1) {
    payload.batchTotal = Math.min(500, Math.floor(record.batchTotal));
  }
  if (record.batchLabel) {
    payload.batchLabel = record.batchLabel.trim().slice(0, 160);
  }
  if (record.migrationMeta) {
    payload.migrationMeta = record.migrationMeta;
  }

  return payload;
}

/**
 * Serializa o documento espelho determinístico para `orders/{canonicalId}`
 * mantendo o MESMO ID canônico e campos financeiros/status compatíveis.
 */
export function serializeCanonicalToOrderMirrorDoc(
  record: CanonicalQuoteRecord
): Record<string, unknown> {
  const cleanId = normalizeCanonicalDocId(record.canonicalId || record.id);
  const safeItems = record.items.slice(0, MAX_CANONICAL_ITEMS).map((it, idx) => ({
    lineId: ensureQuoteLineId(it.lineId, idx),
    sku: String(it.sku || `PECA-${idx + 1}`).trim().slice(0, 64),
    name: String(it.name || 'Peça solicitada').trim().slice(0, 200),
    ...(it.description && String(it.description).trim()
      ? { description: String(it.description).trim().slice(0, 500) }
      : {}),
    quantity:
      Number.isFinite(Number(it.quantity)) && Number(it.quantity) > 0
        ? Math.max(MIN_LINE_QUANTITY, roundQuantity(Number(it.quantity), 4))
        : 1,
    unitPrice: Math.max(0, Number(Number(it.unitPrice ?? 0).toFixed(2)) || 0),
    ...(typeof it.unitCost === 'number' && Number.isFinite(it.unitCost) && it.unitCost > 0
      ? { unitCost: Number(it.unitCost.toFixed(2)) }
      : {}),
    ...(it.itemType === 'service'
      ? { madeToOrder: true, itemType: 'service' as const }
      : typeof it.madeToOrder === 'boolean'
        ? { madeToOrder: it.madeToOrder }
        : {}),
    ...(it.itemType === 'part' ? { itemType: 'part' as const } : {}),
    ...(it.brand ? { brand: String(it.brand).trim().slice(0, 60) } : {}),
    ...(it.serviceId ? { serviceId: String(it.serviceId).trim().slice(0, 128) } : {}),
    ...(it.itemType !== 'service' && it.catalogProductId
      ? { catalogProductId: String(it.catalogProductId).slice(0, 128) }
      : {}),
    ...(it.itemType !== 'service' && it.catalogSku
      ? { catalogSku: String(it.catalogSku).slice(0, 64) }
      : {}),
  }));

  return {
    id: cleanId,
    canonicalId: cleanId,
    solicitacaoId: cleanId,
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    version: Math.max(1, Math.floor(Number(record.version) || 1)),
    ...(record.lastMutationId
      ? { lastMutationId: record.lastMutationId.slice(0, 128) }
      : {}),
    protocol: record.protocol.slice(0, 64),
    ...(record.batchId
      ? { batchId: normalizeCanonicalDocId(record.batchId).slice(0, 128) }
      : {}),
    ...(record.batchCode
      ? { batchCode: record.batchCode.trim().slice(0, 64) }
      : {}),
    ...(typeof record.batchIndex === 'number' && record.batchIndex >= 1
      ? { batchIndex: Math.min(500, Math.floor(record.batchIndex)) }
      : {}),
    ...(typeof record.batchTotal === 'number' && record.batchTotal >= 1
      ? { batchTotal: Math.min(500, Math.floor(record.batchTotal)) }
      : {}),
    ...(record.batchLabel
      ? { batchLabel: record.batchLabel.trim().slice(0, 160) }
      : {}),
    origin: record.origin,
    createdAt: record.createdAt.slice(0, 80),
    timestamp_ms: Math.floor(record.createdAtMs),
    updatedAt: record.updatedAt.slice(0, 80),
    updatedAtMs: Math.floor(record.updatedAtMs),
    customerName: record.customer.name.slice(0, 160),
    customerPhone: record.customer.phone.slice(0, 40),
    cityState: record.customer.cityState.slice(0, 120),
    vehicleInfo: record.vehicle.summary.slice(0, 500),
    vehicle: {
      summary: record.vehicle.summary.slice(0, 500),
      ...(record.vehicle.model ? { model: record.vehicle.model.slice(0, 160) } : {}),
      ...(record.vehicle.engine ? { engine: record.vehicle.engine.slice(0, 80) } : {}),
      ...(record.vehicle.year ? { year: record.vehicle.year.slice(0, 40) } : {}),
      ...(record.vehicle.licensePlate
        ? { licensePlate: record.vehicle.licensePlate.slice(0, 40) }
        : {}),
      ...(record.vehicle.chassis ? { chassis: record.vehicle.chassis.slice(0, 80) } : {}),
    },
    itemsCount: Math.min(10000, Math.max(1, record.itemsCount)),
    items: safeItems,
    catalogLinks: deriveCatalogLinks(safeItems),
    canonicalStatus: record.canonicalStatus,
    legacyStatus: String(
      record.legacyStatus ||
        projectCanonicalToLegacyOrderStatus(record.canonicalStatus)
    ).slice(0, 80),
    status: projectCanonicalToLegacyOrderStatus(record.canonicalStatus),
    freightCost: Math.min(10000000, Math.max(0, record.proposal.freightCost)),
    discountPercent: Math.min(100, Math.max(0, record.proposal.discountPercent)),
    finalTotal: Math.min(100000000, Math.max(0, record.proposal.finalTotal)),
    ...(record.proposal.paymentTerms
      ? { paymentTerms: record.proposal.paymentTerms.slice(0, 240) }
      : {}),
    ...(record.proposal.deliveryLeadTime
      ? { deliveryLeadTime: record.proposal.deliveryLeadTime.slice(0, 240) }
      : {}),
    ...(record.proposal.notes
      ? { notes: record.proposal.notes.slice(0, 1000) }
      : {}),
    stockDeducted: Boolean(record.stockDeducted),
    ...(record.activeStockOperationId
      ? { activeStockOperationId: record.activeStockOperationId.slice(0, 128) }
      : {}),
    ...(record.lastStockReversalOperationId
      ? {
          lastStockReversalOperationId:
            record.lastStockReversalOperationId.slice(0, 128),
        }
      : {}),
    ...(typeof record.isSimulation === 'boolean'
      ? { isSimulation: record.isSimulation }
      : {}),
    ...(record.proposalVersions && record.proposalVersions.length > 0
      ? { proposalVersions: record.proposalVersions.slice(-MAX_PROPOSAL_VERSIONS) }
      : {}),
    recognizedDuplicateIds: record.recognizedDuplicateIds.slice(
      0,
      MAX_RECOGNIZED_DUPLICATES
    ),
  };
}

// =============================================================================
// RECONHECIMENTO NÃO-DESTRUTIVO DE DUPLICADOS & INVENTÁRIO DE MIGRAÇÃO
// =============================================================================

function normalizeTokenText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function extractCoreProtocolToken(protocol: string): string {
  return String(protocol || '')
    .trim()
    .toUpperCase()
    .replace(/^#?(?:PED|COT|ORD|SOL)[-_]?/i, '')
    .replace(/[^A-Z0-9]/g, '');
}

export interface DuplicateRecognitionResult {
  duplicatesByCanonicalId: Record<string, string[]>;
  matchedOrderIds: Set<string>;
  standaloneOrderIds: string[];
}

/**
 * Reconhece pares duplicados entre `solicitacoes_orcamento` e `orders`
 * SEM NUNCA excluir nenhum documento. Prioriza correspondência determinística
 * por ID canônico / `solicitacaoId` / protocolo e só recorre a fingerprint
 * determinístico (telefone + cliente + veículo/janela) para dados legados v1.
 */
export function detectDuplicateOrderLinks(
  canonicalQuotes: ReadonlyArray<CanonicalQuoteRecord>,
  rawOrders: ReadonlyArray<{ docId: string; raw: Record<string, unknown> }>
): DuplicateRecognitionResult {
  const duplicatesByCanonicalId: Record<string, string[]> = {};
  const matchedOrderIds = new Set<string>();
  const standaloneOrderIds: string[] = [];

  const quoteIndexById = new Map<string, CanonicalQuoteRecord>();
  for (const q of canonicalQuotes) {
    quoteIndexById.set(q.canonicalId, q);
  }

  for (const entry of rawOrders) {
    const orderDocId = entry.docId;
    const normalizedOrder = normalizeRawToCanonicalQuote(
      orderDocId,
      entry.raw,
      'orders'
    );

    // 1. Espelho canônico exato (mesmo ID do documento): não é duplicado, é o espelho oficial!
    if (quoteIndexById.has(orderDocId)) {
      matchedOrderIds.add(orderDocId);
      continue;
    }

    // 2. Referência explícita via canonicalId ou solicitacaoId
    const explicitTarget =
      (typeof entry.raw.canonicalId === 'string' &&
        quoteIndexById.get(entry.raw.canonicalId)) ||
      (typeof entry.raw.solicitacaoId === 'string' &&
        quoteIndexById.get(entry.raw.solicitacaoId));

    if (explicitTarget) {
      matchedOrderIds.add(orderDocId);
      duplicatesByCanonicalId[explicitTarget.canonicalId] = Array.from(
        new Set([
          ...(duplicatesByCanonicalId[explicitTarget.canonicalId] || []),
          orderDocId,
        ])
      ).slice(0, MAX_RECOGNIZED_DUPLICATES);
      continue;
    }

    // 3. Correspondência legada por núcleo de protocolo ou fingerprint determinístico (somente para reconhecimento sem exclusão)
    const orderProtoToken = extractCoreProtocolToken(normalizedOrder.protocol);
    const orderPhone = normalizedOrder.customer.phoneNormalized55;
    const orderName = normalizeTokenText(normalizedOrder.customer.name);
    const orderVehicle = normalizeTokenText(normalizedOrder.vehicle.summary);

    const legacyMatch = canonicalQuotes.find((q) => {
      const qToken = extractCoreProtocolToken(q.protocol);
      if (
        orderProtoToken.length >= 4 &&
        qToken.length >= 4 &&
        orderProtoToken === qToken
      ) {
        return true;
      }

      const samePhone =
        orderPhone.length >= 10 &&
        orderPhone !== '5511999999999' &&
        orderPhone === q.customer.phoneNormalized55;
      const sameName =
        orderName.length >= 3 &&
        normalizeTokenText(q.customer.name) === orderName;
      const sameVehicle =
        orderVehicle.length >= 3 &&
        normalizeTokenText(q.vehicle.summary) === orderVehicle;
      const closeInTime =
        Math.abs(normalizedOrder.createdAtMs - q.createdAtMs) <= 30 * 60 * 1000;

      return (
        (samePhone && sameName && (sameVehicle || closeInTime)) ||
        (sameName && sameVehicle && closeInTime)
      );
    });

    if (legacyMatch) {
      matchedOrderIds.add(orderDocId);
      duplicatesByCanonicalId[legacyMatch.canonicalId] = Array.from(
        new Set([
          ...(duplicatesByCanonicalId[legacyMatch.canonicalId] || []),
          orderDocId,
        ])
      ).slice(0, MAX_RECOGNIZED_DUPLICATES);
    } else {
      standaloneOrderIds.push(orderDocId);
    }
  }

  return {
    duplicatesByCanonicalId,
    matchedOrderIds,
    standaloneOrderIds,
  };
}

export interface MigrationInventoryItem {
  docId: string;
  canonicalId: string;
  protocol: string;
  sourceCollection: 'solicitacoes_orcamento' | 'orders';
  customerName: string;
  currentSchemaVersion: number;
  currentRawStatus: string;
  targetCanonicalStatus: CanonicalQuoteStatus;
  classification:
    | 'canonical_v2'
    | 'legacy_solicitacao_v1'
    | 'standalone_legacy_order'
    | 'recognized_duplicate_order';
  hasMirrorInOrders: boolean;
  mirrorStatus: MirrorSyncStatus;
  canMigrate: boolean;
  canRollback: boolean;
  recognizedDuplicateIds: string[];
  missingCanonicalFields: string[];
}

export interface MigrationInventoryReport {
  generatedAt: string;
  summary: {
    totalSolicitacoes: number;
    canonicalV2Count: number;
    legacyV1Count: number;
    totalOrders: number;
    mirroredOrdersCount: number;
    standaloneLegacyOrdersCount: number;
    recognizedDuplicatesCount: number;
    pendingRecoveryCount: number;
    reversibleMigratedCount: number;
  };
  legacyStatusBreakdown: Record<string, number>;
  canonicalStatusBreakdown: Record<CanonicalQuoteStatus, number>;
  items: MigrationInventoryItem[];
}

const REQUIRED_CANONICAL_V2_KEYS = [
  'schemaVersion',
  'canonicalId',
  'canonicalStatus',
  'version',
  'customer',
  'vehicle',
  'items',
  'proposal',
  'changeHistory',
  'catalogLinks',
  'syncMeta',
] as const;

export function buildMigrationInventory(
  rawSolicitacoes: ReadonlyArray<{ docId: string; raw: Record<string, unknown> }>,
  rawOrders: ReadonlyArray<{ docId: string; raw: Record<string, unknown> }>
): MigrationInventoryReport {
  const canonicalQuotes = rawSolicitacoes.map((entry) =>
    normalizeRawToCanonicalQuote(entry.docId, entry.raw, 'solicitacoes_orcamento')
  );
  const orderById = new Map<string, Record<string, unknown>>();
  for (const ord of rawOrders) {
    orderById.set(ord.docId, ord.raw);
  }

  const dupResult = detectDuplicateOrderLinks(canonicalQuotes, rawOrders);

  const legacyStatusBreakdown: Record<string, number> = {};
  const canonicalStatusBreakdown: Record<CanonicalQuoteStatus, number> = {
    novo_pedido: 0,
    em_analise: 0,
    proposta_preparada: 0,
    proposta_disponibilizada: 0,
    proposta_enviada_confirmada: 0,
    aguardando_cliente: 0,
    venda_concluida: 0,
    cancelado: 0,
  };

  let canonicalV2Count = 0;
  let legacyV1Count = 0;
  let mirroredOrdersCount = 0;
  let pendingRecoveryCount = 0;
  let reversibleMigratedCount = 0;

  const items: MigrationInventoryItem[] = [];

  for (let i = 0; i < rawSolicitacoes.length; i++) {
    const { docId, raw } = rawSolicitacoes[i];
    const normalized = canonicalQuotes[i];
    const rawStatusStr = String(raw.status ?? 'sem_status');
    legacyStatusBreakdown[rawStatusStr] =
      (legacyStatusBreakdown[rawStatusStr] || 0) + 1;
    canonicalStatusBreakdown[normalized.canonicalStatus] += 1;

    const missingFields = REQUIRED_CANONICAL_V2_KEYS.filter(
      (key) => raw[key] === undefined
    );
    const isV2 =
      Number(raw.schemaVersion ?? 0) >= CANONICAL_SCHEMA_VERSION &&
      missingFields.length === 0;

    if (isV2) {
      canonicalV2Count += 1;
    } else {
      legacyV1Count += 1;
    }

    const hasMirror = orderById.has(normalized.canonicalId);
    if (hasMirror) mirroredOrdersCount += 1;

    const mirrorStatus: MirrorSyncStatus = hasMirror
      ? normalized.syncMeta.mirrorStatus === 'pending_recovery'
        ? 'pending_recovery'
        : 'synced'
      : isV2
      ? 'pending_recovery'
      : 'legacy_unmirrored';

    if (mirrorStatus === 'pending_recovery') {
      pendingRecoveryCount += 1;
    }

    const canRollback = Boolean(normalized.migrationMeta?.legacySnapshot);
    if (canRollback) {
      reversibleMigratedCount += 1;
    }

    const dups = Array.from(
      new Set([
        ...normalized.recognizedDuplicateIds,
        ...(dupResult.duplicatesByCanonicalId[normalized.canonicalId] || []),
      ])
    );

    items.push({
      docId,
      canonicalId: normalized.canonicalId,
      protocol: normalized.protocol,
      sourceCollection: 'solicitacoes_orcamento',
      customerName: normalized.customer.name,
      currentSchemaVersion: normalized.schemaVersion,
      currentRawStatus: rawStatusStr,
      targetCanonicalStatus: normalized.canonicalStatus,
      classification: isV2 ? 'canonical_v2' : 'legacy_solicitacao_v1',
      hasMirrorInOrders: hasMirror,
      mirrorStatus,
      canMigrate: !isV2 || !hasMirror,
      canRollback,
      recognizedDuplicateIds: dups,
      missingCanonicalFields: [...missingFields],
    });
  }

  let recognizedDuplicatesCount = 0;
  let standaloneLegacyOrdersCount = 0;

  for (const ord of rawOrders) {
    // Espelhos com o mesmo ID já foram contabilizados no item canônico correspondente
    if (rawSolicitacoes.some((s) => s.docId === ord.docId)) {
      continue;
    }
    const normalized = normalizeRawToCanonicalQuote(ord.docId, ord.raw, 'orders');
    const rawStatusStr = String(ord.raw.status ?? 'sem_status');
    legacyStatusBreakdown[rawStatusStr] =
      (legacyStatusBreakdown[rawStatusStr] || 0) + 1;

    const isRecognizedDup = dupResult.matchedOrderIds.has(ord.docId);
    if (isRecognizedDup) {
      recognizedDuplicatesCount += 1;
    } else {
      standaloneLegacyOrdersCount += 1;
      canonicalStatusBreakdown[normalized.canonicalStatus] += 1;
    }

    items.push({
      docId: ord.docId,
      canonicalId: normalized.canonicalId,
      protocol: normalized.protocol,
      sourceCollection: 'orders',
      customerName: normalized.customer.name,
      currentSchemaVersion: normalized.schemaVersion,
      currentRawStatus: rawStatusStr,
      targetCanonicalStatus: normalized.canonicalStatus,
      classification: isRecognizedDup
        ? 'recognized_duplicate_order'
        : 'standalone_legacy_order',
      hasMirrorInOrders: true,
      mirrorStatus: isRecognizedDup ? 'synced' : 'legacy_unmirrored',
      canMigrate: !isRecognizedDup,
      canRollback: false,
      recognizedDuplicateIds: [],
      missingCanonicalFields: REQUIRED_CANONICAL_V2_KEYS.filter(
        (k) => ord.raw[k] === undefined
      ),
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    summary: {
      totalSolicitacoes: rawSolicitacoes.length,
      canonicalV2Count,
      legacyV1Count,
      totalOrders: rawOrders.length,
      mirroredOrdersCount,
      standaloneLegacyOrdersCount,
      recognizedDuplicatesCount,
      pendingRecoveryCount,
      reversibleMigratedCount,
    },
    legacyStatusBreakdown,
    canonicalStatusBreakdown,
    items,
  };
}

/**
 * Cria um clone seguro para JSON do documento bruto legado, removendo tipos não-serializáveis.
 */
export function sanitizeLegacySnapshotForStorage(
  raw: Record<string, unknown>
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'migrationMeta' || v === undefined) continue;
    if (v && typeof v === 'object' && 'toDate' in v && typeof (v as { toDate?: unknown }).toDate === 'function') {
      clean[k] = (v as { toDate: () => Date }).toDate().toISOString();
    } else {
      try {
        clean[k] = JSON.parse(JSON.stringify(v));
      } catch {
        clean[k] = String(v);
      }
    }
  }
  return clean;
}

export function buildMigratedCanonicalDocument(
  rawDocId: string,
  rawDoc: Record<string, unknown>,
  sourceCollection: 'solicitacoes_orcamento' | 'orders',
  actor: { uid: string; email: string },
  recognizedDuplicateIds: string[] = []
): CanonicalQuoteRecord {
  const base = normalizeRawToCanonicalQuote(rawDocId, rawDoc, sourceCollection);
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const nextVersion = Math.max(2, base.version + 1);

  const historyEntry: CanonicalChangeHistoryEntry = {
    id: `hist-mig-${nowMs}`,
    timestamp: nowIso,
    actorUid: actor.uid,
    actorEmail: actor.email,
    action: 'Migração reversível para Contrato Canônico v2',
    fromStatus: base.canonicalStatus,
    toStatus: base.canonicalStatus,
    reason: `Origem: ${sourceCollection} (status legado preservado: ${base.legacyStatus})`,
    requiresAuthorization: false,
    version: nextVersion,
  };

  return {
    ...base,
    id: base.canonicalId,
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    version: nextVersion,
    updatedAt: nowIso,
    updatedAtMs: nowMs,
    recognizedDuplicateIds: Array.from(
      new Set([...base.recognizedDuplicateIds, ...recognizedDuplicateIds])
    ).slice(0, MAX_RECOGNIZED_DUPLICATES),
    changeHistory: [...base.changeHistory, historyEntry].slice(
      -MAX_CHANGE_HISTORY_ENTRIES
    ),
    syncMeta: {
      mirrorCollection: 'orders',
      mirrorDocId: base.canonicalId,
      mirrorStatus: 'synced',
      lastMirroredVersion: nextVersion,
      lastMirroredAt: nowIso,
    },
    migrationMeta: base.migrationMeta ?? {
      migratedAt: nowIso,
      migratedBy: actor.email,
      sourceCollection,
      fromSchemaVersion: Math.max(1, Number(rawDoc.schemaVersion ?? 1) || 1),
      legacySnapshot: sanitizeLegacySnapshotForStorage(rawDoc),
    },
  };
}

export function buildRollbackDocumentPayload(
  migratedRecord: CanonicalQuoteRecord
): Record<string, unknown> | null {
  if (!migratedRecord.migrationMeta?.legacySnapshot) {
    return null;
  }
  return {
    ...sanitizeLegacySnapshotForStorage(
      migratedRecord.migrationMeta.legacySnapshot
    ),
  };
}

// =============================================================================
// CONTRATO TÉCNICO PRECISO PARA ADEQUAÇÃO DO REPOSITÓRIO TEM-D-TUDO
// =============================================================================

export const TEM_D_TUDO_CONTRACT_JSON = {
  contractName: 'Tem-d-tudo <-> gestao-tem-de-tudo Canonical Quote Contract',
  schemaVersion: CANONICAL_SCHEMA_VERSION,
  canonicalCollection: 'solicitacoes_orcamento',
  mirrorCollection: 'orders',
  idFormat: 'COT-YYYYMMDD-XXXXXX (^[a-zA-Z0-9_-]{1,128}$)',
  protocolFormat: '#COT-YYYYMMDD-XXXXXX',
  publicCreateAllowedStatuses: ['novo_pedido', 'pendente'],
  canonicalStatuses: CANONICAL_QUOTE_STATUSES.map((code) => ({
    code,
    label: CANONICAL_STATUS_METADATA[code].label,
    phase: CANONICAL_STATUS_METADATA[code].phase,
    legacySolicitacaoStatus: CANONICAL_STATUS_METADATA[code].legacySolicitacaoStatus,
    legacyOrderStatus: CANONICAL_STATUS_METADATA[code].legacyOrderStatus,
    isTerminal: CANONICAL_STATUS_METADATA[code].isTerminal,
  })),
  requiredFieldsOnSiteCreate: [
    'id',
    'canonicalId',
    'protocol',
    'protocolo',
    'schemaVersion',
    'version',
    'origin',
    'canonicalStatus',
    'status',
    'customer',
    'vehicle',
    'items',
    'itemsCount',
    'nome_cliente',
    'whatsapp',
    'dados_veiculo',
    'peca_solicitada',
    'createdAt',
    'createdAtMs',
    'data_criacao',
    'timestamp_ms',
  ],
  forbiddenFieldsOnPublicCreate: [
    'custo_fornecedor',
    'margem_lucro',
    'preco_final',
    'proposal',
    'estoque_baixado',
    'stockDeducted',
    'changeHistory',
    'migrationMeta',
  ],
} as const;

export const TEM_D_TUDO_TECHNICAL_CONTRACT_MD = `# Contrato Técnico Canônico v2 — Adequação do Repositório \`Tem-d-tudo\`

## 1. Arquitetura e Fonte Única de Verdade
- **Coleção Canônica Principal**: \`solicitacoes_orcamento/{canonicalId}\`
- **Coleção Espelho (Compatibilidade)**: \`orders/{canonicalId}\` (gerenciada transacionalmente pelo ERP; **o site NÃO deve mais criar um segundo documento independente em \`orders\` com ID aleatório**).
- **Regra de ID Canônico**: O site gera um único ID determinístico no formato \`COT-YYYYMMDD-XXXXXX\` (compatível com \`^[a-zA-Z0-9_-]{1,128}$\`) e grava **apenas** em \`solicitacoes_orcamento/{canonicalId}\` usando \`setDoc(doc(db, 'solicitacoes_orcamento', canonicalId), payload)\`.
- **Protocolo**: \`#\` + \`canonicalId\` (ex.: \`#COT-20261129-A9F2K1\`).
- **Sincronização entre origens**: Não utilizar \`BroadcastChannel\` para integração site ↔ ERP. Toda integração ocorre exclusivamente via Firestore.

## 2. Máquina de Estados Canônica (8 Etapas)
| \`canonicalStatus\` | Rótulo Comercial | Projeção Legada (\`status\`) | Projeção \`orders.status\` | Terminal |
| --- | --- | --- | --- | --- |
| \`novo_pedido\` | Novo pedido | \`pendente\` | \`Pendente de Análise\` | Não |
| \`em_analise\` | Em análise | \`pendente\` | \`Pendente de Análise\` | Não |
| \`proposta_preparada\` | Proposta preparada | \`pendente\` | \`Pendente de Análise\` | Não |
| \`proposta_disponibilizada\` | Proposta disponibilizada | \`respondido\` | \`Orçamento Respondido no WhatsApp\` | Não |
| \`proposta_enviada_confirmada\` | Proposta enviada e confirmada pelo operador | \`respondido\` | \`Orçamento Respondido no WhatsApp\` | Não |
| \`aguardando_cliente\` | Aguardando cliente | \`respondido\` | \`Orçamento Respondido no WhatsApp\` | Não |
| \`venda_concluida\` | Venda concluída | \`fechado\` | \`Venda Concluída\` | Sim |
| \`cancelado\` | Cancelado | \`cancelado\` | \`Cancelado\` | Sim |

## 3. Payload Exato de Criação pelo Site (\`solicitacoes_orcamento/{canonicalId}\`)
Ao enviar uma cotação na loja pública \`Tem-d-tudo\`, enviar **exatamente** os campos abaixo (sem campos financeiros ou administrativos):

\`\`\`json
{
  "id": "COT-20261129-A9F2K1",
  "canonicalId": "COT-20261129-A9F2K1",
  "protocol": "#COT-20261129-A9F2K1",
  "protocolo": "#COT-20261129-A9F2K1",
  "schemaVersion": 2,
  "version": 1,
  "origin": "site_landing",
  "origem": "site_landing",
  "canonicalStatus": "novo_pedido",
  "legacyStatus": "pendente",
  "status": "pendente",
  "customer": {
    "name": "Nome do Cliente",
    "phone": "(11) 99999-9999",
    "phoneNormalized55": "5511999999999",
    "cityState": "São Paulo / SP"
  },
  "vehicle": {
    "summary": "Scania R440 2019 · Placa ABC1D23",
    "model": "Scania R440",
    "year": "2019",
    "licensePlate": "ABC1D23",
    "chassis": ""
  },
  "items": [
    {
      "sku": "01",
      "name": "Mangueira Hidráulica Alta Pressão",
      "quantity": 2,
      "unitPrice": 0,
      "catalogProductId": "01",
      "catalogSku": "01"
    }
  ],
  "itemsCount": 2,
  "catalogLinks": [
    {
      "productId": "01",
      "sku": "01",
      "itemName": "Mangueira Hidráulica Alta Pressão",
      "quantity": 2
    }
  ],
  "nome_cliente": "Nome do Cliente",
  "whatsapp": "(11) 99999-9999",
  "cidade": "São Paulo / SP",
  "dados_veiculo": "Scania R440 2019 · Placa ABC1D23",
  "peca_solicitada": "Mangueira Hidráulica Alta Pressão",
  "createdAt": "2026-11-29T12:30:00.000Z",
  "createdAtMs": 1795869000000,
  "updatedAt": "2026-11-29T12:30:00.000Z",
  "updatedAtMs": 1795869000000,
  "data_criacao": "2026-11-29T12:30:00.000Z",
  "timestamp_ms": 1795869000000
}
\`\`\`

## 4. Campos Proibidos na Criação Pública (Validados em \`firestore.rules\`)
Visitantes não autenticados no site **não podem** enviar campos financeiros ou administrativos na criação:
- \`custo_fornecedor\`, \`margem_lucro\`, \`preco_final\`, \`proposal\`, \`frete\`, \`desconto_percentual\`
- \`estoque_baixado\`, \`stockDeducted\`, \`changeHistory\`, \`migrationMeta\`
- Qualquer status diferente de \`novo_pedido\` (canônico) / \`pendente\` (legado)

## 5. Checklist de Adequação no Repositório \`Tem-d-tudo\`
1. **Substituir escrita dupla (\`solicitacoes_orcamento\` + \`orders\`)** por escrita única em \`solicitacoes_orcamento/{canonicalId}\`.
2. **Adotar o gerador determinístico de ID** (\`COT-YYYYMMDD-XXXXXX\`) e usar \`setDoc\` com o ID gerado para garantir idempotência em caso de clique duplo ou retry de rede.
3. **Enviar \`catalogProductId\` e \`catalogSku\`** em cada item quando o cliente escolher uma peça diretamente do catálogo (\`products\`), preservando o vínculo para baixa automática no ERP.
4. **Enviar \`canonicalStatus: "novo_pedido"\` + \`status: "pendente"\`** mantendo retrocompatibilidade durante a janela de transição.
5. **Validar leitura do catálogo \`products\`** usando códigos sequenciais (\`01\`, \`02\`, ...) e legados alfanuméricos sem suposição de prefixo fixo.
`;
