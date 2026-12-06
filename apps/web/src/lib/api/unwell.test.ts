import { describe, expect, test } from 'bun:test';

import { CIRCLE_SIGNAL_CLEARED_PUSH_TYPE, CIRCLE_SIGNAL_PUSH_TYPE, UNWELL_CLEARED_REASONS, UNWELL_CONSENT_VERSION } from '@meeshy/shared/types/unwell';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import {
  CIRCLE_SIGNAL_PUSH_TYPES_WEB,
  UNWELL_CLEARED_REASONS_WEB,
  UNWELL_CONSENT_VERSION_WEB,
  clearUnwell,
  declareUnwell,
  decodeUnwellCleared,
  decodeUnwellDeclared,
  decodeUnwellState,
  isUnwellConsentCurrent,
  loadUnwellConsent,
  loadUnwellPersonSettings,
  loadUnwellSnapshot,
  saveUnwellConsent,
  saveUnwellPersonSettings,
  unwellFailure,
} from './unwell';

/**
 * « JE NE ME SENS PAS BIEN », TEL QUE LA PASSERELLE LE SERT (#18749, SAN-02) — un état FERMÉ (`{ state: 'unwell' }`, rien
 * d'autre ne part), un décodeur qui ne garde que les trois champs de `UnwellState`, une annonce ou une raison inconnue
 * qui s'ignore sans perdre l'événement, l'accord GLOBAL versionné, et le réglage PAR PERSONNE.
 */

const AWA = '65a1b2c3d4e5f60718293a4b';
const SINCE = '2026-11-30T13:10:00.000Z';
const EXPIRES = '2026-12-01T01:10:00.000Z';

const served = (overrides: Record<string, unknown> = {}) => ({ userId: AWA, since: SINCE, expiresAt: EXPIRES, ...overrides });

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
  test('raisons de levée, version du texte d’accord, types de push neutres', () => {
    expect(UNWELL_CLEARED_REASONS_WEB).toEqual(UNWELL_CLEARED_REASONS);
    expect(UNWELL_CONSENT_VERSION_WEB).toBe(UNWELL_CONSENT_VERSION);
    expect(CIRCLE_SIGNAL_PUSH_TYPES_WEB).toEqual({ declared: CIRCLE_SIGNAL_PUSH_TYPE, cleared: CIRCLE_SIGNAL_CLEARED_PUSH_TYPE });
  });
});

describe('decodeUnwellState', () => {
  test('garde les trois champs servis, et rien d’autre', () => {
    expect(decodeUnwellState({ ...served(), symptom: 'nausée', note: 'texte' })).toEqual(served());
  });

  test('un état illisible ne vaut rien', () => {
    expect(decodeUnwellState(served({ since: 'hier' }))).toBeNull();
    expect(decodeUnwellState(served({ userId: '' }))).toBeNull();
    expect(decodeUnwellState(null)).toBeNull();
  });
});

describe('unwell:declared', () => {
  test('l’annonce servie traverse', () => {
    expect(decodeUnwellDeclared({ userId: AWA, state: served(), announcement: { kind: 'declared', at: SINCE } })).toEqual({
      userId: AWA,
      state: served(),
      announcement: { kind: 'declared', at: SINCE },
    });
  });

  test('une annonce d’un genre inconnu s’ignore, l’état reste', () => {
    expect(decodeUnwellDeclared({ userId: AWA, state: served(), announcement: { kind: 'worse', at: SINCE } })).toEqual({ userId: AWA, state: served() });
  });

  test('un état d’une autre personne ou illisible ne vaut rien', () => {
    expect(decodeUnwellDeclared({ userId: AWA, state: served({ userId: 'c'.repeat(24) }) })).toBeNull();
    expect(decodeUnwellDeclared({ userId: AWA, state: { since: 'x' } })).toBeNull();
  });
});

describe('unwell:cleared', () => {
  test('les deux raisons du contrat traversent', () => {
    expect(decodeUnwellCleared({ userId: AWA, reason: 'better' })).toEqual({ userId: AWA, reason: 'better' });
    expect(decodeUnwellCleared({ userId: AWA, reason: 'withdrawn' })).toEqual({ userId: AWA, reason: 'withdrawn' });
  });

  test('une raison inconnue s’ignore, l’effacement reste', () => {
    expect(decodeUnwellCleared({ userId: AWA, reason: 'expired-early' })).toEqual({ userId: AWA });
    expect(decodeUnwellCleared({ userId: AWA })).toEqual({ userId: AWA });
  });

  test('sans personne, rien', () => {
    expect(decodeUnwellCleared({ reason: 'better' })).toBeNull();
  });
});

describe('le rattrapage', () => {
  test('`GET /relations/unwell`, les états lisibles seulement', async () => {
    const { deps, calls } = transport({ ok: true, data: { items: [served(), { userId: AWA }] } });
    expect(await loadUnwellSnapshot(deps)).toEqual({ ok: true, data: [served()] });
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/api/v1/relations/unwell' });
  });
});

