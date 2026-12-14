import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createInMemoryCanonicalAdapter,
  executeCanonicalCreateQuote,
  executeCanonicalProposalSave,
} from './canonicalSyncEngine';
import { canonicalQuoteToOrder } from './erpLogic';
import {
  buildQuotePdfDocumentModel,
  type QuotePdfInput,
} from './quotePdfGenerator';
import {
  clearQuotePricingDraft,
  loadQuotePricingDraft,
  saveQuotePricingDraft,
  type MinimalStorageLike,
  type QuotePricingDraftPayload,
} from './quoteDraftStorage';
import {
  buildQuotePdfInputFromCanonicalRecord,
  buildQuotePdfInputFromPersistedOrder,
  canCloseQuoteModal,
  createPdfEmissionConcurrencyGuard,
  createPdfEmissionEventPayload,
  detectPartialMirrorFailure,
  executeVerifiedQuotePdfEmission,
  fetchConfirmedCanonicalRecordFromAdapter,
  resolveTargetStatusForPdfAutoSave,
  type QuotePdfEmissionRecord,
  type QuotePdfGenerationResult,
} from './quotePdfIntegrity';
import type { ConcurrencyConflictInfo } from './canonicalSyncEngine';
import type { OrderItem } from './erpLogic';
import type { CanonicalItem } from './canonicalContract';

type DraftBody = Omit<
  QuotePricingDraftPayload,
  'schemaVersion' | 'canonicalId' | 'savedAtIso'
>;

function createTestDraftPayload(overrides: Partial<DraftBody>): DraftBody {
  return {
    baseVersion: 1,
    editableItems: [],
    priceInputsByLine: {},
    costInputsByLine: {},
    qtyInputsByLine: {},
    discountInput: '',
    freightInput: '',
    paymentTerms: 'PIX À VISTA',
    isCustomPaymentTerms: false,
    deliveryLeadTime: 'Pronta entrega',
    sellerNote: '',
    vehicleModel: '',
    vehicleEngine: '',
    vehicleYear: '',
    licensePlate: '',
    chassis: '',
    customerName: 'AUTO CENTER SILVA LTDA',
    customerPhone: '19999887766',
    customerDocument: '',
    customerContact: '',
    customerAddress: '',
    customerNeighborhood: '',
    customerZipCode: '',
    customerCityState: 'Campinas / SP',
    sellerName: 'Lucas',
    isCustomSellerInput: false,
    validityDate: '30/12/2026',
    invoicePaymentType: 'PIX À VISTA',
    paymentInstallments: 1,
    paymentCardBrand: '',
    isCustomCardBrand: false,
    invoiceDescription: '',
    nfeNumber: '',
    nfeStatus: 'nao_emitida',
    operationNatureId: '',
    operationNatureDescription: '',
    operationCfop: '',
    ...overrides,
  };
}

function toCanonicalItems(items: OrderItem[]): CanonicalItem[] {
  return items.map((it) => ({
    ...it,
    unitPrice: it.unitPrice ?? 0,
  }));
}

function createMemoryStorage(): MinimalStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function createFakePdfGenerator(capturedInputs: QuotePdfInput[]) {
  return (input: QuotePdfInput): QuotePdfGenerationResult => {
    capturedInputs.push(input);
    const model = buildQuotePdfDocumentModel(input);
    return {
      filename: model.filename,
      partsSubtotal: model.partsSubtotal,
      servicesSubtotal: model.servicesSubtotal,
      finalTotal: model.finalTotal,
    };
  };
}

const TEST_ACTOR = {
  uid: 'uid-admin-1',
  email: 'lucas@mangueiras.com.br',
  role: 'admin' as const,
};

async function seedPersistedQuote() {
  const adapter = createInMemoryCanonicalAdapter();
  const created = await executeCanonicalCreateQuote(
    adapter,
    {
      protocol: 'ORC-2026-0101',
      origin: 'erp_manual',
      customerName: 'AUTO CENTER SILVA LTDA',
      customerPhone: '19999887766',
      cityState: 'Campinas / SP',
      vehicleSummary: 'Scania R450 2022',
      rawPartsText: 'Mangueira Hidráulica R2 3/4',
      items: [
        {
          lineId: 'line-1',
          sku: 'MNG-100',
          name: 'Mangueira Hidráulica R2 3/4',
          quantity: 2,
          unitPrice: 150,
          unitCost: 80,
        },
      ],
    },
    TEST_ACTOR
  );

  assert.equal(created.ok, true);
  assert.ok(created.record);

  const saved = await executeCanonicalProposalSave(adapter, {
    canonicalId: created.record.canonicalId,
    expectedVersion: created.record.version,
    targetStatus: 'proposta_preparada',
    items: [
      {
        lineId: 'line-1',
        sku: 'MNG-100',
        name: 'Mangueira Hidráulica R2 3/4',
        quantity: 2,
        unitPrice: 150,
        unitCost: 80,
      },
    ],
    discountPercent: 0,
    freightCost: 25,
    paymentTerms: 'PIX À VISTA',
    deliveryLeadTime: 'Pronta entrega',
    notes: 'Proposta inicial confirmada no Firestore',
    invoiceDetails: {
      sellerName: 'Lucas',
      validityDate: '30/12/2026',
    },
    actor: TEST_ACTOR,
  });

  assert.equal(saved.ok, true);
  assert.ok(saved.record);
  return { adapter, record: saved.record };
}

