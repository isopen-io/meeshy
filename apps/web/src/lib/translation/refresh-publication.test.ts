import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { FEED_QUERY_KEY } from '../api/feed';
import type { FeedInfiniteData, FeedPost } from '../api/feed-pages';
import type { HttpTransport } from '../api/http';
import { commentsQueryKey } from '../api/publication-comments';
import { STORY_FEED_QUERY_KEY, type StoryFeedPost } from '../api/stories';

import { refreshTranslatedPublication } from './refresh-publication';
import type { TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';

const FRENCH = { fr: { text: 'À demain' } };
const served = { id: 'p-1', type: 'POST', content: 'See you tomorrow', originalLanguage: 'en', translations: FRENCH, media: [] } as unknown as FeedPost;

const entryFor = (over: Partial<TranslationEntry> = {}): TranslationEntry => ({
  request: { target: { kind: 'post', id: 'p-1' }, sourceLanguage: 'en', targetLanguage: 'fr', contentVersion: 'v1', engine: 'meeshy', stages: [{ kind: 'text', state: 'ready' }], state: 'ready', failure: null, requestedAt: '2026-12-24T09:00:00.000Z', updatedAt: '2026-12-24T09:00:01.000Z' },
  place: { kind: 'post', postId: 'p-1' },
  isAnnounced: true,
  isUnsent: false,
  ...over,
});

const harness = (posts: readonly Partial<FeedPost>[]) => {
  const queryClient = new QueryClient();
  queryClient.setQueryData<FeedInfiniteData>(FEED_QUERY_KEY, { pages: [{ posts: posts as readonly FeedPost[], pagination: { limit: 20, hasMore: false, nextCursor: null } }], pageParams: [undefined] });
  const asked: string[] = [];
  const request = async ({ path }: { readonly path: string }) => {
    asked.push(path);
    return { ok: true, data: served };
  };
  const transport = Object.assign(request, { request }) as unknown as HttpTransport;
  const cards = () => queryClient.getQueryData<FeedInfiniteData>(FEED_QUERY_KEY)?.pages[0]?.posts ?? [];
  return { queryClient, asked, cards, run: (entry: TranslationEntry) => refreshTranslatedPublication(entry, { source: 'gateway', transport, queryClient }) };
};

describe('relire la publication qu’une demande vient de traduire (#26315)', () => {
  test('le texte traduit atteint la carte du fil sans changer son ordre', async () => {
    const { cards, run } = harness([{ id: 'p-0' }, { id: 'p-1', content: 'See you tomorrow', originalLanguage: 'en', translations: null }]);
    await run(entryFor());
    expect(cards().map(({ id }) => id)).toEqual(['p-0', 'p-1']);
    expect(cards()[1]?.translations).toEqual(FRENCH);
  });

  test('il atteint aussi la carte qui CITE cette publication', async () => {
    const { cards, run } = harness([{ id: 'p-9', content: 'Lisez', repostOf: { id: 'p-1', content: 'See you tomorrow', originalLanguage: 'en' } }]);
    await run(entryFor());
    expect(cards()[0]?.repostOf?.translations).toEqual(FRENCH);
    expect(cards()[0]?.content).toBe('Lisez');
  });

  test('rien n’est relu quand l’événement a déjà apporté la traduction', async () => {
    const { asked, run } = harness([{ id: 'p-1', content: 'See you tomorrow', translations: FRENCH }]);
    await run(entryFor());
    expect(asked).toEqual([]);
  });

  test('un commentaire fait relire ses commentaires, pas la publication', async () => {
    const { asked, queryClient, run } = harness([]);
    queryClient.setQueryData(commentsQueryKey('p-1'), { pages: [], pageParams: [] });
    await run(entryFor({ place: { kind: 'post', postId: 'p-1', commentId: 'c-1' } }));
    expect(queryClient.getQueryState(commentsQueryKey('p-1'))?.isInvalidated).toBe(true);
    expect(asked).toEqual([]);
  });

  test('un message n’est pas concerné', async () => {
    const { asked, run } = harness([]);
    await run(entryFor({ place: { kind: 'message', conversationId: 'v-1', messageId: 'm-1' } }));
    expect(asked).toEqual([]);
  });

  test('une story reçoit ses textes à sa place, sans relire ni reclasser le corpus (#26316)', async () => {
    const { asked, queryClient, run } = harness([]);
    queryClient.setQueryData(STORY_FEED_QUERY_KEY, [{ id: 'st-0' }, { id: 'p-1', content: 'See you tomorrow', translations: null, isViewedByMe: true }]);
    await run(entryFor({ place: { kind: 'story', storyId: 'p-1' } }));
    expect(queryClient.getQueryData<readonly Partial<StoryFeedPost>[]>(STORY_FEED_QUERY_KEY)?.map(({ id, translations, isViewedByMe }) => ({ id, translations, isViewedByMe }))).toEqual([
      { id: 'st-0', translations: undefined, isViewedByMe: undefined },
      { id: 'p-1', translations: FRENCH, isViewedByMe: true },
    ]);
    expect(asked).toHaveLength(1);
  });
});
