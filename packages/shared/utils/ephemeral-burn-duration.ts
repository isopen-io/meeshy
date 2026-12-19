/**
 * LA DURÉE DE LA COMBUSTION (#17938, #17941) — la seule part de la loi
 * (`ephemeral-burn.ts`, qui la réexporte) que l'hôte qui RETIRE la ligne doit
 * lire. Elle vit seule pour que ce lecteur-là (le socle du web, dès la
 * première peinture) n'embarque pas le vent, le front et les trois temps, que
 * seul le moteur de la combustion lit.
 */

/** La combustion complète — assez longue pour être lue, assez courte pour ne pas retenir le fil. */
export const EPHEMERAL_BURN_FULL_MS = 1200;

/** Le fondu servi sous « Réduire les animations » : le mouvement part, l'annonce reste. */
export const EPHEMERAL_BURN_FADE_MS = 250;

export function ephemeralBurnDurationMs(reduceMotion: boolean): number {
  return reduceMotion ? EPHEMERAL_BURN_FADE_MS : EPHEMERAL_BURN_FULL_MS;
}
