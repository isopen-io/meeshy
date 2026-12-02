import {
  EPHEMERAL_BURN_IGNITION_END,
  EPHEMERAL_BURN_SPREAD_END,
  ephemeralBurnRawWind,
} from '@meeshy/shared/utils/ephemeral-burn';

/**
 * LA COURBE DU FEU, CÔTÉ WEB (#17941) — ce que le fragment WebGL2 (`shader.ts`)
 * calcule par pixel, écrit ici en TypeScript pour être TÉMOIGNÉ : le GPU ne se
 * teste pas sous `bun test`, sa référence si. Le fragment lit les MÊMES
 * constantes, injectées dans sa source.
 *
 * Le front se mesure le long de l'axe du feu, en unités de bulle : 0 au bord
 * d'allumage, 1 au bord opposé. Il part un peu AVANT la bulle (rien n'est
 * brûlé à `progress = 0`) et finit un peu APRÈS (tout l'est à la fin de la
 * propagation), la marge couvrant le bruit qui découpe les lettres.
 */

export const BURN_FRONT_START = -0.08;
export const BURN_FRONT_IGNITED = 0.06;
export const BURN_FRONT_END = 1.08;
/** L'amplitude du bruit qui découpe le front à l'échelle d'une lettre. */
export const BURN_EDGE_NOISE = 0.12;

const unit = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

export function burnFrontAt(progress: number): number {
  const p = unit(progress);
  if (p < EPHEMERAL_BURN_IGNITION_END) return BURN_FRONT_START + (BURN_FRONT_IGNITED - BURN_FRONT_START) * (p / EPHEMERAL_BURN_IGNITION_END);
  if (p < EPHEMERAL_BURN_SPREAD_END) {
    const t = (p - EPHEMERAL_BURN_IGNITION_END) / (EPHEMERAL_BURN_SPREAD_END - EPHEMERAL_BURN_IGNITION_END);
    return BURN_FRONT_IGNITED + (BURN_FRONT_END - BURN_FRONT_IGNITED) * t;
  }
  return BURN_FRONT_END;
}

/**
 * La matière qui reste en un point : 1 intacte, 0 consumée. `along` est la
 * position le long de l'axe du feu, `noise` le bruit du fragment (0..1).
 */
export function burnAlpha(input: { readonly along: number; readonly noise: number; readonly progress: number }): number {
  const edge = input.along + (unit(input.noise) - 0.5) * BURN_EDGE_NOISE;
  const burned = burnFrontAt(input.progress) > edge;
  const ashes = 1 - unit((unit(input.progress) - EPHEMERAL_BURN_SPREAD_END) / (1 - EPHEMERAL_BURN_SPREAD_END));
  return burned ? 0 : ashes;
}

/**
 * `deviceorientation` → vent brut de la loi partagée. `gamma` est le roulis en
 * degrés (−90..90, positif quand le bord droit descend) ; la loi le veut en
 * tours. L'accélération latérale n'est pas lue : la lire demanderait
 * `devicemotion`, que Safari soumet à la même autorisation.
 */
export function burnWindFromOrientation(event: { readonly gamma: number | null }): number | null {
  const gamma = event.gamma;
  return ephemeralBurnRawWind({ rollTurns: gamma === null || !Number.isFinite(gamma) ? null : gamma / 360, lateralG: null });
}
