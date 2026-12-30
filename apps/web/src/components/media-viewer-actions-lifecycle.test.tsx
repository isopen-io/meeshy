import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { Attachment } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog } from '@/lib/i18n-message-pieces-catalog';
import { kernelOffer } from '@/lib/kernel/kernel-offer';
import { takeStudioSeed } from '@/lib/stories/studio-seed';
import { NO_MEDIA_OFFERS, type MediaPageOffers, type MediaViewerPage } from '@/lib/view/viewer-page-offers';

import MediaViewer from './media-viewer';

/**
 * LA VIE DES ACTIONS APRÈS LE GESTE — deux sorties que le rendu figé ne voit
 * pas : « Créer avec ce média » doit abandonner quand la visionneuse quitte
 * l’écran pendant le téléchargement, et « Ajouter au Kernel » doit se masquer
 * (jamais planter) quand la langue change avant que son catalogue soit chargé.
 */
const photo = (id: string, fileUrl = `https://cdn.example.com/${id}.jpg`): Attachment =>
  ({
    id,
    messageId: `m-${id}`,
    fileName: `${id}.jpg`,
    originalName: `${id}.jpg`,
    mimeType: 'image/jpeg',
    fileSize: 4096,
    fileUrl,
    width: 800,
    height: 600,
    uploadedBy: 'u',
    isAnonymous: false,
    isViewOnce: false,
    isBlurred: false,
    createdAt: '2026-09-20T10:00:00.000Z',
  }) as unknown as Attachment;

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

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

let container: HTMLDivElement;
let root: Root;
let mounted = false;

afterEach(() => {
  if (mounted) {
    act(() => {
      root.unmount();
    });
    mounted = false;
  }
  container.remove();
  document.documentElement.lang = 'fr';
  localStorage.clear();
});

type Props = Parameters<typeof MediaViewer>[0];

function mount(props: Omit<Props, 'languages' | 'fallbackLanguage'>): { rerender: (next: Partial<Props>) => void; unmount: () => void } {
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
  const base: Props = { ...props, languages: ['fr'], fallbackLanguage: 'fr' };
  const render = (next: Props): void => {
    act(() => {
      root.render(<MediaViewer {...next} />);
    });
    mounted = true;
  };
  render(base);
  return {
    rerender: (next) => render({ ...base, ...next }),
    unmount: () => {
      act(() => {
        root.unmount();
      });
      mounted = false;
    },
  };
}

const dialog = (): HTMLElement => document.body.querySelector<HTMLElement>('[data-media-viewer]')!;

/** Le chunk des actions est chargé à la demande : on laisse `lazy()` se résoudre. */
async function settle(): Promise<void> {
  await act(async () => {
    await import('./viewer-media-actions');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const pageOf = (attachment: Attachment, offers: MediaPageOffers): MediaViewerPage => ({
  attachment,
  messageId: '65f0a1b2c3d4e5f6a7b8c9d0',
  conversationId: 'c-a',
  offers,
});

const ALL: MediaPageOffers = { save: true, react: true, reply: true, compose: true, share: false };

describe('« Créer avec ce média » quand la visionneuse quitte l’écran en vol', () => {
  test('le téléchargement relâché après le démontage ne pose ni graine ni fermeture : l’utilisateur n’est pas ramené au studio', async () => {
    const originalFetch = globalThis.fetch;
    const fetchCalls: string[] = [];
    let release: ((response: Response) => void) | undefined;
    const gate = new Promise<Response>((resolve) => {
      release = resolve;
    });
    globalThis.fetch = ((input: string | URL | Request) => {
      fetchCalls.push(String(input));
      return gate;
    }) as typeof fetch;
    let closes = 0;
    try {
      const items = [photo('a')];
      const viewer = mount({ items, startIndex: 0, onClose: () => { closes += 1; }, actionsAt: () => pageOf(items[0]!, { ...NO_MEDIA_OFFERS, compose: true }) });
      await settle();
      const compose = dialog().querySelector<HTMLElement>('[data-viewer-action="compose"]');
      expect(compose).not.toBeNull();
      await act(async () => {
        compose?.click();
        /* `download-file` est importé à la demande : on attend l’appel réel, pas un nombre de micro-tâches. */
        for (let i = 0; i < 20 && fetchCalls.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(fetchCalls).toHaveLength(1);

      viewer.unmount();
      await act(async () => {
        release?.(new Response('octets', { headers: { 'content-type': 'image/jpeg' } }));
        await gate;
        for (let i = 0; i < 5; i += 1) await Promise.resolve();
      });

      expect(takeStudioSeed()).toBeNull();
      expect(closes).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
      takeStudioSeed();
    }
  });
});

describe('« Ajouter au Kernel » quand la langue change avant son catalogue', () => {
  test('le rendu en anglais ne lève pas et masque l’entrée jusqu’au chargement du catalogue des pièces', async () => {
    const { isOffered } = kernelOffer;
    kernelOffer.isOffered = () => true;
    await loadMessagePiecesCatalog('fr');
    await loadInterfaceCatalog('en');
    try {
      const items = [photo('a')];
      const viewer = mount({ items, startIndex: 0, onClose: () => {}, actionsAt: () => pageOf(items[0]!, ALL) });
      await settle();
      expect(dialog().querySelector('[data-viewer-action="keep"]')).not.toBeNull();

      document.documentElement.lang = 'en';
      viewer.rerender({});

      expect(dialog().querySelector('[data-viewer-action="keep"]')).toBeNull();

      await act(async () => {
        await loadMessagePiecesCatalog('en');
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(dialog().querySelector('[data-viewer-action="keep"]')).not.toBeNull();
    } finally {
      kernelOffer.isOffered = isOffered;
      document.documentElement.lang = 'fr';
    }
  });
});
