import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { conversationStore } from '@/lib/conversation-store';
import type { SocketClient, SocketFactory, SocketHandler } from '@/lib/net/socket';
import { createOutboxStore } from '@/lib/send/outbox-store';

import { CONVERSATIONS_QUERY_KEY } from './conversations';
import type { ConversationsInfiniteData } from './conversations-pages';
import { createRealtimeConnection, type RealtimeDeps } from './socket';
import type { Conversation } from './types';
import { createTypingStore } from './typing-store';

/**
 * #14452 — une demande acceptée sur un autre appareil quitte la boîte de
 * demandes ICI aussi : `conversation:message-request-updated` invalide la
 * liste pour qu'elle se relise (la relecture sert `messageRequest: null`),
 * sans retirer la ligne — la conversation existe toujours, seule sa boîte
 * change. Le nom est épelé en littéral : le contrat ne le déclare pas encore.
 */
const MESSAGE_REQUEST_UPDATED = 'conversation:message-request-updated';
const VIEWER = 'u-viewer';

function fakeSocket(): SocketClient & { fire(event: string, payload: unknown): void } {
  const handlers = new Map<string, Set<SocketHandler>>();
  const state = { connected: false };
  return {
    get connected() {
      return state.connected;
    },
    connect: () => {
      state.connected = true;
    },
    disconnect: () => {
      state.connected = false;
    },
    on: (event, handler) => {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(handler as SocketHandler));
    },
    off: (event, handler) => {
      handlers.get(event)?.delete(handler as SocketHandler);
    },
    emit: () => undefined,
    fire: (event, payload) => {
      for (const handler of handlers.get(event) ?? []) handler(payload);
    },
  };
}

function connected(queryClient: QueryClient = new QueryClient()) {
  const socket = fakeSocket();
  const socketFactory: SocketFactory = () => socket;
  const gone: string[] = [];
  const deps: RealtimeDeps = {
    base: 'https://gate.staging.meeshy.me',
    socketFactory,
    queryClient,
    typing: createTypingStore(),
    conversationStore,
    outbox: createOutboxStore(),
    viewerId: () => VIEWER,
    onClearSession: () => undefined,
    onConversationGone: (id) => gone.push(id),
  };
  const connection = createRealtimeConnection({ token: 't', sessionToken: 's' }, deps);
  return { socket, queryClient, gone, destroy: connection.destroy };
}

const SERVED_AT = '2026-11-17T08:00:00.000Z';

const row = (id: string): Conversation =>
  ({ id, type: 'direct', status: 'active', visibility: 'private', isActive: true, memberCount: 2, participants: [], createdAt: SERVED_AT, updatedAt: SERVED_AT }) as unknown as Conversation;

function seedList(queryClient: QueryClient, ids: readonly string[]): void {
  queryClient.setQueryData<ConversationsInfiniteData>(CONVERSATIONS_QUERY_KEY, {
    pages: [
      {
        conversations: ids.map(row),
        pagination: { limit: 30, offset: 0, total: ids.length, hasMore: false },
        cursorPagination: { limit: 30, hasMore: false, nextCursor: null },
      },
    ],
    pageParams: [undefined],
  });
}

const listed = (queryClient: QueryClient): readonly string[] =>
  queryClient.getQueryData<ConversationsInfiniteData>(CONVERSATIONS_QUERY_KEY)?.pages.flatMap((page) => page.conversations.map((c) => c.id)) ?? [];

describe('conversation:message-request-updated — acceptée ailleurs (#14452)', () => {
  test('la liste se relit, la ligne reste : seule la boîte change', () => {
    const { socket, queryClient, gone, destroy } = connected();
    seedList(queryClient, ['c-a', 'c-b']);

    socket.fire(MESSAGE_REQUEST_UPDATED, { conversationId: 'c-a', messageRequest: null });

    expect(queryClient.getQueryState(CONVERSATIONS_QUERY_KEY)?.isInvalidated).toBe(true);
    expect(listed(queryClient)).toEqual(['c-a', 'c-b']);
    expect(gone).toEqual([]);
    destroy();
  });
});
