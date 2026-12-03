import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { BloodDistanceState } from '@meeshy/shared/types/blood-distance';
import { BLOOD_DISTANCE_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/blood-distance-event-names';

import type { ApiResult } from '@/lib/api/http';
import { persistableQuery } from '@/lib/api/query-client';
import type { SocketClient } from '@/lib/net/socket';

import { bindBloodDistanceLive } from './distance-live';
import { BLOOD_DISTANCE_QUERY_KEY, bloodDistanceOf, bloodDistancesOf, clearBloodDistance, receiveBloodDistance } from './distance-states';

/**
 * LA DISTANCE DE MES SANGS, REÇUE SUR CET ONGLET (#18752, PRX-01) — `blood-distance:updated` REMPLACE l'état gardé, un
 * état illisible RETIRE le précédent sans rien planter, `blood-distance:cleared` l'efface, un état dont `expiresAt` est
 * passé ne s'affiche plus, le rattrapage fait foi pour ce qui n'a pas bougé depuis la demande, mon propre état ne se
 * range jamais ici, rien ne part à la pastille et rien ne touche le disque.
 */

const ME = 'a'.repeat(24);
const AWA = 'b'.repeat(24);
const AUTRE = 'c'.repeat(24);
const T0 = Date.parse('2026-11-30T08:30:00.000Z');

const state = (overrides: Partial<BloodDistanceState> = {}): BloodDistanceState => ({
  userId: AWA,
  distance: { meters: 3200, bucket: 'km' },
  measuredAt: '2026-11-30T08:20:00.000Z',
  expiresAt: '2026-11-30T09:20:00.000Z',
  ...overrides,
});

function fakeSocket() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const socket = {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    emit: () => undefined,
    on: (event: string, handler: (payload: unknown) => void) => void handlers.set(event, (handlers.get(event) ?? new Set()).add(handler)),
    off: (event: string, handler: (payload: unknown) => void) => void handlers.get(event)?.delete(handler),
  } as unknown as SocketClient;
  const fire = (event: string, payload: unknown): void => handlers.get(event)?.forEach((handler) => handler(payload));
  const listeners = (): number => [...handlers.values()].reduce((sum, set) => sum + set.size, 0);
  return { socket, fire, listeners };
}

const noSnapshot = async (): Promise<ApiResult<readonly BloodDistanceState[]>> => ({ ok: true, data: [] });

