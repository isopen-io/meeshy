import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { deferred, row, settle } from '@/test-support/live-relecture';
import { liveQueryClient } from '@/test-support/live-query-client';
import { routedTransport } from '@/test-support/routed-transport';

import { conversationsInfiniteOptions, CONVERSATIONS_QUERY_KEY, refreshConversations, relistConversations } from './conversations';
import type { ApiResult, HttpRequest } from './http';
import { createAppQueryClient } from './query-client';
import { createSessionStore } from './session';

/**
 * **CE QUE LE DELTA NE PEUT PAS PORTER SE RELIT EN ENTIER** (#26643). Tant que
 * la passerelle ne servait pas `updatedAt`, toute relecture était complète et
 * la question ne se posait pas ; servi, le delta s'active — et une
 * appartenance retrouvée ou une langue du Prisme changée, qui ne bougent pas
 * `Conversation.updatedAt`, n'en sortiraient jamais.
 */
const listOf = (): ApiResult<unknown> => ({
  ok: true,
  data: [row()],
  pagination: { limit: 30, offset: 0, total: 1, hasMore: false },
  cursorPagination: { limit: 30, hasMore: false, nextCursor: null },
  meta: { deletedConversationIds: [], deletedConversationIdsTruncated: false },
});

async function openedList(respond: (req: HttpRequest, call: number) => ApiResult<unknown> | Promise<ApiResult<unknown>> = listOf) {
  let count = 0;
  const { transport, calls } = routedTransport((req) => respond(req, (count += 1)));
  const queryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
  const deps = { source: 'gateway' as const, transport };
  await queryClient.fetchInfiniteQuery(conversationsInfiniteOptions(deps));
  const read = calls().length;
  const kinds = () => calls().slice(read).map((call) => (call.path.includes('updatedSince=') ? 'delta' : 'entière'));
  const reread = () => queryClient.refetchQueries({ queryKey: CONVERSATIONS_QUERY_KEY, exact: true });
  return { queryClient, deps, kinds, reread };
}

const relist = (queryClient: QueryClient): void => relistConversations(queryClient, { exact: true });

describe('la relecture de la liste après un geste, et après une coupure (#26643)', () => {
  test('une coupure se rattrape par UN delta', async () => {
    const { kinds, reread } = await openedList();
    await reread();
    expect(kinds()).toEqual(['delta']);
  });

  test('un geste que `updatedAt` ne porte pas réclame la liste entière, une seule fois', async () => {
    const { queryClient, kinds, reread } = await openedList();
    relist(queryClient);
    await reread();
    await reread();
    expect(kinds()).toEqual(['entière', 'delta']);
  });

  test('une relecture entière en échec ne solde pas la demande', async () => {
    const { queryClient, kinds, reread } = await openedList((_req, call) => (call === 2 ? { ok: false, status: 500, error: 'panne' } : listOf()));
    relist(queryClient);
    await reread();
    await reread();
    expect(kinds()).toEqual(['entière', 'entière']);
  });

  test('un geste fait pendant une relecture entière en réclame une autre', async () => {
    const first = deferred<ApiResult<unknown>>();
    const { queryClient, kinds, reread } = await openedList((_req, call) => (call === 2 ? first.promise : listOf()));
    relist(queryClient);
    const inFlight = reread();
    await Promise.resolve();
    relist(queryClient);
    first.resolve(listOf());
    await inFlight;
    await settle(queryClient);
    await reread();
    expect(kinds()).toEqual(['entière', 'entière']);
  });

  test('le tirer relit en entier, et la relecture suivante redevient un delta', async () => {
    const { queryClient, deps, kinds, reread } = await openedList();
    await refreshConversations(queryClient, deps);
    await reread();
    expect(kinds()).toEqual(['entière', 'delta']);
  });
});

const memoryStorage = () => {
  const raw = new Map<string, string>();
  return { getItem: (key: string) => raw.get(key) ?? null, setItem: (key: string, value: string) => void raw.set(key, value), removeItem: (key: string) => void raw.delete(key) };
};

test('la lecture entière d’un compte ne vaut pas pour le suivant : revenu, il relit la sienne en entier (#8674)', async () => {
  const session = createSessionStore({ storage: memoryStorage() });
  const signIn = (id: string) => session.getState().establish({ user: { id, username: id }, token: `jwt-${id}`, sessionToken: `s-${id}`, expiresIn: 86_400 });
  signIn('b');
  const queryClient = createAppQueryClient({ storage: memoryStorage(), buster: 'b', busterOf: (userId) => String(userId), session });
  const { transport, calls } = routedTransport(listOf);
  const deps = { source: 'gateway' as const, transport };
  const kinds = () => calls().map((call) => (call.path.includes('updatedSince=') ? 'delta' : 'entière'));
  const open = () => queryClient.fetchInfiniteQuery({ ...conversationsInfiniteOptions(deps), staleTime: 0 });

  await open();
  signIn('a');
  await open();
  signIn('b');
  expect(queryClient.getQueryData(CONVERSATIONS_QUERY_KEY)).toBeDefined();
  await open();
  await open();

  expect(kinds()).toEqual(['entière', 'entière', 'entière', 'delta']);
});

/**
 * Invalider la liste sans dire laquelle des deux relectures on attend est le
 * défaut que ce lot ferme : les seuls sites nus sont les rattrapages.
 */
const CATCH_UPS = ['lib/api/conversations-reread.ts', 'lib/api/realtime-thread-catch-up.ts', 'lib/api/socket.ts'];

test('aucun écran n’invalide la liste sans réclamer sa relecture entière', () => {
  const src = new URL('../../', import.meta.url).pathname;
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.startsWith('test-support/'));
  expect(files.length).toBeGreaterThan(500);
  const bare = files.filter((file) => /invalidateQueries\(\{\s*queryKey: CONVERSATIONS_QUERY_KEY/.test(readFileSync(join(src, file), 'utf8')));
  expect(bare.sort()).toEqual(CATCH_UPS);
});
