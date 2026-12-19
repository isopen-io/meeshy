import { textScaleFactor, textScaleStepOf } from '@meeshy/shared/types/message-text-scale';

/**
 * **LA TAILLE DU TEXTE D'UN MESSAGE** (#23153, jumelle de `BubbleContentBuilder` iOS, #23152) — le palier choisi à
 * l'envoi vit dans `effectFlags` (bits 20 à 22, la loi `message-text-scale` partagée) et la bulle en rend le facteur
 * PLEIN (×0,8 → ×2,5). Relatif à la taille du corps de bulle (`--text-bubble`), donc à celle que le lecteur a choisie.
 * Sans palier, aucune taille n'est posée. Le palier n'est pas un effet : il n'arme aucun plan d'effet. Le commentaire
 * en rend la moitié de l'écart (`comment-text-scale.ts`).
 */
export function messageTextScaleStyle(effectFlags: number | null | undefined): { readonly fontSize?: string } {
  const factor = textScaleFactor(textScaleStepOf(typeof effectFlags === 'number' ? effectFlags : 0));
  return factor === 1 ? {} : { fontSize: `calc(var(--text-bubble) * ${factor})` };
}
