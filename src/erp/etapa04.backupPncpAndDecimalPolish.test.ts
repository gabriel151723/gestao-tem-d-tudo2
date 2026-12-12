import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateDashboardMetrics,
  normalizeFirestoreOrder,
  type Product,
} from './erpLogic';
import { matchPncpItemToCatalog } from './pncpClient';
import {
  analyzeBackupRestorePlan,
  buildErpBackupDocument,
  executeSafeRestoreWithAdapter,
  type BackupRestorePersistenceAdapter,
} from './backupEngine';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-001',
    sku: 'MANG-001',
    name: 'Mangueira Hidráulica R2 1/2',
    oem: 'R2AT-08',
    category: 'Linha Pesada / Diesel (Caminhões e Ônibus)',
    system: 'Mangueiras e Conexões',
    application: 'Linha hidráulica de alta pressão',
    stock: 10,
    demo: false,
    vehicleModel: 'Scania R450',
    vehicleYear: '2022',
    costPrice: 45.5,
    referencePrice: 89.9,
    ...overrides,
  };
}

describe('Etapa 4 — Consistência Final (Decimais PNCP/Orders/Dashboard & Custos no Backup)', () => {
  it('normalizeFirestoreOrder preserva quantidades fracionadas (0,5 e 1,25) sem arredondar para 1', () => {
    const order = normalizeFirestoreOrder('ord-dec-1', {
      protocol: 'ORC-2026-0055',
      customerName: 'Frota Pesada Ltda',
      customerPhone: '11999990000',
      cityState: 'Campinas/SP',
      vehicleInfo: 'Mercedes Actros',
      status: 'Pendente de Análise',
      items: [
        {
          sku: 'MANG-001',
          name: 'Mangueira R2 1/2',
          quantity: 0.5,
          unitPrice: 120,
        },
        {
          sku: 'MANG-002',
          name: 'Mangueira R2 3/4',
          quantity: 1.25,
          unitPrice: 160,
        },
      ],
    });
    assert.ok(order);
    assert.equal(order.items[0].quantity, 0.5);
    assert.equal(order.items[1].quantity, 1.25);
  });

  it('matchPncpItemToCatalog preserva quantidades fracionadas de editais do PNCP (2,5 / 0,5 / 10,75)', () => {
    const products = [makeProduct()];
    const res1 = matchPncpItemToCatalog(
      {
        numeroItem: 1,
        descricao: 'Mangueira Hidráulica R2 1/2 alta pressão',
        unidadeMedida: 'MT',
        quantidade: 2.5,
        valorUnitarioEstimado: 95,
      },
      products,
      [],
      0
    );
    assert.equal(res1.lineItem.quantity, 2.5);

    const res2 = matchPncpItemToCatalog(
      {
        numeroItem: 2,
        descricao: 'Graxa especial de lítio',
        unidadeMedida: 'KG',
        quantidade: 0.5,
        valorUnitarioEstimado: 60,
      },
      products,
      [],
      1
    );
    assert.equal(res2.lineItem.quantity, 0.5);

    const res3 = matchPncpItemToCatalog(
      {
        numeroItem: 3,
        descricao: 'Óleo hidráulico ISO VG 68',
        unidadeMedida: 'L',
        quantidade: 10.75,
        valorUnitarioEstimado: 28.4,
      },
      products,
      [],
      2
    );
    assert.equal(res3.lineItem.quantity, 10.75);
  });

  it('calculateDashboardMetrics soma estoques fracionados sem erro de ponto flutuante (0,1 + 0,2 + 12,5 = 12,8)', () => {
    const metrics = calculateDashboardMetrics(
      [
        makeProduct({ id: 'p1', sku: 'P1', stock: 12.5 }),
        makeProduct({ id: 'p2', sku: 'P2', stock: 0.1 }),
        makeProduct({ id: 'p3', sku: 'P3', stock: 0.2 }),
      ],
      []
    );
    assert.equal(metrics.totalUnitsInStock, 12.8);
    assert.equal(metrics.categoryBreakdown[0].totalStock, 12.8);
  });

  it('Backup Restore detecta diferença de custo/preço e restaura custo privado em product_internal_costs sem vazar em products', async () => {
    const backupProduct = makeProduct({
      id: 'PROD-COST-1',
      sku: 'MANG-900',
      costPrice: 123.45,
      referencePrice: 210.0,
    });
    const liveProductWithOlderDifferentCost = makeProduct({
      id: 'PROD-COST-1',
      sku: 'MANG-900',
      costPrice: 80.0,
      referencePrice: 190.0,
    });

    const snapshot = buildErpBackupDocument({
      products: [backupProduct],
      solicitacoes: [],
      orders: [],
      kind: 'manual',
      actor: { uid: 'admin-1', email: 'admin@temdetudo.local' },
      label: 'Backup Teste Etapa 4',
      now: new Date(Date.UTC(2026, 11, 12, 12, 0, 0)),
    });

    const plan = analyzeBackupRestorePlan(
      snapshot,
      {
        products: [liveProductWithOlderDifferentCost],
        solicitacoes: [],
        orders: [],
      },
      { checksumVerified: true, isLegacyV1: false }
    );
    assert.equal(plan.items.length, 1);
    assert.notEqual(plan.items[0].action, 'skip_identical');

    const writtenPublicProducts: Record<string, Record<string, unknown>> = {};
    const writtenPrivateCosts: Record<string, Record<string, unknown>> = {};

    const adapter: BackupRestorePersistenceAdapter = {
      async saveBackupSnapshot() {},
      async writeProduct(docId, payload) {
        writtenPublicProducts[docId] = payload;
      },
      async writeProductInternalCost(docId, payload) {
        writtenPrivateCosts[docId] = payload;
      },
      async writeQuoteAndMirror() {},
    };

    const report = await executeSafeRestoreWithAdapter({
      plan,
      currentState: {
        products: [liveProductWithOlderDifferentCost],
        solicitacoes: [],
        orders: [],
      },
      adapter,
      actor: { uid: 'admin-1', email: 'admin@temdetudo.local' },
      overwriteNewerRecords: true,
      explicitOverwriteConfirmed: true,
    });

    assert.equal(report.ok, true);
    assert.ok(writtenPublicProducts['PROD-COST-1']);
    // Custo privado NUNCA vaza na coleção pública products
    assert.equal('costPrice' in writtenPublicProducts['PROD-COST-1'], false);
    assert.equal(writtenPublicProducts['PROD-COST-1'].referencePrice, 210);
    // Custo privado É restaurado na coleção restrita product_internal_costs
    assert.ok(writtenPrivateCosts['PROD-COST-1']);
    assert.equal(writtenPrivateCosts['PROD-COST-1'].costPrice, 123.45);
  });
});
