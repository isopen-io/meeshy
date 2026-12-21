import { describe, expect, test } from 'bun:test';

import { STICKER_LIMITS } from '@meeshy/shared/types/sticker-definition';

import { downscaleRgba, encodeStickerGif, thinFrames, type StickerRgbaFrame } from './sticker-gif';

/**
 * UN STICKER ANIMÉ SOUS 2 MO (#22983) — 3 s à 10 images par seconde sur
 * 512 px tiennent sous la borne de la passerelle, transparence comprise.
 */

const SIDE = 512;
/**
 * Jusqu'à quatre encodages complets à la suite : 4,8 s mesurés sur la CI
 * (run 48165081652), au ras des 5 s par défaut de `bun test`. Le budget
 * déclaré vaut quatre fois la mesure (#23062).
 */
const RICH_VIDEO_BUDGET_MS = 20_000;
const noop = () => Promise.resolve();

const frame = (paint: (x: number, y: number, f: number) => readonly [number, number, number, number], f: number, side = SIDE): StickerRgbaFrame => {
  const rgba = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) rgba.set(paint(x, y, f), (y * side + x) * 4);
  }
  return { rgba, delayMs: 100 };
};

const disc = (x: number, y: number, f: number): readonly [number, number, number, number] =>
  (x - 256) ** 2 + (y - 256 - f * 4) ** 2 < 180 ** 2 ? [240, 80 + f * 4, 120, 255] : [0, 0, 0, 0];

const grain = (x: number, y: number, f: number): readonly [number, number, number, number] => {
  const n = (x * 73856093) ^ (y * 19349663) ^ (f * 83492791);
  return [n & 255, (n >> 8) & 255, (n >> 16) & 255, 255];
};

describe('le poids d’un sticker animé', () => {
  test('un sticker détouré de 3 s garde sa pleine taille et toutes ses images quand il tient', async () => {
    const frames = Array.from({ length: 30 }, (_, f) => frame(disc, f));
    const gif = await encodeStickerGif(frames, SIDE, { pause: noop });
    expect(gif?.side).toBe(SIDE);
    expect(gif?.frames).toBe(30);
    expect(gif?.bytes.length).toBeLessThanOrEqual(STICKER_LIMITS.maxBytes);
  });

  test('une vidéo trop riche perd des images puis de la taille, jusqu’à passer sous 2 Mo', async () => {
    const frames = Array.from({ length: 30 }, (_, f) => frame(grain, f));
    const gif = await encodeStickerGif(frames, SIDE, { pause: noop });
    expect(gif).not.toBeNull();
    expect(gif?.bytes.length).toBeLessThanOrEqual(STICKER_LIMITS.maxBytes);
    expect((gif?.side ?? SIDE) < SIDE || (gif?.frames ?? 30) < 30).toBe(true);
  }, RICH_VIDEO_BUDGET_MS);

  test('si rien ne tient, rien n’est rendu', async () => {
    expect(await encodeStickerGif([frame(grain, 0, 64)], 64, { maxBytes: 10, pause: noop })).toBeNull();
    expect(await encodeStickerGif([], SIDE)).toBeNull();
  });
});

describe('les outils du poids', () => {
  test('une image sur deux garde la durée totale', () => {
    const frames = Array.from({ length: 5 }, () => ({ rgba: new Uint8ClampedArray(4), delayMs: 100 }));
    const thinned = thinFrames(frames, 2);
    expect(thinned.map((f) => f.delayMs)).toEqual([200, 200, 100]);
  });

  test('réduire garde un pixel transparent transparent, et ne teinte pas le bord d’un pixel opaque', () => {
    const rgba = Uint8ClampedArray.from([255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect([...downscaleRgba(rgba, 2, 1)]).toEqual([255, 0, 0, 64]);
  });
});
