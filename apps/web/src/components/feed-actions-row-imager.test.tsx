import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { FeedCardStats, FeedCardViewer } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { LONG_PRESS_MS } from '@/lib/view/long-press';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FeedActionsRow } from './feed-actions-row';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

const STATS: FeedCardStats = { likeCount: 0, commentCount: 0, repostCount: 0, bookmarkCount: 0, shareCount: 0 };
const IDLE: FeedCardViewer = { liked: false, bookmarked: false, reposted: false };

const mount = (withQuick: boolean) => {
  const calls: string[] = [];
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      <FeedActionsRow
        postId="p1"
        stats={STATS}
        viewer={IDLE}
        tone="onLight"
        onImager={() => void calls.push('atelier')}
        {...(withQuick ? { onImagerQuick: () => void calls.push('rapide') } : {})}
      />,
    ),
  );
  const wand = container.querySelector<HTMLButtonElement>('[data-feed-gesture="imager"]');
  if (wand === null) throw new Error('baguette absente');
  return { calls, wand };
};

const hold = async (wand: HTMLElement) => {
  await act(async () => {
    wand.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    await new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 40));
    wand.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    wand.click();
  });
};

const key = (wand: HTMLElement, init: KeyboardEventInit) =>
  act(() => {
    wand.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  });

describe('la baguette « Imager » d’une carte du fil porte deux gestes, comme iOS (#21836)', () => {
  test('le toucher ouvre l’atelier, sans export rapide', () => {
    const { calls, wand } = mount(true);
    act(() => wand.click());
    expect(calls).toEqual(['atelier']);
  });

  test('l’appui long exporte en rapide, et le relâcher qui suit n’ouvre pas l’atelier en plus', async () => {
    const { calls, wand } = mount(true);
    await hold(wand);
    expect(calls).toEqual(['rapide']);
  });

  test('l’appui long rebondit franchement sur la baguette', async () => {
    const { wand } = mount(true);
    expect(wand.querySelector('.kit-toggle-pop')).toBeNull();
    await hold(wand);
    expect(container?.querySelector('[data-feed-gesture="imager"] .kit-toggle-pop')).not.toBeNull();
  });

  test('au clavier, la touche menu et Maj+F10 exportent en rapide ; Entrée ouvre encore l’atelier ensuite', () => {
    const { calls, wand } = mount(true);
    key(wand, { key: 'ContextMenu' });
    key(wand, { key: 'F10', shiftKey: true });
    key(wand, { key: 'Enter' });
    act(() => wand.click());
    expect(calls).toEqual(['rapide', 'rapide', 'atelier']);
  });

  test('le geste rapide est annoncé au lecteur d’écran : raccourcis et nom de l’action', () => {
    const { wand } = mount(true);
    expect(wand.getAttribute('aria-keyshortcuts')).toBe('ContextMenu Shift+F10');
    expect(wand.getAttribute('aria-description')).toBe('Imager rapide');
  });

  test('sans export rapide offert, la baguette reste un simple bouton', async () => {
    const { calls, wand } = mount(false);
    expect(wand.hasAttribute('aria-keyshortcuts')).toBe(false);
    expect(wand.hasAttribute('aria-description')).toBe(false);
    await hold(wand);
    expect(calls).toEqual(['atelier']);
  });
});
