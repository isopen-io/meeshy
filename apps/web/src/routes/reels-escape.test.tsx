import { QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { BOOKMARKS_QUERY_KEY } from '@/lib/api/bookmarked-posts';
import type { FeedInfiniteData, FeedPost } from '@/lib/api/feed-pages';
import { REEL_SUNSET_EN, REEL_VOICE } from '@/lib/api/fixtures-reels';
import { POST_HERO } from '@/lib/api/fixtures-feed';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { createRouter, navigate } from '@/lib/router';
import { useRovingMenu } from '@/lib/view/roving-menu';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import ReelsScreen from './reels';

/**
 * ÉCHAP DANS LES RÉELS (#18333) — avec une couche ouverte (menu « … »,
 * confirmation, feuille), seule la couche du dessus se ferme : le réel reste.
 * Sans couche, Échap quitte les Réels comme avant. Le témoin monte l'écran
 * réel et regarde l'adresse : `navigation.canGoBack = false` fait de la
 * sortie un `replaceState` vers le Flux, observable sans historique réel.
 */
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

afterEach(async () => {
  for (const { root, container } of layers.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
  await settle();
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  Reflect.deleteProperty(window, 'navigation');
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

async function openReels(): Promise<HTMLDivElement> {
  appQueryClient.setQueryData(BOOKMARKS_QUERY_KEY, corpusOf([REEL_SUNSET_EN, POST_HERO, REEL_VOICE]));
  const { Router } = createRouter({ reels: { pattern: '/reels', screen: async () => ({ default: ReelsScreen }) } }, () => <p>absent</p>);
  navigate(`/reels?seed=${REEL_SUNSET_EN.id}&from=bookmarks`, true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  act(() => root.render(<QueryClientProvider client={appQueryClient}><Router wrap={(children) => children} skeleton={null} /></QueryClientProvider>));
  for (let attempt = 0; attempt < 40 && container.querySelector('[data-reel-index="0"]') === null; attempt += 1) await settle();
  await settle();
  expect(window.location.pathname).toBe('/reels');
  return container;
}

const layers: { readonly container: HTMLDivElement; readonly root: Root }[] = [];

async function mountLayer(element: ReactNode): Promise<HTMLDivElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  layers.push({ container, root });
  await act(async () => root.render(element));
  return container;
}

function Menu() {
  const menu = useRovingMenu({ itemCount: 1 });
  return (
    <>
      <button type="button" ref={menu.buttonRef} onClick={() => menu.setOpen(true)}>…</button>
      {menu.open ? (
        <div role="menu" ref={menu.menuRef}>
          <button type="button" role="menuitem" ref={(el) => { menu.itemRefs.current[0] = el; }}>Repartager</button>
        </div>
      ) : null}
    </>
  );
}

const pressEscape = (target: EventTarget) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });

describe('Échap dans les Réels (#18333)', () => {
  test('Échap sous une confirmation ouverte ne quitte pas les Réels', async () => {
    Object.defineProperty(window, 'navigation', { value: { canGoBack: false }, configurable: true });
    await openReels();
    const confirm = await mountLayer(
      <ConfirmDialog name="repost" title="Repartager ?" cancelLabel="Annuler" confirmLabel="Repartager" tone="default" onConfirm={() => {}} onCancel={() => {}} />,
    );
    pressEscape(confirm.querySelector('button')!);
    expect(window.location.pathname).toBe('/reels');
  });

  test('Échap ferme le menu ouvert, puis seulement l’écran', async () => {
    Object.defineProperty(window, 'navigation', { value: { canGoBack: false }, configurable: true });
    await openReels();
    const host = await mountLayer(<Menu />);
    act(() => host.querySelector('button')!.click());
    expect(host.querySelector('[role="menu"]')).not.toBeNull();
    pressEscape(document.body);
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(window.location.pathname).toBe('/reels');
    await settle();
    pressEscape(document.body);
    expect(window.location.pathname).toBe('/feed');
  });

  test('sans couche, Échap quitte les Réels vers le Flux', async () => {
    Object.defineProperty(window, 'navigation', { value: { canGoBack: false }, configurable: true });
    await openReels();
    pressEscape(document.body);
    expect(window.location.pathname).toBe('/feed');
  });
});
