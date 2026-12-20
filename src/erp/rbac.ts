/**
 * Motor de Controle de Acesso Baseado em Cargos (RBAC — Missão 03)
 *
 * Define os 7 cargos oficiais do ERP:
 *  - proprietario
 *  - gerente
 *  - vendedor
 *  - estoquista
 *  - mecanico
 *  - financeiro
 *  - licitacoes
 *
 * Regras críticas de segurança:
 *  - Separação estrita entre autenticação (Firebase Auth) e autorização (cargo em /admins/{uid}).
 *  - Custos internos (/product_internal_costs), margens de lucro e módulo financeiro NUNCA são
 *    expostos a vendedor, estoquista ou mecanico.
 *  - Nenhum usuário pode alterar o próprio cargo nem escalar privilégios; somente `proprietario`
 *    gerencia usuários e cargos.
 *  - Compatibilidade transitória para registros legados com `role: 'admin'` (identificados como
 *    legados para migração controlada pelo proprietário sem derrubar acessos em produção).
 */

import type { ActiveTab } from '../hooks/useErpNavigation';

export const CANONICAL_ERP_ROLES = [
  'proprietario',
  'gerente',
  'vendedor',
  'estoquista',
  'mecanico',
  'financeiro',
  'licitacoes',
] as const;

export type ErpRole = (typeof CANONICAL_ERP_ROLES)[number];
export type StoredErpRole = ErpRole | 'admin';

export interface ErpRoleMetadata {
  role: ErpRole;
  label: string;
  shortLabel: string;
  badgeClass: string;
  summary: string;
  allowedModules: string[];
  blockedModules: string[];
}

export interface ErpRolePermissions {
  canViewInternalCosts: boolean;
  canEditInternalCosts: boolean;
  canViewProfitMargins: boolean;
  canAccessFinance: boolean;
  canEditFinance: boolean;
  canAccessReports: boolean;
  canManageUsers: boolean;
  canManageCriticalSettings: boolean;
  canManageBackups: boolean;
  canDeleteCriticalRecords: boolean;
  canViewAuditLogs: boolean;
  canManageQuotes: boolean;
  canApplyDiscounts: boolean;
  canManageStock: boolean;
  canManagePurchasesXml: boolean;
  canManageWorkshop: boolean;
  canManageBidding: boolean;
  canEditCatalogProducts: boolean;
  canEditServices: boolean;
  canManageCustomers: boolean;
  canManageSuppliers: boolean;
  allowedTabs: readonly ActiveTab[];
}

export interface AllowedFirestoreSubscriptions {
  products: boolean;
  product_internal_costs: boolean;
  services: boolean;
  customers: boolean;
  suppliers: boolean;
  orders: boolean;
  solicitacoes_orcamento: boolean;
  service_orders: boolean;
  financial_entries: boolean;
  public_bids: boolean;
  company_certificates: boolean;
  purchase_invoices: boolean;
  supplier_product_links: boolean;
  sellers: boolean;
  operation_natures: boolean;
  security_settings: boolean;
  erp_backups: boolean;
  audit_logs: boolean;
}

