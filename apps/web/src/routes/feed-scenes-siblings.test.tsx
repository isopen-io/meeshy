import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { BOOKMARKS_QUERY_KEY } from '@/lib/api/bookmarked-posts';
import type { FeedInfiniteData } from '@/lib/api/feed-pages';
import { POST_SCENE_TEXT } from '@/lib/api/fixtures-feed';
import { hashtagQueryKey } from '@/lib/api/hashtag-posts';
import { appQueryClient } from '@/lib/api/query-client';
import { createRouter, navigate } from '@/lib/router';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import BookmarksScreen from './bookmarks';
import HashtagScreen from './hashtag';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/bookmarks' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([import('@/components/media-viewer'), import('@/components/scene-player')]);
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  appQueryClient.clear();
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });

function mount(screen: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  act(() => root.render(<QueryClientProvider client={appQueryClient}>{screen}</QueryClientProvider>));
  return container;
}

async function openScene(el: HTMLElement, path: string): Promise<void> {
  const button = el.querySelector<HTMLButtonElement>(`[data-feed-card-id="${POST_SCENE_TEXT.id}"] [data-feed-scene] button`);
  expect(button).not.toBeNull();
  await act(async () => button?.click());
  await settle();
  expect(window.location.pathname).toBe(path);
  expect(document.body.querySelector('[data-scene-fullscreen]')).not.toBeNull();
}

describe('une scène enregistrée ou sous un hashtag s’ouvre comme dans le Fil', () => {
  test('Enregistrements', async () => {
    window.history.replaceState(null, '', '/me/bookmarks');
    const corpus: FeedInfiniteData = { pages: [{ posts: [POST_SCENE_TEXT], pagination: { limit: 20, hasMore: false, nextCursor: null } }], pageParams: [undefined] };
    appQueryClient.setQueryData(BOOKMARKS_QUERY_KEY, corpus);
    const el = mount(<BookmarksScreen />);
    await openScene(el, '/me/bookmarks');
  });

  test('hashtag', async () => {
    appQueryClient.setQueryData(hashtagQueryKey('voyage'), { pages: [{ posts: [POST_SCENE_TEXT], nextCursor: null }], pageParams: [0] });
    const { Router } = createRouter({ hashtag: { pattern: '/hashtag/$tag', screen: async () => ({ default: HashtagScreen }) } }, () => <p>absent</p>);
    navigate('/hashtag/voyage', true);
    const el = mount(<Router wrap={(children) => children} skeleton={null} />);
    for (let attempt = 0; attempt < 30 && el.querySelector('[data-hashtag]') === null; attempt += 1) await settle();
    await openScene(el, '/hashtag/voyage');
  });
});
