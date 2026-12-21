import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { FeedPost } from '@/lib/api/feed-pages';
import { BOOKMARKED_POSTS } from '@/lib/api/fixtures-bookmarks';
import { hashtagQueryKey, type HashtagPage } from '@/lib/api/hashtag-posts';
import { appQueryClient } from '@/lib/api/query-client';
import { createRouter, navigate } from '@/lib/router';
import { READING_COLUMN_MAX } from '@/lib/view/reading-column';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import HashtagScreen from './hashtag';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/hashtag/voyage' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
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

async function mountWith(pages: readonly HashtagPage[]): Promise<HTMLDivElement> {
  appQueryClient.setQueryData(hashtagQueryKey('voyage'), { pages, pageParams: pages.map((_, index) => index * 20) });
  const { Router } = createRouter({ hashtag: { pattern: '/hashtag/$tag', screen: async () => ({ default: HashtagScreen }) } }, () => <p>absent</p>);
  navigate('/hashtag/voyage', true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <Router wrap={(children) => children} skeleton={null} />
      </QueryClientProvider>,
    );
  });
  for (let attempt = 0; attempt < 30 && container.querySelector('[data-hashtag]') === null; attempt += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  return container;
}

const posts = BOOKMARKED_POSTS.slice(0, 2) as readonly FeedPost[];

describe('la page d’un hashtag', () => {
  test('chaque carte tient dans la colonne de lecture du Fil', async () => {
    const el = await mountWith([{ posts, nextCursor: null }]);
    const cards = [...el.querySelectorAll<HTMLElement>('[data-feed-card-id]')];
    expect(cards.length).toBe(2);
    for (const card of cards) {
      expect(card.closest<HTMLElement>('li')?.style.maxWidth).toBe(`${READING_COLUMN_MAX}px`);
    }
  });

  test('pagine au défilement, sans bouton « Charger plus »', async () => {
    const el = await mountWith([{ posts, nextCursor: 20 }]);
    expect(el.textContent).not.toContain('Charger plus');
    expect(el.querySelector('[data-pagination-footer]')).not.toBeNull();
  });

  test('l’issue d’un geste se dit dans une région VISIBLE, pas seulement aux lecteurs d’écran', async () => {
    const el = await mountWith([{ posts, nextCursor: null }]);
    const region = el.querySelector('[data-feed-announce]');
    expect(region?.getAttribute('role')).toBe('status');
  });

  test('l’état vide est le bloc d’état du kit, avec son glyphe et le même titre, comme l’erreur et le hors-ligne (#21866)', async () => {
    const el = await mountWith([{ posts: [], nextCursor: null }]);
    const block = el.querySelector('[data-kit-state-block]');
    expect(block?.getAttribute('data-kind')).toBe('empty');
    expect(block?.querySelector('[data-kit-state-art-glyph] svg')).not.toBeNull();
    expect(block?.querySelector('.kit-state__title')?.textContent).toBe('Rien sous #voyage');
  });
});
