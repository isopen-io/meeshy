import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ReelPage } from '@/components/reel-page';
import type { FeedPost } from '@/lib/api/feed-pages';
import { REEL_SUNSET_EN } from '@/lib/api/fixtures-reels';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { closePublicationImage } from '@/lib/export/publication-image-store';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadSceneExportCatalog } from '@/lib/i18n-scene-export-catalog';
import { createRouter, navigate } from '@/lib/router';
import PostDetailScreen from '@/routes/post';
import { ReelsMoreMenu } from '@/routes/reels';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FeedPostCard } from './feed-post-card';
import type { PostMenuHost } from './feed-post-menu';

/**
 * **UNE ACTION N'EST OFFERTE QU'UNE FOIS PAR SURFACE** (#25982, suite de
 * #21864 ; iOS #21859). La loi d'épure interdit qu'une action soit à la fois
 * dans la rangée (ou le rail) et dans le ⋯ : pour CHAQUE hôte du ⋯ d'une
 * publication — carte du fil (post et réel), détail, lecteur de Réels — les
 * actions de la rangée et les entrées du ⋯ sont DISJOINTES.
 *
 * Le geste de la rangée se nomme par sa prise (`data-feed-gesture`,
 * `data-reel-gesture`), l'entrée du ⋯ par la sienne (`data-feed-post-action`) ;
 * le signet de la rangée est l'entrée « Enregistrer » (`save`) du ⋯.
 */
const MENU_ENTRY_OF_GESTURE: Readonly<Record<string, string>> = { bookmark: 'save' };

const actionOf = (gesture: string): string => MENU_ENTRY_OF_GESTURE[gesture] ?? gesture;

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const ACCOUNT = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'u-moi', username: 'moi', displayName: 'Moi' },
} as unknown as AuthenticatedSession;

const NOW = new Date('2026-09-13T12:00:00.000Z');

const menu: PostMenuHost = {
  viewerId: 'u-moi',
  onCopyText: () => undefined,
  onPin: () => undefined,
  onEdit: () => Promise.resolve('done'),
  onDelete: () => undefined,
  onReport: () => undefined,
};

const hosts = {
  onGesture: () => undefined,
  onShare: () => undefined,
  onComment: () => undefined,
  onRepost: () => undefined,
  menu,
} as const;

const post: FeedPost = {
  id: 'p1',
  type: 'POST',
  createdAt: '2026-09-13T11:55:00.000Z',
  content: 'Bonjour à tous',
  originalLanguage: 'fr',
  author: { id: 'u1', displayName: 'Léa', username: 'lea' },
};

const modelOf = (feedPost: FeedPost) => resolveFeedCardModel(feedPost, { preferredLanguages: ['fr'], now: NOW });

let roots: { readonly container: HTMLDivElement; readonly root: Root }[] = [];

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([
    loadInterfaceCatalog('fr'),
    loadSceneExportCatalog('fr'),
    import('./publication-menu-panel'),
    import('@/lib/export/publication-image'),
  ]);
});

afterEach(() => {
  roots.forEach(({ container, root }) => {
    act(() => root.unmount());
    container.remove();
  });
  roots = [];
  document.querySelectorAll('[role="menu"], [role="dialog"]').forEach((node) => node.remove());
  appQueryClient.clear();
  closePublicationImage();
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  sessionStore.setState({ session: { status: 'anonymous' } });
  await releaseHappyDomIfRegistered();
});

const pause = () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));

async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots = [...roots, { container, root }];
  await act(async () => root.render(element));
  return container;
}

async function menuActionsOf(button: HTMLButtonElement | null): Promise<readonly string[]> {
  expect(button).not.toBeNull();
  await act(async () => button?.click());
  for (let attempt = 0; attempt < 40 && document.querySelector('[data-feed-post-action]') === null; attempt += 1) await pause();
  await pause();
  return [...document.querySelectorAll<HTMLButtonElement>('[data-feed-post-action]')].map((entry) => entry.dataset.feedPostAction ?? '');
}

