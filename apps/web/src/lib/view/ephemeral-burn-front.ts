import { ephemeralBurnFrontDirection, ephemeralBurnWind, type EphemeralBurnSide } from '@meeshy/shared/utils/ephemeral-burn';

/** Le sens où file le front, à l'écran : le feu part du bord d'où vient le vent par défaut. */
export type BurnFront = 'left' | 'right';

/**
 * Le côté de l'ÉCRAN où vit la bulle, au sens de la loi : `mine` à droite. Une
 * interface de droite à gauche l'inverse.
 */
export function burnSideOf(input: { readonly isMine: boolean; readonly rtl: boolean }): EphemeralBurnSide {
  return input.isMine !== input.rtl ? 'mine' : 'theirs';
}

/**
 * Le front du REPLI CSS (sans WebGL2) : la feuille ne lit aucun capteur, le
 * vent est celui que la loi donne au côté de la bulle. Le moteur WebGL2
 * (`ephemeral-burn/`) lit, lui, le vent de l'appareil quand il se sert sans
 * demande d'autorisation.
 */
export function burnFrontOf(input: { readonly isMine: boolean; readonly rtl: boolean }): BurnFront {
  return ephemeralBurnFrontDirection(ephemeralBurnWind(null, burnSideOf(input))) === 1 ? 'right' : 'left';
}
