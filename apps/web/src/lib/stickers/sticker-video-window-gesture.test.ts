import { describe, expect, test } from 'bun:test';

import { draggedWindow, initialWindow, keyedWindow, resizedWindow } from './sticker-video-window-gesture';

/** La fenêtre de 2 à 3 s posée sur la vidéo d'une réponse (#22984) : le doigt et le clavier la déplacent et l'étirent, jamais hors de la vidéo ni hors de ses bornes. */

describe('la fenêtre de la vidéo', () => {
  test('elle s’ouvre sur les trois premières secondes, ou sur toute une vidéo courte', () => {
    expect(initialWindow(12)).toEqual({ start: 0, end: 3 });
    expect(initialWindow(1.5)).toEqual({ start: 0, end: 1.5 });
  });

  test('glisser la déplace d’autant de la vidéo que le doigt parcourt de la pellicule', () => {
    expect(draggedWindow({ origin: { start: 0, end: 3 }, dxFraction: 0.25, mediaDuration: 12 })).toEqual({ start: 3, end: 6 });
  });

  test('elle s’arrête aux bords de la vidéo', () => {
    expect(draggedWindow({ origin: { start: 2, end: 5 }, dxFraction: -1, mediaDuration: 12 })).toEqual({ start: 0, end: 3 });
    expect(draggedWindow({ origin: { start: 2, end: 5 }, dxFraction: 1, mediaDuration: 12 })).toEqual({ start: 9, end: 12 });
  });

  test('étirer change sa durée entre 2 et 3 s, le départ restant en place', () => {
    expect(resizedWindow({ origin: { start: 4, end: 7 }, dxFraction: -0.05, mediaDuration: 12 })).toEqual({ start: 4, end: 6.4 });
    expect(resizedWindow({ origin: { start: 4, end: 7 }, dxFraction: -1, mediaDuration: 12 })).toEqual({ start: 4, end: 6 });
    expect(resizedWindow({ origin: { start: 4, end: 6 }, dxFraction: 1, mediaDuration: 12 })).toEqual({ start: 4, end: 7 });
  });

  test('étirée au bout de la vidéo, elle recule plutôt que de déborder', () => {
    expect(resizedWindow({ origin: { start: 10, end: 12 }, dxFraction: 1, mediaDuration: 12 })).toEqual({ start: 9, end: 12 });
  });

  test('le clavier fait ce que fait le doigt : flèches, Maj, Début et Fin', () => {
    const window = { start: 4, end: 7 };
    expect(keyedWindow({ window, key: 'ArrowRight', shift: false, handle: 'start', mediaDuration: 12 })).toEqual({ start: 4.1, end: 7.1 });
    expect(keyedWindow({ window, key: 'ArrowLeft', shift: true, handle: 'start', mediaDuration: 12 })).toEqual({ start: 3, end: 6 });
    expect(keyedWindow({ window, key: 'Home', shift: false, handle: 'start', mediaDuration: 12 })).toEqual({ start: 0, end: 3 });
    expect(keyedWindow({ window, key: 'End', shift: false, handle: 'start', mediaDuration: 12 })).toEqual({ start: 9, end: 12 });
    expect(keyedWindow({ window, key: 'ArrowLeft', shift: false, handle: 'length', mediaDuration: 12 })).toEqual({ start: 4, end: 6.9 });
    expect(keyedWindow({ window, key: 'Home', shift: false, handle: 'length', mediaDuration: 12 })).toEqual({ start: 4, end: 6 });
    expect(keyedWindow({ window, key: 'Enter', shift: false, handle: 'start', mediaDuration: 12 })).toBeNull();
  });
});
