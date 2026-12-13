import {
  MIN_LINE_QUANTITY,
  fromCents,
  roundQuantity,
  toCents,
} from './pricingAndWhatsApp';
import { normalizeRegistrationDocId } from './auxiliaryRegistrations';
import type { CustomerItem } from './customerSupplierRegistrations';
import type { Order } from './erpLogic';

export const SERVICE_ORDERS_STORAGE_KEY = 'tem_de_tudo_service_orders_v1';
export const MAX_SERVICE_ORDER_ITEMS = 80;

export type ServiceOrderStatus =
  | 'aberta'
  | 'diagnostico'
  | 'aguardando_aprovacao'
  | 'em_execucao'
  | 'pronta'
  | 'entregue'
  | 'cancelada';

export interface ServiceOrderLine {
  id: string;
  itemType: 'part' | 'service';
  description: string;
  sku?: string;
  catalogProductId?: string;
  serviceId?: string;
  brand?: string;
  quantity: number;
  unitPrice: number;
  unitCost?: number;
}

export interface ServiceOrderRecord {
  id: string;
  osNumber: string; // Ex: OS-0001
  status: ServiceOrderStatus;
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  customerDocument?: string;
  customerContact?: string;
  customerAddress?: string;
  customerNeighborhood?: string;
  customerZipCode?: string;
  cityState?: string;
  vehicleModel: string;
  vehicleEngine?: string;
  vehiclePlate?: string;
  vehicleChassis?: string;
  vehicleYear?: string;
  vehicleMileage?: string;
  mechanicName?: string;
  reportedDefect: string;
  technicalDiagnosis?: string;
  warrantyDays: number;
  entryDate: string; // YYYY-MM-DD
  promisedDate?: string; // YYYY-MM-DD
  completedDate?: string; // YYYY-MM-DD
  items: ServiceOrderLine[];
  discountValue?: number;
  notes?: string;
  linkedOrderId?: string;
  createdAt: string;
  updatedAt: string;
}

export const SERVICE_ORDER_STATUS_ORDER: readonly ServiceOrderStatus[] = [
  'aberta',
  'diagnostico',
  'aguardando_aprovacao',
  'em_execucao',
  'pronta',
  'entregue',
  'cancelada',
];

export const SERVICE_ORDER_STATUS_LABELS: Record<ServiceOrderStatus, string> = {
  aberta: 'Aberta / Recebida',
  diagnostico: 'Em Diagnóstico',
  aguardando_aprovacao: 'Aguardando Aprovação',
  em_execucao: 'Em Execução',
  pronta: 'Pronta p/ Retirada',
  entregue: 'Entregue / Concluída',
  cancelada: 'Cancelada',
};

export function isOpenWorkshopStatus(status: ServiceOrderStatus): boolean {
  return status !== 'entregue' && status !== 'cancelada';
}

