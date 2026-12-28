import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { POST_SCENES_MIXED } from '@/lib/api/fixtures-feed';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog } from '@/lib/i18n-message-pieces-catalog';
import { kernelOffer } from '@/lib/kernel/kernel-offer';

import { SceneFullscreenGallery, preloadSceneViewer } from './scene-fullscreen-gallery';

/**
 * #21663 — LA PAGE SCÈNE QUITTE LE CHUNK DE LA VISIONNEUSE SANS RETARDER SON
 * OUVERTURE. La galerie de scènes la précharge avec la visionneuse (au doigt
 * posé sur la carte) : au relâcher, la page est là au PREMIER rendu, sans un
 * `Suspense` vide qui casserait l'ouverture depuis la carte.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadMessagePiecesCatalog('fr')]);
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;
const kernel = { ...kernelOffer };

const MODEL = resolveFeedCardModel(POST_SCENES_MIXED, { preferredLanguages: ['fr'], now: new Date('2026-09-17T12:00:00.000Z') });
const open = (): void => {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  act(() => {
    r.render(<SceneFullscreenGallery request={{ postId: MODEL.id, sceneIndex: 0 }} models={[MODEL]} preferredLanguages={['fr']} onClose={() => {}} />);
  });
};

afterEach(() => {
  Object.assign(kernelOffer, kernel);
  act(() => {
    root?.unmount();
  });
  container?.remove();
});

describe('la galerie de scènes plein écran (#21663)', () => {
  test('préchargée au doigt posé, elle ouvre la page scène au premier rendu', async () => {
    await preloadSceneViewer();
    open();
    expect(document.body.querySelector('[data-scene-viewer-page]')).not.toBeNull();
  });

  /* Une publication se garde par son LIEN (#26059), du plein écran comme de son ⋯ (#25205) — jamais ses médias. */
  const keptFrom = async (keepsLinks: boolean): Promise<{ readonly rail: readonly (string | null)[]; readonly kept: readonly unknown[] }> => {
    const kept: unknown[] = [];
    Object.assign(kernelOffer, { prepare: async () => undefined, isOffered: () => true, keepsLinks: () => keepsLinks, keep: (asked: unknown) => void kept.push(asked) });
    await preloadSceneViewer();
    open();
    await act(async () => {
      await import('./viewer-media-actions');
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const rail = [...document.querySelectorAll<HTMLElement>('[data-viewer-rail] [data-viewer-action]')];
    act(() => document.querySelector<HTMLElement>('[data-viewer-action="keep"]')?.click());
    return { rail: rail.map((button) => button.getAttribute('aria-label')), kept };
  };

  test('le rail garde la publication, par son lien', async () => {
    expect(await keptFrom(true)).toEqual({ rail: ['Envoyer', 'Ajouter au Kernel'], kept: [{ link: { kind: 'post', id: MODEL.id, type: 'POST' }, title: MODEL.author.name }] });
  });

  test('devant une passerelle qui ne garde que des médias, il ne l’offre pas', async () => {
    expect(await keptFrom(false)).toEqual({ rail: ['Envoyer'], kept: [] });
  });
});
