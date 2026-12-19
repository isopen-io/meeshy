import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { performPostGesture, type PostGestureDeps } from './feed-gestures';
import type { FeedPost } from './feed-pages';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { postQueryKey } from './publication-detail';
import { STORY_FEED_QUERY_KEY, storyPostQueryKey, type StoryFeedPost } from './stories';

/**
 * **LE MARQUE-PAGE DU LECTEUR DE STORIES (#22636)** — le geste est CELUI du
 * fil (`performPostGesture`, `kind: 'bookmark'`), et une story a deux visages :
 * la CARTE (caisses de cartes, `['posts', id]`) et le LECTEUR (corpus
 * `STORY_FEED_QUERY_KEY` + fiche `storyPostQueryKey`). Un signet posé d'un côté
 * se lit de l'autre, et une story que seul le lecteur peint part de l'état
 * qu'il PEINT — jamais d'un « pas enregistrée » déduit d'une caisse absente.
 */

const STORY_ID = '674b1f0e9c3a2d0012ab3409';

const story = (overrides: Partial<StoryFeedPost> = {}): StoryFeedPost => ({
  id: STORY_ID,
  type: 'STORY',
  createdAt: '2026-12-07T08:00:00.000Z',
  author: { id: 'u-amani', username: 'amani', displayName: 'Amani Diallo' },
  reactionCount: 2,
  currentUserReactions: [],
  isBookmarkedByMe: false,
  bookmarkCount: 3,
  ...overrides,
});

const card = (overrides: Partial<FeedPost> = {}): FeedPost =>
  ({ ...story(), likeCount: 2, isLikedByMe: false, ...overrides }) as unknown as FeedPost;

const scripted = (respond: (req: HttpRequest) => Promise<ApiResult<unknown>>) => {
  const requests: HttpRequest[] = [];
  const transport = {
    request: (req: HttpRequest) => {
      requests.push(req);
      return respond(req);
    },
  } as unknown as HttpTransport;
  return { requests, transport };
};

const gatewayDeps = (transport: HttpTransport): PostGestureDeps => ({ source: 'gateway', transport, queryClient: new QueryClient() });

const corpusOf = (d: PostGestureDeps) => d.queryClient.getQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY)?.[0];
const sheetOf = (d: PostGestureDeps) => d.queryClient.getQueryData<StoryFeedPost>(storyPostQueryKey(STORY_ID));

describe('le marque-page de la carte atteint le lecteur', () => {
  test('enregistrer la carte d’une story remplit le marque-page de son corpus et de sa fiche, chiffre compris', async () => {
    const { transport } = scripted(async () => ({ ok: true, data: { bookmarked: true } }));
    const d = gatewayDeps(transport);
    d.queryClient.setQueryData(postQueryKey(STORY_ID), card());
    d.queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, [story()]);
    d.queryClient.setQueryData<StoryFeedPost>(storyPostQueryKey(STORY_ID), story());

    await performPostGesture({ postId: STORY_ID, kind: 'bookmark', deps: d });

    [corpusOf(d), sheetOf(d)].forEach((served) => {
      expect(served?.isBookmarkedByMe).toBe(true);
      expect(served?.bookmarkCount).toBe(4);
    });
  });

  test('le compte SERVI par la passerelle remplace l’optimiste chez le lecteur aussi', async () => {
    const { transport } = scripted(async () => ({ ok: true, data: { bookmarked: true, bookmarkCount: 11 } }));
    const d = gatewayDeps(transport);
    d.queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, [story()]);

    await performPostGesture({ postId: STORY_ID, kind: 'bookmark', current: false, deps: d });

    expect(corpusOf(d)?.isBookmarkedByMe).toBe(true);
    expect(corpusOf(d)?.bookmarkCount).toBe(11);
  });
});

describe('le marque-page du lecteur part de ce qu’il PEINT', () => {
  test('une story enregistrée que seul le lecteur peint se RETIRE — `DELETE`, jamais un second `POST`', async () => {
    const { requests, transport } = scripted(async () => ({ ok: true, data: { bookmarked: false } }));
    const d = gatewayDeps(transport);
    d.queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, [story({ isBookmarkedByMe: true, bookmarkCount: 4 })]);

    await performPostGesture({ postId: STORY_ID, kind: 'bookmark', current: true, deps: d });

    expect(requests.map((req) => [req.method, req.path])).toEqual([['DELETE', `/api/v1/posts/${STORY_ID}/bookmark`]]);
    expect(corpusOf(d)?.isBookmarkedByMe).toBe(false);
    expect(corpusOf(d)?.bookmarkCount).toBe(3);
  });

  test('le marque-page se remplit AVANT la réponse : le geste est optimiste', async () => {
    let release: (result: ApiResult<unknown>) => void = () => {};
    const { transport } = scripted(() => new Promise((resolve) => (release = resolve)));
    const d = gatewayDeps(transport);
    d.queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, [story()]);

    const pending = performPostGesture({ postId: STORY_ID, kind: 'bookmark', current: false, deps: d });

    expect(corpusOf(d)?.isBookmarkedByMe).toBe(true);
    release({ ok: true, data: { bookmarked: true } });
    await pending;
  });

  test('un refus (hors audience) DÉFAIT le marque-page du lecteur et le dit', async () => {
    const { transport } = scripted(async () => ({ ok: false, status: 404, error: 'Post not found' }));
    const d = gatewayDeps(transport);
    d.queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, [story()]);

    const result = await performPostGesture({ postId: STORY_ID, kind: 'bookmark', current: false, deps: d });

    expect(result).toEqual({ ok: false, message: 'post.bookmark.error' });
    expect(corpusOf(d)?.isBookmarkedByMe).toBe(false);
    expect(corpusOf(d)?.bookmarkCount).toBe(3);
  });

  test('la carte connue fait foi sur l’état peint : enregistrée au fil, la story se retire depuis le lecteur', async () => {
    const { requests, transport } = scripted(async () => ({ ok: true, data: { bookmarked: false } }));
    const d = gatewayDeps(transport);
    d.queryClient.setQueryData(postQueryKey(STORY_ID), card({ isBookmarkedByMe: true, bookmarkCount: 4 }));
    d.queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, [story()]);

    await performPostGesture({ postId: STORY_ID, kind: 'bookmark', current: false, deps: d });

    expect(requests[0]?.method).toBe('DELETE');
    expect(d.queryClient.getQueryData<FeedPost>(postQueryKey(STORY_ID))?.isBookmarkedByMe).toBe(false);
  });

  test('le marque-page ne touche pas le j’aime du lecteur', async () => {
    const { transport } = scripted(async () => ({ ok: true, data: { bookmarked: true } }));
    const d = gatewayDeps(transport);
    d.queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, [story({ currentUserReactions: ['🔥'], reactionCount: 2 })]);

    await performPostGesture({ postId: STORY_ID, kind: 'bookmark', current: false, deps: d });

    expect(corpusOf(d)?.currentUserReactions).toEqual(['🔥']);
    expect(corpusOf(d)?.reactionCount).toBe(2);
  });
});
