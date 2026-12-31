import { InfiniteQueryObserver, QueryClient, focusManager, onlineManager } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import { BOOKMARKS_QUERY_KEY, bookmarkedPostsInfiniteOptions } from './bookmarked-posts';
import { updateCardPost } from './card-caches';
import { hashtagInfiniteOptions, hashtagQueryKey } from './hashtag-posts';
import type { HttpRequest, HttpTransport } from './http';
import { WHOLE_READ_INTERVAL_MS } from './whole-reads';

/**
 * **REVENIR SUR LES ENREGISTRÉES OU UN HASHTAG** (#26655, `web-fil-01`) — leur tête ne dit rien de la suite : ouvertes
 * au-delà d'une page, elles ne se relisent pas à un simple retour d'onglet ou de réseau.
 */
const closings: (() => void)[] = [];
afterEach(() => {
  closings.splice(0).forEach((close) => close());
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

const LISTS = {
  enregistrées: { options: bookmarkedPostsInfiniteOptions, queryKey: BOOKMARKS_QUERY_KEY, pagination: (page: number) => ({ limit: 20, hasMore: true, nextCursor: `c${page}` }) },
  hashtag: {
    options: (deps: Parameters<typeof bookmarkedPostsInfiniteOptions>[0], now?: () => number) => hashtagInfiniteOptions({ ...deps, tag: 'paris' }, now),
    queryKey: hashtagQueryKey('paris'),
    pagination: (page: number) => ({ limit: 20, hasMore: true, nextCursor: page * 20 }),
  },
} as const;

async function opened(list: keyof typeof LISTS, pages: number) {
  const { options, queryKey, pagination } = LISTS[list];
  const clock = { at: Date.parse('2026-12-28T10:00:00Z') };
  const asked: string[] = [];
  const transport = {
    request: async ({ path }: HttpRequest) => {
      asked.push(path);
      return { ok: true, data: [{ id: `p${asked.length}`, type: 'POST', createdAt: '2026-12-28T09:00:00Z' }], pagination: pagination(asked.length) };
    },
  } as unknown as HttpTransport;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.mount();
  const observer = new InfiniteQueryObserver(client, { ...options({ source: 'gateway', transport }, () => clock.at), staleTime: 0 } as never);
  const close = observer.subscribe(() => undefined);
  closings.push(() => (close(), client.unmount(), client.clear()));
  await settled();
  for (let page = 1; page < pages; page += 1) await observer.fetchNextPage();
  expect(asked).toHaveLength(pages);
  asked.length = 0;
  const comeBack = async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await settled();
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    await settled();
  };
  return { clock, asked, client, queryKey, comeBack };
}

for (const list of ['enregistrées', 'hashtag'] as const) {
  describe(`${list} — le retour`, () => {
    test('trois pages ouvertes : aucune relecture', async () => {
      const o = await opened(list, 3);
      await o.comeBack();
      expect(o.asked).toEqual([]);
    });

    test('une seule page : relue comme partout', async () => {
      const o = await opened(list, 1);
      await o.comeBack();
      expect(o.asked.length).toBeGreaterThan(0);
    });

    test('passé un quart d’heure, le premier retour relit tout, même si une carte a bougé entre-temps', async () => {
      const o = await opened(list, 3);
      o.clock.at += WHOLE_READ_INTERVAL_MS;
      updateCardPost(o.client, 'p1', (post) => ({ ...post, isLikedByMe: true }));
      await o.comeBack();
      expect(o.asked).toHaveLength(3);
      o.asked.length = 0;
      await o.comeBack();
      expect(o.asked).toEqual([]);
    });

    test('une invalidation (tirer pour rafraîchir, geste refusé) relit toujours', async () => {
      const o = await opened(list, 3);
      await o.client.invalidateQueries({ queryKey: o.queryKey });
      expect(o.asked).toHaveLength(3);
    });
  });
}
