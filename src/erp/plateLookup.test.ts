import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findCustomerVehicleByPlate,
  findDuplicatePlateConflict,
  findMatchingCustomer,
  isCompleteBrazilLicensePlate,
  mergeVehicleIntoCustomerFleet,
  normalizeLicensePlateKey,
  searchCustomerVehiclesByPlate,
  type CustomerItem,
} from './customerSupplierRegistrations';

function makeCustomer(overrides: Partial<CustomerItem> = {}): CustomerItem {
  return {
    id: 'CLI-1',
    customerType: 'empresa_privada',
    name: 'Transportadora Alfa LTDA',
    document: '11.222.333/0001-81',
    phone: '(71) 99999-1111',
    cityState: 'Salvador - BA',
    fleet: [
      {
        id: 'VEH-1',
        model: 'Fiat Doblo Atractive',
        engine: '1.8 Flex',
        year: '2019',
        licensePlate: 'OUK-8143',
        chassis: '9BD119000K1234567',
      },
      {
        id: 'VEH-2',
        model: 'Toyota Hilux SRX',
        engine: '2.8 Diesel',
        year: '2022',
        licensePlate: 'ABC1D23',
      },
    ],
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('normalizeLicensePlateKey e isCompleteBrazilLicensePlate reconhecem padrão antigo e Mercosul', () => {
  assert.equal(normalizeLicensePlateKey('ouk-8143'), 'OUK8143');
  assert.equal(normalizeLicensePlateKey(' abc 1d23 '), 'ABC1D23');
  assert.equal(isCompleteBrazilLicensePlate('OUK-8143'), true);
  assert.equal(isCompleteBrazilLicensePlate('abc1d23'), true);
  assert.equal(isCompleteBrazilLicensePlate('OUK814'), false);
  assert.equal(isCompleteBrazilLicensePlate('1234567'), false);
});

test('findCustomerVehicleByPlate puxa cliente e veículo exato ignorando hífen e caixa', () => {
  const c1 = makeCustomer();
  const c2 = makeCustomer({
    id: 'CLI-2',
    name: 'Oficina Beta',
    fleet: [
      {
        id: 'VEH-9',
        model: 'Scania R450',
        licensePlate: 'XYZ9E88',
      },
    ],
  });

  const match1 = findCustomerVehicleByPlate([c1, c2], 'ouk8143');
  assert.ok(match1);
  assert.equal(match1.customer.id, 'CLI-1');
  assert.equal(match1.vehicle.id, 'VEH-1');
  assert.equal(match1.vehicle.model, 'Fiat Doblo Atractive');

  const match2 = findCustomerVehicleByPlate([c1, c2], 'xyz-9e88');
  assert.ok(match2);
  assert.equal(match2.customer.id, 'CLI-2');
  assert.equal(match2.vehicle.model, 'Scania R450');

  assert.equal(findCustomerVehicleByPlate([c1, c2], 'ZZZ9999'), null);
});

test('searchCustomerVehiclesByPlate prioriza prefixo de placa e respeita filtro de cliente', () => {
  const c1 = makeCustomer();
  const c2 = makeCustomer({
    id: 'CLI-2',
    name: 'Oficina Beta',
    fleet: [
      {
        id: 'VEH-9',
        model: 'Mercedes Atego',
        licensePlate: 'ABC9999',
      },
    ],
  });

  const allMatches = searchCustomerVehiclesByPlate([c1, c2], 'ABC');
  assert.equal(allMatches.length, 2);

  const onlyC1 = searchCustomerVehiclesByPlate([c1, c2], 'ABC', {
    customerId: 'CLI-1',
  });
  assert.equal(onlyC1.length, 1);
  assert.equal(onlyC1[0].vehicle.licensePlate, 'ABC1D23');
});

test('findDuplicatePlateConflict diferencia conflito no mesmo cliente vs outro cliente', () => {
  const c1 = makeCustomer();
  const c2 = makeCustomer({
    id: 'CLI-2',
    name: 'Oficina Beta',
    fleet: [
      {
        id: 'VEH-9',
        model: 'Volvo FH 540',
        licensePlate: 'JKL4M56',
      },
    ],
  });

  const sameCust = findDuplicatePlateConflict([c1, c2], 'OUK8143', {
    currentCustomerId: 'CLI-1',
    currentFleet: c1.fleet,
  });
  assert.equal(sameCust?.scope, 'same_customer');

  const otherCust = findDuplicatePlateConflict([c1, c2], 'jkl-4m56', {
    currentCustomerId: 'CLI-1',
    currentFleet: c1.fleet,
  });
  assert.equal(otherCust?.scope, 'other_customer');
  assert.equal(otherCust?.customerName, 'Oficina Beta');
});

test('mergeVehicleIntoCustomerFleet e findMatchingCustomer evitam duplicação por placa normalizada', () => {
  const c1 = makeCustomer();

  // Salvar "OUK8143" (sem hífen) em cima de "OUK-8143" atualiza sem duplicar
  const merged = mergeVehicleIntoCustomerFleet(c1.fleet, {
    model: 'Fiat Doblo Atractive',
    engine: '1.8 E.torQ',
    licensePlate: 'OUK8143',
  });
  assert.equal(merged.added, false);
  assert.equal(merged.updated, true);
  assert.equal(merged.fleet.length, 2);
  assert.equal(merged.fleet[0].engine, '1.8 E.torQ');

  // Mesmo com nome parecido/diferente, findMatchingCustomer encontra o cliente existente pela placa
  const existing = findMatchingCustomer([c1], {
    name: 'Transp Alfa',
    licensePlate: 'abc-1d23',
  });
  assert.equal(existing?.id, 'CLI-1');
});
