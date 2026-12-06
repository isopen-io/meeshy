import { describe, expect, test } from 'bun:test';

import { ACTIVITY_CONFIG, ACTIVITY_CONSENT_VERSION } from '@meeshy/shared/types/activity';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import {
  STEPS_CONSENT_VERSION_WEB,
  STEPS_GRACE_AFTER_MIDNIGHT_MINUTES_WEB,
  decodeStepsCleared,
  decodeStepsState,
  decodeStepsUpdated,
  isStepsConsentCurrent,
  loadStepsConsent,
  loadStepsPersonSettings,
  loadStepsSnapshot,
  saveStepsConsent,
  saveStepsPersonSettings,
  stepsFailure,
} from './steps';

/**
 * MES PAS DU JOUR, TELS QUE LA PASSERELLE LES SERT (#18750, SAN-04 ; contrat `packages/shared/types/activity.ts`) — le
 * web ne LIT aucun podomètre : il décode l'état servi d'un Sang (le jour, les pas, la distance si connue, le dernier
 * changement, la fin de service), porte l'accord GLOBAL versionné et le réglage PAR PERSONNE. Décodeurs tolérants : un
 * champ inconnu s'ignore, une distance illisible est absente, un état illisible ne vaut rien.
 */

const AWA = '65a1b2c3d4e5f60718293a4b';

const served = (overrides: Record<string, unknown> = {}) => ({
  userId: AWA,
  day: '2026-12-04',
  steps: 6400,
  distanceMeters: 4200,
  updatedAt: '2026-12-04T15:20:00.000Z',
  expiresAt: '2026-12-05T01:00:00.000Z',
  ...overrides,
});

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
  test('la version du texte d’accord et la grâce après minuit', () => {
    expect(STEPS_CONSENT_VERSION_WEB).toBe(ACTIVITY_CONSENT_VERSION);
    expect(STEPS_GRACE_AFTER_MIDNIGHT_MINUTES_WEB).toBe(ACTIVITY_CONFIG.graceAfterMidnightMinutes);
  });
});

describe('decodeStepsState', () => {
  test('garde les six champs servis, et rien d’autre', () => {
    expect(decodeStepsState({ ...served(), heartRate: 80, route: [] })).toEqual(served());
  });

  test('sans distance servie, la distance est absente', () => {
    const { distanceMeters: _omitted, ...withoutDistance } = served();
    expect(decodeStepsState(withoutDistance)).toEqual(withoutDistance);
  });

  test('une distance illisible est absente, l’état reste', () => {
    const { distanceMeters: _omitted, ...withoutDistance } = served();
    expect(decodeStepsState(served({ distanceMeters: '4,2 km' }))).toEqual(withoutDistance);
    expect(decodeStepsState(served({ distanceMeters: -100 }))).toEqual(withoutDistance);
  });

  test('un état illisible ne vaut rien', () => {
    expect(decodeStepsState(served({ steps: '6400' }))).toBeNull();
    expect(decodeStepsState(served({ steps: 12.5 }))).toBeNull();
    expect(decodeStepsState(served({ steps: -1 }))).toBeNull();
    expect(decodeStepsState(served({ day: 'aujourd’hui' }))).toBeNull();
    expect(decodeStepsState(served({ expiresAt: 'demain' }))).toBeNull();
    expect(decodeStepsState(served({ userId: '' }))).toBeNull();
    expect(decodeStepsState(null)).toBeNull();
  });
});

describe('activity:updated et activity:cleared', () => {
  test('l’état servi traverse', () => {
    expect(decodeStepsUpdated({ userId: AWA, state: served() })).toEqual({ userId: AWA, state: served() });
  });

  test('un état d’une autre personne ou illisible ne vaut rien', () => {
    expect(decodeStepsUpdated({ userId: AWA, state: served({ userId: 'c'.repeat(24) }) })).toBeNull();
    expect(decodeStepsUpdated({ userId: AWA, state: { steps: 'beaucoup' } })).toBeNull();
  });

  test('l’effacement ne porte que la personne', () => {
    expect(decodeStepsCleared({ userId: AWA, reason: 'withdrawn' })).toEqual({ userId: AWA });
    expect(decodeStepsCleared({})).toBeNull();
  });
});

