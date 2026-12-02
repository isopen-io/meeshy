import {
  NEARBY_DENSITY_MASKED_COUNT,
  NEARBY_DENSITY_MIN_CELL_COUNT,
  type NearbyDensityCell,
} from '@meeshy/shared/types/nearby-density';

/** Une cellule telle que l'agrégation la rend : le total, et le compte de chaque type peint. */
export type RawDensityCell = {
  readonly cellLat: number;
  readonly cellLng: number;
  readonly count: number;
  readonly post?: number;
  readonly reel?: number;
  readonly story?: number;
};

/**
 * La cellule SERVIE (#21321). Le seuil se juge sur ce qui se peint (POST + REEL + STORY) :
 * des STATUS ne font pas sortir le type d'une publication isolée, et une cellule de STATUS
 * seuls reste une présence au lieu d'un `byType` tout à zéro. C'est une règle d'affichage,
 * pas une garde de confidentialité : la liste sert ces publications en entier.
 */
export function serveDensityCell(raw: RawDensityCell, minCount: number = NEARBY_DENSITY_MIN_CELL_COUNT): NearbyDensityCell {
  const byType = { POST: raw.post ?? 0, REEL: raw.reel ?? 0, STORY: raw.story ?? 0 };
  const typed = byType.POST + byType.REEL + byType.STORY;
  if (typed < minCount) return { cellLat: raw.cellLat, cellLng: raw.cellLng, count: NEARBY_DENSITY_MASKED_COUNT };
  return { cellLat: raw.cellLat, cellLng: raw.cellLng, count: raw.count, byType };
}
