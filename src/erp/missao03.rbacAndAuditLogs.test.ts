import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  CANONICAL_ERP_ROLES,
  ERP_ROLES_METADATA,
  canAccessTab,
  canDeleteCriticalRecords,
  canEditInternalCosts,
  canManageBackups,
  canManageUsers,
  canViewAuditLogs,
  canViewInternalCosts,
  canViewProfitMargins,
  canAccessFinance,
  getAllowedFirestoreSubscriptions,
  getDefaultTabForRole,
  normalizeErpRole,
  planLegacyAdminRoleMigration,
  validateRoleChangeOperation,
  type ErpRole,
} from './rbac';
import {
  auditLogRecordToSystemEvent,
  buildImmutableAuditLogPayload,
  normalizeFirestoreAuditLog,
  validateAuditLogPayload,
} from './auditLogService';
import {
  buildCsvImportPreview,
  parseSpreadsheetText,
  type CsvProductImportPayload,
} from './csvSpreadsheetImporter';
import {
  createInMemoryProductCostMigrationAdapter,
  executeStage1CopyLegacyCostsToPrivate,
  executeStage2StripLegacyCostFromPublicProducts,
  verifyMigrationSnapshotChecksum,
} from './productInternalCostMigration';
import {
  createInMemoryRateLimiter,
  validatePncpPathParams,
  validatePncpSearchQuery,
  verifyFirebaseIdToken,
} from '../server/pncpSecurity';

const PRIMARY_OWNER = 'gabriel.gold1709@gmail.com';

// =============================================================================
// 1. RBAC — 7 CARGOS CANÔNICOS E PERMISSÕES (POSITIVO E NEGATIVO)
// =============================================================================

test('RBAC define exatamente os 7 cargos canônicos exigidos na Missão 03', () => {
  assert.deepEqual([...CANONICAL_ERP_ROLES], [
    'proprietario',
    'gerente',
    'vendedor',
    'estoquista',
    'mecanico',
    'financeiro',
    'licitacoes',
  ]);
  for (const role of CANONICAL_ERP_ROLES) {
    assert.ok(ERP_ROLES_METADATA[role].label.length > 0);
    assert.ok(getDefaultTabForRole(role).length > 0);
  }
});

test('RBAC isola custos internos, margens e financeiro: vendedor, estoquista e mecânico NUNCA acessam', () => {
  const blockedRoles: ErpRole[] = ['vendedor', 'estoquista', 'mecanico'];
  for (const role of blockedRoles) {
    assert.equal(canViewInternalCosts(role), false, `${role} não pode ver custos`);
    assert.equal(canEditInternalCosts(role), false, `${role} não pode editar custos`);
    assert.equal(canViewProfitMargins(role), false, `${role} não pode ver margens`);
    assert.equal(canAccessFinance(role), false, `${role} não pode acessar financeiro`);
    assert.equal(canAccessTab(role, 'finance'), false);
    assert.equal(canAccessTab(role, 'reports'), false);
    assert.equal(canViewAuditLogs(role), false);
    assert.equal(canManageUsers(role), false);
    assert.equal(canManageBackups(role), false);
    assert.equal(canDeleteCriticalRecords(role), false);

    const subs = getAllowedFirestoreSubscriptions(role);
    assert.equal(subs.product_internal_costs, false);
    assert.equal(subs.financial_entries, false);
    assert.equal(subs.audit_logs, false);
    assert.equal(subs.security_settings, false);
  }
});

test('RBAC concede escopo exato para financeiro, licitacoes, gerente e proprietario', () => {
  // Financeiro: financeiro + custos (leitura/edição), sem gestão de usuários nem trilha de auditoria
  assert.equal(canAccessFinance('financeiro'), true);
  assert.equal(canAccessTab('financeiro', 'finance'), true);
  assert.equal(canAccessTab('financeiro', 'reports'), true);
  assert.equal(canViewInternalCosts('financeiro'), true);
  assert.equal(canEditInternalCosts('financeiro'), true);
  assert.equal(canManageUsers('financeiro'), false);
  assert.equal(canViewAuditLogs('financeiro'), false);

  // Licitações: pregões + certidões + leitura de custos (para lance), sem financeiro nem editar custos
  assert.equal(canAccessTab('licitacoes', 'bidding'), true);
  assert.equal(canViewInternalCosts('licitacoes'), true);
  assert.equal(canEditInternalCosts('licitacoes'), false);
  assert.equal(canAccessFinance('licitacoes'), false);
  assert.equal(canManageUsers('licitacoes'), false);

  // Gerente: vê custos, margens, financeiro, auditoria e backups, mas NÃO gerencia usuários nem exclusão crítica
  assert.equal(canViewInternalCosts('gerente'), true);
  assert.equal(canEditInternalCosts('gerente'), true);
  assert.equal(canAccessFinance('gerente'), true);
  assert.equal(canViewAuditLogs('gerente'), true);
  assert.equal(canManageBackups('gerente'), true);
  assert.equal(canManageUsers('gerente'), false);
  assert.equal(canDeleteCriticalRecords('gerente'), false);

  // Proprietário: acesso total incluindo gestão de usuários, cargos e configurações críticas
  assert.equal(canManageUsers('proprietario'), true);
  assert.equal(canDeleteCriticalRecords('proprietario'), true);
  assert.equal(canViewAuditLogs('proprietario'), true);
  assert.equal(canViewInternalCosts('proprietario'), true);
  assert.equal(canEditInternalCosts('proprietario'), true);
});

