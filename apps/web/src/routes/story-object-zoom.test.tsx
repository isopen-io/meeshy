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
import { stubPrototype, type RendrePrototype } from '@/test-support/prototype-patch';

import { Router } from './route-table';

/**
 * **LA LOUPE DU LECTEUR** (#23000) — la route ENTIÈRE montée sur fixtures
 * (`st-scene-objects` : un sticker, une image et un texte posés), patron
 * `story-reader-gestures.test.tsx` :
 *
 * - un appui long ou un pincement sur un objet posé met la story en pause et
 *   l'ouvre en grand, dans un vrai dialogue ; fermer reprend la lecture ;
 * - une story déjà en pause le reste à la fermeture ;
 * - un appui long hors d'un objet zoomable garde la pause d'appui long ;
 * - un toucher court garde la navigation.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const recordV2 = readingTelemetry.recordV2;
let events: SocialEventV2Input[] = [];

type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** La scène mesure 400 × 700 ; ses objets y sont PEINTS ainsi : le sticker en
 * haut au centre, l'image en bas sur toute la largeur utile, le texte au milieu.
 * happy-dom ne met rien en page : la mesure est posée à la source, avant que le
 * lecteur ne lise la taille de sa scène pour monter le moteur. */
const SCENE: Box = { x: 0, y: 0, width: 400, height: 700 };
const PAINTED: Readonly<Record<string, Box>> = {
  sticker: { x: 150, y: 120, width: 100, height: 100 },
  photo: { x: 40, y: 420, width: 320, height: 180 },
  legende: { x: 0, y: 300, width: 400, height: 40 },
};
let rendreMesure: RendrePrototype | null = null;

function measured(this: HTMLElement): DOMRect {
  if (this.hasAttribute('data-story-scene')) return DOMRect.fromRect(SCENE);
  const painted = this.hasAttribute('data-scene-object') ? PAINTED[this.dataset.sceneObjectId ?? ''] : undefined;
  return painted === undefined ? Element.prototype.getBoundingClientRect.call(this) : DOMRect.fromRect(painted);
}

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/feed' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  rendreMesure = stubPrototype(HTMLElement.prototype, 'getBoundingClientRect', measured);
});

afterAll(async () => {
  await act(async () => {});
  rendreMesure?.();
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

async function mountScene(): Promise<HTMLElement> {
  navigate('/story/st-scene-objects', true);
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
  for (let attempt = 0; attempt < 120 && container.querySelector('[data-scene-object-id="sticker"]') === null; attempt += 1) await wait(20);
  const scene = container.querySelector<HTMLElement>('[data-story-scene]');
  if (scene === null) throw new Error('scène jamais montée');
  for (const id of Object.keys(PAINTED)) {
    if (container.querySelector(`[data-scene-object-id="${id}"]`) === null) throw new Error(`objet ${id} jamais peint`);
  }
  return scene;
}

const pointer = (type: string, x: number, y: number, pointerId = 1) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId, pointerType: 'touch', isPrimary: pointerId === 1 });

const longPress = async (scene: HTMLElement, x: number, y: number) => {
  await act(async () => scene.dispatchEvent(pointer('pointerdown', x, y)));
  await wait(HOLD_THRESHOLD_MS + 60);
};

const release = async (scene: HTMLElement, x: number, y: number) => {
  await act(async () => scene.dispatchEvent(pointer('pointerup', x, y)));
};

const tap = async (scene: HTMLElement, x: number, y: number) => {
  await act(async () => scene.dispatchEvent(pointer('pointerdown', x, y)));
  await act(async () => scene.dispatchEvent(pointer('pointerup', x, y)));
};

async function zoomDialog(): Promise<HTMLDialogElement> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const dialog = document.querySelector<HTMLDialogElement>('dialog[data-story-object-zoom]');
    if (dialog !== null) return dialog;
    await wait(20);
  }
  throw new Error('la loupe ne s’est jamais ouverte');
}

const zoomOpen = () => document.querySelector('dialog[data-story-object-zoom]') !== null;
const paused = (scene: HTMLElement) => scene.getAttribute('data-story-paused') === 'true';
const actionsOf = () => events.filter((event) => event.type === 'story').map((event) => (event as { readonly action: string }).action);

