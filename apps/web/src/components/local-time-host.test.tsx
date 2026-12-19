import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { LOCAL_TIME_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/local-time-event-names';

import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import type { SocketClient } from '@/lib/net/socket';
import { localTimeZoneOf } from '@/lib/local-time/local-time-live';
import { createPillAnnouncementStore } from '@/lib/view/sync-pill-announcements';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { LocalTimeHost } from './local-time-host';

/**
 * L'HÔTE DE L'HEURE LOCALE (#18739, TEL-03) — accroché à la socket vivante, il range le fuseau servi dans le cache et
 * confie l'annonce à la pastille (« Awa est maintenant à l'heure de Tokyo »), nommée par la liste des conversations
 * déjà en cache ; jamais au fil, jamais une notification. Et il RAPPORTE le fuseau de ce navigateur à l'accroche.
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
  const socket = {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    emit: () => undefined,
    on: (event: string, handler: (payload: unknown) => void) => void handlers.set(event, (handlers.get(event) ?? new Set()).add(handler)),
    off: (event: string, handler: (payload: unknown) => void) => void handlers.get(event)?.delete(handler),
  } as unknown as SocketClient;
  return { socket, fire: (event: string, payload: unknown) => handlers.get(event)?.forEach((handler) => handler(payload)) };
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

const mountHost = async (client: QueryClient, store: ReturnType<typeof createPillAnnouncementStore>, socket: SocketClient, report: () => void = () => undefined) =>
  mount(<LocalTimeHost client={client} store={store} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} report={report} />);

describe('l’hôte de l’heure locale', () => {
  test('un changement annoncé : le fuseau se range, la pastille dit la ville', async () => {
    const client = clientWithAwa();
    const store = createPillAnnouncementStore();
    const { socket, fire } = fakeSocket();
    await mountHost(client, store, socket);
    await act(async () => fire(LOCAL_TIME_SERVER_EVENTS.LOCAL_TIME_UPDATED, { userId: AWA, state: { userId: AWA, timeZone: 'Asia/Tokyo' }, announcement: { kind: 'changed', at: new Date().toISOString() } }));
    await until(() => store.getState().queue.length > 0);
    expect(localTimeZoneOf(client, AWA)).toBe('Asia/Tokyo');
    expect(store.getState().queue.map((entry) => [entry.text, entry.tone, entry.icon.kind])).toEqual([['Awa est maintenant à l’heure de Tokyo', 'good', 'clock']]);
  });

  test('sans annonce, rien ne s’affiche dans la pastille', async () => {
    const client = clientWithAwa();
    const store = createPillAnnouncementStore();
    const { socket, fire } = fakeSocket();
    await mountHost(client, store, socket);
    await act(async () => fire(LOCAL_TIME_SERVER_EVENTS.LOCAL_TIME_UPDATED, { userId: AWA, state: { userId: AWA, timeZone: 'Asia/Tokyo' } }));
    await settle();
    expect(localTimeZoneOf(client, AWA)).toBe('Asia/Tokyo');
    expect(store.getState().queue).toEqual([]);
  });

  test('l’effacement retire le fuseau, en silence', async () => {
    const client = clientWithAwa();
    const store = createPillAnnouncementStore();
    const { socket, fire } = fakeSocket();
    await mountHost(client, store, socket);
    await act(async () => fire(LOCAL_TIME_SERVER_EVENTS.LOCAL_TIME_UPDATED, { userId: AWA, state: { userId: AWA, timeZone: 'Asia/Tokyo' } }));
    await act(async () => fire(LOCAL_TIME_SERVER_EVENTS.LOCAL_TIME_CLEARED, { userId: AWA }));
    expect(localTimeZoneOf(client, AWA)).toBeNull();
    expect(store.getState().queue).toEqual([]);
  });

  test('le fuseau de ce navigateur est rapporté à l’accroche', async () => {
    const reports: number[] = [];
    const { socket } = fakeSocket();
    await mountHost(clientWithAwa(), createPillAnnouncementStore(), socket, () => reports.push(1));
    await settle();
    expect(reports.length).toBeGreaterThanOrEqual(1);
  });
});
