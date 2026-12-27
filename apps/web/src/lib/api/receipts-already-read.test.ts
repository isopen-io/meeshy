import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import { createConversationStore } from '@/lib/conversation-store';
import type { NotificationRecord } from '@/lib/notifications/record';
import { isolateSessionStore } from '@/test-support/session-isolation';

import { conversationQueryKey, CONVERSATIONS_QUERY_KEY } from './conversations';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { createNotificationLiveHandlers } from './notifications-live';
import { markCaughtUp, readReceiptQueueSizeForTests, resetReadReceiptQueueForTests } from './receipts';
import type { Conversation } from './types';

/**
 * **ROUVRIR UN FIL DÉJÀ LU N'ÉCRIT RIEN** (#26650) — chaque accusé redondant
 * coûte une écriture et une diffusion à tous les participants. Ce qui dispense
 * de l'écrire est ce que la passerelle a CONFIRMÉ, jamais l'état optimiste.
 */
isolateSessionStore();
afterEach(() => resetReadReceiptQueueForTests());

const conversation = (partial: Partial<Conversation>): Conversation =>
  ({ id: 'c1', type: 'direct', status: 'active', isActive: true, memberCount: 2, participants: [], createdAt: new Date(0), updatedAt: new Date(0), unreadCount: 0, ...partial }) as Conversation;

function bench(held: { readonly row?: Partial<Conversation>; readonly detail?: Partial<Conversation> }) {
  const queryClient = new QueryClient();
  if (held.row !== undefined) {
    queryClient.setQueryData(CONVERSATIONS_QUERY_KEY, {
      pages: [{ conversations: [conversation(held.row)], pagination: { limit: 30, offset: 0, total: 1, hasMore: false }, cursorPagination: { limit: 30, hasMore: false, nextCursor: null } }],
      pageParams: [undefined],
    });
  }
  if (held.detail !== undefined) queryClient.setQueryData(conversationQueryKey('c1'), conversation(held.detail));
  const store = createConversationStore();
  const posted: string[] = [];
  const answers = { next: { ok: true, data: { type: 'read', markedCount: 0, unreadCount: 0 } } as ApiResult<unknown> };
  const answer = async (req: HttpRequest): Promise<ApiResult<unknown>> => {
    posted.push(req.path);
    return answers.next;
  };
  const transport = Object.assign(answer, { request: answer }) as unknown as HttpTransport;
  const caughtUp = (conversationId = 'c1', caughtUpToMessageId = 'm9') =>
    markCaughtUp({ conversationId, caughtUpToMessageId, deps: { source: 'gateway', transport, store, queryClient } });
  return { queryClient, store, posted, answers, caughtUp };
}

const READ = { unreadCount: 0, lastReadMessageId: 'm9' };
const receiptsOf = (id: string) => `/api/v1/conversations/${id}/receipts`;

describe('markCaughtUp — la frontière confirmée n’a pas avancé (#26650)', () => {
  test('la fiche dit déjà lu jusqu’à ce message : aucune requête, aucune pastille', async () => {
    const { posted, caughtUp, store } = bench({ detail: READ, row: { unreadCount: 0 } });
    await caughtUp();
    expect(posted).toEqual([]);
    expect(store.getState().overrides['c1']?.unreadCount).toBeUndefined();
  });

  test('deux ouvertures de suite : une seule requête, la première confirme', async () => {
    const { posted, caughtUp } = bench({ detail: { unreadCount: 2, lastReadMessageId: 'm7' } });
    await caughtUp();
    await caughtUp();
    expect(posted).toEqual([receiptsOf('c1')]);
  });

  const OWED: readonly (readonly [string, Parameters<typeof bench>[0]])[] = [
    ['un message de plus', { detail: { unreadCount: 0, lastReadMessageId: 'm8' } }],
    ['des non-lus sur la fiche', { detail: { unreadCount: 1, lastReadMessageId: 'm9' } }],
    ['des non-lus sur la seule rangée (marquée non lue ailleurs)', { detail: READ, row: { unreadCount: 1 } }],
    ['aucune frontière connue', { row: { unreadCount: 0 } }],
    ['rien en cache', {}],
  ];
  for (const [name, held] of OWED) {
    test(`${name} : l’accusé part`, async () => {
      const { posted, caughtUp } = bench(held);
      await caughtUp();
      expect(posted).toEqual([receiptsOf('c1')]);
    });
  }

  test('un « non lu » local pas encore confirmé : l’accusé part, l’état optimiste ne dispense de rien', async () => {
    const { posted, caughtUp, store } = bench({ detail: READ });
    store.getState().markUnread('c1');
    await caughtUp();
    expect(posted).toEqual([receiptsOf('c1')]);
  });

  test('un accusé d’une AUTRE conversation attend : rouvrir un fil lu le fait repartir', async () => {
    const { posted, answers, caughtUp } = bench({ detail: READ });
    answers.next = { ok: false, status: 503, error: 'indisponible' };
    await caughtUp('c2', 'x1');
    expect(readReceiptQueueSizeForTests()).toBe(1);

    answers.next = { ok: true, data: {} };
    await caughtUp();
    expect(posted).toEqual([receiptsOf('c2'), receiptsOf('c2')]);
    expect(readReceiptQueueSizeForTests()).toBe(0);
  });

  test('une réaction s’est annoncée sans nouveau message : l’accusé part, il solde la notification — une fois', async () => {
    const { posted, queryClient, caughtUp } = bench({ detail: READ });
    const reaction = {
      id: 'n1',
      userId: 'u-viewer',
      type: 'message_reaction',
      priority: 'normal',
      title: 'Awa',
      content: '❤️',
      actor: { id: 'u-awa', username: 'awa', displayName: 'Awa' },
      context: { conversationId: 'c1', messageId: 'm9' },
      metadata: {},
      state: { isRead: false, readAt: null, createdAt: '2026-12-27T10:00:00.000Z' },
    } as unknown as NotificationRecord;
    createNotificationLiveHandlers({ queryClient }).onNew(reaction);
    await caughtUp();
    await caughtUp();
    expect(posted).toEqual([receiptsOf('c1')]);
  });
});
