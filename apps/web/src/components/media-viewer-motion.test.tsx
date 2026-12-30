import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { POST_SCENE_DECORATED } from '@/lib/api/fixtures-feed';
import type { FeedPost } from '@/lib/api/feed-pages';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { composeSceneGalleryLot } from '@/lib/feed/gallery-lot';
import type { Attachment } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { handOffSceneOpening, SCENE_OPENING_EASING, SCENE_OPENING_MS } from '@/lib/view/scene-opening';
import { stubReducedMotion } from '../test-support/match-media';

import MediaViewer, { preloadViewerScenePage } from './media-viewer';
import { preloadViewerGestures } from './media-viewer-motion';

const photo = (id: string): Attachment =>
  ({
    id,
    messageId: `m-${id}`,
    fileName: `${id}.jpg`,
    originalName: `${id}.jpg`,
    mimeType: 'image/jpeg',
    fileSize: 4096,
    fileUrl: `/uploads/${id}.jpg`,
    width: 800,
    height: 600,
    uploadedBy: 'u',
    isAnonymous: false,
    isViewOnce: false,
    isBlurred: false,
    createdAt: '2026-09-20T10:00:00.000Z',
  }) as unknown as Attachment;

type Played = { readonly target: Element; readonly keyframes: readonly Keyframe[]; readonly options?: KeyframeAnimationOptions | undefined };
type Animating = { animate?: (keyframes: Keyframe[], options?: KeyframeAnimationOptions) => Animation };

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;
let restoreAnimate: () => void = () => {};
const played: Played[] = [];

beforeAll(async () => {
  await preloadViewerGestures();
  await preloadViewerScenePage();
  await import('./scene-player');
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
  act(() => root.unmount());
  container.remove();
  restoreAnimate();
  restoreAnimate = () => {};
  played.length = 0;
});

function animating(): void {
  const proto = HTMLElement.prototype as Animating;
  const own = Object.prototype.hasOwnProperty.call(proto, 'animate');
  const original = proto.animate;
  proto.animate = function recorded(this: Element, keyframes: Keyframe[], options?: KeyframeAnimationOptions) {
    played.push({ target: this, keyframes, options });
    return { cancel: () => {}, finished: Promise.resolve() } as unknown as Animation;
  };
  restoreAnimate = () => {
    if (own && original !== undefined) proto.animate = original;
    else delete proto.animate;
  };
}

function Host({ items, onClosed }: { readonly items: readonly Attachment[]; readonly onClosed: () => void }) {
  return <MediaViewer items={items} startIndex={0} onClose={onClosed} languages={['fr']} fallbackLanguage="fr" />;
}

function mount(items: readonly Attachment[], onClosed: () => void): HTMLElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<Host items={items} onClosed={onClosed} />);
  });
  return document.body.querySelector<HTMLElement>('[data-media-viewer]')!;
}

const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const key = (name: string) => new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
const pointer = (type: string, x: number, y: number) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch', isPrimary: true });
const frameOf = (dialog: HTMLElement): HTMLElement => dialog.querySelector<HTMLElement>('.media-viewer-track-frame')!;

describe('La visionneuse — entrée et sortie en mouvement (#21530)', () => {
  test('ouverte sans origine, la couche entre en mouvement', () => {
    animating();
    const dialog = mount([photo('a')], () => {});
    expect(dialog.hasAttribute('data-enters')).toBe(true);
  });

  test('la croix tient la couche le temps du fondu : inerte, puis fermée', async () => {
    animating();
    let closed = 0;
    const dialog = mount([photo('a')], () => void (closed += 1));
    act(() => dialog.querySelector<HTMLElement>('[data-viewer-top-bar] button')!.click());
    expect(closed).toBe(0);
    expect(dialog.getAttribute('data-leaving')).toBe('close');
    expect(dialog.hasAttribute('inert')).toBe(true);
    await wait(LAYER_MOTION_MS + 40);
    expect(closed).toBe(1);
  });

  test('Échap sort de même ; une seconde demande ferme tout de suite', async () => {
    animating();
    let closed = 0;
    const dialog = mount([photo('a')], () => void (closed += 1));
    act(() => void dialog.dispatchEvent(key('Escape')));
    expect(closed).toBe(0);
    act(() => void dialog.dispatchEvent(key('Escape')));
    expect(closed).toBe(1);
    await wait(LAYER_MOTION_MS + 40);
    expect(closed).toBe(1);
  });

  test('sous « Réduire les animations », la couche paraît et part d’un bloc', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes('prefers-reduced-motion'), media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    try {
      let closed = 0;
      const dialog = mount([photo('a')], () => void (closed += 1));
      expect(dialog.hasAttribute('data-enters')).toBe(false);
      act(() => void dialog.dispatchEvent(key('Escape')));
      expect(closed).toBe(1);
    } finally {
      window.matchMedia = original;
    }
  });

  test('glissée au-delà du seuil, la scène poursuit sa descente : jamais ramenée avant la fermeture', async () => {
    animating();
    let closed = 0;
    const dialog = mount([photo('a')], () => void (closed += 1));
    const frame = frameOf(dialog);
    act(() => void frame.dispatchEvent(pointer('pointerdown', 100, 100)));
    act(() => void frame.dispatchEvent(pointer('pointermove', 104, 280)));
    act(() => void frame.dispatchEvent(pointer('pointerup', 104, 280)));
    expect(closed).toBe(0);
    expect(dialog.getAttribute('data-leaving')).toBe('drag');
    const descent = /translateY\(([\d.]+)px\)/.exec(frame.style.transform);
    expect(descent).not.toBeNull();
    expect(Number(descent![1])).toBeGreaterThan(180);
    await wait(LAYER_MOTION_MS + 40);
    expect(closed).toBe(1);
  });
});

