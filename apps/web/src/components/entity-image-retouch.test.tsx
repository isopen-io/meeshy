import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { EntityImageFormat } from '@/lib/profile/entity-image-format';
import type { StudioRetouchDeps } from '@/lib/stories/studio-retouch';
import { fakeRect, flush, registerStudioBench } from '@/test-support/story-studio-bench';

import EntityImageRetouch from './entity-image-retouch';

/**
 * AVATAR ET BANNIÈRE SE RETOUCHENT AVEC L'OUTIL DE LA CAPTURE (#17256, jumelle
 * de #17251) — le MÊME studio que la retouche d'une pièce du fil, ouvert sur
 * l'image choisie, la scène aux proportions du format : un carré voilé hors du
 * cercle pour l'avatar, un bandeau 3:1 pour la bannière. « Terminé » rend une
 * image à ces proportions exactes ; ✕ ne rend rien.
 */
registerStudioBench();

beforeAll(async () => {
  await Promise.all([import('@/routes/story-compose'), import('./entity-image-retouch'), import('@/lib/stories/studio-retouch')]);
});

const mounted: Array<{ root: Root; host: HTMLElement }> = [];
afterEach(() => {
  act(() => mounted.splice(0).forEach(({ root, host }) => (root.unmount(), host.remove())));
});

function mount(element: React.ReactElement): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  act(() => root.render(element));
  return host;
}

const photo = (): File => new File([new Uint8Array([1, 2, 3])], 'moi.png', { type: 'image/png' });

/** Un canvas factice qui retient la taille demandée. */
function recordingRender() {
  const sizes: (readonly [number, number])[] = [];
  const draws: { count: number; last: readonly unknown[] } = { count: 0, last: [] };
  const paint = (key: string | symbol) => {
    if (key === 'measureText') return () => ({ width: 10 });
    if (key === 'drawImage')
      return (...args: unknown[]) => {
        draws.count += 1;
        draws.last = args;
      };
    return () => undefined;
  };
  const render: StudioRetouchDeps = {
    createCanvas: (width, height) => {
      sizes.push([width, height]);
      return {
        context: new Proxy({}, { get: (_t, key) => paint(key), set: () => true }) as never,
        toBlob: async (type) => new Blob(['jpeg'], { type }),
      };
    },
    loadImage: async () => ({ naturalWidth: 4, naturalHeight: 3 }) as unknown as CanvasImageSource,
  };
  return { sizes, draws, render };
}

function open(format: EntityImageFormat, render: StudioRetouchDeps = recordingRender().render) {
  const got: { done: File | null; cancelled: boolean } = { done: null, cancelled: false };
  mount(
    <EntityImageRetouch
      file={photo()}
      format={format}
      onDone={(file) => (got.done = file)}
      onCancel={() => (got.cancelled = true)}
      render={render}
    />,
  );
  return got;
}

const stage = () => document.querySelector<HTMLElement>('[data-entity-image-retouch] [data-scene-stage]');

