import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { UNWELL_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/unwell-event-names';

import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import type { SocketClient } from '@/lib/net/socket';
import { unwellStateOf } from '@/lib/unwell/unwell-live';
import { createPillAnnouncementStore } from '@/lib/view/sync-pill-announcements';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UnwellHost } from './unwell-host';

/**
 * L'HÔTE DE « JE NE ME SENS PAS BIEN » REÇU (#18749) — accroché à la socket vivante, il range l'état servi dans le cache
 * et confie l'annonce à la pastille, nommée par la liste des conversations déjà en cache. Jamais au fil, jamais une
 * notification locale : le push neutre part de la passerelle. Rien pour la levée.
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
  mount(<UnwellHost client={client} store={store} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} language={() => 'fr'} />);

const served = () => ({ userId: AWA, since: new Date(Date.now() - 600_000).toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString() });

describe('l’hôte de « je ne me sens pas bien »', () => {
  test('une déclaration annoncée : l’état se range, la pastille dit « Awa ne se sent pas bien », sans rien émettre', async () => {
    const client = clientWithAwa();
    const store = createPillAnnouncementStore();
    const { socket, fire, emitted } = fakeSocket();
    await mountHost(client, store, socket);
    await act(async () => fire(UNWELL_SERVER_EVENTS.UNWELL_DECLARED, { userId: AWA, state: served(), announcement: { kind: 'declared', at: new Date().toISOString() } }));
    await until(() => store.getState().queue.length > 0);
    expect(unwellStateOf(client, AWA, Date.now())).not.toBeNull();
    expect(store.getState().queue.map((entry) => [entry.text, entry.tone])).toEqual([['Awa ne se sent pas bien', 'warn']]);
    expect(emitted).toEqual([]);
  });

  test('sans annonce, rien sur la pastille ; « Ça va mieux » retire l’état, sans rien annoncer', async () => {
    const client = clientWithAwa();
    const store = createPillAnnouncementStore();
    const { socket, fire } = fakeSocket();
    await mountHost(client, store, socket);
    await act(async () => fire(UNWELL_SERVER_EVENTS.UNWELL_DECLARED, { userId: AWA, state: served() }));
    await settle();
    expect(unwellStateOf(client, AWA, Date.now())).not.toBeNull();
    await act(async () => fire(UNWELL_SERVER_EVENTS.UNWELL_CLEARED, { userId: AWA, reason: 'better' }));
    await settle();
    expect(unwellStateOf(client, AWA, Date.now())).toBeNull();
    expect(store.getState().queue).toEqual([]);
  });
});