export const ERP_ROLES_METADATA: Record<ErpRole, ErpRoleMetadata> = {
  proprietario: {
    role: 'proprietario',
    label: 'Proprietário',
    shortLabel: 'Proprietário',
    badgeClass: 'bg-orange-500/20 text-orange-300 border-orange-500/40',
    summary:
      'Acesso total irrestrito, gestão de equipe e cargos, configurações críticas, senha de exclusão, backups, auditoria e exclusões destrutivas.',
    allowedModules: [
      'Todos os módulos operacionais e financeiros',
      'Custos internos (/product_internal_costs) e margens de lucro',
      'Gestão de usuários, cargos e senha de exclusão',
      'Backups em nuvem, restauração e trilha de auditoria imutável',
    ],
    blockedModules: ['Não pode auto-rebaixar ou remover o proprietário principal'],
  },
  gerente: {
    role: 'gerente',
    label: 'Gerente',
    shortLabel: 'Gerente',
    badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
    summary:
      'Supervisão completa da operação, relatórios gerenciais e lucro, descontos, compras XML, oficina, licitações, financeiro e leitura da auditoria.',
    allowedModules: [
      'Dashboard, Orçamentos & Pedidos, Oficina (OS), Licitações e Compras XML',
      'Financeiro, Relatórios & Lucro, custos internos e descontos',
      'Cadastros completos e consulta à trilha de auditoria',
    ],
    blockedModules: [
      'Gestão de usuários/cargos (/admins)',
      'Alteração de senha de exclusão e exclusão de backups críticos',
    ],
  },
  vendedor: {
    role: 'vendedor',
    label: 'Vendedor',
    shortLabel: 'Vendedor',
    badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    summary:
      'Atendimento comercial: clientes, consulta ao catálogo público e preços de venda, orçamentos, pedidos e emissão de propostas comerciais.',
    allowedModules: [
      'Visão Geral, Orçamentos & Pedidos, Concluídos & Cancelados',
      'Clientes e catálogo público (preço de venda e estoque)',
      'Emissão de propostas PDF e abertura de OS comercial',
    ],
    blockedModules: [
      'Custos internos (/product_internal_costs) e margens de lucro',
      'Financeiro & Caixa, Relatórios de Lucro e Entradas XML',
      'Licitações, Backups, Auditoria e Gestão de Usuários',
    ],
  },
  estoquista: {
    role: 'estoquista',
    label: 'Estoquista',
    shortLabel: 'Estoquista',
    badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    summary:
      'Gestão de estoque e suprimentos: cadastro de produtos (dados públicos), entradas de XML/CSV, ajustes e baixas de estoque e fornecedores.',
    allowedModules: [
      'Entradas XML (NF-e), importação CSV e vínculos de fornecedores',
      'Cadastro público de peças, ajustes e baixas de estoque',
      'Fornecedores e catálogo de produtos',
    ],
    blockedModules: [
      'Custos internos (/product_internal_costs) e margens de lucro',
      'Financeiro & Caixa, Relatórios de Lucro e Orçamentos/Vendas',
      'Licitações, Backups, Auditoria e Gestão de Usuários',
    ],
  },
  mecanico: {
    role: 'mecanico',
    label: 'Mecânico',
    shortLabel: 'Mecânico',
    badgeClass: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
    summary:
      'Execução técnica na oficina: Ordens de Serviço (OS), diagnóstico, peças aplicadas, serviços executados e consulta de saldo em estoque.',
    allowedModules: [
      'Ordens de Serviço (OS): diagnóstico, peças aplicadas e status técnico',
      'Consulta ao catálogo público de peças, serviços e clientes da OS',
    ],
    blockedModules: [
      'Custos internos (/product_internal_costs) e margens de lucro',
      'Financeiro & Caixa, Relatórios de Lucro, Compras XML e Licitações',
      'Descontos comerciais, Backups, Auditoria e Gestão de Usuários',
    ],
  },
  financeiro: {
    role: 'financeiro',
    label: 'Financeiro',
    shortLabel: 'Financeiro',
    badgeClass: 'bg-violet-500/20 text-violet-300 border-violet-500/40',
    summary:
      'Gestão financeira completa: Contas a Pagar/Receber, fluxo de caixa, baixas/liquidações, DRE/Relatórios de Lucro e conferência de custos e NF-e.',
    allowedModules: [
      'Financeiro & Caixa (Contas a Pagar/Receber e baixas)',
      'Relatórios & Lucro (DRE) e leitura/ajuste de custos internos para CMV',
      'Consulta a pedidos, OS, clientes, fornecedores e notas XML',
    ],
    blockedModules: [
      'Edição de estoque/catálogo técnico e execução de oficina',
      'Gestão de usuários/cargos, senha de exclusão e backups críticos',
    ],
  },
  licitacoes: {
    role: 'licitacoes',
    label: 'Licitações (B2G)',
    shortLabel: 'Licitações',
    badgeClass: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
    summary:
      'Operação de vendas governamentais: busca PNCP, pregões, atas ARP, empenhos, certidões (CNDs) e formação de propostas B2G com consulta a custos.',
    allowedModules: [
      'Licitações & Empenhos (PNCP, ARP, CNDs)',
      'Orçamentos & Propostas B2G e consulta ao catálogo/custos para lances',
      'Clientes (órgãos públicos) e serviços',
    ],
    blockedModules: [
      'Financeiro & Caixa, Entradas XML e Oficina (OS)',
      'Alteração de custos internos, Backups, Auditoria e Gestão de Usuários',
    ],
  },
};

