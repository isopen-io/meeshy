import { describe, expect, test } from 'bun:test';

import { NOTIFICATION_CLICKED_MESSAGE } from '@/lib/notifications/tap-navigation';

import {
  BATTERY_ASK_PUSH_TYPE,
  batteryAskIntentOfLocation,
  batteryAskIntentOfMessage,
  batteryAskOfIntent,
  listenBatteryAskIntents,
  withoutBatteryAskParams,
  type BatteryAskIntent,
} from './battery-ask-intent';

/**
 * L'INTENTION « TU AS LA CHARGE ? » VENUE DU WORKER (spec 2026-12-06 § 2) — deux portes, une demande : l'adresse
 * d'un onglet neuf (lue une fois, puis retirée) et le message d'un onglet ouvert. Tout autre toucher n'ouvre rien.
 */

const ADA = 'b'.repeat(24);
const ASK = 'f0'.repeat(16);
const NOW = new Date('2026-12-06T10:00:00.000Z');

const intent = (overrides: Partial<BatteryAskIntent> = {}): BatteryAskIntent => ({
  askId: ASK,
  askerId: ADA,
  level: 64,
  charging: false,
  displayName: null,
  username: null,
  avatar: null,
  recipientUserId: null,
  ...overrides,
});

function fakeContainer() {
  const listeners = new Set<(event: { data: unknown }) => void>();
  return {
    listeners,
    addEventListener: (_: 'message', listener: (event: { data: unknown }) => void) => void listeners.add(listener),
    removeEventListener: (_: 'message', listener: (event: { data: unknown }) => void) => void listeners.delete(listener),
    post: (data: unknown) => listeners.forEach((listener) => listener({ data })),
  };
}

describe('l’adresse d’un onglet neuf', () => {
  test('hors de la page d’une personne, ou sans demande lisible, rien', () => {
    expect(batteryAskIntentOfLocation('/notifications', `?charge=${ASK}`)).toBeNull();
    expect(batteryAskIntentOfLocation(`/u/${ADA}`, '')).toBeNull();
    expect(batteryAskIntentOfLocation(`/u/${ADA}`, '?charge=abc')).toBeNull();
  });

  test('un niveau hors de 0..100 n’est pas joint', () => {
    expect(batteryAskIntentOfLocation(`/u/${ADA}`, `?charge=${ASK}&niveau=140`)?.level).toBeNull();
    expect(batteryAskIntentOfLocation(`/u/${ADA}`, `?charge=${ASK}&niveau=0`)?.level).toBe(0);
  });

  test('les paramètres retirés, l’adresse garde le reste', () => {
    expect(withoutBatteryAskParams(`https://meeshy.me/u/${ADA}?charge=${ASK}&niveau=4&secteur=1&nom=Ada&pseudo=ada&onglet=x#h`)).toBe(`/u/${ADA}?onglet=x#h`);
  });
});

describe('le message d’un onglet ouvert', () => {
  test('un autre toucher, ou une autre notification, n’ouvre rien', () => {
    expect(batteryAskIntentOfMessage({ type: 'OTHER', data: { type: BATTERY_ASK_PUSH_TYPE, askId: ASK, userId: ADA } })).toBeNull();
    expect(batteryAskIntentOfMessage({ type: NOTIFICATION_CLICKED_MESSAGE, data: { type: 'device_battery', askId: ASK, userId: ADA } })).toBeNull();
    expect(batteryAskIntentOfMessage({ type: NOTIFICATION_CLICKED_MESSAGE, data: { type: BATTERY_ASK_PUSH_TYPE, userId: ADA } })).toBeNull();
    expect(batteryAskIntentOfMessage(null)).toBeNull();
  });

  test('il garde le compte que visait le push', () => {
    const me = 'a'.repeat(24);
    expect(batteryAskIntentOfMessage({ type: NOTIFICATION_CLICKED_MESSAGE, data: { type: BATTERY_ASK_PUSH_TYPE, askId: ASK, userId: ADA, recipientUserId: me } })?.recipientUserId).toBe(me);
  });
});

describe('la demande que la modale ouvre', () => {
  test('le nom du toucher passe avant celui que l’onglet connaît', () => {
    const asked = batteryAskOfIntent(intent({ displayName: 'Ada L.', username: 'ada' }), { id: ADA, username: 'ada-old', displayName: 'Ancienne', avatar: '/a.png' }, NOW);
    expect(asked.asker).toEqual({ id: ADA, username: 'ada', displayName: 'Ada L.', avatar: '/a.png' });
    expect(asked.askerBattery).toEqual({ level: 64, charging: false, measuredAt: NOW.toISOString() });
  });

  test('sans nom servi, la personne connue de l’onglet le donne ; sans niveau, aucun glyphe', () => {
    const asked = batteryAskOfIntent(intent({ level: null }), { id: ADA, username: 'ada', displayName: 'Ada', avatar: null }, NOW);
    expect(asked.asker.displayName).toBe('Ada');
    expect(asked.askerBattery).toBeNull();
  });
});

describe('l’écoute', () => {
  test('l’adresse ouvre la demande une fois, et ses paramètres sont retirés', () => {
    const opened: BatteryAskIntent[] = [];
    let forgotten = 0;
    listenBatteryAskIntents({
      pathname: `/u/${ADA}`,
      search: `?charge=${ASK}&niveau=12`,
      forgetParams: () => {
        forgotten += 1;
      },
      container: undefined,
      open: (got) => opened.push(got),
    });
    expect(opened.map((got) => [got.askId, got.level])).toEqual([[ASK, 12]]);
    expect(forgotten).toBe(1);
  });

  test('une adresse sans demande n’est pas réécrite', () => {
    let forgotten = 0;
    listenBatteryAskIntents({ pathname: '/', search: '', forgetParams: () => (forgotten += 1), container: undefined, open: () => undefined });
    expect(forgotten).toBe(0);
  });

  test('le message ouvre la demande, et l’écoute se détache', () => {
    const container = fakeContainer();
    const opened: string[] = [];
    const stop = listenBatteryAskIntents({ pathname: '/', search: '', forgetParams: () => undefined, container, open: (got) => opened.push(got.askId) });
    container.post({ type: NOTIFICATION_CLICKED_MESSAGE, url: `/u/${ADA}`, data: { type: BATTERY_ASK_PUSH_TYPE, askId: ASK, userId: ADA } });
    stop();
    container.post({ type: NOTIFICATION_CLICKED_MESSAGE, url: `/u/${ADA}`, data: { type: BATTERY_ASK_PUSH_TYPE, askId: ASK, userId: ADA } });
    expect(opened).toEqual([ASK]);
    expect(container.listeners.size).toBe(0);
  });
});