describe('la retouche d’une image d’identité ouvre le studio de la capture', () => {
  test('l’avatar : une scène CARRÉE, voilée hors du cercle', async () => {
    open('avatar');
    await flush(() => document.querySelector('[data-entity-image-retouch] [data-scene-player]') !== null);
    expect(document.querySelector('[data-entity-image-retouch] [data-story-retouch-done]')).not.toBeNull();
    expect(stage()?.dataset.sceneFormat).toBe('avatar');
    expect(stage()?.style.aspectRatio).toBe('1 / 1');
    expect(document.querySelector('[data-entity-image-veil="round"]')).not.toBeNull();
  });

  test('la bannière : une scène 3:1, sans voile rond', async () => {
    open('banner');
    await flush(() => document.querySelector('[data-entity-image-retouch] [data-scene-player]') !== null);
    expect(stage()?.dataset.sceneFormat).toBe('banner');
    expect(stage()?.style.aspectRatio).toBe('3 / 1');
    expect(document.querySelector('[data-entity-image-veil]')).toBeNull();
  });

  test('« Terminé » rend un JPEG aux proportions de l’avatar — même intact, et sans rien téléverser', async () => {
    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response('{}');
    }) as typeof fetch;
    try {
      const { sizes, draws, render } = recordingRender();
      const got = open('avatar', render);
      await flush(() => document.querySelector('[data-entity-image-retouch] [data-scene-player]') !== null);
      act(() => document.querySelector<HTMLButtonElement>('[data-story-retouch-done]')!.click());
      await flush(() => got.done !== null);
      expect(got.done?.type).toBe('image/jpeg');
      expect(sizes).toEqual([[1080, 1080]]);
      // L'image REMPLIT le rond : une seule peinture, aucune bande floutée autour.
      expect(draws.count).toBe(1);
      expect(got.cancelled).toBe(false);
      expect(calls).toEqual([]);
    } finally {
      globalThis.fetch = original;
    }
  });

  test('« Terminé » rend la bannière en 3:1', async () => {
    const { sizes, render } = recordingRender();
    const got = open('banner', render);
    await flush(() => document.querySelector('[data-entity-image-retouch] [data-scene-player]') !== null);
    act(() => document.querySelector<HTMLButtonElement>('[data-story-retouch-done]')!.click());
    await flush(() => got.done !== null);
    expect(sizes).toEqual([[1500, 500]]);
  });

  test('✕ referme sans rien rendre', async () => {
    const got = open('avatar');
    await flush(() => document.querySelector('[data-story-retouch-cancel]') !== null);
    act(() => document.querySelector<HTMLButtonElement>('[data-story-retouch-cancel]')!.click());
    expect(got.cancelled).toBe(true);
    expect(got.done).toBeNull();
  });

  test('le retour matériel referme sans rien rendre', async () => {
    const got = open('banner');
    await flush(() => document.querySelector('[data-story-retouch-cancel]') !== null);
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(got.cancelled).toBe(true);
    expect(got.done).toBeNull();
  });
});

/**
 * ON PLACE SA PHOTO DANS LE CADRE (#17266, jumelles iOS #17251 et Android
 * #17257) — sous le rond ou le bandeau, le doigt glisse et pince, la souris
 * glisse et tourne la molette, le clavier pousse aux flèches et agrandit à
 * `+` / `−` ; « Terminé » peint la fenêtre placée, Annuler ne rend rien. La
 * photo mesure 4 × 3 : sous le rond, elle montre 3 × 3 de sa source.
 */
