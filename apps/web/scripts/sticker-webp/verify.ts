/**
 * CE QUE LE WEBP AFFICHE, CONFRONTÉ À CE QUE LE NAVIGATEUR A RENDU (#23144,
 * #23145) — pur. Chaque image rendue depuis le SVG est comparée à l'image que
 * le WebP DÉCODÉ affiche au même instant de sa boucle (`pageAt`), jamais à
 * l'image de même rang : l'encodeur fusionne deux images qui se suivent quand
 * elles se ressemblent, et le rang ne dit plus l'instant.
 *
 * L'écart se mesure comme celui des films (`pixels.ts`) : le plus grand
 * `ratio` et la plus grande masse (`solid`) de toutes les images, chacun jugé
 * contre sa borne, et l'image rendue qui porte la plus grande masse. Une boucle
 * dont la durée a changé est refusée avant tout pixel : le WebP ne jouerait
 * plus au rythme du dessin.
 */
import { pixelGap } from './pixels';

export type TimedFrames = { readonly frames: readonly Uint8Array[]; readonly delays: readonly number[] };

export type TimelineGap =
  | { readonly ok: true; readonly ratio: number; readonly solid: number; readonly frame: number }
  | { readonly ok: false; readonly reason: 'loop'; readonly expected: number; readonly found: number };

const total = (delays: readonly number[]): number => delays.reduce((sum, delay) => sum + delay, 0);

/** L'image qui s'affiche à l'instant `t` de la boucle : du début de son affichage inclus à sa fin exclue. */
export function pageAt(delays: readonly number[], t: number): number {
  let ends = 0;
  for (const [page, delay] of delays.entries()) {
    ends += delay;
    if (t < ends) return page;
  }
  return Math.max(0, delays.length - 1);
}

export function timelineGap(rendered: TimedFrames, decoded: TimedFrames, size: number): TimelineGap {
  const expected = total(rendered.delays);
  const found = total(decoded.delays);
  if (expected !== found) return { ok: false, reason: 'loop', expected, found };
  let ratio = 0;
  let worst = { solid: 0, ratio: 0, frame: 0 };
  let start = 0;
  for (const [frame, image] of rendered.frames.entries()) {
    const shown = decoded.frames[pageAt(decoded.delays, start)];
    start += rendered.delays[frame] ?? 0;
    if (shown === undefined) return { ok: false, reason: 'loop', expected, found };
    const gap = pixelGap(image, shown, size);
    ratio = Math.max(ratio, gap.ratio);
    if (gap.solid > worst.solid || (gap.solid === worst.solid && gap.ratio > worst.ratio)) worst = { ...gap, frame };
  }
  return { ok: true, ratio, solid: worst.solid, frame: worst.frame };
}
