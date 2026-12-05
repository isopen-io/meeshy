import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { SosState } from '@meeshy/shared/types/sos';
import { SOS_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/sos-event-names';

import type { ApiResult } from '@/lib/api/http';
import { persistableQuery } from '@/lib/api/query-client';
import type { SocketClient } from '@/lib/net/socket';

import { SOS_STATES_QUERY_KEY, ackSosOptimistically, bindSosLive, clearSosState, receiveSosState, servedSosEntries, sosStateOf, sosStatesOf } from './sos-live';

/**
 * LE SOS D'UN SANG, REÇU SUR CET ONGLET (#14148, #21115) — `sos:started` et `sos:updated` remplacent l'état servi
 * dans le cache EN MÉMOIRE (il porte la position : jamais sur le disque), `sos:ended` le retire, un état dont
 * `expiresAt` est passé n'est plus servi, le rattrapage rejoue l'état à chaque socket accrochée, l'accusé est
 * optimiste et revient en arrière sur un refus, et l'annonce part à la pastille — jamais au fil.
 */

const ME = 'a'.repeat(24);
const SANG = 'b'.repeat(24);
const AUTRE = 'c'.repeat(24);
const T0 = Date.parse('2026-12-05T10:05:00.000Z');

const state = (overrides: Partial<SosState> = {}): SosState => ({
  userId: SANG,
  startedAt: '2026-12-05T10:00:00.000Z',
  expiresAt: '2026-12-05T11:00:00.000Z',
  discreet: false,
  via: 'blood',
  seenCount: 0,
  comingCount: 0,
  myAck: null,
  escalated: false,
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

const noSnapshot = async (): Promise<ApiResult<readonly SosState[]>> => ({ ok: true, data: [] });

function harness({ snapshot = noSnapshot }: { readonly snapshot?: () => Promise<ApiResult<readonly SosState[]>> } = {}) {
  const client = new QueryClient();
  const heard: { userId: string; kind: string }[] = [];
  const { socket, fire, listeners } = fakeSocket();
  const unbind = bindSosLive({ socket, client, viewerId: () => ME, snapshot, now: () => T0, announce: (userId, kind) => heard.push({ userId, kind }) });
  return { client, heard, fire, listeners, unbind };
}

const settle = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('le SOS reçu', () => {
  test('les noms écoutés sont ceux du contrat', () => {
    expect(SOS_SERVER_EVENTS.SOS_STARTED).toBe('sos:started');
    expect(SOS_SERVER_EVENTS.SOS_UPDATED).toBe('sos:updated');
    expect(SOS_SERVER_EVENTS.SOS_ENDED).toBe('sos:ended');
  });

  test('`sos:started` range l’état servi, et l’annonce part à la pastille', () => {
    const { client, heard, fire } = harness();
    fire('sos:started', { userId: SANG, state: state({ battery: { level: 12, charging: false } }) });
    expect(sosStateOf(client, SANG, T0)?.battery?.level).toBe(12);
    expect(heard).toEqual([{ userId: SANG, kind: 'started' }]);
  });

  test('`sos:updated` remplace l’état en silence', () => {
    const { client, heard, fire } = harness();
    fire('sos:started', { userId: SANG, state: state() });
    fire('sos:updated', { userId: SANG, state: state({ seenCount: 2, comingCount: 1 }) });
    expect(sosStateOf(client, SANG, T0)).toMatchObject({ seenCount: 2, comingCount: 1 });
    expect(heard).toEqual([{ userId: SANG, kind: 'started' }]);
  });

  test('un SOS plus ancien que celui gardé n’écrase rien', () => {
    const { client, fire } = harness();
    fire('sos:started', { userId: SANG, state: state() });
    fire('sos:updated', { userId: SANG, state: state({ startedAt: '2026-12-05T09:30:00.000Z', seenCount: 9 }) });
    expect(sosStateOf(client, SANG, T0)?.seenCount).toBe(0);
  });

  test('`sos:ended` « terminé » efface l’état et rassure ; expiré ou retiré efface en silence', () => {
    const { client, heard, fire } = harness();
    fire('sos:started', { userId: SANG, state: state() });
    fire('sos:started', { userId: AUTRE, state: state({ userId: AUTRE }) });
    fire('sos:ended', { userId: SANG, reason: 'ended' });
    fire('sos:ended', { userId: AUTRE, reason: 'expired' });
    expect(sosStatesOf(client, T0)).toEqual({});
    expect(heard).toEqual([
      { userId: SANG, kind: 'started' },
      { userId: AUTRE, kind: 'started' },
      { userId: SANG, kind: 'ended' },
    ]);
  });

  test('mon propre SOS ne m’est jamais montré ici', () => {
    const { client, heard, fire } = harness();
    fire('sos:started', { userId: ME, state: state({ userId: ME }) });
    expect(sosStateOf(client, ME, T0)).toBeNull();
    expect(heard).toEqual([]);
  });

  test('un état dont `expiresAt` est passé n’est plus servi, ni rangé', () => {
    const client = new QueryClient();
    receiveSosState(client, state(), T0);
    const later = Date.parse('2026-12-05T11:00:00.000Z');
    expect(sosStateOf(client, SANG, later)).toBeNull();
    expect(sosStatesOf(client, later)).toEqual({});
    receiveSosState(client, state({ userId: AUTRE, expiresAt: '2026-12-05T10:04:00.000Z' }), T0);
    expect(sosStateOf(client, AUTRE, T0)).toBeNull();
  });

  test('la liste servie : vivants seulement, le plus récent d’abord', () => {
    const client = new QueryClient();
    receiveSosState(client, state(), T0);
    receiveSosState(client, state({ userId: AUTRE, startedAt: '2026-12-05T10:03:00.000Z' }), T0);
    expect(servedSosEntries(sosStatesOf(client, T0), T0).map((entry) => entry.userId)).toEqual([AUTRE, SANG]);
    expect(servedSosEntries(undefined, T0)).toEqual([]);
  });

  test('débrancher retire les écouteurs', () => {
    const { listeners, unbind } = harness();
    expect(listeners()).toBe(3);
    unbind();
    expect(listeners()).toBe(0);
  });
});

describe('la position d’un Sang en SOS ne se range jamais sur le disque', () => {
  test('le cache des SOS n’est pas persistable', () => {
    expect(persistableQuery({ state: { status: 'success' }, queryKey: SOS_STATES_QUERY_KEY })).toBe(false);
  });
});

describe('l’accusé optimiste', () => {
  test('« Je l’ai vu » compte tout de suite, et rien ne bouge au succès', () => {
    const client = new QueryClient();
    receiveSosState(client, state({ seenCount: 1 }), T0);
    const rollback = ackSosOptimistically(client, SANG, 'seen', T0);
    expect(sosStateOf(client, SANG, T0)).toMatchObject({ myAck: 'seen', seenCount: 2, comingCount: 0 });
    expect(rollback).not.toBeNull();
  });

  test('« J’arrive » après « Je l’ai vu » ajoute une arrivée, sans compter deux fois le lecteur', () => {
    const client = new QueryClient();
    receiveSosState(client, state({ seenCount: 1, myAck: 'seen' }), T0);
    ackSosOptimistically(client, SANG, 'coming', T0);
    expect(sosStateOf(client, SANG, T0)).toMatchObject({ myAck: 'coming', seenCount: 1, comingCount: 1 });
  });

  test('un accusé égal ou plus faible ne change rien', () => {
    const client = new QueryClient();
    receiveSosState(client, state({ seenCount: 1, comingCount: 1, myAck: 'coming' }), T0);
    expect(ackSosOptimistically(client, SANG, 'seen', T0)).toBeNull();
    expect(ackSosOptimistically(client, SANG, 'coming', T0)).toBeNull();
    expect(sosStateOf(client, SANG, T0)).toMatchObject({ myAck: 'coming', seenCount: 1, comingCount: 1 });
  });

  test('un refus rend l’état d’avant', () => {
    const client = new QueryClient();
    receiveSosState(client, state(), T0);
    ackSosOptimistically(client, SANG, 'coming', T0)?.();
    expect(sosStateOf(client, SANG, T0)).toMatchObject({ myAck: null, seenCount: 0, comingCount: 0 });
  });

  test('un refus n’écrase pas ce que le serveur a servi entre-temps', () => {
    const client = new QueryClient();
    receiveSosState(client, state(), T0);
    const rollback = ackSosOptimistically(client, SANG, 'seen', T0);
    receiveSosState(client, state({ seenCount: 3, myAck: 'seen' }), T0);
    rollback?.();
    expect(sosStateOf(client, SANG, T0)).toMatchObject({ myAck: 'seen', seenCount: 3 });
  });

  test('sans SOS servi, il n’y a rien à accuser', () => {
    expect(ackSosOptimistically(new QueryClient(), SANG, 'seen', T0)).toBeNull();
  });
});

describe('le rattrapage à chaque socket accrochée', () => {
  test('ce qui s’est clos pendant la coupure disparaît, ce que le serveur sert reste, le mien jamais', async () => {
    const client = new QueryClient();
    receiveSosState(client, state(), T0 - 1_000);
    const { socket } = fakeSocket();
    bindSosLive({
      socket,
      client,
      viewerId: () => ME,
      snapshot: async () => ({ ok: true, data: [state({ userId: AUTRE, seenCount: 4 }), state({ userId: ME })] }),
      now: () => T0,
      announce: () => undefined,
    });
    await settle();
    expect(sosStateOf(client, SANG, T0)).toBeNull();
    expect(sosStateOf(client, AUTRE, T0)?.seenCount).toBe(4);
    expect(sosStateOf(client, ME, T0)).toBeNull();
  });

  test('un état arrivé APRÈS la demande n’est pas effacé par une réponse qui ne le connaissait pas', async () => {
    const pending: { resolve: (value: ApiResult<readonly SosState[]>) => void } = { resolve: () => undefined };
    const clock = { now: T0 };
    const client = new QueryClient();
    const { socket, fire } = fakeSocket();
    bindSosLive({ socket, client, viewerId: () => ME, snapshot: () => new Promise((resolve) => (pending.resolve = resolve)), now: () => clock.now, announce: () => undefined });
    clock.now = T0 + 500;
    fire('sos:started', { userId: SANG, state: state() });
    pending.resolve({ ok: true, data: [] });
    await settle();
    expect(sosStateOf(client, SANG, clock.now)).not.toBeNull();
  });

  test('la fin d’un épisode PRÉCÉDENT ne ferme pas le SOS relancé ; celle de l’épisode affiché, oui', () => {
    const client = new QueryClient();
    const { socket, fire } = fakeSocket();
    const announced: unknown[] = [];
    bindSosLive({ socket, client, viewerId: () => ME, snapshot: noSnapshot, now: () => T0, announce: (userId, kind) => announced.push({ userId, kind }) });
    const relance = state({ startedAt: new Date(T0 - 1_000).toISOString() });
    fire('sos:started', { userId: SANG, state: relance });
    fire('sos:ended', { userId: SANG, reason: 'ended', startedAt: new Date(T0 - 60_000).toISOString() });
    expect(sosStateOf(client, SANG, T0)).not.toBeNull();
    fire('sos:ended', { userId: SANG, reason: 'ended', startedAt: relance.startedAt });
    expect(sosStateOf(client, SANG, T0)).toBeNull();
    expect(announced).toEqual([{ userId: SANG, kind: 'started' }, { userId: SANG, kind: 'ended' }]);
  });

  test('un SOS terminé PENDANT la demande ne ressuscite pas', async () => {
    const pending: { resolve: (value: ApiResult<readonly SosState[]>) => void } = { resolve: () => undefined };
    const client = new QueryClient();
    receiveSosState(client, state(), T0 - 1_000);
    const { socket, fire } = fakeSocket();
    bindSosLive({ socket, client, viewerId: () => ME, snapshot: () => new Promise((resolve) => (pending.resolve = resolve)), now: () => T0, announce: () => undefined });
    fire('sos:ended', { userId: SANG, reason: 'ended' });
    pending.resolve({ ok: true, data: [state()] });
    await settle();
    expect(sosStateOf(client, SANG, T0)).toBeNull();
  });

  test('un rattrapage en échec garde le cache', async () => {
    const client = new QueryClient();
    receiveSosState(client, state(), T0 - 1_000);
    const { socket } = fakeSocket();
    bindSosLive({ socket, client, viewerId: () => ME, snapshot: async () => ({ ok: false, status: 0, error: 'x' }), now: () => T0, announce: () => undefined });
    await settle();
    expect(sosStateOf(client, SANG, T0)).not.toBeNull();
  });

  test('clearSosState retire une seule personne', () => {
    const client = new QueryClient();
    receiveSosState(client, state(), T0);
    receiveSosState(client, state({ userId: AUTRE }), T0);
    clearSosState(client, SANG);
    expect(Object.keys(sosStatesOf(client, T0))).toEqual([AUTRE]);
  });
});
