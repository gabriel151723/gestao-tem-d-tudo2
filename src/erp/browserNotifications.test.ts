import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BROWSER_NOTIFICATION_SETTINGS,
  buildIncomingQuoteNotificationContent,
  normalizeBrowserNotificationSettings,
  shouldDispatchIncomingQuoteNotification,
} from './browserNotifications';

describe('Notificações Nativas do Navegador / Celular (browserNotifications)', () => {
  it('normaliza preferências salvas com defaults seguros', () => {
    assert.deepEqual(
      normalizeBrowserNotificationSettings(null),
      DEFAULT_BROWSER_NOTIFICATION_SETTINGS
    );
    assert.deepEqual(
      normalizeBrowserNotificationSettings({
        enabled: true,
        onlyWhenHidden: true,
        notifyOnLandingOnly: false,
      }),
      {
        enabled: true,
        onlyWhenHidden: true,
        notifyOnLandingOnly: false,
      }
    );
    assert.equal(
      normalizeBrowserNotificationSettings({ enabled: true }).notifyOnLandingOnly,
      true
    );
  });

  it('monta título, corpo legível e tag de deduplicação para novos orçamentos', () => {
    const content = buildIncomingQuoteNotificationContent({
      protocol: '#COT-0042',
      customerName: 'Transportadora Silva',
      vehicleInfo: 'Volvo FH 540 2022',
      partSummary: 'Mangueira hidráulica R2AT 3/4"',
    });

    assert.equal(content.title, 'Novo Orçamento #COT-0042');
    assert.ok(content.body.includes('Cliente: Transportadora Silva'));
    assert.ok(content.body.includes('Veículo: Volvo FH 540 2022'));
    assert.ok(content.body.includes('Pedido: Mangueira hidráulica R2AT 3/4"'));
    assert.equal(content.tag, 'quote--cot-0042');
  });

  it('respeita permissão, toggle ativo, aba oculta e filtro de origem da landing page', () => {
    const enabledLandingOnly = {
      enabled: true,
      onlyWhenHidden: true,
      notifyOnLandingOnly: true,
    };

    // Bloqueia sem permissão
    assert.deepEqual(
      shouldDispatchIncomingQuoteNotification({
        settings: enabledLandingOnly,
        permission: 'denied',
        visibilityState: 'hidden',
        origin: 'site_landing',
      }),
      { allowed: false, reason: 'permission_not_granted' }
    );

    // Bloqueia quando onlyWhenHidden=true e a aba está visível
    assert.deepEqual(
      shouldDispatchIncomingQuoteNotification({
        settings: enabledLandingOnly,
        permission: 'granted',
        visibilityState: 'visible',
        origin: 'site_landing',
      }),
      { allowed: false, reason: 'tab_visible' }
    );

    // Bloqueia origem manual quando notifyOnLandingOnly=true
    assert.deepEqual(
      shouldDispatchIncomingQuoteNotification({
        settings: enabledLandingOnly,
        permission: 'granted',
        visibilityState: 'hidden',
        origin: 'erp_manual',
      }),
      { allowed: false, reason: 'origin_filtered' }
    );

    // Permite quando chega da landing e aba está em segundo plano
    assert.deepEqual(
      shouldDispatchIncomingQuoteNotification({
        settings: enabledLandingOnly,
        permission: 'granted',
        visibilityState: 'hidden',
        origin: 'site_landing',
      }),
      { allowed: true }
    );

    // Teste manual sempre permitido se permissão granted
    assert.deepEqual(
      shouldDispatchIncomingQuoteNotification({
        settings: { enabled: false, onlyWhenHidden: true, notifyOnLandingOnly: true },
        permission: 'granted',
        visibilityState: 'visible',
        forceTest: true,
      }),
      { allowed: true }
    );
  });
});
