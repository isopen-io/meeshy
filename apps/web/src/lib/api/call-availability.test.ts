import { describe, expect, test } from 'bun:test';

import { CALL_AVAILABILITY_CLEARED_REASONS, CALL_AVAILABILITY_ENDED_PUSH_TYPE, CALL_AVAILABILITY_PUSH_TYPE } from '@meeshy/shared/types/call-availability';

import {
  CALL_AVAILABILITY_CLEARED_REASONS_WEB,
  CALL_AVAILABILITY_PUSH_TYPES_WEB,
  callAvailabilityFailure,
  clearCallAvailability,
  decodeCallAvailabilityCleared,
  decodeCallAvailabilityState,
  decodeCallAvailabilityUpdated,
  loadCallAvailabilityPersonSettings,
  loadCallAvailabilitySnapshot,
  loadMyCallAvailability,
  saveCallAvailabilityPersonSettings,
  setCallAvailability,
} from './call-availability';
import type { ApiResult, HttpRequest, HttpTransport } from './http';

/**
 * « DISPO POUR UN APPEL », TEL QUE LA PASSERELLE LE SERT (#18743, TEL-07) — une durée FERMÉE et le fuseau, rien d'autre ;
 * un décodeur qui ne garde que les trois champs de l'état ; une annonce ou une raison inconnue qui s'ignore sans perdre
 * l'événement ; mon propre statut relu ; le réglage PAR PERSONNE, servi par défaut.
 */

const AWA = '65a1b2c3d4e5f60718293a4b';
const SINCE = '2026-12-04T17:30:00.000Z';
const UNTIL = '2026-12-04T18:30:00.000Z';

const served = (overrides: Record<string, unknown> = {}) => ({ userId: AWA, since: SINCE, until: UNTIL, ...overrides });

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
  test('raisons d’extinction et types de push', () => {
    expect(CALL_AVAILABILITY_CLEARED_REASONS_WEB).toEqual(CALL_AVAILABILITY_CLEARED_REASONS);
    expect(CALL_AVAILABILITY_PUSH_TYPES_WEB).toEqual({ available: CALL_AVAILABILITY_PUSH_TYPE, ended: CALL_AVAILABILITY_ENDED_PUSH_TYPE });
  });
});

describe('decodeCallAvailabilityState', () => {
  test('garde les trois champs servis, et rien d’autre', () => {
    expect(decodeCallAvailabilityState({ ...served(), note: 'appelle-moi', phone: '+33' })).toEqual(served());
  });

  test('un état illisible ne vaut rien', () => {
    expect(decodeCallAvailabilityState(served({ until: 'demain' }))).toBeNull();
    expect(decodeCallAvailabilityState(served({ userId: '' }))).toBeNull();
    expect(decodeCallAvailabilityState(served({ since: undefined }))).toBeNull();
    expect(decodeCallAvailabilityState('x')).toBeNull();
  });
});

describe('call-availability:updated', () => {
  test('l’annonce servie est gardée', () => {
    expect(decodeCallAvailabilityUpdated({ userId: AWA, state: served(), announcement: { kind: 'available', at: SINCE } })).toEqual({
      userId: AWA,
      state: served(),
      announcement: { kind: 'available', at: SINCE },
    });
  });

  test('une annonce inconnue s’ignore, l’événement reste', () => {
    expect(decodeCallAvailabilityUpdated({ userId: AWA, state: served(), announcement: { kind: 'busy', at: SINCE } })).toEqual({ userId: AWA, state: served() });
  });

  test('un état illisible, ou qui nomme une autre personne, ne vaut rien', () => {
    expect(decodeCallAvailabilityUpdated({ userId: AWA, state: served({ until: 'x' }) })).toBeNull();
    expect(decodeCallAvailabilityUpdated({ userId: AWA, state: served({ userId: 'c'.repeat(24) }) })).toBeNull();
  });
});

