import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { SLEEP_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/sleep-event-names';

import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import type { SocketClient } from '@/lib/net/socket';
import { sleepStateOf } from '@/lib/sleep/sleep-live';
import { sleepClockText } from '@/lib/sleep/sleep-view';
import { createPillAnnouncementStore } from '@/lib/view/sync-pill-announcements';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SleepHost } from './sleep-host';

/**
 * L'HÔTE DU SOMMEIL REÇU (#18740) — accroché à la socket vivante, il range l'état servi dans le cache et confie
 * l'annonce du réveil à la pastille, nommée par la liste des conversations déjà en cache. Jamais au fil, jamais une
 * notification, jamais un rapport : le web ne déduit rien.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);

function fakeSocket() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const emitted: string[] = [];
  const socket = {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    emit: (event: string) => void emitted.push(event),
    on: (event: string, handler: (payload: unknown) => void) => void handlers.set(event, (handlers.get(event) ?? new Set()).add(handler)),
    off: (event: string, handler: (payload: unknown) => void) => void handlers.get(event)?.delete(handler),
  } as unknown as SocketClient;
  return { socket, emitted, fire: (event: string, payload: unknown) => handlers.get(event)?.forEach((handler) => handler(payload)) };
}

const clientWithAwa = (): QueryClient => {
  const client = new QueryClient();
  client.setQueryData(CONVERSATIONS_QUERY_KEY, {
    pages: [{ conversations: [{ id: 'c1', type: 'direct', participants: [{ userId: AWA, user: { id: AWA, username: 'awa', displayName: 'Awa' } }] }] }],
    pageParams: [undefined],
  });
  return client;
};

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));

const until = async (ready: () => boolean, timeoutMs = 2_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!ready() && Date.now() < deadline) await settle();
};

const mountHost = async (client: QueryClient, store: ReturnType<typeof createPillAnnouncementStore>, socket: SocketClient) =>
  mount(<SleepHost client={client} store={store} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} />);

const served = (state: 'asleep' | 'awake') => ({ userId: AWA, state, since: new Date(Date.now() - 600_000).toISOString(), source: 'inferred', expiresAt: new Date(Date.now() + 3_600_000).toISOString() });

describe('l’hôte du sommeil', () => {
  test('un réveil annoncé : l’état se range, la pastille dit « Awa : réveil à … », sans genre', async () => {
    const client = clientWithAwa();
    const store = createPillAnnouncementStore();
    const { socket, fire, emitted } = fakeSocket();
    await mountHost(client, store, socket);
    const at = new Date().toISOString();
    await act(async () => fire(SLEEP_SERVER_EVENTS.SLEEP_UPDATED, { userId: AWA, state: served('awake'), announcement: { kind: 'woke', at } }));
    await until(() => store.getState().queue.length > 0);
    expect(sleepStateOf(client, AWA, Date.now())?.state).toBe('awake');
    expect(store.getState().queue.map((entry) => [entry.text, entry.tone])).toEqual([[`Awa : réveil à ${sleepClockText('fr', at)}`, 'good']]);
    expect(emitted).toEqual([]);
  });

  test('sans annonce, rien ne s’affiche dans la pastille ; l’effacement retire l’état', async () => {
    const client = clientWithAwa();
    const store = createPillAnnouncementStore();
    const { socket, fire } = fakeSocket();
    await mountHost(client, store, socket);
    await act(async () => fire(SLEEP_SERVER_EVENTS.SLEEP_UPDATED, { userId: AWA, state: served('asleep') }));
    await settle();
    expect(sleepStateOf(client, AWA, Date.now())?.state).toBe('asleep');
    expect(store.getState().queue).toEqual([]);
    await act(async () => fire(SLEEP_SERVER_EVENTS.SLEEP_CLEARED, { userId: AWA }));
    expect(sleepStateOf(client, AWA, Date.now())).toBeNull();
  });
});
