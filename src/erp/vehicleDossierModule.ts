/**
 * Motor puro do Prontuário Histórico do Veículo por Placa & Alertas de Revisão Preventiva:
 * - Consolida histórico completo por placa (OS da oficina + Orçamentos/Pedidos de venda)
 * - Calcula garantias ativas/vencidas automaticamente a partir das OS concluídas
 * - Rastreia evolução de quilometragem (KM) e histórico consolidado de peças/serviços aplicados
 * - Gerencia lembretes de revisão preventiva por data e/ou quilometragem com mensagem pronta de WhatsApp
 */

import {
  formatCurrencyBRL,
  formatQuantityBr,
  parseSolicitacaoItems,
  type Order,
} from './erpLogic';
import {
  normalizeLicensePlateKey,
  type CustomerItem,
  type CustomerType,
} from './customerSupplierRegistrations';
import {
  SERVICE_ORDER_STATUS_LABELS,
  calculateServiceOrderFinancials,
  type ServiceOrderRecord,
} from './serviceOrderModule';
import {
  formatIsoDateBr,
  getOrderEffectiveFinalTotal,
  getTodayIsoDate,
} from './financialModule';
import { onlyDigits } from './fiscalConfigService';
import { fromCents, roundQuantity, toCents } from './pricingAndWhatsApp';

export const VEHICLE_REVISIONS_STORAGE_KEY = 'tem_de_tudo_vehicle_revisions_v1';

export type VehicleRevisionStatus =
  | 'vencida'
  | 'proxima'
  | 'agendada'
  | 'sem_agendamento';

export interface VehicleRevisionReminder {
  plateKey: string;
  nextRevisionDate?: string; // YYYY-MM-DD
  nextRevisionKm?: number;
  serviceSummary: string;
  notes?: string;
  updatedAt: string;
}

export interface VehicleTimelineItemLine {
  itemType: 'part' | 'service';
  sku?: string;
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface VehicleTimelineEvent {
  id: string;
  eventType: 'os' | 'order';
  dateIso: string;
  referenceCode: string; // OS-0001 ou PED-001
  status: string;
  statusLabel: string;
  responsibleName?: string; // mecânico ou vendedor
  mileageRaw?: string;
  mileageNumber?: number | null;
  reportedDefect?: string;
  technicalDiagnosis?: string;
  items: VehicleTimelineItemLine[];
  totalValue: number;
  isConcluded: boolean;
  warrantyDays?: number;
  warrantyExpiresIso?: string;
  warrantyActive?: boolean;
  warrantyDaysRemaining?: number;
  linkedOrderId?: string;
  linkedToOsNumber?: string;
}

export interface VehicleActiveWarranty {
  osId: string;
  osNumber: string;
  referenceDateIso: string;
  expiresDateIso: string;
  daysRemaining: number;
  warrantyDays: number;
  summary: string;
}

export interface VehiclePartHistoryRow {
  key: string;
  itemType: 'part' | 'service';
  sku?: string;
  name: string;
  occurrences: number;
  totalQty: number;
  lastDateIso: string;
  lastUnitPrice: number;
  lastReferenceCode: string;
}

export interface VehicleMileagePoint {
  dateIso: string;
  mileage: number;
  osNumber: string;
}

export interface VehicleDossierSummary {
  plateKey: string;
  plateDisplay: string;
  vehicleModel: string;
  vehicleEngine?: string;
  vehicleYear?: string;
  vehicleChassis?: string;
  fleetCode?: string;
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  customerDocument?: string;
  customerCityState?: string;
  customerType?: CustomerType;
  events: VehicleTimelineEvent[];
  osCount: number;
  ordersCount: number;
  totalVisits: number;
  totalSpent: number;
  lastVisitDateIso?: string;
  lastMileage: number | null;
  mileageHistory: VehicleMileagePoint[];
  activeWarranties: VehicleActiveWarranty[];
  expiredWarrantiesCount: number;
  partsHistory: VehiclePartHistoryRow[];
  revisionReminder?: VehicleRevisionReminder;
  suggestedNextRevisionDate?: string;
  suggestedNextRevisionKm?: number;
  revisionStatus: VehicleRevisionStatus;
  revisionDaysDelta: number | null;
  revisionKmRemaining: number | null;
  whatsappReminderMessage: string;
  whatsappReminderUrl: string | null;
}

export interface VehicleDossierMetrics {
  totalVehicles: number;
  vehiclesWithHistory: number;
  revisionsOverdueCount: number;
  revisionsDueSoonCount: number;
  activeWarrantyVehiclesCount: number;
  totalFleetRevenue: number;
}

function formatLocalIsoDate(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days);
  return formatLocalIsoDate(dt);
}

