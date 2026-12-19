import { describe, expect, test } from 'bun:test';

import { MOTION_MODES } from '@meeshy/shared/types/motion';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import {
  MOTION_MODES_WEB,
  decodeMotionCleared,
  decodeMotionState,
  decodeMotionUpdated,
  loadMotionEmitterSettings,
  loadMotionPersonSettings,
  loadMotionSnapshot,
  motionSettingsFailure,
  saveMotionEmitterSettings,
  saveMotionPersonSettings,
} from './motion';

/**
 * LE MODE DE DÉPLACEMENT, TEL QUE LA PASSERELLE LE SERT (#18742, TEL-06) — un décodeur TOLÉRANT qui ne garde que les
 * quatre champs de `MotionState` et ignore un mode inconnu, la coupure GLOBALE (vraie par défaut, comme « en appel »)
 * et l'accord PAR PERSONNE (faux tant que le serveur ne dit pas vrai). Le web ne LIT rien : aucune API de navigateur
 * ne classe l'activité de façon fiable, il n'y a donc ni rapport ni décision d'envoi ici.
 */

const AWA = '65a1b2c3d4e5f60718293a4b';
const SINCE = '2026-11-30T08:10:00.000Z';
const EXPIRES = '2026-11-30T08:51:00.000Z';

const served = (overrides: Record<string, unknown> = {}) => ({ userId: AWA, mode: 'automotive', since: SINCE, expiresAt: EXPIRES, ...overrides });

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

describe('les modes écrits en littéral sont ceux du contrat', () => {
  test('les cinq modes, dans l’ordre', () => {
    expect(MOTION_MODES_WEB).toEqual(MOTION_MODES);
  });
});

describe('decodeMotionState', () => {
  test('garde les quatre champs servis, et rien d’autre', () => {
    expect(decodeMotionState({ ...served(), confidence: 'high', speed: 42, latitude: 48.8 })).toEqual(served());
  });

  test('chacun des cinq modes se lit', () => {
    expect(MOTION_MODES.map((mode) => decodeMotionState(served({ mode }))?.mode)).toEqual([...MOTION_MODES]);
  });

  test('un mode inconnu est ignoré, sans lever', () => {
    expect(decodeMotionState(served({ mode: 'flying' }))).toBeNull();
    expect(decodeMotionState(served({ mode: undefined }))).toBeNull();
  });

  test('un champ manquant ou une date illisible : rien', () => {
    expect(decodeMotionState(served({ since: 'hier' }))).toBeNull();
    expect(decodeMotionState(served({ expiresAt: undefined }))).toBeNull();
    expect(decodeMotionState(served({ userId: '' }))).toBeNull();
    expect(decodeMotionState(null)).toBeNull();
    expect(decodeMotionState([served()])).toBeNull();
  });
});

describe('les événements', () => {
  test('motion:updated porte l’état de la même personne', () => {
    expect(decodeMotionUpdated({ userId: AWA, state: served() })).toEqual({ userId: AWA, state: served() });
  });

  test('motion:updated dont l’état est illisible ou d’une autre personne : l’état tenu se retire', () => {
    expect(decodeMotionUpdated({ userId: AWA, state: served({ userId: 'c'.repeat(24) }) })).toEqual({ userId: AWA, state: null });
    expect(decodeMotionUpdated({ userId: AWA, state: 'n’importe quoi' })).toEqual({ userId: AWA, state: null });
    expect(decodeMotionUpdated({ userId: AWA })).toEqual({ userId: AWA, state: null });
  });

  test('motion:updated d’un mode inconnu se lit comme « plus rien à montrer » pour cette personne', () => {
    expect(decodeMotionUpdated({ userId: AWA, state: served({ mode: 'teleporting' }) })).toEqual({ userId: AWA, state: null });
  });

  test('motion:updated sans personne : rien', () => {
    expect(decodeMotionUpdated({ state: served() })).toBeNull();
  });

  test('motion:cleared', () => {
    expect(decodeMotionCleared({ userId: AWA })).toEqual({ userId: AWA });
    expect(decodeMotionCleared({})).toBeNull();
  });
});

describe('le rattrapage', () => {
  test('GET /relations/motion, un état illisible est sauté', async () => {
    const { deps, calls } = transport({ ok: true, data: { items: [served(), served({ mode: 'swimming' }), 'n’importe quoi'] } });
    expect(await loadMotionSnapshot(deps)).toEqual({ ok: true, data: [served()] });
    expect(calls).toEqual([{ method: 'GET', path: '/api/v1/relations/motion' }]);
  });

  test('un refus remonte tel quel', async () => {
    const { deps } = transport({ ok: false, status: 503, error: 'occupé' });
    expect(await loadMotionSnapshot(deps)).toEqual({ ok: false, status: 503, error: 'occupé' });
  });
});

describe('la coupure globale', () => {
  test('vraie par défaut : un champ absent ne la coupe pas', async () => {
    const { deps, calls } = transport({ ok: true, data: {} });
    expect(await loadMotionEmitterSettings(deps)).toEqual({ ok: true, data: { sharingEnabled: true } });
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/api/v1/me/device/motion/settings' });
  });

  test('couper envoie le seul booléen', async () => {
    const { deps, calls } = transport({ ok: true, data: { sharingEnabled: false } });
    expect(await saveMotionEmitterSettings(deps, false)).toEqual({ ok: true, data: { sharingEnabled: false } });
    expect(calls).toEqual([{ method: 'PUT', path: '/api/v1/me/device/motion/settings', body: { sharingEnabled: false } }]);
  });
});

describe('l’accord par personne', () => {
  test('faux tant que le serveur ne dit pas vrai', async () => {
    const { deps, calls } = transport({ ok: true, data: { userId: AWA, lockedByLevel: false } });
    expect(await loadMotionPersonSettings(deps, AWA)).toEqual({ ok: true, data: { shared: false } });
    expect(calls[0]).toMatchObject({ method: 'GET', path: `/api/v1/relations/${AWA}/motion/settings` });
  });

  test('l’allumer envoie `shared: true`', async () => {
    const { deps, calls } = transport({ ok: true, data: { userId: AWA, shared: true } });
    expect(await saveMotionPersonSettings(deps, AWA, true)).toEqual({ ok: true, data: { shared: true } });
    expect(calls).toEqual([{ method: 'PUT', path: `/api/v1/relations/${AWA}/motion/settings`, body: { shared: true } }]);
  });
});

describe('motionSettingsFailure', () => {
  test('le code de la passerelle, puis la coupure du réseau, puis le reste', () => {
    expect(motionSettingsFailure({ ok: false, status: 503, error: 'x', code: 'MOTION_BUSY' })).toBe('motion.settings.busy');
    expect(motionSettingsFailure({ ok: false, status: 0, error: 'x' })).toBe('motion.settings.offline');
    expect(motionSettingsFailure({ ok: false, status: 500, error: 'x' })).toBe('motion.settings.failed');
  });
});
