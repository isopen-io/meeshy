import { commentTextScaleFactor, textScaleStepOf, withTextScaleStep } from '@meeshy/shared/types/message-text-scale';

/**
 * **LA TAILLE DU TEXTE D'UN COMMENTAIRE** (#24745) — le palier vit dans
 * `effectFlags` (bits 20 à 22, la loi `message-text-scale` partagée), et un
 * commentaire n'en rend que la MOITIÉ de l'écart (`commentTextScaleFactor`,
 * 0,9 → 1,75). Relatif à la taille du corps (`--text-body`), donc à celle que
 * le lecteur a choisie. Sans palier, aucune taille n'est posée : la classe du
 * corps décide, et un commentaire sans effet ne paie rien.
 */
export function commentTextScaleStyle(effectFlags: number | null | undefined): { readonly fontSize?: string } {
  const factor = commentTextScaleFactor(textScaleStepOf(typeof effectFlags === 'number' ? effectFlags : 0));
  return factor === 1 ? {} : { fontSize: `calc(var(--text-body) * ${factor})` };
}

/** L'aperçu du champ de commentaire pendant le glissé sur Envoyer (#23153) : le facteur DEMI, celui de la rangée. */
export function commentFieldScaleStyle(step: number): { readonly fontSize?: string } {
  const factor = commentTextScaleFactor(step);
  return factor === 1 ? {} : { fontSize: `calc(var(--text-body) * ${factor})` };
}

/** Ce que le palier ajoute à l'envoi d'un commentaire : `effectFlags` sur les bits 20 à 22, rien à la taille du lecteur. */
export function commentScaleFlagsOf(sent: { readonly textScaleStep: number } | undefined): { readonly effectFlags?: number } {
  const step = sent?.textScaleStep ?? 0;
  return step === 0 ? {} : { effectFlags: withTextScaleStep(0, step) };
}
