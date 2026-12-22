import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PostComment } from '@/lib/api/publication-comments';
import type { FeedPost } from '@/lib/api/feed-pages';
import { REEL_STUDIO } from '@/lib/api/fixtures-reels';
import { INITIAL_MESSAGE_CARD_FORMAT, MESSAGE_CARD_FORMAT_KEY } from '@/lib/export/message-card-format';
import { closePublicationImage, publicationImageRequest } from '@/lib/export/publication-image-store';
import { resolveFeedCardModel, type FeedCardModel } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { LONG_PRESS_MS } from '@/lib/view/long-press';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentRow, type CommentGestureHandlers } from './comment-row';
import { FeedPostCard } from './feed-post-card';
import type { PostMenuHost } from './feed-post-menu';
import { ReelPage } from './reel-page';

/**
 * « IMAGER RAPIDE » SUR LES TROIS AUTRES SURFACES D'iOS (#25596) — la fiche
 * d'une publication (`PostDetailView+Actions.swift`), la cible « Imager » d'un
 * commentaire (`CommentImagerTarget.swift`) et le rail du réel plein écran
 * (`ReelFeedCard.swift`) portent le double geste d'`ImagerWandButton` : le
 * toucher ouvre l'atelier, l'appui long, le clic droit, la touche menu ou
 * Maj+F10 exportent en rapide.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await import('@/lib/export/publication-image');
});

afterEach(() => {
  mounter.unmountAll();
  closePublicationImage();
  window.localStorage.removeItem(MESSAGE_CARD_FORMAT_KEY);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const hold = async (target: HTMLElement) => {
  await act(async () => {
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    await new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 40));
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    target.click();
  });
};

const key = (target: HTMLElement, init: KeyboardEventInit) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  });

const rightClick = (target: HTMLElement) =>
  act(() => {
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
  });

const NOW = new Date('2026-09-14T09:00:00.000Z');

describe('le rail du réel plein écran : la baguette porte « Imager rapide » (#25596)', () => {
  const MODEL = resolveFeedCardModel(REEL_STUDIO, { preferredLanguages: ['fr'], now: NOW });

  const mountReel = async () => {
    const calls: string[] = [];
    const host = await mounter.mount(
      <ReelPage
        model={MODEL}
        index={0}
        count={1}
        mode="warm"
        soundOn={false}
        language="fr"
        preferredLanguages={['fr']}
        onToggleSound={() => undefined}
        onGesture={() => undefined}
        onShare={() => undefined}
        onSoundBlocked={() => undefined}
        onImager={(model: FeedCardModel, options?: { readonly quick?: boolean }) => void calls.push(`${model.id}:${options?.quick === true ? 'rapide' : 'atelier'}`)}
      />,
    );
    const wand = host.querySelector<HTMLButtonElement>('[data-reel-gesture="imager"]');
    if (wand === null) throw new Error('baguette absente');
    return { calls, wand };
  };

  test('le toucher ouvre l’atelier', async () => {
    const { calls, wand } = await mountReel();
    act(() => wand.click());
    expect(calls).toEqual([`${MODEL.id}:atelier`]);
  });

  test('l’appui long exporte en rapide, sans ouvrir l’atelier au relâcher', async () => {
    const { calls, wand } = await mountReel();
    await hold(wand);
    expect(calls).toEqual([`${MODEL.id}:rapide`]);
  });

  test('le clic droit, la touche menu et Maj+F10 exportent en rapide, annoncés au lecteur d’écran', async () => {
    const { calls, wand } = await mountReel();
    rightClick(wand);
    key(wand, { key: 'ContextMenu' });
    key(wand, { key: 'F10', shiftKey: true });
    expect(calls).toEqual([`${MODEL.id}:rapide`, `${MODEL.id}:rapide`, `${MODEL.id}:rapide`]);
    expect(wand.getAttribute('aria-keyshortcuts')).toBe('ContextMenu Shift+F10');
    expect(wand.getAttribute('aria-description')).toBe('Imager rapide');
  });

  test('l’appui long rebondit franchement sur le disque', async () => {
    const { wand } = await mountReel();
    await hold(wand);
    expect(wand.querySelector('[data-viewer-pop]')).not.toBeNull();
  });
});

const COMMENT: PostComment = {
  id: 'c-quick',
  content: 'Superbe photo',
  createdAt: '2026-09-19T11:58:00.000Z',
  author: { id: 'u1', displayName: 'Noa Berger', username: 'noa' },
  originalLanguage: 'fr',
};

describe('la cible « Imager » d’un commentaire porte « Imager rapide » (#25596)', () => {
  const mountComment = async () => {
    const calls: string[] = [];
    const gestures: CommentGestureHandlers = {
      viewerId: 'u-viewer',
      onLike: () => undefined,
      onEdit: () => undefined,
      onDelete: () => undefined,
      onImage: (target, _served, options) => void calls.push(`${target.id}:${options.quick === true ? 'rapide' : 'atelier'}`),
      failureOf: () => undefined,
      onRetryGesture: () => undefined,
      busyOf: () => false,
    };
    const host = await mounter.mount(
      <ul>
        <CommentRow comment={COMMENT} language="fr" preferredLanguages={['fr']} locale="fr-FR" now={new Date('2026-09-19T12:00:00.000Z')} gestures={gestures} />
      </ul>,
    );
    const button = host.querySelector<HTMLButtonElement>('[data-comment-rail-image]');
    if (button === null) throw new Error('cible « Imager » absente');
    return { calls, button };
  };

  test('le toucher ouvre l’atelier', async () => {
    const { calls, button } = await mountComment();
    act(() => button.click());
    expect(calls).toEqual(['c-quick:atelier']);
  });

  test('l’appui long exporte en rapide, sans ouvrir l’atelier au relâcher', async () => {
    const { calls, button } = await mountComment();
    await hold(button);
    expect(calls).toEqual(['c-quick:rapide']);
  });

  test('le clic droit et la touche menu exportent en rapide ; Entrée ouvre encore l’atelier', async () => {
    const { calls, button } = await mountComment();
    rightClick(button);
    key(button, { key: 'ContextMenu' });
    act(() => button.click());
    expect(calls).toEqual(['c-quick:rapide', 'c-quick:rapide', 'c-quick:atelier']);
    expect(button.getAttribute('aria-keyshortcuts')).toBe('ContextMenu Shift+F10');
    expect(button.getAttribute('aria-description')).toBe('Imager rapide');
  });
});

describe('la fiche d’une publication porte « Imager rapide » (#25596)', () => {
  const POST: FeedPost = {
    id: 'p-detail',
    type: 'POST',
    createdAt: '2026-09-13T11:55:00.000Z',
    content: 'Bonjour à tous',
    originalLanguage: 'fr',
    author: { id: 'u1', displayName: 'Léa', username: 'lea' },
  };
  const menu: PostMenuHost = {
    viewerId: 'u-moi',
    onCopyText: () => undefined,
    onPin: () => undefined,
    onEdit: () => Promise.resolve('done'),
    onDelete: () => undefined,
    onReport: () => undefined,
  };

  test('la touche menu sur la baguette de la fiche demande l’atelier en mode rapide', async () => {
    window.localStorage.setItem(MESSAGE_CARD_FORMAT_KEY, JSON.stringify(INITIAL_MESSAGE_CARD_FORMAT));
    const host = await mounter.mount(<FeedPostCard model={resolveFeedCardModel(POST, { preferredLanguages: ['fr'], now: NOW })} isDetail menu={menu} />);
    const wand = host.querySelector<HTMLButtonElement>('[data-feed-gesture="imager"]');
    expect(wand?.getAttribute('aria-keyshortcuts')).toBe('ContextMenu Shift+F10');
    if (wand === null) throw new Error('baguette absente');
    key(wand, { key: 'ContextMenu' });
    for (let attempt = 0; attempt < 20 && publicationImageRequest() === null; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(publicationImageRequest()?.quick).toBe(true);
  });
});
