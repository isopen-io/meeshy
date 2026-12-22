import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { FeedPost } from '@/lib/api/feed-pages';
import { REEL_SUNSET_EN } from '@/lib/api/fixtures-reels';
import { closePublicationImage, publicationImageRequest } from '@/lib/export/publication-image-store';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadSceneExportCatalog } from '@/lib/i18n-scene-export-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FeedPostCard } from './feed-post-card';
import type { PostMenuHost } from './feed-post-menu';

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
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const NOW = new Date('2026-09-13T12:00:00.000Z');

const post = (partial: Partial<FeedPost> = {}): FeedPost => ({
  id: 'p1',
  type: 'POST',
  createdAt: '2026-09-13T11:55:00.000Z',
  content: 'Bonjour à tous',
  originalLanguage: 'fr',
  author: { id: 'u1', displayName: 'Léa', username: 'lea' },
  ...partial,
});

const menu: PostMenuHost = {
  viewerId: 'u-moi',
  onCopyText: () => undefined,
  onPin: () => undefined,
  onEdit: () => Promise.resolve('done'),
  onDelete: () => undefined,
  onReport: () => undefined,
};

const mount = (feedPost: FeedPost, withMenu = true) =>
  mounter.mount(<FeedPostCard model={resolveFeedCardModel(feedPost, { preferredLanguages: ['fr'], now: NOW })} {...(withMenu ? { menu } : {})} />);

describe('« Imager » ferme la rangée d’actions de la carte, comme iOS', () => {
  test('la baguette est le dernier geste de la rangée, nommée, cible de 44', async () => {
    const host = await mount(post());
    const row = host.querySelector('[data-feed-actions]');
    const wand = row?.querySelector<HTMLButtonElement>('[data-feed-gesture="imager"]');
    expect(wand?.getAttribute('aria-label')).toBe('Imager');
    expect(wand?.style.minHeight).toBe('44px');
    const gestures = [...(row?.querySelectorAll('[data-feed-gesture]') ?? [])];
    expect(gestures[gestures.length - 1]).toBe(wand ?? null);
  });

  test('toucher la baguette ouvre l’atelier de carte avec la publication', async () => {
    const host = await mount(post());
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-feed-gesture="imager"]'));
    for (let attempt = 0; attempt < 20 && publicationImageRequest() === null; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(publicationImageRequest()).not.toBeNull();
  });

  test('la carte RÉEL du fil porte la baguette en fin de rangée, comme la publication (#21865)', async () => {
    const host = await mount(REEL_SUNSET_EN);
    expect(host.querySelector('[data-feed-reel-identity]')).not.toBeNull();
    const row = host.querySelector('[data-feed-actions]');
    const wand = row?.querySelector<HTMLButtonElement>('[data-feed-gesture="imager"]');
    expect(wand?.getAttribute('aria-label')).toBe('Imager');
    const gestures = [...(row?.querySelectorAll('[data-feed-gesture]') ?? [])];
    expect(gestures[gestures.length - 1]).toBe(wand ?? null);
    await mounter.click(wand ?? null);
    for (let attempt = 0; attempt < 20 && publicationImageRequest() === null; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(publicationImageRequest()).not.toBeNull();
  });

  test('sans hôte de menu (visiteur), pas de baguette', async () => {
    const host = await mount(post(), false);
    expect(host.querySelector('[data-feed-gesture="imager"]')).toBeNull();
  });
});

/**
 * « IMAGER » N'EST OFFERT QU'UNE FOIS (#21864, décision porteur du 2026-12-22) :
 * quand la rangée porte la baguette, le ⋯ ne la répète pas.
 */
describe('« Imager » n’est offert qu’une fois sur une carte du fil', () => {
  const menuEntriesOf = async (host: HTMLElement) => {
    await Promise.all([import('./publication-menu-panel'), loadSceneExportCatalog('fr')]);
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-feed-post-menu]'));
    await mounter.settleUntil(() => document.querySelector('[data-feed-post-action="copyText"]') !== null, 'le ⋯ ouvert et ses libellés chargés');
    return [...document.querySelectorAll<HTMLButtonElement>('[data-feed-post-action]')].map((entry) => entry.dataset.feedPostAction);
  };

  test('la publication : la baguette dans la rangée, aucun « Imager » dans le ⋯', async () => {
    const host = await mount(post());
    expect(host.querySelectorAll('[data-feed-gesture="imager"]').length).toBe(1);
    const entries = await menuEntriesOf(host);
    expect(entries).toContain('copyText');
    expect(entries).not.toContain('imager');
  });

  test('le réel du fil : la baguette dans la rangée, aucun « Imager » dans le ⋯', async () => {
    const host = await mount(REEL_SUNSET_EN);
    expect(host.querySelectorAll('[data-feed-gesture="imager"]').length).toBe(1);
    const entries = await menuEntriesOf(host);
    expect(entries).toContain('copyText');
    expect(entries).not.toContain('imager');
  });
});
