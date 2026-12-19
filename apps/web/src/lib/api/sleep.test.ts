import { describe, expect, test } from 'bun:test';

import { SLEEP_ANNOUNCEMENT_KINDS, SLEEP_CONSENT_VERSION, SLEEP_SOURCES, SLEEP_STATES } from '@meeshy/shared/types/sleep';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import {
  SLEEP_ANNOUNCEMENT_KINDS_WEB,
  SLEEP_CONSENT_VERSION_WEB,
  SLEEP_SOURCES_WEB,
  SLEEP_STATES_WEB,
  decodeSleepCleared,
  decodeSleepState,
  decodeSleepUpdated,
  isSleepConsentCurrent,
  loadSleepConsent,
  loadSleepPersonSettings,
  loadSleepSnapshot,
  reportSleepByHand,
  saveSleepConsent,
  saveSleepPersonSettings,
  sleepConsentFailure,
} from './sleep';

/**
 * LE SOMMEIL DÉDUIT, TEL QUE LA PASSERELLE LE SERT (#18740, TEL-04) — un décodeur qui ne garde que les cinq champs de
 * `SleepState`, une annonce de genre inconnu qui s'ignore sans perdre l'état, l'accord GLOBAL versionné, l'accord PAR
 * PERSONNE, et la correction à la main (`source: 'manual'`). Le web ne DÉDUIT rien : un navigateur ne voit pas la
 * charge de nuit.
 */

const AWA = '65a1b2c3d4e5f60718293a4b';
const SINCE = '2026-11-29T22:40:00.000Z';
const EXPIRES = '2026-11-30T14:45:00.000Z';

const served = (overrides: Record<string, unknown> = {}) => ({ userId: AWA, state: 'asleep', since: SINCE, source: 'inferred', expiresAt: EXPIRES, ...overrides });

