import { STICKER_LIMITS } from '@meeshy/shared/types/sticker-definition';

import { encodeGif, quantize, type GifFrame } from '@/lib/export/gif-encoder';

/**
 * **UN STICKER ANIMÉ SOUS 2 MO** (#22983) — un sticker construit sur
 * l'appareil (#22985) part en GIF transparent, le seul format animé que le
 * web sait écrire et que la passerelle garde animé. Le poids est la seule
 * contrainte : on essaie d'abord la pleine taille et toutes les images, puis
 * une image sur deux, puis plus petit, jusqu'à passer sous
 * `STICKER_LIMITS.maxBytes`. Le dernier essai qui tient gagne ; si aucun ne
 * tient, rien n'est rendu plutôt qu'un fichier que la passerelle refuserait.
 */

export type StickerRgbaFrame = { readonly rgba: Uint8ClampedArray; readonly delayMs: number };

export type StickerGif = { readonly bytes: Uint8Array<ArrayBuffer>; readonly side: number; readonly frames: number };

type Attempt = { readonly every: number; readonly scale: number };

const ATTEMPTS: readonly Attempt[] = [
  { every: 1, scale: 1 },
  { every: 2, scale: 1 },
  { every: 2, scale: 0.75 },
  { every: 3, scale: 0.5 },
];

/** Une image sur `every`, chacune gardant la durée des images qu'elle remplace. */
export function thinFrames(frames: readonly StickerRgbaFrame[], every: number): readonly StickerRgbaFrame[] {
  if (every <= 1) return frames;
  return frames.flatMap((frame, index) => {
    if (index % every !== 0) return [];
    const covered = frames.slice(index, index + every).reduce((total, next) => total + next.delayMs, 0);
    return [{ rgba: frame.rgba, delayMs: covered }];
  });
}

/** Réduit une image carrée RVBA par moyenne de boîte ; l'alpha pondère la couleur. */
export function downscaleRgba(rgba: Uint8ClampedArray, side: number, target: number): Uint8ClampedArray {
  if (target >= side) return rgba;
  const out = new Uint8ClampedArray(target * target * 4);
  const ratio = side / target;
  for (let y = 0; y < target; y += 1) {
    for (let x = 0; x < target; x += 1) {
      const x0 = Math.floor(x * ratio);
      const y0 = Math.floor(y * ratio);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * ratio));
      const y1 = Math.max(y0 + 1, Math.floor((y + 1) * ratio));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const p = (sy * side + sx) * 4;
          const alpha = rgba[p + 3] ?? 0;
          r += (rgba[p] ?? 0) * alpha;
          g += (rgba[p + 1] ?? 0) * alpha;
          b += (rgba[p + 2] ?? 0) * alpha;
          a += alpha;
        }
      }
      const count = (x1 - x0) * (y1 - y0);
      const o = (y * target + x) * 4;
      out[o] = a === 0 ? 0 : r / a;
      out[o + 1] = a === 0 ? 0 : g / a;
      out[o + 2] = a === 0 ? 0 : b / a;
      out[o + 3] = a / count;
    }
  }
  return out;
}

export async function encodeStickerGif(
  frames: readonly StickerRgbaFrame[],
  side: number,
  { maxBytes = STICKER_LIMITS.maxBytes, pause }: { readonly maxBytes?: number; readonly pause?: () => Promise<void> } = {},
): Promise<StickerGif | null> {
  if (frames.length === 0 || side <= 0) return null;
  for (const attempt of ATTEMPTS) {
    const target = Math.max(1, Math.round(side * attempt.scale));
    const kept = thinFrames(frames, attempt.every);
    const gifFrames: GifFrame[] = kept.map((frame) => ({ indices: quantize(downscaleRgba(frame.rgba, side, target), target, target, { transparent: true }), delayMs: frame.delayMs }));
    const bytes = await encodeGif(target, target, gifFrames, { transparent: true, ...(pause === undefined ? {} : { pause }) });
    if (bytes.length <= maxBytes) return { bytes, side: target, frames: kept.length };
  }
  return null;
}
