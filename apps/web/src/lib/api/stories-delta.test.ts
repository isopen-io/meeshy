import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterAll, afterEach, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { STORIES_QUERY_PREFIX, storyFeedQueryOptions, storyTrayQueryOptions, type StoryTrayPost } from './stories';
import { OWN_COUNTS_INTERVAL_MS, SEEN_ELSEWHERE_INTERVAL_MS } from './stories-delta';
import { storyViewedStore } from './story-viewed-store';
import { rereadWhole } from './whole-reads';

/**
 * **LES STORIES NE RAPATRIENT QUE CE QUI A CHANGÉ** (#26655, `web-fil-07` et `web-fil-08`) — chaque relecture du plateau et
 * chaque ouverture du lecteur redemandaient les cinquante stories.
 */

const NOW = Date.parse('2026-12-27T12:00:00Z');
const iso = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();

type Served = StoryTrayPost & { readonly updatedAt?: string };
const story = (id: string, more: Partial<Served> = {}): Served => ({
  id,
  type: 'STORY',
  createdAt: iso(-60),
  updatedAt: iso(-60),
  expiresAt: iso(20 * 60),
  author: { id: 'ines' },
  ...more,
});

type Answer = { readonly data: readonly Served[]; readonly meta?: Record<string, unknown>; readonly hasMore?: boolean };
const SETTLED = { deletedIds: [], deletedIdsTruncated: false };

const clients: { readonly client: QueryClient; readonly stop: () => void }[] = [];
afterEach(() => clients.splice(0).forEach(({ client, stop }) => (stop(), client.clear())));

const seenBefore = storyViewedStore.getState().ids;
afterAll(() => storyViewedStore.setState({ ids: seenBefore }));

function open(first: readonly Served[], corpus: typeof storyTrayQueryOptions | typeof storyFeedQueryOptions = storyTrayQueryOptions) {
  const clock = { at: NOW };
  const asked: (string | null)[] = [];
  const next: { answer: (since: string | null) => Answer } = { answer: () => ({ data: first, meta: SETTLED }) };
  const transport = {
    identity: () => 'u:moi',
    request: async (request: HttpRequest): Promise<ApiResult<unknown>> => {
      const since = new URLSearchParams(request.path.split('?')[1] ?? '').get('updatedSince');
      asked.push(since);
      const { data, meta, hasMore } = next.answer(since);
      return { ok: true, data, meta, pagination: { limit: 50, hasMore: hasMore ?? false, nextCursor: null } } as never;
    },
  } as unknown as HttpTransport;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const options = corpus({ source: 'gateway', transport }, () => clock.at);
  const observer = new QueryObserver<readonly Served[]>(client, { ...options, staleTime: Infinity } as never);
  const start = async () => {
    clients.push({ client, stop: observer.subscribe(() => undefined) });
    await new Promise((resolve) => setTimeout(resolve, 1));
  };
  const reread = () => client.invalidateQueries({ queryKey: options.queryKey });
  const ids = () => client.getQueryData<readonly Served[]>(options.queryKey)?.map(({ id }) => id);
  const held = (id: string) => client.getQueryData<readonly Served[]>(options.queryKey)?.find((row) => row.id === id);
  return { clock, asked, next, client, options, start, reread, ids, held };
}