export const ROLE_PERMISSIONS: Record<ErpRole, ErpRolePermissions> = {
  proprietario: {
    canViewInternalCosts: true,
    canEditInternalCosts: true,
    canViewProfitMargins: true,
    canAccessFinance: true,
    canEditFinance: true,
    canAccessReports: true,
    canManageUsers: true,
    canManageCriticalSettings: true,
    canManageBackups: true,
    canDeleteCriticalRecords: true,
    canViewAuditLogs: true,
    canManageQuotes: true,
    canApplyDiscounts: true,
    canManageStock: true,
    canManagePurchasesXml: true,
    canManageWorkshop: true,
    canManageBidding: true,
    canEditCatalogProducts: true,
    canEditServices: true,
    canManageCustomers: true,
    canManageSuppliers: true,
    allowedTabs: [
      'dashboard',
      'pdv',
      'orders',
      'history',
      'workshop',
      'fiscal',
      'finance',
      'reports',
      'bidding',
      'purchases',
      'cadastros',
      'catalog',
      'services',
      'form',
      'settings',
      'events',
      'contract',
    ],
  },
  gerente: {
    canViewInternalCosts: true,
    canEditInternalCosts: true,
    canViewProfitMargins: true,
    canAccessFinance: true,
    canEditFinance: true,
    canAccessReports: true,
    canManageUsers: false,
    canManageCriticalSettings: false,
    canManageBackups: true,
    canDeleteCriticalRecords: false,
    canViewAuditLogs: true,
    canManageQuotes: true,
    canApplyDiscounts: true,
    canManageStock: true,
    canManagePurchasesXml: true,
    canManageWorkshop: true,
    canManageBidding: true,
    canEditCatalogProducts: true,
    canEditServices: true,
    canManageCustomers: true,
    canManageSuppliers: true,
    allowedTabs: [
      'dashboard',
      'pdv',
      'orders',
      'history',
      'workshop',
      'fiscal',
      'finance',
      'reports',
      'bidding',
      'purchases',
      'cadastros',
      'catalog',
      'services',
      'form',
      'settings',
      'events',
      'contract',
    ],
  },
  vendedor: {
    canViewInternalCosts: false,
    canEditInternalCosts: false,
    canViewProfitMargins: false,
    canAccessFinance: false,
    canEditFinance: false,
    canAccessReports: false,
    canManageUsers: false,
    canManageCriticalSettings: false,
    canManageBackups: false,
    canDeleteCriticalRecords: false,
    canViewAuditLogs: false,
    canManageQuotes: true,
    canApplyDiscounts: true,
    canManageStock: false,
    canManagePurchasesXml: false,
    canManageWorkshop: false,
    canManageBidding: false,
    canEditCatalogProducts: false,
    canEditServices: false,
    canManageCustomers: true,
    canManageSuppliers: false,
    allowedTabs: [
      'dashboard',
      'pdv',
      'orders',
      'history',
      'cadastros',
      'catalog',
      'services',
    ],
  },
  estoquista: {
    canViewInternalCosts: false,
    canEditInternalCosts: false,
    canViewProfitMargins: false,
    canAccessFinance: false,
    canEditFinance: false,
    canAccessReports: false,
    canManageUsers: false,
    canManageCriticalSettings: false,
    canManageBackups: false,
    canDeleteCriticalRecords: false,
    canViewAuditLogs: false,
    canManageQuotes: false,
    canApplyDiscounts: false,
    canManageStock: true,
    canManagePurchasesXml: true,
    canManageWorkshop: false,
    canManageBidding: false,
    canEditCatalogProducts: true,
    canEditServices: false,
    canManageCustomers: false,
    canManageSuppliers: true,
    allowedTabs: [
      'dashboard',
      'purchases',
      'cadastros',
      'catalog',
      'form',
    ],
  },
  mecanico: {
    canViewInternalCosts: false,
    canEditInternalCosts: false,
    canViewProfitMargins: false,
    canAccessFinance: false,
    canEditFinance: false,
    canAccessReports: false,
    canManageUsers: false,
    canManageCriticalSettings: false,
    canManageBackups: false,
    canDeleteCriticalRecords: false,
    canViewAuditLogs: false,
    canManageQuotes: false,
    canApplyDiscounts: false,
    canManageStock: false,
    canManagePurchasesXml: false,
    canManageWorkshop: true,
    canManageBidding: false,
    canEditCatalogProducts: false,
    canEditServices: false,
    canManageCustomers: false,
    canManageSuppliers: false,
    allowedTabs: [
      'dashboard',
      'workshop',
      'cadastros',
      'catalog',
      'services',
    ],
  },
  financeiro: {
    canViewInternalCosts: true,
    canEditInternalCosts: true,
    canViewProfitMargins: true,
    canAccessFinance: true,
    canEditFinance: true,
    canAccessReports: true,
    canManageUsers: false,
    canManageCriticalSettings: false,
    canManageBackups: false,
    canDeleteCriticalRecords: false,
    canViewAuditLogs: false,
    canManageQuotes: false,
    canApplyDiscounts: false,
    canManageStock: false,
    canManagePurchasesXml: false,
    canManageWorkshop: false,
    canManageBidding: false,
    canEditCatalogProducts: false,
    canEditServices: false,
    canManageCustomers: false,
    canManageSuppliers: false,
    allowedTabs: [
      'dashboard',
      'pdv',
      'fiscal',
      'finance',
      'reports',
      'history',
      'purchases',
      'cadastros',
      'catalog',
    ],
  },
  licitacoes: {
    canViewInternalCosts: true,
    canEditInternalCosts: false,
    canViewProfitMargins: true,
    canAccessFinance: false,
    canEditFinance: false,
    canAccessReports: false,
    canManageUsers: false,
    canManageCriticalSettings: false,
    canManageBackups: false,
    canDeleteCriticalRecords: false,
    canViewAuditLogs: false,
    canManageQuotes: true,
    canApplyDiscounts: true,
    canManageStock: false,
    canManagePurchasesXml: false,
    canManageWorkshop: false,
    canManageBidding: true,
    canEditCatalogProducts: false,
    canEditServices: false,
    canManageCustomers: true,
    canManageSuppliers: false,
    allowedTabs: [
      'dashboard',
      'bidding',
      'orders',
      'history',
      'cadastros',
      'catalog',
      'services',
    ],
  },
};