describe('on place sa photo dans le cadre', () => {
  const realImage = globalThis.Image;
  beforeEach(() => {
    class MeasuredImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readonly naturalWidth = 4;
      readonly naturalHeight = 3;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = MeasuredImage as unknown as typeof Image;
  });
  afterEach(() => {
    globalThis.Image = realImage;
  });

  async function openPlaced(format: EntityImageFormat = 'avatar') {
    const recorder = recordingRender();
    const got = open(format, recorder.render);
    await flush(() => document.querySelector('[data-entity-image-retouch] [data-story-stage-gestures]') !== null);
    await flush();
    stage()!.getBoundingClientRect = () => fakeRect({ top: 0, left: 0, width: 200, height: 200 / (format === 'avatar' ? 1 : 3) });
    return { got, recorder, layer: document.querySelector<HTMLElement>('[data-story-stage-gestures]')! };
  }

  const finger = (target: Element, type: string, pointerId: number, clientX: number, clientY: number) =>
    act(() => {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId, pointerType: 'touch', clientX, clientY }));
    });

  async function done(got: { done: File | null }) {
    act(() => document.querySelector<HTMLButtonElement>('[data-story-retouch-done]')!.click());
    await flush(() => got.done !== null);
  }

  /** La part de la source peinte : `[sx, sy, sw, sh]`. */
  const sourceOf = (draws: { last: readonly unknown[] }) => draws.last.slice(1, 5) as [number, number, number, number];

  test('glisser au doigt déplace la photo, et « Terminé » peint la fenêtre déplacée', async () => {
    const { got, recorder, layer } = await openPlaced();
    finger(layer, 'pointerdown', 1, 100, 100);
    finger(layer, 'pointermove', 1, 110, 100);
    finger(layer, 'pointermove', 1, 120, 100);
    finger(layer, 'pointerup', 1, 120, 100);
    await done(got);
    const [sx, sy, sw, sh] = sourceOf(recorder.draws);
    expect(sx).toBeCloseTo(0.2, 6);
    expect(sy).toBeCloseTo(0, 6);
    expect(sw).toBeCloseTo(3, 6);
    expect(sh).toBeCloseTo(3, 6);
  });

  test('pincer à deux doigts agrandit la photo, le cadre restant couvert', async () => {
    const { got, recorder, layer } = await openPlaced();
    finger(layer, 'pointerdown', 1, 50, 100);
    finger(layer, 'pointerdown', 2, 150, 100);
    finger(layer, 'pointermove', 1, 25, 100);
    finger(layer, 'pointermove', 2, 175, 100);
    finger(layer, 'pointerup', 1, 25, 100);
    finger(layer, 'pointerup', 2, 175, 100);
    await done(got);
    const [sx, sy, sw, sh] = sourceOf(recorder.draws);
    expect(sw).toBeCloseTo(2, 6);
    expect(sh).toBeCloseTo(2, 6);
    expect(sx + sw / 2).toBeCloseTo(2, 6);
    expect(sy + sh / 2).toBeCloseTo(1.5, 6);
  });

  test('la molette agrandit la photo', async () => {
    const { got, recorder, layer } = await openPlaced();
    act(() => {
      layer.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 }));
    });
    await done(got);
    const [, , sw] = sourceOf(recorder.draws);
    expect(sw).toBeCloseTo(3 / Math.exp(0.2), 6);
  });

  test('les flèches du clavier déplacent la bannière 3:1', async () => {
    const { got, recorder } = await openPlaced('banner');
    const keys = document.querySelector<HTMLButtonElement>('[data-entity-image-placement]')!;
    expect(keys.getAttribute('aria-label')).not.toBe('');
    act(() => {
      keys.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true, cancelable: true }));
    });
    await done(got);
    expect(recorder.sizes).toEqual([[1500, 500]]);
    const [sx, sy, sw, sh] = sourceOf(recorder.draws);
    expect(sx).toBeCloseTo(0, 6);
    expect(sw).toBeCloseTo(4, 6);
    expect(sh).toBeCloseTo(4 / 3, 6);
    expect(sy).toBeCloseTo((3 - 4 / 3) / 2 - 0.1 * (4 / 3), 6);
  });

  test('glisser depuis le centre, sous l’invite « écrire », déplace la photo sans ouvrir la saisie', async () => {
    const { got, recorder, layer } = await openPlaced();
    const invite = document.querySelector<HTMLTextAreaElement>('[data-story-text-input]')!;
    invite.getBoundingClientRect = () => fakeRect({ top: 88, left: 15, width: 170, height: 24 });
    finger(layer, 'pointerdown', 1, 100, 100);
    finger(layer, 'pointermove', 1, 110, 100);
    finger(layer, 'pointermove', 1, 120, 100);
    finger(layer, 'pointerup', 1, 120, 100);
    expect(document.activeElement).not.toBe(invite);
    await done(got);
    const [sx, , sw] = sourceOf(recorder.draws);
    expect(sx).toBeCloseTo(0.2, 6);
    expect(sw).toBeCloseTo(3, 6);
  });

  test('placer puis ✕ ne rend rien', async () => {
    const { got, layer } = await openPlaced();
    finger(layer, 'pointerdown', 1, 100, 100);
    finger(layer, 'pointermove', 1, 140, 100);
    finger(layer, 'pointerup', 1, 140, 100);
    act(() => document.querySelector<HTMLButtonElement>('[data-story-retouch-cancel]')!.click());
    expect(got.cancelled).toBe(true);
    expect(got.done).toBeNull();
  });
});
