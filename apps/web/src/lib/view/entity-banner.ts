import type { CSSProperties } from 'react';
import { resolveEntityBanner, type EntityBannerSurface } from '@meeshy/shared/utils/entity-banner';

/**
 * **LA BANNIÈRE D'UNE ENTITÉ, CÔTÉ WEB** (#22624) — une personne, une communauté, une conversation. La hauteur vient
 * de la loi partagée (`resolveEntityBanner`) ; aucun écran ne la fixe.
 *
 * Deux cas, deux lectures de la MÊME loi :
 * - la bannière prend la largeur de son conteneur ⇒ `entityBannerBox` : le navigateur résout le rapport, le plancher
 *   et le plafond, à toute largeur et sans mesure ;
 * - la carte a une largeur connue d'avance ⇒ `entityBannerHeight`.
 *
 * `minWidth: 0` n'est pas décoratif : un plancher de hauteur se TRANSFÈRE par le rapport en plancher de largeur
 * (96 × 3 = 288), et dans une grille à piste automatique il élargirait la bannière au-delà d'un conteneur étroit.
 */
export type { EntityBannerSurface };

export const entityBannerBox = (surface: EntityBannerSurface): CSSProperties => {
  const { aspect, minHeight, maxHeight } = resolveEntityBanner({ surface, width: 0 });
  return { width: '100%', minWidth: 0, aspectRatio: `${aspect} / 1`, minHeight, maxHeight };
};

export const entityBannerHeight = (surface: EntityBannerSurface, width = 0): number =>
  Math.round(resolveEntityBanner({ surface, width }).height);

/** De combien l'avatar d'empreinte `avatar` mord sur le bas de la bannière qu'il chevauche. */
export const entityBannerAvatarOverlap = (avatar: number): number =>
  resolveEntityBanner({ surface: 'card', width: 0, avatar }).avatarOverlap;

/** Le fond d'une bannière sans image : la teinte de l'entité, qui s'assombrit en diagonale. */
export const bannerBackground = (accent: string): string =>
  `linear-gradient(135deg, color-mix(in srgb, ${accent} 80%, var(--color-media-backdrop)), color-mix(in srgb, ${accent} 40%, var(--color-media-backdrop)))`;
