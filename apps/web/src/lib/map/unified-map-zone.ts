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
 * jamais rien dire de « personne ». Depuis #22714 : le nom du lieu de la zone et sa place (feuille ou panneau).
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

/** Où s'ouvre une zone : en feuille par-dessus la carte, ou en panneau à côté d'elle. */
export type ZonePlacement = 'sheet' | 'panel';

/** La colonne latérale n'existe qu'à partir de cette largeur (`UnifiedMapLayout.columnMinimumWidth`). */
const COLUMN_MINIMUM_WIDTH = 700;
/** La colonne latérale du grand écran (`UnifiedMapLayout.columnWidth`). */
const COLUMN_WIDTH = 300;
export const ZONE_PANEL_WIDTH = 360;
/** La largeur que la carte garde au moins à côté de la colonne et du panneau. */
const MAP_MINIMUM_WIDTH = 360;

/**
 * Où s'ouvre une zone (#22714, miroir de `UnifiedMapLayout.zonePlacement(width:)` d'iOS) : en panneau à droite quand,
 * la colonne et le panneau posés, la carte garde sa largeur minimale ; sinon en feuille. La bascule dépend de la PLACE
 * LIBRE, jamais de l'appareil : elle se rejoue à chaque redimensionnement.
 */
export function zonePlacement(width: number): ZonePlacement {
  if (!(width >= COLUMN_MINIMUM_WIDTH)) return 'sheet';
  return width - COLUMN_WIDTH - ZONE_PANEL_WIDTH >= MAP_MINIMUM_WIDTH ? 'panel' : 'sheet';
}

/**
 * Le nom du lieu d'une zone : la ville d'origine que la passerelle sert pour ses publications (`originCity`), la plus
 * représentée, la première servie à égalité. Le web n'a pas de géocodage inverse (iOS nomme par `CLGeocoder`) : sans
 * ville servie, aucun nom — jamais un nom inventé.
 */
export function zonePlaceName(publications: readonly Pick<MapPublication, 'originCity'>[]): string | null {
  const cities = publications.map((item) => item.originCity?.trim() ?? '').filter((city) => city !== '');
  const tally = cities.map((city) => ({ city, count: cities.filter((other) => other === city).length }));
  return tally.reduce<{ readonly city: string; readonly count: number } | null>((best, entry) => (best === null || entry.count > best.count ? entry : best), null)?.city ?? null;
}

/** Le titre de la feuille : le lieu, sinon le type dominant, sinon « Dans cette zone » ; dessous, ce que le titre ne dit pas. */
export type ZoneSheetTitle = {
  readonly title: { readonly kind: 'place'; readonly name: string } | { readonly kind: 'headline'; readonly headline: Extract<ZoneHeadline, { readonly kind: 'mostly' }> } | { readonly kind: 'zone' };
  readonly subtitle: ZoneHeadline | null;
};

/** Miroir de `UnifiedMapPublicationCopy.zoneTitle(place:)`, avec le repli de l'issue : le type dominant sans nom. */
export function zoneSheetTitle({ place, headline }: { readonly place: string | null; readonly headline: ZoneHeadline }): ZoneSheetTitle {
  if (place !== null) return { title: { kind: 'place', name: place }, subtitle: headline };
  if (headline.kind === 'mostly') return { title: { kind: 'headline', headline }, subtitle: null };
  return { title: { kind: 'zone' }, subtitle: headline };
}
