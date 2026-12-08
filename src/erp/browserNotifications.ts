/**
 * Serviço de Notificações Nativas do Navegador / Celular (Web Notifications + PWA):
 * - Dispara avisos nativos no Windows/macOS/Android quando chega novo orçamento da Landing Page.
 * - Monitora e dispara automaticamente alertas de Licitações & Certidões (CNDs a 15 dias,
 *   5 dias ou vencidas, pregão/sessão no dia e entrega urgente/atrasada de empenho).
 * - Usa `new Notification()` no desktop (com clique direto focando o ERP)
 *   e faz fallback automático para `ServiceWorkerRegistration.showNotification()` no Android/PWA.
 * - Persiste preferências e controle diário anti-spam localmente sem tocar no banco de dados.
 */

import {
  formatIsoDateToPtBr,
  getCertificateExpiryStatus,
  getDeliveryDeadlineStatus,
  isTerminalBidStatus,
  type CompanyCertificateItem,
  type PublicBidItem,
} from './biddingModule';

export const BROWSER_NOTIFICATION_SETTINGS_STORAGE_KEY =
  'tem_de_tudo_browser_notifications_v1';

export const BIDDING_ALERTS_DISPATCH_LEDGER_STORAGE_KEY =
  'tem_de_tudo_bidding_alerts_ledger_v1';

export type BrowserNotificationPermissionState =
  | 'granted'
  | 'default'
  | 'denied'
  | 'unsupported';

export interface BrowserNotificationSettings {
  enabled: boolean;
  /** Quando true, só dispara notificação nativa se o usuário estiver em outra aba ou com o app minimizado. */
  onlyWhenHidden: boolean;
  /** Quando true, notifica somente solicitações recebidas da Landing Page (ignora lançamentos manuais no ERP). */
  notifyOnLandingOnly: boolean;
}

export const DEFAULT_BROWSER_NOTIFICATION_SETTINGS: BrowserNotificationSettings = {
  enabled: false,
  onlyWhenHidden: false,
  notifyOnLandingOnly: true,
};

export interface IncomingQuoteNotificationPayload {
  protocol: string;
  customerName: string;
  vehicleInfo?: string;
  partSummary?: string;
  origin?: string;
}

export interface BrowserNotificationDispatchResult {
  shown: boolean;
  method?: 'window' | 'service_worker';
  reason?:
    | 'disabled'
    | 'unsupported'
    | 'permission_not_granted'
    | 'tab_visible'
    | 'origin_filtered'
    | 'error';
  message?: string;
}

export type BiddingAlertCategory =
  | 'certificate_expired'
  | 'certificate_5d'
  | 'certificate_15d'
  | 'bid_session_today'
  | 'bid_delivery_urgent';

export interface BiddingAlertNotificationItem {
  id: string;
  category: BiddingAlertCategory;
  severity: 'critical' | 'warning';
  title: string;
  body: string;
  tag: string;
  targetSubTab: 'bids' | 'certificates';
}

export function normalizeBrowserNotificationSettings(
  raw: unknown
): BrowserNotificationSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_BROWSER_NOTIFICATION_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    enabled: Boolean(obj.enabled),
    onlyWhenHidden: Boolean(obj.onlyWhenHidden),
    notifyOnLandingOnly:
      typeof obj.notifyOnLandingOnly === 'boolean'
        ? obj.notifyOnLandingOnly
        : true,
  };
}

export function isBrowserNotificationSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.Notification !== 'undefined';
}

export function getBrowserNotificationPermission(): BrowserNotificationPermissionState {
  if (!isBrowserNotificationSupported()) {
    return 'unsupported';
  }
  const perm = window.Notification.permission;
  if (perm === 'granted' || perm === 'denied' || perm === 'default') {
    return perm;
  }
  return 'default';
}