describe('call-availability:cleared', () => {
  test('raison connue gardée, raison inconnue ignorée, sans personne rien', () => {
    expect(decodeCallAvailabilityCleared({ userId: AWA, reason: 'ended' })).toEqual({ userId: AWA, reason: 'ended' });
    expect(decodeCallAvailabilityCleared({ userId: AWA, reason: 'expired' })).toEqual({ userId: AWA });
    expect(decodeCallAvailabilityCleared({ reason: 'ended' })).toBeNull();
  });
});

describe('le rattrapage', () => {
  test('GET /relations/call-availability, les lignes illisibles tombent', async () => {
    const { deps, calls } = transport({ ok: true, data: { items: [served(), served({ until: 'x' })] } });
    expect(await loadCallAvailabilitySnapshot(deps)).toEqual({ ok: true, data: [served()] });
    expect(calls).toEqual([{ method: 'GET', path: '/api/v1/relations/call-availability' }]);
  });
});

describe('mon statut', () => {
  test('la pose porte la durée FERMÉE et le fuseau, rien d’autre', async () => {
    const { deps, calls } = transport({ ok: true, data: { recorded: true, since: SINCE, availableUntil: UNTIL, servedCount: 4 } });
    expect(await setCallAvailability(deps, { until: 'hour', timezone: 'Europe/Paris' })).toEqual({
      ok: true,
      data: { recorded: true, since: SINCE, availableUntil: UNTIL, servedCount: 4 },
    });
    expect(calls).toEqual([{ method: 'PUT', path: '/api/v1/me/call-availability', body: { until: 'hour', timezone: 'Europe/Paris' } }]);
  });

  test('un accusé illisible est un échec', async () => {
    const { deps } = transport({ ok: true, data: { recorded: true, since: SINCE } });
    expect((await setCallAvailability(deps, { until: 'evening', timezone: 'Europe/Paris' })).ok).toBe(false);
  });

  test('l’extinction', async () => {
    const { deps, calls } = transport({ ok: true, data: { cleared: true } });
    expect(await clearCallAvailability(deps)).toEqual({ ok: true, data: { cleared: true } });
    expect(calls).toEqual([{ method: 'DELETE', path: '/api/v1/me/call-availability' }]);
  });

  test('relu sur cet appareil : posé, ou rien', async () => {
    expect(await loadMyCallAvailability(transport({ ok: true, data: { available: true, since: SINCE, availableUntil: UNTIL } }).deps)).toEqual({
      ok: true,
      data: { since: SINCE, until: UNTIL },
    });
    expect(await loadMyCallAvailability(transport({ ok: true, data: { available: false, since: null, availableUntil: null } }).deps)).toEqual({ ok: true, data: null });
  });
});

describe('le réglage par personne', () => {
  test('servi par défaut : seul un « false » explicite exclut', async () => {
    expect(await loadCallAvailabilityPersonSettings(transport({ ok: true, data: { userId: AWA, shared: false } }).deps, AWA)).toEqual({ ok: true, data: { shared: false } });
    expect(await loadCallAvailabilityPersonSettings(transport({ ok: true, data: { userId: AWA, shared: true } }).deps, AWA)).toEqual({ ok: true, data: { shared: true } });
    expect(await loadCallAvailabilityPersonSettings(transport({ ok: true, data: {} }).deps, AWA)).toEqual({ ok: true, data: { shared: true } });
  });

  test('l’écriture porte le seul booléen', async () => {
    const { deps, calls } = transport({ ok: true, data: { userId: AWA, shared: false } });
    await saveCallAvailabilityPersonSettings(deps, AWA, false);
    expect(calls).toEqual([{ method: 'PUT', path: `/api/v1/relations/${AWA}/call-availability/settings`, body: { shared: false } }]);
  });
});

describe('la phrase d’un refus', () => {
  test('verrou pris, hors ligne, le reste', () => {
    expect(callAvailabilityFailure({ ok: false, status: 503, error: 'x', code: 'CALL_AVAILABILITY_BUSY' })).toBe('callAvailability.problem.busy');
    expect(callAvailabilityFailure({ ok: false, status: 0, error: 'x' })).toBe('callAvailability.problem.offline');
    expect(callAvailabilityFailure({ ok: false, status: 400, error: 'x' })).toBe('callAvailability.problem.failed');
  });
});
