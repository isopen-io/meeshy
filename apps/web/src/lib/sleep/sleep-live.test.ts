import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { SleepState } from '@meeshy/shared/types/sleep';
import { SLEEP_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/sleep-event-names';

import type { ApiResult } from '@/lib/api/http';
import { persistableQuery } from '@/lib/api/query-client';
import type { SocketClient } from '@/lib/net/socket';

import { SLEEP_STATES_QUERY_KEY, bindSleepLive, clearSleepState, receiveSleepState, sleepStateOf, sleepStatesOf } from './sleep-live';

/**
 * LE SOMMEIL DE MES PROCHES, REÇU SUR CET ONGLET (#18740, TEL-04) — `sleep:updated` REMPLACE l'état gardé (une mise à
 * jour silencieuse aussi), `sleep:cleared` l'efface, un état dont `expiresAt` est passé ne s'affiche plus, le
 * rattrapage fait foi pour ce qui n'a pas bougé depuis la demande, l'annonce du réveil part à la pastille, jamais au
 * fil, mon propre état ne se range jamais ici, et rien ne touche le disque.
 */

const ME = 'a'.repeat(24);
const AWA = 'b'.repeat(24);
const AUTRE = 'c'.repeat(24);
const T0 = Date.parse('2026-11-30T06:10:00.000Z');

const state = (overrides: Partial<SleepState> = {}): SleepState => ({
  userId: AWA,
  state: 'asleep',
  since: '2026-11-29T22:40:00.000Z',
  source: 'inferred',
  expiresAt: '2026-11-30T14:45:00.000Z',
  ...overrides,
});

const woke = { kind: 'woke', at: '2026-11-30T06:05:00.000Z' } as const;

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

const noSnapshot = async (): Promise<ApiResult<readonly SleepState[]>> => ({ ok: true, data: [] });

function harness({
  snapshot = noSnapshot,
  clock = { now: T0 },
  client = new QueryClient(),
}: { readonly snapshot?: () => Promise<ApiResult<readonly SleepState[]>>; readonly clock?: { now: number }; readonly client?: QueryClient } = {}) {
  const heard: { userId: string; kind: string; state: string }[] = [];
  const { socket, fire, listeners } = fakeSocket();
  const unbind = bindSleepLive({
    socket,
    client,
    viewerId: () => ME,
    snapshot,
    now: () => clock.now,
    announce: (userId, said, served) => heard.push({ userId, kind: said.kind, state: served.state }),
  });
  return { client, heard, fire, listeners, unbind };
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('le sommeil reçu', () => {
  test('les noms écoutés sont ceux du contrat', () => {
    expect(SLEEP_SERVER_EVENTS.SLEEP_UPDATED).toBe('sleep:updated');
    expect(SLEEP_SERVER_EVENTS.SLEEP_CLEARED).toBe('sleep:cleared');
  });

  test('`updated` sans annonce range l’état, en silence', () => {
    const { client, heard, fire } = harness();
    fire('sleep:updated', { userId: AWA, state: state() });
    expect(sleepStateOf(client, AWA, T0)?.state).toBe('asleep');
    expect(heard).toEqual([]);
  });

  test('le réveil annoncé REMPLACE l’état, et l’annonce part à la pastille', () => {
    const { client, heard, fire } = harness();
    fire('sleep:updated', { userId: AWA, state: state() });
    fire('sleep:updated', { userId: AWA, state: state({ state: 'awake', since: '2026-11-30T06:05:00.000Z' }), announcement: woke });
    expect(sleepStateOf(client, AWA, T0)).toMatchObject({ state: 'awake', since: '2026-11-30T06:05:00.000Z' });
    expect(heard).toEqual([{ userId: AWA, kind: 'woke', state: 'awake' }]);
  });

  test('une annonce d’un genre inconnu s’ignore, l’état se range quand même', () => {
    const { client, heard, fire } = harness();
    fire('sleep:updated', { userId: AWA, state: state({ state: 'awake' }), announcement: { kind: 'snored', at: woke.at } });
    expect(sleepStateOf(client, AWA, T0)?.state).toBe('awake');
    expect(heard).toEqual([]);
  });

  test('`cleared` retire l’entrée, et elle seule', () => {
    const { client, fire } = harness();
    fire('sleep:updated', { userId: AWA, state: state() });
    fire('sleep:updated', { userId: AUTRE, state: state({ userId: AUTRE }) });
    fire('sleep:cleared', { userId: AWA });
    expect(sleepStateOf(client, AWA, T0)).toBeNull();
    expect(Object.keys(sleepStatesOf(client, T0))).toEqual([AUTRE]);
  });

  test('mon propre état ne se range jamais comme celui d’un autre', () => {
    const { client, heard, fire } = harness();
    fire('sleep:updated', { userId: ME, state: state({ userId: ME, state: 'awake' }), announcement: woke });
    expect(sleepStateOf(client, ME, T0)).toBeNull();
    expect(heard).toEqual([]);
  });

  test('un état dont `expiresAt` est passé ne s’affiche plus, même sans `cleared`', () => {
    const client = new QueryClient();
    receiveSleepState(client, state(), T0);
    const after = Date.parse('2026-11-30T14:45:00.000Z');
    expect(sleepStateOf(client, AWA, after - 1)).not.toBeNull();
    expect(sleepStateOf(client, AWA, after)).toBeNull();
    expect(sleepStatesOf(client, after)).toEqual({});
  });

  test('un état déjà expiré à l’arrivée n’est pas rangé', () => {
    const client = new QueryClient();
    receiveSleepState(client, state({ expiresAt: '2026-11-30T06:00:00.000Z' }), T0);
    expect(Object.keys(client.getQueryData<Record<string, unknown>>(SLEEP_STATES_QUERY_KEY) ?? {})).toEqual([]);
  });

  test('une charge illisible ne touche à rien', () => {
    const { client, fire } = harness();
    fire('sleep:updated', { userId: AWA, state: state() });
    fire('sleep:updated', { userId: AWA, state: state({ state: 'dozing' as SleepState['state'] }) });
    fire('sleep:cleared', { nope: true });
    expect(sleepStateOf(client, AWA, T0)?.state).toBe('asleep');
  });

  test('débrancher retire les écouteurs', () => {
    const { listeners, unbind } = harness();
    expect(listeners()).toBe(2);
    unbind();
    expect(listeners()).toBe(0);
  });
});

describe('le disque', () => {
  test('le sommeil (art. 9 par inférence) ne se persiste jamais : il se reconstitue à chaque session', () => {
    expect(persistableQuery({ state: { status: 'success' }, queryKey: SLEEP_STATES_QUERY_KEY })).toBe(false);
  });
});

describe('le rattrapage à chaque socket accrochée', () => {
  test('ce qui n’est plus servi disparaît, ce qui l’est remplace ce qui est tenu, et mon état reste dehors', async () => {
    const client = new QueryClient();
    receiveSleepState(client, state(), T0 - 1_000);
    receiveSleepState(client, state({ userId: AUTRE }), T0 - 1_000);
    harness({ client, snapshot: async () => ({ ok: true, data: [state({ userId: AUTRE, state: 'awake' }), state({ userId: ME })] }) });
    await flush();
    expect(sleepStateOf(client, AWA, T0)).toBeNull();
    expect(sleepStateOf(client, AUTRE, T0)?.state).toBe('awake');
    expect(sleepStateOf(client, ME, T0)).toBeNull();
  });

  test('un événement arrivé APRÈS la demande n’est ni écrasé, ni effacé, ni ressuscité', async () => {
    const pending: { resolve: (value: ApiResult<readonly SleepState[]>) => void } = { resolve: () => undefined };
    const client = new QueryClient();
    receiveSleepState(client, state({ userId: AUTRE }), T0);
    const { fire } = harness({ client, snapshot: () => new Promise((resolve) => (pending.resolve = resolve)) });
    fire('sleep:updated', { userId: AWA, state: state({ state: 'awake' }) });
    fire('sleep:cleared', { userId: AUTRE });
    pending.resolve({ ok: true, data: [state(), state({ userId: AUTRE })] });
    await flush();
    expect(sleepStateOf(client, AWA, T0)?.state).toBe('awake');
    expect(sleepStateOf(client, AUTRE, T0)).toBeNull();
  });

  test('un rattrapage en échec garde le cache : jamais vidé faute de réseau', async () => {
    const client = new QueryClient();
    receiveSleepState(client, state(), T0);
    harness({ client, snapshot: async () => ({ ok: false, status: 0, error: 'x' }) });
    await flush();
    expect(sleepStateOf(client, AWA, T0)).not.toBeNull();
  });

  test('clearSleepState retire une seule personne', () => {
    const client = new QueryClient();
    receiveSleepState(client, state(), T0);
    receiveSleepState(client, state({ userId: AUTRE }), T0);
    clearSleepState(client, AWA);
    expect(Object.keys(sleepStatesOf(client, T0))).toEqual([AUTRE]);
  });
});