test('RBAC compatibilidade retroativa com role legado "admin" e plano de migração', () => {
  const legacyAdmin = normalizeErpRole('admin');
  assert.equal(legacyAdmin?.role, 'gerente');
  assert.equal(legacyAdmin?.isLegacyAdminRole, true);
  assert.equal(normalizeErpRole('proprietario')?.role, 'proprietario');
  assert.equal(normalizeErpRole('invalid_role'), null);

  const plan = planLegacyAdminRoleMigration(
    [
      { uid: 'u1', email: PRIMARY_OWNER, role: 'admin' },
      { uid: 'u2', email: 'socio@temdetudo.com.br', role: 'admin' },
      { uid: 'u3', email: 'vendedor@temdetudo.com.br', role: 'vendedor' },
    ],
    PRIMARY_OWNER
  );
  assert.equal(plan.length, 3);
  assert.equal(plan[0].needsMigration, true);
  assert.equal(plan[0].suggestedRole, 'proprietario');
  assert.equal(plan[1].needsMigration, true);
  assert.equal(plan[1].suggestedRole, 'gerente');
  assert.equal(plan[2].needsMigration, false);
  assert.equal(plan[2].suggestedRole, 'vendedor');
});

test('RBAC anti-autoescalação impede alterar próprio cargo, não-proprietário alterar cargos e rebaixar proprietário principal', () => {
  // Proprietário tentando alterar o próprio cargo -> BLOQUEADO
  const selfChange = validateRoleChangeOperation({
    actorUid: 'owner-1',
    actorRole: 'proprietario',
    targetUid: 'owner-1',
    targetEmail: 'outro@temdetudo.com.br',
    primaryOwnerEmail: PRIMARY_OWNER,
    newRole: 'gerente',
  });
  assert.equal(selfChange.allowed, false);

  // Gerente tentando promover vendedor -> BLOQUEADO
  const managerChange = validateRoleChangeOperation({
    actorUid: 'gerente-1',
    actorRole: 'gerente',
    targetUid: 'vendedor-1',
    targetEmail: 'vendedor@temdetudo.com.br',
    primaryOwnerEmail: PRIMARY_OWNER,
    newRole: 'proprietario',
  });
  assert.equal(managerChange.allowed, false);

  // Proprietário tentando rebaixar o proprietário principal -> BLOQUEADO
  const demotePrimary = validateRoleChangeOperation({
    actorUid: 'owner-2',
    actorRole: 'proprietario',
    targetUid: 'owner-primary',
    targetEmail: PRIMARY_OWNER,
    primaryOwnerEmail: PRIMARY_OWNER,
    newRole: 'gerente',
  });
  assert.equal(demotePrimary.allowed, false);

  // Proprietário alterando cargo de outro membro para cargo válido -> PERMITIDO
  const validChange = validateRoleChangeOperation({
    actorUid: 'owner-1',
    actorRole: 'proprietario',
    targetUid: 'user-2',
    targetEmail: 'joao@temdetudo.com.br',
    primaryOwnerEmail: PRIMARY_OWNER,
    newRole: 'financeiro',
  });
  assert.equal(validChange.allowed, true);
});

// =============================================================================
// 2. TRILHA DE AUDITORIA IMUTÁVEL (/audit_logs)
// =============================================================================