export async function requestBrowserNotificationPermission(): Promise<{
  ok: boolean;
  permission: BrowserNotificationPermissionState;
  message: string;
}> {
  if (!isBrowserNotificationSupported()) {
    return {
      ok: false,
      permission: 'unsupported',
      message:
        'Este navegador não suporta notificações nativas. Use Chrome, Edge ou instale o app na tela inicial.',
    };
  }

  const current = getBrowserNotificationPermission();
  if (current === 'granted') {
    return {
      ok: true,
      permission: 'granted',
      message: 'Permissão já concedida neste navegador.',
    };
  }
  if (current === 'denied') {
    return {
      ok: false,
      permission: 'denied',
      message:
        'As notificações estão bloqueadas no navegador. Clique no cadeado ao lado do endereço do site e mude Notificações para "Permitir".',
    };
  }

  try {
    const result = await window.Notification.requestPermission();
    if (result === 'granted') {
      return {
        ok: true,
        permission: 'granted',
        message: 'Notificações ativadas com sucesso neste dispositivo!',
      };
    }
    if (result === 'denied') {
      return {
        ok: false,
        permission: 'denied',
        message:
          'Permissão negada. Para ativar depois, libere Notificações no ícone de cadeado na barra do navegador.',
      };
    }
    return {
      ok: false,
      permission: 'default',
      message:
        'O pedido de permissão foi fechado sem resposta. Clique novamente em ativar para permitir.',
    };
  } catch {
    return {
      ok: false,
      permission: getBrowserNotificationPermission(),
      message:
        'Não foi possível solicitar permissão aqui. Abra o ERP diretamente no navegador ou aplicativo instalado.',
    };
  }
}

export function buildIncomingQuoteNotificationContent(
  payload: IncomingQuoteNotificationPayload
): { title: string; body: string; tag: string } {
  const cleanProtocol = String(payload.protocol || '').trim();
  const cleanCustomer = String(payload.customerName || '').trim() || 'Cliente';
  const cleanVehicle = String(payload.vehicleInfo || '').trim();
  const cleanPart = String(payload.partSummary || '').trim();

  const title = cleanProtocol
    ? `Novo Orçamento ${cleanProtocol}`
    : 'Novo Orçamento Recebido';

  const bodyParts = [
    `Cliente: ${cleanCustomer}`,
    cleanVehicle ? `Veículo: ${cleanVehicle.slice(0, 80)}` : '',
    cleanPart ? `Pedido: ${cleanPart.slice(0, 120)}` : '',
  ].filter(Boolean);

  const tagBase = (cleanProtocol || cleanCustomer)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .slice(0, 48);

  return {
    title,
    body: bodyParts.join(' · '),
    tag: `quote-${tagBase || 'incoming'}`,
  };
}

export function shouldDispatchIncomingQuoteNotification(params: {
  settings: BrowserNotificationSettings;
  permission: BrowserNotificationPermissionState;
  visibilityState?: string;
  origin?: string;
  forceTest?: boolean;
}): { allowed: boolean; reason?: BrowserNotificationDispatchResult['reason'] } {
  if (params.permission === 'unsupported') {
    return { allowed: false, reason: 'unsupported' };
  }
  if (params.permission !== 'granted') {
    return { allowed: false, reason: 'permission_not_granted' };
  }
  if (params.forceTest) {
    return { allowed: true };
  }
  if (!params.settings.enabled) {
    return { allowed: false, reason: 'disabled' };
  }
  if (params.settings.onlyWhenHidden && params.visibilityState === 'visible') {
    return { allowed: false, reason: 'tab_visible' };
  }
  if (
    params.settings.notifyOnLandingOnly &&
    params.origin &&
    params.origin !== 'site_landing'
  ) {
    return { allowed: false, reason: 'origin_filtered' };
  }
  return { allowed: true };
}

