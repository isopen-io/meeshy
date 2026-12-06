import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { UnwellState } from '@meeshy/shared/types/unwell';
import { UNWELL_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/unwell-event-names';

import type { ApiResult } from '@/lib/api/http';
import { persistableQuery } from '@/lib/api/query-client';
import type { SocketClient } from '@/lib/net/socket';

import { UNWELL_MINE_QUERY_KEY, UNWELL_STATES_QUERY_KEY, bindUnwellLive, clearUnwellState, receiveUnwellState, unwellStateOf, unwellStatesOf } from './unwell-live';

/**
 * « JE NE ME SENS PAS BIEN » DE MES SANGS, REÇU SUR CET ONGLET (#18749, SAN-02) — `unwell:declared` REMPLACE l'état
 * gardé, `unwell:cleared` l'efface (raison connue ou non), un état illisible retire celui qui est tenu, un état expiré ne
 * s'affiche plus, le rattrapage fait foi pour ce qui n'a pas bougé depuis la demande, l'annonce part à la pastille et
 * jamais au fil, mon propre état ne se range jamais comme celui d'un autre, et rien ne touche le disque.
 */

const ME = 'a'.repeat(24);
const AWA = 'b'.repeat(24);
const AUTRE = 'c'.repeat(24);
const T0 = Date.parse('2026-11-30T13:20:00.000Z');

const state = (overrides: Partial<UnwellState> = {}): UnwellState => ({
  userId: AWA,
  since: '2026-11-30T13:10:00.000Z',
  expiresAt: '2026-12-01T01:10:00.000Z',
  ...overrides,
});

const announced = { kind: 'declared', at: '2026-11-30T13:10:00.000Z' } as const;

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

const noSnapshot = async (): Promise<ApiResult<readonly UnwellState[]>> => ({ ok: true, data: [] });

function harness({
  snapshot = noSnapshot,
  clock = { now: T0 },
  client = new QueryClient(),
}: { readonly snapshot?: () => Promise<ApiResult<readonly UnwellState[]>>; readonly clock?: { now: number }; readonly client?: QueryClient } = {}) {
  const heard: string[] = [];
  const { socket, fire, listeners } = fakeSocket();
  const unbind = bindUnwellLive({ socket, client, viewerId: () => ME, snapshot, now: () => clock.now, announce: (userId) => heard.push(userId) });
  return { client, heard, fire, listeners, unbind };
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('l’état reçu', () => {
  test('les noms écoutés sont ceux du contrat', () => {
    expect(UNWELL_SERVER_EVENTS.UNWELL_DECLARED).toBe('unwell:declared');
    expect(UNWELL_SERVER_EVENTS.UNWELL_CLEARED).toBe('unwell:cleared');
  });

  test('une déclaration annoncée se range et part à la pastille', () => {
    const { client, heard, fire } = harness();
    fire(UNWELL_SERVER_EVENTS.UNWELL_DECLARED, { userId: AWA, state: state(), announcement: announced });
    expect(unwellStateOf(client, AWA, T0)).toEqual(state());
    expect(heard).toEqual([AWA]);
  });

  test('sans annonce : une mise à jour silencieuse', () => {
    const { client, heard, fire } = harness();
    fire(UNWELL_SERVER_EVENTS.UNWELL_DECLARED, { userId: AWA, state: state() });
    expect(unwellStateOf(client, AWA, T0)).toEqual(state());
    expect(heard).toEqual([]);
  });

  test('une annonce d’un genre inconnu ne se dit pas, l’état se range', () => {
    const { client, heard, fire } = harness();
    fire(UNWELL_SERVER_EVENTS.UNWELL_DECLARED, { userId: AWA, state: state(), announcement: { kind: 'worse', at: announced.at } });
    expect(unwellStateOf(client, AWA, T0)).toEqual(state());
    expect(heard).toEqual([]);
  });

  test('un état illisible retire celui qui est tenu', () => {
    const { client, fire } = harness();
    fire(UNWELL_SERVER_EVENTS.UNWELL_DECLARED, { userId: AWA, state: state() });
    fire(UNWELL_SERVER_EVENTS.UNWELL_DECLARED, { userId: AWA, state: { since: 'jamais' } });
    expect(unwellStateOf(client, AWA, T0)).toBeNull();
  });

  test('`unwell:cleared` l’efface, raison connue, inconnue ou absente', () => {
    const { client, heard, fire } = harness();
    for (const reason of ['better', 'withdrawn', 'demain', undefined]) {
      fire(UNWELL_SERVER_EVENTS.UNWELL_DECLARED, { userId: AWA, state: state() });
      fire(UNWELL_SERVER_EVENTS.UNWELL_CLEARED, { userId: AWA, ...(reason === undefined ? {} : { reason }) });
      expect(unwellStateOf(client, AWA, T0)).toBeNull();
    }
    expect(heard).toEqual([]);
  });

  test('un état expiré ne s’affiche plus, même sans effacement', () => {
    const clock = { now: T0 };
    const { client, fire } = harness({ clock });
    fire(UNWELL_SERVER_EVENTS.UNWELL_DECLARED, { userId: AWA, state: state({ expiresAt: '2026-11-30T13:21:00.000Z' }) });
    expect(unwellStateOf(client, AWA, T0)).not.toBeNull();
    expect(unwellStateOf(client, AWA, Date.parse('2026-11-30T13:21:00.000Z'))).toBeNull();
    expect(unwellStatesOf(client, Date.parse('2026-11-30T13:30:00.000Z'))).toEqual({});
  });

  test('un état déjà expiré à l’arrivée ne se range pas', () => {
    const client = new QueryClient();
    receiveUnwellState(client, state({ expiresAt: '2026-11-30T13:00:00.000Z' }), T0);
    expect(client.getQueryData(UNWELL_STATES_QUERY_KEY)).toEqual({});
  });

  test('mon propre état ne se range jamais comme celui d’un autre', () => {
    const { client, heard, fire } = harness();
    fire(UNWELL_SERVER_EVENTS.UNWELL_DECLARED, { userId: ME, state: state({ userId: ME }), announcement: announced });
    expect(unwellStateOf(client, ME, T0)).toBeNull();
    expect(client.getQueryData(UNWELL_MINE_QUERY_KEY)).toBeUndefined();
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
  test('ni l’état de mes Sangs ni le mien (art. 9) ne se persistent jamais', () => {
    expect(persistableQuery({ state: { status: 'success' }, queryKey: UNWELL_STATES_QUERY_KEY })).toBe(false);
    expect(persistableQuery({ state: { status: 'success' }, queryKey: UNWELL_MINE_QUERY_KEY })).toBe(false);
  });
});

describe('le rattrapage à chaque socket accrochée', () => {
  test('ce qui n’est plus servi disparaît, ce qui l’est se range, et mon état reste dehors', async () => {
    const client = new QueryClient();
    receiveUnwellState(client, state({ userId: AUTRE }), T0);
    harness({ client, snapshot: async () => ({ ok: true, data: [state(), state({ userId: ME })] }) });
    await flush();
    expect(Object.keys(unwellStatesOf(client, T0))).toEqual([AWA]);
  });

  test('un événement arrivé pendant la demande gagne sur la réponse partie avant lui', async () => {
    let answer: (result: ApiResult<readonly UnwellState[]>) => void = () => undefined;
    const snapshot = () => new Promise<ApiResult<readonly UnwellState[]>>((resolve) => (answer = resolve));
    const { client, fire } = harness({ snapshot });
    fire(UNWELL_SERVER_EVENTS.UNWELL_CLEARED, { userId: AWA, reason: 'better' });
    answer({ ok: true, data: [state()] });
    await flush();
    expect(unwellStateOf(client, AWA, T0)).toBeNull();
  });

  test('un rattrapage échoué ne touche à rien', async () => {
    const client = new QueryClient();
    receiveUnwellState(client, state(), T0);
    harness({ client, snapshot: async () => ({ ok: false, status: 0, error: 'hors ligne' }) });
    await flush();
    expect(unwellStateOf(client, AWA, T0)).toEqual(state());
  });

  test('effacer une personne absente ne réécrit rien', () => {
    const client = new QueryClient();
    clearUnwellState(client, AWA);
    expect(client.getQueryData(UNWELL_STATES_QUERY_KEY)).toBeUndefined();
  });
});
