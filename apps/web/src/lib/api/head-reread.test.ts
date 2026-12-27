import { InfiniteQueryObserver, QueryClient, type InfiniteData } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';
import type { TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';

import { refreshTranslatedPublication } from '../translation/refresh-publication';
import { invalidateCardPost } from './card-caches';
import { feedInfiniteOptions, FEED_QUERY_KEY, refreshFeed } from './feed';
import type { FeedPage, FeedPageParam, FeedPost } from './feed-pages';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { commentsInfiniteOptions, type CommentPage } from './publication-comments';
import { WHOLE_READ_INTERVAL_MS } from './whole-reads';

/**
 * **REVENIR SUR UNE LISTE NE RELIT QUE SA TÊTE** (#26655, `web-fil-01`) — le fil ouvert jusqu'à sa troisième page
 * rejouait ses trois pages l'une après l'autre à chaque retour. La tête suffit : elle couvre tout ce qui est plus
 * récent que sa ligne la plus ancienne, et le reste n'a pas bougé de place.
 */

const EPOCH = Date.parse('2026-12-27T12:00:00Z');
/** `post(1)` est le plus récent. */
const post = (rank: number, more: Partial<FeedPost> = {}): FeedPost =>
  ({ id: `p${rank}`, type: 'POST', content: `v1`, createdAt: new Date(EPOCH - rank * 60_000).toISOString(), ...more }) as FeedPost;

const SIZE = 20;

/** Une passerelle qui pagine comme la vraie : une fenêtre chronologique, le curseur est la ligne la plus ancienne servie. */
function gateway(initial: readonly { readonly id: string }[]) {
  const state = { rows: initial as readonly { readonly id: string; readonly createdAt?: unknown }[], cursors: [] as (string | null)[] };
  const transport = {
    request: async (request: HttpRequest): Promise<ApiResult<unknown>> => {
      const cursor = new URLSearchParams(request.path.split('?')[1] ?? '').get('cursor');
      state.cursors.push(cursor);
      const older = cursor === null ? state.rows : state.rows.filter(({ createdAt }) => Date.parse(String(createdAt)) < Number(cursor));
      const data = older.slice(0, SIZE);
      const hasMore = older.length > SIZE;
      const last = data[data.length - 1];
      return { ok: true, data, pagination: { limit: SIZE, hasMore, nextCursor: hasMore && last ? String(Date.parse(String(last.createdAt))) : null } } as never;
    },
  } as unknown as HttpTransport;
  return { state, transport };
}

const clients: { readonly client: QueryClient; readonly stop: () => void }[] = [];
afterEach(() => clients.splice(0).forEach(({ client, stop }) => (stop(), client.clear())));

const range = (from: number, to: number): readonly FeedPost[] => Array.from({ length: to - from + 1 }, (_, index) => post(from + index));

function watching(rows: readonly { readonly id: string }[], clock: { at: number }) {
  const { state, transport } = gateway(rows);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 30_000 } } });
  const options = feedInfiniteOptions({ source: 'gateway', transport }, () => clock.at);
  const observer = new InfiniteQueryObserver<FeedPage, Error, InfiniteData<FeedPage, FeedPageParam>, readonly string[], FeedPageParam>(client, options as never);
  const stop = observer.subscribe(() => undefined);
  clients.push({ client, stop });
  const pages = () => client.getQueryData<InfiniteData<FeedPage>>(FEED_QUERY_KEY)?.pages.map(({ posts }) => posts.map(({ id }) => id)) ?? [];
  return { state, client, observer, transport, pages, settled: () => new Promise((resolve) => setTimeout(resolve, 1)) };
}

/** Le fil ouvert dans cet onglet, trois pages lues. */
async function threePages(rows: readonly FeedPost[] = range(1, 70), clock = { at: EPOCH }) {
  const w = watching(rows, clock);
  await w.settled();
  await w.observer.fetchNextPage();
  await w.observer.fetchNextPage();
  expect(w.state.cursors).toHaveLength(3);
  w.state.cursors.length = 0;
  return { ...w, clock };
}