function transport(reply: ApiResult<unknown>) {
  const calls: HttpRequest[] = [];
  const port = {
    request: async <T,>(request: HttpRequest) => {
      calls.push(request);
      return reply as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway' as const, transport: port }, calls };
}

describe('les valeurs écrites en littéral sont celles du contrat', () => {
  test('états, sources, genres d’annonce et version du texte d’accord', () => {
    expect(SLEEP_STATES_WEB).toEqual(SLEEP_STATES);
    expect(SLEEP_SOURCES_WEB).toEqual(SLEEP_SOURCES);
    expect(SLEEP_ANNOUNCEMENT_KINDS_WEB).toEqual(SLEEP_ANNOUNCEMENT_KINDS);
    expect(SLEEP_CONSENT_VERSION_WEB).toBe(SLEEP_CONSENT_VERSION);
  });
});

describe('decodeSleepState', () => {
  test('garde les cinq champs servis, et rien d’autre', () => {
    expect(decodeSleepState({ ...served(), charging: true, battery: 80 })).toEqual(served());
  });

  test('une source inconnue se lit « déduit », sans perdre l’état', () => {
    expect(decodeSleepState(served({ source: 'watch' }))?.source).toBe('inferred');
  });

  test('un état, un début ou une échéance illisibles sont refusés', () => {
    expect(decodeSleepState(served({ state: 'dozing' }))).toBeNull();
    expect(decodeSleepState(served({ since: 'hier' }))).toBeNull();
    expect(decodeSleepState(served({ expiresAt: undefined }))).toBeNull();
    expect(decodeSleepState(served({ userId: '' }))).toBeNull();
    expect(decodeSleepState('x')).toBeNull();
  });
});

describe('decodeSleepUpdated / decodeSleepCleared', () => {
  test('un réveil annoncé garde son annonce', () => {
    const at = '2026-11-30T06:05:00.000Z';
    expect(decodeSleepUpdated({ userId: AWA, state: served({ state: 'awake' }), announcement: { kind: 'woke', at } })).toEqual({
      userId: AWA,
      state: served({ state: 'awake' }),
      announcement: { kind: 'woke', at },
    });
  });

  test('une annonce d’un genre inconnu s’ignore, l’état reste', () => {
    expect(decodeSleepUpdated({ userId: AWA, state: served(), announcement: { kind: 'snored', at: SINCE } })).toEqual({ userId: AWA, state: served() });
  });

  test('un état d’une autre personne que l’émetteur est refusé', () => {
    expect(decodeSleepUpdated({ userId: AWA, state: served({ userId: 'b'.repeat(24) }) })).toBeNull();
  });

  test('l’effacement ne garde que l’identifiant', () => {
    expect(decodeSleepCleared({ userId: AWA, extra: 1 })).toEqual({ userId: AWA });
    expect(decodeSleepCleared({})).toBeNull();
  });
});

describe('le rattrapage, `GET /relations/sleep`', () => {
  test('lit les entrées servies, écarte les illisibles', async () => {
    const { deps, calls } = transport({ ok: true, data: { items: [served(), served({ state: 'nap' })] } });
    expect(await loadSleepSnapshot(deps)).toEqual({ ok: true, data: [served()] });
    expect(calls.map((call) => [call.method, call.path])).toEqual([['GET', '/api/v1/relations/sleep']]);
  });
});

describe('la correction à la main, `POST /me/device/sleep`', () => {
  test('part en `source: manual`, depuis l’instant du geste', async () => {
    const { deps, calls } = transport({ ok: true, data: { recorded: true } });
    const now = Date.parse('2026-11-30T06:05:00.000Z');
    expect(await reportSleepByHand(deps, { state: 'awake', now })).toEqual({ ok: true, data: { recorded: true } });
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([['POST', '/api/v1/me/device/sleep', { state: 'awake', since: '2026-11-30T06:05:00.000Z', source: 'manual' }]]);
  });

  test('un refus remonte avec son code', async () => {
    const { deps } = transport({ ok: false, status: 403, error: 'Accord requis', code: 'SLEEP_CONSENT_REQUIRED' });
    expect(await reportSleepByHand(deps, { state: 'asleep', now: 0 })).toEqual({ ok: false, status: 403, error: 'Accord requis', code: 'SLEEP_CONSENT_REQUIRED' });
  });
});

describe('l’accord GLOBAL, `GET|PUT /me/device/sleep/settings`', () => {
  test('jamais donné par défaut : des champs absents ne valent pas accord', async () => {
    const { deps, calls } = transport({ ok: true, data: { currentVersion: '2026-11-30' } });
    expect(await loadSleepConsent(deps)).toEqual({ ok: true, data: { consentedAt: null, consentVersion: null, currentVersion: '2026-11-30' } });
    expect(calls[0]?.path).toBe('/api/v1/me/device/sleep/settings');
  });

  test('donner l’accord envoie la version LUE', async () => {
    const settings = { consentedAt: '2026-11-30T08:00:00.000Z', consentVersion: '2026-12-01', currentVersion: '2026-12-01' };
    const { deps, calls } = transport({ ok: true, data: settings });
    expect(await saveSleepConsent(deps, { consented: true, version: '2026-12-01' })).toEqual({ ok: true, data: settings });
    expect(calls.map((call) => [call.method, call.body])).toEqual([['PUT', { consented: true, version: '2026-12-01' }]]);
  });

  test('le retirer n’envoie que le refus', async () => {
    const { deps, calls } = transport({ ok: true, data: { consentedAt: null, consentVersion: null, currentVersion: '2026-11-30' } });
    await saveSleepConsent(deps, { consented: false });
    expect(calls[0]?.body).toEqual({ consented: false });
  });

  test('l’accord ne vaut que daté ET sur la version courante', () => {
    expect(isSleepConsentCurrent({ consentedAt: '2026-11-30T08:00:00.000Z', consentVersion: '2026-11-30', currentVersion: '2026-11-30' })).toBe(true);
    expect(isSleepConsentCurrent({ consentedAt: '2026-11-30T08:00:00.000Z', consentVersion: '2026-11-01', currentVersion: '2026-11-30' })).toBe(false);
    expect(isSleepConsentCurrent({ consentedAt: null, consentVersion: '2026-11-30', currentVersion: '2026-11-30' })).toBe(false);
    expect(isSleepConsentCurrent(null)).toBe(false);
  });

  test('chaque refus a sa phrase : mineur, texte périmé, hors ligne, le reste', () => {
    expect(sleepConsentFailure({ ok: false, status: 403, error: 'x', code: 'SLEEP_CONSENT_MINOR' })).toBe('sleep.global.minor');
    expect(sleepConsentFailure({ ok: false, status: 400, error: 'x', code: 'SLEEP_CONSENT_VERSION_STALE' })).toBe('sleep.global.stale');
    expect(sleepConsentFailure({ ok: false, status: 0, error: 'x' })).toBe('sleep.settings.offline');
    expect(sleepConsentFailure({ ok: false, status: 503, error: 'x', code: 'SLEEP_BUSY' })).toBe('sleep.settings.busy');
    expect(sleepConsentFailure({ ok: false, status: 500, error: 'x' })).toBe('sleep.settings.failed');
  });
});

describe('l’accord PAR PERSONNE, `GET|PUT /relations/:userId/sleep/settings`', () => {
  test('faux tant que le serveur ne dit pas vrai', async () => {
    const { deps, calls } = transport({ ok: true, data: { userId: AWA } });
    expect(await loadSleepPersonSettings(deps, AWA)).toEqual({ ok: true, data: { shared: false } });
    expect(calls[0]?.path).toBe(`/api/v1/relations/${AWA}/sleep/settings`);
  });

  test('l’ouvrir part au serveur', async () => {
    const { deps, calls } = transport({ ok: true, data: { userId: AWA, shared: true, lockedByLevel: false } });
    expect(await saveSleepPersonSettings(deps, AWA, true)).toEqual({ ok: true, data: { shared: true } });
    expect(calls.map((call) => [call.method, call.body])).toEqual([['PUT', { shared: true }]]);
  });
});
