import {
  CANONICAL_STATUS_METADATA,
  normalizeRawToCanonicalQuote,
  type CanonicalQuoteRecord,
  type CanonicalQuoteStatus,
} from './canonicalContract';
import type {
  CanonicalStoreAdapter,
  ConcurrencyConflictInfo,
} from './canonicalSyncEngine';
import {
  formatCurrencyBRL,
  getEffectiveCanonicalStatus,
  type EventCategory,
  type Order,
} from './erpLogic';
import { calculateProposalFinancials, ensureQuoteLineId } from './pricingAndWhatsApp';
import {
  DEFAULT_COMPANY_PROFILE,
  DEFAULT_QUOTE_VALIDITY_DAYS,
  formatValidityDatePtBr,
  type CompanyProfile,
} from './serviceCatalog';
import {
  generateQuoteClientPdf,
  type QuotePdfInput,
} from './quotePdfGenerator';

export type QuotePdfGenerationResult = ReturnType<typeof generateQuoteClientPdf>;

export type QuotePdfAutoSaveTargetStatus =
  | 'proposta_preparada'
  | 'proposta_disponibilizada'
  | 'proposta_enviada_confirmada';

export interface QuotePdfEmissionRecord {
  canonicalId: string;
  protocol: string;
  customerName: string;
  documentVersion: number;
  proposalVersionNumber: number;
  canonicalStatus: CanonicalQuoteStatus;
  emittedAtIso: string;
  emittedBy: string;
  filename: string;
  partsSubtotal: number;
  servicesSubtotal: number;
  finalTotal: number;
  autoSavedBeforeEmission: boolean;
  partialMirrorFailure: boolean;
  mirrorWarning?: string;
}

export interface CanonicalProposalSaveOutcome {
  ok: boolean;
  errorMessage?: string;
  errorCode?: string;
  conflict?: ConcurrencyConflictInfo;
  savedRecord?: CanonicalQuoteRecord;
  partialMirrorFailure?: boolean;
}

export interface ServerConfirmedQuoteFetchOutcome {
  ok: boolean;
  record?: CanonicalQuoteRecord | null;
  errorCode?: 'NOT_FOUND' | 'SERVER_UNAVAILABLE' | 'READ_ERROR';
  errorMessage?: string;
}

export type VerifiedPdfEmissionFailureCode =
  | 'IN_FLIGHT_LOCKED'
  | 'REMOTE_CONFLICT_ACTIVE'
  | 'INVALID_FINANCIALS'
  | 'PERSISTENCE_UNAVAILABLE'
  | 'SAVE_FAILED'
  | 'VERSION_CONFLICT'
  | 'UNCONFIRMED_PERSISTENCE'
  | 'SERVER_READ_UNAVAILABLE'
  | 'REMOTE_NOT_FOUND'
  | 'REMOTE_VERSION_MISMATCH'
  | 'IDENTITY_MISMATCH'
  | 'INVALID_PERSISTED_DATA'
  | 'PDF_GENERATION_FAILED';

export type VerifiedPdfEmissionResult =
  | {
      ok: true;
      pdfResult: QuotePdfGenerationResult;
      emission: QuotePdfEmissionRecord;
      confirmedRecord: CanonicalQuoteRecord;
      autoSaved: boolean;
      partialMirrorFailure: boolean;
      mirrorWarning?: string;
      message: string;
    }
  | {
      ok: false;
      code: VerifiedPdfEmissionFailureCode;
      errorMessage: string;
      ignoredDuplicate?: boolean;
      draftPreserved: boolean;
      savedBeforePdfFailure?: boolean;
      partialMirrorFailure?: boolean;
      mirrorWarning?: string;
      conflict?: ConcurrencyConflictInfo;
    };

export interface PdfEmissionConcurrencyGuard {
  isLocked: () => boolean;
  acquire: () => boolean;
  release: () => void;
}

export function createPdfEmissionConcurrencyGuard(): PdfEmissionConcurrencyGuard {
  let locked = false;
  return {
    isLocked: () => locked,
    acquire: () => {
      if (locked) return false;
      locked = true;
      return true;
    },
    release: () => {
      locked = false;
    },
  };
}

/**
 * Regra determinística de bloqueio de fechamento do modal de precificação
 * enquanto houver salvamento ou emissão de PDF em andamento.
 */
export function canCloseQuoteModal(state: {
  isSaving: boolean;
  isGeneratingPdf: boolean;
  saveInFlight?: boolean;
  pdfGuardLocked?: boolean;
}): boolean {
  return !(
    state.isSaving ||
    state.isGeneratingPdf ||
    Boolean(state.saveInFlight) ||
    Boolean(state.pdfGuardLocked)
  );
}

