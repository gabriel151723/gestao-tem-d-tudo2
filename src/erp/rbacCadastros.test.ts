import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANONICAL_ERP_ROLES,
  getCadastrosPermissions,
  shouldSyncAdminUserToSellers,
  type ErpRole,
} from './rbac';

test('aba Cadastros > Vendedores é acessível somente para proprietario e gerente (exclusão apenas proprietario)', () => {
  const owner = getCadastrosPermissions('proprietario');
  assert.equal(owner.canViewSellersTab, true);
  assert.equal(owner.canCreateEditSellers, true);
  assert.equal(owner.canDeleteSellers, true);
  assert.ok(owner.visibleSubTabs.includes('sellers'));

  const manager = getCadastrosPermissions('gerente');
  assert.equal(manager.canViewSellersTab, true);
  assert.equal(manager.canCreateEditSellers, true);
  assert.equal(manager.canDeleteSellers, false);
  assert.ok(manager.visibleSubTabs.includes('sellers'));

  const restrictedRoles: ErpRole[] = [
    'vendedor',
    'estoquista',
    'mecanico',
    'financeiro',
    'licitacoes',
  ];
  for (const role of restrictedRoles) {
    const perms = getCadastrosPermissions(role);
    assert.equal(
      perms.canViewSellersTab,
      false,
      `${role} não deve ver a aba Vendedores em Cadastros`
    );
    assert.equal(perms.canCreateEditSellers, false);
    assert.equal(perms.canDeleteSellers, false);
    assert.equal(perms.visibleSubTabs.includes('sellers'), false);
  }
});

test('alinhamento 1-para-1 de todas as sub-abas de Cadastros com firestore.rules para os 7 cargos', () => {
  // Estoquista: somente Produtos (criar/editar, sem excluir) e Fornecedores (criar/editar, sem excluir)
  const est = getCadastrosPermissions('estoquista');
  assert.deepEqual(est.visibleSubTabs, ['products', 'suppliers']);
  assert.equal(est.canCreateEditProducts, true);
  assert.equal(est.canDeleteProducts, false);
  assert.equal(est.canCreateEditSuppliers, true);
  assert.equal(est.canDeleteSuppliers, false);

  // Vendedor: Produtos (leitura), Serviços (leitura), Clientes (criar/editar, sem excluir)
  const vend = getCadastrosPermissions('vendedor');
  assert.deepEqual(vend.visibleSubTabs, ['products', 'services', 'customers']);
  assert.equal(vend.canCreateEditProducts, false);
  assert.equal(vend.canManageStockQuickAdjust, false);
  assert.equal(vend.canCreateEditServices, false);
  assert.equal(vend.canCreateEditCustomers, true);
  assert.equal(vend.canDeleteCustomers, false);

  // Mecânico: Produtos, Serviços e Clientes somente leitura
  const mec = getCadastrosPermissions('mecanico');
  assert.deepEqual(mec.visibleSubTabs, ['products', 'services', 'customers']);
  assert.equal(mec.canCreateEditProducts, false);
  assert.equal(mec.canCreateEditServices, false);
  assert.equal(mec.canCreateEditCustomers, false);

  // Financeiro: Produtos/Serviços/Clientes/Fornecedores leitura + Natureza Operação (criar/editar, sem excluir)
  const fin = getCadastrosPermissions('financeiro');
  assert.deepEqual(fin.visibleSubTabs, [
    'products',
    'services',
    'customers',
    'suppliers',
    'operation_natures',
  ]);
  assert.equal(fin.canCreateEditOperationNatures, true);
  assert.equal(fin.canDeleteOperationNatures, false);
  assert.equal(fin.canCreateEditCustomers, false);
  assert.equal(fin.canCreateEditSuppliers, false);

  // Licitações: Produtos/Serviços leitura + Clientes (criar/editar órgãos públicos, sem excluir)
  const lic = getCadastrosPermissions('licitacoes');
  assert.deepEqual(lic.visibleSubTabs, ['products', 'services', 'customers']);
  assert.equal(lic.canCreateEditCustomers, true);
  assert.equal(lic.canDeleteCustomers, false);
  assert.equal(lic.canViewSuppliersTab, false);
});

test('shouldSyncAdminUserToSellers sincroniza automaticamente apenas logins com cargo vendedor', () => {
  for (const role of CANONICAL_ERP_ROLES) {
    assert.equal(shouldSyncAdminUserToSellers(role), role === 'vendedor');
  }
});
