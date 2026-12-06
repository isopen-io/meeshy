import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { CALL_AVAILABILITY_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/call-availability-event-names';

import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import { callAvailabilityStateOf } from '@/lib/call-availability/call-availability-live';
import type { SocketClient } from '@/lib/net/socket';
import { createPillAnnouncementStore } from '@/lib/view/sync-pill-announcements';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallAvailabilityHost } from './call-availability-host';

/**
 * L'HÔTE DE « DISPO POUR UN APPEL » REÇU (#18743) — accroché à la socket vivante, il range l'état servi dans le cache et
 * confie l'annonce à la pastille, nommée par la liste des conversations déjà en cache. Jamais au fil, jamais une
 * notification locale : le push part de la passerelle. Rien pour l'extinction.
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
  mount(<CallAvailabilityHost client={client} store={store} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} />);

const served = () => ({ userId: AWA, since: new Date(Date.now() - 60_000).toISOString(), until: new Date(Date.now() + 3_600_000).toISOString() });

describe('l’hôte de « dispo pour un appel »', () => {
  test('une pose annoncée : l’état se range, la pastille dit « Awa est dispo pour un appel », sans rien émettre', async () => {
    const client = clientWithAwa();
    const store = createPillAnnouncementStore();
    const { socket, fire, emitted } = fakeSocket();
    await mountHost(client, store, socket);
    await act(async () => fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, { userId: AWA, state: served(), announcement: { kind: 'available', at: new Date().toISOString() } }));
    await until(() => store.getState().queue.length > 0);
    expect(callAvailabilityStateOf(client, AWA, Date.now())).not.toBeNull();
    expect(store.getState().queue.map((entry) => [entry.text, entry.tone])).toEqual([['Awa est dispo pour un appel', 'good']]);
    expect(emitted).toEqual([]);
  });

  test('sans annonce, rien sur la pastille ; l’extinction retire l’état sans rien annoncer', async () => {
    const client = clientWithAwa();
    const store = createPillAnnouncementStore();
    const { socket, fire } = fakeSocket();
    await mountHost(client, store, socket);
    await act(async () => fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, { userId: AWA, state: served() }));
    await settle();
    expect(callAvailabilityStateOf(client, AWA, Date.now())).not.toBeNull();
    await act(async () => fire(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_CLEARED, { userId: AWA, reason: 'ended' }));
    await settle();
    expect(callAvailabilityStateOf(client, AWA, Date.now())).toBeNull();
    expect(store.getState().queue).toEqual([]);
  });
});