const gesturesOf = (row: Element | null | undefined, attribute: 'data-feed-gesture' | 'data-reel-gesture'): readonly string[] =>
  [...(row?.querySelectorAll(`[${attribute}]`) ?? [])].map((node) => actionOf(node.getAttribute(attribute) ?? ''));

const expectDisjoint = (row: readonly string[], menuActions: readonly string[]) => {
  expect(row.length).toBeGreaterThan(0);
  expect(menuActions.length).toBeGreaterThan(0);
  expect(menuActions.filter((action) => row.includes(action))).toEqual([]);
};

describe('une action n’est offerte qu’une fois : la rangée et le ⋯ sont disjoints, sur chaque hôte (#25982)', () => {
  test('la carte d’une publication dans le fil', async () => {
    const card = await mount(<FeedPostCard model={modelOf(post)} {...hosts} />);
    const row = gesturesOf(card.querySelector('[data-feed-actions]'), 'data-feed-gesture');
    expect(['save', 'share', 'imager'].filter((action) => !row.includes(action))).toEqual([]);
    expectDisjoint(row, await menuActionsOf(card.querySelector<HTMLButtonElement>('[data-feed-post-menu]')));
  });

  test('la carte d’un réel dans le fil', async () => {
    const card = await mount(<FeedPostCard model={modelOf(REEL_SUNSET_EN)} {...hosts} />);
    const row = gesturesOf(card.querySelector('[data-feed-actions]'), 'data-feed-gesture');
    expect(['save', 'share', 'imager'].filter((action) => !row.includes(action))).toEqual([]);
    expectDisjoint(row, await menuActionsOf(card.querySelector<HTMLButtonElement>('[data-feed-post-menu]')));
  });

  test('le lecteur de Réels : le rail et le ⋯ de la barre haute', async () => {
    const model = modelOf(REEL_SUNSET_EN);
    const page = await mount(
      <ReelPage
        model={model}
        index={0}
        count={1}
        mode="active"
        soundOn={false}
        language="fr"
        preferredLanguages={['fr']}
        onToggleSound={() => undefined}
        onGesture={() => undefined}
        onShare={() => undefined}
        onSoundBlocked={() => undefined}
        onImager={() => Promise.resolve()}
        onComment={() => undefined}
        onRepost={() => undefined}
      />,
    );
    const rail = gesturesOf(page, 'data-reel-gesture');
    expect(['save', 'share', 'imager'].filter((action) => !rail.includes(action))).toEqual([]);
    const bar = await mount(<ReelsMoreMenu model={model} menu={menu} onShare={() => undefined} onGesture={() => undefined} />);
    expectDisjoint(rail, await menuActionsOf(bar.querySelector<HTMLButtonElement>('[data-feed-post-menu]')));
  });

  test('le détail d’une publication : la rangée de la carte et le ⋯ de l’en-tête', async () => {
    sessionStore.setState({ session: ACCOUNT });
    const { Router } = createRouter({ post: { pattern: '/post/$post', screen: async () => ({ default: PostDetailScreen }) } }, () => <p>absent</p>);
    navigate('/post/post-scene-text', true);
    const screen = await mount(
      <QueryClientProvider client={appQueryClient}>
        <Router wrap={(children) => children} skeleton={null} />
      </QueryClientProvider>,
    );
    for (let attempt = 0; attempt < 60 && screen.querySelector('header [data-feed-post-menu]') === null; attempt += 1) await pause();
    const row = gesturesOf(screen.querySelector('#contenu [data-feed-actions]'), 'data-feed-gesture');
    expect(['save', 'share'].filter((action) => !row.includes(action))).toEqual([]);
    expectDisjoint(row, await menuActionsOf(screen.querySelector<HTMLButtonElement>('header [data-feed-post-menu]')));
  });
});
