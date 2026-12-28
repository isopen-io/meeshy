import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { FeedPost } from '@/lib/api/feed-pages';
import type { Attachment } from '@/lib/api/types';
import { attachmentDefaults } from '@/lib/api/fixtures-base';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog, translateMessagePieces } from '@/lib/i18n-message-pieces-catalog';
import { loadSceneExportCatalog, translateSceneExport } from '@/lib/i18n-scene-export-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { kernelOffer } from '@/lib/kernel/kernel-offer';
import type { SendSheetRequest } from '@/lib/send/send-sheet-store';
import { MEDIA_ACTIONS, PUBLICATION_ACTIONS, type MediaActionId } from '@/lib/view/media-actions';
import type { MediaViewerPage } from '@/lib/view/viewer-page-offers';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FeedPostCard } from './feed-post-card';
import type { PostMenuHost } from './feed-post-menu';
import MediaViewer from './media-viewer';

/**
 * LE PLEIN ÉCRAN ET LA CARTE D'UN POST LISENT LA MÊME TABLE QUE LES MENUS
 * (#25205) — ce qu'ils montrent, dans l'ordre et avec les mots communs. La
 * table et les deux menus se lisent dans `lib/view/media-actions.test.ts`.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const LANGUAGES: readonly InterfaceLanguage[] = ['fr', 'en', 'ar'];
const kernel = { ...kernelOffer };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all(LANGUAGES.flatMap((language) => [loadInterfaceCatalog(language), loadMessagePiecesCatalog(language), loadSceneExportCatalog(language)]));
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  mounter.unmountAll();
  Object.assign(kernelOffer, kernel);
  document.documentElement.lang = 'fr';
});

const loaded = async (...modules: readonly Promise<unknown>[]): Promise<void> => {
  await act(async () => {
    await Promise.all(modules);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const wordOf = (id: MediaActionId, language: InterfaceLanguage): string => {
  const entry = MEDIA_ACTIONS[id];
  return entry.catalog === 'pieces' ? translateMessagePieces(language, entry.labelKey) : translate(language, entry.labelKey);
};

const PHOTO = { ...attachmentDefaults, id: 'a', messageId: 'm-a', mimeType: 'image/jpeg', fileName: 'a.jpg', originalName: 'a.jpg', fileUrl: '/f/a.jpg', width: 800, height: 600, fileSize: 1024, uploadedBy: 'u', createdAt: '2026-10-20T09:00:00.000Z' } as Attachment;
const FORWARD: SendSheetRequest = { intent: 'forward', payload: { kind: 'attachment', conversationId: 'c', messageId: 'm-a', attachmentId: 'a', mime: 'image/jpeg', previewUrl: '/f/a.jpg', exit: { id: 'm-a', pieces: [{ id: 'a', mimeType: 'image/jpeg' }] } } };
const page = (overrides: Partial<MediaViewerPage> = {}): MediaViewerPage => ({
  attachment: PHOTO,
  messageId: 'm-a',
  conversationId: 'c',
  offers: { save: true, react: true, reply: true, compose: true, share: true },
  onReply: () => {},
  share: FORWARD,
  imager: () => {},
  ...overrides,
});

const viewer = async (shown: MediaViewerPage): Promise<void> => {
  await mounter.mount(<MediaViewer items={[PHOTO]} startIndex={0} languages={['fr']} fallbackLanguage="fr" onClose={() => {}} actionsAt={() => shown} />);
  await loaded(import('./viewer-media-actions'));
  await loaded();
};
const namesIn = (selector: string): readonly (string | null)[] => [...document.querySelectorAll(selector)].map((node) => node.getAttribute('aria-label') ?? node.textContent?.trim() ?? null);
const rail = (): readonly (string | null)[] => namesIn('[data-viewer-rail] [data-viewer-action]');

describe('le plein écran', () => {
  test('tous les actes d’un média, dans l’ordre et avec les mots communs', async () => {
    Object.assign(kernelOffer, { prepare: async () => undefined, isOffered: () => true });
    for (const language of LANGUAGES) {
      document.documentElement.lang = language;
      await viewer(page());
      expect({ language, names: rail() }).toEqual({ language, names: (['react', 'reply', 'forward', 'imager', 'save', 'keep', 'postIt'] as const).map((id) => wordOf(id, language)) });
      mounter.unmountAll();
    }
  });

  test('sur un plateau court, les actes repliés gardent leur ordre et leurs mots', async () => {
    Object.assign(kernelOffer, { prepare: async () => undefined, isOffered: () => true });
    const restore = stubGlobal(window, 'matchMedia', ((query: string) => ({ matches: query.includes('max-height'), media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof matchMedia);
    try {
      await viewer(page());
      expect(rail()).toEqual(['react', 'reply', 'forward'].map((id) => wordOf(id as MediaActionId, 'fr')));
      act(() => document.querySelector<HTMLElement>('[data-viewer-menu-button]')?.click());
      expect(namesIn('[data-viewer-menu-item]')).toEqual((['imager', 'save', 'keep', 'postIt'] as const).map((id) => wordOf(id, 'fr')));
    } finally {
      restore();
    }
  });
});

const SCENE = { v: 3, scenes: [{ id: 's', objects: [{ id: 't', kind: 'text', anchor: { t: 'free', x: 0.5, y: 0.5 }, plane: 'content', z: 1, transform: {}, payload: { text: 'Salut' } }] }] };
const POST = { id: 'p1', type: 'POST', createdAt: '2026-09-13T11:55:00.000Z', content: 'Bonjour', originalLanguage: 'fr', author: { id: 'u-other', displayName: 'Nour', username: 'nour' }, storyEffects: SCENE } as unknown as FeedPost;
const HOST: PostMenuHost = { viewerId: 'u-me', viewerIsAdministrator: false, onCopyText: () => {}, onPin: () => {}, onEdit: async () => 'done', onDelete: () => {}, onReport: () => {} };

describe('la carte d’un post', () => {
  test('envoyer et imager à la rangée, sauvegarder et garder au ⋯ : l’ordre et les mots communs', async () => {
    Object.assign(kernelOffer, { prepare: async () => undefined, keepsLinks: () => true });
    for (const language of LANGUAGES) {
      document.documentElement.lang = language;
      await mounter.mount(<FeedPostCard model={resolveFeedCardModel(POST, { preferredLanguages: ['fr'], now: new Date('2026-09-13T12:00:00.000Z') })} onShare={() => {}} onGesture={() => {}} menu={HOST} />);
      await loaded(import('@/lib/export/publication-image'));
      act(() => document.querySelector<HTMLButtonElement>('[data-feed-post-menu]')?.click());
      await loaded(import('./publication-menu-panel'), import('@/lib/export/publication-image'));
      const row = ['shareCount', 'imager'].map((gesture) => document.querySelector(`[data-feed-gesture="${gesture}"]`));
      const menu = [...document.querySelectorAll<HTMLElement>('[data-feed-post-action]')].filter((node) => node.dataset.feedPostAction === 'saveMedia' || node.dataset.feedPostAction === 'keep');
      expect({ language, menu: menu.map((node) => node.textContent?.trim()) }).toEqual({ language, menu: [translateSceneExport(language, PUBLICATION_ACTIONS.save), wordOf('keep', language)] });
      expect({ language, imager: row[1]?.getAttribute('aria-label') }).toEqual({ language, imager: wordOf('imager', language) });
      expect(document.body.innerHTML).toContain(translate(language, PUBLICATION_ACTIONS.send));
      mounter.unmountAll();
    }
  });
});
