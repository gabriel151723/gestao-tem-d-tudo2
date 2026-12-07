import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearBrazilLookupCache,
  formatCepInput,
  formatCpfCnpjInput,
  isPublicAgencyNaturezaJuridica,
  isValidCnpj,
  isValidCpf,
  lookupCep,
  lookupCnpj,
} from './brazilLookup';
import {
  MAX_CUSTOMER_FLEET_ITEMS,
  buildCustomerDraftFromQuoteInput,
  findMatchingCustomer,
  mergeVehicleIntoCustomerFleet,
  normalizeFirestoreCustomer,
  normalizeFirestoreSupplier,
  toFirestoreCustomerPayload,
  toFirestoreSupplierPayload,
  validateCustomerDraft,
  validateSupplierDraft,
  type CustomerFleetVehicle,
  type CustomerItem,
} from './customerSupplierRegistrations';

function createMockResponse(
  ok: boolean,
  status: number,
  body: Record<string, unknown>
): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('brazilLookup — formatação e validação', () => {
  beforeEach(() => {
    clearBrazilLookupCache();
  });

  it('formata CEP e CPF/CNPJ progressivamente', () => {
    assert.equal(formatCepInput('78900123'), '78900-123');
    assert.equal(formatCepInput('78900'), '78900');
    assert.equal(formatCpfCnpjInput('12345678901'), '123.456.789-01');
    assert.equal(formatCpfCnpjInput('00000000000191'), '00.000.000/0001-91');
  });

  it('valida dígitos verificadores de CNPJ e CPF', () => {
    // Banco do Brasil (CNPJ público válido conhecido)
    assert.equal(isValidCnpj('00.000.000/0001-91'), true);
    assert.equal(isValidCnpj('00.000.000/0001-92'), false);
    assert.equal(isValidCnpj('11.111.111/1111-11'), false);

    assert.equal(isValidCpf('529.982.247-25'), true);
    assert.equal(isValidCpf('529.982.247-26'), false);
    assert.equal(isValidCpf('000.000.000-00'), false);
  });

  it('detecta órgãos públicos pela natureza jurídica e razão social', () => {
    assert.equal(
      isPublicAgencyNaturezaJuridica('Município', 1244, 'MUNICIPIO DE PORTO VELHO'),
      true
    );
    assert.equal(
      isPublicAgencyNaturezaJuridica(
        'Órgão Público do Poder Executivo Estadual ou do Distrito Federal',
        1023
      ),
      true
    );
    assert.equal(
      isPublicAgencyNaturezaJuridica('Sociedade Empresária Limitada', 2062, 'OFICINA DIESEL LTDA'),
      false
    );
  });
});

describe('brazilLookup — consultas CEP e CNPJ com fallback', () => {
  beforeEach(() => {
    clearBrazilLookupCache();
  });

  it('consulta CEP via ViaCEP e armazena em cache de sessão', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async (input) => {
      calls += 1;
      assert.match(String(input), /viacep\.com\.br\/ws\/76801000\/json/);
      return createMockResponse(true, 200, {
        cep: '76801-000',
        logradouro: 'Av. Carlos Gomes',
        bairro: 'Centro',
        localidade: 'Porto Velho',
        uf: 'RO',
      });
    };

    const first = await lookupCep('76801-000', { fetchImpl: mockFetch });
    assert.equal(first.ok, true);
    assert.equal(first.data?.source, 'viacep');
    assert.equal(first.data?.cityState, 'Porto Velho - RO');
    assert.equal(first.data?.address, 'Av. Carlos Gomes');

    const second = await lookupCep('76801000', { fetchImpl: mockFetch });
    assert.equal(second.ok, true);
    assert.equal(second.fromCache, true);
    assert.equal(calls, 1);
  });

  it('faz fallback automático do ViaCEP para BrasilAPI no CEP', async () => {
    const urls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes('viacep.com.br')) {
        return createMockResponse(false, 503, {});
      }
      return createMockResponse(true, 200, {
        cep: '76801000',
        street: 'Av. Sete de Setembro',
        neighborhood: 'Centro',
        city: 'Porto Velho',
        state: 'RO',
      });
    };

    const res = await lookupCep('76801-000', { fetchImpl: mockFetch });
    assert.equal(res.ok, true);
    assert.equal(res.data?.source, 'brasilapi');
    assert.equal(res.data?.address, 'Av. Sete de Setembro');
    assert.equal(urls.length, 2);
  });

  it('rejeita CNPJ com dígito verificador inválido antes de chamar rede', async () => {
    let called = false;
    const mockFetch: typeof fetch = async () => {
      called = true;
      return createMockResponse(true, 200, {});
    };

    const res = await lookupCnpj('12.345.678/0001-00', { fetchImpl: mockFetch });
    assert.equal(res.ok, false);
    assert.equal(called, false);
  });

  it('consulta CNPJ de órgão público via BrasilAPI e faz fallback para MinhaReceita', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('brasilapi.com.br')) {
        return createMockResponse(false, 500, {});
      }
      assert.match(url, /minhareceita\.org\/00000000000191/);
      return createMockResponse(true, 200, {
        cnpj: '00000000000191',
        razao_social: 'PREFEITURA MUNICIPAL DE TESTE',
        nome_fantasia: 'PREFEITURA DE TESTE',
        codigo_natureza_juridica: 1244,
        natureza_juridica: 'Município',
        descricao_situacao_cadastral: 'ATIVA',
        ddd_telefone_1: '6932221100',
        email: 'compras@teste.ro.gov.br',
        cep: '76801000',
        descricao_tipo_de_logradouro: 'AVENIDA',
        logradouro: 'SETE DE SETEMBRO',
        numero: '237',
        bairro: 'CENTRO',
        municipio: 'PORTO VELHO',
        uf: 'RO',
      });
    };

    const res = await lookupCnpj('00.000.000/0001-91', { fetchImpl: mockFetch });
    assert.equal(res.ok, true);
    assert.equal(res.data?.source, 'minhareceita');
    assert.equal(res.data?.isPublicAgency, true);
    assert.equal(res.data?.cityState, 'PORTO VELHO - RO');
    assert.equal(res.data?.zipCode, '76801-000');
    assert.equal(res.data?.address, 'AVENIDA SETE DE SETEMBRO, 237');
  });
});