async function dispatchRawBrowserNotification(params: {
  title: string;
  body: string;
  tag: string;
  onClick?: () => void;
}): Promise<BrowserNotificationDispatchResult> {
  const notifOptions: NotificationOptions = {
    body: params.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: params.tag,
    silent: false,
  };

  // 1. Tenta Notification direta (desktop: permite foco imediato e navegação ao clicar)
  try {
    const notification = new window.Notification(params.title, notifOptions);
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus restriction
      }
      params.onClick?.();
      notification.close();
    };
    return { shown: true, method: 'window' };
  } catch {
    // 2. Fallback automático para Android/PWA via ServiceWorkerRegistration.showNotification
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.ready;
        if (
          registration &&
          typeof registration.showNotification === 'function'
        ) {
          await registration.showNotification(params.title, notifOptions);
          return { shown: true, method: 'service_worker' };
        }
      }
    } catch {
      // Ignore fallback error
    }
    return {
      shown: false,
      reason: 'error',
      message:
        'O navegador bloqueou a exibição desta notificação neste contexto (ex.: aba incorporada). Abra o ERP em uma aba própria.',
    };
  }
}

export async function showIncomingQuoteBrowserNotification(
  payload: IncomingQuoteNotificationPayload,
  settings: BrowserNotificationSettings,
  options?: {
    forceTest?: boolean;
    onClick?: () => void;
  }
): Promise<BrowserNotificationDispatchResult> {
  const permission = getBrowserNotificationPermission();
  const visibilityState =
    typeof document !== 'undefined' ? document.visibilityState : undefined;

  const decision = shouldDispatchIncomingQuoteNotification({
    settings,
    permission,
    visibilityState,
    origin: payload.origin,
    forceTest: options?.forceTest,
  });

  if (!decision.allowed) {
    return { shown: false, reason: decision.reason };
  }

  const { title, body, tag } = buildIncomingQuoteNotificationContent(payload);
  return dispatchRawBrowserNotification({
    title,
    body,
    tag: options?.forceTest ? `quote-test-${Date.now()}` : tag,
    onClick: options?.onClick,
  });
}

function formatLocalYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Avalia todas as certidões e licitações ativas e retorna a lista priorizada de alertas:
 * 1) Certidões vencidas, a <= 5 dias ou a <= 15 dias do vencimento
 * 2) Pregões / sessões marcados para hoje
 * 3) Entregas de empenho urgentes (<= 5 dias) ou atrasadas
 */
