import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { performPostGesture } from './feed-gestures';
import type { FeedPost } from './feed-pages';
import type { HttpTransport } from './http';
import { postQueryKey } from './publication-detail';
import { storyFromCard } from './story-card-sync';
import { performStoryReaction } from './story-reactions';
import { STORY_FEED_QUERY_KEY, storyPostQueryKey, type StoryFeedPost } from './stories';

/**
 * **UNE STORY, DEUX VISAGES, UN SEUL J'AIME (#22630).** La carte d'une story
 * reçue en conversation lit la forme du Flux (`isLikedByMe`, `likeCount`) dans
 * `['posts', id]` ; le lecteur lit la forme des stories (`currentUserReactions`,
 * `reactionCount`) dans son corpus et sa fiche. Un cœur posé d'un côté doit se
 * lire de l'autre, sans attendre une relecture.
 */

const STORY_ID = '674b1f0e9c3a2d0012ab3402';

const deps = () => ({ source: 'fixtures' as const, transport: {} as HttpTransport, queryClient: new QueryClient() });

const story = (overrides: Partial<StoryFeedPost> = {}): StoryFeedPost => ({
  id: STORY_ID,
  type: 'STORY',
  createdAt: '2026-12-07T08:00:00.000Z',
  author: { id: 'u-amani', username: 'amani', displayName: 'Amani Diallo' },
  reactionCount: 6,
  currentUserReactions: [],
  ...overrides,
});

const card = (overrides: Partial<FeedPost> = {}): FeedPost =>
  ({ ...story(), likeCount: 6, isLikedByMe: false, ...overrides }) as unknown as FeedPost;

describe('le cœur de la carte atteint le lecteur', () => {
  test('aimer la carte d’une story bascule son corpus et sa fiche de lecteur', async () => {
    const d = deps();
    d.queryClient.setQueryData(postQueryKey(STORY_ID), card());
    d.queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, [story()]);
    d.queryClient.setQueryData<StoryFeedPost>(storyPostQueryKey(STORY_ID), story());

    await performPostGesture({ postId: STORY_ID, kind: 'like', deps: d });

    const inCorpus = d.queryClient.getQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY)?.[0];
    const inSheet = d.queryClient.getQueryData<StoryFeedPost>(storyPostQueryKey(STORY_ID));
    [inCorpus, inSheet].forEach((served) => {
      expect(served?.currentUserReactions).toEqual(['❤️']);
      expect(served?.reactionCount).toBe(7);
    });
  });

  test('retirer le cœur de la carte le retire au lecteur, quel que soit l’emoji posé', async () => {
    const d = deps();
    d.queryClient.setQueryData(postQueryKey(STORY_ID), card({ isLikedByMe: true, likeCount: 7 }));
    d.queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, [story({ currentUserReactions: ['🔥'], reactionCount: 7 })]);

    await performPostGesture({ postId: STORY_ID, kind: 'like', deps: d });

    const inCorpus = d.queryClient.getQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY)?.[0];
    expect(inCorpus?.currentUserReactions).toEqual([]);
    expect(inCorpus?.reactionCount).toBe(6);
  });

  test('le favori de la carte ne touche pas le j’aime du lecteur (son marque-page, si : #22636)', async () => {
    const d = deps();
    d.queryClient.setQueryData(postQueryKey(STORY_ID), card());
    const corpus = [story()];
    d.queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, corpus);

    await performPostGesture({ postId: STORY_ID, kind: 'bookmark', deps: d });

    const inCorpus = d.queryClient.getQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY)?.[0];
    expect(inCorpus?.currentUserReactions).toBe(corpus[0]?.currentUserReactions);
    expect(inCorpus?.reactionCount).toBe(6);
  });
});

describe('le cœur du lecteur atteint la carte', () => {
  test('aimer dans le lecteur allume la carte de la conversation, son chiffre compris', async () => {
    const d = deps();
    d.queryClient.setQueryData(postQueryKey(STORY_ID), card());
    d.queryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, [story()]);

    await performStoryReaction({ storyId: STORY_ID, deps: d });

    const shown = d.queryClient.getQueryData<FeedPost>(postQueryKey(STORY_ID));
    expect(shown?.isLikedByMe).toBe(true);
    expect(shown?.likeCount).toBe(7);
  });
});

describe('la story lue depuis sa carte', () => {
  test('le j’aime de la carte fait foi sur une liste de réactions périmée', () => {
    const fromCard = storyFromCard(card({ isLikedByMe: true, likeCount: 8, currentUserReactions: [], reactionCount: 7 } as Partial<FeedPost>));
    expect(fromCard.currentUserReactions).toEqual(['❤️']);
    expect(fromCard.reactionCount).toBe(8);
  });

  test('une carte non aimée ne garde aucune réaction du lecteur', () => {
    const fromCard = storyFromCard(card({ isLikedByMe: false, likeCount: 6, currentUserReactions: ['❤️'] } as Partial<FeedPost>));
    expect(fromCard.currentUserReactions).toEqual([]);
    expect(fromCard.reactionCount).toBe(6);
  });

  test('une réaction déjà connue garde son emoji', () => {
    expect(storyFromCard(card({ isLikedByMe: true, likeCount: 7, currentUserReactions: ['🔥'] } as Partial<FeedPost>)).currentUserReactions).toEqual(['🔥']);
  });
});