describe('/story/:id — l’appui long sur un objet posé ouvre la loupe', () => {
  test('sur le sticker : la story se fige, la loupe s’ouvre en dialogue nommé, le chrome reste ; fermer relance', async () => {
    const scene = await mountScene();
    expect(paused(scene)).toBe(false);

    await longPress(scene, 200, 170);
    const dialog = await zoomDialog();
    expect(dialog.getAttribute('data-story-object-zoom')).toBe('sticker');
    expect(dialog.getAttribute('aria-label')).toBe('Vue agrandie');
    expect(dialog.querySelector('[data-story-object-zoom-art]')).not.toBeNull();
    expect(paused(scene)).toBe(true);
    expect(scene.querySelector('[data-story-header]')?.getAttribute('data-chrome-yields')).toBe('shown');
    expect(actionsOf()).not.toContain('hold_pause');
    await release(scene, 200, 170);

    const close = dialog.querySelector<HTMLButtonElement>('[data-story-object-zoom-close]');
    expect(close?.getAttribute('aria-label')).toBe('Fermer');
    await act(async () => close?.click());
    expect(zoomOpen()).toBe(false);
    expect(paused(scene)).toBe(false);
  });

  test('sur l’image : la loupe montre l’image, que la molette agrandit ; la fermeture native (Échap) relance', async () => {
    const scene = await mountScene();
    await longPress(scene, 200, 500);
    const dialog = await zoomDialog();
    expect(dialog.getAttribute('data-story-object-zoom')).toBe('media');
    const image = dialog.querySelector<HTMLElement>('[data-story-object-zoom-image]');
    expect(image?.querySelector('img')?.getAttribute('src')).toBeTruthy();
    expect(image?.getAttribute('data-zoom-scale')).toBe('1.00');
    await act(async () => image?.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -300 })));
    expect(Number(image?.getAttribute('data-zoom-scale'))).toBeGreaterThan(1);

    await act(async () => dialog.close());
    expect(zoomOpen()).toBe(false);
    expect(paused(scene)).toBe(false);
  });

  test('une story déjà en pause le reste à la fermeture', async () => {
    const scene = await mountScene();
    await tap(scene, 200, 660);
    await tap(scene, 200, 660);
    expect(paused(scene)).toBe(true);

    await longPress(scene, 200, 170);
    const dialog = await zoomDialog();
    await act(async () => dialog.querySelector<HTMLButtonElement>('[data-story-object-zoom-close]')?.click());
    expect(zoomOpen()).toBe(false);
    expect(paused(scene)).toBe(true);
  });

  test('sur le texte, qui ne se zoome pas : la pause d’appui long, inchangée', async () => {
    const scene = await mountScene();
    await longPress(scene, 200, 320);
    await release(scene, 200, 320);
    await wait(40);
    expect(zoomOpen()).toBe(false);
    expect(scene.getAttribute('data-story-hold')).toBe('pause');
    expect(actionsOf()).toEqual(['hold_pause']);
  });
});

describe('/story/:id — le pincement sur un objet posé ouvre la loupe', () => {
  test('un second doigt sur l’image l’ouvre aussitôt, sans attendre l’appui long ; relâcher ne navigue pas', async () => {
    const scene = await mountScene();
    await act(async () => scene.dispatchEvent(pointer('pointerdown', 330, 500, 1)));
    await act(async () => scene.dispatchEvent(pointer('pointerdown', 260, 520, 2)));
    const dialog = await zoomDialog();
    expect(dialog.getAttribute('data-story-object-zoom')).toBe('media');
    expect(paused(scene)).toBe(true);
    await act(async () => scene.dispatchEvent(pointer('pointerup', 260, 520, 2)));
    await act(async () => scene.dispatchEvent(pointer('pointerup', 330, 500, 1)));
    expect(scene.getAttribute('data-story-scene')).toBe('st-scene-objects');
    expect(actionsOf()).toEqual([]);
  });
});

describe('/story/:id — un toucher court garde la navigation', () => {
  test('toucher le bord droit de l’image passe à la suite, sans loupe', async () => {
    const scene = await mountScene();
    await tap(scene, 340, 500);
    await wait(40);
    expect(zoomOpen()).toBe(false);
    expect(actionsOf()).toContain('tap_forward');
  });
});
