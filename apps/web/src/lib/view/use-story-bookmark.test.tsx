import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { STORY_FEED_QUERY_KEY, type StoryFeedPost } from '@/lib/api/stories';
import type { StoryPlaybackStory } from '@/lib/stories/playback';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useStoryBookmark, type StoryBookmarkHandlers } from './use-story-bookmark';

/**
 * #22636 — LE MARQUE-PAGE DU LECTEUR, CÔTÉ HÔTE : le gestionnaire que le rail
 * reçoit. Il passe par le geste du fil, sur l'instance PARTAGÉE du cache, et
 * part de l'état que le lecteur PEINT.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const STORY_ID = '674b1f0e9c3a2d0012ab3411';

const served = (overrides: Partial<StoryFeedPost> = {}): StoryFeedPost => ({
  id: STORY_ID,
  type: 'STORY',
  createdAt: '2026-12-07T08:00:00.000Z',
  isBookmarkedByMe: true,
  bookmarkCount: 2,
  ...overrides,
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

let mounted: { readonly root: Root; readonly container: HTMLElement } | undefined;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = undefined;
  appQueryClient.removeQueries({ queryKey: STORY_FEED_QUERY_KEY });
});

function mountHook(story: StoryPlaybackStory | undefined, announced: string[]): () => StoryBookmarkHandlers {
  const seen: StoryBookmarkHandlers[] = [];
  function Harness() {
    seen.push(useStoryBookmark({ story, language: 'fr', announce: (text) => announced.push(text) }));
    return null;
  }
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  act(() => root.render(<Harness />));
  return () => seen[seen.length - 1] ?? {};
}

describe('useStoryBookmark', () => {
  test('sans story regardée, aucun gestionnaire — le rail ne pose pas de marque-page', () => {
    expect(mountHook(undefined, [])().bookmark).toBeUndefined();
  });

  test('toucher le marque-page d’une story enregistrée la RETIRE des favoris, dans le corpus du lecteur', async () => {
    appQueryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, [served()]);
    const handlers = mountHook(served(), []);

    await act(async () => {
      handlers().bookmark?.();
      await settle();
    });

    const after = appQueryClient.getQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY)?.[0];
    expect(after?.isBookmarkedByMe).toBe(false);
    expect(after?.bookmarkCount).toBe(1);
  });

  test('une story jamais enregistrée l’est au toucher', async () => {
    appQueryClient.setQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY, [served({ isBookmarkedByMe: false, bookmarkCount: 0 })]);
    const handlers = mountHook(served({ isBookmarkedByMe: false, bookmarkCount: 0 }), []);

    await act(async () => {
      handlers().bookmark?.();
      await settle();
    });

    expect(appQueryClient.getQueryData<readonly StoryFeedPost[]>(STORY_FEED_QUERY_KEY)?.[0]?.isBookmarkedByMe).toBe(true);
  });
});
