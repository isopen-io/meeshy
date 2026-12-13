import { describe, expect, test } from 'bun:test';

import { STICKER_WEBP_BOUNDS, judgeStickerWebp } from '@meeshy/shared/utils/sticker-webp-format';

import { decodeStickerWebp, encodeStickerWebp, encoderVersions, firstFrameInk, fitLadder, pngPixels, type LadderStep } from './encode';

const SIZE = 32;
type Pixel = readonly [number, number, number, number];

const image = (paint: (x: number, y: number) => Pixel): Uint8Array =>
  Uint8Array.from({ length: SIZE * SIZE * 4 }, (_, at) => paint(Math.floor(at / 4) % SIZE, Math.floor(at / 4 / SIZE))[at % 4] as number);

/** Un carré d'encre sur fond transparent, décalé de `shift` pixels. */
const square = (shift: number): Uint8Array => image((x, y) => (x >= 8 + shift && x < 20 + shift && y >= 8 && y < 20 ? [28, 25, 65, 255] : [0, 0, 0, 0]));
/** Le message d'une promesse rejetée, ou une chaîne vide si elle a tenu. */
const rejection = (pending: Promise<unknown>): Promise<string> =>
  pending.then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
/** Une image que la compression ne peut pas aplatir : chaque pixel a sa teinte. */
const noise = (seed: number): Uint8Array => image((x, y) => [(x * 37 + y * 91 + seed * 13) % 256, (x * 53 + y * 17 + seed * 29) % 256, (x * 11 + y * 73 + seed * 7) % 256, 255]);

describe('encodeStickerWebp — un WebP de sticker, admis par le juge de la décision (#23141, § 3)', () => {
  test('une image seule donne une image fixe, à la taille rendue', async () => {
    const verdict = judgeStickerWebp(await encodeStickerWebp({ frames: [square(0)], delays: [0], size: SIZE, quality: 80 }));
    expect(verdict).toEqual({ ok: true, image: { width: SIZE, height: SIZE, frames: 1, animated: false } });
  });

  test('plusieurs images donnent une animation qui boucle, chaque image avec sa durée', async () => {
    const bytes = await encodeStickerWebp({ frames: [square(0), square(2), square(4)], delays: [100, 120, 80], size: SIZE, quality: 80 });
    expect(judgeStickerWebp(bytes)).toEqual({ ok: true, image: { width: SIZE, height: SIZE, frames: 3, animated: true } });
    const decoded = await decodeStickerWebp(bytes, SIZE);
    expect(decoded.delays).toEqual([100, 120, 80]);
    expect(decoded.frames).toHaveLength(3);
  });

  test('deux images identiques qui se suivent ne font qu’une image, de leurs deux durées', async () => {
    const bytes = await encodeStickerWebp({ frames: [square(0), square(0), square(4)], delays: [100, 100, 80], size: SIZE, quality: 80 });
    const decoded = await decodeStickerWebp(bytes, SIZE);
    expect(decoded.delays).toEqual([200, 80]);
  });

  test('les mêmes images rendent les mêmes octets : rejouer l’encodage ne change rien', async () => {
    const encode = () => encodeStickerWebp({ frames: [square(0), square(3)], delays: [90, 90], size: SIZE, quality: 75 });
    expect(Buffer.from(await encode()).equals(Buffer.from(await encode()))).toBe(true);
  });

  test('une image qui n’a pas la taille annoncée, ou des durées qui ne suivent pas les images, sont refusées', async () => {
    expect(await rejection(encodeStickerWebp({ frames: [new Uint8Array(12)], delays: [0], size: SIZE, quality: 80 }))).toMatch('taille');
    expect(await rejection(encodeStickerWebp({ frames: [square(0), square(1)], delays: [90], size: SIZE, quality: 80 }))).toMatch('durée');
  });

  test('les versions de l’encodeur sont lisibles : elles se gravent dans l’index', () => {
    const versions = encoderVersions();
    expect(Object.keys(versions)).toEqual(['sharp', 'libwebp']);
    expect(versions.sharp).toMatch(/^\d+\.\d+\.\d+/);
    expect(versions.libwebp).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe('firstFrameInk — la part de la toile que la première image couvre', () => {
  test('la transparence est gardée sans perte : la part couverte est celle du dessin', async () => {
    const bytes = await encodeStickerWebp({ frames: [square(0), square(4)], delays: [100, 100], size: SIZE, quality: 50 });
    expect(await firstFrameInk(bytes)).toBe(144 / 1024);
  });

  test('une image vide ne couvre rien', async () => {
    const bytes = await encodeStickerWebp({ frames: [image(() => [0, 0, 0, 0])], delays: [0], size: SIZE, quality: 80 });
    expect(await firstFrameInk(bytes)).toBe(0);
  });
});

describe('pngPixels — une prise de vue du navigateur, en pixels RGBA non prémultipliés', () => {
  /** Deux pixels opaques, un vert à demi transparent et un bleu tout à fait transparent. */
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP4z8DwHwgbGEC0jKTjfwA4HQXyi7JCYQAAAABJRU5ErkJggg==', 'base64');

  test('chaque canal est rendu tel quel, la transparence comprise', async () => {
    expect([...(await pngPixels(PNG, 2))]).toEqual([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 28, 25, 65, 255]);
  });

  test('une prise de vue qui n’a pas la taille de la scène est refusée', async () => {
    expect(await rejection(pngPixels(PNG, 4))).toMatch('taille');
  });
});

describe('fitLadder — la première marche de l’échelle qui tient dans le plafond', () => {
  const ladder: readonly LadderStep[] = [
    { fps: 15, quality: 100 },
    { fps: 12, quality: 10 },
  ];
  const attempt = (step: LadderStep) => encodeStickerWebp({ frames: [noise(step.fps)], delays: [0], size: SIZE, quality: step.quality });

  test('la première marche admise gagne, et l’on sait laquelle', async () => {
    const fitted = await fitLadder(ladder, attempt);
    expect(fitted.ok && fitted.step).toBe(0);
  });

  test('une marche trop lourde cède à la suivante, plus légère', async () => {
    const heavy = (await attempt(ladder[0] as LadderStep)).byteLength;
    const light = (await attempt(ladder[1] as LadderStep)).byteLength;
    expect(light).toBeLessThan(heavy);
    const fitted = await fitLadder(ladder, attempt, { ...STICKER_WEBP_BOUNDS, maxStillBytes: light });
    expect(fitted.ok && fitted.step).toBe(1);
  });

  test('aucune marche ne tient : les refus de la dernière, jamais un fichier trop lourd', async () => {
    const fitted = await fitLadder(ladder, attempt, { ...STICKER_WEBP_BOUNDS, maxStillBytes: 10, maxAnimatedBytes: 10 });
    expect(fitted.ok).toBe(false);
    expect(!fitted.ok && fitted.refusals.map((refusal) => refusal.reason)).toEqual(['too-heavy']);
  });

  test('un refus que la légèreté ne corrige pas arrête l’échelle', async () => {
    const fitted = await fitLadder(ladder, attempt, { ...STICKER_WEBP_BOUNDS, maxSide: 16 });
    expect(!fitted.ok && fitted.refusals.map((refusal) => refusal.reason)).toEqual(['too-large']);
  });
});