export function isValidCanonicalErpRole(value: unknown): value is ErpRole {
  return (
    typeof value === 'string' &&
    (CANONICAL_ERP_ROLES as readonly string[]).includes(value)
  );
}

export function isValidStoredErpRole(value: unknown): value is StoredErpRole {
  return value === 'admin' || isValidCanonicalErpRole(value);
}

/**
 * Normaliza o cargo vindo do Firestore (`/admins/{uid}`).
 * - Proprietário principal sempre resolve para `proprietario`.
 * - Registros legados com `role === 'admin'` recebem `role: 'gerente'` e `isLegacyAdminRole: true`
 *   para manter continuidade operacional até a atribuição explícita pelo proprietário.
 */
export function normalizeErpRole(
  rawRole: unknown,
  options?: { isPrimaryOwner?: boolean }
): { role: ErpRole; storedRole: StoredErpRole; isLegacyAdminRole: boolean } | null {
  if (options?.isPrimaryOwner) {
    return {
      role: 'proprietario',
      storedRole: 'proprietario',
      isLegacyAdminRole: rawRole === 'admin',
    };
  }
  if (isValidCanonicalErpRole(rawRole)) {
    return {
      role: rawRole,
      storedRole: rawRole,
      isLegacyAdminRole: false,
    };
  }
  if (rawRole === 'admin') {
    return {
      role: 'gerente',
      storedRole: 'admin',
      isLegacyAdminRole: true,
    };
  }
  return null;
}

export function getRolePermissions(role: ErpRole): ErpRolePermissions {
  return ROLE_PERMISSIONS[role];
}

export function getRoleMetadata(role: ErpRole): ErpRoleMetadata {
  return ERP_ROLES_METADATA[role];
}

export function canAccessTab(role: ErpRole, tab: ActiveTab): boolean {
  return ROLE_PERMISSIONS[role].allowedTabs.includes(tab);
}

