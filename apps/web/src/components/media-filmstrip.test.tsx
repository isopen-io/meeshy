import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { Attachment } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { filmstripScrollOffset } from '@/lib/view/media-stage';

import { MediaFilmstrip } from './media-filmstrip';
import { preloadViewerGestures } from './media-viewer-motion';

const photo = (id: string): Attachment =>
  ({ id, messageId: `m-${id}`, fileName: `${id}.jpg`, originalName: `${id}.jpg`, mimeType: 'image/jpeg', fileSize: 1, fileUrl: `/u/${id}.jpg`, uploadedBy: 'u', createdAt: '2026-09-20T10:00:00.000Z' }) as unknown as Attachment;

const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(photo);
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  await preloadViewerGestures();
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function mount(direction: 'ltr' | 'rtl', currentIndex: number, onSelect: (index: number) => void = () => {}): HTMLElement {
  container = document.createElement('div');
  container.style.direction = direction;
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<MediaFilmstrip items={items} currentIndex={currentIndex} onSelect={onSelect} language="fr" />));
  return container.querySelector<HTMLElement>('[data-filmstrip]')!;
}

describe('La pellicule — sens de lecture (#21530)', () => {
  test('de gauche à droite, la vignette courante est amenée par un décalage positif', () => {
    expect(mount('ltr', 3).scrollLeft).toBe(filmstripScrollOffset(3));
  });

  test('de droite à gauche, le décalage écrit est négatif', () => {
    expect(mount('rtl', 3).scrollLeft).toBe(-filmstripScrollOffset(3));
  });

  test('de droite à gauche, faire défiler choisit la même vignette que de gauche à droite', () => {
    const picked: number[] = [];
    const strip = mount('rtl', 0, (index) => picked.push(index));
    strip.scrollLeft = -filmstripScrollOffset(4);
    act(() => void strip.dispatchEvent(new Event('scroll')));
    expect(picked).toEqual([4]);
  });
});

type Played = { readonly target: Element; readonly keyframes: readonly Keyframe[] };
type Animating = { animate?: (keyframes: Keyframe[], options?: KeyframeAnimationOptions) => Animation };

function recordAnimations(): { readonly played: Played[]; readonly restore: () => void } {
  const played: Played[] = [];
  const proto = HTMLElement.prototype as Animating;
  const own = Object.prototype.hasOwnProperty.call(proto, 'animate');
  const original = proto.animate;
  proto.animate = function recorded(this: Element, keyframes: Keyframe[]) {
    played.push({ target: this, keyframes });
    return { cancel: () => {}, finished: Promise.resolve() } as unknown as Animation;
  };
  return {
    played,
    restore: () => {
      if (own && original !== undefined) proto.animate = original;
      else delete proto.animate;
    },
  };
}

function rerender(currentIndex: number, onSelect: (index: number) => void = () => {}): HTMLElement {
  act(() => root.render(<MediaFilmstrip items={items} currentIndex={currentIndex} onSelect={onSelect} language="fr" />));
  return container.querySelector<HTMLElement>('[data-filmstrip]')!;
}

const glidesOf = (played: readonly Played[]): number => played.filter((entry) => entry.target.hasAttribute('data-filmstrip-reel')).length;

const shiftOf = (keyframes: readonly Keyframe[]): string => String(keyframes[0]?.transform ?? '');

describe('La pellicule se recentre en glissant (#21551, #21631)', () => {
  test('changer de page fait glisser la bande depuis sa position d’avant, en `transform` seul, sans choisir de page au passage', () => {
    const { played, restore } = recordAnimations();
    try {
      const picked: number[] = [];
      mount('ltr', 1, (index) => picked.push(index));
      const strip = rerender(3, (index) => picked.push(index));
      act(() => void strip.dispatchEvent(new Event('scroll')));
      expect(strip.scrollLeft).toBe(filmstripScrollOffset(3));
      const glide = played.find((entry) => entry.target.hasAttribute('data-filmstrip-reel'));
      expect(shiftOf(glide?.keyframes ?? [])).toBe(`translateX(${filmstripScrollOffset(3) - filmstripScrollOffset(1)}px)`);
      expect(glide?.keyframes.every((frame) => Object.keys(frame).every((key) => ['transform', 'offset', 'easing', 'composite'].includes(key)))).toBe(true);
      expect(picked).toEqual([]);
    } finally {
      restore();
    }
  });

  test('de droite à gauche, la bande glisse dans l’autre sens', () => {
    const { played, restore } = recordAnimations();
    try {
      mount('rtl', 1);
      rerender(3);
      const glide = played.find((entry) => entry.target.hasAttribute('data-filmstrip-reel'));
      expect(shiftOf(glide?.keyframes ?? [])).toBe(`translateX(${-(filmstripScrollOffset(3) - filmstripScrollOffset(1))}px)`);
    } finally {
      restore();
    }
  });

  test('une page choisie en faisant défiler la bande ne rejoue pas de glissé : le doigt l’a déjà amenée', () => {
    const { played, restore } = recordAnimations();
    try {
      const picked: number[] = [];
      const strip = mount('ltr', 0, (index) => picked.push(index));
      strip.scrollLeft = filmstripScrollOffset(4);
      act(() => void strip.dispatchEvent(new Event('scroll')));
      rerender(4);
      expect(picked).toEqual([4]);
      expect(glidesOf(played)).toBe(0);
    } finally {
      restore();
    }
  });

  test('des pages plus anciennes arrivent par le début : la pièce regardée ne change pas, rien ne glisse', () => {
    const { played, restore } = recordAnimations();
    try {
      mount('ltr', 1);
      act(() => root.render(<MediaFilmstrip items={[photo('y'), photo('z'), ...items]} currentIndex={3} onSelect={() => {}} language="fr" />));
      expect(glidesOf(played)).toBe(0);
    } finally {
      restore();
    }
  });

  test('sous « Réduire les animations », la bande saute sans glisser', () => {
    const { played, restore } = recordAnimations();
    const originalMatch = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    try {
      mount('ltr', 1);
      const strip = rerender(3);
      expect(strip.scrollLeft).toBe(filmstripScrollOffset(3));
      expect(glidesOf(played)).toBe(0);
    } finally {
      window.matchMedia = originalMatch;
      restore();
    }
  });
});