export function evaluateBiddingAndCertificateAlerts(
  bids: ReadonlyArray<PublicBidItem>,
  certificates: ReadonlyArray<CompanyCertificateItem>,
  nowDate: Date = new Date()
): BiddingAlertNotificationItem[] {
  const alerts: BiddingAlertNotificationItem[] = [];
  const todayIso = formatLocalYmd(nowDate);

  // 1. Certidões (CNDs)
  for (const cert of certificates) {
    if (!cert.active) continue;
    const exp = getCertificateExpiryStatus(cert.expiryDate, nowDate);

    if (exp.status === 'expired') {
      alerts.push({
        id: `cert-expired:${cert.id}:${cert.expiryDate}`,
        category: 'certificate_expired',
        severity: 'critical',
        title: `Certidão Vencida: ${cert.name}`,
        body: `${exp.label} · Emissor: ${cert.issuer}. Renove para não bloquear habilitação ou pagamento.`,
        tag: `cert-alert-${cert.id}`,
        targetSubTab: 'certificates',
      });
    } else if (
      exp.status === 'expiring_soon' &&
      exp.daysRemaining !== null &&
      exp.daysRemaining <= 5
    ) {
      const whenLabel =
        exp.daysRemaining === 0
          ? 'vence HOJE'
          : `vence em ${exp.daysRemaining} dia${exp.daysRemaining === 1 ? '' : 's'}`;
      alerts.push({
        id: `cert-5d:${cert.id}:${cert.expiryDate}`,
        category: 'certificate_5d',
        severity: 'critical',
        title: `Urgente: Certidão ${whenLabel}`,
        body: `${cert.name} (${cert.issuer}) · Validade: ${formatIsoDateToPtBr(
          cert.expiryDate
        )}.`,
        tag: `cert-alert-${cert.id}`,
        targetSubTab: 'certificates',
      });
    } else if (exp.status === 'expiring_soon' && exp.daysRemaining !== null) {
      alerts.push({
        id: `cert-15d:${cert.id}:${cert.expiryDate}`,
        category: 'certificate_15d',
        severity: 'warning',
        title: `Alerta de Certidão (${exp.daysRemaining}d): ${cert.name}`,
        body: `Vence em ${formatIsoDateToPtBr(cert.expiryDate)} · Emissor: ${
          cert.issuer
        }.`,
        tag: `cert-alert-${cert.id}`,
        targetSubTab: 'certificates',
      });
    }
  }

  // 2. Pregões no dia e Prazos de Entrega de Empenho
  for (const bid of bids) {
    if (isTerminalBidStatus(bid.status)) continue;

    const cleanSessionDate = String(bid.sessionDate || '').trim().slice(0, 10);
    const isPreSessionStatus =
      bid.status === 'captado' ||
      bid.status === 'em_montagem' ||
      bid.status === 'proposta_enviada' ||
      bid.status === 'em_disputa';

    if (cleanSessionDate && cleanSessionDate === todayIso && isPreSessionStatus) {
      alerts.push({
        id: `bid-session-today:${bid.id}:${cleanSessionDate}`,
        category: 'bid_session_today',
        severity: 'critical',
        title: `Pregão / Sessão HOJE: ${bid.processNumber}`,
        body: `${bid.agencyName} · Objeto: ${bid.objectSummary.slice(0, 100)}`,
        tag: `bid-session-${bid.id}`,
        targetSubTab: 'bids',
      });
    }

    const dl = getDeliveryDeadlineStatus(
      bid.deliveryDeadlineDate,
      bid.status,
      nowDate
    );
    if (dl.overdue || dl.urgent) {
      const deadlineTitle = dl.overdue
        ? `Entrega de Empenho ATRASADA: ${bid.processNumber}`
        : `Entrega Urgente (${
            dl.daysRemaining === 0 ? 'HOJE' : `${dl.daysRemaining}d`
          }): ${bid.processNumber}`;
      alerts.push({
        id: `bid-delivery:${bid.id}:${bid.deliveryDeadlineDate}:${
          dl.overdue ? 'overdue' : 'urgent'
        }`,
        category: 'bid_delivery_urgent',
        severity: dl.overdue ? 'critical' : 'warning',
        title: deadlineTitle,
        body: `${bid.agencyName}${
          bid.commitmentNumber ? ` · NE ${bid.commitmentNumber}` : ''
        } · Limite: ${formatIsoDateToPtBr(bid.deliveryDeadlineDate)}`,
        tag: `bid-delivery-${bid.id}`,
        targetSubTab: 'bids',
      });
    }
  }

  // Prioriza críticos primeiro
  alerts.sort((a, b) => {
    if (a.severity !== b.severity) {
      return a.severity === 'critical' ? -1 : 1;
    }
    return a.id.localeCompare(b.id);
  });

  return alerts;
}

function readDispatchedAlertsLedger(todayIso: string): Set<string> {
  if (typeof localStorage === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(BIDDING_ALERTS_DISPATCH_LEDGER_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || parsed.date !== todayIso) {
      return new Set();
    }
    if (Array.isArray(parsed.dispatchedIds)) {
      return new Set(parsed.dispatchedIds.map(String));
    }
    return new Set();
  } catch {
    return new Set();
  }
}

function saveDispatchedAlertsLedger(
  todayIso: string,
  dispatchedIds: Set<string>
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      BIDDING_ALERTS_DISPATCH_LEDGER_STORAGE_KEY,
      JSON.stringify({
        date: todayIso,
        dispatchedIds: Array.from(dispatchedIds),
      })
    );
  } catch {
    // Ignore storage error
  }
}

