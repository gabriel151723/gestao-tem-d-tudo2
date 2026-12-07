/**
 * Serviço de Notificações Nativas do Navegador / Celular (Web Notifications + PWA):
 * - Dispara avisos nativos no Windows/macOS/Android quando chega novo orçamento da Landing Page.
 * - Usa `new Notification()` no desktop (com clique direto focando o ERP e abrindo Orçamentos)
 *   e faz fallback automático para `ServiceWorkerRegistration.showNotification()` no Android/PWA.
 * - Persiste preferências localmente sem tocar no banco de dados.
 */

export const BROWSER_NOTIFICATION_SETTINGS_STORAGE_KEY =
  'tem_de_tudo_browser_notifications_v1';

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
  const notifOptions: NotificationOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: options?.forceTest ? `quote-test-${Date.now()}` : tag,
    silent: false,
  };

  // 1. Tenta Notification direta (desktop: permite foco imediato e navegação ao clicar)
  try {
    const notification = new window.Notification(title, notifOptions);
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus restriction
      }
      options?.onClick?.();
      notification.close();
    };
    return { shown: true, method: 'window' };
  } catch {
    // 2. Fallback automático para Android/PWA via ServiceWorkerRegistration.showNotification
    try {
      if (
        typeof navigator !== 'undefined' &&
        'serviceWorker' in navigator
      ) {
        const registration = await navigator.serviceWorker.ready;
        if (registration && typeof registration.showNotification === 'function') {
          await registration.showNotification(title, notifOptions);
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
