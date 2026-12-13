import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { SceneCarrier } from '@/lib/canvas/carrier';
import { parseCanvasDocument, type CanvasDocument } from '@/lib/canvas/document';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import ScenePlayer from './scene-player';

/**
 * **UN STICKER POSÉ SUR iOS SE VOIT SUR LE WEB** (#22969) — le lecteur de
 * scène peignait le repli (l'emoji du gabarit, ou 🖼️) d'un sticker qui ne
 * porte qu'un `templateId`. Il redessine désormais un `cat.<id>` depuis le SVG
 * du catalogue et un `mee.<id>` par le moteur Mee, l'image jointe et l'emoji
 * restant les replis, dans cet ordre.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

/* Une adresse réelle : sur `about:blank`, une `src` relative ne se résout pas
   et happy-dom fait échouer l'image au montage — la cascade de repli
   mesurerait l'environnement, pas le comportement. */
beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
});

const carrier: SceneCarrier = { postId: 'p1', media: [{ id: 'img', src: 'repli.png' }] };

function sceneOf(payload: Record<string, unknown>): CanvasDocument {
  const doc = parseCanvasDocument({
    v: 3,
    scenes: [{ id: 's1', objects: [{ id: 'k1', kind: 'sticker', anchor: { t: 'free', x: 0.5, y: 0.5 }, plane: 'fg', z: 1, transform: { scale: 1, rotation: 0, opacity: 1 }, payload }] }],
  });
  if (doc === null) throw new Error('vecteur invalide');
  return doc;
}

async function mount(node: ReactElement): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => root.render(node));
  return container;
}

const player = (payload: Record<string, unknown>) => (
  <ScenePlayer document={sceneOf(payload)} sceneIndex={0} mode="reader" playing={false} carrier={carrier} preferredLanguages={['fr']} />
);

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

async function until(host: ParentNode, selector: string): Promise<Element | null> {
  for (let attempt = 0; attempt < 50 && host.querySelector(selector) === null; attempt += 1) await settle();
  return host.querySelector(selector);
}

const sticker = (host: ParentNode) => host.querySelector('[data-scene-object="sticker"]');

describe('le lecteur de scène redessine un sticker du catalogue (#22969)', () => {
  test('un `cat.<id>` est peint par son SVG, carré de la taille du sticker, nommé par son emoji', async () => {
    const host = await mount(player({ templateId: 'cat.animes.calin', emoji: '🤗' }));
    const img = sticker(host)?.querySelector<HTMLImageElement>('img[data-scene-sticker="catalogue"]');
    expect(img?.getAttribute('src')).toBe('/stickers/catalogue/svg/animes/calin.svg');
    expect(img?.getAttribute('alt')).toBe('🤗');
    expect(img?.style.width).toBe('1em');
    expect(img?.style.height).toBe('1em');
    expect(sticker(host)?.textContent).not.toContain('🤗');
  });

  test('un SVG qui ne se charge pas cède à l’image jointe, puis à l’emoji', async () => {
    const host = await mount(player({ templateId: 'cat.animes.calin', emoji: '🤗', postMediaId: 'img' }));
    await act(async () => sticker(host)?.querySelector('img[data-scene-sticker="catalogue"]')?.dispatchEvent(new Event('error')));
    const picture = sticker(host)?.querySelector<HTMLImageElement>('img');
    expect(picture?.getAttribute('data-scene-sticker')).toBe('image');
    expect(picture?.getAttribute('src')).toContain('repli.png');
    await act(async () => picture?.dispatchEvent(new Event('error')));
    expect(sticker(host)?.querySelector('img')).toBeNull();
    expect(sticker(host)?.querySelector('[role="img"]')?.textContent).toBe('🤗');
  });

  test('sous « Réduire les animations », le SVG est servi figé, sans animation', async () => {
    const realMatchMedia = window.matchMedia;
    const realFetch = globalThis.fetch;
    window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    globalThis.fetch = (async () => new Response('<svg viewBox="0 0 10 10"><style>.a{animation:k 1s infinite}</style></svg>')) as unknown as typeof fetch;
    try {
      const host = await mount(player({ templateId: 'cat.animes.calin' }));
      const img = await until(host, 'img[data-scene-sticker="catalogue"][src^="data:"]');
      expect(decodeURIComponent(img?.getAttribute('src') ?? '')).toContain('animation:none!important');
    } finally {
      window.matchMedia = realMatchMedia;
      globalThis.fetch = realFetch;
    }
  });

  test('figé, un SVG introuvable cède au repli comme un SVG animé brisé', async () => {
    const realMatchMedia = window.matchMedia;
    const realFetch = globalThis.fetch;
    window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    globalThis.fetch = (async () => new Response('', { status: 404 })) as unknown as typeof fetch;
    try {
      const host = await mount(player({ templateId: 'cat.animes.calin', emoji: '🤗' }));
      const glyph = await until(host, '[data-scene-object="sticker"] [role="img"]');
      expect(glyph?.textContent).toBe('🤗');
      expect(sticker(host)?.querySelector('img')).toBeNull();
    } finally {
      window.matchMedia = realMatchMedia;
      globalThis.fetch = realFetch;
    }
  });
});

describe('le lecteur de scène redessine un sticker Mee (#22969)', () => {
  test('un `mee.<id>` est redessiné par le moteur Mee, animé, et nommé par son titre', async () => {
    const host = await mount(player({ templateId: 'mee.instant-plage', slots: { place: 'Biarritz' }, emoji: '🏝️' }));
    const art = await until(host, '[data-scene-sticker="mee"]');
    expect(art?.getAttribute('role')).toBe('img');
    expect(art?.getAttribute('aria-label')).not.toBe('');
    expect(art?.querySelector('svg')).not.toBeNull();
    expect(art?.innerHTML).toContain('Biarritz');
    /* La chorégraphie voyage dans la balise `<style>` du dessin, que le moteur
       n'écrit que pour un sticker ANIMÉ (`renderMeeSticker`) — happy-dom en
       vide le texte au parsage, sa présence suffit à le prouver. */
    expect(art?.querySelector('svg style')).not.toBeNull();
  });

  test('un Mee que ce binaire ne connaît pas rend l’image jointe', async () => {
    const host = await mount(player({ templateId: 'mee.demain', emoji: '🌅', postMediaId: 'img' }));
    await settle();
    await settle();
    expect(sticker(host)?.querySelector('[data-scene-sticker="mee"]')).toBeNull();
    expect(sticker(host)?.querySelector('img')?.getAttribute('src')).toContain('repli.png');
  });
});
