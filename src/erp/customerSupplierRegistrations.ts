/**
 * Cadastros de Clientes (com Frota de Veículos/Máquinas) e Fornecedores do ERP:
 * - /customers/{customerId}
 * - /suppliers/{supplierId}
 *
 * Ambos são coleções administrativas com isolamento estrito de PII (somente isAdmin()).
 */

import { normalizeRegistrationDocId } from './auxiliaryRegistrations';
import { formatCepInput, formatCpfCnpjInput, onlyDigits } from './brazilLookup';

export const CUSTOMERS_STORAGE_KEY = 'tem_de_tudo_customers_db_v1';
export const SUPPLIERS_STORAGE_KEY = 'tem_de_tudo_suppliers_db_v1';
export const MAX_CUSTOMER_FLEET_ITEMS = 50;

export type CustomerType = 'orgao_publico' | 'empresa_privada' | 'consumidor_pf';

export const CUSTOMER_TYPE_LABELS: Record<CustomerType, string> = {
  orgao_publico: 'Órgão Público',
  empresa_privada: 'Empresa Privada (PJ)',
  consumidor_pf: 'Consumidor (PF)',
};

export interface CustomerFleetVehicle {
  id: string;
  model: string;
  engine?: string;
  year?: string;
  licensePlate?: string;
  chassis?: string;
  fleetCode?: string;
}

