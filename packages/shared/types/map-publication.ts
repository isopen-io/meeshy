/**
 * LE REPÈRE D'UNE PUBLICATION SUR LA CARTE (#24047) — ce que la carte lit d'un élément de
 * `GET /social/posts?scope=nearby` (et de son alias `GET /posts/nearby`), quel que soit son
 * type : POST, REEL, STORY ou STATUS.
 *
 * `geoPoint` est le point UNIQUE où la publication se plante, et `geoSource` dit d'où il
 * vient : `PLACE` — le lieu que l'auteur a posé — ou `ORIGIN` — la ville captée par le
 * système à la publication. Une publication n'a donc qu'un point ; ce qui peut la doubler
 * sur une carte est de la recevoir par deux lectures (deux pages, liste et zone, cache et
 * réseau), et {@link dedupeMapPublications} est le site unique qui l'empêche.
 *
 * S'importe par son sous-chemin, `@meeshy/shared/types/map-publication` : le barrel `types/index.ts`
 * est à la limite de son budget de taille (#4532) et ne reçoit plus de ligne.
 *
 * @see schema.prisma Post.geoPoint, Post.geoPrecision, Post.geoSource, Post.originCity
 */

export const MAP_PUBLICATION_TYPES = ['POST', 'REEL', 'STORY', 'STATUS'] as const;
export type MapPublicationType = (typeof MAP_PUBLICATION_TYPES)[number];

export type MapPublicationGeoPoint = {
  readonly type: 'Point';
  /** `[longitude, latitude]`, l'ordre GeoJSON. */
  readonly coordinates: readonly [number, number];
};

export type MapPublicationGeoPrecision = 'EXACT' | 'NEIGHBORHOOD' | 'CITY' | 'REGION';

/** `PLACE` : le lieu posé par l'auteur. `ORIGIN` : la ville captée par le système. */
export type MapPublicationGeoSource = 'PLACE' | 'ORIGIN';

export type MapPublicationMarker = {
  readonly id: string;
  readonly type: MapPublicationType;
  readonly geoPoint: MapPublicationGeoPoint | null;
  readonly geoPrecision: MapPublicationGeoPrecision | null;
  /** Absent d'une publication antérieure à la colonne : se lit `PLACE`. */
  readonly geoSource?: MapPublicationGeoSource | null;
  readonly originCity?: string | null;
  readonly originCountryCode?: string | null;
  readonly distanceMeters: number | null;
};

/** Un `id` = un repère : le premier servi gagne, l'ordre servi est gardé. */
export function dedupeMapPublications<T extends { readonly id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}
