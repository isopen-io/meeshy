import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { MotionState } from '@meeshy/shared/types/motion';
import { MOTION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/motion-event-names';

import type { ApiResult } from '@/lib/api/http';
import { persistableQuery } from '@/lib/api/query-client';
import type { SocketClient } from '@/lib/net/socket';

import { bindMotionLive } from './motion-live';
import { MOTION_STATES_QUERY_KEY, clearMotionState, motionStateOf, motionStatesOf, receiveMotionState } from './motion-states';

/**
 * LE MODE DE DÉPLACEMENT DE MES SANGS, REÇU SUR CET ONGLET (#18742, TEL-06) — `motion:updated` REMPLACE l'état gardé,
 * un mode inconnu RETIRE le précédent sans rien planter, `motion:cleared` l'efface, un état dont `expiresAt` est passé
 * ne s'affiche plus, le rattrapage fait foi pour ce qui n'a pas bougé depuis la demande, mon propre état ne se range
 * jamais ici, rien ne part à la pastille (changer de mode n'est pas un événement) et rien ne touche le disque.
 */

const ME = 'a'.repeat(24);
const AWA = 'b'.repeat(24);
const AUTRE = 'c'.repeat(24);
const T0 = Date.parse('2026-11-30T08:30:00.000Z');

const state = (overrides: Partial<MotionState> = {}): MotionState => ({
  userId: AWA,
  mode: 'automotive',
  since: '2026-11-30T08:18:00.000Z',
  expiresAt: '2026-11-30T08:51:00.000Z',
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

const noSnapshot = async (): Promise<ApiResult<readonly MotionState[]>> => ({ ok: true, data: [] });

function harness({
  snapshot = noSnapshot,
  clock = { now: T0 },
  client = new QueryClient(),
}: { readonly snapshot?: () => Promise<ApiResult<readonly MotionState[]>>; readonly clock?: { now: number }; readonly client?: QueryClient } = {}) {
  const { socket, fire, listeners } = fakeSocket();
  const unbind = bindMotionLive({ socket, client, viewerId: () => ME, snapshot, now: () => clock.now });
  return { client, fire, listeners, unbind };
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('le mode reçu', () => {
  test('les noms écoutés sont ceux du contrat', () => {
    expect(MOTION_SERVER_EVENTS.MOTION_UPDATED).toBe('motion:updated');
    expect(MOTION_SERVER_EVENTS.MOTION_CLEARED).toBe('motion:cleared');
  });

  test('`updated` range l’état, puis le REMPLACE', () => {
    const { client, fire } = harness();
    fire('motion:updated', { userId: AWA, state: state({ mode: 'walking' }) });
    fire('motion:updated', { userId: AWA, state: state() });
    expect(motionStateOf(client, AWA, T0)?.mode).toBe('automotive');
  });

  test('un mode inconnu retire l’état précédent, sans lever', () => {
    const { client, fire } = harness();
    fire('motion:updated', { userId: AWA, state: state() });
    expect(() => fire('motion:updated', { userId: AWA, state: state({ mode: 'hovering' as MotionState['mode'] }) })).not.toThrow();
    expect(motionStateOf(client, AWA, T0)).toBeNull();
  });

  test('`cleared` retire l’entrée, et elle seule', () => {
    const { client, fire } = harness();
    fire('motion:updated', { userId: AWA, state: state() });
    fire('motion:updated', { userId: AUTRE, state: state({ userId: AUTRE }) });
    fire('motion:cleared', { userId: AWA });
    expect(motionStateOf(client, AWA, T0)).toBeNull();
    expect(Object.keys(motionStatesOf(client, T0))).toEqual([AUTRE]);
  });

  test('mon propre état ne se range jamais comme celui d’un autre', () => {
    const { client, fire } = harness();
    fire('motion:updated', { userId: ME, state: state({ userId: ME }) });
    expect(motionStateOf(client, ME, T0)).toBeNull();
  });

  test('un état dont `expiresAt` est passé ne s’affiche plus, même sans `cleared`', () => {
    const client = new QueryClient();
    receiveMotionState(client, state(), T0);
    const after = Date.parse('2026-11-30T08:51:00.000Z');
    expect(motionStateOf(client, AWA, after - 1)).not.toBeNull();
    expect(motionStateOf(client, AWA, after)).toBeNull();
    expect(motionStatesOf(client, after)).toEqual({});
  });

  test('un état déjà expiré à l’arrivée n’est pas rangé', () => {
    const client = new QueryClient();
    receiveMotionState(client, state({ expiresAt: '2026-11-30T08:00:00.000Z' }), T0);
    expect(Object.keys(client.getQueryData<Record<string, unknown>>(MOTION_STATES_QUERY_KEY) ?? {})).toEqual([]);
  });

  test('une charge sans personne ne touche à rien', () => {
    const { client, fire } = harness();
    fire('motion:updated', { userId: AWA, state: state() });
    fire('motion:updated', { state: state() });
    fire('motion:cleared', { nope: true });
    expect(motionStateOf(client, AWA, T0)?.mode).toBe('automotive');
  });

  test('un état illisible pour une personne nommée retire l’état tenu', () => {
    const { client, fire } = harness();
    fire('motion:updated', { userId: AWA, state: state() });
    fire('motion:updated', { userId: AWA, state: { mode: 'automotive' } });
    expect(motionStateOf(client, AWA, T0)).toBeNull();
  });

  test('débrancher retire les écouteurs', () => {
    const { listeners, unbind } = harness();
    expect(listeners()).toBe(2);
    unbind();
    expect(listeners()).toBe(0);
  });
});

describe('le disque', () => {
  test('le mode (une donnée de localisation au sens large) ne se persiste jamais : il se reconstitue à chaque session', () => {
    expect(persistableQuery({ state: { status: 'success' }, queryKey: MOTION_STATES_QUERY_KEY })).toBe(false);
  });
});

describe('le rattrapage à chaque socket accrochée', () => {
  test('ce qui n’est plus servi disparaît, ce qui l’est remplace ce qui est tenu, et mon état reste dehors', async () => {
    const client = new QueryClient();
    receiveMotionState(client, state(), T0 - 1_000);
    receiveMotionState(client, state({ userId: AUTRE }), T0 - 1_000);
    harness({ client, snapshot: async () => ({ ok: true, data: [state({ userId: AUTRE, mode: 'cycling' }), state({ userId: ME })] }) });
    await flush();
    expect(motionStateOf(client, AWA, T0)).toBeNull();
    expect(motionStateOf(client, AUTRE, T0)?.mode).toBe('cycling');
    expect(motionStateOf(client, ME, T0)).toBeNull();
  });

  test('un événement arrivé APRÈS la demande n’est ni écrasé, ni effacé, ni ressuscité', async () => {
    const pending: { resolve: (value: ApiResult<readonly MotionState[]>) => void } = { resolve: () => undefined };
    const client = new QueryClient();
    receiveMotionState(client, state({ userId: AUTRE }), T0);
    const { fire } = harness({ client, snapshot: () => new Promise((resolve) => (pending.resolve = resolve)) });
    fire('motion:updated', { userId: AWA, state: state({ mode: 'walking' }) });
    fire('motion:cleared', { userId: AUTRE });
    pending.resolve({ ok: true, data: [state(), state({ userId: AUTRE })] });
    await flush();
    expect(motionStateOf(client, AWA, T0)?.mode).toBe('walking');
    expect(motionStateOf(client, AUTRE, T0)).toBeNull();
  });

  test('un rattrapage en échec garde le cache : jamais vidé faute de réseau', async () => {
    const client = new QueryClient();
    receiveMotionState(client, state(), T0);
    harness({ client, snapshot: async () => ({ ok: false, status: 0, error: 'x' }) });
    await flush();
    expect(motionStateOf(client, AWA, T0)).not.toBeNull();
  });

  test('clearMotionState retire une seule personne', () => {
    const client = new QueryClient();
    receiveMotionState(client, state(), T0);
    receiveMotionState(client, state({ userId: AUTRE }), T0);
    clearMotionState(client, AWA);
    expect(Object.keys(motionStatesOf(client, T0))).toEqual([AUTRE]);
  });
});