export function generateNextOsNumber(
  existingOrders: ServiceOrderRecord[]
): string {
  let maxNum = 0;
  for (const os of existingOrders) {
    const m = String(os.osNumber || '').match(/(\d+)/);
    if (m) {
      const parsed = Number.parseInt(m[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return `OS-${String(maxNum + 1).padStart(4, '0')}`;
}

export interface ServiceOrderFinancials {
  partsSubtotal: number;
  servicesSubtotal: number;
  subtotal: number;
  discountValue: number;
  total: number;
  estimatedCost: number;
  estimatedProfit: number;
}

export function calculateServiceOrderFinancials(
  items: ServiceOrderLine[],
  discountValue = 0
): ServiceOrderFinancials {
  let partsCents = 0;
  let servicesCents = 0;
  let costCents = 0;

  for (const item of items) {
    const rawQty = Number(item.quantity);
    const qty =
      Number.isFinite(rawQty) && rawQty > 0
        ? Math.max(MIN_LINE_QUANTITY, roundQuantity(rawQty, 4))
        : 1;
    const lineCents = Math.round(toCents(item.unitPrice || 0) * qty);
    if (item.itemType === 'service') {
      servicesCents += lineCents;
    } else {
      partsCents += lineCents;
      if (typeof item.unitCost === 'number' && item.unitCost > 0) {
        costCents += Math.round(toCents(item.unitCost) * qty);
      }
    }
  }

  const subtotalCents = partsCents + servicesCents;
  const safeDiscountCents = Math.min(
    subtotalCents,
    Math.max(0, toCents(discountValue || 0))
  );
  const totalCents = subtotalCents - safeDiscountCents;

  return {
    partsSubtotal: fromCents(partsCents),
    servicesSubtotal: fromCents(servicesCents),
    subtotal: fromCents(subtotalCents),
    discountValue: fromCents(safeDiscountCents),
    total: fromCents(totalCents),
    estimatedCost: fromCents(costCents),
    estimatedProfit: fromCents(totalCents - costCents),
  };
}

export function validateServiceOrderDraft(draft: {
  customerName: string;
  vehicleModel: string;
  reportedDefect: string;
  entryDate: string;
  warrantyDays: number | string;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const customer = String(draft.customerName || '').trim();
  if (customer.length < 2) {
    errors.customerName = 'Informe o nome do cliente (mín. 2 caracteres).';
  }
  const vehicle = String(draft.vehicleModel || '').trim();
  if (vehicle.length < 2) {
    errors.vehicleModel = 'Informe o veículo ou máquina atendida.';
  }
  const defect = String(draft.reportedDefect || '').trim();
  if (defect.length < 3) {
    errors.reportedDefect =
      'Descreva o defeito relatado ou serviço solicitado.';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(draft.entryDate || '').trim())) {
    errors.entryDate = 'Informe a data de entrada válida.';
  }
  const wDays = Number(draft.warrantyDays);
  if (!Number.isFinite(wDays) || wDays < 0 || wDays > 730) {
    errors.warrantyDays = 'Garantia deve estar entre 0 e 730 dias.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

function sanitizeLine(raw: ServiceOrderLine, idx: number): ServiceOrderLine {
  return {
    id: String(raw.id || `os-line-${idx + 1}`).slice(0, 64),
    itemType: raw.itemType === 'service' ? 'service' : 'part',
    description: String(raw.description || '').trim().slice(0, 200),
    ...(raw.sku?.trim() ? { sku: raw.sku.trim().slice(0, 64) } : {}),
    ...(raw.catalogProductId?.trim()
      ? { catalogProductId: raw.catalogProductId.trim().slice(0, 128) }
      : {}),
    ...(raw.serviceId?.trim()
      ? { serviceId: raw.serviceId.trim().slice(0, 128) }
      : {}),
    ...(raw.brand?.trim() ? { brand: raw.brand.trim().slice(0, 80) } : {}),
    quantity: Math.min(
      10000,
      Number.isFinite(Number(raw.quantity)) && Number(raw.quantity) > 0
        ? Math.max(MIN_LINE_QUANTITY, roundQuantity(Number(raw.quantity), 4))
        : 1
    ),
    unitPrice: fromCents(Math.max(0, toCents(raw.unitPrice || 0))),
    ...(typeof raw.unitCost === 'number' && raw.unitCost > 0
      ? { unitCost: fromCents(toCents(raw.unitCost)) }
      : {}),
  };
}

export function toFirestoreServiceOrderPayload(
  os: ServiceOrderRecord
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const safeId = normalizeRegistrationDocId(os.id, 'OS');
  const safeStatus: ServiceOrderStatus = SERVICE_ORDER_STATUS_ORDER.includes(
    os.status
  )
    ? os.status
    : 'aberta';
  const safeItems = (os.items || [])
    .filter((it) => String(it.description || '').trim().length > 0)
    .slice(0, MAX_SERVICE_ORDER_ITEMS)
    .map(sanitizeLine);

  return {
    id: safeId,
    osNumber: String(os.osNumber || safeId).trim().slice(0, 40),
    status: safeStatus,
    ...(os.customerId?.trim()
      ? { customerId: os.customerId.trim().slice(0, 128) }
      : {}),
    customerName: String(os.customerName || 'Cliente').trim().slice(0, 160),
    ...(os.customerPhone?.trim()
      ? { customerPhone: os.customerPhone.trim().slice(0, 40) }
      : {}),
    ...(os.customerDocument?.trim()
      ? { customerDocument: os.customerDocument.trim().slice(0, 40) }
      : {}),
    ...(os.customerContact?.trim()
      ? { customerContact: os.customerContact.trim().slice(0, 120) }
      : {}),
    ...(os.customerAddress?.trim()
      ? { customerAddress: os.customerAddress.trim().slice(0, 200) }
      : {}),
    ...(os.customerNeighborhood?.trim()
      ? { customerNeighborhood: os.customerNeighborhood.trim().slice(0, 120) }
      : {}),
    ...(os.customerZipCode?.trim()
      ? { customerZipCode: os.customerZipCode.trim().slice(0, 20) }
      : {}),
    ...(os.cityState?.trim()
      ? { cityState: os.cityState.trim().slice(0, 120) }
      : {}),
    vehicleModel: String(os.vehicleModel || 'Veículo').trim().slice(0, 160),
    ...(os.vehicleEngine?.trim()
      ? { vehicleEngine: os.vehicleEngine.trim().slice(0, 80) }
      : {}),
    ...(os.vehiclePlate?.trim()
      ? { vehiclePlate: os.vehiclePlate.trim().toUpperCase().slice(0, 20) }
      : {}),
    ...(os.vehicleChassis?.trim()
      ? { vehicleChassis: os.vehicleChassis.trim().toUpperCase().slice(0, 60) }
      : {}),
    ...(os.vehicleYear?.trim()
      ? { vehicleYear: os.vehicleYear.trim().slice(0, 20) }
      : {}),
    ...(os.vehicleMileage?.trim()
      ? { vehicleMileage: os.vehicleMileage.trim().slice(0, 40) }
      : {}),
    ...(os.mechanicName?.trim()
      ? { mechanicName: os.mechanicName.trim().slice(0, 120) }
      : {}),
    reportedDefect: String(os.reportedDefect || 'Revisão geral')
      .trim()
      .slice(0, 600),
    ...(os.technicalDiagnosis?.trim()
      ? { technicalDiagnosis: os.technicalDiagnosis.trim().slice(0, 800) }
      : {}),
    warrantyDays: Math.min(730, Math.max(0, Math.floor(Number(os.warrantyDays) || 0))),
    entryDate: /^\d{4}-\d{2}-\d{2}$/.test(os.entryDate)
      ? os.entryDate
      : nowIso.slice(0, 10),
    ...(os.promisedDate && /^\d{4}-\d{2}-\d{2}$/.test(os.promisedDate)
      ? { promisedDate: os.promisedDate }
      : {}),
    ...(os.completedDate && /^\d{4}-\d{2}-\d{2}$/.test(os.completedDate)
      ? { completedDate: os.completedDate }
      : {}),
    items: safeItems,
    ...(typeof os.discountValue === 'number' && os.discountValue > 0
      ? { discountValue: fromCents(toCents(os.discountValue)) }
      : {}),
    ...(os.notes?.trim() ? { notes: os.notes.trim().slice(0, 600) } : {}),
    ...(os.linkedOrderId?.trim()
      ? { linkedOrderId: os.linkedOrderId.trim().slice(0, 128) }
      : {}),
    createdAt: (os.createdAt || nowIso).slice(0, 80),
    updatedAt: (os.updatedAt || nowIso).slice(0, 80),
  };
}

export function normalizeFirestoreServiceOrder(
  docId: string,
  raw: Record<string, unknown>
): ServiceOrderRecord | null {
  const customerName = String(raw.customerName || '').trim();
  const vehicleModel = String(raw.vehicleModel || '').trim();
  if (!customerName || !vehicleModel) return null;
  const nowIso = new Date().toISOString();
  const status = SERVICE_ORDER_STATUS_ORDER.includes(
    raw.status as ServiceOrderStatus
  )
    ? (raw.status as ServiceOrderStatus)
    : 'aberta';
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items: ServiceOrderLine[] = rawItems
    .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
    .map((it, idx) =>
      sanitizeLine(
        {
          id: String(it.id || `os-line-${idx + 1}`),
          itemType: it.itemType === 'service' ? 'service' : 'part',
          description: String(it.description || ''),
          sku: it.sku ? String(it.sku) : undefined,
          catalogProductId: it.catalogProductId
            ? String(it.catalogProductId)
            : undefined,
          serviceId: it.serviceId ? String(it.serviceId) : undefined,
          brand: it.brand ? String(it.brand) : undefined,
          quantity: Number(it.quantity) || 1,
          unitPrice: Number(it.unitPrice) || 0,
          unitCost:
            typeof it.unitCost === 'number' ? it.unitCost : undefined,
        },
        idx
      )
    );

  return {
    id: String(raw.id || docId),
    osNumber: String(raw.osNumber || docId).trim(),
    status,
    ...(raw.customerId ? { customerId: String(raw.customerId).trim() } : {}),
    customerName,
    ...(raw.customerPhone
      ? { customerPhone: String(raw.customerPhone).trim() }
      : {}),
    ...(raw.customerDocument
      ? { customerDocument: String(raw.customerDocument).trim() }
      : {}),
    ...(raw.customerContact
      ? { customerContact: String(raw.customerContact).trim() }
      : {}),
    ...(raw.customerAddress
      ? { customerAddress: String(raw.customerAddress).trim() }
      : {}),
    ...(raw.customerNeighborhood
      ? { customerNeighborhood: String(raw.customerNeighborhood).trim() }
      : {}),
    ...(raw.customerZipCode
      ? { customerZipCode: String(raw.customerZipCode).trim() }
      : {}),
    ...(raw.cityState ? { cityState: String(raw.cityState).trim() } : {}),
    vehicleModel,
    ...(raw.vehicleEngine
      ? { vehicleEngine: String(raw.vehicleEngine).trim() }
      : {}),
    ...(raw.vehiclePlate
      ? { vehiclePlate: String(raw.vehiclePlate).trim() }
      : {}),
    ...(raw.vehicleChassis
      ? { vehicleChassis: String(raw.vehicleChassis).trim() }
      : {}),
    ...(raw.vehicleYear ? { vehicleYear: String(raw.vehicleYear).trim() } : {}),
    ...(raw.vehicleMileage
      ? { vehicleMileage: String(raw.vehicleMileage).trim() }
      : {}),
    ...(raw.mechanicName
      ? { mechanicName: String(raw.mechanicName).trim() }
      : {}),
    reportedDefect: String(raw.reportedDefect || 'Manutenção / Revisão').trim(),
    ...(raw.technicalDiagnosis
      ? { technicalDiagnosis: String(raw.technicalDiagnosis).trim() }
      : {}),
    warrantyDays: Math.max(0, Math.floor(Number(raw.warrantyDays ?? 90) || 0)),
    entryDate: String(raw.entryDate || nowIso.slice(0, 10)),
    ...(raw.promisedDate
      ? { promisedDate: String(raw.promisedDate).trim() }
      : {}),
    ...(raw.completedDate
      ? { completedDate: String(raw.completedDate).trim() }
      : {}),
    items,
    ...(typeof raw.discountValue === 'number' && raw.discountValue > 0
      ? { discountValue: fromCents(toCents(raw.discountValue)) }
      : {}),
    ...(raw.notes ? { notes: String(raw.notes).trim() } : {}),
    ...(raw.linkedOrderId
      ? { linkedOrderId: String(raw.linkedOrderId).trim() }
      : {}),
    createdAt: String(raw.createdAt || nowIso),
    updatedAt: String(raw.updatedAt || nowIso),
  };
}

function normalizeLookupDigits(raw?: string): string {
  return String(raw || '').replace(/\D/g, '');
}

function normalizeLookupText(raw?: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

function normalizePlateKey(raw?: string): string {
  return String(raw || '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
}

/**
 * Enriquece uma Ordem de Serviço (incluindo OS antigas já salvas no banco)
 * preenchendo automaticamente endereço, contato, motor e chassis ausentes
 * a partir do Pedido/Orçamento vinculado ou do Cadastro de Clientes/Frota.
 * Nunca sobrescreve campos que já estejam preenchidos na própria OS.
 */
export function enrichServiceOrderDetails(
  os: ServiceOrderRecord,
  customers: CustomerItem[] = [],
  orders: Order[] = []
): ServiceOrderRecord {
  const osDocDigits = normalizeLookupDigits(os.customerDocument);
  const osCustomerNameKey = normalizeLookupText(os.customerName);
  const osPlateKey = normalizePlateKey(os.vehiclePlate);
  const osModelKey = normalizeLookupText(os.vehicleModel);
  const linkedKey = normalizeLookupText(os.linkedOrderId).replace(/^#/, '');

  // 1. Tenta localizar pedido/orçamento vinculado ou correspondente ao mesmo cliente + placa/veículo
  const matchedOrder =
    orders.find((o) => {
      if (!linkedKey) return false;
      const proto = normalizeLookupText(o.protocol).replace(/^#/, '');
      const id = normalizeLookupText(o.id).replace(/^#/, '');
      const canId = normalizeLookupText(o.canonicalId).replace(/^#/, '');
      return proto === linkedKey || id === linkedKey || canId === linkedKey;
    }) ||
    orders.find((o) => {
      const sameCustomer =
        (osDocDigits.length >= 11 &&
          normalizeLookupDigits(o.customerDocument) === osDocDigits) ||
        (osCustomerNameKey.length >= 3 &&
          normalizeLookupText(o.customerName) === osCustomerNameKey);
      if (!sameCustomer) return false;
      if (osPlateKey) {
        const orderPlate = normalizePlateKey(o.licensePlate);
        if (orderPlate && orderPlate === osPlateKey) return true;
        if (normalizePlateKey(o.vehicleInfo).includes(osPlateKey)) return true;
      }
      if (osModelKey && normalizeLookupText(o.vehicleModel || o.vehicleInfo).includes(osModelKey)) {
        return true;
      }
      return false;
    }) ||
    orders.find((o) => {
      return (
        (osDocDigits.length >= 11 &&
          normalizeLookupDigits(o.customerDocument) === osDocDigits) ||
        (osCustomerNameKey.length >= 3 &&
          normalizeLookupText(o.customerName) === osCustomerNameKey)
      );
    });

  // 2. Tenta localizar cliente cadastrado (por ID, CPF/CNPJ ou nome exato)
  const matchedCustomer =
    (os.customerId ? customers.find((c) => c.id === os.customerId) : undefined) ||
    (osDocDigits.length >= 11
      ? customers.find((c) => normalizeLookupDigits(c.document) === osDocDigits)
      : undefined) ||
    (osCustomerNameKey.length >= 3
      ? customers.find((c) => normalizeLookupText(c.name) === osCustomerNameKey)
      : undefined);

  // 3. Tenta localizar o veículo na frota do cliente cadastrado
  const matchedFleetVehicle = matchedCustomer?.fleet?.find((v) => {
    if (osPlateKey && normalizePlateKey(v.licensePlate) === osPlateKey) {
      return true;
    }
    if (osModelKey && normalizeLookupText(v.model) === osModelKey) {
      return true;
    }
    return false;
  }) || matchedCustomer?.fleet?.[0];

  return {
    ...os,
    customerPhone:
      os.customerPhone?.trim() ||
      matchedOrder?.customerPhone?.trim() ||
      matchedCustomer?.phone?.trim() ||
      undefined,
    customerDocument:
      os.customerDocument?.trim() ||
      matchedOrder?.customerDocument?.trim() ||
      matchedCustomer?.document?.trim() ||
      undefined,
    customerContact:
      os.customerContact?.trim() ||
      matchedOrder?.customerContact?.trim() ||
      matchedCustomer?.contactName?.trim() ||
      undefined,
    customerAddress:
      os.customerAddress?.trim() ||
      matchedOrder?.customerAddress?.trim() ||
      matchedCustomer?.address?.trim() ||
      undefined,
    customerNeighborhood:
      os.customerNeighborhood?.trim() ||
      matchedOrder?.customerNeighborhood?.trim() ||
      matchedCustomer?.neighborhood?.trim() ||
      undefined,
    customerZipCode:
      os.customerZipCode?.trim() ||
      matchedOrder?.customerZipCode?.trim() ||
      matchedCustomer?.zipCode?.trim() ||
      undefined,
    cityState:
      os.cityState?.trim() ||
      matchedOrder?.cityState?.trim() ||
      matchedCustomer?.cityState?.trim() ||
      undefined,
    vehicleEngine:
      os.vehicleEngine?.trim() ||
      matchedOrder?.vehicleEngine?.trim() ||
      matchedFleetVehicle?.engine?.trim() ||
      undefined,
    vehicleChassis:
      os.vehicleChassis?.trim() ||
      matchedOrder?.chassis?.trim() ||
      matchedFleetVehicle?.chassis?.trim() ||
      undefined,
    vehiclePlate:
      os.vehiclePlate?.trim() ||
      matchedOrder?.licensePlate?.trim() ||
      matchedFleetVehicle?.licensePlate?.trim() ||
      undefined,
    vehicleYear:
      os.vehicleYear?.trim() ||
      matchedOrder?.vehicleYear?.trim() ||
      matchedFleetVehicle?.year?.trim() ||
      undefined,
  };
}