describe('le geste', () => {
  test('déclarer n’envoie qu’un état fermé', async () => {
    const { deps, calls } = transport({ ok: true, data: { recorded: true, since: SINCE, expiresAt: EXPIRES, servedCount: 3 } });
    expect(await declareUnwell(deps)).toEqual({ ok: true, data: { recorded: true, since: SINCE, expiresAt: EXPIRES, servedCount: 3 } });
    expect(calls[0]).toEqual({ method: 'POST', path: '/api/v1/me/health/unwell', body: { state: 'unwell' } });
  });

  test('un accusé sans heure lisible est une panne, jamais un état inventé', async () => {
    const { deps } = transport({ ok: true, data: { recorded: true } });
    expect((await declareUnwell(deps)).ok).toBe(false);
  });

  test('« Ça va mieux » : `DELETE /me/health/unwell`', async () => {
    const { deps, calls } = transport({ ok: true, data: { cleared: true } });
    expect(await clearUnwell(deps)).toEqual({ ok: true, data: { cleared: true } });
    expect(calls[0]).toMatchObject({ method: 'DELETE', path: '/api/v1/me/health/unwell' });
  });
});

describe('l’accord global', () => {
  test('jamais présumé : un champ absent ne vaut pas accord', async () => {
    const { deps } = transport({ ok: true, data: {} });
    const result = await loadUnwellConsent(deps);
    expect(result).toEqual({ ok: true, data: { consentedAt: null, consentVersion: null, currentVersion: UNWELL_CONSENT_VERSION_WEB } });
    expect(isUnwellConsentCurrent(result.ok ? result.data : null)).toBe(false);
  });

  test('daté ET sur la version courante, sinon il faut le redemander', () => {
    expect(isUnwellConsentCurrent({ consentedAt: SINCE, consentVersion: '2026-11-30', currentVersion: '2026-11-30' })).toBe(true);
    expect(isUnwellConsentCurrent({ consentedAt: SINCE, consentVersion: '2026-10-01', currentVersion: '2026-11-30' })).toBe(false);
    expect(isUnwellConsentCurrent(null)).toBe(false);
  });

  test('donner l’accord porte la version lue ; le retirer, seulement le refus', async () => {
    const given = { consentedAt: SINCE, consentVersion: '2026-11-30', currentVersion: '2026-11-30' };
    const { deps, calls } = transport({ ok: true, data: given });
    await saveUnwellConsent(deps, { consented: true, version: '2026-11-30' });
    await saveUnwellConsent(deps, { consented: false });
    expect(calls.map((call) => [call.method, call.path, call.body])).toEqual([
      ['PUT', '/api/v1/me/health/unwell/settings', { consented: true, version: '2026-11-30' }],
      ['PUT', '/api/v1/me/health/unwell/settings', { consented: false }],
    ]);
  });
});

describe('les refus nommés', () => {
  test('le code de la passerelle d’abord, puis le réseau, puis le reste', () => {
    expect(unwellFailure({ ok: false, status: 403, error: 'x', code: 'UNWELL_CONSENT_MINOR' })).toBe('unwell.problem.minor');
    expect(unwellFailure({ ok: false, status: 400, error: 'x', code: 'UNWELL_CONSENT_VERSION_STALE' })).toBe('unwell.problem.stale');
    expect(unwellFailure({ ok: false, status: 403, error: 'x', code: 'UNWELL_CONSENT_REQUIRED' })).toBe('unwell.problem.consentRequired');
    expect(unwellFailure({ ok: false, status: 503, error: 'x', code: 'UNWELL_BUSY' })).toBe('unwell.problem.busy');
    expect(unwellFailure({ ok: false, status: 0, error: 'x' })).toBe('unwell.problem.offline');
    expect(unwellFailure({ ok: false, status: 500, error: 'x' })).toBe('unwell.problem.failed');
  });
});

describe('le réglage par personne', () => {
  test('faux tant que le serveur ne dit pas vrai', async () => {
    const { deps, calls } = transport({ ok: true, data: { userId: AWA, lockedByLevel: false } });
    expect(await loadUnwellPersonSettings(deps, AWA)).toEqual({ ok: true, data: { shared: false } });
    expect(calls[0]).toMatchObject({ method: 'GET', path: `/api/v1/relations/${AWA}/unwell/settings` });
  });

  test('exclure une personne part en `{ shared: false }`', async () => {
    const { deps, calls } = transport({ ok: true, data: { userId: AWA, shared: false, lockedByLevel: false } });
    expect(await saveUnwellPersonSettings(deps, AWA, false)).toEqual({ ok: true, data: { shared: false } });
    expect(calls[0]).toEqual({ method: 'PUT', path: `/api/v1/relations/${AWA}/unwell/settings`, body: { shared: false } });
  });
});
