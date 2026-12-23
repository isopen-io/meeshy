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

export type ScrollSample = { readonly at: number; readonly top: number };

/** La fin du geste sur laquelle la vitesse se mesure : le début d'un long glissé ne compte pas. */
const VELOCITY_WINDOW_MS = 100;
/** Sans mouvement depuis ce délai, le doigt s'est arrêté avant de se lever. */
const REST_MS = 50;

/** Les relevés encore utiles à la vitesse, à l'instant `at`. */
export function recentSamples(samples: readonly ScrollSample[], at: number): readonly ScrollSample[] {
  return samples.filter((sample) => at - sample.at <= VELOCITY_WINDOW_MS);
}

/**
 * La vitesse du LÂCHER, en px/s, positive vers les messages anciens (`scrollTop`
 * qui décroît). Elle se lit sur le contenu, qui suit le doigt, et non sur les
 * `touchmove` : un navigateur peut les espacer pendant un défilement natif,
 * alors que `scroll` vient à chaque image.
 */
export function velocityTowardOlder(samples: readonly ScrollSample[], releasedAt: number): number {
  const recent = recentSamples(samples, releasedAt);
  const first = recent[0];
  const last = recent[recent.length - 1];
  if (first === undefined || last === undefined) return 0;
  if (last.at <= first.at || releasedAt - last.at > REST_MS) return 0;
  return ((first.top - last.top) * 1_000) / (last.at - first.at);
}

export type ChromeCollapseInput = {
  readonly keyboardOpenAtGestureStart: boolean;
  readonly keyboardOpen: boolean;
};

export function chromeMayCollapse(input: ChromeCollapseInput): boolean {
  return !input.keyboardOpenAtGestureStart && !input.keyboardOpen;
}
