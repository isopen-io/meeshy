import { describe, expect, test } from 'bun:test';

import type { ApiResult } from '@/lib/api/http';

import { bindTimeZoneReport, createTimeZoneReporter, deviceTimeZone } from './local-time-report';

/**
 * LE NAVIGATEUR RAPPORTE SON FUSEAU (#18739, TEL-03) — au démarrage authentifié et au retour de visibilité (l'onglet
 * revient d'un voyage, le système a changé de fuseau), `Intl.DateTimeFormat().resolvedOptions().timeZone` part en
 * `PUT /me/device/time-zone`. Dédoublonné : rien ne repart tant que le fuseau n'a pas changé depuis le dernier envoi
 * RÉUSSI, pour ce compte.
 */

const T0 = Date.parse('2026-12-27T10:00:00.000Z');

const memoryStorage = () => {
  const map = new Map<string, string>();
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value), removeItem: (key: string) => void map.delete(key) };
};

type Sent = { readonly account: string; readonly timeZone: string };

function sender(reply: (timeZone: string) => ApiResult<{ readonly timeZone: string }> = (timeZone) => ({ ok: true, data: { timeZone } })) {
  const sent: string[] = [];
  return { sent, send: async (timeZone: string) => (sent.push(timeZone), reply(timeZone)) };
}

describe('deviceTimeZone', () => {
  test('le fuseau du navigateur, sous sa forme canonique', () => {
    expect(deviceTimeZone(() => 'Asia/Tokyo')).toBe('Asia/Tokyo');
  });

  test('un fuseau illisible, ou une lecture qui lève, ne part jamais', () => {
    expect(deviceTimeZone(() => 'Mars/Olympus')).toBeNull();
    expect(deviceTimeZone(() => undefined)).toBeNull();
    expect(
      deviceTimeZone(() => {
        throw new Error('Intl absent');
      }),
    ).toBeNull();
  });
});

describe('createTimeZoneReporter', () => {
  test('le premier rapport part, le même fuseau ne repart pas', async () => {
    const { sent, send } = sender();
    const report = createTimeZoneReporter({ send, read: () => 'Europe/Paris' });
    await report('me');
    await report('me');
    expect(sent).toEqual(['Europe/Paris']);
  });

  test('un changement de fuseau repart', async () => {
    const { sent, send } = sender();
    const zone = { now: 'Europe/Paris' };
    const report = createTimeZoneReporter({ send, read: () => zone.now });
    await report('me');
    zone.now = 'Asia/Tokyo';
    await report('me');
    expect(sent).toEqual(['Europe/Paris', 'Asia/Tokyo']);
  });

  test('un envoi refusé se retente au rapport suivant', async () => {
    const replies: ApiResult<{ readonly timeZone: string }>[] = [{ ok: false, status: 0, error: 'hors ligne' }];
    const { sent, send } = sender((timeZone) => replies.shift() ?? { ok: true, data: { timeZone } });
    const report = createTimeZoneReporter({ send, read: () => 'Europe/Paris' });
    await report('me');
    await report('me');
    await report('me');
    expect(sent).toEqual(['Europe/Paris', 'Europe/Paris']);
  });

  test('un rechargement ne renvoie pas le fuseau déjà remis ; un autre compte, si (#26652)', async () => {
    const { sent, send } = sender();
    const storage = memoryStorage();
    const page = () => createTimeZoneReporter({ send, read: () => 'Europe/Paris', storage, now: () => T0 });
    await page()('me');
    await page()('me');
    expect(sent).toHaveLength(1);
    await page()('autre');
    expect(sent).toHaveLength(2);
  });

  test('un fuseau changé repart ; six heures passées, il se redit (un autre appareil a pu dire le sien)', async () => {
    const { sent, send } = sender();
    const storage = memoryStorage();
    const page = (zone: string, now: number) => createTimeZoneReporter({ send, read: () => zone, storage, now: () => now });
    await page('Europe/Paris', T0)('me');
    await page('Asia/Tokyo', T0 + 1_000)('me');
    await page('Asia/Tokyo', T0 + 2_000)('me');
    expect(sent).toEqual(['Europe/Paris', 'Asia/Tokyo']);
    await page('Asia/Tokyo', T0 + 7 * 3_600_000)('me');
    expect(sent).toHaveLength(3);
  });

  test('un envoi refusé ne se note pas : le rechargement le retente', async () => {
    const replies: ApiResult<{ readonly timeZone: string }>[] = [{ ok: false, status: 500, error: 'panne' }];
    const { sent, send } = sender((timeZone) => replies.shift() ?? { ok: true, data: { timeZone } });
    const storage = memoryStorage();
    await createTimeZoneReporter({ send, read: () => 'Europe/Paris', storage, now: () => T0 })('me');
    await createTimeZoneReporter({ send, read: () => 'Europe/Paris', storage, now: () => T0 })('me');
    expect(sent).toHaveLength(2);
  });

  test('deux rapports simultanés n’envoient qu’une fois', async () => {
    const { sent, send } = sender();
    const report = createTimeZoneReporter({ send, read: () => 'Europe/Paris' });
    await Promise.all([report('me'), report('me')]);
    expect(sent).toEqual(['Europe/Paris']);
  });

  test('un autre compte sur le même onglet rapporte à son tour', async () => {
    const accounts: Sent[] = [];
    const report = createTimeZoneReporter({ send: async (timeZone) => ({ ok: true, data: { timeZone } }), read: () => 'Europe/Paris', onSent: (sent) => accounts.push(sent) });
    await report('me');
    await report('other');
    expect(accounts).toEqual([
      { account: 'me', timeZone: 'Europe/Paris' },
      { account: 'other', timeZone: 'Europe/Paris' },
    ]);
  });

  test('sans fuseau lisible, rien ne part', async () => {
    const { sent, send } = sender();
    await createTimeZoneReporter({ send, read: () => null })('me');
    expect(sent).toEqual([]);
  });
});

describe('bindTimeZoneReport', () => {
  function fakeDocument(visibilityState: 'visible' | 'hidden' = 'visible') {
    const handlers = new Set<() => void>();
    const doc = {
      visibilityState,
      addEventListener: (_: 'visibilitychange', handler: () => void) => void handlers.add(handler),
      removeEventListener: (_: 'visibilitychange', handler: () => void) => void handlers.delete(handler),
    };
    return { doc, handlers, show: () => ((doc.visibilityState = 'visible'), handlers.forEach((handler) => handler())), hide: () => ((doc.visibilityState = 'hidden'), handlers.forEach((handler) => handler())) };
  }

  test('rapporte à l’accroche, puis à chaque retour de visibilité, jamais en arrière-plan', () => {
    const calls: number[] = [];
    const { doc, show, hide } = fakeDocument();
    bindTimeZoneReport({ doc, report: () => calls.push(1) });
    hide();
    show();
    expect(calls).toHaveLength(2);
  });

  test('débrancher retire l’écouteur', () => {
    const { doc, handlers } = fakeDocument();
    const unbind = bindTimeZoneReport({ doc, report: () => undefined });
    unbind();
    expect(handlers.size).toBe(0);
  });
});
