import { describe, expect, test } from 'bun:test';

import { mount, windowClient } from '@/test-support/sw-push-harness';

import { BATTERY_ASK_PUSH_TYPE, batteryAskIntentOfLocation, batteryAskIntentOfMessage } from '@/lib/battery/battery-ask-intent';

/**
 * « TU AS LA CHARGE ? », ONGLET FERMÉ (spec 2026-12-06 § 2) — le worker ne lit pas la batterie : la bannière
 * `device_battery_ask` n'a ni Oui ni Non, et la toucher ouvre l'application SUR la modale de cette demande, jamais
 * sur la liste des notifications. L'adresse et le message que le worker compose sont relus ici par le module de la
 * page qui les consomme : le jumeau ne peut pas dériver sans qu'un témoin rougisse.
 */

const ADA = 'b'.repeat(24);
const ASK = 'f0'.repeat(16);

const askData = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: BATTERY_ASK_PUSH_TYPE,
  notificationId: 'e'.repeat(24),
  askId: ASK,
  userId: ADA,
  askerLevel: '64',
  askerCharging: 'true',
  senderUsername: 'ada',
  senderDisplayName: 'Ada Lovelace',
  ...overrides,
});

const click = (data: Record<string, unknown>) => ({ action: '', notification: { data, close: () => undefined } });

const locationOf = (url: string) => {
  const parsed = new URL(url, 'https://meeshy.me');
  return batteryAskIntentOfLocation(parsed.pathname, parsed.search);
};

describe('« Tu as la charge ? » touché, onglet fermé', () => {
  test('un onglet neuf s’ouvre sur la page du demandeur, la demande en paramètres', async () => {
    const worker = mount();
    await worker.dispatch('notificationclick', click(askData()));
    expect(worker.opened).toHaveLength(1);
    const url = worker.opened[0] ?? '';
    expect(url.startsWith(`/u/${ADA}?`)).toBe(true);
    expect(locationOf(url)).toEqual({
      askId: ASK,
      askerId: ADA,
      level: 64,
      charging: true,
      displayName: 'Ada Lovelace',
      username: 'ada',
      avatar: null,
      recipientUserId: null,
    });
  });

  test('sans niveau joint ni nom servi, l’adresse porte la demande seule', async () => {
    const worker = mount();
    await worker.dispatch('notificationclick', click(askData({ askerLevel: '', askerCharging: 'false', senderUsername: '', senderDisplayName: '' })));
    expect(locationOf(worker.opened[0] ?? '')).toMatchObject({ askId: ASK, askerId: ADA, level: null, charging: false, displayName: null, username: null });
  });

  test('un onglet ouvert reçoit le toucher avec la demande, sans nouvel onglet', async () => {
    const tab = windowClient('visible');
    const worker = mount({ clients: [tab] });
    await worker.dispatch('notificationclick', click(askData()));
    expect(worker.opened).toEqual([]);
    expect(tab.focused).toBe(true);
    expect(tab.messages).toHaveLength(1);
    expect(batteryAskIntentOfMessage(tab.messages[0])).toMatchObject({ askId: ASK, askerId: ADA, level: 64, charging: true, displayName: 'Ada Lovelace' });
  });

  test('la bannière n’offre aucune action : le worker ne sait pas lire la batterie', async () => {
    const worker = mount();
    await worker.dispatch('push', { data: { json: () => ({ notification: { title: 'Ada demande si tu as la charge', body: 'Batterie à 64 %' }, data: askData() }) } });
    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0]?.options.actions ?? []).toEqual([]);
  });

  test('une demande sans identifiant lisible suit le chemin commun, sans paramètre de demande', async () => {
    const worker = mount();
    await worker.dispatch('notificationclick', click(askData({ askId: 'pas-un-identifiant' })));
    expect(worker.opened).toHaveLength(1);
    expect(worker.opened[0]?.includes('charge=')).toBe(false);
  });
});