export function getDefaultTabForRole(role: ErpRole): ActiveTab {
  switch (role) {
    case 'mecanico':
      return 'workshop';
    case 'financeiro':
      return 'finance';
    case 'licitacoes':
      return 'bidding';
    case 'estoquista':
      return 'purchases';
    case 'vendedor':
      return 'orders';
    default:
      return 'dashboard';
  }
}

export function canViewInternalCosts(role: ErpRole): boolean {
  return ROLE_PERMISSIONS[role].canViewInternalCosts;
}

export function canEditInternalCosts(role: ErpRole): boolean {
  return ROLE_PERMISSIONS[role].canEditInternalCosts;
}

export function canViewProfitMargins(role: ErpRole): boolean {
  return ROLE_PERMISSIONS[role].canViewProfitMargins;
}

export function canAccessFinance(role: ErpRole): boolean {
  return ROLE_PERMISSIONS[role].canAccessFinance;
}

export function canManageUsers(role: ErpRole): boolean {
  return ROLE_PERMISSIONS[role].canManageUsers;
}

export function canManageCriticalSettings(role: ErpRole): boolean {
  return ROLE_PERMISSIONS[role].canManageCriticalSettings;
}

export function canManageBackups(role: ErpRole): boolean {
  return ROLE_PERMISSIONS[role].canManageBackups;
}

export function canDeleteCriticalRecords(role: ErpRole): boolean {
  return ROLE_PERMISSIONS[role].canDeleteCriticalRecords;
}

export function canViewAuditLogs(role: ErpRole): boolean {
  return ROLE_PERMISSIONS[role].canViewAuditLogs;
}

export type CadastroSubTabKey =
  | 'products'
  | 'services'
  | 'customers'
  | 'suppliers'
  | 'sellers'
  | 'operation_natures';

export interface CadastroSubTabPermissions {
  visibleSubTabs: CadastroSubTabKey[];
  canViewProductsTab: boolean;
  canCreateEditProducts: boolean;
  canDeleteProducts: boolean;
  canManageStockQuickAdjust: boolean;
  canViewServicesTab: boolean;
  canCreateEditServices: boolean;
  canDeleteServices: boolean;
  canViewCustomersTab: boolean;
  canCreateEditCustomers: boolean;
  canDeleteCustomers: boolean;
  canViewSuppliersTab: boolean;
  canCreateEditSuppliers: boolean;
  canDeleteSuppliers: boolean;
  canViewSellersTab: boolean;
  canCreateEditSellers: boolean;
  canDeleteSellers: boolean;
  canViewOperationNaturesTab: boolean;
  canCreateEditOperationNatures: boolean;
  canDeleteOperationNatures: boolean;
}

/**
 * Matriz granular da Central de Cadastros alinhada 1-para-1 com `firestore.rules`.
 * - Aba Vendedores: exclusivamente `proprietario` e `gerente` (exclusão só `proprietario`).
 * - Aba Natureza de Operação (NF-e): `proprietario`, `gerente` e `financeiro` (exclusão só `proprietario`).
 * - Aba Fornecedores: visível apenas para quem lê compras (`proprietario`, `gerente`, `estoquista`, `financeiro`).
 * - Aba Clientes / Serviços: oculta para `estoquista` (não assina essas coleções).
 * - Botões de criar/editar/excluir refletem exatamente as permissões de escrita no Firestore.
 */
