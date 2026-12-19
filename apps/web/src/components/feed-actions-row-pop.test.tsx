import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { FeedCardStats, FeedCardViewer } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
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

const STATS: FeedCardStats = { likeCount: 3, commentCount: 1, repostCount: 0, bookmarkCount: 2, shareCount: 0 };
const IDLE: FeedCardViewer = { liked: false, bookmarked: false, reposted: false };

const row = (viewer: FeedCardViewer, stats: FeedCardStats = STATS) => (
  <FeedActionsRow postId="p1" stats={stats} viewer={viewer} tone="onLight" onGesture={() => undefined} onRepost={() => undefined} />
);

const mount = (viewer: FeedCardViewer) => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(row(viewer)));
  return container;
};

const gesture = (host: HTMLElement, kind: string) => host.querySelector<HTMLElement>(`[data-feed-gesture="${kind}"]`);

describe('une bascule de la carte confirme le geste par un rebond', () => {
  test('aucun rebond au premier rendu', () => {
    const host = mount(IDLE);
    expect(host.querySelector('.kit-toggle-pop')).toBeNull();
    expect(host.querySelector('.kit-count-roll')).toBeNull();
  });

  test('aimer fait rebondir le cœur et rouler le compteur', () => {
    const host = mount(IDLE);
    act(() => root?.render(row({ ...IDLE, liked: true }, { ...STATS, likeCount: 4 })));
    expect(gesture(host, 'like')?.querySelector('.kit-toggle-pop')).not.toBeNull();
    expect(gesture(host, 'like')?.querySelector('.kit-count-roll')?.textContent).toBe('4');
    expect(gesture(host, 'bookmark')?.querySelector('.kit-toggle-pop')).toBeNull();
  });

  test('enregistrer et republier rebondissent aussi', () => {
    const host = mount(IDLE);
    act(() => root?.render(row({ liked: false, bookmarked: true, reposted: true })));
    expect(gesture(host, 'bookmark')?.querySelector('.kit-toggle-pop')).not.toBeNull();
    expect(gesture(host, 'repost')?.querySelector('.kit-toggle-pop')).not.toBeNull();
  });
});