/**
 * Identifica de forma segura se houve falha de espelhamento na coleção `orders`
 * mesmo com a coleção canônica `solicitacoes_orcamento` confirmada.
 */
export function detectPartialMirrorFailure(
  record: CanonicalQuoteRecord,
  explicitPartialMirrorFailure = false
): boolean {
  if (explicitPartialMirrorFailure) return true;
  if (record.syncMeta?.mirrorStatus === 'pending_recovery') return true;
  if (
    record.syncMeta?.mirrorStatus === 'synced' &&
    typeof record.syncMeta.lastMirroredVersion === 'number' &&
    record.syncMeta.lastMirroredVersion < record.version
  ) {
    return true;
  }
  return false;
}

export function buildPartialMirrorWarningMessage(
  record: CanonicalQuoteRecord
): string {
  const errDetail = record.syncMeta?.lastError
    ? ` (${record.syncMeta.lastError})`
    : '';
  return `Sincronização parcial: a proposta foi confirmada na coleção canônica (solicitacoes_orcamento v${record.version}), mas houve falha ao espelhar na coleção "orders"${errDetail}. Utilize a recuperação de espelho no painel quando possível.`;
}

/**
 * Monta o payload de evento de auditoria de emissão de PDF sem depender de
 * referências de UI mutáveis (como `activeQuoteOrder`, que pode estar null).
 */
