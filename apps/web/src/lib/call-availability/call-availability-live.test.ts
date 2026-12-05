import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { CallAvailabilityState } from '@meeshy/shared/types/call-availability';
import { CALL_AVAILABILITY_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/call-availability-event-names';

import type { ApiResult } from '@/lib/api/http';
import { persistableQuery } from '@/lib/api/query-client';
import type { SocketClient } from '@/lib/net/socket';

import {
  CALL_AVAILABILITY_MINE_QUERY_KEY,
  CALL_AVAILABILITY_STATES_QUERY_KEY,
  bindCallAvailabilityLive,
  callAvailabilityStateOf,
  callAvailabilityStatesOf,
  clearCallAvailabilityState,
  receiveCallAvailabilityState,
} from './call-availability-live';

/**
 * « DISPO POUR UN APPEL » DE MES AMIS, REÇU SUR CET ONGLET (#18743, TEL-07) — `call-availability:updated` REMPLACE l'état
 * gardé, `call-availability:cleared` l'efface (raison connue ou non), un état illisible retire celui qui est tenu, un
 * état passé `until` ne s'affiche plus (l'expiration n'émet rien), le rattrapage fait foi pour ce qui n'a pas bougé
 * depuis la demande, l'annonce part à la pastille et jamais au fil, et mon propre état ne se range jamais comme celui
 * d'un autre. Ce n'est pas une donnée de santé : le cache le garde sur le disque, par compte.
 */

const ME = 'a'.repeat(24);
const AWA = 'b'.repeat(24);
const AUTRE = 'c'.repeat(24);
const T0 = Date.parse('2026-11-30T13:20:00.000Z');

const state = (overrides: Partial<CallAvailabilityState> = {}): CallAvailabilityState => ({
  userId: AWA,
  since: '2026-11-30T13:10:00.000Z',
  until: '2026-11-30T14:10:00.000Z',
  ...overrides,
});

const announced = { kind: 'available', at: '2026-11-30T13:10:00.000Z' } as const;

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

const noSnapshot = async (): Promise<ApiResult<readonly CallAvailabilityState[]>> => ({ ok: true, data: [] });

function harness({
  snapshot = noSnapshot,
  clock = { now: T0 },
  client = new QueryClient(),
}: { readonly snapshot?: () => Promise<ApiResult<readonly CallAvailabilityState[]>>; readonly clock?: { now: number }; readonly client?: QueryClient } = {}) {
  const heard: string[] = [];
  const { socket, fire, listeners } = fakeSocket();
  const unbind = bindCallAvailabilityLive({ socket, client, viewerId: () => ME, snapshot, now: () => clock.now, announce: (userId) => heard.push(userId) });
  return { client, heard, fire, listeners, unbind };
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('l’état reçu', () => {
  test('les noms écoutés sont ceux du contrat', () => {
    expect(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED).toBe('call-availability:updated');
    expect(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_CLEARED).toBe('call-availability:cleared');
  });

  test('une pose annoncée se range et part à la pastille', () => {
    const { client, heard, fire } = harness();
    fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, { userId: AWA, state: state(), announcement: announced });
    expect(callAvailabilityStateOf(client, AWA, T0)).toEqual(state());
    expect(heard).toEqual([AWA]);
  });

  test('sans annonce : une mise à jour silencieuse', () => {
    const { client, heard, fire } = harness();
    fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, { userId: AWA, state: state() });
    expect(callAvailabilityStateOf(client, AWA, T0)).toEqual(state());
    expect(heard).toEqual([]);
  });

  test('une annonce d’un genre inconnu ne se dit pas, l’état se range', () => {
    const { client, heard, fire } = harness();
    fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, { userId: AWA, state: state(), announcement: { kind: 'busy', at: announced.at } });
    expect(callAvailabilityStateOf(client, AWA, T0)).toEqual(state());
    expect(heard).toEqual([]);
  });

  test('un état illisible retire celui qui est tenu', () => {
    const { client, fire } = harness();
    fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, { userId: AWA, state: state() });
    fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, { userId: AWA, state: { since: 'jamais' } });
    expect(callAvailabilityStateOf(client, AWA, T0)).toBeNull();
  });

  test('`call-availability:cleared` l’efface, raison connue, inconnue ou absente', () => {
    const { client, heard, fire } = harness();
    for (const reason of ['ended', 'withdrawn', 'demain', undefined]) {
      fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, { userId: AWA, state: state() });
      fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_CLEARED, { userId: AWA, ...(reason === undefined ? {} : { reason }) });
      expect(callAvailabilityStateOf(client, AWA, T0)).toBeNull();
    }
    expect(heard).toEqual([]);
  });

  test('un état passé sa fin ne s’affiche plus, même sans effacement', () => {
    const clock = { now: T0 };
    const { client, fire } = harness({ clock });
    fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, { userId: AWA, state: state({ until: '2026-11-30T13:21:00.000Z' }) });
    expect(callAvailabilityStateOf(client, AWA, T0)).not.toBeNull();
    expect(callAvailabilityStateOf(client, AWA, Date.parse('2026-11-30T13:21:00.000Z'))).toBeNull();
    expect(callAvailabilityStatesOf(client, Date.parse('2026-11-30T13:30:00.000Z'))).toEqual({});
  });

  test('un état déjà fini à l’arrivée ne se range pas', () => {
    const client = new QueryClient();
    receiveCallAvailabilityState(client, state({ until: '2026-11-30T13:00:00.000Z' }), T0);
    expect(client.getQueryData(CALL_AVAILABILITY_STATES_QUERY_KEY)).toEqual({});
  });

  test('mon propre état ne se range jamais comme celui d’un autre', () => {
    const { client, heard, fire } = harness();
    fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, { userId: ME, state: state({ userId: ME }), announcement: announced });
    expect(callAvailabilityStateOf(client, ME, T0)).toBeNull();
    expect(client.getQueryData(CALL_AVAILABILITY_MINE_QUERY_KEY)).toBeUndefined();
    expect(heard).toEqual([]);
  });

  test('se détacher retire les écouteurs', () => {
    const { listeners, unbind } = harness();
    expect(listeners()).toBe(2);
    unbind();
    expect(listeners()).toBe(0);
  });
});