describe('revenir sur le fil', () => {
  test('trois pages ouvertes : une requête au lieu de trois, et les trois pages restent', async () => {
    const w = await threePages();
    await w.client.invalidateQueries({ queryKey: FEED_QUERY_KEY });
    expect(w.state.cursors).toEqual([null]);
    expect(w.pages().map(({ length }) => length)).toEqual([20, 20, 20]);
    expect(w.pages().flat()).toEqual(range(1, 60).map(({ id }) => id));
  });

  test('la tête relue apporte les nouvelles, met les connues à jour, et ce qu’elle repousse descend d’une page', async () => {
    const w = await threePages();
    w.state.rows = [post(-1), post(0), post(1), post(2, { content: 'v2' }), ...range(3, 70)];
    await w.client.invalidateQueries({ queryKey: FEED_QUERY_KEY });
    const [head, second] = w.client.getQueryData<InfiniteData<FeedPage>>(FEED_QUERY_KEY)?.pages ?? [];
    expect(head?.posts.map(({ id }) => id).slice(0, 4)).toEqual(['p-1', 'p0', 'p1', 'p2']);
    expect(head?.posts[3]?.content).toBe('v2');
    expect(second?.posts.map(({ id }) => id).slice(0, 3)).toEqual(['p19', 'p20', 'p21']);
    expect(new Set(w.pages().flat()).size).toBe(62);
  });

  test('une publication retirée quitte la liste, aucune n’est sautée', async () => {
    const w = await threePages();
    w.state.rows = range(1, 70).filter(({ id }) => id !== 'p5');
    await w.client.invalidateQueries({ queryKey: FEED_QUERY_KEY });
    expect(w.pages().flat()).toEqual(range(1, 60).filter(({ id }) => id !== 'p5').map(({ id }) => id));
  });

  test('la page suivante reprend où la lecture s’était arrêtée', async () => {
    const w = await threePages();
    await w.client.invalidateQueries({ queryKey: FEED_QUERY_KEY });
    w.state.cursors.length = 0;
    await w.observer.fetchNextPage();
    expect(w.state.cursors).toHaveLength(1);
    expect(w.pages().flat()).toEqual(range(1, 70).map(({ id }) => id));
  });

  test('plus d’une page de nouveautés : la liste se relit entière plutôt que d’en cacher', async () => {
    const w = await threePages();
    w.state.rows = range(-39, 70);
    await w.client.invalidateQueries({ queryKey: FEED_QUERY_KEY });
    expect(w.pages().flat()).toEqual(range(-39, 20).map(({ id }) => id));
  });

  test('passé un quart d’heure, tout se relit : une publication d’un inconnu ne se corrige que là', async () => {
    const w = await threePages();
    w.clock.at += WHOLE_READ_INTERVAL_MS + 1;
    await w.client.invalidateQueries({ queryKey: FEED_QUERY_KEY });
    expect(w.state.cursors).toHaveLength(3);
    w.state.cursors.length = 0;
    await w.client.invalidateQueries({ queryKey: FEED_QUERY_KEY });
    expect(w.state.cursors).toEqual([null]);
  });

  test('au lancement, le fil gardé sur l’appareil se montre, puis cède la place à la tête relue : une requête, pas trois', async () => {
    const clock = { at: EPOCH };
    const seed = await threePages(range(1, 70), clock);
    const kept = JSON.parse(JSON.stringify(seed.client.getQueryData(FEED_QUERY_KEY))) as InfiniteData<FeedPage, FeedPageParam>;
    const { state, transport } = gateway(range(10, 70));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 30_000 } } });
    client.setQueryData(FEED_QUERY_KEY, kept, { updatedAt: 1 });
    const observer = new InfiniteQueryObserver(client, feedInfiniteOptions({ source: 'gateway', transport }, () => clock.at) as never);
    clients.push({ client, stop: observer.subscribe(() => undefined) });
    expect(client.getQueryData<InfiniteData<FeedPage>>(FEED_QUERY_KEY)?.pages).toHaveLength(3);
    await seed.settled();
    expect(state.cursors).toEqual([null]);
    expect(client.getQueryData<InfiniteData<FeedPage>>(FEED_QUERY_KEY)?.pages.map(({ posts }) => posts[0]?.id)).toEqual(['p10']);
  });

  test('tirer pour rafraîchir garde sa promesse : la première page, seule', async () => {
    const w = await threePages();
    await refreshFeed(w.client, { source: 'gateway', transport: w.transport });
    expect(w.state.cursors).toEqual([null]);
    expect(w.pages()).toHaveLength(1);
  });

  test('une tête en panne laisse la liste entière', async () => {
    const w = await threePages();
    (w.transport as { request: unknown }).request = async () => ({ ok: false, status: 503, error: 'panne' });
    await w.client.invalidateQueries({ queryKey: FEED_QUERY_KEY }).catch(() => undefined);
    expect(w.pages().flat()).toHaveLength(60);
  });
});

describe('une ligne nommée se relit où qu’elle soit', () => {
  test('un « aimer » refusé parce que déjà posé ailleurs relit la page qui porte la carte', async () => {
    const w = await threePages();
    invalidateCardPost(w.client, 'p45');
    await w.settled();
    expect(w.state.cursors).toHaveLength(3);
  });
});

async function twoCommentPages() {
  const rows = range(1, 50).map(({ id, createdAt }) => ({ id, createdAt, content: 'x' }));
  const { state, transport } = gateway(rows);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const options = commentsInfiniteOptions({ source: 'gateway', transport, postId: 'x' });
  const observer = new InfiniteQueryObserver(client, options as never);
  clients.push({ client, stop: observer.subscribe(() => undefined) });
  await new Promise((resolve) => setTimeout(resolve, 1));
  await observer.fetchNextPage();
  state.cursors.length = 0;
  return { state, transport, client, options };
}

describe('le fil de commentaires suit la même loi', () => {
  test('deux pages ouvertes : une requête, les deux pages restent', async () => {
    const { state, client, options } = await twoCommentPages();
    await client.invalidateQueries({ queryKey: options.queryKey });
    expect(state.cursors).toEqual([null]);
    expect(client.getQueryData<InfiniteData<CommentPage>>(options.queryKey)?.pages.flatMap(({ comments }) => comments)).toHaveLength(40);
  });

  test('la traduction demandée d’un commentaire de la seconde page y arrive', async () => {
    const { state, client, transport } = await twoCommentPages();
    const entry = { request: { target: { kind: 'comment' }, targetLanguage: 'fr' }, place: { kind: 'post', postId: 'x', commentId: 'p30' } } as unknown as TranslationEntry;
    await refreshTranslatedPublication(entry, { queryClient: client, source: 'gateway', transport });
    expect(state.cursors).toHaveLength(2);
  });
});
