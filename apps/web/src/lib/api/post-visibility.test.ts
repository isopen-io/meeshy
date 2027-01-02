import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { scriptedTransport } from '@/test-support/scripted-transport';

import { REELS_QUERY_ROOT } from './card-list-keys';
import { findCardPost } from './card-caches';
import { FEED_QUERY_KEY } from './feed';
import type { FeedPost } from './feed-pages';
import type { ApiResult } from './http';
import { changePostVisibility } from './post-visibility';
import { STORY_FEED_QUERY_KEY, type StoryFeedPost } from './stories';

/** #26974 — la modération change l'audience d'une publication : optimiste, confirmée ou défaite. */
const ROUTE = 'POST /api/v1/admin/posts/p1/gestures';
const card: FeedPost = { id: 'p1', type: 'POST', createdAt: '2027-01-01T10:00:00.000Z', visibility: 'PUBLIC' };
const view = (visibility: string) => ({ id: 'p1', state: 'published', visibility, moderationHiddenAt: null, moderationPriorVisibility: 'PUBLIC', updatedAt: '2027-01-01T10:00:00.000Z' });

const clientWith = () => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(FEED_QUERY_KEY, { pages: [{ posts: [card] }], pageParams: [null] });
  queryClient.setQueryData([...REELS_QUERY_ROOT, 'feed'], { pages: [{ posts: [card] }], pageParams: [null] });
  queryClient.setQueryData(STORY_FEED_QUERY_KEY, [{ id: 'p1', createdAt: card.createdAt, visibility: 'PUBLIC' } as unknown as StoryFeedPost]);
  return queryClient;
};
const storiesOf = (queryClient: QueryClient) => queryClient.getQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY) ?? [];

describe('changePostVisibility', () => {
  test('le niveau et la raison partent ; cartes et stories montrent la visibilité servie', async () => {
    const queryClient = clientWith();
    const { transport, calls } = scriptedTransport({ [ROUTE]: { ok: true, data: view('CLOSE') } });
    expect(await changePostVisibility({ postId: 'p1', visibility: 'CLOSE', reason: 'Hors sujet', deps: { source: 'gateway', transport, queryClient } })).toBe(true);
    expect(calls()[0]?.body).toEqual({ gesture: 'set-visibility', visibility: 'CLOSE', reason: 'Hors sujet' });
    expect(findCardPost(queryClient, 'p1')?.visibility).toBe('CLOSE');
    expect(storiesOf(queryClient)[0]?.visibility).toBe('CLOSE');
  });

  test('sans raison, le corps n’en porte aucune', async () => {
    const { transport, calls } = scriptedTransport({ [ROUTE]: { ok: true, data: view('CLOSE') } });
    await changePostVisibility({ postId: 'p1', visibility: 'CLOSE', reason: null, deps: { source: 'gateway', transport, queryClient: clientWith() } });
    expect(calls()[0]?.body).toEqual({ gesture: 'set-visibility', visibility: 'CLOSE' });
  });

  test('la carte change AVANT la réponse, et un refus rend la visibilité d’avant', async () => {
    const queryClient = clientWith();
    const { transport } = scriptedTransport({});
    let answer: (result: ApiResult<unknown>) => void = () => undefined;
    transport.request = (() => new Promise<ApiResult<unknown>>((resolve) => { answer = resolve; })) as typeof transport.request;
    const done = changePostVisibility({ postId: 'p1', visibility: 'BLOOD', reason: null, deps: { source: 'gateway', transport, queryClient } });
    expect(findCardPost(queryClient, 'p1')?.visibility).toBe('BLOOD');
    answer({ ok: false, status: 403, error: 'refusé', code: 'AUDIENCE_WIDENING' });
    expect(await done).toBe(false);
    expect(findCardPost(queryClient, 'p1')?.visibility).toBe('PUBLIC');
    expect(storiesOf(queryClient)[0]?.visibility).toBe('PUBLIC');
  });

  test('vers PRIVÉ, la publication quitte les écrans ; un refus l’y remet, Réels gelés compris', async () => {
    const accepted = clientWith();
    const { transport } = scriptedTransport({ [ROUTE]: { ok: true, data: view('PRIVATE') } });
    expect(await changePostVisibility({ postId: 'p1', visibility: 'PRIVATE', reason: null, deps: { source: 'gateway', transport, queryClient: accepted } })).toBe(true);
    expect(findCardPost(accepted, 'p1')).toBeUndefined();
    expect(storiesOf(accepted)).toEqual([]);

    const refused = clientWith();
    const scripted = scriptedTransport({});
    scripted.transport.request = (async () => { throw new Error('hors ligne'); }) as typeof scripted.transport.request;
    expect(await changePostVisibility({ postId: 'p1', visibility: 'PRIVATE', reason: null, deps: { source: 'gateway', transport: scripted.transport, queryClient: refused } })).toBe(false);
    expect(findCardPost(refused, 'p1')?.visibility).toBe('PUBLIC');
    expect(storiesOf(refused)).toHaveLength(1);
  });
});
