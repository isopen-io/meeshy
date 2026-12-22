import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { POST_SCENES_MIXED } from '@/lib/api/fixtures-feed';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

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
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
});

describe('la galerie de scènes plein écran (#21663)', () => {
  test('préchargée au doigt posé, elle ouvre la page scène au premier rendu', async () => {
    await preloadSceneViewer();
    const model = resolveFeedCardModel(POST_SCENES_MIXED, { preferredLanguages: ['fr'], now: new Date('2026-09-17T12:00:00.000Z') });
    container = document.createElement('div');
    document.body.appendChild(container);
    const r = createRoot(container);
    root = r;
    act(() => {
      r.render(<SceneFullscreenGallery request={{ postId: model.id, sceneIndex: 0 }} models={[model]} preferredLanguages={['fr']} onClose={() => {}} />);
    });
    expect(document.body.querySelector('[data-scene-viewer-page]')).not.toBeNull();
  });
});