export function diffDaysIso(fromIso: string, toIso: string): number | null {
  const m1 = String(fromIso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const m2 = String(toIso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m1 || !m2) return null;
  const t1 = Date.UTC(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3]));
  const t2 = Date.UTC(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]));
  return Math.round((t2 - t1) / 86_400_000);
}

/**
 * Extrai quilometragem numérica de textos como "124.500 km", "85000", "42,300 KM".
 */
export function parseMileageNumber(raw?: string): number | null {
  const cleaned = String(raw || '')
    .trim()
    .replace(/km/gi, '')
    .replace(/[.\s,]/g, '');
  const m = cleaned.match(/\d+/);
  if (!m) return null;
  const num = Number.parseInt(m[0], 10);
  if (!Number.isFinite(num) || num <= 0 || num > 9_999_999) return null;
  return num;
}

export function formatMileageKm(km: number | null | undefined): string {
  if (typeof km !== 'number' || !Number.isFinite(km) || km <= 0) return '—';
  return `${km.toLocaleString('pt-BR')} km`;
}

function normalizePhoneDigitsForBrazilWa(raw?: string): string | null {
  const digits = onlyDigits(raw);
  if (digits.length < 10 || digits.length > 13) return null;
  if (digits.startsWith('55') && digits.length >= 12) return digits;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return null;
}