describe('Missão 01 — Integridade de Propostas e Emissão Oficial de PDF', () => {
  it('1. PDF com proposta já salva: confirma no servidor sem escrita redundante usando dados persistidos e registra metadados', async () => {
    const { adapter, record } = await seedPersistedQuote();
    const persistedOrder = canonicalQuoteToOrder(record);

    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];
    const recordedEmissions: QuotePdfEmissionRecord[] = [];
    let saveCalls = 0;
    let serverReadCalls = 0;

    const result = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: false,
      hasRestoredDraft: false,
      hasRemoteConflict: false,
      financialsValid: true,
      operatorLabel: 'lucas@mangueiras.com.br',
      guard,
      fetchConfirmedProposalFromServer: async (canonicalId) => {
        serverReadCalls += 1;
        return fetchConfirmedCanonicalRecordFromAdapter(adapter, canonicalId);
      },
      saveCanonicalProposal: async () => {
        saveCalls += 1;
        return { ok: true, savedRecord: record };
      },
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
      onEmissionRecorded: (emission) => recordedEmissions.push(emission),
      nowIso: () => '2026-12-14T15:30:00.000Z',
    });

    assert.equal(result.ok, true);
    assert.equal(saveCalls, 0, 'Não deve acionar escrita redundante quando não há alterações pendentes');
    assert.equal(serverReadCalls, 1, 'Deve confirmar o documento no servidor Firestore antes de emitir');
    assert.equal(capturedPdfInputs.length, 1);
    assert.equal(recordedEmissions.length, 1);

    if (result.ok) {
      assert.equal(result.autoSaved, false);
      assert.equal(result.emission.documentVersion, record.version);
      assert.equal(
        result.emission.proposalVersionNumber,
        record.proposal.proposalVersionNumber
      );
      assert.equal(result.emission.emittedBy, 'lucas@mangueiras.com.br');
      assert.equal(result.emission.emittedAtIso, '2026-12-14T15:30:00.000Z');
      assert.equal(result.emission.autoSavedBeforeEmission, false);
      assert.equal(result.emission.finalTotal, 325);
      assert.match(result.message, /v2/);
      assert.match(result.message, /lucas@mangueiras\.com\.br/);
    }
    assert.equal(guard.isLocked(), false);
  });

  it('2. PDF com alterações pendentes: persiste no Firestore antes, aguarda confirmação, limpa rascunho e emite da versão confirmada', async () => {
    const { adapter, record } = await seedPersistedQuote();
    const persistedOrder = canonicalQuoteToOrder(record);
    const storage = createMemoryStorage();
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];
    const recordedEmissions: QuotePdfEmissionRecord[] = [];
    let confirmedVersionInUi = record.version;
    let unsavedFlagInUi = true;

    const draftPayload = createTestDraftPayload({
      baseVersion: record.version,
      editableItems: [
        {
          lineId: 'line-1',
          sku: 'MNG-100',
          name: 'Mangueira Hidráulica R2 3/4',
          quantity: 3,
          unitPrice: 200,
          unitCost: 80,
        },
      ],
      priceInputsByLine: { 'line-1': '200,00' },
      costInputsByLine: { 'line-1': '80,00' },
      qtyInputsByLine: { 'line-1': '3' },
      discountInput: '10',
      freightInput: '40,00',
      paymentTerms: 'BOLETO 30 DIAS',
      isCustomPaymentTerms: false,
      deliveryLeadTime: '2 dias úteis',
      sellerNote: 'Valor revisado para frota pesada',
    });

    const result = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: true,
      hasRemoteConflict: false,
      financialsValid: true,
      operatorLabel: 'Lucas Admin',
      guard,
      flushLocalDraft: () => {
        saveQuotePricingDraft(record.canonicalId, draftPayload, storage);
      },
      saveCanonicalProposal: async (targetStatus) => {
        const res = await executeCanonicalProposalSave(adapter, {
          canonicalId: record.canonicalId,
          expectedVersion: record.version,
          targetStatus,
          items: toCanonicalItems(draftPayload.editableItems),
          discountPercent: 10,
          freightCost: 40,
          paymentTerms: draftPayload.paymentTerms,
          deliveryLeadTime: draftPayload.deliveryLeadTime,
          notes: draftPayload.sellerNote,
          actor: TEST_ACTOR,
        });
        return {
          ok: res.ok,
          errorMessage: res.message,
          errorCode: res.errorCode,
          conflict: res.conflict,
          savedRecord: res.record,
        };
      },
      onCanonicalSaveConfirmed: (savedRecord) => {
        confirmedVersionInUi = savedRecord.version;
        unsavedFlagInUi = false;
        clearQuotePricingDraft(record.canonicalId, storage);
      },
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
      onEmissionRecorded: (emission) => recordedEmissions.push(emission),
      nowIso: () => '2026-12-14T16:00:00.000Z',
    });

    assert.equal(result.ok, true);
    assert.equal(capturedPdfInputs.length, 1);
    assert.equal(confirmedVersionInUi, record.version + 1);
    assert.equal(unsavedFlagInUi, false);
    assert.equal(
      loadQuotePricingDraft(record.canonicalId, storage),
      null,
      'Rascunho local deve ser limpo somente após confirmação remota'
    );

    if (result.ok) {
      assert.equal(result.autoSaved, true);
      assert.equal(result.emission.documentVersion, 3);
      assert.equal(result.emission.proposalVersionNumber, 2);
      assert.equal(result.emission.autoSavedBeforeEmission, true);
      // 3 * 200 = 600; 10% desconto = 540; + 40 frete = 580
      assert.equal(result.emission.finalTotal, 580);
      assert.equal(capturedPdfInputs[0].paymentTerms, 'BOLETO 30 DIAS');
      assert.equal(capturedPdfInputs[0].freightCost, 40);
      assert.equal(capturedPdfInputs[0].discountPercent, 10);
    }

    // Verifica que status já confirmado de envio não é regredido no auto-save
    assert.equal(
      resolveTargetStatusForPdfAutoSave('proposta_enviada_confirmada'),
      'proposta_enviada_confirmada'
    );
    assert.equal(
      resolveTargetStatusForPdfAutoSave('proposta_disponibilizada'),
      'proposta_disponibilizada'
    );
    assert.equal(
      resolveTargetStatusForPdfAutoSave('novo_pedido'),
      'proposta_preparada'
    );
  });

  it('3. Falha de conexão durante salvamento: bloqueia emissão do PDF, exibe erro claro e preserva rascunho local', async () => {
    const { adapter, record } = await seedPersistedQuote();
    const persistedOrder = canonicalQuoteToOrder(record);
    const storage = createMemoryStorage();
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];
    const recordedEmissions: QuotePdfEmissionRecord[] = [];

    adapter.failNextTransactionCommit = true;

    const unsavedDraft = createTestDraftPayload({
      baseVersion: record.version,
      editableItems: [
        {
          lineId: 'line-1',
          sku: 'MNG-100',
          name: 'Mangueira Hidráulica R2 3/4',
          quantity: 5,
          unitPrice: 185.5,
        },
      ],
      priceInputsByLine: { 'line-1': '185,50' },
      costInputsByLine: { 'line-1': '80,00' },
      qtyInputsByLine: { 'line-1': '5' },
      discountInput: '5',
      freightInput: '0',
      paymentTerms: 'PIX À VISTA',
      isCustomPaymentTerms: false,
      deliveryLeadTime: 'Imediato',
      sellerNote: 'Editado offline antes de cair a conexão',
    });

    const result = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: true,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      flushLocalDraft: () => {
        saveQuotePricingDraft(record.canonicalId, unsavedDraft, storage);
      },
      saveCanonicalProposal: async (targetStatus) => {
        const res = await executeCanonicalProposalSave(adapter, {
          canonicalId: record.canonicalId,
          expectedVersion: record.version,
          targetStatus,
          items: toCanonicalItems(unsavedDraft.editableItems),
          discountPercent: 5,
          freightCost: 0,
          paymentTerms: unsavedDraft.paymentTerms,
          deliveryLeadTime: unsavedDraft.deliveryLeadTime,
          notes: unsavedDraft.sellerNote,
          actor: TEST_ACTOR,
        });
        return {
          ok: res.ok,
          errorMessage: res.message,
          errorCode: res.errorCode,
          conflict: res.conflict,
          savedRecord: res.record,
        };
      },
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
      onEmissionRecorded: (emission) => recordedEmissions.push(emission),
    });

    assert.equal(result.ok, false);
    assert.equal(
      capturedPdfInputs.length,
      0,
      'PDF oficial NÃO pode ser gerado quando a persistência no Firestore falha'
    );
    assert.equal(recordedEmissions.length, 0);
    if (!result.ok) {
      assert.equal(result.code, 'SAVE_FAILED');
      assert.equal(result.draftPreserved, true);
      assert.match(result.errorMessage, /PDF oficial não foi gerado/i);
    }

    const preservedDraft = loadQuotePricingDraft(record.canonicalId, storage);
    assert.ok(preservedDraft, 'Rascunho local deve permanecer salvo após falha');
    assert.equal(preservedDraft.priceInputsByLine['line-1'], '185,50');
    assert.equal(preservedDraft.sellerNote, 'Editado offline antes de cair a conexão');
    assert.equal(guard.isLocked(), false);
  });

  it('4. Conflito de versão: bloqueia PDF quando outra sessão alterou a proposta e preserva rascunho local', async () => {
    const { adapter, record } = await seedPersistedQuote();
    const staleOrder = canonicalQuoteToOrder(record);
    const storage = createMemoryStorage();
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];

    // Outra sessão salva a versão seguinte no Firestore (v2 -> v3)
    const remoteUpdate = await executeCanonicalProposalSave(adapter, {
      canonicalId: record.canonicalId,
      expectedVersion: record.version,
      targetStatus: 'proposta_preparada',
      items: [
        {
          lineId: 'line-1',
          sku: 'MNG-100',
          name: 'Mangueira Hidráulica R2 3/4',
          quantity: 2,
          unitPrice: 170,
        },
      ],
      discountPercent: 0,
      freightCost: 30,
      paymentTerms: 'PIX À VISTA',
      deliveryLeadTime: 'Pronta entrega',
      actor: {
        uid: 'uid-admin-2',
        email: 'outro.operador@mangueiras.com.br',
        role: 'admin',
      },
    });
    assert.equal(remoteUpdate.ok, true);

    const localDraft = createTestDraftPayload({
      baseVersion: record.version,
      editableItems: [
        {
          lineId: 'line-1',
          sku: 'MNG-100',
          name: 'Mangueira Hidráulica R2 3/4',
          quantity: 2,
          unitPrice: 160,
        },
      ],
      priceInputsByLine: { 'line-1': '160,00' },
      costInputsByLine: { 'line-1': '80,00' },
      qtyInputsByLine: { 'line-1': '2' },
      discountInput: '0',
      freightInput: '0',
      paymentTerms: 'PIX À VISTA',
      isCustomPaymentTerms: false,
      deliveryLeadTime: 'Pronta entrega',
      sellerNote: 'Alteração concorrente local',
    });

    const result = await executeVerifiedQuotePdfEmission({
      order: staleOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: true,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      flushLocalDraft: () => {
        saveQuotePricingDraft(record.canonicalId, localDraft, storage);
      },
      saveCanonicalProposal: async (targetStatus) => {
        const res = await executeCanonicalProposalSave(adapter, {
          canonicalId: record.canonicalId,
          expectedVersion: record.version,
          targetStatus,
          items: toCanonicalItems(localDraft.editableItems),
          discountPercent: 0,
          freightCost: 0,
          paymentTerms: localDraft.paymentTerms,
          deliveryLeadTime: localDraft.deliveryLeadTime,
          notes: localDraft.sellerNote,
          actor: TEST_ACTOR,
        });
        return {
          ok: res.ok,
          errorMessage: res.message,
          errorCode: res.errorCode,
          conflict: res.conflict,
          savedRecord: res.record,
        };
      },
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });

    assert.equal(result.ok, false);
    assert.equal(capturedPdfInputs.length, 0);
    if (!result.ok) {
      assert.equal(result.code, 'VERSION_CONFLICT');
      assert.equal(result.draftPreserved, true);
      assert.ok(result.conflict);
      assert.equal(result.conflict.remoteVersion, 3);
      assert.match(result.errorMessage, /Conflito/i);
    }

    const preserved = loadQuotePricingDraft(record.canonicalId, storage);
    assert.ok(preserved);
    assert.equal(preserved.priceInputsByLine['line-1'], '160,00');

    // Também bloqueia se um conflito remoto já estiver ativo no modal mesmo sem novas edições
    const blockedByActiveConflict = await executeVerifiedQuotePdfEmission({
      order: staleOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: false,
      hasRemoteConflict: true,
      financialsValid: true,
      guard,
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });
    assert.equal(blockedByActiveConflict.ok, false);
    assert.equal(capturedPdfInputs.length, 0);
    if (!blockedByActiveConflict.ok) {
      assert.equal(blockedByActiveConflict.code, 'REMOTE_CONFLICT_ACTIVE');
    }
  });

  it('5. Duplo clique: impede chamadas simultâneas e geração duplicada de PDF', async () => {
    const { adapter, record } = await seedPersistedQuote();
    const persistedOrder = canonicalQuoteToOrder(record);
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];
    let saveCalls = 0;

    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });

    const commonParams = {
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: true,
      hasRemoteConflict: false,
      financialsValid: true,
      operatorLabel: 'Lucas',
      guard,
      saveCanonicalProposal: async (targetStatus: 'proposta_preparada' | 'proposta_disponibilizada' | 'proposta_enviada_confirmada') => {
        saveCalls += 1;
        await saveGate;
        const res = await executeCanonicalProposalSave(adapter, {
          canonicalId: record.canonicalId,
          expectedVersion: record.version,
          targetStatus,
          items: [
            {
              lineId: 'line-1',
              sku: 'MNG-100',
              name: 'Mangueira Hidráulica R2 3/4',
              quantity: 2,
              unitPrice: 175,
            },
          ],
          discountPercent: 0,
          freightCost: 0,
          paymentTerms: 'PIX À VISTA',
          deliveryLeadTime: 'Pronta entrega',
          actor: TEST_ACTOR,
        });
        return {
          ok: res.ok,
          errorMessage: res.message,
          errorCode: res.errorCode,
          savedRecord: res.record,
        };
      },
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    };

    const firstClick = executeVerifiedQuotePdfEmission(commonParams);
    const secondClick = executeVerifiedQuotePdfEmission(commonParams);

    const secondResult = await secondClick;
    assert.equal(secondResult.ok, false);
    if (!secondResult.ok) {
      assert.equal(secondResult.code, 'IN_FLIGHT_LOCKED');
      assert.equal(secondResult.ignoredDuplicate, true);
    }

    releaseSave();
    const firstResult = await firstClick;
    assert.equal(firstResult.ok, true);
    assert.equal(saveCalls, 1, 'Apenas uma operação de salvamento deve ocorrer');
    assert.equal(
      capturedPdfInputs.length,
      1,
      'Apenas um PDF oficial deve ser gerado no duplo clique'
    );
    assert.equal(guard.isLocked(), false, 'Trava deve ser liberada após término');
  });

  it('6. Recuperação de rascunho: preserva dados editados após falha e permite recuperar e emitir após reconexão', async () => {
    const { adapter, record } = await seedPersistedQuote();
    const persistedOrder = canonicalQuoteToOrder(record);
    const storage = createMemoryStorage();
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];

    const draftBeforeOutage = createTestDraftPayload({
      baseVersion: record.version,
      editableItems: [
        {
          lineId: 'line-1',
          sku: 'MNG-100',
          name: 'Mangueira Hidráulica R2 3/4',
          quantity: 4,
          unitPrice: 210,
        },
        {
          lineId: 'line-2',
          sku: 'SRV-01',
          name: 'Prensagem e Teste Hidrostático',
          quantity: 1,
          unitPrice: 120,
          itemType: 'service',
          madeToOrder: true,
        },
      ],
      priceInputsByLine: { 'line-1': '210,00', 'line-2': '120,00' },
      costInputsByLine: { 'line-1': '95,00', 'line-2': '' },
      qtyInputsByLine: { 'line-1': '4', 'line-2': '1' },
      discountInput: '0',
      freightInput: '50,00',
      paymentTerms: 'CARTÃO DE CRÉDITO',
      isCustomPaymentTerms: false,
      deliveryLeadTime: '1 dia útil',
      sellerNote: 'Recuperado após queda de internet',
    });

    // Tentativa 1: falha de rede (exceção)
    const failedAttempt = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: true,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      flushLocalDraft: () => {
        saveQuotePricingDraft(record.canonicalId, draftBeforeOutage, storage);
      },
      saveCanonicalProposal: async () => {
        throw new Error('Failed to fetch: offline');
      },
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });

    assert.equal(failedAttempt.ok, false);
    assert.equal(capturedPdfInputs.length, 0);

    // Simula reabertura do modal carregando o rascunho salvo localmente
    const recoveredDraft = loadQuotePricingDraft(record.canonicalId, storage);
    assert.ok(recoveredDraft);
    assert.equal(recoveredDraft.editableItems.length, 2);
    assert.equal(recoveredDraft.freightInput, '50,00');
    assert.equal(recoveredDraft.sellerNote, 'Recuperado após queda de internet');

    // Tentativa 2: conexão restabelecida com rascunho restaurado (hasRestoredDraft: true)
    const retryResult = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: recoveredDraft.baseVersion,
      hasUnsavedChanges: true,
      hasRestoredDraft: true,
      hasRemoteConflict: false,
      financialsValid: true,
      operatorLabel: 'Lucas',
      guard,
      flushLocalDraft: () => {
        saveQuotePricingDraft(record.canonicalId, draftBeforeOutage, storage);
      },
      saveCanonicalProposal: async (targetStatus) => {
        const res = await executeCanonicalProposalSave(adapter, {
          canonicalId: record.canonicalId,
          expectedVersion: recoveredDraft.baseVersion,
          targetStatus,
          items: toCanonicalItems(recoveredDraft.editableItems),
          discountPercent: 0,
          freightCost: 50,
          paymentTerms: recoveredDraft.paymentTerms,
          deliveryLeadTime: recoveredDraft.deliveryLeadTime,
          notes: recoveredDraft.sellerNote,
          actor: TEST_ACTOR,
        });
        return {
          ok: res.ok,
          errorMessage: res.message,
          errorCode: res.errorCode,
          savedRecord: res.record,
        };
      },
      onCanonicalSaveConfirmed: () => {
        clearQuotePricingDraft(record.canonicalId, storage);
      },
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });

    assert.equal(retryResult.ok, true);
    assert.equal(capturedPdfInputs.length, 1);
    assert.equal(loadQuotePricingDraft(record.canonicalId, storage), null);
    if (retryResult.ok) {
      // Peças: 4 * 210 = 840 | Serviços: 120 | Frete: 50 => 1010
      assert.equal(retryResult.emission.partsSubtotal, 840);
      assert.equal(retryResult.emission.servicesSubtotal, 120);
      assert.equal(retryResult.emission.finalTotal, 1010);
      assert.equal(retryResult.emission.documentVersion, 3);
    }
  });

  it('7. Correspondência estrita: PDF gerado reflete exclusivamente a versão confirmada no Firestore e bloqueia identidade/confirmação divergente', async () => {
    const { record } = await seedPersistedQuote();
    const persistedOrder = canonicalQuoteToOrder(record);
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];

    // Caso A: Firestore retorna registro confirmado com valores normalizados/consolidados
    const serverConfirmedRecord = {
      ...record,
      version: record.version + 1,
      customer: {
        ...record.customer,
        name: 'AUTO CENTER SILVA LTDA (CONFIRMADO)',
      },
      items: [
        {
          ...record.items[0],
          quantity: 2,
          unitPrice: 199.9,
          totalPrice: 399.8,
        },
      ],
      proposal: {
        ...record.proposal,
        proposalVersionNumber: 2,
        discountPercent: 5,
        freightCost: 30,
        partsSubtotal: 399.8,
        servicesSubtotal: 0,
        subtotal: 399.8,
        finalTotal: 409.81,
        paymentTerms: 'PIX CONFIRMADO',
      },
    };

    const okResult = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: true,
      hasRemoteConflict: false,
      financialsValid: true,
      operatorLabel: 'auditor@mangueiras.com.br',
      guard,
      saveCanonicalProposal: async () => ({
        ok: true,
        savedRecord: serverConfirmedRecord,
      }),
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });

    assert.equal(okResult.ok, true);
    assert.equal(capturedPdfInputs.length, 1);
    const expectedFromCanonical = buildQuotePdfInputFromCanonicalRecord(
      serverConfirmedRecord
    );
    const pdfModel = buildQuotePdfDocumentModel(capturedPdfInputs[0]);
    const expectedModel = buildQuotePdfDocumentModel(expectedFromCanonical);

    assert.equal(pdfModel.protocol, expectedModel.protocol);
    assert.equal(pdfModel.customerName, expectedModel.customerName);
    assert.equal(pdfModel.finalTotal, expectedModel.finalTotal);
    assert.equal(pdfModel.partsSubtotal, expectedModel.partsSubtotal);
    assert.equal(pdfModel.freightCost, expectedModel.freightCost);
    assert.equal(pdfModel.discountPercent, expectedModel.discountPercent);
    assert.equal(pdfModel.rows[0].unitPrice, 199.9);

    // Verifica que buildQuotePdfInputFromPersistedOrder também espelha 100% o Order persistido
    const orderInput = buildQuotePdfInputFromPersistedOrder(
      canonicalQuoteToOrder(serverConfirmedRecord)
    );
    assert.equal(orderInput.customerName, expectedFromCanonical.customerName);
    assert.equal(orderInput.items[0].unitPrice, 199.9);

    // Caso B: Salvamento retorna ok=true mas SEM savedRecord (sem confirmação explícita) -> BLOQUEIA PDF
    const unconfirmedResult = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: true,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      saveCanonicalProposal: async () => ({
        ok: true,
        savedRecord: undefined,
      }),
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });
    assert.equal(unconfirmedResult.ok, false);
    if (!unconfirmedResult.ok) {
      assert.equal(unconfirmedResult.code, 'UNCONFIRMED_PERSISTENCE');
    }
    assert.equal(capturedPdfInputs.length, 1, 'Não deve gerar PDF sem registro confirmado');

    // Caso C: Salvamento retorna registro com canonicalId de outra proposta -> BLOQUEIA PDF
    const mismatchedIdentityResult = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: true,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      saveCanonicalProposal: async () => ({
        ok: true,
        savedRecord: {
          ...serverConfirmedRecord,
          id: 'outro-id-divergente',
          canonicalId: 'outro-id-divergente',
        },
      }),
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });
    assert.equal(mismatchedIdentityResult.ok, false);
    if (!mismatchedIdentityResult.ok) {
      assert.equal(mismatchedIdentityResult.code, 'IDENTITY_MISMATCH');
    }
    assert.equal(capturedPdfInputs.length, 1, 'Não deve gerar PDF quando identidade divergir');
  });
});

