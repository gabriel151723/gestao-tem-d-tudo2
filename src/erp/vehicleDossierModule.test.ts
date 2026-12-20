import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Order } from './erpLogic';
import type { CustomerItem } from './customerSupplierRegistrations';
import type { ServiceOrderRecord } from './serviceOrderModule';
import {
  addDaysToIsoDate,
  buildVehicleDossiers,
  diffDaysIso,
  formatMileageKm,
  generateVehicleDossiersCsv,
  parseMileageNumber,
  type VehicleRevisionReminder,
} from './vehicleDossierModule';

function makeCustomer(overrides: Partial<CustomerItem> = {}): CustomerItem {
  return {
    id: 'cust-1',
    customerType: 'empresa_privada',
    name: 'Transportadora Bahia LTDA',
    document: '12.345.678/0001-90',
    phone: '(71) 99988-7766',
    cityState: 'Salvador/BA',
    fleet: [
      {
        id: 'veh-1',
        model: 'Volvo FH 540',
        engine: 'D13C',
        year: '2022',
        licensePlate: 'OUK-8143',
        chassis: '9BVAG40D0NE123456',
      },
    ],
    active: true,
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeOs(overrides: Partial<ServiceOrderRecord> = {}): ServiceOrderRecord {
  return {
    id: 'os-1',
    osNumber: 'OS-0001',
    status: 'entregue',
    customerId: 'cust-1',
    customerName: 'Transportadora Bahia LTDA',
    customerPhone: '(71) 99988-7766',
    vehicleModel: 'Volvo FH 540',
    vehiclePlate: 'OUK8143',
    vehicleMileage: '125.000 km',
    mechanicName: 'Carlos Mecânico',
    reportedDefect: 'Vazamento na mangueira hidráulica',
    technicalDiagnosis: 'Mangueira de alta pressão ressecada',
    warrantyDays: 90,
    entryDate: '2026-05-01',
    completedDate: '2026-05-05',
    items: [
      {
        id: 'line-1',
        itemType: 'part',
        sku: 'MANG-540',
        description: 'Mangueira Hidráulica Alta Pressão',
        quantity: 2,
        unitPrice: 250,
      },
      {
        id: 'line-2',
        itemType: 'service',
        description: 'Mão de Obra Troca Mangueira',
        quantity: 1,
        unitPrice: 300,
      },
    ],
    discountValue: 0,
    createdAt: '2026-05-01T08:00:00.000Z',
    updatedAt: '2026-05-05T17:00:00.000Z',
    ...overrides,
  };
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-1',
    protocol: 'PED-101',
    customerName: 'Transportadora Bahia LTDA',
    customerPhone: '(71) 99988-7766',
    cityState: 'Salvador/BA',
    vehicleInfo: 'Volvo FH 540',
    vehicleModel: 'Volvo FH 540',
    licensePlate: 'OUK-8143',
    status: 'Venda Concluída',
    canonicalStatus: 'venda_concluida',
    createdAt: '10/06/2026',
    itemsCount: 1,
    items: [
      {
        name: 'Filtro Lubrificante Volvo',
        sku: 'FILT-VOLVO',
        quantity: 1,
        unitPrice: 180,
        itemType: 'part',
      },
    ],
    finalTotal: 180,
    ...overrides,
  };
}

describe('vehicleDossierModule', () => {
  it('extrai e formata quilometragem corretamente', () => {
    assert.equal(parseMileageNumber('124.500 km'), 124500);
    assert.equal(parseMileageNumber('85000'), 85000);
    assert.equal(parseMileageNumber('42,300 KM'), 42300);
    assert.equal(parseMileageNumber(''), null);
    assert.equal(parseMileageNumber('sem km'), null);
    assert.equal(formatMileageKm(124500), '124.500 km');
    assert.equal(formatMileageKm(null), '—');
  });

  it('calcula datas ISO e diferenças de dias com precisão', () => {
    assert.equal(addDaysToIsoDate('2026-05-05', 90), '2026-08-03');
    assert.equal(diffDaysIso('2026-06-01', '2026-06-11'), 10);
    assert.equal(diffDaysIso('2026-06-15', '2026-06-10'), -5);
  });

  it('consolida frota, OS e pedidos pela placa sem duplicar faturamento de pedido vinculado à OS', () => {
    const customer = makeCustomer();
    const os1 = makeOs({
      id: 'os-1',
      osNumber: 'OS-0001',
      linkedOrderId: 'ord-linked-1',
    });
    const linkedOrder = makeOrder({
      id: 'ord-linked-1',
      protocol: 'PED-OS-0001',
      finalTotal: 800,
      items: [
        {
          name: 'Mangueira Hidráulica Alta Pressão',
          sku: 'MANG-540',
          quantity: 2,
          unitPrice: 250,
          itemType: 'part',
        },
      ],
    });
    const standaloneOrder = makeOrder({
      id: 'ord-2',
      protocol: 'PED-102',
      finalTotal: 180,
    });

    const { dossiers, metrics } = buildVehicleDossiers({
      customers: [customer],
      serviceOrders: [os1],
      orders: [linkedOrder, standaloneOrder],
      todayIso: '2026-06-20',
    });

    assert.equal(dossiers.length, 1);
    const d = dossiers[0];
    assert.equal(d.plateKey, 'OUK8143');
    assert.equal(d.osCount, 1);
    assert.equal(d.ordersCount, 2);
    // OS (800) + standaloneOrder (180) = 980; linkedOrder (800) NÃO deve ser somado em dobro
    assert.equal(d.totalSpent, 980);
    // Peça MANG-540 deve aparecer apenas com qty 2 (da OS), não 4
    const mangRow = d.partsHistory.find((p) => p.sku === 'MANG-540');
    assert.ok(mangRow);
    assert.equal(mangRow.totalQty, 2);
    // Garantia ativa de 90 dias a partir de 2026-05-05 => 2026-08-03 (44 dias restantes em 2026-06-20)
    assert.equal(d.activeWarranties.length, 1);
    assert.equal(d.activeWarranties[0].expiresDateIso, '2026-08-03');
    assert.equal(d.activeWarranties[0].daysRemaining, 44);
    assert.equal(d.lastMileage, 125000);
    // Sugestão automática (+180 dias de 2026-05-05 e +10.000 km de 125.000)
    assert.equal(d.suggestedNextRevisionDate, '2026-11-01');
    assert.equal(d.suggestedNextRevisionKm, 135000);
    // Link de WhatsApp seguro com DDI 55
    assert.ok(d.whatsappReminderUrl?.startsWith('https://wa.me/5571999887766?text='));
    assert.equal(metrics.activeWarrantyVehiclesCount, 1);
    assert.equal(metrics.totalFleetRevenue, 980);
  });

  it('classifica revisões vencidas, próximas e agendadas por data e por KM', () => {
    const customers = [
      makeCustomer({
        id: 'c1',
        fleet: [
          { id: 'v1', model: 'Scania R450', licensePlate: 'AAA1A11' },
          { id: 'v2', model: 'Mercedes Actros', licensePlate: 'BBB2B22' },
          { id: 'v3', model: 'DAF XF', licensePlate: 'CCC3C33' },
        ],
      }),
    ];
    const serviceOrders = [
      makeOs({
        id: 'os-a',
        osNumber: 'OS-0010',
        vehiclePlate: 'AAA1A11',
        vehicleMileage: '100.500 km',
        completedDate: '2026-06-01',
      }),
      makeOs({
        id: 'os-b',
        osNumber: 'OS-0011',
        vehiclePlate: 'BBB2B22',
        vehicleMileage: '59.400 km',
        completedDate: '2026-06-01',
      }),
      makeOs({
        id: 'os-c',
        osNumber: 'OS-0012',
        vehiclePlate: 'CCC3C33',
        vehicleMileage: '30.000 km',
        completedDate: '2026-06-01',
      }),
    ];

    const reminders: Record<string, VehicleRevisionReminder> = {
      // Vencida por KM (100.500 >= 100.000)
      AAA1A11: {
        plateKey: 'AAA1A11',
        nextRevisionDate: '2026-09-01',
        nextRevisionKm: 100000,
        serviceSummary: 'Revisão 100 mil km',
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      // Próxima por KM (faltam 600 km <= 1000 km)
      BBB2B22: {
        plateKey: 'BBB2B22',
        nextRevisionDate: '2026-10-01',
        nextRevisionKm: 60000,
        serviceSummary: 'Revisão 60 mil km',
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
      // Agendada tranquila (data > 30d e KM > 1000 km)
      CCC3C33: {
        plateKey: 'CCC3C33',
        nextRevisionDate: '2026-12-01',
        nextRevisionKm: 50000,
        serviceSummary: 'Revisão 50 mil km',
        updatedAt: '2026-06-01T00:00:00.000Z',
      },
    };

    const { dossiers, metrics } = buildVehicleDossiers({
      customers,
      serviceOrders,
      orders: [],
      revisionReminders: reminders,
      todayIso: '2026-06-15',
    });

    // Ordenação por urgência: vencida -> próxima -> agendada
    assert.equal(dossiers[0].plateKey, 'AAA1A11');
    assert.equal(dossiers[0].revisionStatus, 'vencida');
    assert.equal(dossiers[1].plateKey, 'BBB2B22');
    assert.equal(dossiers[1].revisionStatus, 'proxima');
    assert.equal(dossiers[2].plateKey, 'CCC3C33');
    assert.equal(dossiers[2].revisionStatus, 'agendada');

    assert.equal(metrics.revisionsOverdueCount, 1);
    assert.equal(metrics.revisionsDueSoonCount, 1);

    const csv = generateVehicleDossiersCsv(dossiers);
    assert.ok(csv.includes('Placa;Veiculo;Motor;Ano;Cliente'));
    assert.ok(csv.includes('AAA1A11'));
    assert.ok(csv.includes('VENCIDA'));
  });
});
