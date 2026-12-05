import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { SocialEventV2Input } from '@/lib/api/social-events-v2-types';
import { appQueryClient } from '@/lib/api/query-client';
import { callStore } from '@/lib/calls/call-store';
import { navigate } from '@/lib/router';
import { HOLD_THRESHOLD_MS } from '@/lib/stories/gesture';
import { readingTelemetry } from '@/lib/view/reading-telemetry';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Router } from './route-table';

/**
 * **LES DEUX GESTES DU LECTEUR DE STORIES** (directive porteur du 2026-12-05,
 * #21966, `docs/product/meeshy-reader-modele.md`) — la route ENTIÈRE montée
 * sur fixtures (patron `story-viewer-acts.test.tsx`) :
 *
 * - l'appui long fige et masque le chrome ; un second appui long relance ;
 * - glisser vers le haut ouvre la session plein écran : chrome masqué, la
 *   story BOUCLE ; un appui long y fige SANS révéler le chrome ; un toucher de
 *   bord passe à la story voisine et la session reste ; glisser vers le bas
 *   en sort sans fermer le lecteur.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const recordV2 = readingTelemetry.recordV2;
let events: SocialEventV2Input[] = [];

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/feed' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

beforeEach(() => {
  events = [];
  readingTelemetry.recordV2 = (event) => void events.push(event);
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  readingTelemetry.recordV2 = recordV2;
  appQueryClient.clear();
  callStore.setState({ call: null });
  navigate('/feed', true);
});

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function mountAt(url: string): Promise<HTMLElement> {
  navigate(url, true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <Router wrap={(children) => children} skeleton={null} />
      </QueryClientProvider>,
    );
  });
  for (let attempt = 0; attempt < 80 && container.querySelector('[data-story-scene]') === null; attempt += 1) await wait(20);
  return sceneOf(container);
}

function sceneOf(host: ParentNode): HTMLElement {
  const scene = host.querySelector<HTMLElement>('[data-story-scene]');
  if (scene === null) throw new Error('scène jamais montée');
  scene.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 400, height: 700 });
  return scene;
}

const pointer = (type: string, x: number, y: number) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch', isPrimary: true });

const drag = async (scene: HTMLElement, from: readonly [number, number], to: readonly [number, number]) => {
  await act(async () => scene.dispatchEvent(pointer('pointerdown', from[0], from[1])));
  await act(async () => scene.dispatchEvent(pointer('pointermove', to[0], (from[1] + to[1]) / 2)));
  await act(async () => scene.dispatchEvent(pointer('pointermove', to[0], to[1])));
  await act(async () => scene.dispatchEvent(pointer('pointerup', to[0], to[1])));
};

const longPress = async (scene: HTMLElement, x = 200) => {
  await act(async () => scene.dispatchEvent(pointer('pointerdown', x, 350)));
  await wait(HOLD_THRESHOLD_MS + 60);
  await act(async () => scene.dispatchEvent(pointer('pointerup', x, 350)));
};

const tap = async (scene: HTMLElement, x: number) => {
  await act(async () => scene.dispatchEvent(pointer('pointerdown', x, 350)));
  await act(async () => scene.dispatchEvent(pointer('pointerup', x, 350)));
};

const state = (scene: HTMLElement) => ({
  story: scene.getAttribute('data-story-scene'),
  hold: scene.getAttribute('data-story-hold'),
  fullscreen: scene.hasAttribute('data-story-fullscreen'),
  header: scene.querySelector('[data-story-header]')?.getAttribute('data-chrome-yields') ?? null,
  footer: scene.querySelector('[data-viewer-footer]')?.getAttribute('data-viewer-held') ?? null,
});

const actionsOf = () => events.filter((event) => event.type === 'story').map((event) => (event as { readonly action: string }).action);

describe('/story/:id — l’appui long', () => {
  test('fige et masque le chrome, émet hold_pause ; relâcher ne relance pas ; un second appui long relance', async () => {
    const scene = await mountAt('/story/st-amie-1');
    expect(state(scene)).toMatchObject({ hold: null, fullscreen: false, header: 'shown' });
    await longPress(scene);
    expect(state(scene)).toMatchObject({ hold: 'pause', fullscreen: false, header: 'hidden' });
    expect(actionsOf()).toEqual(['hold_pause']);
    await longPress(scene);
    expect(state(scene)).toMatchObject({ story: 'st-amie-1', hold: null, header: 'shown' });
    expect(actionsOf()).toEqual(['hold_pause']);
  });

  test('un appui tenu sur un bord pendant la pause relance, et ne refige pas', async () => {
    const scene = await mountAt('/story/st-amie-1');
    await longPress(scene);
    await longPress(scene, 380);
    expect(state(scene)).toMatchObject({ story: 'st-amie-1', hold: null, header: 'shown' });
  });
});

describe('/story/:id — glisser vers le haut ouvre la session plein écran', () => {
  test('chrome masqué, la story boucle', async () => {
    const scene = await mountAt('/story/st-amie-1');
    await drag(scene, [200, 600], [200, 380]);
    expect(state(scene)).toMatchObject({ story: 'st-amie-1', hold: 'loop', fullscreen: true, header: 'hidden' });
  });

  test('un appui long y fige sans révéler le chrome, et le second relance la boucle', async () => {
    const scene = await mountAt('/story/st-amie-1');
    await drag(scene, [200, 600], [200, 380]);
    await longPress(scene);
    expect(state(scene)).toMatchObject({ hold: 'pause', fullscreen: true, header: 'hidden' });
    await longPress(scene);
    expect(state(scene)).toMatchObject({ hold: 'loop', fullscreen: true, header: 'hidden' });
  });

  test('un toucher de bord passe à la story voisine, et la session reste', async () => {
    const first = await mountAt('/story/st-amie-1');
    await drag(first, [200, 600], [200, 380]);
    await tap(first, 380);
    await wait(20);
    const scene = sceneOf(mounted?.container ?? document);
    expect(state(scene)).toMatchObject({ story: 'st-amie-2', hold: 'loop', fullscreen: true, header: 'hidden' });
  });

  test('glisser vers le bas en sort : le chrome revient, le lecteur reste ouvert', async () => {
    const scene = await mountAt('/story/st-amie-1');
    await drag(scene, [200, 600], [200, 380]);
    await drag(scene, [200, 200], [200, 420]);
    expect(state(scene)).toMatchObject({ story: 'st-amie-1', hold: null, fullscreen: false, header: 'shown' });
    expect(actionsOf()).toEqual([]);
  });

  test('sortir du plein écran pendant une pause d’appui long ne révèle pas le chrome', async () => {
    const scene = await mountAt('/story/st-amie-1');
    await drag(scene, [200, 600], [200, 380]);
    await longPress(scene);
    await drag(scene, [200, 200], [200, 420]);
    expect(state(scene)).toMatchObject({ hold: 'pause', fullscreen: false, header: 'hidden' });
  });

  test('Échap sort du plein écran avant de fermer le lecteur', async () => {
    const scene = await mountAt('/story/st-amie-1');
    await drag(scene, [200, 600], [200, 380]);
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(state(scene)).toMatchObject({ story: 'st-amie-1', fullscreen: false, header: 'shown' });
  });
});

describe('/story/:id — le double tap ne touche pas au chrome', () => {
  test('il fige, l’en-tête reste lisible', async () => {
    const scene = await mountAt('/story/st-amie-1');
    await tap(scene, 200);
    await tap(scene, 200);
    expect(state(scene)).toMatchObject({ hold: 'pause', header: 'shown' });
    expect(actionsOf()).toEqual([]);
  });
});

describe('/story/:id — passer à l’auteur voisin', () => {
  const landed = async (from: string) => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const story = mounted?.container.querySelector('[data-story-scene]')?.getAttribute('data-story-scene');
      if (story !== undefined && story !== null && story !== from) return story;
      await wait(30);
    }
    throw new Error('le cube n’a jamais atterri');
  };

  test('le cube GLISSÉ vers l’auteur suivant émet swipe_next_author, jamais un tap', async () => {
    const scene = await mountAt('/story/st-amie-2');
    await act(async () => scene.dispatchEvent(pointer('pointerdown', 320, 350)));
    await act(async () => scene.dispatchEvent(pointer('pointermove', 200, 352)));
    await act(async () => scene.dispatchEvent(pointer('pointermove', 60, 352)));
    await act(async () => scene.dispatchEvent(pointer('pointerup', 60, 352)));
    expect(await landed('st-amie-2')).not.toBe('st-amie-1');
    expect(actionsOf()).toEqual(['swipe_next_author']);
  });

  test('le toucher de bord qui tourne le cube reste un tap_forward', async () => {
    const scene = await mountAt('/story/st-amie-2');
    await tap(scene, 380);
    expect(await landed('st-amie-2')).not.toBe('st-amie-1');
    expect(actionsOf()).toEqual(['tap_forward']);
  });
});