describe('le disque', () => {
  test('ce n’est pas une donnée de santé : l’état de mes Amis et le mien se gardent, cache d’abord', () => {
    expect(persistableQuery({ state: { status: 'success' }, queryKey: CALL_AVAILABILITY_STATES_QUERY_KEY })).toBe(true);
    expect(persistableQuery({ state: { status: 'success' }, queryKey: CALL_AVAILABILITY_MINE_QUERY_KEY })).toBe(true);
  });
});

describe('le rattrapage à chaque socket accrochée', () => {
  test('ce qui n’est plus servi disparaît, ce qui l’est se range, et mon état reste dehors', async () => {
    const client = new QueryClient();
    receiveCallAvailabilityState(client, state({ userId: AUTRE }), T0);
    harness({ client, snapshot: async () => ({ ok: true, data: [state(), state({ userId: ME })] }) });
    await flush();
    expect(Object.keys(callAvailabilityStatesOf(client, T0))).toEqual([AWA]);
  });

  test('un événement arrivé pendant la demande gagne sur la réponse partie avant lui', async () => {
    let answer: (result: ApiResult<readonly CallAvailabilityState[]>) => void = () => undefined;
    const snapshot = () => new Promise<ApiResult<readonly CallAvailabilityState[]>>((resolve) => (answer = resolve));
    const { client, fire } = harness({ snapshot });
    fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_CLEARED, { userId: AWA, reason: 'ended' });
    answer({ ok: true, data: [state()] });
    await flush();
    expect(callAvailabilityStateOf(client, AWA, T0)).toBeNull();
  });

  test('un rattrapage échoué ne touche à rien', async () => {
    const client = new QueryClient();
    receiveCallAvailabilityState(client, state(), T0);
    harness({ client, snapshot: async () => ({ ok: false, status: 0, error: 'hors ligne' }) });
    await flush();
    expect(callAvailabilityStateOf(client, AWA, T0)).toEqual(state());
  });

  test('effacer une personne absente ne réécrit rien', () => {
    const client = new QueryClient();
    clearCallAvailabilityState(client, AWA);
    expect(client.getQueryData(CALL_AVAILABILITY_STATES_QUERY_KEY)).toBeUndefined();
  });
});
