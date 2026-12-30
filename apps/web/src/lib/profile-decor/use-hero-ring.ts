import type { AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';

import { decoratedSpill, ringBoxSize, ringDecorSpill, useRingOuterRadius } from '@/components/avatar-ring';

/**
 * **LE CONTOUR D'UNE FICHE DE PROFIL, MESURÉ UNE FOIS** (#20532) — les deux fiches posent leur contour AUTOUR de la
 * photo et lisent ici : `extra`, ce que l'anneau ajoute de chaque côté ; `room`, ce qu'un film déborde sur la bannière
 * (#15157) ; `outerRadius`, ce que le cadre peint, pour la cible de l'humeur ; `below`, la marge qui garde le nom sous
 * le dernier badge, `edge` étant le liseré de la photo. Sans contour, tout est nul.
 */
export function useHeroRing(ring: AvatarRingDesign | null, size: number, edge: number) {
  const box = ringBoxSize(size);
  const extra = ring === null ? 0 : (box - size) / 2;
  const room = ringDecorSpill(ring, box);
  const outerRadius = useRingOuterRadius(ring, size, { room, outset: true });
  return { extra, room, outerRadius, below: Math.max(room, decoratedSpill(size, outerRadius) - extra - edge) } as const;
}