function extractOrderIsoDate(order: Order): string {
  if (typeof order.createdAtMs === 'number' && order.createdAtMs > 0) {
    return formatLocalIsoDate(new Date(order.createdAtMs));
  }
  const br = String(order.createdAt || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const iso = String(order.updatedAt || '').match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  return getTodayIsoDate();
}

function formatPlatePretty(rawPlate: string, plateKey: string): string {
  const clean = String(rawPlate || '').trim().toUpperCase();
  if (clean && normalizeLicensePlateKey(clean) === plateKey) {
    return clean;
  }
  if (/^[A-Z]{3}[0-9]{4}$/.test(plateKey)) {
    return `${plateKey.slice(0, 3)}-${plateKey.slice(3)}`;
  }
  return plateKey;
}

export function loadVehicleRevisionReminders(): Record<
  string,
  VehicleRevisionReminder
> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(VEHICLE_REVISIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, VehicleRevisionReminder> = {};
    for (const [key, val] of Object.entries(parsed || {})) {
      if (!val || typeof val !== 'object') continue;
      const obj = val as Record<string, unknown>;
      const plateKey = normalizeLicensePlateKey(String(obj.plateKey || key));
      if (!plateKey) continue;
      const nextDate =
        typeof obj.nextRevisionDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(obj.nextRevisionDate)
          ? obj.nextRevisionDate
          : undefined;
      const nextKm =
        typeof obj.nextRevisionKm === 'number' &&
        Number.isFinite(obj.nextRevisionKm) &&
        obj.nextRevisionKm > 0
          ? Math.round(obj.nextRevisionKm)
          : undefined;
      out[plateKey] = {
        plateKey,
        ...(nextDate ? { nextRevisionDate: nextDate } : {}),
        ...(nextKm ? { nextRevisionKm: nextKm } : {}),
        serviceSummary:
          typeof obj.serviceSummary === 'string' && obj.serviceSummary.trim()
            ? obj.serviceSummary.trim().slice(0, 200)
            : 'Revisão preventiva periódica',
        ...(typeof obj.notes === 'string' && obj.notes.trim()
          ? { notes: obj.notes.trim().slice(0, 400) }
          : {}),
        updatedAt:
          typeof obj.updatedAt === 'string'
            ? obj.updatedAt
            : new Date().toISOString(),
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveVehicleRevisionRemindersMap(
  map: Record<string, VehicleRevisionReminder>
): Record<string, VehicleRevisionReminder> {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(
        VEHICLE_REVISIONS_STORAGE_KEY,
        JSON.stringify(map)
      );
    } catch {
      // ignora erro de quota
    }
  }
  return map;
}

export function upsertVehicleRevisionReminder(
  currentMap: Record<string, VehicleRevisionReminder>,
  input: {
    plateKey: string;
    nextRevisionDate?: string;
    nextRevisionKm?: number;
    serviceSummary: string;
    notes?: string;
  }
): Record<string, VehicleRevisionReminder> {
  const plateKey = normalizeLicensePlateKey(input.plateKey);
  if (!plateKey) return currentMap;
  const nextDate =
    input.nextRevisionDate && /^\d{4}-\d{2}-\d{2}$/.test(input.nextRevisionDate)
      ? input.nextRevisionDate
      : undefined;
  const nextKm =
    typeof input.nextRevisionKm === 'number' &&
    Number.isFinite(input.nextRevisionKm) &&
    input.nextRevisionKm > 0
      ? Math.round(input.nextRevisionKm)
      : undefined;

  const updated: Record<string, VehicleRevisionReminder> = {
    ...currentMap,
    [plateKey]: {
      plateKey,
      ...(nextDate ? { nextRevisionDate: nextDate } : {}),
      ...(nextKm ? { nextRevisionKm: nextKm } : {}),
      serviceSummary:
        input.serviceSummary.trim().slice(0, 200) ||
        'Revisão preventiva periódica',
      ...(input.notes?.trim() ? { notes: input.notes.trim().slice(0, 400) } : {}),
      updatedAt: new Date().toISOString(),
    },
  };
  return saveVehicleRevisionRemindersMap(updated);
}

export function removeVehicleRevisionReminder(
  currentMap: Record<string, VehicleRevisionReminder>,
  plateKey: string
): Record<string, VehicleRevisionReminder> {
  const key = normalizeLicensePlateKey(plateKey);
  if (!key || !currentMap[key]) return currentMap;
  const next = { ...currentMap };
  delete next[key];
  return saveVehicleRevisionRemindersMap(next);
}

export function buildVehicleRevisionWhatsAppMessage(params: {
  customerName: string;
  vehicleModel: string;
  plateDisplay: string;
  revisionStatus: VehicleRevisionStatus;
  nextRevisionDate?: string;
  nextRevisionKm?: number;
  serviceSummary?: string;
  activeWarranty?: VehicleActiveWarranty;
  lastVisitDateIso?: string;
  companyName?: string;
}): string {
  const company =
    params.companyName?.trim() || 'Tem de Tudo Auto Peças e Serviços';
  const greeting = `Olá, *${params.customerName}*! Tudo bem? Aqui é da *${company}*.`;
  const vehicleRef = `*${params.vehicleModel}* (Placa *${params.plateDisplay}*)`;

  const details: string[] = [];
  if (params.revisionStatus === 'vencida') {
    details.push(
      `Passando para lembrar que a revisão preventiva do veículo ${vehicleRef} já passou da data/km previsto.`
    );
  } else if (params.revisionStatus === 'proxima') {
    details.push(
      `Passando para avisar que está chegando o momento da revisão preventiva do veículo ${vehicleRef}.`
    );
  } else if (params.nextRevisionDate || params.nextRevisionKm) {
    details.push(
      `Acompanhando o plano de manutenção preventiva do veículo ${vehicleRef}:`
    );
  } else if (params.activeWarranty) {
    details.push(
      `Passando para conferir se está tudo 100% com o veículo ${vehicleRef} após a OS *${params.activeWarranty.osNumber}* (garantia válida até ${formatIsoDateBr(params.activeWarranty.expiresDateIso)}).`
    );
  } else {
    details.push(
      `Passando para saber se está tudo certo com o veículo ${vehicleRef}${
        params.lastVisitDateIso
          ? ` desde o último atendimento em ${formatIsoDateBr(params.lastVisitDateIso)}`
          : ''
      }.`
    );
  }

  if (params.serviceSummary) {
    details.push(`• *Serviço previsto:* ${params.serviceSummary}`);
  }
  if (params.nextRevisionDate) {
    details.push(`• *Data prevista:* ${formatIsoDateBr(params.nextRevisionDate)}`);
  }
  if (params.nextRevisionKm) {
    details.push(`• *Quilometragem prevista:* ${formatMileageKm(params.nextRevisionKm)}`);
  }

  details.push(
    `Se quiser, já podemos deixar agendado ou preparar um orçamento sem compromisso. É só responder por aqui!`
  );

  return [greeting, '', ...details].join('\n');
}

/**
 * Constrói prontuários completos de todos os veículos rastreados por placa
 * combinando Cadastro de Clientes (Frota), Ordens de Serviço e Orçamentos/Pedidos.
 */
export function buildVehicleDossiers(params: {
  customers: CustomerItem[];
  serviceOrders: ServiceOrderRecord[];
  orders: Order[];
  revisionReminders?: Record<string, VehicleRevisionReminder>;
  todayIso?: string;
  companyName?: string;
}): {
  dossiers: VehicleDossierSummary[];
  metrics: VehicleDossierMetrics;
} {
  const todayIso = params.todayIso || getTodayIsoDate();
  const reminders = params.revisionReminders || {};

  interface MutableBucket {
    plateKey: string;
    plateDisplay: string;
    vehicleModel: string;
    vehicleEngine?: string;
    vehicleYear?: string;
    vehicleChassis?: string;
    fleetCode?: string;
    customerId?: string;
    customerName: string;
    customerPhone?: string;
    customerDocument?: string;
    customerCityState?: string;
    customerType?: CustomerType;
    events: VehicleTimelineEvent[];
    osCount: number;
    ordersCount: number;
    linkedOrderIdsFromOs: Set<string>;
    linkedOsByOrderId: Map<string, string>;
    mileagePoints: VehicleMileagePoint[];
    activeWarranties: VehicleActiveWarranty[];
    expiredWarrantiesCount: number;
  }

  const buckets = new Map<string, MutableBucket>();

  const ensureBucket = (
    rawPlate: string,
    seed: {
      vehicleModel?: string;
      vehicleEngine?: string;
      vehicleYear?: string;
      vehicleChassis?: string;
      fleetCode?: string;
      customerId?: string;
      customerName?: string;
      customerPhone?: string;
      customerDocument?: string;
      customerCityState?: string;
      customerType?: CustomerType;
    }
  ): MutableBucket | null => {
    const plateKey = normalizeLicensePlateKey(rawPlate);
    if (plateKey.length < 5) return null;

    let b = buckets.get(plateKey);
    if (!b) {
      b = {
        plateKey,
        plateDisplay: formatPlatePretty(rawPlate, plateKey),
        vehicleModel: seed.vehicleModel?.trim() || 'Veículo sem modelo',
        vehicleEngine: seed.vehicleEngine?.trim() || undefined,
        vehicleYear: seed.vehicleYear?.trim() || undefined,
        vehicleChassis: seed.vehicleChassis?.trim() || undefined,
        fleetCode: seed.fleetCode?.trim() || undefined,
        customerId: seed.customerId,
        customerName: seed.customerName?.trim() || 'Cliente não vinculado',
        customerPhone: seed.customerPhone?.trim() || undefined,
        customerDocument: seed.customerDocument?.trim() || undefined,
        customerCityState: seed.customerCityState?.trim() || undefined,
        customerType: seed.customerType,
        events: [],
        osCount: 0,
        ordersCount: 0,
        linkedOrderIdsFromOs: new Set<string>(),
        linkedOsByOrderId: new Map<string, string>(),
        mileagePoints: [],
        activeWarranties: [],
        expiredWarrantiesCount: 0,
      };
      buckets.set(plateKey, b);
    } else {
      if (
        (b.vehicleModel === 'Veículo sem modelo' || !b.vehicleModel) &&
        seed.vehicleModel?.trim()
      ) {
        b.vehicleModel = seed.vehicleModel.trim();
      }
      if (!b.vehicleEngine && seed.vehicleEngine?.trim()) {
        b.vehicleEngine = seed.vehicleEngine.trim();
      }
      if (!b.vehicleYear && seed.vehicleYear?.trim()) {
        b.vehicleYear = seed.vehicleYear.trim();
      }
      if (!b.vehicleChassis && seed.vehicleChassis?.trim()) {
        b.vehicleChassis = seed.vehicleChassis.trim();
      }
      if (!b.fleetCode && seed.fleetCode?.trim()) {
        b.fleetCode = seed.fleetCode.trim();
      }
      if (!b.customerId && seed.customerId) b.customerId = seed.customerId;
      if (
        (b.customerName === 'Cliente não vinculado' || !b.customerName) &&
        seed.customerName?.trim()
      ) {
        b.customerName = seed.customerName.trim();
      }
      if (!b.customerPhone && seed.customerPhone?.trim()) {
        b.customerPhone = seed.customerPhone.trim();
      }
      if (!b.customerDocument && seed.customerDocument?.trim()) {
        b.customerDocument = seed.customerDocument.trim();
      }
      if (!b.customerCityState && seed.customerCityState?.trim()) {
        b.customerCityState = seed.customerCityState.trim();
      }
      if (!b.customerType && seed.customerType) {
        b.customerType = seed.customerType;
      }
    }
    return b;
  };

  // 1) Base oficial: frota cadastrada nos Clientes
  for (const customer of params.customers) {
    for (const veh of customer.fleet || []) {
      if (!veh.licensePlate) continue;
      ensureBucket(veh.licensePlate, {
        vehicleModel: veh.model,
        vehicleEngine: veh.engine,
        vehicleYear: veh.year,
        vehicleChassis: veh.chassis,
        fleetCode: veh.fleetCode,
        customerId: customer.id,
        customerName: customer.name,
        customerPhone: customer.phone,
        customerDocument: customer.document,
        customerCityState: customer.cityState,
        customerType: customer.customerType,
      });
    }
  }

  // 2) Ordens de Serviço (Oficina)
  for (const os of params.serviceOrders) {
    if (!os.vehiclePlate) continue;
    const b = ensureBucket(os.vehiclePlate, {
      vehicleModel: os.vehicleModel,
      vehicleEngine: os.vehicleEngine,
      vehicleYear: os.vehicleYear,
      vehicleChassis: os.vehicleChassis,
      customerId: os.customerId,
      customerName: os.customerName,
      customerPhone: os.customerPhone,
      customerDocument: os.customerDocument,
      customerCityState: os.cityState,
    });
    if (!b) continue;

    const fin = calculateServiceOrderFinancials(
      os.items || [],
      os.discountValue || 0
    );
    const isConcluded = os.status === 'pronta' || os.status === 'entregue';
    const refDate =
      (isConcluded && os.completedDate) || os.entryDate || getTodayIsoDate();
    const mileageNum = parseMileageNumber(os.vehicleMileage);
    if (mileageNum) {
      b.mileagePoints.push({
        dateIso: refDate,
        mileage: mileageNum,
        osNumber: os.osNumber,
      });
    }

    let warrantyExpiresIso: string | undefined;
    let warrantyActive = false;
    let warrantyDaysRemaining: number | undefined;
    if (isConcluded && os.warrantyDays > 0) {
      warrantyExpiresIso = addDaysToIsoDate(refDate, os.warrantyDays);
      const delta = diffDaysIso(todayIso, warrantyExpiresIso);
      if (delta !== null) {
        warrantyDaysRemaining = delta;
        if (delta >= 0) {
          warrantyActive = true;
          b.activeWarranties.push({
            osId: os.id,
            osNumber: os.osNumber,
            referenceDateIso: refDate,
            expiresDateIso: warrantyExpiresIso,
            daysRemaining: delta,
            warrantyDays: os.warrantyDays,
            summary: os.technicalDiagnosis || os.reportedDefect,
          });
        } else {
          b.expiredWarrantiesCount += 1;
        }
      }
    }

    if (os.linkedOrderId) {
      b.linkedOrderIdsFromOs.add(os.linkedOrderId);
      b.linkedOsByOrderId.set(os.linkedOrderId, os.osNumber);
    }

    const items: VehicleTimelineItemLine[] = (os.items || []).map((it) => {
      const qty = Math.max(0, Number(it.quantity) || 0);
      const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
      return {
        itemType: it.itemType,
        sku: it.sku,
        name: it.description,
        quantity: qty,
        unitPrice,
        subtotal: fromCents(Math.round(toCents(unitPrice) * qty)),
      };
    });

    b.osCount += 1;
    b.events.push({
      id: `os-${os.id}`,
      eventType: 'os',
      dateIso: refDate,
      referenceCode: os.osNumber,
      status: os.status,
      statusLabel: SERVICE_ORDER_STATUS_LABELS[os.status] || os.status,
      responsibleName: os.mechanicName,
      mileageRaw: os.vehicleMileage,
      mileageNumber: mileageNum,
      reportedDefect: os.reportedDefect,
      technicalDiagnosis: os.technicalDiagnosis,
      items,
      totalValue: fin.total,
      isConcluded,
      warrantyDays: os.warrantyDays,
      warrantyExpiresIso,
      warrantyActive,
      warrantyDaysRemaining,
      linkedOrderId: os.linkedOrderId,
    });
  }

  // 3) Orçamentos e Pedidos de Venda
  for (const order of params.orders) {
    if (order.isSimulation) continue;
    if (!order.licensePlate) continue;
    const b = ensureBucket(order.licensePlate, {
      vehicleModel: order.vehicleModel || order.vehicleInfo,
      vehicleEngine: order.vehicleEngine,
      vehicleYear: order.vehicleYear,
      vehicleChassis: order.chassis,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      customerDocument: order.customerDocument,
      customerCityState: order.cityState,
    });
    if (!b) continue;

    const orderDate = extractOrderIsoDate(order);
    const isConcluded =
      order.canonicalStatus === 'venda_concluida' ||
      order.status === 'Venda Concluída';
    const orderKey = order.canonicalId || order.id;
    const linkedOsNumber =
      b.linkedOsByOrderId.get(orderKey) || b.linkedOsByOrderId.get(order.id);

    const parsedItems =
      order.items.length === 1 && order.items[0].name.includes('|')
        ? parseSolicitacaoItems(
            order.items[0].name,
            undefined,
            order.items[0].unitPrice ?? 0
          )
        : order.items;

    const items: VehicleTimelineItemLine[] = parsedItems.map((it) => {
      const qty = Math.max(0, Number(it.quantity) || 0);
      const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
      return {
        itemType: it.itemType === 'service' ? 'service' : 'part',
        sku: it.catalogSku || it.sku,
        name: it.name,
        quantity: qty,
        unitPrice,
        subtotal: fromCents(Math.round(toCents(unitPrice) * qty)),
      };
    });

    const totalValue = getOrderEffectiveFinalTotal(order);
    b.ordersCount += 1;
    b.events.push({
      id: `order-${orderKey}`,
      eventType: 'order',
      dateIso: orderDate,
      referenceCode: order.protocol || order.id,
      status: order.canonicalStatus || order.status,
      statusLabel: order.status,
      responsibleName: order.sellerName,
      items,
      totalValue,
      isConcluded,
      linkedToOsNumber: linkedOsNumber,
    });
  }

  // 4) Consolida cada veículo
  const dossiers: VehicleDossierSummary[] = [];
  let vehiclesWithHistory = 0;
  let revisionsOverdueCount = 0;
  let revisionsDueSoonCount = 0;
  let activeWarrantyVehiclesCount = 0;
  let totalFleetRevenueCents = 0;

  for (const b of buckets.values()) {
    b.events.sort((a, z) => {
      if (a.dateIso !== z.dateIso) return z.dateIso.localeCompare(a.dateIso);
      return a.eventType === 'os' ? -1 : 1;
    });

    b.mileagePoints.sort((a, z) => z.dateIso.localeCompare(a.dateIso));
    b.activeWarranties.sort((a, z) => a.daysRemaining - z.daysRemaining);

    const lastMileage =
      b.mileagePoints.length > 0
        ? Math.max(...b.mileagePoints.map((m) => m.mileage))
        : null;

    // Faturamento real sem duplicar pedido já vinculado à OS
    let spentCents = 0;
    const partsMap = new Map<string, VehiclePartHistoryRow>();

    for (const ev of b.events) {
      const isDuplicateLinkedOrder =
        ev.eventType === 'order' && Boolean(ev.linkedToOsNumber);
      if (ev.isConcluded && !isDuplicateLinkedOrder) {
        spentCents += toCents(ev.totalValue);
      }

      if (!isDuplicateLinkedOrder && ev.status !== 'cancelada' && ev.status !== 'cancelado') {
        for (const line of ev.items) {
          const cleanName = line.name.trim();
          if (!cleanName) continue;
          const pKey = `${line.itemType}:${(line.sku || cleanName).toUpperCase()}`;
          const prev = partsMap.get(pKey);
          if (!prev) {
            partsMap.set(pKey, {
              key: pKey,
              itemType: line.itemType,
              sku: line.sku,
              name: cleanName,
              occurrences: 1,
              totalQty: roundQuantity(line.quantity, 4),
              lastDateIso: ev.dateIso,
              lastUnitPrice: line.unitPrice,
              lastReferenceCode: ev.referenceCode,
            });
          } else {
            const isNewer = ev.dateIso >= prev.lastDateIso;
            partsMap.set(pKey, {
              ...prev,
              occurrences: prev.occurrences + 1,
              totalQty: roundQuantity(prev.totalQty + line.quantity, 4),
              lastDateIso: isNewer ? ev.dateIso : prev.lastDateIso,
              lastUnitPrice: isNewer ? line.unitPrice : prev.lastUnitPrice,
              lastReferenceCode: isNewer
                ? ev.referenceCode
                : prev.lastReferenceCode,
            });
          }
        }
      }
    }

    const partsHistory = Array.from(partsMap.values()).sort((a, z) =>
      z.lastDateIso.localeCompare(a.lastDateIso)
    );

    const lastVisitDateIso = b.events[0]?.dateIso;
    const lastConcludedOs = b.events.find(
      (ev) => ev.eventType === 'os' && ev.isConcluded
    );
    const revisionReminder = reminders[b.plateKey];

    // Sugestão inteligente caso não haja lembrete manual (+6 meses / +10.000 km da última OS concluída)
    const suggestedNextRevisionDate =
      !revisionReminder?.nextRevisionDate && lastConcludedOs
        ? addDaysToIsoDate(lastConcludedOs.dateIso, 180)
        : undefined;
    const suggestedNextRevisionKm =
      !revisionReminder?.nextRevisionKm && lastMileage
        ? lastMileage + 10_000
        : undefined;

    const effectiveDate = revisionReminder?.nextRevisionDate;
    const effectiveKm = revisionReminder?.nextRevisionKm;
    const revisionDaysDelta = effectiveDate
      ? diffDaysIso(todayIso, effectiveDate)
      : null;
    const revisionKmRemaining =
      effectiveKm && lastMileage !== null ? effectiveKm - lastMileage : null;

    let revisionStatus: VehicleRevisionStatus = 'sem_agendamento';
    if (effectiveDate || effectiveKm) {
      const isDateOverdue = revisionDaysDelta !== null && revisionDaysDelta < 0;
      const isKmOverdue = revisionKmRemaining !== null && revisionKmRemaining <= 0;
      const isDateSoon =
        revisionDaysDelta !== null &&
        revisionDaysDelta >= 0 &&
        revisionDaysDelta <= 30;
      const isKmSoon =
        revisionKmRemaining !== null &&
        revisionKmRemaining > 0 &&
        revisionKmRemaining <= 1000;

      if (isDateOverdue || isKmOverdue) {
        revisionStatus = 'vencida';
        revisionsOverdueCount += 1;
      } else if (isDateSoon || isKmSoon) {
        revisionStatus = 'proxima';
        revisionsDueSoonCount += 1;
      } else {
        revisionStatus = 'agendada';
      }
    }

    const totalVisits = b.events.length;
    if (totalVisits > 0) vehiclesWithHistory += 1;
    if (b.activeWarranties.length > 0) activeWarrantyVehiclesCount += 1;
    totalFleetRevenueCents += spentCents;

    const whatsappReminderMessage = buildVehicleRevisionWhatsAppMessage({
      customerName: b.customerName,
      vehicleModel: b.vehicleModel,
      plateDisplay: b.plateDisplay,
      revisionStatus,
      nextRevisionDate: effectiveDate || suggestedNextRevisionDate,
      nextRevisionKm: effectiveKm || suggestedNextRevisionKm,
      serviceSummary: revisionReminder?.serviceSummary,
      activeWarranty: b.activeWarranties[0],
      lastVisitDateIso,
      companyName: params.companyName,
    });
    const waDigits = normalizePhoneDigitsForBrazilWa(b.customerPhone);
    const whatsappReminderUrl = waDigits
      ? `https://wa.me/${waDigits}?text=${encodeURIComponent(whatsappReminderMessage)}`
      : null;

    dossiers.push({
      plateKey: b.plateKey,
      plateDisplay: b.plateDisplay,
      vehicleModel: b.vehicleModel,
      vehicleEngine: b.vehicleEngine,
      vehicleYear: b.vehicleYear,
      vehicleChassis: b.vehicleChassis,
      fleetCode: b.fleetCode,
      customerId: b.customerId,
      customerName: b.customerName,
      customerPhone: b.customerPhone,
      customerDocument: b.customerDocument,
      customerCityState: b.customerCityState,
      customerType: b.customerType,
      events: b.events,
      osCount: b.osCount,
      ordersCount: b.ordersCount,
      totalVisits,
      totalSpent: fromCents(spentCents),
      lastVisitDateIso,
      lastMileage,
      mileageHistory: b.mileagePoints,
      activeWarranties: b.activeWarranties,
      expiredWarrantiesCount: b.expiredWarrantiesCount,
      partsHistory,
      revisionReminder,
      suggestedNextRevisionDate,
      suggestedNextRevisionKm,
      revisionStatus,
      revisionDaysDelta,
      revisionKmRemaining,
      whatsappReminderMessage,
      whatsappReminderUrl,
    });
  }

  const revRank: Record<VehicleRevisionStatus, number> = {
    vencida: 0,
    proxima: 1,
    agendada: 2,
    sem_agendamento: 3,
  };

  dossiers.sort((a, z) => {
    if (revRank[a.revisionStatus] !== revRank[z.revisionStatus]) {
      return revRank[a.revisionStatus] - revRank[z.revisionStatus];
    }
    if (a.activeWarranties.length !== z.activeWarranties.length) {
      return z.activeWarranties.length - a.activeWarranties.length;
    }
    const dA = a.lastVisitDateIso || '';
    const dZ = z.lastVisitDateIso || '';
    if (dA !== dZ) return dZ.localeCompare(dA);
    return a.plateDisplay.localeCompare(z.plateDisplay);
  });

  return {
    dossiers,
    metrics: {
      totalVehicles: dossiers.length,
      vehiclesWithHistory,
      revisionsOverdueCount,
      revisionsDueSoonCount,
      activeWarrantyVehiclesCount,
      totalFleetRevenue: fromCents(totalFleetRevenueCents),
    },
  };
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (s.includes(';') || s.includes('"')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function generateVehicleDossiersCsv(
  dossiers: VehicleDossierSummary[]
): string {
  const headers = [
    'Placa',
    'Veiculo',
    'Motor',
    'Ano',
    'Cliente',
    'Telefone',
    'Total OS',
    'Total Pedidos',
    'Ultima Visita',
    'Ultimo KM',
    'Garantias Ativas',
    'Status Revisao',
    'Proxima Revisao Data',
    'Proxima Revisao KM',
    'Total Investido (R$)',
  ];
  const rows = dossiers.map((d) => [
    d.plateDisplay,
    d.vehicleModel,
    d.vehicleEngine || '',
    d.vehicleYear || '',
    d.customerName,
    d.customerPhone || '',
    String(d.osCount),
    String(d.ordersCount),
    d.lastVisitDateIso ? formatIsoDateBr(d.lastVisitDateIso) : '',
    d.lastMileage ? String(d.lastMileage) : '',
    String(d.activeWarranties.length),
    d.revisionStatus.toUpperCase(),
    d.revisionReminder?.nextRevisionDate
      ? formatIsoDateBr(d.revisionReminder.nextRevisionDate)
      : '',
    d.revisionReminder?.nextRevisionKm
      ? String(d.revisionReminder.nextRevisionKm)
      : '',
    d.totalSpent.toFixed(2).replace('.', ','),
  ]);
  return [headers, ...rows]
    .map((r) => r.map(escapeCsvCell).join(';'))
    .join('\n');
}
