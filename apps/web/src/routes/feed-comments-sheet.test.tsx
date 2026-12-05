import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { BOOKMARKS_QUERY_KEY } from '@/lib/api/bookmarked-posts';
import type { FeedInfiniteData, FeedPost } from '@/lib/api/feed-pages';
import { BOOKMARKED_POSTS } from '@/lib/api/fixtures-bookmarks';
import { hashtagQueryKey } from '@/lib/api/hashtag-posts';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createRouter, navigate } from '@/lib/router';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import BookmarksScreen from './bookmarks';
import FeedScreen from './feed';
import HashtagScreen from './hashtag';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/bookmarks' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await import('@/components/publication-comments-sheet');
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

const post = BOOKMARKED_POSTS.find((p) => p.type === 'POST') as FeedPost;

const corpusOf = (posts: readonly FeedPost[]): FeedInfiniteData => ({
  pages: [{ posts, pagination: { limit: 20, hasMore: false, nextCursor: null } }],
  pageParams: [undefined],
});

function mount(screen: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  act(() => root.render(<QueryClientProvider client={appQueryClient}>{screen}</QueryClientProvider>));
  return container;
}

async function tapComment(el: HTMLElement): Promise<void> {
  const button = el.querySelector<HTMLButtonElement>(`[data-feed-card-id="${post.id}"] [data-feed-gesture="comment"]`);
  expect(button).not.toBeNull();
  await act(async () => button?.click());
  await settle();
}

describe('Commenter ouvre la feuille au-dessus de la liste, sans quitter l’écran', () => {
  test('Enregistrements', async () => {
    window.history.replaceState(null, '', '/me/bookmarks');
    appQueryClient.setQueryData(BOOKMARKS_QUERY_KEY, corpusOf([post]));
    const el = mount(<BookmarksScreen />);
    await tapComment(el);
    expect(window.location.pathname).toBe('/me/bookmarks');
    expect(el.querySelector(`[data-story-comments-sheet="${post.id}"]`)).not.toBeNull();
    const close = el.querySelector<HTMLButtonElement>('[data-story-comments-close]');
    await act(async () => close?.click());
    expect(el.querySelector('[data-comments-sheet-motion]')?.hasAttribute('data-leaving')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 340));
    });
    expect(el.querySelector('[data-story-comments-sheet]')).toBeNull();
  });

  test('hashtag', async () => {
    appQueryClient.setQueryData(hashtagQueryKey('voyage'), { pages: [{ posts: [post], nextCursor: null }], pageParams: [0] });
    const { Router } = createRouter({ hashtag: { pattern: '/hashtag/$tag', screen: async () => ({ default: HashtagScreen }) } }, () => <p>absent</p>);
    navigate('/hashtag/voyage', true);
    const el = mount(<Router wrap={(children) => children} skeleton={null} />);
    for (let attempt = 0; attempt < 30 && el.querySelector('[data-hashtag]') === null; attempt += 1) await settle();
    await tapComment(el);
    expect(window.location.pathname).toBe('/hashtag/voyage');
    expect(el.querySelector(`[data-story-comments-sheet="${post.id}"]`)).not.toBeNull();
  });

  test('Fil', async () => {
    window.history.replaceState(null, '', '/feed');
    const el = mount(<FeedScreen />);
    await settle();
    const button = el.querySelector<HTMLButtonElement>('[data-feed-card-id] [data-feed-gesture="comment"]');
    const id = button?.closest('[data-feed-card-id]')?.getAttribute('data-feed-card-id') ?? '';
    expect(id).not.toBe('');
    await act(async () => button?.click());
    await settle();
    expect(window.location.pathname).toBe('/feed');
    expect(el.querySelector(`[data-story-comments-sheet="${id}"]`)).not.toBeNull();
  });
});
