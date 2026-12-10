/**
 * Normalisation serveur d'un sticker (#7938) — sur de VRAIES images produites
 * par sharp : le reniflage, le ré-encodage et l'animation ne se simulent pas.
 *
 * @jest-environment node
 */
import sharp from 'sharp';
import { STICKER_LIMITS } from '@meeshy/shared/types/sticker-definition';
import { STICKER_WEBP_BOUNDS } from '@meeshy/shared/utils/sticker-webp-format';
import { STICKER_MAX_FRAMES, STICKER_MAX_INPUT_PIXELS, normalizeStickerImage, stickerDecodingWork } from '../stickerImage';
import { gifOfFrames, webpOfFrames } from './animated-sources.fixtures';

const solid = (width: number, height: number, red = 200) =>
  sharp({ create: { width, height, channels: 4, background: { r: red, g: 40, b: 90, alpha: 0.5 } } });

/** Des images DIFFÉRENTES : l'encodeur GIF fusionne deux images identiques. */
async function animatedGif(frames: number, size: number): Promise<Buffer> {
  const images = await Promise.all([...Array(frames)].map((_, i) => solid(size, size, 40 + i * 70).png().toBuffer()));
  return sharp(images, { join: { animated: true } }).gif().toBuffer();
}

describe('normalizeStickerImage', () => {
  it('keeps a small transparent PNG as a PNG, at its own size', async () => {
    const outcome = await normalizeStickerImage(await solid(200, 100).png().toBuffer());

    expect(outcome).toMatchObject({ ok: true, image: { mimeType: 'image/png', width: 200, height: 100, animated: false } });
    if (!outcome.ok) throw new Error('unreachable');
    const meta = await sharp(outcome.image.bytes).metadata();
    expect(meta.hasAlpha).toBe(true);
  });

  it('shrinks a full screenshot into the sticker square', async () => {
    const outcome = await normalizeStickerImage(await solid(2048, 1024).png().toBuffer());

    expect(outcome).toMatchObject({ ok: true, image: { width: STICKER_LIMITS.maxEdge, height: 256 } });
  });

  it('turns a pasted JPEG photo into a WebP sticker', async () => {
    const outcome = await normalizeStickerImage(await solid(640, 480).jpeg().toBuffer());

    expect(outcome).toMatchObject({ ok: true, image: { mimeType: 'image/webp', width: 512, height: 384 } });
  });

  it('keeps every frame of an animated GIF, even when it is resized', async () => {
    const outcome = await normalizeStickerImage(await animatedGif(3, 600));

    expect(outcome).toMatchObject({ ok: true, image: { mimeType: 'image/gif', animated: true, width: 512, height: 512 } });
    if (!outcome.ok) throw new Error('unreachable');
    expect((await sharp(outcome.image.bytes, { animated: true }).metadata()).pages).toBe(3);
  });

  it('refuses bytes that only claim to be an image', async () => {
    expect(await normalizeStickerImage(Buffer.from('%PDF-1.7 not an image'))).toEqual({ ok: false, reason: 'not-an-image' });
    expect(await normalizeStickerImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]))).toEqual({
      ok: false,
      reason: 'not-an-image',
    });
  });

  it('refuses a source heavier than the admitted source weight before decoding it', async () => {
    const huge = Buffer.concat([await solid(8, 8).png().toBuffer(), Buffer.alloc(STICKER_LIMITS.maxSourceBytes)]);

    expect(await normalizeStickerImage(huge)).toEqual({ ok: false, reason: 'too-large' });
  });

  /**
   * Une animation de sticker dure 10 s au plus, chaque image 8 ms au moins (`STICKER_WEBP_BOUNDS`) : elle porte
   * 1 250 images au plus. Au-delà, la porte la refuse sans la décoder (#23144) — lire l'en-tête d'un WebP coûte
   * au décodeur le carré de son nombre d'images, et 12 Mo en portent des centaines de milliers d'un pixel.
   */
  it.each([
    ['GIF', async (frames: number) => gifOfFrames(frames)],
    ['WebP', webpOfFrames],
  ])('keeps a %s of ten seconds of 8 ms frames, and refuses one frame more as too large', async (_format, animation) => {
    const most = STICKER_WEBP_BOUNDS.maxDurationMs / STICKER_WEBP_BOUNDS.minFrameDurationMs;

    expect(await normalizeStickerImage(await animation(most))).toMatchObject({ ok: true, image: { animated: true } });
    expect(await normalizeStickerImage(await animation(most + 1))).toEqual({ ok: false, reason: 'too-large' });
  });

  it('refuses forty thousand frames in the time it takes to count them: the decoder never reads their header', async () => {
    const endless = await webpOfFrames(40_000);

    const started = performance.now();
    const outcome = await normalizeStickerImage(endless);
    const elapsed = performance.now() - started;

    expect({ outcome, underHalfASecond: elapsed < 500 }).toEqual({ outcome: { ok: false, reason: 'too-large' }, underHalfASecond: true });
  }, 60_000);
});

/**
 * Ce que décoder une source coûtera, lu AVANT de la décoder (#23144) : la passerelle somme ces pixels et ces
 * images sur toute une proposition de pack et la refuse avant d'en décoder une seule quand ils dépassent son budget.
 */
describe('stickerDecodingWork', () => {
  it('reads, in the header alone, the pixels and the frames the gate would decode, every frame of an animation included', async () => {
    expect(await stickerDecodingWork(await solid(200, 100).png().toBuffer())).toEqual({ pixels: 200 * 100, frames: 1 });
    expect(await stickerDecodingWork(await animatedGif(3, 600))).toEqual({ pixels: 3 * 600 * 600, frames: 3 });
    expect(await stickerDecodingWork(await webpOfFrames(STICKER_MAX_FRAMES))).toEqual({ pixels: STICKER_MAX_FRAMES, frames: STICKER_MAX_FRAMES });
  });

  it('counts nothing for a source the gate refuses before decoding it', async () => {
    const heavy = Buffer.concat([await solid(8, 8).png().toBuffer(), Buffer.alloc(STICKER_LIMITS.maxSourceBytes)]);
    const side = Math.ceil(Math.sqrt(STICKER_MAX_INPUT_PIXELS)) + 1;
    const beyond = await solid(side, side).png().toBuffer();
    const tooLong = await webpOfFrames(STICKER_MAX_FRAMES + 1);

    expect(await normalizeStickerImage(beyond)).toEqual({ ok: false, reason: 'not-an-image' });
    expect(await Promise.all([Buffer.from('%PDF-1.7 not an image'), heavy, beyond, tooLong].map(stickerDecodingWork))).toEqual(
      Array.from({ length: 4 }, () => ({ pixels: 0, frames: 0 })),
    );
  });
});