export interface CustomerItem {
  id: string;
  customerType: CustomerType;
  name: string;
  tradeName?: string;
  document?: string;
  stateRegistration?: string;
  phone?: string;
  contactName?: string;
  email?: string;
  zipCode?: string;
  address?: string;
  neighborhood?: string;
  cityState?: string;
  fleet: CustomerFleetVehicle[];
  notes?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierItem {
  id: string;
  name: string;
  tradeName?: string;
  document?: string;
  stateRegistration?: string;
  phone?: string;
  contactName?: string;
  email?: string;
  zipCode?: string;
  address?: string;
  neighborhood?: string;
  cityState?: string;
  categories?: string;
  deliveryLeadTime?: string;
  paymentTerms?: string;
  notes?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export function isValidCustomerType(val: unknown): val is CustomerType {
  return (
    val === 'orgao_publico' ||
    val === 'empresa_privada' ||
    val === 'consumidor_pf'
  );
}

export function generateFleetVehicleId(): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `VEH-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

export function formatFleetVehicleSummary(vehicle: CustomerFleetVehicle): string {
  const parts: string[] = [vehicle.model];
  if (vehicle.year) parts.push(vehicle.year);
  if (vehicle.licensePlate) parts.push(`Placa ${vehicle.licensePlate}`);
  if (vehicle.chassis) parts.push(`Chassi ${vehicle.chassis}`);
  if (vehicle.fleetCode) parts.push(`Frota ${vehicle.fleetCode}`);
  return parts.filter(Boolean).join(' · ');
}

export function normalizeFleetVehicle(
  raw: unknown,
  fallbackIndex = 0
): CustomerFleetVehicle | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const model = String(obj.model || '').trim().slice(0, 140);
  if (!model) return null;

  const id = normalizeRegistrationDocId(
    String(obj.id || `VEH-${fallbackIndex + 1}`),
    'VEH'
  );
  const engine = typeof obj.engine === 'string' ? obj.engine.trim().slice(0, 80) : '';
  const year = typeof obj.year === 'string' ? obj.year.trim().slice(0, 20) : '';
  const licensePlate =
    typeof obj.licensePlate === 'string'
      ? obj.licensePlate.trim().toUpperCase().slice(0, 24)
      : '';
  const chassis =
    typeof obj.chassis === 'string'
      ? obj.chassis.trim().toUpperCase().slice(0, 60)
      : '';
  const fleetCode =
    typeof obj.fleetCode === 'string'
      ? obj.fleetCode.trim().toUpperCase().slice(0, 40)
      : '';

  return {
    id,
    model,
    ...(engine ? { engine } : {}),
    ...(year ? { year } : {}),
    ...(licensePlate ? { licensePlate } : {}),
    ...(chassis ? { chassis } : {}),
    ...(fleetCode ? { fleetCode } : {}),
  };
}

function sanitizeFleetList(rawFleet: unknown): CustomerFleetVehicle[] {
  if (!Array.isArray(rawFleet)) return [];
  const normalized: CustomerFleetVehicle[] = [];
  for (let i = 0; i < rawFleet.length && normalized.length < MAX_CUSTOMER_FLEET_ITEMS; i++) {
    const item = normalizeFleetVehicle(rawFleet[i], i);
    if (item) normalized.push(item);
  }
  return normalized;
}

// ============================================================================
// CLIENTES (+ FROTA)
// ============================================================================

export function normalizeFirestoreCustomer(
  docId: string,
  raw: Record<string, unknown>
): CustomerItem {
  const nowIso = new Date().toISOString();
  const customerType: CustomerType = isValidCustomerType(raw.customerType)
    ? raw.customerType
    : 'empresa_privada';

  const tradeName =
    typeof raw.tradeName === 'string' ? raw.tradeName.trim().slice(0, 160) : '';
  const document =
    typeof raw.document === 'string' ? raw.document.trim().slice(0, 40) : '';
  const stateRegistration =
    typeof raw.stateRegistration === 'string'
      ? raw.stateRegistration.trim().slice(0, 40)
      : '';
  const phone = typeof raw.phone === 'string' ? raw.phone.trim().slice(0, 40) : '';
  const contactName =
    typeof raw.contactName === 'string' ? raw.contactName.trim().slice(0, 120) : '';
  const email = typeof raw.email === 'string' ? raw.email.trim().slice(0, 200) : '';
  const zipCode =
    typeof raw.zipCode === 'string' ? raw.zipCode.trim().slice(0, 20) : '';
  const address =
    typeof raw.address === 'string' ? raw.address.trim().slice(0, 200) : '';
  const neighborhood =
    typeof raw.neighborhood === 'string'
      ? raw.neighborhood.trim().slice(0, 120)
      : '';
  const cityState =
    typeof raw.cityState === 'string' ? raw.cityState.trim().slice(0, 120) : '';
  const notes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 600) : '';

  return {
    id: normalizeRegistrationDocId(String(raw.id || docId), 'CLI'),
    customerType,
    name: String(raw.name || 'Cliente').trim().slice(0, 160) || 'Cliente',
    ...(tradeName ? { tradeName } : {}),
    ...(document ? { document } : {}),
    ...(stateRegistration ? { stateRegistration } : {}),
    ...(phone ? { phone } : {}),
    ...(contactName ? { contactName } : {}),
    ...(email ? { email } : {}),
    ...(zipCode ? { zipCode } : {}),
    ...(address ? { address } : {}),
    ...(neighborhood ? { neighborhood } : {}),
    ...(cityState ? { cityState } : {}),
    fleet: sanitizeFleetList(raw.fleet),
    ...(notes ? { notes } : {}),
    active: typeof raw.active === 'boolean' ? raw.active : true,
    createdAt:
      typeof raw.createdAt === 'string' && raw.createdAt.trim()
        ? raw.createdAt.trim().slice(0, 80)
        : nowIso,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt.trim().slice(0, 80)
        : nowIso,
  };
}

export function toFirestoreCustomerPayload(
  customer: CustomerItem
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const safeId = normalizeRegistrationDocId(customer.id, 'CLI');
  const safeType: CustomerType = isValidCustomerType(customer.customerType)
    ? customer.customerType
    : 'empresa_privada';

  const tradeName = customer.tradeName?.trim().slice(0, 160) || '';
  const document = customer.document?.trim().slice(0, 40) || '';
  const stateRegistration = customer.stateRegistration?.trim().slice(0, 40) || '';
  const phone = customer.phone?.trim().slice(0, 40) || '';
  const contactName = customer.contactName?.trim().slice(0, 120) || '';
  const email = customer.email?.trim().slice(0, 200) || '';
  const zipCode = customer.zipCode?.trim().slice(0, 20) || '';
  const address = customer.address?.trim().slice(0, 200) || '';
  const neighborhood = customer.neighborhood?.trim().slice(0, 120) || '';
  const cityState = customer.cityState?.trim().slice(0, 120) || '';
  const notes = customer.notes?.trim().slice(0, 600) || '';
  const fleet = sanitizeFleetList(customer.fleet);

  return {
    id: safeId,
    customerType: safeType,
    name: String(customer.name || '').trim().slice(0, 160),
    ...(tradeName ? { tradeName } : {}),
    ...(document ? { document } : {}),
    ...(stateRegistration ? { stateRegistration } : {}),
    ...(phone ? { phone } : {}),
    ...(contactName ? { contactName } : {}),
    ...(email ? { email } : {}),
    ...(zipCode ? { zipCode } : {}),
    ...(address ? { address } : {}),
    ...(neighborhood ? { neighborhood } : {}),
    ...(cityState ? { cityState } : {}),
    fleet,
    ...(notes ? { notes } : {}),
    active: Boolean(customer.active),
    createdAt: (customer.createdAt || nowIso).slice(0, 80),
    updatedAt: (customer.updatedAt || nowIso).slice(0, 80),
  };
}

export function validateCustomerDraft(draft: {
  customerType: string;
  name: string;
  email?: string;
  fleet?: CustomerFleetVehicle[];
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = draft.name.trim();
  const email = (draft.email || '').trim();

  if (!isValidCustomerType(draft.customerType)) {
    errors.customerType = 'Selecione o tipo de cliente.';
  }

  if (!name || name.length < 2) {
    errors.name = 'Informe o nome ou razão social (mínimo 2 caracteres).';
  } else if (name.length > 160) {
    errors.name = 'O nome deve ter no máximo 160 caracteres.';
  }

  if (email && (!email.includes('@') || email.length > 200)) {
    errors.email = 'Informe um e-mail válido ou deixe em branco.';
  }

  if (draft.fleet && draft.fleet.length > MAX_CUSTOMER_FLEET_ITEMS) {
    errors.fleet = `Limite máximo de ${MAX_CUSTOMER_FLEET_ITEMS} veículos/máquinas por cliente.`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Normaliza placa para comparação robusta (remove hífen, espaços e acentos; caixa alta).
 * Ex.: "ouk-8143" -> "OUK8143", "ABC 1d23" -> "ABC1D23".
 */
export function normalizeLicensePlateKey(raw?: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
}

/**
 * Verifica se a placa digitada tem 7 caracteres completos no padrão Brasil
 * (antigo AAA0000 ou Mercosul AAA0A00).
 */
export function isCompleteBrazilLicensePlate(raw?: string): boolean {
  const key = normalizeLicensePlateKey(raw);
  return /^[A-Z]{3}[0-9]{4}$/.test(key) || /^[A-Z]{3}[0-9][A-Z][0-9]{2}$/.test(key);
}

export interface PlateVehicleMatch {
  customer: CustomerItem;
  vehicle: CustomerFleetVehicle;
  normalizedPlate: string;
}

/**
 * Busca exata de cliente + veículo pela placa cadastrada na frota de Clientes.
 */
export function findCustomerVehicleByPlate(
  customers: CustomerItem[],
  rawPlate: string,
  options?: {
    includeInactive?: boolean;
    preferredCustomerId?: string;
  }
): PlateVehicleMatch | null {
  const targetKey = normalizeLicensePlateKey(rawPlate);
  if (targetKey.length < 5) return null;

  const includeInactive = Boolean(options?.includeInactive);
  const preferredId = options?.preferredCustomerId || '';

  const orderedCustomers = [...customers].sort((a, b) => {
    if (preferredId) {
      if (a.id === preferredId && b.id !== preferredId) return -1;
      if (b.id === preferredId && a.id !== preferredId) return 1;
    }
    if (a.active !== b.active) return a.active ? -1 : 1;
    return 0;
  });

  for (const customer of orderedCustomers) {
    if (!includeInactive && customer.active === false) continue;
    for (const vehicle of customer.fleet || []) {
      const vKey = normalizeLicensePlateKey(vehicle.licensePlate);
      if (vKey && vKey === targetKey) {
        return { customer, vehicle, normalizedPlate: vKey };
      }
    }
  }
  return null;
}

/**
 * Busca sugestões de veículos + clientes por placa (ou modelo/código de frota),
 * ordenando primeiro correspondência exata e prefixo de placa.
 */
export function searchCustomerVehiclesByPlate(
  customers: CustomerItem[],
  rawQuery: string,
  options?: {
    customerId?: string;
    includeInactive?: boolean;
    limit?: number;
  }
): PlateVehicleMatch[] {
  const qRaw = String(rawQuery || '').trim().toLowerCase();
  const qPlate = normalizeLicensePlateKey(rawQuery);
  const limit = Math.max(1, options?.limit ?? 8);
  const includeInactive = Boolean(options?.includeInactive);
  const filterCustomerId = options?.customerId || '';

  const scored: Array<{ match: PlateVehicleMatch; score: number }> = [];

  for (const customer of customers) {
    if (!includeInactive && customer.active === false) continue;
    if (filterCustomerId && customer.id !== filterCustomerId) continue;

    for (const vehicle of customer.fleet || []) {
      const vKey = normalizeLicensePlateKey(vehicle.licensePlate);
      if (!qRaw && !qPlate) {
        if (vKey) {
          scored.push({
            match: { customer, vehicle, normalizedPlate: vKey },
            score: 10,
          });
        }
        continue;
      }

      let score = -1;
      if (qPlate && vKey) {
        if (vKey === qPlate) score = 100;
        else if (vKey.startsWith(qPlate)) score = 80;
        else if (vKey.includes(qPlate)) score = 60;
      }

      if (score < 0 && qRaw.length >= 2) {
        const hay = [
          vehicle.model,
          vehicle.fleetCode,
          vehicle.chassis,
          customer.name,
          customer.tradeName,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (hay.includes(qRaw)) {
          score = vKey ? 40 : 20;
        }
      }

      if (score >= 0) {
        scored.push({
          match: { customer, vehicle, normalizedPlate: vKey },
          score,
        });
      }
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.match.customer.name.localeCompare(b.match.customer.name);
  });

  return scored.slice(0, limit).map((s) => s.match);
}

/**
 * Detecta conflito de placa duplicada na mesma frota ou em outro cliente cadastrado.
 */
export function findDuplicatePlateConflict(
  customers: CustomerItem[],
  rawPlate: string,
  options?: {
    currentCustomerId?: string;
    currentFleet?: CustomerFleetVehicle[];
    ignoreVehicleId?: string;
  }
): {
  scope: 'same_customer' | 'other_customer';
  customerName: string;
  vehicle: CustomerFleetVehicle;
} | null {
  const plateKey = normalizeLicensePlateKey(rawPlate);
  if (plateKey.length < 5) return null;

  if (options?.currentFleet) {
    const dupInDraft = options.currentFleet.find(
      (v) =>
        v.id !== options.ignoreVehicleId &&
        normalizeLicensePlateKey(v.licensePlate) === plateKey
    );
    if (dupInDraft) {
      return {
        scope: 'same_customer',
        customerName: 'este cliente',
        vehicle: dupInDraft,
      };
    }
  }

  for (const customer of customers) {
    if (options?.currentCustomerId && customer.id === options.currentCustomerId) {
      continue;
    }
    const found = (customer.fleet || []).find(
      (v) => normalizeLicensePlateKey(v.licensePlate) === plateKey
    );
    if (found) {
      return {
        scope: 'other_customer',
        customerName: customer.name,
        vehicle: found,
      };
    }
  }

  return null;
}

/**
 * Localiza se já existe cliente compatível pelo ID, CPF/CNPJ (prioritário), placa da frota ou nome exato.
 */
export function findMatchingCustomer(
  customers: CustomerItem[],
  criteria: { id?: string; document?: string; name?: string; licensePlate?: string }
): CustomerItem | undefined {
  if (criteria.id) {
    const byId = customers.find((c) => c.id === criteria.id);
    if (byId) return byId;
  }

  const docDigits = onlyDigits(criteria.document || '');
  if (docDigits.length === 11 || docDigits.length === 14) {
    const byDoc = customers.find((c) => onlyDigits(c.document || '') === docDigits);
    if (byDoc) return byDoc;
  }

  if (criteria.licensePlate) {
    const byPlate = findCustomerVehicleByPlate(customers, criteria.licensePlate, {
      includeInactive: true,
    });
    if (byPlate) return byPlate.customer;
  }

  const normName = String(criteria.name || '').trim().toLowerCase();
  if (normName.length >= 3) {
    return customers.find(
      (c) =>
        c.name.trim().toLowerCase() === normName ||
        (c.tradeName || '').trim().toLowerCase() === normName
    );
  }
  return undefined;
}

/**
 * Mescla um veículo/máquina na frota do cliente sem duplicar por placa normalizada, chassi ou modelo igual.
 */
export function mergeVehicleIntoCustomerFleet(
  existingFleet: CustomerFleetVehicle[],
  incoming: {
    model?: string;
    engine?: string;
    year?: string;
    licensePlate?: string;
    chassis?: string;
    fleetCode?: string;
  }
): { fleet: CustomerFleetVehicle[]; added: boolean; updated: boolean } {
  const model = String(incoming.model || '').trim().slice(0, 140);
  if (!model) {
    return { fleet: existingFleet, added: false, updated: false };
  }

  const plate = String(incoming.licensePlate || '').trim().toUpperCase().slice(0, 24);
  const plateKey = normalizeLicensePlateKey(plate);
  const chassis = String(incoming.chassis || '').trim().toUpperCase().slice(0, 60);
  const engine = String(incoming.engine || '').trim().slice(0, 80);
  const year = String(incoming.year || '').trim().slice(0, 20);
  const fleetCode = String(incoming.fleetCode || '').trim().toUpperCase().slice(0, 40);

  const matchIdx = existingFleet.findIndex((v) => {
    const vPlateKey = normalizeLicensePlateKey(v.licensePlate);
    if (plateKey && vPlateKey && vPlateKey === plateKey) return true;
    if (chassis && v.chassis && v.chassis.toUpperCase() === chassis) return true;
    if (
      !plateKey &&
      !chassis &&
      v.model.trim().toLowerCase() === model.toLowerCase() &&
      (v.year || '').trim() === year
    ) {
      return true;
    }
    return false;
  });

  if (matchIdx >= 0) {
    const current = existingFleet[matchIdx];
    const merged: CustomerFleetVehicle = {
      ...current,
      model: model || current.model,
      ...(engine || current.engine ? { engine: engine || current.engine } : {}),
      ...(year || current.year ? { year: year || current.year } : {}),
      ...(plate || current.licensePlate ? { licensePlate: plate || current.licensePlate } : {}),
      ...(chassis || current.chassis ? { chassis: chassis || current.chassis } : {}),
      ...(fleetCode || current.fleetCode ? { fleetCode: fleetCode || current.fleetCode } : {}),
    };
    const next = existingFleet.map((v, i) => (i === matchIdx ? merged : v));
    return { fleet: next, added: false, updated: true };
  }

  if (existingFleet.length >= MAX_CUSTOMER_FLEET_ITEMS) {
    return { fleet: existingFleet, added: false, updated: false };
  }

  const newVehicle: CustomerFleetVehicle = {
    id: generateFleetVehicleId(),
    model,
    ...(engine ? { engine } : {}),
    ...(year ? { year } : {}),
    ...(plate ? { licensePlate: plate } : {}),
    ...(chassis ? { chassis } : {}),
    ...(fleetCode ? { fleetCode } : {}),
  };

  return {
    fleet: [...existingFleet, newVehicle],
    added: true,
    updated: false,
  };
}

// ============================================================================
// FORNECEDORES
// ============================================================================

export function normalizeFirestoreSupplier(
  docId: string,
  raw: Record<string, unknown>
): SupplierItem {
  const nowIso = new Date().toISOString();

  const tradeName =
    typeof raw.tradeName === 'string' ? raw.tradeName.trim().slice(0, 160) : '';
  const document =
    typeof raw.document === 'string' ? raw.document.trim().slice(0, 40) : '';
  const stateRegistration =
    typeof raw.stateRegistration === 'string'
      ? raw.stateRegistration.trim().slice(0, 40)
      : '';
  const phone = typeof raw.phone === 'string' ? raw.phone.trim().slice(0, 40) : '';
  const contactName =
    typeof raw.contactName === 'string' ? raw.contactName.trim().slice(0, 120) : '';
  const email = typeof raw.email === 'string' ? raw.email.trim().slice(0, 200) : '';
  const zipCode =
    typeof raw.zipCode === 'string' ? raw.zipCode.trim().slice(0, 20) : '';
  const address =
    typeof raw.address === 'string' ? raw.address.trim().slice(0, 200) : '';
  const neighborhood =
    typeof raw.neighborhood === 'string'
      ? raw.neighborhood.trim().slice(0, 120)
      : '';
  const cityState =
    typeof raw.cityState === 'string' ? raw.cityState.trim().slice(0, 120) : '';
  const categories =
    typeof raw.categories === 'string' ? raw.categories.trim().slice(0, 240) : '';
  const deliveryLeadTime =
    typeof raw.deliveryLeadTime === 'string'
      ? raw.deliveryLeadTime.trim().slice(0, 120)
      : '';
  const paymentTerms =
    typeof raw.paymentTerms === 'string'
      ? raw.paymentTerms.trim().slice(0, 160)
      : '';
  const notes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 600) : '';

  return {
    id: normalizeRegistrationDocId(String(raw.id || docId), 'FORN'),
    name: String(raw.name || 'Fornecedor').trim().slice(0, 160) || 'Fornecedor',
    ...(tradeName ? { tradeName } : {}),
    ...(document ? { document } : {}),
    ...(stateRegistration ? { stateRegistration } : {}),
    ...(phone ? { phone } : {}),
    ...(contactName ? { contactName } : {}),
    ...(email ? { email } : {}),
    ...(zipCode ? { zipCode } : {}),
    ...(address ? { address } : {}),
    ...(neighborhood ? { neighborhood } : {}),
    ...(cityState ? { cityState } : {}),
    ...(categories ? { categories } : {}),
    ...(deliveryLeadTime ? { deliveryLeadTime } : {}),
    ...(paymentTerms ? { paymentTerms } : {}),
    ...(notes ? { notes } : {}),
    active: typeof raw.active === 'boolean' ? raw.active : true,
    createdAt:
      typeof raw.createdAt === 'string' && raw.createdAt.trim()
        ? raw.createdAt.trim().slice(0, 80)
        : nowIso,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt.trim().slice(0, 80)
        : nowIso,
  };
}

export function toFirestoreSupplierPayload(
  supplier: SupplierItem
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const safeId = normalizeRegistrationDocId(supplier.id, 'FORN');

  const tradeName = supplier.tradeName?.trim().slice(0, 160) || '';
  const document = supplier.document?.trim().slice(0, 40) || '';
  const stateRegistration = supplier.stateRegistration?.trim().slice(0, 40) || '';
  const phone = supplier.phone?.trim().slice(0, 40) || '';
  const contactName = supplier.contactName?.trim().slice(0, 120) || '';
  const email = supplier.email?.trim().slice(0, 200) || '';
  const zipCode = supplier.zipCode?.trim().slice(0, 20) || '';
  const address = supplier.address?.trim().slice(0, 200) || '';
  const neighborhood = supplier.neighborhood?.trim().slice(0, 120) || '';
  const cityState = supplier.cityState?.trim().slice(0, 120) || '';
  const categories = supplier.categories?.trim().slice(0, 240) || '';
  const deliveryLeadTime = supplier.deliveryLeadTime?.trim().slice(0, 120) || '';
  const paymentTerms = supplier.paymentTerms?.trim().slice(0, 160) || '';
  const notes = supplier.notes?.trim().slice(0, 600) || '';

  return {
    id: safeId,
    name: String(supplier.name || '').trim().slice(0, 160),
    ...(tradeName ? { tradeName } : {}),
    ...(document ? { document } : {}),
    ...(stateRegistration ? { stateRegistration } : {}),
    ...(phone ? { phone } : {}),
    ...(contactName ? { contactName } : {}),
    ...(email ? { email } : {}),
    ...(zipCode ? { zipCode } : {}),
    ...(address ? { address } : {}),
    ...(neighborhood ? { neighborhood } : {}),
    ...(cityState ? { cityState } : {}),
    ...(categories ? { categories } : {}),
    ...(deliveryLeadTime ? { deliveryLeadTime } : {}),
    ...(paymentTerms ? { paymentTerms } : {}),
    ...(notes ? { notes } : {}),
    active: Boolean(supplier.active),
    createdAt: (supplier.createdAt || nowIso).slice(0, 80),
    updatedAt: (supplier.updatedAt || nowIso).slice(0, 80),
  };
}

export function validateSupplierDraft(draft: {
  name: string;
  email?: string;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = draft.name.trim();
  const email = (draft.email || '').trim();

  if (!name || name.length < 2) {
    errors.name = 'Informe o nome ou razão social do fornecedor (mínimo 2 caracteres).';
  } else if (name.length > 160) {
    errors.name = 'O nome do fornecedor deve ter no máximo 160 caracteres.';
  }

  if (email && (!email.includes('@') || email.length > 200)) {
    errors.email = 'Informe um e-mail válido ou deixe em branco.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Formata documento e CEP ao criar/atualizar cliente rapidamente a partir de um orçamento.
 */
export function buildCustomerDraftFromQuoteInput(input: {
  existing?: CustomerItem;
  name: string;
  document?: string;
  phone?: string;
  contactName?: string;
  zipCode?: string;
  address?: string;
  neighborhood?: string;
  cityState?: string;
  customerType?: CustomerType;
  vehicle?: {
    model?: string;
    engine?: string;
    year?: string;
    licensePlate?: string;
    chassis?: string;
  };
}): Omit<CustomerItem, 'id' | 'createdAt' | 'updatedAt'> {
  const existing = input.existing;
  const docDigits = onlyDigits(input.document || existing?.document || '');
  const inferredType: CustomerType =
    input.customerType ||
    existing?.customerType ||
    (docDigits.length === 14 ? 'empresa_privada' : 'consumidor_pf');

  const mergedFleet = input.vehicle?.model
    ? mergeVehicleIntoCustomerFleet(existing?.fleet || [], input.vehicle).fleet
    : existing?.fleet || [];

  const formattedDoc = input.document?.trim()
    ? formatCpfCnpjInput(input.document)
    : existing?.document;
  const formattedCep = input.zipCode?.trim()
    ? formatCepInput(input.zipCode)
    : existing?.zipCode;

  return {
    customerType: inferredType,
    name: input.name.trim() || existing?.name || 'Cliente',
    ...(existing?.tradeName ? { tradeName: existing.tradeName } : {}),
    ...(formattedDoc ? { document: formattedDoc } : {}),
    ...(existing?.stateRegistration
      ? { stateRegistration: existing.stateRegistration }
      : inferredType === 'orgao_publico'
      ? { stateRegistration: 'ISENTO' }
      : {}),
    ...(input.phone?.trim() || existing?.phone
      ? { phone: input.phone?.trim() || existing?.phone }
      : {}),
    ...(input.contactName?.trim() || existing?.contactName
      ? { contactName: input.contactName?.trim() || existing?.contactName }
      : {}),
    ...(existing?.email ? { email: existing.email } : {}),
    ...(formattedCep ? { zipCode: formattedCep } : {}),
    ...(input.address?.trim() || existing?.address
      ? { address: input.address?.trim() || existing?.address }
      : {}),
    ...(input.neighborhood?.trim() || existing?.neighborhood
      ? { neighborhood: input.neighborhood?.trim() || existing?.neighborhood }
      : {}),
    ...(input.cityState?.trim() || existing?.cityState
      ? { cityState: input.cityState?.trim() || existing?.cityState }
      : {}),
    fleet: mergedFleet,
    ...(existing?.notes ? { notes: existing.notes } : {}),
    active: existing ? existing.active : true,
  };
}
