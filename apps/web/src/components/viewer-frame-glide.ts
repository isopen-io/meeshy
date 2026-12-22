import type { Box } from './media-viewer-motion';

/**
 * LE GESTE DU CADRE ET DE LA PELLICULE, À LA DEMANDE (#21663) — ce que la
 * visionneuse ne joue qu'après un geste (le tap qui bascule le plateau, le
 * recentrage de la pellicule) quitte son chunk : `media-viewer-motion.ts` le
 * charge dès l'ouverture, bien avant le premier geste.
 */

/** La hauteur que le média occupe dans une boîte (`object-fit: contain`) ; sans ratio connu, la boîte ne dit rien. */
const fittedHeight = (box: Box, ratio: number | null): number | null => (ratio === null ? null : Math.min(box.height, box.width / ratio));

const mediaRatioOf = (frame: HTMLElement): number | null => {
  const media = frame.querySelector<HTMLElement>('[data-viewer-page]:not([inert]) video, [data-viewer-page]:not([inert]) img');
  const [width, height] = media instanceof HTMLVideoElement ? [media.videoWidth, media.videoHeight] : media instanceof HTMLImageElement ? [media.naturalWidth, media.naturalHeight] : [0, 0];
  return width > 0 && height > 0 ? width / height : null;
};

const milliseconds = (value: string, fallback: number): number => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? (value.trim().endsWith('ms') ? parsed : parsed * 1000) : fallback;
};

/** Le cadre rejoue l'écart de sa boîte d'avant vers l'identité, en `transform` seul. */
export function playStageFlip(frame: HTMLElement, from: Box, to: Box): void {
  const ratio = mediaRatioOf(frame);
  const fittedFrom = fittedHeight(from, ratio);
  const fittedTo = fittedHeight(to, ratio);
  const scale = fittedFrom !== null && fittedTo !== null && fittedTo > 0 ? fittedFrom / fittedTo : 1;
  const shift = from.top + from.height / 2 - (to.top + to.height / 2);
  const tokens = getComputedStyle(frame);
  frame.animate([{ transform: `translateY(${shift}px) scale(${scale})` }, { transform: 'none' }], {
    duration: milliseconds(tokens.getPropertyValue('--motion-reduced-duration'), 160),
    easing: tokens.getPropertyValue('--motion-reduced').trim() || 'ease-out',
  });
}

/** La pellicule rejoue son saut à l'envers, au pas de la page (`--motion-travel`). */
export function playFilmstripGlide(reel: HTMLElement, shift: number): void {
  const tokens = getComputedStyle(reel);
  reel.animate([{ transform: `translateX(${shift}px)` }, { transform: 'translateX(0)' }], {
    duration: milliseconds(tokens.getPropertyValue('--motion-travel-duration'), 560),
    easing: tokens.getPropertyValue('--motion-travel').trim() || 'ease-out',
  });
}