describe('Missão 01.1 — Hardening e Correções Pós-Implementação', () => {
  it('8. Fechamento do modal durante emissão: bloqueia fechamento enquanto em andamento e conclui com segurança sem depender de referências destruídas', async () => {
    assert.equal(
      canCloseQuoteModal({
        isSaving: false,
        isGeneratingPdf: false,
        saveInFlight: false,
        pdfGuardLocked: false,
      }),
      true
    );
    assert.equal(
      canCloseQuoteModal({
        isSaving: false,
        isGeneratingPdf: true,
        saveInFlight: false,
        pdfGuardLocked: false,
      }),
      false
    );
    assert.equal(
      canCloseQuoteModal({
        isSaving: true,
        isGeneratingPdf: false,
        saveInFlight: false,
        pdfGuardLocked: false,
      }),
      false
    );
    assert.equal(
      canCloseQuoteModal({
        isSaving: false,
        isGeneratingPdf: false,
        saveInFlight: true,
        pdfGuardLocked: false,
      }),
      false
    );
    assert.equal(
      canCloseQuoteModal({
        isSaving: false,
        isGeneratingPdf: false,
        saveInFlight: false,
        pdfGuardLocked: true,
      }),
      false
    );

    const { adapter, record } = await seedPersistedQuote();
    const mutableOrder = canonicalQuoteToOrder(record);
    const storage = createMemoryStorage();
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];
    const recordedEmissions: QuotePdfEmissionRecord[] = [];
    let isModalMounted = true;
    let closeAttemptsBlocked = 0;

    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });

    const emissionPromise = executeVerifiedQuotePdfEmission({
      order: mutableOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: true,
      hasRemoteConflict: false,
      financialsValid: true,
      operatorLabel: 'Lucas',
      guard,
      flushLocalDraft: () => {
        saveQuotePricingDraft(
          record.canonicalId,
          createTestDraftPayload({ baseVersion: record.version }),
          storage
        );
      },
      saveCanonicalProposal: async (targetStatus) => {
        await saveGate;
        const res = await executeCanonicalProposalSave(adapter, {
          canonicalId: record.canonicalId,
          expectedVersion: record.version,
          targetStatus,
          items: [
            {
              lineId: 'line-1',
              sku: 'MNG-100',
              name: 'Mangueira Hidráulica R2 3/4',
              quantity: 2,
              unitPrice: 180,
            },
          ],
          discountPercent: 0,
          freightCost: 20,
          paymentTerms: 'PIX À VISTA',
          deliveryLeadTime: 'Pronta entrega',
          actor: TEST_ACTOR,
        });
        return {
          ok: res.ok,
          errorMessage: res.message,
          errorCode: res.errorCode,
          conflict: res.conflict,
          savedRecord: res.record,
          partialMirrorFailure: res.partialMirrorFailure,
        };
      },
      onCanonicalSaveConfirmed: () => {
        clearQuotePricingDraft(record.canonicalId, storage);
        if (!isModalMounted) {
          // Simula guarda de setState após desmontagem
          return;
        }
      },
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
      onEmissionRecorded: (emission) => recordedEmissions.push(emission),
    });

    // Enquanto em voo, tentativa de fechar modal é bloqueada
    assert.equal(guard.isLocked(), true);
    if (
      !canCloseQuoteModal({
        isSaving: false,
        isGeneratingPdf: true,
        pdfGuardLocked: guard.isLocked(),
      })
    ) {
      closeAttemptsBlocked += 1;
    }
    assert.equal(closeAttemptsBlocked, 1);

    // Mesmo se o componente pai forçar desmontagem e mutar/zerar o objeto order local
    isModalMounted = false;
    mutableOrder.customerName = '';
    mutableOrder.protocol = '';

    releaseSave();
    const result = await emissionPromise;

    assert.equal(result.ok, true);
    assert.equal(capturedPdfInputs.length, 1);
    assert.equal(recordedEmissions.length, 1);
    assert.equal(recordedEmissions[0].customerName, 'AUTO CENTER SILVA LTDA');
    assert.equal(recordedEmissions[0].protocol, record.protocol);
    assert.equal(loadQuotePricingDraft(record.canonicalId, storage), null);
    assert.equal(guard.isLocked(), false);
    assert.equal(
      canCloseQuoteModal({
        isSaving: false,
        isGeneratingPdf: false,
        pdfGuardLocked: guard.isLocked(),
      }),
      true
    );
  });

  it('9. activeQuoteOrder nulo durante callback: evento de auditoria não lança erro e preserva dados confirmados', () => {
    const emission: QuotePdfEmissionRecord = {
      canonicalId: 'quote-null-safe-1',
      protocol: 'ORC-2026-0999',
      customerName: 'TRANSPORTADORA HORIZONTE LTDA',
      documentVersion: 4,
      proposalVersionNumber: 2,
      canonicalStatus: 'proposta_preparada',
      emittedAtIso: '2026-12-14T18:10:00.000Z',
      emittedBy: 'lucas@mangueiras.com.br',
      filename: 'Orcamento_ORC-2026-0999.pdf',
      partsSubtotal: 500,
      servicesSubtotal: 100,
      finalTotal: 600,
      autoSavedBeforeEmission: true,
      partialMirrorFailure: false,
    };

    const payloadWithNullActiveOrder = createPdfEmissionEventPayload(emission, null);
    assert.equal(payloadWithNullActiveOrder.category, 'Orçamentos');
    assert.equal(payloadWithNullActiveOrder.reference, 'ORC-2026-0999');
    assert.match(payloadWithNullActiveOrder.description, /TRANSPORTADORA HORIZONTE LTDA/);
    assert.match(payloadWithNullActiveOrder.description, /v4 \(Proposta #2\)/);
    assert.match(payloadWithNullActiveOrder.description, /lucas@mangueiras\.com\.br/);
    assert.equal(payloadWithNullActiveOrder.action, 'PDF Oficial Emitido (Auto-salvo)');

    // Fallback seguro mesmo quando nome do cliente vier vazio e activeQuoteOrder for undefined
    const fallbackPayload = createPdfEmissionEventPayload(
      { ...emission, customerName: '   ', autoSavedBeforeEmission: false },
      undefined
    );
    assert.match(fallbackPayload.description, /Cliente não informado/);
    assert.equal(fallbackPayload.action, 'PDF Oficial Emitido');
  });

  it('10. Falha na leitura confirmada do Firestore: bloqueia PDF, nunca usa dados locais e libera trava', async () => {
    const { record } = await seedPersistedQuote();
    const persistedOrder = canonicalQuoteToOrder(record);
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];

    // Caso A: erro retornado no outcome (READ_ERROR)
    const readErrorResult = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: false,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      fetchConfirmedProposalFromServer: async () => ({
        ok: false,
        errorCode: 'READ_ERROR',
        errorMessage: 'Falha ao ler proposta no servidor Firestore (permission-denied).',
      }),
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });

    assert.equal(readErrorResult.ok, false);
    assert.equal(capturedPdfInputs.length, 0);
    assert.equal(guard.isLocked(), false);
    if (!readErrorResult.ok) {
      assert.equal(readErrorResult.code, 'SERVER_READ_UNAVAILABLE');
      assert.match(readErrorResult.errorMessage, /PDF oficial não foi gerado/i);
    }

    // Caso B: exceção lançada na leitura
    const throwResult = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: false,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      fetchConfirmedProposalFromServer: async () => {
        throw new Error('Unexpected Firestore RPC failure');
      },
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });

    assert.equal(throwResult.ok, false);
    assert.equal(capturedPdfInputs.length, 0);
    assert.equal(guard.isLocked(), false);
    if (!throwResult.ok) {
      assert.equal(throwResult.code, 'SERVER_READ_UNAVAILABLE');
    }
  });

  it('11. Documento remoto com versão diferente da versão em memória: bloqueia PDF e dispara conflito remoto', async () => {
    const { adapter, record } = await seedPersistedQuote();
    const staleMemoryOrder = canonicalQuoteToOrder(record); // v2 em memória
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];
    const detectedConflicts: ConcurrencyConflictInfo[] = [];

    // Outra sessão atualiza o servidor para v3 sem que o estado em memória tenha sido atualizado
    const remoteUpdate = await executeCanonicalProposalSave(adapter, {
      canonicalId: record.canonicalId,
      expectedVersion: record.version,
      targetStatus: 'proposta_preparada',
      items: [
        {
          lineId: 'line-1',
          sku: 'MNG-100',
          name: 'Mangueira Hidráulica R2 3/4',
          quantity: 2,
          unitPrice: 220,
        },
      ],
      discountPercent: 0,
      freightCost: 25,
      paymentTerms: 'PIX À VISTA',
      deliveryLeadTime: 'Pronta entrega',
      actor: {
        uid: 'uid-admin-2',
        email: 'colega@mangueiras.com.br',
        role: 'admin',
      },
    });
    assert.equal(remoteUpdate.ok, true);
    assert.equal(remoteUpdate.record?.version, 3);

    const result = await executeVerifiedQuotePdfEmission({
      order: staleMemoryOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: false,
      hasRestoredDraft: false,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      fetchConfirmedProposalFromServer: (id) =>
        fetchConfirmedCanonicalRecordFromAdapter(adapter, id),
      onRemoteVersionMismatch: (conflict) => detectedConflicts.push(conflict),
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });

    assert.equal(result.ok, false);
    assert.equal(capturedPdfInputs.length, 0, 'PDF não pode ser emitido com versão divergente');
    assert.equal(detectedConflicts.length, 1);
    assert.equal(detectedConflicts[0].expectedVersion, 2);
    assert.equal(detectedConflicts[0].remoteVersion, 3);
    assert.equal(guard.isLocked(), false);
    if (!result.ok) {
      assert.equal(result.code, 'REMOTE_VERSION_MISMATCH');
      assert.ok(result.conflict);
      assert.equal(result.conflict.remoteVersion, 3);
      assert.match(result.errorMessage, /Divergência de versão/i);
    }
  });

  it('12. Documento remoto inexistente: bloqueia emissão com REMOTE_NOT_FOUND sem substituir por dados locais', async () => {
    const { adapter, record } = await seedPersistedQuote();
    const staleOrder = canonicalQuoteToOrder(record);
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];

    // Remove o documento da coleção canônica no servidor
    adapter.collections.solicitacoes_orcamento.delete(record.canonicalId);

    const result = await executeVerifiedQuotePdfEmission({
      order: staleOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: false,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      fetchConfirmedProposalFromServer: (id) =>
        fetchConfirmedCanonicalRecordFromAdapter(adapter, id),
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });

    assert.equal(result.ok, false);
    assert.equal(capturedPdfInputs.length, 0);
    assert.equal(guard.isLocked(), false);
    if (!result.ok) {
      assert.equal(result.code, 'REMOTE_NOT_FOUND');
      assert.match(result.errorMessage, /não encontrada/i);
    }
  });

  it('13. Firestore indisponível (offline ou leitor ausente): bloqueia PDF e nunca usa cache/dados locais', async () => {
    const { record } = await seedPersistedQuote();
    const persistedOrder = canonicalQuoteToOrder(record);
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];

    // Caso A: getDocFromServer retorna erro de cliente offline
    const offlineAdapterResult = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: false,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      fetchConfirmedProposalFromServer: async () => ({
        ok: false,
        errorCode: 'SERVER_UNAVAILABLE',
        errorMessage:
          'Servidor Firestore indisponível no momento (Failed to get document from server because the client is offline).',
      }),
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });
    assert.equal(offlineAdapterResult.ok, false);
    if (!offlineAdapterResult.ok) {
      assert.equal(offlineAdapterResult.code, 'SERVER_READ_UNAVAILABLE');
    }

    // Caso B: leitor de servidor não fornecido (não pode cair silenciosamente para `order` local)
    const missingFetcherResult = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: false,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });
    assert.equal(missingFetcherResult.ok, false);
    if (!missingFetcherResult.ok) {
      assert.equal(missingFetcherResult.code, 'SERVER_READ_UNAVAILABLE');
      assert.match(missingFetcherResult.errorMessage, /bloqueado/i);
    }

    assert.equal(capturedPdfInputs.length, 0);
    assert.equal(guard.isLocked(), false);
  });

  it('14. Falha no espelhamento orders (partialMirrorFailure): identifica gravação canônica confirmada e exibe aviso explícito de sincronização parcial', async () => {
    const { adapter, record } = await seedPersistedQuote();
    const persistedOrder = canonicalQuoteToOrder(record);
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];
    const recordedEmissions: QuotePdfEmissionRecord[] = [];
    const confirmedMetas: Array<{
      partialMirrorFailure: boolean;
      mirrorWarning?: string;
    }> = [];

    // Simula falha exclusivamente na escrita espelho da coleção `orders`
    adapter.failNextMirrorWrite = true;

    const result = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: true,
      hasRemoteConflict: false,
      financialsValid: true,
      operatorLabel: 'lucas@mangueiras.com.br',
      guard,
      saveCanonicalProposal: async (targetStatus) => {
        const res = await executeCanonicalProposalSave(adapter, {
          canonicalId: record.canonicalId,
          expectedVersion: record.version,
          targetStatus,
          items: [
            {
              lineId: 'line-1',
              sku: 'MNG-100',
              name: 'Mangueira Hidráulica R2 3/4',
              quantity: 2,
              unitPrice: 190,
            },
          ],
          discountPercent: 0,
          freightCost: 20,
          paymentTerms: 'PIX À VISTA',
          deliveryLeadTime: 'Pronta entrega',
          actor: TEST_ACTOR,
        });
        return {
          ok: res.ok,
          errorMessage: res.message,
          errorCode: res.errorCode,
          conflict: res.conflict,
          savedRecord: res.record,
          partialMirrorFailure: res.partialMirrorFailure,
        };
      },
      onCanonicalSaveConfirmed: (_confirmedRecord, meta) => {
        confirmedMetas.push(meta);
      },
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
      onEmissionRecorded: (emission) => recordedEmissions.push(emission),
      nowIso: () => '2026-12-14T19:00:00.000Z',
    });

    assert.equal(result.ok, true);
    assert.equal(capturedPdfInputs.length, 1);
    assert.equal(recordedEmissions.length, 1);
    assert.equal(confirmedMetas.length, 1);
    assert.equal(confirmedMetas[0].partialMirrorFailure, true);
    assert.ok(confirmedMetas[0].mirrorWarning);

    // Verifica que a coleção canônica foi efetivamente salva com status de espelho pendente
    const storedCanonical = adapter.collections.solicitacoes_orcamento.get(
      record.canonicalId
    );
    assert.ok(storedCanonical);
    assert.equal(storedCanonical.version, 3);
    assert.equal(
      (storedCanonical.syncMeta as { mirrorStatus?: string })?.mirrorStatus,
      'pending_recovery'
    );

    if (result.ok) {
      assert.equal(result.partialMirrorFailure, true);
      assert.ok(result.mirrorWarning);
      assert.match(result.mirrorWarning, /Sincronização parcial/i);
      assert.match(result.mirrorWarning, /orders/i);
      assert.match(result.message, /sincronização parcial/i);
      assert.equal(result.emission.partialMirrorFailure, true);
      assert.equal(result.emission.finalTotal, 400);
      assert.equal(detectPartialMirrorFailure(result.confirmedRecord, false), true);

      const eventPayload = createPdfEmissionEventPayload(result.emission, null);
      assert.match(eventPayload.action, /Espelho Pendente/);
      assert.match(eventPayload.description, /espelhamento "orders" pendente/i);

      // Reemissão posterior sem alterações locais (lendo do servidor) continua acusando partialMirrorFailure
      const refreshedOrder = canonicalQuoteToOrder(result.confirmedRecord);
      const rereadResult = await executeVerifiedQuotePdfEmission({
        order: refreshedOrder,
        canonicalId: record.canonicalId,
        baseVersion: result.confirmedRecord.version,
        hasUnsavedChanges: false,
        hasRemoteConflict: false,
        financialsValid: true,
        operatorLabel: 'lucas@mangueiras.com.br',
        guard,
        fetchConfirmedProposalFromServer: (id) =>
          fetchConfirmedCanonicalRecordFromAdapter(adapter, id),
        generatePdf: createFakePdfGenerator(capturedPdfInputs),
      });
      assert.equal(rereadResult.ok, true);
      if (rereadResult.ok) {
        assert.equal(rereadResult.partialMirrorFailure, true);
        assert.ok(rereadResult.mirrorWarning);
        assert.match(rereadResult.message, /sincronização parcial/i);
      }
    }
    assert.equal(guard.isLocked(), false);
  });

  it('15. Liberação da trava após qualquer falha: guard sempre libera no finally e permite nova emissão válida', async () => {
    const { adapter, record } = await seedPersistedQuote();
    const persistedOrder = canonicalQuoteToOrder(record);
    const guard = createPdfEmissionConcurrencyGuard();
    const capturedPdfInputs: QuotePdfInput[] = [];

    // 1) INVALID_FINANCIALS
    const f1 = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: true,
      hasRemoteConflict: false,
      financialsValid: false,
      financialsErrors: ['Preço negativo inválido.'],
      guard,
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });
    assert.equal(f1.ok, false);
    assert.equal(guard.isLocked(), false);

    // 2) Exceção durante salvamento
    const f2 = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: true,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      saveCanonicalProposal: async () => {
        throw new Error('Timeout na escrita');
      },
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });
    assert.equal(f2.ok, false);
    assert.equal(guard.isLocked(), false);

    // 3) Exceção durante leitura no servidor
    const f3 = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: false,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      fetchConfirmedProposalFromServer: async () => {
        throw new Error('Network dropped');
      },
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });
    assert.equal(f3.ok, false);
    assert.equal(guard.isLocked(), false);

    // 4) Exceção durante montagem do PDF
    const f4 = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: false,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      fetchConfirmedProposalFromServer: (id) =>
        fetchConfirmedCanonicalRecordFromAdapter(adapter, id),
      generatePdf: () => {
        throw new Error('Falha simulada no jsPDF');
      },
    });
    assert.equal(f4.ok, false);
    if (!f4.ok) {
      assert.equal(f4.code, 'PDF_GENERATION_FAILED');
    }
    assert.equal(guard.isLocked(), false);

    // 5) Nova emissão válida na mesma instância de guard funciona normalmente
    const recovery = await executeVerifiedQuotePdfEmission({
      order: persistedOrder,
      canonicalId: record.canonicalId,
      baseVersion: record.version,
      hasUnsavedChanges: false,
      hasRemoteConflict: false,
      financialsValid: true,
      guard,
      fetchConfirmedProposalFromServer: (id) =>
        fetchConfirmedCanonicalRecordFromAdapter(adapter, id),
      generatePdf: createFakePdfGenerator(capturedPdfInputs),
    });
    assert.equal(recovery.ok, true);
    assert.equal(capturedPdfInputs.length, 1);
    assert.equal(guard.isLocked(), false);
  });
});

