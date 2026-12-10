/**
 * La borne de 1 250 images est tenue par le DÉCODEUR lui-même (#23144) : le compte structurel de la porte ne
 * sert qu'à refuser avant de lui confier les octets. S'il se trompait, parce qu'une version de libvips lirait
 * un conteneur autrement, la porte refuserait encore, sur le nombre d'images que le décodeur annonce, avant de
 * rien ré-encoder, et la mesure d'une proposition n'en compterait rien.
 *
 * @jest-environment node
 */
import { STICKER_MAX_FRAMES, normalizeStickerImage, stickerDecodingWork, type StickerImageOutcome } from '../stickerImage';
import { gifOfFrames, webpOfFrames } from './animated-sources.fixtures';

/** Le verdict de la porte, sans les octets d'une image gardée. */
const verdict = (outcome: StickerImageOutcome) => (outcome.ok ? { ok: true, animated: outcome.image.animated } : outcome);

jest.mock('../stickerFrames', () => ({ stickerFrameCount: () => 1 }));

describe('the sticker gate, when its structural count misses frames', () => {
  it.each([
    ['GIF', async (frames: number) => gifOfFrames(frames)],
    ['WebP', webpOfFrames],
  ])('still refuses a %s of one frame more than ten seconds, on the decoder’s own count, and measures nothing for it', async (_format, animation) => {
    const tooLong = await animation(STICKER_MAX_FRAMES + 1);

    expect(verdict(await normalizeStickerImage(tooLong))).toEqual({ ok: false, reason: 'too-large' });
    expect(await stickerDecodingWork(tooLong)).toEqual({ pixels: 0, frames: 0 });
  });

  it.each([
    ['GIF', async (frames: number) => gifOfFrames(frames)],
    ['WebP', webpOfFrames],
  ])('keeps a %s of exactly ten seconds of 8 ms frames', async (_format, animation) => {
    expect(verdict(await normalizeStickerImage(await animation(STICKER_MAX_FRAMES)))).toEqual({ ok: true, animated: true });
  });
});