describe('le rattrapage', () => {
  test('`GET /relations/activity` : les états lisibles, les autres tombent', async () => {
    const { deps, calls } = transport({ ok: true, data: { items: [served(), { userId: AWA }] } });
    expect(await loadStepsSnapshot(deps)).toEqual({ ok: true, data: [served()] });
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/api/v1/relations/activity' });
  });

  test('une réponse sans liste ne vaut aucun état', async () => {
    const { deps } = transport({ ok: true, data: {} });
    expect(await loadStepsSnapshot(deps)).toEqual({ ok: true, data: [] });
  });
});

describe('l’accord global', () => {
  test('se lit, et ne vaut que daté ET donné sur la version COURANTE', async () => {
    const given = { consentedAt: '2026-12-04T08:00:00.000Z', consentVersion: '2026-12-04', currentVersion: '2026-12-04' };
    const { deps, calls } = transport({ ok: true, data: given });
    const result = await loadStepsConsent(deps);
    expect(result).toEqual({ ok: true, data: given });
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/api/v1/me/device/activity/settings' });
    expect(isStepsConsentCurrent(given)).toBe(true);
    expect(isStepsConsentCurrent({ ...given, consentVersion: '2026-11-01' })).toBe(false);
    expect(isStepsConsentCurrent({ ...given, consentedAt: null })).toBe(false);
    expect(isStepsConsentCurrent(null)).toBe(false);
  });

  test('donner l’accord porte la version lue ; le retirer, le seul refus', async () => {
    const { deps, calls } = transport({ ok: true, data: { consentedAt: null, consentVersion: null, currentVersion: '2026-12-04' } });
    await saveStepsConsent(deps, { consented: true, version: '2026-12-04' });
    await saveStepsConsent(deps, { consented: false });
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([
      ['PUT', '/api/v1/me/device/activity/settings', { consented: true, version: '2026-12-04' }],
      ['PUT', '/api/v1/me/device/activity/settings', { consented: false }],
    ]);
  });
});

describe('le réglage par personne', () => {
  test('se lit et s’écrit à l’adresse de la personne ; faux tant que le serveur ne dit pas vrai', async () => {
    const yes = transport({ ok: true, data: { userId: AWA, shared: true, lockedByLevel: false } });
    expect(await loadStepsPersonSettings(yes.deps, AWA)).toEqual({ ok: true, data: { shared: true } });
    expect(yes.calls[0]).toMatchObject({ method: 'GET', path: `/api/v1/relations/${AWA}/activity/settings` });
    const no = transport({ ok: true, data: {} });
    expect(await saveStepsPersonSettings(no.deps, AWA, false)).toEqual({ ok: true, data: { shared: false } });
    expect(no.calls[0]).toMatchObject({ method: 'PUT', path: `/api/v1/relations/${AWA}/activity/settings`, body: { shared: false } });
  });
});

describe('la phrase d’un refus', () => {
  test('le code de la passerelle d’abord, puis la coupure du réseau, puis le reste', () => {
    expect(stepsFailure({ ok: false, status: 403, error: 'x', code: 'ACTIVITY_CONSENT_MINOR' })).toBe('steps.problem.minor');
    expect(stepsFailure({ ok: false, status: 400, error: 'x', code: 'ACTIVITY_CONSENT_VERSION_STALE' })).toBe('steps.problem.stale');
    expect(stepsFailure({ ok: false, status: 503, error: 'x', code: 'ACTIVITY_BUSY' })).toBe('steps.problem.busy');
    expect(stepsFailure({ ok: false, status: 0, error: 'hors ligne' })).toBe('steps.problem.offline');
    expect(stepsFailure({ ok: false, status: 500, error: 'x' })).toBe('steps.problem.failed');
  });
});
