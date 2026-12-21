/**
 * La taille du texte envoyé (#23152) — miroir de `MessageTextScale`
 * (`packages/MeeshySDK/Sources/MeeshyCore/Models/MessageEffects.swift`) : toute
 * évolution touche les deux, et le miroir Kotlin.
 *
 * Un PALIER de −2 à +4, jamais un flottant libre : il se rend pareil sur les
 * trois plateformes et reste RELATIF à la taille de texte du lecteur. Il loge
 * sur trois bits libres de l'axe persistant de `effectFlags` (20 à 22), que la
 * passerelle persiste et sert déjà sur tous ses chemins ; un ancien client les
 * ignore. Code 0 = défaut, 1 à 6 = les paliers non nuls, 7 réservé (lu comme le
 * défaut). Le palier n'est pas un effet : il n'arme aucun plan d'effet.
 */
export const MESSAGE_TEXT_SCALE_SHIFT = 20;
export const MESSAGE_TEXT_SCALE_MASK = 0b111 << MESSAGE_TEXT_SCALE_SHIFT;
export const MESSAGE_TEXT_SCALE_MIN_STEP = -2;
export const MESSAGE_TEXT_SCALE_MAX_STEP = 4;
export const MESSAGE_TEXT_SCALE_STEPS = [-2, -1, 0, 1, 2, 3, 4] as const;

const NON_DEFAULT_STEPS = [-2, -1, 1, 2, 3, 4] as const;
const FACTORS: Readonly<Record<number, number>> = { [-2]: 0.8, [-1]: 0.9, 0: 1, 1: 1.25, 2: 1.5, 3: 2, 4: 2.5 };

const clamp = (step: number): number =>
  Math.min(Math.max(Math.round(step), MESSAGE_TEXT_SCALE_MIN_STEP), MESSAGE_TEXT_SCALE_MAX_STEP);

export function textScaleStepOf(effectFlags: number): number {
  const code = (effectFlags & MESSAGE_TEXT_SCALE_MASK) >>> MESSAGE_TEXT_SCALE_SHIFT;
  return NON_DEFAULT_STEPS[code - 1] ?? 0;
}

export function withTextScaleStep(effectFlags: number, step: number): number {
  const index = NON_DEFAULT_STEPS.indexOf(clamp(step) as (typeof NON_DEFAULT_STEPS)[number]);
  const code = index === -1 ? 0 : index + 1;
  return (effectFlags & ~MESSAGE_TEXT_SCALE_MASK) | (code << MESSAGE_TEXT_SCALE_SHIFT);
}

export function textScaleFactor(step: number): number {
  return FACTORS[clamp(step)] ?? 1;
}

/**
 * La taille du texte d'un COMMENTAIRE (#24745, directive porteur du
 * 2026-12-19) : le même palier que le message, mais la MOITIÉ de son écart à
 * la taille de base — `1 + (facteur − 1) / 2`, de 0,9 à 1,75. Un commentaire
 * se lit dans une ligne serrée, sous une publication : il peut crier, pas
 * déborder. Miroirs Swift (`MessageTextScale`) et Kotlin : toute évolution
 * touche les trois. L'arrondi au millième efface le bruit du flottant, pour
 * que les trois plateformes rendent la même valeur exacte.
 */
export function commentTextScaleFactor(step: number): number {
  return Math.round((1 + (textScaleFactor(step) - 1) / 2) * 1000) / 1000;
}