describe('La visionneuse — le cadre rejoint le plein cadre en mouvement (#21530)', () => {
  test('le tap qui bascule le plateau anime le cadre par transform seul, depuis sa boîte d’avant', () => {
    animating();
    const dialog = mount([photo('a')], () => {});
    const frame = frameOf(dialog);
    const boxNow = () => (dialog.querySelector('[data-viewer-top-bar]')!.getAttribute('data-chrome-yields') === 'hidden' ? { top: 0, height: 844 } : { top: 56, height: 500 });
    frame.getBoundingClientRect = () => {
      const box = boxNow();
      return { left: 0, width: 390, top: box.top, height: box.height, right: 390, bottom: box.top + box.height, x: 0, y: box.top, toJSON: () => ({}) };
    };
    act(() => void frame.dispatchEvent(pointer('pointerdown', 100, 100)));
    act(() => void frame.dispatchEvent(pointer('pointerup', 100, 100)));
    played.length = 0;
    act(() => void frame.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const flips = played.filter((entry) => entry.target === frame);
    expect(flips).toHaveLength(1);
    const first = flips[0]!.keyframes[0]!;
    expect(Object.keys(first).sort()).toEqual(['transform']);
    expect(String(first.transform)).toContain('translateY(-116px)');
    expect(String(flips[0]!.keyframes[1]!.transform)).toBe('none');
  });

  test('sous « Réduire les animations », le cadre change de boîte sans rien jouer', () => {
    animating();
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes('prefers-reduced-motion'), media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    try {
      const dialog = mount([photo('a')], () => {});
      const frame = frameOf(dialog);
      const boxNow = () => (dialog.querySelector('[data-viewer-top-bar]')!.getAttribute('data-chrome-yields') === 'hidden' ? { top: 0, height: 844 } : { top: 56, height: 500 });
      frame.getBoundingClientRect = () => {
        const box = boxNow();
        return { left: 0, width: 390, top: box.top, height: box.height, right: 390, bottom: box.top + box.height, x: 0, y: box.top, toJSON: () => ({}) };
      };
      played.length = 0;
      act(() => void frame.dispatchEvent(new MouseEvent('click', { bubbles: true })));
      expect(played.filter((entry) => entry.target === frame)).toHaveLength(0);
    } finally {
      window.matchMedia = original;
    }
  });
});

describe('La visionneuse — le fond se lève en fondu, sur opacity seulement (#18325)', () => {
  async function mountScene(post: FeedPost): Promise<HTMLElement> {
    const model = resolveFeedCardModel(post, { preferredLanguages: ['fr'], now: new Date('2026-09-17T12:00:00.000Z') });
    const lot = composeSceneGalleryLot(model);
    if (lot === undefined) throw new Error('lot attendu');
    container = document.createElement('div');
    container.id = 'root';
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <MediaViewer
          items={lot.items}
          scenes={lot.scenes}
          startIndex={0}
          onClose={() => {}}
          languages={['fr']}
          fallbackLanguage="fr"
          carrier={{ sender: { displayName: 'Mei', avatarUrl: null }, sentAt: model.createdAt, caption: null }}
        />,
      );
    });
    return document.body.querySelector<HTMLElement>('[data-media-viewer]')!;
  }

  const isChrome = (target: Element): boolean =>
    target.closest('[data-viewer-top-bar], [data-viewer-bottom-bar], [data-scene-viewer-controls]') !== null;

  test('ouverte depuis une carte, le fond anime opacity sur une couche dédiée, jamais backgroundColor', async () => {
    animating();
    handOffSceneOpening({ itemId: 'scene:post-scene-decorated#0', seconds: 0, origin: { left: 16, top: 300, width: 195, height: 346.5, radius: 12 } });
    const dialog = await mountScene(POST_SCENE_DECORATED);
    expect(played.some((entry) => entry.keyframes.some((frame) => 'backgroundColor' in frame))).toBe(false);
    const backdrop = played.find((entry) => entry.target !== dialog && dialog.contains(entry.target) && !isChrome(entry.target) && entry.keyframes.every((frame) => 'opacity' in frame));
    expect(backdrop).toBeDefined();
    expect(backdrop!.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(backdrop!.options?.duration).toBe(SCENE_OPENING_MS);
    expect(backdrop!.options?.easing).toBe(SCENE_OPENING_EASING);
    // Le chrome garde son fondu, mais le fond n’est pas la couche entière.
    expect(played.some((entry) => entry.target === dialog && entry.keyframes.some((frame) => 'backgroundColor' in frame))).toBe(false);
  });

  test('sous « Réduire les animations », l’ouverture depuis une carte ne joue rien', async () => {
    animating();
    const restore = stubReducedMotion(true);
    try {
      handOffSceneOpening({ itemId: 'scene:post-scene-decorated#0', seconds: 0, origin: { left: 16, top: 300, width: 195, height: 346.5, radius: 12 } });
      await mountScene(POST_SCENE_DECORATED);
      expect(played).toEqual([]);
    } finally {
      restore();
    }
  });

  test('la notice d’action reste une seule région vivante, sans capsule au repos', () => {
    const dialog = mount([photo('a')], () => {});
    const notice = dialog.querySelector<HTMLElement>('[data-viewer-notice]')!;
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.getAttribute('aria-live')).toBe('polite');
    expect(notice.getAttribute('data-viewer-notice')).toBe('');
    expect(notice.querySelector('[data-viewer-notice-capsule]')).toBeNull();
  });
});
