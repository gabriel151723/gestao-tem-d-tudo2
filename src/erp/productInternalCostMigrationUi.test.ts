import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canViewProductCostMigrationCard,
  evaluateStage2ButtonState,
} from './productInternalCostMigrationUi';
import type {
  ProductCostIsolationAuditReport,
  Stage1MigrationResult,
} from './productInternalCostMigration';
import type { ErpRole } from './rbac';

function makeAuditReport(
  overrides: Partial<ProductCostIsolationAuditReport> = {}
): ProductCostIsolationAuditReport {
  return {
    auditedAtIso: '2026-04-01T12:00:00.000Z',
    totalPublicProducts: 20,
    totalPrivateCostDocs: 20,
    productsWithPublicCostCount: 20,
    isolatedCleanCount: 0,
    noCostRegisteredCount: 0,
    productsWithoutPrivateCostCount: 0,
    productsWithoutValidStockCount: 0,
    pendingMigrationCount: 0,
    pendingPublicCleanupCount: 20,
    conflictMismatchCount: 0,
    invalidLegacyCostCount: 0,
    orphanPrivateCostCount: 0,
    publicPagesProcessed: 1,
    privatePagesProcessed: 1,
    paginationCompleted: true,
    isFullyIsolated: false,
    safeToDeployStrictRules: false,
    items: [],
    ...overrides,
  };
}

function makeStage1Result(
  overrides: Partial<Stage1MigrationResult> = {}
): Stage1MigrationResult {
  return {
    ok: true,
    dryRun: false,
    interrupted: false,
    snapshotDispatchedBeforeWrite: true,
    copiedCount: 20,
    alreadySyncedCount: 0,
    conflictsSkippedCount: 0,
    invalidLegacySkippedCount: 0,
    copiedProductIds: [],
    writtenProductIds: [],
    failedWrites: [],
    conflictProductIds: [],
    invalidLegacyProductIds: [],
    integrityVerified: true,
    integrityErrors: [],
    snapshot: {
      schemaVersion: 2,
      snapshotId: 'snap-stage1-test',
      stage: 'stage1_copy_to_private',
      createdAtIso: '2026-04-01T12:00:00.000Z',
      actorUid: 'owner-uid',
      beforePublicDocs: {},
      beforePrivateDocs: {},
      checksum: 'sha256-test',
    },
    ...overrides,
  };
}

test('canViewProductCostMigrationCard permite acesso exclusivamente ao cargo proprietario', () => {
  assert.equal(canViewProductCostMigrationCard('proprietario'), true);

  const nonOwnerRoles: Array<ErpRole | null | undefined> = [
    'gerente',
    'financeiro',
    'vendedor',
    'estoquista',
    'mecanico',
    'licitacoes',
    null,
    undefined,
  ];

  for (const role of nonOwnerRoles) {
    assert.equal(
      canViewProductCostMigrationCard(role),
      false,
      `Cargo ${String(role)} não deve visualizar o card da Missão 02`
    );
  }
});

test('evaluateStage2ButtonState bloqueia Etapa 2 antes da execução real da Etapa 1 (mesmo após Dry-Run)', () => {
  const beforeRun = evaluateStage2ButtonState({
    stage1Result: null,
    auditReport: makeAuditReport(),
    busyAction: null,
  });
  assert.equal(beforeRun.enabled, false);
  assert.equal(beforeRun.stage1Confirmed, false);

  const dryRunOnly = evaluateStage2ButtonState({
    stage1Result: makeStage1Result({ dryRun: true }),
    auditReport: makeAuditReport(),
    busyAction: null,
  });
  assert.equal(dryRunOnly.enabled, false);
  assert.equal(dryRunOnly.stage1Confirmed, false);
});

test('evaluateStage2ButtonState bloqueia Etapa 2 se Etapa 1 teve falhas, interrupção, conflitos ou custos inválidos', () => {
  assert.equal(
    evaluateStage2ButtonState({
      stage1Result: makeStage1Result({ interrupted: true }),
      auditReport: makeAuditReport(),
      busyAction: null,
    }).enabled,
    false
  );

  assert.equal(
    evaluateStage2ButtonState({
      stage1Result: makeStage1Result({
        ok: false,
        failedWrites: [{ docId: 'p1', errorMessage: 'permission-denied' }],
      }),
      auditReport: makeAuditReport(),
      busyAction: null,
    }).enabled,
    false
  );

  assert.equal(
    evaluateStage2ButtonState({
      stage1Result: makeStage1Result({
        integrityVerified: false,
        integrityErrors: ['Divergência pós-cópia em p1'],
      }),
      auditReport: makeAuditReport(),
      busyAction: null,
    }).enabled,
    false
  );

  assert.equal(
    evaluateStage2ButtonState({
      stage1Result: makeStage1Result({ conflictsSkippedCount: 1 }),
      auditReport: makeAuditReport({ conflictMismatchCount: 1 }),
      busyAction: null,
    }).enabled,
    false
  );

  assert.equal(
    evaluateStage2ButtonState({
      stage1Result: makeStage1Result({ invalidLegacySkippedCount: 1 }),
      auditReport: makeAuditReport({ invalidLegacyCostCount: 1 }),
      busyAction: null,
    }).enabled,
    false
  );
});

test('evaluateStage2ButtonState bloqueia Etapa 2 se auditoria pós-Etapa 1 ainda apontar pendências ou já estiver 100% limpa', () => {
  const withPending = evaluateStage2ButtonState({
    stage1Result: makeStage1Result(),
    auditReport: makeAuditReport({ pendingMigrationCount: 2 }),
    busyAction: null,
  });
  assert.equal(withPending.enabled, false);

  const alreadyClean = evaluateStage2ButtonState({
    stage1Result: makeStage1Result(),
    auditReport: makeAuditReport({
      productsWithPublicCostCount: 0,
      pendingPublicCleanupCount: 0,
      isolatedCleanCount: 20,
      isFullyIsolated: true,
    }),
    busyAction: null,
  });
  assert.equal(alreadyClean.enabled, false);
  assert.equal(alreadyClean.stage1Confirmed, true);
  assert.equal(alreadyClean.allPublicCostsAlreadyClean, true);
});

test('evaluateStage2ButtonState libera Etapa 2 somente após Etapa 1 real íntegra e auditoria confirmando cópia completa', () => {
  const ready = evaluateStage2ButtonState({
    stage1Result: makeStage1Result(),
    auditReport: makeAuditReport({
      productsWithPublicCostCount: 12,
      pendingMigrationCount: 0,
      pendingPublicCleanupCount: 12,
      conflictMismatchCount: 0,
      invalidLegacyCostCount: 0,
    }),
    busyAction: null,
  });
  assert.equal(ready.enabled, true);
  assert.equal(ready.stage1Confirmed, true);
  assert.equal(ready.allPublicCostsAlreadyClean, false);

  const busy = evaluateStage2ButtonState({
    stage1Result: makeStage1Result(),
    auditReport: makeAuditReport({
      productsWithPublicCostCount: 12,
      pendingMigrationCount: 0,
    }),
    busyAction: 'stage2',
  });
  assert.equal(busy.enabled, false);
});