export function createPdfEmissionEventPayload(
  emission: QuotePdfEmissionRecord,
  fallbackCustomerName?: string | null
): {
  category: EventCategory;
  action: string;
  description: string;
  reference: string;
  delta: string;
} {
  const safeCustomerName =
    emission.customerName.trim() ||
    (fallbackCustomerName || '').trim() ||
    'Cliente não informado';

  const versionPart = `v${emission.documentVersion}${
    emission.proposalVersionNumber > 0
      ? ` (Proposta #${emission.proposalVersionNumber})`
      : ''
  }`;
  const mirrorNote = emission.partialMirrorFailure
    ? ' [Atenção: coleção canônica salva, porém espelhamento "orders" pendente de recuperação]'
    : '';

  const action = emission.partialMirrorFailure
    ? emission.autoSavedBeforeEmission
      ? 'PDF Oficial Emitido (Auto-salvo · Espelho Pendente)'
      : 'PDF Oficial Emitido (Espelho Pendente)'
    : emission.autoSavedBeforeEmission
      ? 'PDF Oficial Emitido (Auto-salvo)'
      : 'PDF Oficial Emitido';

  return {
    category: 'Orçamentos',
    action,
    description: `PDF "${emission.filename}" emitido para ${safeCustomerName} com base na versão confirmada ${versionPart} por ${emission.emittedBy} em ${formatPdfEmissionTimestampPtBr(
      emission.emittedAtIso
    )}.${mirrorNote}`,
    reference: emission.protocol,
    delta: `Total confirmado: ${formatCurrencyBRL(emission.finalTotal)}`,
  };
}

/**
 * Executa leitura confirmada da coleção canônica (`solicitacoes_orcamento`)
 * através de um `CanonicalStoreAdapter` (usado em testes e utilitários).
 */
export async function fetchConfirmedCanonicalRecordFromAdapter(
  adapter: CanonicalStoreAdapter,
  canonicalId: string
): Promise<ServerConfirmedQuoteFetchOutcome> {
  const cleanId = canonicalId.trim();
  if (!cleanId) {
    return {
      ok: false,
      record: null,
      errorCode: 'NOT_FOUND',
      errorMessage: 'Identificador canônico vazio para leitura no Firestore.',
    };
  }
  try {
    const raw = await adapter.getDoc('solicitacoes_orcamento', cleanId);
    if (!raw) {
      return {
        ok: false,
        record: null,
        errorCode: 'NOT_FOUND',
        errorMessage: `Proposta "${cleanId}" não encontrada no servidor Firestore.`,
      };
    }
    const record = normalizeRawToCanonicalQuote(
      cleanId,
      raw,
      'solicitacoes_orcamento'
    );
    return { ok: true, record };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isUnavailable =
      /offline|unavailable|network|failed to get document from server|timeout|fetch/i.test(
        rawMsg
      );
    return {
      ok: false,
      errorCode: isUnavailable ? 'SERVER_UNAVAILABLE' : 'READ_ERROR',
      errorMessage: isUnavailable
        ? `Servidor Firestore indisponível no momento (${rawMsg}).`
        : `Falha na leitura confirmada do Firestore (${rawMsg}).`,
    };
  }
}

/**
 * Resolve o status alvo seguro para persistência automática antes da geração do PDF,
 * sem regredir propostas já disponibilizadas ou com envio confirmado.
 */
export function resolveTargetStatusForPdfAutoSave(
  currentStatus: CanonicalQuoteStatus
): QuotePdfAutoSaveTargetStatus {
  if (currentStatus === 'proposta_enviada_confirmada') {
    return 'proposta_enviada_confirmada';
  }
  if (currentStatus === 'proposta_disponibilizada') {
    return 'proposta_disponibilizada';
  }
  return 'proposta_preparada';
}

/**
 * Constrói o input do PDF EXCLUSIVAMENTE a partir de um registro canônico
 * confirmado pelo Firestore (nunca de campos mutáveis não persistidos).
 */
export function buildQuotePdfInputFromCanonicalRecord(
  record: CanonicalQuoteRecord,
  companyProfile: CompanyProfile = DEFAULT_COMPANY_PROFILE
): QuotePdfInput {
  return {
    protocol: record.protocol,
    createdAt: record.displayCreatedAt,
    validityDate: formatValidityDatePtBr(
      record.proposal.validityDate,
      DEFAULT_QUOTE_VALIDITY_DAYS
    ),
    vehicleInfo: record.vehicle.summary,
    vehicleModel: record.vehicle.model,
    vehicleEngine: record.vehicle.engine,
    vehicleYear: record.vehicle.year,
    licensePlate: record.vehicle.licensePlate,
    chassis: record.vehicle.chassis,
    customerName: record.customer.name,
    customerDocument: record.customer.document,
    customerContact: record.customer.contactName,
    customerPhone: record.customer.phone,
    customerAddress: record.customer.address,
    customerNeighborhood: record.customer.neighborhood,
    customerZipCode: record.customer.zipCode,
    cityState: record.customer.cityState,
    sellerName: record.proposal.sellerName,
    invoicePaymentType: record.proposal.invoicePaymentType,
    paymentInstallments: record.proposal.paymentInstallments,
    paymentCardBrand: record.proposal.paymentCardBrand,
    invoiceDescription: record.proposal.invoiceDescription,
    paymentTerms: record.proposal.paymentTerms,
    deliveryLeadTime: record.proposal.deliveryLeadTime,
    nfeNumber: record.proposal.nfeNumber,
    nfeStatus: record.proposal.nfeStatus,
    notes: record.proposal.notes,
    discountPercent: record.proposal.discountPercent,
    freightCost: record.proposal.freightCost,
    items: record.items.map((it) => ({
      sku: it.sku,
      catalogSku: it.catalogSku,
      name: it.name,
      description: it.description,
      brand: it.brand,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      itemType: it.itemType,
      madeToOrder: it.madeToOrder,
    })),
    companyProfile,
  };
}

/**
 * Constrói o input do PDF a partir de um `Order` já projetado de um registro canônico.
 * Mantido como utilitário compatível; a emissão oficial em `executeVerifiedQuotePdfEmission`
 * utiliza exclusivamente `buildQuotePdfInputFromCanonicalRecord` com dados confirmados no servidor.
 */
export function buildQuotePdfInputFromPersistedOrder(
  order: Order,
  companyProfile: CompanyProfile = DEFAULT_COMPANY_PROFILE
): QuotePdfInput {
  return {
    protocol: order.protocol,
    createdAt: order.createdAt,
    validityDate: formatValidityDatePtBr(
      order.validityDate,
      DEFAULT_QUOTE_VALIDITY_DAYS
    ),
    vehicleInfo: order.vehicleInfo,
    vehicleModel: order.vehicleModel,
    vehicleEngine: order.vehicleEngine,
    vehicleYear: order.vehicleYear,
    licensePlate: order.licensePlate,
    chassis: order.chassis,
    customerName: order.customerName,
    customerDocument: order.customerDocument,
    customerContact: order.customerContact,
    customerPhone: order.customerPhone,
    customerAddress: order.customerAddress,
    customerNeighborhood: order.customerNeighborhood,
    customerZipCode: order.customerZipCode,
    cityState: order.cityState,
    sellerName: order.sellerName,
    invoicePaymentType: order.invoicePaymentType,
    paymentInstallments: order.paymentInstallments,
    paymentCardBrand: order.paymentCardBrand,
    invoiceDescription: order.invoiceDescription,
    paymentTerms: order.paymentTerms,
    deliveryLeadTime: order.deliveryLeadTime,
    nfeNumber: order.nfeNumber,
    nfeStatus: order.nfeStatus,
    notes: order.notes,
    discountPercent: order.discountPercent ?? 0,
    freightCost: order.freightCost ?? 0,
    items: (order.items || []).map((it) => ({
      sku: it.sku,
      catalogSku: it.catalogSku,
      name: it.name,
      description: it.description,
      brand: it.brand,
      quantity: it.quantity,
      unitPrice: it.unitPrice ?? 0,
      itemType: it.itemType,
      madeToOrder: it.madeToOrder,
    })),
    companyProfile,
  };
}

export interface ConfirmedRecordValidationResult {
  valid: boolean;
  code?: 'UNCONFIRMED_PERSISTENCE' | 'IDENTITY_MISMATCH' | 'INVALID_PERSISTED_DATA';
  message?: string;
}

export function validateConfirmedCanonicalRecordForPdf(params: {
  record: CanonicalQuoteRecord | undefined | null;
  expectedCanonicalId: string;
  expectedProtocol: string;
  previousBaseVersion: number;
}): ConfirmedRecordValidationResult {
  const { record, expectedCanonicalId, expectedProtocol, previousBaseVersion } = params;

  if (!record) {
    return {
      valid: false,
      code: 'UNCONFIRMED_PERSISTENCE',
      message:
        'O Firestore não retornou a confirmação da proposta salva. O PDF oficial foi bloqueado e seu rascunho local foi preservado.',
    };
  }

  const normalizedRecordId = (record.canonicalId || record.id || '').trim();
  const normalizedExpectedId = expectedCanonicalId.trim();
  if (!normalizedRecordId || normalizedRecordId !== normalizedExpectedId) {
    return {
      valid: false,
      code: 'IDENTITY_MISMATCH',
      message: `Identidade da proposta divergente na confirmação do servidor (esperado "${normalizedExpectedId}", confirmado "${normalizedRecordId || 'vazio'}"). O PDF oficial não foi gerado.`,
    };
  }

  const normalizedExpectedProtocol = expectedProtocol.trim();
  const normalizedRecordProtocol = (record.protocol || '').trim();
  if (!normalizedRecordProtocol) {
    return {
      valid: false,
      code: 'INVALID_PERSISTED_DATA',
      message:
        'A proposta confirmada no Firestore está sem protocolo válido. O PDF oficial não foi gerado.',
    };
  }
  if (
    normalizedExpectedProtocol &&
    normalizedExpectedProtocol !== normalizedRecordProtocol
  ) {
    return {
      valid: false,
      code: 'IDENTITY_MISMATCH',
      message: `Protocolo divergente na confirmação do servidor (esperado "${normalizedExpectedProtocol}", confirmado "${normalizedRecordProtocol}"). O PDF oficial não foi gerado.`,
    };
  }

  if (
    typeof record.version !== 'number' ||
    !Number.isFinite(record.version) ||
    record.version < 1 ||
    record.version < previousBaseVersion
  ) {
    return {
      valid: false,
      code: 'UNCONFIRMED_PERSISTENCE',
      message: `Versão persistida inválida (v${String(record.version)}; esperado >= v${previousBaseVersion}). O PDF oficial não foi gerado.`,
    };
  }

  if (!Array.isArray(record.items) || record.items.length === 0) {
    return {
      valid: false,
      code: 'INVALID_PERSISTED_DATA',
      message:
        'A proposta confirmada no servidor não possui itens válidos para emissão do PDF oficial.',
    };
  }

  const confirmedFinancials = calculateProposalFinancials(
    record.items.map((it, idx) => ({
      lineId: ensureQuoteLineId(it.lineId, idx),
      sku: it.sku,
      name: it.name,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      unitCost: it.unitCost,
      madeToOrder: it.madeToOrder,
      itemType: it.itemType,
      brand: it.brand,
      serviceId: it.serviceId,
      catalogProductId: it.catalogProductId,
      catalogSku: it.catalogSku,
    })),
    record.proposal.discountPercent,
    record.proposal.freightCost
  );

  if (!confirmedFinancials.valid) {
    return {
      valid: false,
      code: 'INVALID_PERSISTED_DATA',
      message: `Os valores confirmados no servidor estão inválidos para emissão do PDF oficial: ${confirmedFinancials.errors.join(' ')}`,
    };
  }

  return { valid: true };
}

export function validatePersistedOrderForPdf(
  order: Order,
  expectedCanonicalId: string
): ConfirmedRecordValidationResult {
  const orderCanonicalId = (
    order.canonicalId ||
    order.solicitacaoId ||
    order.id ||
    ''
  ).trim();

  if (!orderCanonicalId || orderCanonicalId !== expectedCanonicalId.trim()) {
    return {
      valid: false,
      code: 'IDENTITY_MISMATCH',
      message:
        'Identidade do orçamento persistido inconsistente. Recarregue a proposta antes de gerar o PDF oficial.',
    };
  }

  if (!order.protocol || !order.protocol.trim()) {
    return {
      valid: false,
      code: 'INVALID_PERSISTED_DATA',
      message:
        'Orçamento sem protocolo confirmado no Firestore. Salve a proposta antes de emitir o PDF oficial.',
    };
  }

  if (order.fromFirestore === false) {
    return {
      valid: false,
      code: 'UNCONFIRMED_PERSISTENCE',
      message:
        'Esta proposta ainda não foi confirmada no Firestore. Salve antes de gerar o PDF oficial.',
    };
  }

  const version = Number(order.version ?? 0);
  if (!Number.isFinite(version) || version < 1) {
    return {
      valid: false,
      code: 'UNCONFIRMED_PERSISTENCE',
      message:
        'Versão persistida da proposta não confirmada no Firestore. Salve antes de gerar o PDF oficial.',
    };
  }

  if (!Array.isArray(order.items) || order.items.length === 0) {
    return {
      valid: false,
      code: 'INVALID_PERSISTED_DATA',
      message:
        'A proposta salva não contém itens válidos para emissão do PDF oficial.',
    };
  }

  const persistedFinancials = calculateProposalFinancials(
    order.items.map((it, idx) => ({
      lineId: ensureQuoteLineId(it.lineId, idx),
      sku: it.sku,
      name: it.name,
      quantity: it.quantity,
      unitPrice: it.unitPrice ?? 0,
      unitCost: it.unitCost,
      madeToOrder: it.madeToOrder,
      itemType: it.itemType,
      brand: it.brand,
      serviceId: it.serviceId,
      catalogProductId: it.catalogProductId,
      catalogSku: it.catalogSku,
    })),
    order.discountPercent ?? 0,
    order.freightCost ?? 0
  );

  if (!persistedFinancials.valid) {
    return {
      valid: false,
      code: 'INVALID_PERSISTED_DATA',
      message: `Os valores persistidos na proposta estão inválidos para emissão do PDF oficial: ${persistedFinancials.errors.join(' ')}`,
    };
  }

  return { valid: true };
}

export function formatPdfEmissionTimestampPtBr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export interface ExecuteVerifiedQuotePdfEmissionParams {
  order: Order;
  canonicalId: string;
  baseVersion: number;
  hasUnsavedChanges: boolean;
  hasRestoredDraft?: boolean;
  hasRemoteConflict: boolean;
  financialsValid: boolean;
  financialsErrors?: string[];
  companyProfile?: CompanyProfile;
  operatorLabel?: string;
  guard: PdfEmissionConcurrencyGuard;
  flushLocalDraft?: () => void;
  fetchConfirmedProposalFromServer?: (
    canonicalId: string
  ) => Promise<ServerConfirmedQuoteFetchOutcome>;
  onRemoteVersionMismatch?: (conflict: ConcurrencyConflictInfo) => void;
  saveCanonicalProposal?: (
    targetStatus: QuotePdfAutoSaveTargetStatus
  ) => Promise<CanonicalProposalSaveOutcome>;
  onCanonicalSaveConfirmed?: (
    confirmedRecord: CanonicalQuoteRecord,
    meta: { partialMirrorFailure: boolean; mirrorWarning?: string }
  ) => void;
  generatePdf?: (input: QuotePdfInput) => QuotePdfGenerationResult;
  onEmissionRecorded?: (emission: QuotePdfEmissionRecord) => void;
  nowIso?: () => string;
}

/**
 * Orquestrador canônico de emissão de PDF comercial oficial (Missão 01 + 01.1):
 * - Captura o contexto imutável no início da operação (zero dependência de referências destruídas);
 * - Impede duplo clique / execuções simultâneas com trava síncrona liberada sempre no `finally`;
 * - Bloqueia emissão se houver conflito remoto não resolvido;
 * - Quando há alterações locais/rascunho: persiste primeiro no Firestore e usa exclusivamente
 *   o registro retornado pela transação confirmada;
 * - Quando NÃO há alterações locais: realiza leitura confirmada diretamente no servidor Firestore,
 *   revalida canonicalId, protocol, version e integridade financeira, bloqueando em indisponibilidade,
 *   documento inexistente ou divergência de versão (nunca substitui silenciosamente por dados locais);
 * - Identifica e sinaliza explicitamente `partialMirrorFailure` (espelho `orders` pendente);
 * - Registra versão, cliente, responsável, data/hora e estado de espelhamento da emissão.
 */
export async function executeVerifiedQuotePdfEmission(
  params: ExecuteVerifiedQuotePdfEmissionParams
): Promise<VerifiedPdfEmissionResult> {
  // Captura imutável do contexto no início da operação (não depende de mutações posteriores da UI)
  const snapshotCanonicalId = params.canonicalId.trim();
  const snapshotExpectedProtocol = (params.order.protocol || '').trim();
  const snapshotBaseVersion = Math.max(1, Number(params.baseVersion) || 1);
  const snapshotMemoryOrderVersion = Math.max(
    1,
    Number(params.order.version ?? params.baseVersion) || 1
  );
  const snapshotCurrentStatus = getEffectiveCanonicalStatus(params.order);
  const snapshotOperatorLabel =
    (params.operatorLabel || '').trim() || 'Operador ERP';
  const snapshotCompanyProfile = params.companyProfile ?? DEFAULT_COMPANY_PROFILE;
  const snapshotNeedsCanonicalSave = Boolean(
    params.hasUnsavedChanges || params.hasRestoredDraft
  );
  const snapshotHasRemoteConflict = Boolean(params.hasRemoteConflict);
  const snapshotFinancialsValid = Boolean(params.financialsValid);
  const snapshotFinancialsErrors = [...(params.financialsErrors || [])];

  const {
    guard,
    flushLocalDraft,
    fetchConfirmedProposalFromServer,
    onRemoteVersionMismatch,
    saveCanonicalProposal,
    onCanonicalSaveConfirmed,
    generatePdf = generateQuoteClientPdf,
    onEmissionRecorded,
    nowIso = () => new Date().toISOString(),
  } = params;

  if (!guard.acquire()) {
    return {
      ok: false,
      code: 'IN_FLIGHT_LOCKED',
      ignoredDuplicate: true,
      draftPreserved: true,
      errorMessage:
        'Já existe um salvamento ou emissão de PDF em andamento. Aguarde a conclusão.',
    };
  }

  try {
    if (snapshotHasRemoteConflict) {
      flushLocalDraft?.();
      return {
        ok: false,
        code: 'REMOTE_CONFLICT_ACTIVE',
        draftPreserved: true,
        errorMessage:
          'Existe um conflito de versão ativo neste orçamento. Recarregue a versão mais recente do Firestore antes de gerar o PDF oficial. Seu rascunho local foi preservado.',
      };
    }

    let confirmedRecord: CanonicalQuoteRecord;
    let partialMirrorFailure = false;
    let mirrorWarning: string | undefined;

    if (snapshotNeedsCanonicalSave) {
      if (!snapshotFinancialsValid) {
        flushLocalDraft?.();
        return {
          ok: false,
          code: 'INVALID_FINANCIALS',
          draftPreserved: true,
          errorMessage:
            snapshotFinancialsErrors.length > 0
              ? `Corrija os valores antes de salvar e gerar o PDF oficial: ${snapshotFinancialsErrors.join(' ')}`
              : 'Corrija os valores da proposta antes de gerar o PDF oficial.',
        };
      }

      // Garante rascunho local salvo sincronamente antes de iniciar qualquer escrita remota
      flushLocalDraft?.();

      if (!saveCanonicalProposal) {
        return {
          ok: false,
          code: 'PERSISTENCE_UNAVAILABLE',
          draftPreserved: true,
          errorMessage:
            'Persistência canônica indisponível no momento. O PDF oficial não pode ser emitido com alterações não salvas no Firestore. Seu rascunho local foi preservado.',
        };
      }

      const targetStatus = resolveTargetStatusForPdfAutoSave(snapshotCurrentStatus);

      let saveOutcome: CanonicalProposalSaveOutcome;
      try {
        saveOutcome = await saveCanonicalProposal(targetStatus);
      } catch (err) {
        flushLocalDraft?.();
        const rawMsg =
          err instanceof Error ? err.message : 'Falha de conexão ao salvar no Firestore.';
        return {
          ok: false,
          code: 'SAVE_FAILED',
          draftPreserved: true,
          errorMessage: `Não foi possível salvar a proposta no Firestore antes de gerar o PDF (${rawMsg}). O PDF oficial não foi gerado e seu rascunho local foi preservado.`,
        };
      }

      if (!saveOutcome.ok) {
        flushLocalDraft?.();
        const isConflict =
          saveOutcome.errorCode === 'CONCURRENCY_CONFLICT' ||
          Boolean(saveOutcome.conflict);
        return {
          ok: false,
          code: isConflict ? 'VERSION_CONFLICT' : 'SAVE_FAILED',
          draftPreserved: true,
          conflict: saveOutcome.conflict,
          errorMessage: isConflict
            ? `${saveOutcome.errorMessage || 'Conflito de versão detectado no Firestore.'} O PDF oficial não foi gerado e seu rascunho local foi preservado para recuperação.`
            : `${saveOutcome.errorMessage || 'Falha ao confirmar o salvamento da proposta no Firestore.'} O PDF oficial não foi gerado e seu rascunho local foi preservado.`,
        };
      }

      const validation = validateConfirmedCanonicalRecordForPdf({
        record: saveOutcome.savedRecord,
        expectedCanonicalId: snapshotCanonicalId,
        expectedProtocol: snapshotExpectedProtocol,
        previousBaseVersion: snapshotBaseVersion,
      });

      if (!validation.valid || !saveOutcome.savedRecord) {
        flushLocalDraft?.();
        return {
          ok: false,
          code: validation.code || 'UNCONFIRMED_PERSISTENCE',
          draftPreserved: true,
          errorMessage:
            validation.message ||
            'Não foi possível confirmar a versão persistida no Firestore. O PDF oficial foi bloqueado e seu rascunho local foi preservado.',
        };
      }

      confirmedRecord = saveOutcome.savedRecord;
      partialMirrorFailure = detectPartialMirrorFailure(
        confirmedRecord,
        Boolean(saveOutcome.partialMirrorFailure)
      );
      if (partialMirrorFailure) {
        mirrorWarning = buildPartialMirrorWarningMessage(confirmedRecord);
      }

      // Confirmação remota recebida: atualiza estado do modal e limpa rascunho local
      onCanonicalSaveConfirmed?.(confirmedRecord, {
        partialMirrorFailure,
        mirrorWarning,
      });
    } else {
      // Sem alterações locais: exige leitura confirmada no servidor Firestore (nunca confia apenas no cache/onSnapshot)
      if (!fetchConfirmedProposalFromServer) {
        return {
          ok: false,
          code: 'SERVER_READ_UNAVAILABLE',
          draftPreserved: false,
          errorMessage:
            'Leitura confirmada no servidor Firestore indisponível. O PDF oficial foi bloqueado para impedir emissão com dados locais ou em cache.',
        };
      }

      let serverFetch: ServerConfirmedQuoteFetchOutcome;
      try {
        serverFetch = await fetchConfirmedProposalFromServer(snapshotCanonicalId);
      } catch (err) {
        const rawMsg =
          err instanceof Error ? err.message : 'Servidor Firestore indisponível.';
        return {
          ok: false,
          code: 'SERVER_READ_UNAVAILABLE',
          draftPreserved: false,
          errorMessage: `Não foi possível confirmar a proposta no servidor Firestore (${rawMsg}). O PDF oficial não foi gerado.`,
        };
      }

      if (!serverFetch.ok) {
        const isNotFound = serverFetch.errorCode === 'NOT_FOUND';
        return {
          ok: false,
          code: isNotFound ? 'REMOTE_NOT_FOUND' : 'SERVER_READ_UNAVAILABLE',
          draftPreserved: false,
          errorMessage: isNotFound
            ? `${serverFetch.errorMessage || 'A proposta não foi encontrada no servidor Firestore.'} O PDF oficial não foi gerado.`
            : `${serverFetch.errorMessage || 'Falha na leitura confirmada do servidor Firestore.'} O PDF oficial não foi gerado.`,
        };
      }

      if (!serverFetch.record) {
        return {
          ok: false,
          code: 'REMOTE_NOT_FOUND',
          draftPreserved: false,
          errorMessage:
            'A proposta não existe mais no servidor Firestore. O PDF oficial não foi gerado.',
        };
      }

      const serverValidation = validateConfirmedCanonicalRecordForPdf({
        record: serverFetch.record,
        expectedCanonicalId: snapshotCanonicalId,
        expectedProtocol: snapshotExpectedProtocol,
        previousBaseVersion: 1,
      });

      if (!serverValidation.valid) {
        return {
          ok: false,
          code: serverValidation.code || 'INVALID_PERSISTED_DATA',
          draftPreserved: false,
          errorMessage:
            serverValidation.message ||
            'Os dados confirmados no servidor Firestore estão inconsistentes para emissão do PDF oficial.',
        };
      }

      if (serverFetch.record.version !== snapshotMemoryOrderVersion) {
        const conflict: ConcurrencyConflictInfo = {
          canonicalId: snapshotCanonicalId,
          expectedVersion: snapshotMemoryOrderVersion,
          remoteVersion: serverFetch.record.version,
          remoteStatus: serverFetch.record.canonicalStatus,
          remoteUpdatedAt: serverFetch.record.updatedAt,
          remoteRecord: serverFetch.record,
        };
        onRemoteVersionMismatch?.(conflict);
        return {
          ok: false,
          code: 'REMOTE_VERSION_MISMATCH',
          draftPreserved: false,
          conflict,
          errorMessage: `Divergência de versão detectada no servidor Firestore (tela: v${snapshotMemoryOrderVersion}, servidor: v${serverFetch.record.version}). Recarregue a versão mais recente antes de gerar o PDF oficial.`,
        };
      }

      confirmedRecord = serverFetch.record;
      partialMirrorFailure = detectPartialMirrorFailure(confirmedRecord, false);
      if (partialMirrorFailure) {
        mirrorWarning = buildPartialMirrorWarningMessage(confirmedRecord);
      }
    }

    const pdfInput = buildQuotePdfInputFromCanonicalRecord(
      confirmedRecord,
      snapshotCompanyProfile
    );
    const confirmedVersion = confirmedRecord.version;
    const confirmedProposalVersionNumber =
      confirmedRecord.proposal.proposalVersionNumber ??
      confirmedRecord.proposalVersions?.length ??
      0;
    const confirmedProtocol = confirmedRecord.protocol;
    const confirmedStatus = confirmedRecord.canonicalStatus;
    const confirmedCustomerName = confirmedRecord.customer.name;

    let pdfResult: QuotePdfGenerationResult;
    try {
      pdfResult = generatePdf(pdfInput);
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? err.message
          : 'Erro inesperado ao montar o arquivo PDF.';
      return {
        ok: false,
        code: 'PDF_GENERATION_FAILED',
        draftPreserved: !snapshotNeedsCanonicalSave,
        savedBeforePdfFailure: snapshotNeedsCanonicalSave,
        partialMirrorFailure,
        mirrorWarning,
        errorMessage: snapshotNeedsCanonicalSave
          ? `A proposta foi salva na coleção canônica (v${confirmedVersion})${
              partialMirrorFailure
                ? ' com falha no espelhamento "orders"'
                : ''
            }, mas houve falha ao gerar o arquivo PDF: ${errMsg}`
          : `Falha ao gerar o PDF oficial da versão v${confirmedVersion}: ${errMsg}`,
      };
    }

    const emittedAtIso = nowIso();

    const emission: QuotePdfEmissionRecord = {
      canonicalId: snapshotCanonicalId,
      protocol: confirmedProtocol,
      customerName: confirmedCustomerName,
      documentVersion: confirmedVersion,
      proposalVersionNumber: confirmedProposalVersionNumber,
      canonicalStatus: confirmedStatus,
      emittedAtIso,
      emittedBy: snapshotOperatorLabel,
      filename: pdfResult.filename,
      partsSubtotal: pdfResult.partsSubtotal,
      servicesSubtotal: pdfResult.servicesSubtotal,
      finalTotal: pdfResult.finalTotal,
      autoSavedBeforeEmission: snapshotNeedsCanonicalSave,
      partialMirrorFailure,
      ...(mirrorWarning ? { mirrorWarning } : {}),
    };

    onEmissionRecorded?.(emission);

    const versionTag =
      confirmedProposalVersionNumber > 0
        ? `v${confirmedVersion} · Proposta #${confirmedProposalVersionNumber}`
        : `v${confirmedVersion}`;
    const emittedAtLabel = formatPdfEmissionTimestampPtBr(emittedAtIso);
    const statusShortLabel =
      CANONICAL_STATUS_METADATA[confirmedStatus]?.shortLabel ?? confirmedStatus;

    const baseMessage = snapshotNeedsCanonicalSave
      ? `Alterações confirmadas na coleção canônica (${versionTag} · ${statusShortLabel}) e PDF oficial "${pdfResult.filename}" emitido por ${snapshotOperatorLabel} em ${emittedAtLabel} (Total: ${formatCurrencyBRL(pdfResult.finalTotal)}).`
      : `PDF oficial "${pdfResult.filename}" emitido após confirmação no servidor Firestore (${versionTag} · ${statusShortLabel}) por ${snapshotOperatorLabel} em ${emittedAtLabel} (Total: ${formatCurrencyBRL(pdfResult.finalTotal)}).`;

    const message = partialMirrorFailure
      ? `${baseMessage} Atenção: sincronização parcial — houve falha no espelhamento da coleção "orders" (pendente de recuperação).`
      : baseMessage;

    return {
      ok: true,
      pdfResult,
      emission,
      confirmedRecord,
      autoSaved: snapshotNeedsCanonicalSave,
      partialMirrorFailure,
      ...(mirrorWarning ? { mirrorWarning } : {}),
      message,
    };
  } finally {
    guard.release();
  }
}
