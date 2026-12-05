import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { FeedPost } from '@/lib/api/feed-pages';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FeedPostCard } from './feed-post-card';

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

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  document.querySelectorAll('[data-media-viewer]').forEach((node) => node.remove());
});

const post = (partial: Partial<FeedPost>): FeedPost => ({
  id: 'p1',
  type: 'POST',
  createdAt: '2026-09-13T11:55:00.000Z',
  author: { id: 'u1', displayName: 'Léa', username: 'lea' },
  ...partial,
});

const VIDEO = { id: 'm-video', mimeType: 'video/mp4', fileUrl: 'https://cdn.example/clip.mp4', width: 1080, height: 1920, duration: 7000 };
const IMAGE = { id: 'm-image', mimeType: 'image/jpeg', fileUrl: 'https://cdn.example/a.jpg', width: 1000, height: 1000 };

async function mount(feedPost: FeedPost): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(<FeedPostCard model={resolveFeedCardModel(feedPost, { preferredLanguages: ['fr'], now: new Date('2026-09-13T12:00:00.000Z') })} />));
  return container;
}

async function tapMedia(host: HTMLElement, index = 0) {
  const openers = [...host.querySelectorAll<HTMLButtonElement>('[data-feed-media-open]')];
  await act(async () => openers[index]?.click());
  await act(async () => {
    await import('./comment-media-viewer');
    await import('./viewer-video-page');
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return openers;
}

describe('toucher un média du fil ouvre la visionneuse partagée (#21530)', () => {
  test('la vidéo d’une publication est un bouton nommé qui monte la visionneuse et son lecteur vidéo', async () => {
    const host = await mount(post({ media: [VIDEO] }));
    const openers = await tapMedia(host);
    expect(openers[0]?.getAttribute('aria-label')).toBe('Vidéo');
    const viewer = document.querySelector('[data-media-viewer]');
    expect(viewer?.getAttribute('role')).toBe('dialog');
    expect(viewer?.querySelector('video')).not.toBeNull();
  });

  test('l’image d’une publication ouvre aussi le plein écran', async () => {
    const host = await mount(post({ media: [IMAGE] }));
    await tapMedia(host);
    expect(document.querySelector('[data-media-viewer]')).not.toBeNull();
  });

  test('dans une mosaïque, la tuile touchée ouvre la visionneuse à SA page', async () => {
    const host = await mount(post({ media: [IMAGE, VIDEO, { ...IMAGE, id: 'm-3', fileUrl: 'https://cdn.example/c.jpg' }], storyEffects: { v: 3, layout: 'hero' } }));
    await tapMedia(host, 1);
    const pages = [...document.querySelectorAll<HTMLElement>('[data-media-viewer] [data-viewer-page]')];
    const current = pages.find((page) => page.style.transform === 'translateX(0%)');
    expect(current?.querySelector('video')).not.toBeNull();
  });

  test('la visionneuse nomme l’auteur de la publication et sert son texte, depuis le carrousel comme la mosaïque', async () => {
    const host = await mount(post({ content: 'Coucher de soleil', originalLanguage: 'fr', media: [IMAGE, { ...IMAGE, id: 'm-2', fileUrl: 'https://cdn.example/b.jpg' }] }));
    await tapMedia(host);
    const viewer = document.querySelector('[data-media-viewer]');
    expect(viewer?.textContent).toContain('Léa');
    expect(viewer?.querySelector('[data-viewer-footer]')?.textContent).toContain('Coucher de soleil');
  });
});
