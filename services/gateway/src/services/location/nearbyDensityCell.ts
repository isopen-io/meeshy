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
  /** Compté dans `byType.STATUS` (#24047), jamais dans le seuil. */
  readonly status?: number;
};

/**
 * La cellule SERVIE (#21321). Le seuil se juge sur ce qui se peint (POST + REEL + STORY) :
 * des STATUS ne font pas sortir le type d'une publication isolée, et une cellule de STATUS
 * seuls reste une présence. C'est une règle d'affichage, pas une garde de confidentialité :
 * la liste sert ces publications en entier.
 *
 * `byType.STATUS` (#24047) est une clé AJOUTÉE à une cellule déjà typée. Elle ne déplace pas
 * le seuil : un client antérieur ne lit que POST, REEL et STORY, et une cellule de STATUS
 * seuls servie avec un `byType` lui arriverait tout à zéro, donc cesserait de se peindre.
 */
export function serveDensityCell(raw: RawDensityCell, minCount: number = NEARBY_DENSITY_MIN_CELL_COUNT): NearbyDensityCell {
  const byType = { POST: raw.post ?? 0, REEL: raw.reel ?? 0, STORY: raw.story ?? 0 };
  const typed = byType.POST + byType.REEL + byType.STORY;
  if (typed < minCount) return { cellLat: raw.cellLat, cellLng: raw.cellLng, count: NEARBY_DENSITY_MASKED_COUNT };
  return { cellLat: raw.cellLat, cellLng: raw.cellLng, count: raw.count, byType: { ...byType, STATUS: raw.status ?? 0 } };
}

/**
 * Les cellules SERVIES, dans un ordre qui ne dit rien de ce que le masque tait : l'agrégation
 * trie sur le compte brut, donc le rang d'une cellule masquée dirait son compte. Les cellules
 * au seuil gardent leur ordre (denses d'abord) ; les masquées suivent, dans l'ordre de la grille.
 */
export function serveDensityCells(rows: readonly RawDensityCell[], minCount: number = NEARBY_DENSITY_MIN_CELL_COUNT): NearbyDensityCell[] {
  const served = rows.map((row) => serveDensityCell(row, minCount));
  const shown = served.filter((cell) => cell.byType !== undefined);
  const masked = served
    .filter((cell) => cell.byType === undefined)
    .sort((a, b) => a.cellLat - b.cellLat || a.cellLng - b.cellLng);
  return [...shown, ...masked];
}