export function getCadastrosPermissions(
  role: ErpRole
): CadastroSubTabPermissions {
  const isOwner = role === 'proprietario';
  const isOwnerOrManager = role === 'proprietario' || role === 'gerente';

  const canViewProductsTab = true;
  const canCreateEditProducts =
    isOwnerOrManager || role === 'estoquista';
  const canDeleteProducts = isOwnerOrManager;
  const canManageStockQuickAdjust =
    isOwnerOrManager || role === 'estoquista';

  const canViewServicesTab = role !== 'estoquista';
  const canCreateEditServices = isOwnerOrManager;
  const canDeleteServices = isOwner;

  const canViewCustomersTab = role !== 'estoquista';
  const canCreateEditCustomers =
    isOwnerOrManager || role === 'vendedor' || role === 'licitacoes';
  const canDeleteCustomers = isOwnerOrManager;

  const canViewSuppliersTab =
    isOwnerOrManager || role === 'estoquista' || role === 'financeiro';
  const canCreateEditSuppliers = isOwnerOrManager || role === 'estoquista';
  const canDeleteSuppliers = isOwnerOrManager;

  const canViewSellersTab = isOwnerOrManager;
  const canCreateEditSellers = isOwnerOrManager;
  const canDeleteSellers = isOwner;

  const canViewOperationNaturesTab =
    isOwnerOrManager || role === 'financeiro';
  const canCreateEditOperationNatures =
    isOwnerOrManager || role === 'financeiro';
  const canDeleteOperationNatures = isOwner;

  const visibleSubTabs: CadastroSubTabKey[] = [];
  if (canViewProductsTab) visibleSubTabs.push('products');
  if (canViewServicesTab) visibleSubTabs.push('services');
  if (canViewCustomersTab) visibleSubTabs.push('customers');
  if (canViewSuppliersTab) visibleSubTabs.push('suppliers');
  if (canViewSellersTab) visibleSubTabs.push('sellers');
  if (canViewOperationNaturesTab) visibleSubTabs.push('operation_natures');

  return {
    visibleSubTabs,
    canViewProductsTab,
    canCreateEditProducts,
    canDeleteProducts,
    canManageStockQuickAdjust,
    canViewServicesTab,
    canCreateEditServices,
    canDeleteServices,
    canViewCustomersTab,
    canCreateEditCustomers,
    canDeleteCustomers,
    canViewSuppliersTab,
    canCreateEditSuppliers,
    canDeleteSuppliers,
    canViewSellersTab,
    canCreateEditSellers,
    canDeleteSellers,
    canViewOperationNaturesTab,
    canCreateEditOperationNatures,
    canDeleteOperationNatures,
  };
}

/**
 * Indica se um login criado/promovido em Configurações deve ser espelhado
 * automaticamente na lista comercial `/sellers` para seleção nos orçamentos.
 */
export function shouldSyncAdminUserToSellers(role: ErpRole): boolean {
  return role === 'vendedor';
}

/**
 * Define exatamente quais coleções do Firestore o cliente deve assinar via `onSnapshot`
 * para cada cargo — garantindo que cargos restritos NUNCA consultem coleções privadas
 * como `/product_internal_costs`, `/financial_entries` ou `/audit_logs`.
 */
export function getAllowedFirestoreSubscriptions(
  role: ErpRole
): AllowedFirestoreSubscriptions {
  switch (role) {
    case 'proprietario':
      return {
        products: true,
        product_internal_costs: true,
        services: true,
        customers: true,
        suppliers: true,
        orders: true,
        solicitacoes_orcamento: true,
        service_orders: true,
        financial_entries: true,
        public_bids: true,
        company_certificates: true,
        purchase_invoices: true,
        supplier_product_links: true,
        sellers: true,
        operation_natures: true,
        security_settings: true,
        erp_backups: true,
        audit_logs: true,
      };
    case 'gerente':
      return {
        products: true,
        product_internal_costs: true,
        services: true,
        customers: true,
        suppliers: true,
        orders: true,
        solicitacoes_orcamento: true,
        service_orders: true,
        financial_entries: true,
        public_bids: true,
        company_certificates: true,
        purchase_invoices: true,
        supplier_product_links: true,
        sellers: true,
        operation_natures: true,
        security_settings: false,
        erp_backups: true,
        audit_logs: true,
      };
    case 'vendedor':
      return {
        products: true,
        product_internal_costs: false,
        services: true,
        customers: true,
        suppliers: false,
        orders: true,
        solicitacoes_orcamento: true,
        service_orders: false,
        financial_entries: false,
        public_bids: false,
        company_certificates: false,
        purchase_invoices: false,
        supplier_product_links: false,
        sellers: true,
        operation_natures: true,
        security_settings: false,
        erp_backups: false,
        audit_logs: false,
      };
    case 'estoquista':
      return {
        products: true,
        product_internal_costs: false,
        services: false,
        customers: false,
        suppliers: true,
        orders: false,
        solicitacoes_orcamento: false,
        service_orders: false,
        financial_entries: false,
        public_bids: false,
        company_certificates: false,
        purchase_invoices: true,
        supplier_product_links: true,
        sellers: false,
        operation_natures: true,
        security_settings: false,
        erp_backups: false,
        audit_logs: false,
      };
    case 'mecanico':
      return {
        products: true,
        product_internal_costs: false,
        services: true,
        customers: true,
        suppliers: false,
        orders: false,
        solicitacoes_orcamento: false,
        service_orders: true,
        financial_entries: false,
        public_bids: false,
        company_certificates: false,
        purchase_invoices: false,
        supplier_product_links: false,
        sellers: false,
        operation_natures: false,
        security_settings: false,
        erp_backups: false,
        audit_logs: false,
      };
    case 'financeiro':
      return {
        products: true,
        product_internal_costs: true,
        services: true,
        customers: true,
        suppliers: true,
        orders: true,
        solicitacoes_orcamento: true,
        service_orders: true,
        financial_entries: true,
        public_bids: false,
        company_certificates: false,
        purchase_invoices: true,
        supplier_product_links: false,
        sellers: true,
        operation_natures: true,
        security_settings: false,
        erp_backups: false,
        audit_logs: false,
      };
    case 'licitacoes':
      return {
        products: true,
        product_internal_costs: true,
        services: true,
        customers: true,
        suppliers: false,
        orders: true,
        solicitacoes_orcamento: true,
        service_orders: false,
        financial_entries: false,
        public_bids: true,
        company_certificates: true,
        purchase_invoices: false,
        supplier_product_links: false,
        sellers: true,
        operation_natures: true,
        security_settings: false,
        erp_backups: false,
        audit_logs: false,
      };
  }
}