function harness({
  snapshot = noSnapshot,
  client = new QueryClient(),
}: { readonly snapshot?: () => Promise<ApiResult<readonly BloodDistanceState[]>>; readonly client?: QueryClient } = {}) {
  const { socket, fire, listeners } = fakeSocket();
  const unbind = bindBloodDistanceLive({ socket, client, viewerId: () => ME, snapshot, now: () => T0 });
  return { client, fire, listeners, unbind };
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('la distance reçue', () => {
  test('les noms écoutés sont ceux du contrat', () => {
    expect(BLOOD_DISTANCE_SERVER_EVENTS.BLOOD_DISTANCE_UPDATED).toBe('blood-distance:updated');
    expect(BLOOD_DISTANCE_SERVER_EVENTS.BLOOD_DISTANCE_CLEARED).toBe('blood-distance:cleared');
  });

  test('`updated` range l’état, puis le REMPLACE', () => {
    const { client, fire } = harness();
    fire('blood-distance:updated', { userId: AWA, state: state({ distance: { meters: 400, bucket: 'meters' } }) });
    fire('blood-distance:updated', { userId: AWA, state: state() });
    expect(bloodDistanceOf(client, AWA, T0)?.distance).toEqual({ meters: 3200, bucket: 'km' });
  });

  test('un palier inconnu retire l’état précédent, sans lever', () => {
    const { client, fire } = harness();
    fire('blood-distance:updated', { userId: AWA, state: state() });
    expect(() => fire('blood-distance:updated', { userId: AWA, state: { ...state(), distance: { meters: 2, bucket: 'miles' } } })).not.toThrow();
    expect(bloodDistanceOf(client, AWA, T0)).toBeNull();
  });

  test('`cleared` retire l’entrée, et elle seule', () => {
    const { client, fire } = harness();
    fire('blood-distance:updated', { userId: AWA, state: state() });
    fire('blood-distance:updated', { userId: AUTRE, state: state({ userId: AUTRE }) });
    fire('blood-distance:cleared', { userId: AWA });
    expect(bloodDistanceOf(client, AWA, T0)).toBeNull();
    expect(Object.keys(bloodDistancesOf(client, T0))).toEqual([AUTRE]);
  });

  test('mon propre état ne se range jamais comme celui d’un autre', () => {
    const { client, fire } = harness();
    fire('blood-distance:updated', { userId: ME, state: state({ userId: ME }) });
    expect(bloodDistanceOf(client, ME, T0)).toBeNull();
  });

  test('un état dont `expiresAt` est passé ne s’affiche plus, même sans `cleared`', () => {
    const client = new QueryClient();
    receiveBloodDistance(client, state(), T0);
    const after = Date.parse('2026-11-30T09:20:00.000Z');
    expect(bloodDistanceOf(client, AWA, after - 1)).not.toBeNull();
    expect(bloodDistanceOf(client, AWA, after)).toBeNull();
    expect(bloodDistancesOf(client, after)).toEqual({});
  });

  test('un état déjà expiré à l’arrivée n’est pas rangé', () => {
    const client = new QueryClient();
    receiveBloodDistance(client, state({ expiresAt: '2026-11-30T08:00:00.000Z' }), T0);
    expect(Object.keys(client.getQueryData<Record<string, unknown>>(BLOOD_DISTANCE_QUERY_KEY) ?? {})).toEqual([]);
  });

  test('une charge sans personne ne touche à rien', () => {
    const { client, fire } = harness();
    fire('blood-distance:updated', { userId: AWA, state: state() });
    fire('blood-distance:updated', { state: state() });
    fire('blood-distance:cleared', { nope: true });
    expect(bloodDistanceOf(client, AWA, T0)).not.toBeNull();
  });

  test('débrancher retire les écouteurs', () => {
    const { listeners, unbind } = harness();
    expect(listeners()).toBe(2);
    unbind();
    expect(listeners()).toBe(0);
  });
});

describe('le disque', () => {
  test('la distance (une donnée de localisation dérivée) ne se persiste jamais : elle se reconstitue à chaque session', () => {
    expect(persistableQuery({ state: { status: 'success' }, queryKey: BLOOD_DISTANCE_QUERY_KEY })).toBe(false);
  });
});

describe('le rattrapage à chaque socket accrochée', () => {
  test('ce qui n’est plus servi disparaît, ce qui l’est remplace ce qui est tenu, et mon état reste dehors', async () => {
    const client = new QueryClient();
    receiveBloodDistance(client, state(), T0 - 1_000);
    receiveBloodDistance(client, state({ userId: AUTRE }), T0 - 1_000);
    harness({ client, snapshot: async () => ({ ok: true, data: [state({ userId: AUTRE, distance: { meters: 0, bucket: 'near' } }), state({ userId: ME })] }) });
    await flush();
    expect(bloodDistanceOf(client, AWA, T0)).toBeNull();
    expect(bloodDistanceOf(client, AUTRE, T0)?.distance.bucket).toBe('near');
    expect(bloodDistanceOf(client, ME, T0)).toBeNull();
  });

  test('un événement arrivé APRÈS la demande n’est ni écrasé, ni effacé, ni ressuscité', async () => {
    const pending: { resolve: (value: ApiResult<readonly BloodDistanceState[]>) => void } = { resolve: () => undefined };
    const client = new QueryClient();
    receiveBloodDistance(client, state({ userId: AUTRE }), T0);
    const { fire } = harness({ client, snapshot: () => new Promise((resolve) => (pending.resolve = resolve)) });
    fire('blood-distance:updated', { userId: AWA, state: state({ distance: { meters: 400, bucket: 'meters' } }) });
    fire('blood-distance:cleared', { userId: AUTRE });
    pending.resolve({ ok: true, data: [state(), state({ userId: AUTRE })] });
    await flush();
    expect(bloodDistanceOf(client, AWA, T0)?.distance.meters).toBe(400);
    expect(bloodDistanceOf(client, AUTRE, T0)).toBeNull();
  });

  test('un rattrapage en échec garde le cache : jamais vidé faute de réseau', async () => {
    const client = new QueryClient();
    receiveBloodDistance(client, state(), T0);
    harness({ client, snapshot: async () => ({ ok: false, status: 0, error: 'x' }) });
    await flush();
    expect(bloodDistanceOf(client, AWA, T0)).not.toBeNull();
  });

  test('clearBloodDistance retire une seule personne', () => {
    const client = new QueryClient();
    receiveBloodDistance(client, state(), T0);
    receiveBloodDistance(client, state({ userId: AUTRE }), T0);
    clearBloodDistance(client, AWA);
    expect(Object.keys(bloodDistancesOf(client, T0))).toEqual([AUTRE]);
  });
});