export async function dispatchBiddingAndCertificateNotifications(params: {
  bids: ReadonlyArray<PublicBidItem>;
  certificates: ReadonlyArray<CompanyCertificateItem>;
  settings: BrowserNotificationSettings;
  forceManual?: boolean;
  nowDate?: Date;
  onNavigateToBidding?: (subTab: 'bids' | 'certificates') => void;
}): Promise<{
  evaluatedCount: number;
  dispatchedCount: number;
  reason?: BrowserNotificationDispatchResult['reason'];
  message: string;
}> {
  const nowDate = params.nowDate || new Date();
  const todayIso = formatLocalYmd(nowDate);
  const allAlerts = evaluateBiddingAndCertificateAlerts(
    params.bids,
    params.certificates,
    nowDate
  );

  const permission = getBrowserNotificationPermission();
  if (permission === 'unsupported') {
    return {
      evaluatedCount: allAlerts.length,
      dispatchedCount: 0,
      reason: 'unsupported',
      message: 'Este navegador não suporta notificações nativas.',
    };
  }
  if (permission !== 'granted') {
    return {
      evaluatedCount: allAlerts.length,
      dispatchedCount: 0,
      reason: 'permission_not_granted',
      message:
        'Ative a permissão de notificações do navegador para receber os alertas no celular e PC.',
    };
  }
  if (!params.forceManual && !params.settings.enabled) {
    return {
      evaluatedCount: allAlerts.length,
      dispatchedCount: 0,
      reason: 'disabled',
      message: 'As notificações automáticas estão desativadas nas preferências.',
    };
  }

  const ledger = readDispatchedAlertsLedger(todayIso);
  const pendingAlerts = params.forceManual
    ? allAlerts
    : allAlerts.filter((a) => !ledger.has(a.id));

  if (pendingAlerts.length === 0) {
    if (params.forceManual) {
      const okRes = await dispatchRawBrowserNotification({
        title: 'Licitações & Certidões em Dia',
        body: 'Nenhuma certidão vencida/vencendo em 15 dias, pregão hoje ou entrega de empenho urgente.',
        tag: `bidding-check-ok-${Date.now()}`,
        onClick: () => params.onNavigateToBidding?.('bids'),
      });
      return {
        evaluatedCount: 0,
        dispatchedCount: okRes.shown ? 1 : 0,
        message: okRes.shown
          ? 'Notificação de confirmação enviada! Todas as certidões e prazos estão em dia.'
          : okRes.message || 'Não foi possível exibir a notificação.',
      };
    }
    return {
      evaluatedCount: allAlerts.length,
      dispatchedCount: 0,
      message: 'Todos os alertas de hoje já foram notificados.',
    };
  }

  // Dispara até 3 notificações individuais detalhadas; se houver mais, agrupa o restante
  const toShow = pendingAlerts.slice(0, 3);
  let shownCount = 0;

  for (const alert of toShow) {
    const res = await dispatchRawBrowserNotification({
      title: alert.title,
      body: alert.body,
      tag: params.forceManual ? `${alert.tag}-${Date.now()}` : alert.tag,
      onClick: () => params.onNavigateToBidding?.(alert.targetSubTab),
    });
    if (res.shown) {
      shownCount += 1;
    }
  }

  if (pendingAlerts.length > 3) {
    const remaining = pendingAlerts.length - 3;
    const summaryRes = await dispatchRawBrowserNotification({
      title: `+${remaining} alerta(s) em Licitações & Certidões`,
      body: 'Abra o painel de Licitações & Empenhos no ERP para revisar todas as certidões e prazos.',
      tag: params.forceManual
        ? `bidding-summary-${Date.now()}`
        : `bidding-summary-${todayIso}`,
      onClick: () => params.onNavigateToBidding?.('certificates'),
    });
    if (summaryRes.shown) {
      shownCount += 1;
    }
  }

  if (shownCount > 0) {
    for (const alert of pendingAlerts) {
      ledger.add(alert.id);
    }
    saveDispatchedAlertsLedger(todayIso, ledger);
  }

  return {
    evaluatedCount: allAlerts.length,
    dispatchedCount: shownCount,
    message:
      shownCount > 0
        ? `${ pendingAlerts.length } alerta(s) de Licitações & Certidões enviado(s) para o dispositivo.`
        : 'Não foi possível exibir a notificação nativa neste contexto.',
  };
}