describe('customerSupplierRegistrations — Clientes, Frota e Fornecedores', () => {
  it('normaliza e serializa cliente com frota para Firestore sem campos undefined', () => {
    const customer = normalizeFirestoreCustomer('CLI-DER-RO', {
      customerType: 'orgao_publico',
      name: 'DER-RO - Departamento de Estradas de Rodagem',
      document: '04.760.869/0001-20',
      cityState: 'Porto Velho - RO',
      fleet: [
        {
          id: 'VEH-1',
          model: 'Mercedes-Benz Axor 3131',
          engine: 'OM 457 LA',
          year: '2021',
          licensePlate: 'qra-4b22',
          chassis: '9bm958461mb123456',
          fleetCode: 'der-08',
        },
      ],
      active: true,
    });

    assert.equal(customer.customerType, 'orgao_publico');
    assert.equal(customer.fleet.length, 1);
    assert.equal(customer.fleet[0].licensePlate, 'QRA-4B22');
    assert.equal(customer.fleet[0].fleetCode, 'DER-08');

    const payload = toFirestoreCustomerPayload(customer);
    assert.equal(payload.id, 'CLI-DER-RO');
    assert.equal(Object.values(payload).includes(undefined), false);
    assert.equal(validateCustomerDraft(customer).valid, true);
  });

  it('mescla veículos na frota sem duplicar por placa/chassi e respeita limite máximo', () => {
    const initial: CustomerFleetVehicle[] = [
      {
        id: 'VEH-1',
        model: 'Volvo FH 540',
        licensePlate: 'ABC-1D23',
        year: '2022',
      },
    ];

    const updated = mergeVehicleIntoCustomerFleet(initial, {
      model: 'Volvo FH 540 6x4',
      licensePlate: 'abc-1d23',
      engine: 'D13C',
    });
    assert.equal(updated.added, false);
    assert.equal(updated.updated, true);
    assert.equal(updated.fleet.length, 1);
    assert.equal(updated.fleet[0].engine, 'D13C');

    const added = mergeVehicleIntoCustomerFleet(updated.fleet, {
      model: 'Caterpillar 120K',
      chassis: 'CAT0120K12345',
    });
    assert.equal(added.added, true);
    assert.equal(added.fleet.length, 2);

    // Respeita limite máximo de 50 itens
    const fullFleet: CustomerFleetVehicle[] = Array.from(
      { length: MAX_CUSTOMER_FLEET_ITEMS },
      (_, idx) => ({
        id: `VEH-${idx + 1}`,
        model: `Máquina ${idx + 1}`,
        licensePlate: `AAA-${String(idx).padStart(4, '0')}`,
      })
    );
    const capped = mergeVehicleIntoCustomerFleet(fullFleet, {
      model: 'Máquina Extra',
      licensePlate: 'ZZZ-9999',
    });
    assert.equal(capped.added, false);
    assert.equal(capped.fleet.length, MAX_CUSTOMER_FLEET_ITEMS);
  });

  it('encontra cliente existente pelo CNPJ e monta rascunho a partir do orçamento', () => {
    const existing: CustomerItem = normalizeFirestoreCustomer('CLI-1', {
      customerType: 'orgao_publico',
      name: 'Prefeitura de Porto Velho',
      document: '05.903.125/0001-45',
      fleet: [{ id: 'VEH-1', model: 'Patrol 120K', licensePlate: 'QRA-1111' }],
      active: true,
    });

    const found = findMatchingCustomer([existing], {
      document: '05903125000145',
      name: 'Nome diferente',
    });
    assert.equal(found?.id, 'CLI-1');

    const draft = buildCustomerDraftFromQuoteInput({
      existing: found,
      name: 'Prefeitura de Porto Velho',
      document: '05903125000145',
      zipCode: '76801000',
      cityState: 'Porto Velho - RO',
      vehicle: {
        model: 'Scania R450',
        licensePlate: 'QRA-2222',
      },
    });
    assert.equal(draft.customerType, 'orgao_publico');
    assert.equal(draft.zipCode, '76801-000');
    assert.equal(draft.fleet.length, 2);
  });

  it('normaliza, valida e serializa fornecedor corretamente', () => {
    const supplier = normalizeFirestoreSupplier('FORN-PARKER', {
      name: 'Parker Hannifin Distribuidora LTDA',
      document: '61.186.888/0001-93',
      categories: 'Mangueiras hidráulicas, conexões JIC',
      deliveryLeadTime: '3 dias úteis',
      paymentTerms: '28/56 dias',
      active: true,
    });

    assert.equal(validateSupplierDraft(supplier).valid, true);
    const payload = toFirestoreSupplierPayload(supplier);
    assert.equal(payload.id, 'FORN-PARKER');
    assert.equal(payload.categories, 'Mangueiras hidráulicas, conexões JIC');
    assert.equal(Object.values(payload).includes(undefined), false);
  });
});
