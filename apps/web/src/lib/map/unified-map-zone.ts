import type { NearbyDensityCell } from '@meeshy/shared/types/nearby-density';
import { SHARED_LOCATION_PRECISIONS, type SharedLocationPrecision } from '@meeshy/shared/types/shared-location-constants';

import type { SelfViewer } from '@/lib/shared-locations/share-candidates';
import { sharedLocationDistanceMeters } from '@/lib/shared-locations/shared-location-sending';

import { cellContains, dominantKind, publicationsNearestFirst, type MapPublication, type MapZone, type PublicationKind } from './publications';
import type { GeoPoint } from './slippy';

/**
 * **LA FEUILLE D'UNE ZONE ET MA FICHE, EN RÈGLES** (#22653, miroir de `UnifiedMapZoneSheetModel` et
 * `UnifiedMapSelfCardModel` d'iOS, décision #21420) : l'intitulé d'une zone (jamais un compte), les onglets qui ont
 * quelqu'un à montrer, les publications de la cellule avec leur distance à MOI, et le résumé de mon partage — sans
 * jamais rien dire de « personne ».
 */

export type ZoneHeadline = { readonly kind: 'mostly'; readonly of: PublicationKind } | { readonly kind: 'mixed' };

/** « surtout des réels », ou une zone mêlée : à égalité ou sous le seuil, aucun type ne la nomme. */
export const zoneHeadline = (cell: NearbyDensityCell, enabled: ReadonlySet<PublicationKind>): ZoneHeadline => {
  const dominant = dominantKind(cell, enabled);
  return dominant === null ? { kind: 'mixed' } : { kind: 'mostly', of: dominant };
};

export const ZONE_TABS = ['publications', 'friends', 'close', 'blood'] as const;
export type ZoneTab = (typeof ZONE_TABS)[number];
export type ZoneCircleTab = Exclude<ZoneTab, 'publications'>;

/** Le cercle que liste un onglet de personnes. */
export const ZONE_TAB_CIRCLE = { friends: 'FRIEND', close: 'CLOSE', blood: 'BLOOD' } as const satisfies Readonly<Record<ZoneCircleTab, string>>;

/** Les publications d'abord, puis seulement les cercles qui ont quelqu'un autour de la zone (#22641, #21420). */
export const zoneTabs = (peopleByTab: Readonly<Record<ZoneCircleTab, readonly string[]>>): readonly ZoneTab[] =>
  ZONE_TABS.filter((tab) => tab === 'publications' || peopleByTab[tab].length > 0);

export type ZonePublicationRow = MapPublication & { readonly distanceMeters: number | null };

/**
 * Les publications servies qui tombent DANS la cellule, pour les types allumés, de la plus proche de son centre à la
 * plus lointaine ; chacune dit sa distance à MOI, calculée sur l'appareil — sans ma position, aucune.
 */
export function zonePublicationsFromMe({
  publications,
  zone,
  me,
  enabled,
}: {
  readonly publications: readonly MapPublication[];
  readonly zone: MapZone;
  readonly me: GeoPoint | null;
  readonly enabled: ReadonlySet<PublicationKind>;
}): readonly ZonePublicationRow[] {
  const inside = publications.filter((item) => enabled.has(item.kind) && cellContains(item.point, zone.cell, zone.degrees));
  return publicationsNearestFirst(inside, { latitude: zone.cell.cellLat, longitude: zone.cell.cellLng }).map((row) => ({
    ...row,
    distanceMeters: me === null ? null : sharedLocationDistanceMeters(me, row.point),
  }));
}

export type SelfSummary = { readonly shared: boolean; readonly finestPrecision: SharedLocationPrecision | null; readonly soonestEnd: number | null };

/** À quelle précision au plus fin et jusqu'à quand au plus tôt je suis vu ; sans personne qui me voit, rien n'est partagé. */
export function selfSummary(viewers: readonly Pick<SelfViewer, 'precision' | 'until'>[]): SelfSummary {
  if (viewers.length === 0) return { shared: false, finestPrecision: null, soonestEnd: null };
  const finest = SHARED_LOCATION_PRECISIONS.find((precision) => viewers.some((viewer) => viewer.precision === precision)) ?? null;
  return { shared: true, finestPrecision: finest, soonestEnd: Math.min(...viewers.map((viewer) => viewer.until)) };
}
