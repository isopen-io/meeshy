import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { BOOKMARKS_QUERY_KEY } from '@/lib/api/bookmarked-posts';
import type { FeedInfiniteData, FeedPost } from '@/lib/api/feed-pages';
import { REEL_STUDIO, REEL_SUNSET_EN, REEL_VOICE } from '@/lib/api/fixtures-reels';
import { POST_HERO } from '@/lib/api/fixtures-feed';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createRouter, navigate } from '@/lib/router';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import ReelsScreen from './reels';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/bookmarks' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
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
    await new Promise((resolve) => setTimeout(resolve, 40));
  });

const corpusOf = (posts: readonly FeedPost[]): FeedInfiniteData => ({
  pages: [{ posts, pagination: { limit: 20, hasMore: false, nextCursor: null } }],
  pageParams: [undefined],
});

async function openReels(url: string): Promise<HTMLDivElement> {
  const { Router } = createRouter({ reels: { pattern: '/reels', screen: async () => ({ default: ReelsScreen }) } }, () => <p>absent</p>);
  navigate(url, true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  act(() => root.render(<QueryClientProvider client={appQueryClient}><Router wrap={(children) => children} skeleton={null} /></QueryClientProvider>));
  for (let attempt = 0; attempt < 40 && container.querySelector('[data-reel-index="0"]') === null; attempt += 1) await settle();
  await settle();
  return container;
}

const order = (el: ParentNode): readonly string[] => [...el.querySelectorAll('[data-reel]')].map((node) => node.getAttribute('data-reel') ?? '');

describe('un réel ouvert depuis les Enregistrements se poursuit par les enregistrés', () => {
  test('le réel suivant est un autre réel enregistré, jamais un réel du fil', async () => {
    appQueryClient.setQueryData(BOOKMARKS_QUERY_KEY, corpusOf([REEL_SUNSET_EN, POST_HERO, REEL_VOICE]));
    const el = await openReels(`/reels?seed=${REEL_SUNSET_EN.id}&from=bookmarks`);
    expect(order(el)).toEqual([REEL_SUNSET_EN.id, REEL_VOICE.id]);
    expect(order(el)).not.toContain(REEL_STUDIO.id);
  });

  test('ouvert depuis le fil, le lecteur garde la suite des réels', async () => {
    const el = await openReels(`/reels?seed=${REEL_SUNSET_EN.id}&from=feed`);
    expect(order(el)[0]).toBe(REEL_SUNSET_EN.id);
    expect(order(el).length).toBeGreaterThan(2);
  });
});
