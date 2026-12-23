/**
 * LE CLAVIER NE PART QUE SUR UN LANCÉ FORT VERS LE BAS (#26167, directive
 * porteur 2026-12-23, qui remplace celle du 2026-09-26) — « le scroll vers le
 * bas ne cache pas le clavier par défaut ; il se cache UNIQUEMENT avec une
 * forte accélération ».
 *
 * Deux lois pures, MIROIR de `KeyboardFirstScroll.swift` (iOS) et de
 * `KeyboardFirstScroll.kt` (Android) :
 *
 * - `dismissesKeyboard` — clavier ouvert et doigt lâché vers les messages
 *   ANCIENS à `STRONG_FLICK` ou plus ⇒ le clavier se ferme. Lent, normal ou
 *   vers les récents, il reste.
 * - `chromeMayCollapse` — un geste COMMENCÉ clavier ouvert ne replie RIEN
 *   d'autre (en-tête, composeur), même une fois le clavier parti.
 */

/** Pixels CSS par seconde au lâcher. Le même sur les trois clients. */
export const STRONG_FLICK = 2_500;

export type KeyboardDismissInput = {
  readonly keyboardOpen: boolean;
  readonly velocityTowardOlder: number;
};

export function dismissesKeyboard(input: KeyboardDismissInput): boolean {
  return input.keyboardOpen && input.velocityTowardOlder >= STRONG_FLICK;
}

/** Une position du doigt : `at` est l'horodatage de l'événement, `y` descend avec lui. */
export type FingerSample = { readonly at: number; readonly y: number };

/** La fin du geste sur laquelle la vitesse se mesure : le début d'un long glissé ne compte pas. */
const VELOCITY_SPAN_MS = 60;

/** La trace utile : le dernier relevé vieux d'au moins `VELOCITY_SPAN_MS`, et ceux qui le suivent. */
export function withFingerSample(samples: readonly FingerSample[], sample: FingerSample): readonly FingerSample[] {
  const reference = samples.findLastIndex(({ at }) => sample.at - at >= VELOCITY_SPAN_MS);
  return [...samples.slice(Math.max(reference, 0)), sample];
}

/**
 * La vitesse du doigt à la fin de la trace, en px/s, positive vers les messages
 * anciens (le doigt descend). Elle se lit sur l'horodatage des événements, posé
 * par le système quand le doigt bouge : sur un téléphone lent, la page les
 * traite en retard et `scroll` ne vient plus qu'à chaque image longue, mais la
 * vitesse reste celle du geste. Un doigt arrêté avant de se lever a parcouru
 * zéro pixel depuis la référence, donc sa vitesse est nulle.
 */
export function velocityTowardOlder(samples: readonly FingerSample[]): number {
  const last = samples[samples.length - 1];
  if (last === undefined) return 0;
  const reference = samples.findLast(({ at }) => last.at - at >= VELOCITY_SPAN_MS) ?? samples[0];
  if (reference === undefined || last.at <= reference.at) return 0;
  return ((last.y - reference.y) * 1_000) / (last.at - reference.at);
}

export type ChromeCollapseInput = {
  readonly keyboardOpenAtGestureStart: boolean;
  readonly keyboardOpen: boolean;
};

export function chromeMayCollapse(input: ChromeCollapseInput): boolean {
  return !input.keyboardOpenAtGestureStart && !input.keyboardOpen;
}
