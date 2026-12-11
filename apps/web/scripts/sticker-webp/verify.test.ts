import { describe, expect, test } from 'bun:test';

import { pageAt, timelineGap } from './verify';

const SIZE = 4;
type Pixel = readonly [number, number, number, number];
const flat = (pixel: Pixel): Uint8Array => Uint8Array.from({ length: SIZE * SIZE * 4 }, (_, at) => pixel[at % 4] as number);
const INK = flat([28, 25, 65, 255]);
const PAPER = flat([255, 255, 255, 255]);
const NOTHING = flat([0, 0, 0, 0]);
/** De l'encre là où `inked` le dit, rien ailleurs. */
const painted = (inked: (x: number, y: number) => boolean): Uint8Array =>
  Uint8Array.from({ length: SIZE * SIZE * 4 }, (_, at) => (inked(Math.floor(at / 4) % SIZE, Math.floor(at / 4 / SIZE)) ? (INK[at % 4] as number) : 0));

describe('pageAt — l’image d’une animation qui s’affiche à un instant de sa boucle', () => {
  test('chaque image couvre sa durée, du début inclus à la fin exclue', () => {
    expect(pageAt([100, 200, 50], 0)).toBe(0);
    expect(pageAt([100, 200, 50], 99)).toBe(0);
    expect(pageAt([100, 200, 50], 100)).toBe(1);
    expect(pageAt([100, 200, 50], 299)).toBe(1);
    expect(pageAt([100, 200, 50], 300)).toBe(2);
  });

  test('une image fixe s’affiche toujours', () => {
    expect(pageAt([0], 0)).toBe(0);
    expect(pageAt([0], 5000)).toBe(0);
  });
});

describe('timelineGap — chaque image rendue confrontée à ce que le WebP affiche au même instant', () => {
  test('des images fusionnées par l’encodeur se retrouvent par leur instant, pas par leur rang', () => {
    const rendered = { frames: [INK, INK, PAPER], delays: [100, 100, 80] };
    const decoded = { frames: [INK, PAPER], delays: [200, 80] };
    expect(timelineGap(rendered, decoded, SIZE)).toEqual({ ok: true, ratio: 0, solid: 0, frame: 0 });
  });

  test('l’écart le plus grand est rendu, avec l’image rendue qui le porte', () => {
    const rendered = { frames: [INK, PAPER, INK], delays: [100, 100, 100] };
    const decoded = { frames: [INK, NOTHING, INK], delays: [100, 100, 100] };
    expect(timelineGap(rendered, decoded, SIZE)).toEqual({ ok: true, ratio: 1, solid: 4 / 16, frame: 1 });
  });

  test('le plus grand écart et la plus grande masse se mesurent chacun sur toutes les images', () => {
    const checkerboard = painted((x, y) => (x + y) % 2 === 0);
    const plus = painted((x, y) => (x === 1 && y <= 2) || (y === 1 && x <= 2));
    const rendered = { frames: [NOTHING, NOTHING], delays: [100, 100] };
    const decoded = { frames: [checkerboard, plus], delays: [100, 100] };
    expect(timelineGap(rendered, decoded, SIZE)).toEqual({ ok: true, ratio: 8 / 16, solid: 1 / 16, frame: 1 });
  });

  test('une image fixe se compare à l’image fixe', () => {
    expect(timelineGap({ frames: [INK], delays: [0] }, { frames: [INK], delays: [0] }, SIZE)).toEqual({ ok: true, ratio: 0, solid: 0, frame: 0 });
  });

  test('une boucle dont la durée a changé est refusée : le WebP ne joue plus au rythme du dessin', () => {
    expect(timelineGap({ frames: [INK, PAPER], delays: [100, 100] }, { frames: [INK, PAPER], delays: [100, 120] }, SIZE)).toEqual({ ok: false, reason: 'loop', expected: 200, found: 220 });
    expect(timelineGap({ frames: [INK, PAPER], delays: [100, 100] }, { frames: [INK], delays: [0] }, SIZE)).toEqual({ ok: false, reason: 'loop', expected: 200, found: 0 });
  });
});
