import { InfiniteQueryObserver, type QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';
import { LIVE_RECEIPTS_CAPABILITY } from '@meeshy/shared/types/live-receipts';

import { endToEndRegimeLedger } from '@/lib/end-to-end-regime-ledger';
import { settle } from '@/test-support/live-relecture';
import { liveQueryClient } from '@/test-support/live-query-client';
import { routedTransport } from '@/test-support/routed-transport';
import { localMessage } from '@/test-support/thread-cache';

import { CAPABILITIES_HEADER } from './capabilities';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { closeLiveSpan, openLiveSpan } from './live-span';
import { messagesInfiniteOptions, messagesQueryKey, patchThreadMessages } from './messages';
import { requestFullThreadRead } from './messages-revalidation';
import type { MessagesInfiniteData } from './messages-pages';
import type { Message } from './types';

/**
 * ROUVRIR UN FIL DONT SEULS LES ACCUSÉS ONT BOUGÉ (#26651) — la passerelle de ce témoin suit la vraie loi : sous
 * `live-receipts`, son ETag ignore les compteurs ; sans la capacité, tout le corps compte.
 */
type Server = { rows: readonly Message[]; readonly old?: boolean };

const mine = (over: Partial<Message> = {}): Message => ({ ...localMessage({ id: 'm1', conversationId: 'c-a', senderId: 'me', content: 'arrivé ?', createdAt: new Date('2026-12-28T10:00:00.000Z') }), deliveredCount: 0, readCount: 0, ...over }) as Message;

const announces = (req: HttpRequest): boolean => (req.headers?.[CAPABILITIES_HEADER] ?? '').split(',').includes(LIVE_RECEIPTS_CAPABILITY);
const conditional = (req: HttpRequest): boolean => req.headers?.['If-None-Match'] !== undefined;

function opened(server: Server, params: { readonly conversationId?: string; readonly identity?: string } = {}) {
  const { conversationId = 'c-a', identity = 'u:me' } = params;
  const served: number[] = [];
  const { transport, calls } = routedTransport((req): ApiResult<unknown> | undefined => {
    if (!req.path.includes('/messages')) return undefined;
    const live = announces(req) && server.old !== true;
    const etag = `${live ? 'W/' : ''}"${JSON.stringify(server.rows.map((row) => (live ? { ...row, deliveredCount: 0, readCount: 0 } : row)))}"`;
    if (req.headers?.['If-None-Match'] === etag) {
      served.push(304);
      return { ok: false, status: 304, error: 'Erreur 304' };
    }
    served.push(200);
    return { ok: true, data: server.rows, etag, cursorPagination: { limit: 50, hasMore: false, nextCursor: null } } as ApiResult<unknown>;
  });
  const queryClient: QueryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
  const observer = new InfiniteQueryObserver(queryClient, { ...messagesInfiniteOptions({ source: 'gateway', transport: { ...transport, identity: () => identity } as HttpTransport }, conversationId), enabled: false });
  const read = async (): Promise<Message | undefined> => {
    await observer.refetch();
    await settle(queryClient);
    return queryClient.getQueryData<MessagesInfiniteData>(messagesQueryKey(conversationId))?.pages[0]?.messages[0];
  };
  return { queryClient, calls, served, read };
}

describe('la fenêtre d’un fil se revalide sans ses accusés (#26651)', () => {
  test('un accusé seul : 304, et le fil garde la coche que le socket vient de poser', async () => {
    const server: Server = { rows: [mine()] };
    const { queryClient, served, read } = opened(server);
    openLiveSpan(queryClient);
    await read();
    server.rows = [mine({ deliveredCount: 1, readCount: 1 })];
    patchThreadMessages(queryClient, 'c-a', (rows) => rows.map((row) => ({ ...row, deliveredCount: 1, readCount: 1 })));
    const message = await read();
    expect(served).toEqual([200, 304]);
    expect(message).toMatchObject({ content: 'arrivé ?', readCount: 1 });
  });

  test('un texte modifié repart entier, et sa version suivante se revalide à son tour', async () => {
    const server: Server = { rows: [mine()] };
    const { queryClient, served, read } = opened(server);
    openLiveSpan(queryClient);
    await read();
    server.rows = [mine({ content: 'corrigé' })];
    expect((await read())?.content).toBe('corrigé');
    await read();
    expect(served).toEqual([200, 200, 304]);
  });

  test('après une coupure, la lecture est entière : un accusé manqué revient', async () => {
    const server: Server = { rows: [mine()] };
    const { queryClient, served, calls, read } = opened(server);
    openLiveSpan(queryClient);
    await read();
    closeLiveSpan(queryClient);
    server.rows = [mine({ readCount: 1 })];
    openLiveSpan(queryClient);
    expect((await read())?.readCount).toBe(1);
    expect(served).toEqual([200, 200]);
    expect(calls().map(conditional)).toEqual([false, false]);
    expect(calls().map((req) => req.cache)).toEqual(['reload', 'reload']);
  });

  test('sans connexion tenue, ou quand tout doit être relu, rien ne se revalide', async () => {
    const server: Server = { rows: [mine()] };
    const { queryClient, calls, read } = opened(server);
    await read();
    await read();
    openLiveSpan(queryClient);
    await read();
    requestFullThreadRead(queryClient, 'c-a');
    await read();
    expect(calls().map(conditional)).toEqual([false, false, false, false]);
  });

  test('un fil chiffré n’annonce rien et garde sa lecture d’avant ; un invité aussi', async () => {
    endToEndRegimeLedger.getState().learnEndToEnd('c-e2ee');
    const sealed = opened({ rows: [mine()] }, { conversationId: 'c-e2ee' });
    const guest = opened({ rows: [mine()] }, { identity: 'g:jeton' });
    for (const thread of [sealed, guest]) {
      openLiveSpan(thread.queryClient);
      await thread.read();
      await thread.read();
      expect(thread.calls().map((req) => [announces(req), conditional(req), req.cache])).toEqual([[false, false, undefined], [false, false, undefined]]);
    }
    endToEndRegimeLedger.getState().reset();
  });

  test('une passerelle d’avant, à l’ETag strict : un accusé repart entier, rien ne se perd', async () => {
    const server: Server = { rows: [mine()], old: true };
    const { queryClient, served, read } = opened(server);
    openLiveSpan(queryClient);
    await read();
    await read();
    server.rows = [mine({ readCount: 1 })];
    expect((await read())?.readCount).toBe(1);
    expect(served).toEqual([200, 304, 200]);
  });
});
