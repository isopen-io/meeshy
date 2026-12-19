import { MESSAGE_TEXT_SCALE_MAX_STEP, MESSAGE_TEXT_SCALE_MIN_STEP } from '@meeshy/shared/types/message-text-scale';

/**
 * **LE GESTE D'ENVOYER** (#23153), une loi pure — jumelle de `ComposerSendPress` (iOS, #23151, #23152) et de
 * `MessageTextScale.step(forVerticalTranslation:)` : toute évolution touche les deux.
 *
 * - un toucher envoie, taille inchangée ;
 * - un appui bref (`SEND_SCALE_DELAY_MS`) puis un glissé vertical franc passe en réglage de taille : vers le HAUT
 *   agrandit, vers le BAS réduit, palier par palier, et lâcher envoie à ce palier — revenir au point de départ rend
 *   la taille par défaut ;
 * - glisser loin de côté annule, rien ne part ;
 * - l'appui long immobile n'ouvre rien et envoie comme un toucher (réservé à la programmation, #24574).
 *
 * Avant le délai, un glissé ne règle rien : un toucher qui dérive de quelques pixels ENVOIE (D-259).
 */
export const SEND_SCALE_DELAY_MS = 180;
export const SEND_SCALE_THRESHOLD_PX = 10;
export const SEND_SCALE_CANCEL_PX = 80;
export const SEND_SCALE_STEP_PX = 28;

/** Les deux paliers offerts sans geste, au clavier et au lecteur d'écran : « Envoyer en plus grand / plus petit ». */
export const SEND_BIGGER_STEP = 2;
export const SEND_SMALLER_STEP = -1;

export type SendPress =
  | { readonly phase: 'pressing'; readonly scales: boolean }
  | { readonly phase: 'scaling'; readonly step: number }
  | { readonly phase: 'cancelled' };

export type SendPressMove = { readonly elapsedMs: number; readonly dx: number; readonly dy: number };

/** `step` nul : la taille déjà posée ne change pas. */
export type SendPressOutcome = { readonly kind: 'send'; readonly step: number | null } | { readonly kind: 'none' };

const roundedAwayFromZero = (value: number): number => Math.sign(value) * Math.round(Math.abs(value)) + 0;

/** Le palier que dit un déplacement vertical, en pixels (négatif = vers le haut). */
export function sendScaleStepOf(dy: number): number {
  const step = roundedAwayFromZero(-dy / SEND_SCALE_STEP_PX);
  return Math.min(Math.max(step, MESSAGE_TEXT_SCALE_MIN_STEP), MESSAGE_TEXT_SCALE_MAX_STEP) + 0;
}

export function sendPressStart(input: { readonly scales: boolean }): SendPress {
  return { phase: 'pressing', scales: input.scales };
}

export function sendPressMoved(press: SendPress, move: SendPressMove): SendPress {
  if (press.phase === 'cancelled') return press;
  if (Math.abs(move.dx) > SEND_SCALE_CANCEL_PX) return { phase: 'cancelled' };
  if (press.phase === 'scaling') return { phase: 'scaling', step: sendScaleStepOf(move.dy) };
  const arms = press.scales && move.elapsedMs >= SEND_SCALE_DELAY_MS && Math.abs(move.dy) >= SEND_SCALE_THRESHOLD_PX;
  return arms ? { phase: 'scaling', step: sendScaleStepOf(move.dy) } : press;
}

export function sendPressEnd(press: SendPress): SendPressOutcome {
  if (press.phase === 'cancelled') return { kind: 'none' };
  return { kind: 'send', step: press.phase === 'scaling' ? press.step : null };
}

/** Le palier prévisualisé, `null` hors réglage. */
export function sendPressStep(press: SendPress): number | null {
  return press.phase === 'scaling' ? press.step : null;
}
