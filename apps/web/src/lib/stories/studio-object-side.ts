import { placedMediaDesignSize } from '@/lib/canvas/media-size';

import { STUDIO_TEXT_FONT_SIZE, type StudioTextLayer } from './studio-text';

/**
 * **LE PLUS PETIT CÔTÉ D'UN OBJET POSÉ À L'ÉCHELLE 1** (#22967), en pixels de
 * la scène de référence 1080 × 1920 — le dénominateur du plancher de la loi de
 * taille partagée (`@meeshy/shared/utils/scene-object-scale`). Miroir de
 * `SceneObjectUnitSide.designSide(of:)` (MeeshyUI) pour les deux familles que
 * le studio pose.
 *
 * Chaque famille le lit dans le calcul qui la DESSINE, jamais dans une
 * approximation : un plancher mesuré ailleurs que là où l'objet est peint
 * arrêterait la réduction à une taille que l'écran ne montre pas.
 */

/** Un texte mesure sa taille de police — celle que `textLayerPayload` écrit. */
export const STUDIO_TEXT_UNIT_SIDE = STUDIO_TEXT_FONT_SIZE;

/** Le côté d'un sticker (`StorySticker.baseSize`), celui d'un lien posé. */
const STICKER_UNIT_SIDE = 140;

export const studioLayerUnitSide = (layer: StudioTextLayer): number =>
  layer.link === undefined ? (layer.fontSize ?? STUDIO_TEXT_UNIT_SIDE) : STICKER_UNIT_SIDE;

/** Un média mesure le petit côté de `placedMediaDesignSize`, au rapport que
 * l'objet du calque déclare (sans recadrage : le calque n'en porte pas). Un
 * rapport pas encore mesuré vaut 1 — le composer iOS l'estampille ainsi à
 * l'ajout, et le rendu le dessine ainsi. */
export function studioMediaUnitSide(aspectRatio: number | undefined): number {
  const size = placedMediaDesignSize({ aspectRatio: aspectRatio ?? 1 });
  return Math.min(size.width, size.height);
}