describe('le plateau de stories', () => {
  test('la relecture ne demande que ce qui a bougé depuis la plus récente story tenue, sur l’horloge du serveur', async () => {
    const o = open([story('b', { createdAt: iso(-10), updatedAt: iso(-10) }), story('a')]);
    await o.start();
    o.next.answer = () => ({ data: [story('a', { updatedAt: iso(-1), isViewedByMe: true })], meta: SETTLED });
    await o.reread();
    expect(o.asked).toEqual([null, new Date(NOW - 10 * 60_000 - 5_000).toISOString()]);
    expect(o.ids()).toEqual(['b', 'a']);
    expect(o.held('a')?.isViewedByMe).toBe(true);
  });

  test('une story neuve prend sa place, une story retirée s’en va', async () => {
    const o = open([story('b', { createdAt: iso(-10) }), story('a')]);
    await o.start();
    o.next.answer = () => ({ data: [story('c', { createdAt: iso(-2), updatedAt: iso(-2) })], meta: { deletedIds: ['b'], deletedIdsTruncated: false } });
    await o.reread();
    expect(o.ids()).toEqual(['c', 'a']);
  });

  test('une story échue quitte le plateau ; la mienne y reste pendant son archive', async () => {
    const o = open([story('sienne', { expiresAt: iso(2) }), story('mienne', { expiresAt: iso(2), author: { id: 'moi' } }), story('a')]);
    await o.start();
    o.clock.at = NOW + 3 * 60_000;
    o.next.answer = () => ({ data: [], meta: SETTLED });
    await o.reread();
    expect(o.ids()).toEqual(['mienne', 'a']);
  });

  test('sortie de mon audience, une story ne s’annonce pas : la lecture entière suivante la retire', async () => {
    const o = open([story('b', { createdAt: iso(-10) }), story('a')]);
    await o.start();
    o.next.answer = (since) => ({ data: since === null ? [story('a')] : [], meta: SETTLED });
    await o.reread();
    expect(o.ids()).toEqual(['b', 'a']);
    o.clock.at = NOW + SEEN_ELSEWHERE_INTERVAL_MS;
    await o.reread();
    expect(o.asked.at(-1)).toBeNull();
    expect(o.ids()).toEqual(['a']);
  });

  test('une relecture entière due, après un retrait refusé, part sans borne', async () => {
    const o = open([story('a')]);
    await o.start();
    await rereadWhole(o.client, { queryKey: STORIES_QUERY_PREFIX });
    expect(o.asked).toEqual([null, null]);
  });

  test('au lancement, le plateau gardé sur l’appareil se relit en entier', async () => {
    const o = open([story('a')]);
    o.client.setQueryData(o.options.queryKey, [story('b'), story('a')], { updatedAt: 1 });
    await o.start();
    await o.reread();
    expect(o.asked[0]).toBeNull();
    expect(o.ids()).toEqual(['a']);
  });

  const UNPROVEN: readonly (readonly [string, Answer])[] = [
    ['les retraits sont tronqués', { data: [], meta: { deletedIds: ['x'], deletedIdsTruncated: true } }],
    ['le delta déborde sa page', { data: [story('a')], meta: SETTLED, hasMore: true }],
    ['une passerelle plus ancienne ne dit rien des retraits', { data: [story('a')] }],
  ];
  for (const [why, delta] of UNPROVEN) {
    test(`${why} : lecture entière`, async () => {
      const o = open([story('b'), story('a')]);
      await o.start();
      o.next.answer = (since) => (since === null ? { data: [story('a')], meta: SETTLED } : delta);
      await o.reread();
      expect(o.asked).toHaveLength(3);
      expect(o.asked[2]).toBeNull();
      expect(o.ids()).toEqual(['a']);
    });
  }

  /* Une vue ne date pas la story (`postCounters.ts`) : ni « vue par moi » ni le compte de vues ne reviennent par le delta. */
  test('une story vue ici est tenue pour vue à la relecture suivante', async () => {
    const o = open([story('b', { isViewedByMe: false }), story('a', { isViewedByMe: false })]);
    await o.start();
    storyViewedStore.getState().markViewed('b');
    o.next.answer = () => ({ data: [], meta: SETTLED });
    await o.reread();
    expect([o.held('b')?.isViewedByMe, o.held('a')?.isViewedByMe]).toEqual([true, false]);
  });

  test('mes stories en ligne : leur compte de vues se relit en entier, au plus une fois par minute', async () => {
    const o = open([story('mienne', { author: { id: 'moi' }, viewCount: 3 }), story('a')]);
    await o.start();
    o.next.answer = (since) => (since === null ? { data: [story('mienne', { author: { id: 'moi' }, viewCount: 9 })], meta: SETTLED } : { data: [], meta: SETTLED });
    await o.reread();
    expect(o.asked.at(-1)).not.toBeNull();
    o.clock.at = NOW + OWN_COUNTS_INTERVAL_MS;
    await o.reread();
    expect(o.asked.at(-1)).toBeNull();
    expect(o.held('mienne')?.viewCount).toBe(9);
  });

  test('un geste posé pendant la relecture n’est pas défait', async () => {
    const o = open([story('b'), story('a')]);
    await o.start();
    o.next.answer = () => {
      o.client.setQueryData<readonly Served[]>(o.options.queryKey, (rows) => rows?.filter(({ id }) => id !== 'b'));
      return { data: [], meta: SETTLED };
    };
    await o.reread();
    expect(o.ids()).toEqual(['a']);
  });
});

describe('le corpus du lecteur', () => {
  test('rouvrir le lecteur ne retélécharge pas les cinquante stories', async () => {
    const o = open([story('b'), story('a')], storyFeedQueryOptions);
    await o.start();
    o.next.answer = () => ({ data: [], meta: SETTLED });
    await o.reread();
    await o.reread();
    expect(o.asked[0]).toBeNull();
    expect(o.asked.slice(1).every((since) => since !== null)).toBe(true);
    expect(o.ids()).toEqual(['b', 'a']);
  });
});