/**
 * Validação pura de segurança para alteração/revogação de cargo.
 * Impede auto-escalonamento, alteração do próprio cargo ou alteração do proprietário principal.
 */
export function validateRoleChangeOperation(params: {
  actorUid: string;
  actorRole: ErpRole;
  targetUid: string;
  targetEmail: string;
  primaryOwnerEmail: string;
  newRole?: unknown;
}): { allowed: boolean; error?: string } {
  if (params.actorRole !== 'proprietario') {
    return {
      allowed: false,
      error: 'Apenas o Proprietário pode criar, alterar ou revogar cargos de usuários.',
    };
  }

  const cleanActorUid = params.actorUid.trim();
  const cleanTargetUid = params.targetUid.trim();
  if (!cleanTargetUid) {
    return { allowed: false, error: 'UID do usuário alvo é obrigatório.' };
  }

  if (cleanActorUid === cleanTargetUid) {
    return {
      allowed: false,
      error:
        'Nenhum usuário pode alterar ou revogar o próprio cargo (proteção anti-escalonamento e anti-bloqueio).',
    };
  }

  if (
    params.targetEmail.trim().toLowerCase() ===
    params.primaryOwnerEmail.trim().toLowerCase()
  ) {
    return {
      allowed: false,
      error: 'O Proprietário principal não pode ter o cargo rebaixado ou revogado.',
    };
  }

  if (params.newRole !== undefined && !isValidCanonicalErpRole(params.newRole)) {
    return {
      allowed: false,
      error: `Cargo inválido ("${String(params.newRole)}"). Escolha um dos 7 cargos oficiais.`,
    };
  }

  return { allowed: true };
}

export interface LegacyAdminMigrationPlanItem {
  uid: string;
  email: string;
  currentRole: StoredErpRole;
  suggestedRole: ErpRole;
  needsMigration: boolean;
}

export function planLegacyAdminRoleMigration(
  records: Array<{ uid: string; email: string; role: StoredErpRole }>,
  primaryOwnerEmail: string
): LegacyAdminMigrationPlanItem[] {
  const ownerEmail = primaryOwnerEmail.trim().toLowerCase();
  return records.map((rec) => {
    const isOwner = rec.email.trim().toLowerCase() === ownerEmail;
    if (rec.role === 'admin') {
      return {
        uid: rec.uid,
        email: rec.email,
        currentRole: rec.role,
        suggestedRole: isOwner ? 'proprietario' : 'gerente',
        needsMigration: true,
      };
    }
    return {
      uid: rec.uid,
      email: rec.email,
      currentRole: rec.role,
      suggestedRole: rec.role,
      needsMigration: false,
    };
  });
}
