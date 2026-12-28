import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { conversationStore } from '@/lib/conversation-store';
import type { SocketClient, SocketHandler } from '@/lib/net/socket';
import { createOutboxStore } from '@/lib/send/outbox-store';

import { BLOCKED_USERS_QUERY_KEY, FRIEND_SUGGESTIONS_QUERY_KEY, FRIENDS_QUERY_PREFIX, FRIENDS_STALE_TIME, RELATION_LINKS_QUERY_KEY } from './friends-keys';
import { ENGAGEMENT_PROGRESS_QUERY_KEY } from './game-state-order';
import { MY_PROFILE_QUERY_KEY } from './me-keys';
import { createRealtimeConnection } from './socket';
import { createTypingStore } from './typing-store';

function connect() {
  const handlers = new Map<string, Set<SocketHandler>>();
  const socket: SocketClient = {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    on: (event, handler) => void handlers.set(event, (handlers.get(event) ?? new Set()).add(handler as SocketHandler)),
    off: (event, handler) => void handlers.get(event)?.delete(handler as SocketHandler),
    emit: () => undefined,
  };
  const queryClient = new QueryClient();
  const { destroy } = createRealtimeConnection(
    { token: 't', sessionToken: 's' },
    {
      base: '',
      socketFactory: () => socket,
      queryClient,
      typing: createTypingStore(),
      conversationStore,
      outbox: createOutboxStore(),
      viewerId: () => 'u-viewer',
      onClearSession: () => undefined,
      scheduleTimeout: () => null,
      clearTimeoutFn: () => undefined,
    },
  );
  return { socket: { fire: (event: string, payload: unknown) => [...(handlers.get(event) ?? [])].forEach((handler) => handler(payload)) }, queryClient, destroy };
}

const isInvalidated = (queryClient: QueryClient, queryKey: readonly unknown[]): boolean => queryClient.getQueryState(queryKey)?.isInvalidated === true;

const settle = async (queryClient: QueryClient): Promise<void> => {
  for (let i = 0; i < 20 && queryClient.isFetching() > 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

/**
 * **CE QUE CETTE PAGE VIENT DE LIRE, OU QU'AUCUN ÉVÈNEMENT NE TIENT** (#26652, #26647) — les deux seules dispenses, et
 * leurs bornes.
 */
describe('#26652 / #26647 — ce que l’authentification ne relit pas', () => {
  const JUST_READ = [['/me', MY_PROFILE_QUERY_KEY], ['la progression', ENGAGEMENT_PROGRESS_QUERY_KEY]] as const;

  for (const [nom, queryKey] of JUST_READ) {
    test(`${nom} : lue par cette page à l’instant ⇒ une seule lecture ; à la reconnexion, relue`, async () => {
      const { socket, queryClient, destroy } = connect();
      const server = { calls: 0 };
      const queryFn = async () => ({ quoi: (server.calls += 1) });
      const stop = new QueryObserver(queryClient, { queryKey, queryFn, staleTime: Number.POSITIVE_INFINITY }).subscribe(() => undefined);
      await settle(queryClient);

      socket.fire(SERVER_EVENTS.AUTHENTICATED, { success: true });
      await settle(queryClient);
      expect(server.calls).toBe(1);

      socket.fire(SERVER_EVENTS.AUTHENTICATED, { success: true });
      await settle(queryClient);
      expect(server.calls).toBe(2);
      stop();
      destroy();
    });

    test(`${nom} : une connexion lente à s’établir ⇒ relue`, () => {
      const { socket, queryClient, destroy } = connect();
      queryClient.setQueryData(queryKey, { quoi: 'servi' }, { updatedAt: Date.now() - 11_000 });
      socket.fire(SERVER_EVENTS.AUTHENTICATED, { success: true });
      expect(isInvalidated(queryClient, queryKey)).toBe(true);
      destroy();
    });
  }

  test('après une coupure : demandes, contacts et liens relus ; bloqués et suggestions récents, non', () => {
    const { socket, queryClient, destroy } = connect();
    const held = [BLOCKED_USERS_QUERY_KEY, FRIEND_SUGGESTIONS_QUERY_KEY] as const;
    const moved = [[...FRIENDS_QUERY_PREFIX, 'received'], [...FRIENDS_QUERY_PREFIX, 'sent'], RELATION_LINKS_QUERY_KEY] as const;
    socket.fire(SERVER_EVENTS.AUTHENTICATED, { success: true });
    [...held, ...moved].forEach((queryKey) => queryClient.setQueryData(queryKey, { quoi: 'servi avant la coupure' }));

    socket.fire(SERVER_EVENTS.AUTHENTICATED, { success: true });

    expect(moved.map((queryKey) => isInvalidated(queryClient, queryKey))).toEqual([true, true, true]);
    expect(held.map((queryKey) => isInvalidated(queryClient, queryKey))).toEqual([false, false]);
    destroy();
  });

  test('bloqués et suggestions plus vieux que leur fenêtre se relisent, et un évènement d’amitié relit toute la famille', () => {
    const { socket, queryClient, destroy } = connect();
    socket.fire(SERVER_EVENTS.AUTHENTICATED, { success: true });
    queryClient.setQueryData(BLOCKED_USERS_QUERY_KEY, [], { updatedAt: Date.now() - FRIENDS_STALE_TIME });
    queryClient.setQueryData(FRIEND_SUGGESTIONS_QUERY_KEY, []);

    socket.fire(SERVER_EVENTS.AUTHENTICATED, { success: true });
    expect([BLOCKED_USERS_QUERY_KEY, FRIEND_SUGGESTIONS_QUERY_KEY].map((queryKey) => isInvalidated(queryClient, queryKey))).toEqual([true, false]);

    socket.fire(SERVER_EVENTS.FRIEND_REQUEST_ACCEPTED, {});
    expect(isInvalidated(queryClient, FRIEND_SUGGESTIONS_QUERY_KEY)).toBe(true);
    destroy();
  });
});
