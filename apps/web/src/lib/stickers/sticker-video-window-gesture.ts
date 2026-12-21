import { STICKER_VIDEO_WINDOW, stickerVideoWindow, type StickerVideoWindow } from '@meeshy/shared/utils/sticker-composition';

/**
 * **LA FENÊTRE DE 2 À 3 S POSÉE SUR LA VIDÉO D'UNE RÉPONSE** (#22984) — ce que
 * le doigt et le clavier font de la fenêtre, en secondes de la vidéo. Les
 * bornes (2 à 3 s, jamais hors de la vidéo) sont celles de la loi partagée
 * `stickerVideoWindow` : ce module ne fait que traduire un geste en demande.
 *
 * `dxFraction` est CUMULÉ depuis le début du geste, en fraction de la largeur
 * de la pellicule, et se compose contre la fenêtre de DÉPART (`origin`).
 */

export type StickerWindowHandle = 'start' | 'length';

const KEY_STEP = 0.1;
const KEY_STEP_LARGE = 1;

const lengthOf = (window: StickerVideoWindow): number => window.end - window.start;

export function initialWindow(mediaDuration: number): StickerVideoWindow {
  return stickerVideoWindow({ start: 0, length: STICKER_VIDEO_WINDOW.maxSeconds, mediaDuration });
}

export function draggedWindow(input: { readonly origin: StickerVideoWindow; readonly dxFraction: number; readonly mediaDuration: number }): StickerVideoWindow {
  return stickerVideoWindow({ start: input.origin.start + input.dxFraction * input.mediaDuration, length: lengthOf(input.origin), mediaDuration: input.mediaDuration });
}

export function resizedWindow(input: { readonly origin: StickerVideoWindow; readonly dxFraction: number; readonly mediaDuration: number }): StickerVideoWindow {
  const length = Math.min(STICKER_VIDEO_WINDOW.maxSeconds, Math.max(STICKER_VIDEO_WINDOW.minSeconds, lengthOf(input.origin) + input.dxFraction * input.mediaDuration));
  return stickerVideoWindow({ start: Math.min(input.origin.start, input.mediaDuration - length), length, mediaDuration: input.mediaDuration });
}

export function keyedWindow(input: {
  readonly window: StickerVideoWindow;
  readonly key: string;
  readonly shift: boolean;
  readonly handle: StickerWindowHandle;
  readonly mediaDuration: number;
}): StickerVideoWindow | null {
  const step = input.shift ? KEY_STEP_LARGE : KEY_STEP;
  const seconds = input.key === 'ArrowRight' || input.key === 'ArrowUp' ? step : input.key === 'ArrowLeft' || input.key === 'ArrowDown' ? -step : null;
  const extreme = input.key === 'End' ? 2 : input.key === 'Home' ? -2 : null;
  const dxFraction = seconds !== null && input.mediaDuration > 0 ? seconds / input.mediaDuration : extreme;
  if (dxFraction === null) return null;
  const gesture = { origin: input.window, dxFraction, mediaDuration: input.mediaDuration };
  return input.handle === 'start' ? draggedWindow(gesture) : resizedWindow(gesture);
}
