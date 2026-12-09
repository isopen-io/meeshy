import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { StickerVideoWindow as Window } from '@meeshy/shared/utils/sticker-composition';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StickerVideoWindow } from './sticker-video-window';

/**
 * LA FENÊTRE DE 2 À 3 S SUR LA VIDÉO D'UNE RÉPONSE (#22984) : glisser la
 * fenêtre choisit où la partie commence, étirer sa poignée choisit sa durée,
 * le clavier fait de même, et l'aperçu rejoue la partie choisie en boucle.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector(selector) as T;

const mountWindow = async (value: Window, changes: Window[]) => {
  await mounter.mount(<StickerVideoWindow src="blob:v" mediaDuration={12} value={value} onChange={(next) => changes.push(next)} frames={['data:a', 'data:b']} />);
  $('[data-window-strip]').getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 240, bottom: 48, width: 240, height: 48, toJSON: () => ({}) });
};

const pointer = (target: Element, type: string, clientX: number) => {
  act(() => {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, pointerId: 1 }));
  });
};

const key = (target: Element, name: string, shiftKey = false) => {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: name, shiftKey }));
  });
};

describe('la fenêtre de la vidéo', () => {
  test('elle est posée sur la pellicule à la place et à la largeur de la partie', async () => {
    await mountWindow({ start: 3, end: 6 }, []);
    const window = $('[data-window]');
    expect(window.style.insetInlineStart).toBe('25%');
    expect(window.style.width).toBe('25%');
    expect(document.querySelectorAll('[data-window-strip] img')).toHaveLength(2);
    expect(window.getAttribute('aria-valuetext')).toBe('3,0 à 6,0 s');
  });

  test('glisser la fenêtre déplace la partie d’autant de vidéo que le doigt parcourt', async () => {
    const changes: Window[] = [];
    await mountWindow({ start: 0, end: 3 }, changes);
    pointer($('[data-window]'), 'pointerdown', 20);
    pointer($('[data-window-strip]'), 'pointermove', 80);
    pointer($('[data-window-strip]'), 'pointerup', 80);
    pointer($('[data-window-strip]'), 'pointermove', 200);

    expect(changes).toEqual([{ start: 3, end: 6 }]);
  });

  test('étirer la poignée change la durée, sans déplacer la fenêtre', async () => {
    const changes: Window[] = [];
    await mountWindow({ start: 4, end: 7 }, changes);
    pointer($('[data-window-handle]'), 'pointerdown', 140);
    pointer($('[data-window-strip]'), 'pointermove', 120);

    expect(changes).toEqual([{ start: 4, end: 6 }]);
  });

  test('le clavier déplace et étire la fenêtre', async () => {
    const changes: Window[] = [];
    await mountWindow({ start: 4, end: 7 }, changes);
    key($('[data-window]'), 'ArrowRight');
    key($('[data-window]'), 'ArrowLeft', true);
    key($('[data-window-handle]'), 'ArrowLeft');

    expect(changes).toEqual([
      { start: 4.1, end: 7.1 },
      { start: 3, end: 6 },
      { start: 4, end: 6.9 },
    ]);
  });

  test('l’aperçu rejoue la partie choisie : arrivé à sa fin, il revient à son début', async () => {
    await mountWindow({ start: 4, end: 7 }, []);
    const video = $<HTMLVideoElement>('[data-window-preview]');
    expect(video.currentTime).toBe(4);
    act(() => {
      video.currentTime = 7.2;
      video.dispatchEvent(new Event('timeupdate'));
    });
    expect(video.currentTime).toBe(4);
  });
});