test('buildImmutableAuditLogPayload e validateAuditLogPayload garantem integridade do ator e conversão segura', () => {
  const payload = buildImmutableAuditLogPayload({
    actorUid: 'uid-owner-1',
    actorEmail: 'GABRIEL.GOLD1709@GMAIL.COM',
    actorRole: 'proprietario',
    category: 'Sistema',
    operation: 'role_changed',
    entity: 'admins',
    recordId: 'uid-vendedor-2',
    action: 'Cargo Alterado',
    description: 'Cargo atualizado para financeiro',
    previousValue: { role: 'vendedor' },
    newValue: { role: 'financeiro' },
    reason: 'Promoção interna',
    reference: 'vendedor@temdetudo.com.br',
  });

  assert.equal(payload.actorEmail, 'gabriel.gold1709@gmail.com');
  assert.equal(payload.actorRole, 'proprietario');
  assert.equal(validateAuditLogPayload(payload, 'uid-owner-1').valid, true);
  // Spoofing de UID rejeitado
  assert.equal(validateAuditLogPayload(payload, 'outro-uid').valid, false);

  // Normalização + conversão para EventLogView preserva selo imutável
  const normalized = normalizeFirestoreAuditLog('log-1', {
    ...payload,
    createdAt: { toDate: () => new Date('2026-12-14T15:00:00.000Z') },
  });
  assert.ok(normalized);
  assert.equal(normalized!.createdAtServerIso, '2026-12-14T15:00:00.000Z');
  const uiEvt = auditLogRecordToSystemEvent(normalized!);
  assert.equal(uiEvt.immutableCloud, true);
  assert.equal(uiEvt.actorRole, 'proprietario');
  assert.equal(uiEvt.reason, 'Promoção interna');
});

// =============================================================================
// 3. REGRESSÃO PARTE 1 — fiscalOrigin '0' NO CSV IMPORTER
// =============================================================================

test('Parte 1: csvSpreadsheetImporter preserva fiscalOrigin "0" (Nacional) sem perder por truthiness', () => {
  const csv = 'codigo;nome;estoque;preco_venda\nMNG-001;Mangueira Hidráulica 1/2;12;199,90';
  const parsed = parseSpreadsheetText(csv);
  const existingProducts = [
    {
      id: 'MNG-001',
      sku: 'MNG-001',
      name: 'Mangueira Hidráulica 1/2',
      oem: 'OEM-1',
      category: 'Mangueiras',
      system: 'Hidráulico',
      vehicleModel: 'Scania R450',
      vehicleYear: '2021',
      licensePlate: '',
      chassis: '',
      application: 'Linha pesada',
      stock: 5,
      demo: false,
      fiscalOrigin: '0',
    },
  ];
  const plan = buildCsvImportPreview({
    entityType: 'products',
    rows: parsed.rows,
    mapping: {
      sku: 0,
      name: 1,
      stock: 2,
      referencePrice: 3,
    },
    duplicatePolicy: 'update_existing',
    products: existingProducts,
    productCodeLastNumber: 1,
    customers: [],
    suppliers: [],
    financialEntries: [],
  });
  assert.equal(plan.rows.length, 1);
  const payload = plan.rows[0].payload as CsvProductImportPayload;
  assert.equal(payload.publicProduct.fiscalOrigin, '0');
});

// =============================================================================
// 4. REGRESSÃO PARTE 1 — SNAPSHOT SHA-256 DURÁVEL ANTES DE QUALQUER ESCRITA
// =============================================================================

test('Parte 1: migração de custos exige snapshot SHA-256 durável ANTES de qualquer escrita real', async () => {
  const adapter = createInMemoryProductCostMigrationAdapter({
    products: {
      'PROD-1': {
        id: 'PROD-1',
        sku: 'PROD-1',
        name: 'Mangueira Teste',
        oem: 'OEM-1',
        category: 'Linha Pesada',
        system: 'Mangueiras',
        application: 'Universal',
        stock: 10,
        demo: false,
        costPrice: 120,
      },
    },
  });

  // Sem persistSnapshot e sem adapter.saveMigrationSnapshot -> aborta com 0 escritas!
  const adapterWithoutSave = { ...adapter, saveMigrationSnapshot: undefined };
  await assert.rejects(
    () =>
      executeStage1CopyLegacyCostsToPrivate(
        adapterWithoutSave,
        { uid: 'owner-1', email: PRIMARY_OWNER },
        { dryRun: false }
      ),
    /armazenamento durável/i
  );
  assert.equal(adapter.productInternalCosts.size, 0);

  // Com adapter.saveMigrationSnapshot -> grava snapshot ANTES da escrita com SHA-256 determinístico
  const stage1 = await executeStage1CopyLegacyCostsToPrivate(
    adapter,
    { uid: 'owner-1', email: PRIMARY_OWNER },
    { dryRun: false }
  );
  assert.equal(stage1.copiedCount, 1);
  assert.equal(adapter.savedSnapshots.size, 1);
  const savedSnap = adapter.savedSnapshots.get(stage1.snapshot.snapshotId)!;
  assert.match(savedSnap.checksum, /^sha256-[a-f0-9]{64}$/);
  assert.equal(await verifyMigrationSnapshotChecksum(savedSnap), true);
  assert.equal(await verifyMigrationSnapshotChecksum(savedSnap), true);

  // Etapa 2 também grava snapshot durável antes de limpar /products
  const stage2 = await executeStage2StripLegacyCostFromPublicProducts(
    adapter,
    { uid: 'owner-1', email: PRIMARY_OWNER },
    { dryRun: false }
  );
  assert.equal(stage2.cleanedCount, 1);
  assert.equal(adapter.savedSnapshots.size, 2);
  assert.equal('costPrice' in (adapter.products.get('PROD-1') || {}), false);
});

