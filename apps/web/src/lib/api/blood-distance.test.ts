import { describe, expect, test } from 'bun:test';

import { BLOOD_DISTANCE_BUCKETS } from '@meeshy/shared/types/blood-distance';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import {
  BLOOD_DISTANCE_BUCKETS_WEB,
  decodeBloodDistanceCleared,
  decodeBloodDistanceState,
  decodeBloodDistanceUpdated,
  loadBloodDistanceSnapshot,
} from './blood-distance';

/**
 * LA DISTANCE D'UN SANG, TELLE QUE LA PASSERELLE LA SERT (#18752, PRX-01) — un décodeur TOLÉRANT qui ne garde que les
 * quatre champs de `BloodDistanceState`, ignore un palier inconnu ou un nombre de mètres illisible, et retire l'état
 * tenu quand `blood-distance:updated` porte un état qu'il ne sait pas lire. Le client ne recalcule rien.
 */

const AWA = '65a1b2c3d4e5f60718293a4b';
const MEASURED = '2026-11-30T08:10:00.000Z';
const EXPIRES = '2026-11-30T09:10:00.000Z';

const served = (overrides: Record<string, unknown> = {}) => ({
  userId: AWA,
  distance: { meters: 3200, bucket: 'km' },
  measuredAt: MEASURED,
  expiresAt: EXPIRES,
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

describe('les paliers écrits en littéral sont ceux du contrat', () => {
  test('near, meters, km, dans l’ordre', () => {
    expect(BLOOD_DISTANCE_BUCKETS_WEB).toEqual(BLOOD_DISTANCE_BUCKETS);
  });
});

describe('decodeBloodDistanceState', () => {
  test('garde les quatre champs servis, et rien d’autre', () => {
    expect(decodeBloodDistanceState({ ...served(), latitude: 48.8, distance: { meters: 3200, bucket: 'km', raw: 3187.4 } })).toEqual(served());
  });

  test('chacun des trois paliers se lit', () => {
    expect(BLOOD_DISTANCE_BUCKETS.map((bucket) => decodeBloodDistanceState(served({ distance: { meters: 400, bucket } }))?.distance.bucket)).toEqual([...BLOOD_DISTANCE_BUCKETS]);
  });

  test('un palier inconnu est ignoré, sans lever', () => {
    expect(decodeBloodDistanceState(served({ distance: { meters: 400, bucket: 'miles' } }))).toBeNull();
    expect(decodeBloodDistanceState(served({ distance: { meters: 400 } }))).toBeNull();
  });

  test('des mètres négatifs, fractionnaires ou absents sont ignorés', () => {
    expect(decodeBloodDistanceState(served({ distance: { meters: -100, bucket: 'meters' } }))).toBeNull();
    expect(decodeBloodDistanceState(served({ distance: { meters: 312.5, bucket: 'meters' } }))).toBeNull();
    expect(decodeBloodDistanceState(served({ distance: { meters: '400', bucket: 'meters' } }))).toBeNull();
    expect(decodeBloodDistanceState(served({ distance: null }))).toBeNull();
  });

  test('une date illisible ou une personne absente est ignorée', () => {
    expect(decodeBloodDistanceState(served({ expiresAt: 'demain' }))).toBeNull();
    expect(decodeBloodDistanceState(served({ measuredAt: undefined }))).toBeNull();
    expect(decodeBloodDistanceState(served({ userId: '' }))).toBeNull();
    expect(decodeBloodDistanceState('3,2 km')).toBeNull();
  });
});

describe('les événements', () => {
  test('`updated` porte l’état servi', () => {
    expect(decodeBloodDistanceUpdated({ userId: AWA, state: served() })).toEqual({ userId: AWA, state: served() });
  });

  test('`updated` illisible pour une personne nommée RETIRE l’état (state: null)', () => {
    expect(decodeBloodDistanceUpdated({ userId: AWA, state: served({ distance: { meters: 1, bucket: 'yards' } }) })).toEqual({ userId: AWA, state: null });
    expect(decodeBloodDistanceUpdated({ userId: AWA, state: served({ userId: '65a1b2c3d4e5f60718293a4c' }) })).toEqual({ userId: AWA, state: null });
  });

  test('sans personne : rien', () => {
    expect(decodeBloodDistanceUpdated({ state: served() })).toBeNull();
    expect(decodeBloodDistanceCleared({})).toBeNull();
    expect(decodeBloodDistanceCleared(null)).toBeNull();
  });

  test('`cleared` nomme la personne', () => {
    expect(decodeBloodDistanceCleared({ userId: AWA })).toEqual({ userId: AWA });
  });
});

describe('loadBloodDistanceSnapshot', () => {
  test('lit `GET /relations/distances` et garde les états lisibles', async () => {
    const { deps, calls } = transport({ ok: true, data: { items: [served(), served({ distance: { meters: 0, bucket: 'parsec' } })] } });
    const result = await loadBloodDistanceSnapshot(deps);
    expect(calls.map(({ method, path }) => ({ method, path }))).toEqual([{ method: 'GET', path: '/api/v1/relations/distances' }]);
    expect(result).toEqual({ ok: true, data: [served()] });
  });

  test('une liste absente vaut une liste vide (la position du Sang n’est pas activée)', async () => {
    const { deps } = transport({ ok: true, data: {} });
    expect(await loadBloodDistanceSnapshot(deps)).toEqual({ ok: true, data: [] });
  });

  test('un échec remonte tel quel', async () => {
    const failure = { ok: false as const, status: 0, error: 'hors ligne' };
    const { deps } = transport(failure);
    expect(await loadBloodDistanceSnapshot(deps)).toEqual(failure);
  });
});
