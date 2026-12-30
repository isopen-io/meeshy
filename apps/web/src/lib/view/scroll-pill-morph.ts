export type PillSize = { readonly width: number; readonly height: number };

/** La durée du morphisme du verre, celle de la pilule d'appel (`call-pill-motion.ts`, `MORPH_MS`). */
export const PILL_MORPH_MS = 260;

/** En deçà, l'écart est un arrondi de mesure, pas un mouvement. */
const EPSILON_PX = 0.5;

/**
 * LA PASTILLE DE RETOUR EN BAS S'OUVRE EN CAPSULE, ET SE REFERME EN CERCLE (#18324) — la mise en page l'a déjà posée
 * à sa taille finale : elle repart de l'ancienne, vue comme une échelle, sans quitter le coin qu'elle tient (le bas,
 * du côté de la FIN de lecture). `null` : rien à jouer.
 */
export function pillMorphKeyframes(from: PillSize | null, to: PillSize, options: { readonly rtl: boolean; readonly reduced: boolean }): readonly Keyframe[] | null {
  if (options.reduced || from === null || from.width <= 0 || from.height <= 0 || to.width <= 0 || to.height <= 0) return null;
  const dx = to.width - from.width;
  const dy = to.height - from.height;
  if (Math.abs(dx) < EPSILON_PX && Math.abs(dy) < EPSILON_PX) return null;
  const held = `translate(${(options.rtl ? -dx : dx) / 2}px, ${dy / 2}px)`;
  return [{ transform: `${held} scale(${from.width / to.width}, ${from.height / to.height})` }, { transform: 'none' }];
}