// =============================================================================
// 5. REGRESSÃO PARTE 1 — SEGURANÇA DO PROXY PNCP (JWT RS256 + VALIDAÇÃO + RATE LIMIT)
// =============================================================================

function signTestJwt(
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
  kid = 'test-kid-1'
): string {
  const headerB64 = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })
  ).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const data = `${headerB64}.${payloadB64}`;
  const sig = crypto
    .sign('RSA-SHA256', Buffer.from(data), privateKey)
    .toString('base64url');
  return `${data}.${sig}`;
}

test('Parte 1: verifyFirebaseIdToken valida assinatura RS256, claims, expiração e email_verified', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const projectId = 'gen-lang-client-test';
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const deps = {
    nowMs: () => nowMs,
    fetchCerts: async () => ({ certs: { 'test-kid-1': pubPem }, maxAgeSeconds: 3600 }),
  };

  const validToken = signTestJwt(
    {
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: 'uid-licitacoes-1',
      email: 'licitacoes@temdetudo.com.br',
      email_verified: true,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    },
    privateKey
  );

  const verified = await verifyFirebaseIdToken(validToken, projectId, deps);
  assert.equal(verified.uid, 'uid-licitacoes-1');
  assert.equal(verified.emailVerified, true);

  // Token expirado -> rejeitado
  const expiredToken = signTestJwt(
    {
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: 'uid-licitacoes-1',
      email: 'licitacoes@temdetudo.com.br',
      email_verified: true,
      iat: nowSec - 7200,
      exp: nowSec - 60,
    },
    privateKey
  );
  await assert.rejects(() => verifyFirebaseIdToken(expiredToken, projectId, deps));

  // Email não verificado -> rejeitado
  const unverifiedToken = signTestJwt(
    {
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: 'uid-1',
      email: 'u@temdetudo.com.br',
      email_verified: false,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    },
    privateKey
  );
  await assert.rejects(() => verifyFirebaseIdToken(unverifiedToken, projectId, deps));

  // Assinatura adulterada -> rejeitada
  const tampered = validToken.slice(0, -4) + 'AAAA';
  await assert.rejects(() => verifyFirebaseIdToken(tampered, projectId, deps));
});

test('Parte 1: validação estrita de parâmetros PNCP e rate limiting em memória', () => {
  assert.equal(
    validatePncpSearchQuery({
      uf: 'BA',
      modality: 'pregao_eletronico',
    }).ok,
    true
  );

  // UF inválida -> rejeitada
  assert.equal(
    validatePncpSearchQuery({
      uf: 'XX',
      modality: 'ALL',
    }).ok,
    false
  );

  // Path params inválidos (SSRF / path traversal) -> rejeitados
  assert.equal(validatePncpPathParams('../etc/passwd', '2026', '1'), null);
  const validPath = validatePncpPathParams('12345678000199', '2026', '42');
  assert.ok(validPath);
  assert.equal(validPath!.cnpj, '12345678000199');
  assert.equal(validPath!.ano, 2026);
  assert.equal(validPath!.sequencial, 42);

  // Rate limiter bloqueia após maxRequests na janela
  const limiter = createInMemoryRateLimiter({ windowMs: 60_000, maxRequests: 2 });
  assert.equal(limiter.check('uid-1', 1000).allowed, true);
  assert.equal(limiter.check('uid-1', 2000).allowed, true);
  const third = limiter.check('uid-1', 3000);
  assert.equal(third.allowed, false);
  assert.ok(third.retryAfterSeconds >= 1);
});
