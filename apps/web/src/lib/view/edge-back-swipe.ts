/**
 * **LE RETOUR PAR LE BORD DE DÉBUT** (#21339) — la loi pure du geste, miroir de
 * `LeadingEdgeBackSwipe` (`apps/ios/Meeshy/Features/Navigation/LeadingEdgeBackSwipe.swift`) :
 * il part d'une lisière de 20 px au bord de DÉBUT (la gauche en LTR, la droite
 * en RTL), l'écran suit le doigt dans le sens de la lecture sans jamais partir
 * vers l'avant, et il ne ferme que si la fin PRÉVUE franchit 75 % de la largeur
 * — un mouvement vif suffit, un retour en arrière avant de lâcher annule.
 */
export type ReadingDirection = 'ltr' | 'rtl';

/** La lisière du système : celle d'iOS. */
export const EDGE_STRIP_PX = 20;
/** Le déplacement sous lequel le geste n'est pas encore décidé. */
export const EDGE_MIN_DISTANCE_PX = 10;
/** La part de la largeur que la fin prévue doit franchir pour fermer. */
export const EDGE_COMPLETION_SHARE = 0.75;
/** L'horizon de la fin prévue : l'élan du doigt prolongé de 200 ms. */
const PREDICTION_MS = 200;

export function startsOnLeadingEdge(params: { readonly x: number; readonly width: number; readonly direction: ReadingDirection }): boolean {
  return params.direction === 'rtl' ? params.x >= params.width - EDGE_STRIP_PX : params.x <= EDGE_STRIP_PX;
}

/** Le déplacement rendu, dans le sens de la LECTURE : jamais négatif. */
export function readingOffset(params: { readonly dx: number; readonly direction: ReadingDirection }): number {
  return Math.max(0, params.direction === 'rtl' ? -params.dx : params.dx);
}

/** `velocityX` en px/ms, signé comme `dx`. */
export function edgeSwipeCompletes(params: {
  readonly dx: number;
  readonly velocityX: number;
  readonly width: number;
  readonly direction: ReadingDirection;
}): boolean {
  const { dx, velocityX, width, direction } = params;
  if (width <= 0 || readingOffset({ dx, direction }) <= 0) return false;
  const predicted = readingOffset({ dx: dx + velocityX * PREDICTION_MS, direction });
  return predicted >= width * EDGE_COMPLETION_SHARE;
}
