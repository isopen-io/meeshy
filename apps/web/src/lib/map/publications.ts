import { NEARBY_DENSITY_COUNTED_TYPES, type NearbyDensityCell, type NearbyDensityCountedType } from '@meeshy/shared/types/nearby-density';

import type { FeedPost } from '@/lib/api/feed-pages';
import { sharedLocationDistanceMeters } from '@/lib/shared-locations/shared-location-sending';

import { viewBbox, type GeoPoint, type MapView } from './slippy';

/**
 * **LA COUCHE DES PUBLICATIONS DE LA CARTE, SES RÈGLES** (#21566) — miroir de
 * `UnifiedMapPublicationPins`, `UnifiedMapDensityDiffusion` et `UnifiedMapDensity`
 * (iOS, `apps/ios/Meeshy/Features/UnifiedMap/`, SDK `UnifiedMapRules.swift`).
 *
 * - La passerelle sert au plus une page des publications les plus proches du centre :
 *   sur une vue large, des épingles une à une n'en montreraient qu'une poignée là où la
 *   densité en compte des centaines. La densité (mode par défaut) laisse paraître ses
 *   épingles au-dessus d'elle jusqu'à 5 km de rayon, et peint seule au-delà.
 * - Le mode épingles ne peint jamais de nappe (#21599) : une à une jusqu'à 5 km, une
 *   épingle PAR ZONE au-delà, qui porte le nombre de ses publications.
 * - La liste lit les publications du cadre à toute échelle (#21600), la plus proche d'abord.
 * - Une zone se peint en halo : le cœur garde sa teinte, la portée reste sous la cellule,
 *   chaque zone se lit comme un lieu, jamais comme un voile uniforme. Toucher une zone
 *   peinte l'ouvre TOUJOURS sur la liste de ses publications (#21598).
 * - Une cellule que la passerelle sert sans types (`byType` absent, sous
 *   `NEARBY_DENSITY_MIN_CELL_COUNT` ou de STATUS seuls) se peint en gris neutre, ne se
 *   réclame d'aucun type et ne dit aucun nombre.
 *
 * Pur : aucune horloge, aucun DOM. Les couleurs sont des jetons (`map-publications.css`).
 */

export const PUBLICATION_PINS_MAX_RADIUS_KM = 5;

export const PUBLICATION_MODES = ['density', 'pins', 'list'] as const;
export type PublicationMode = (typeof PUBLICATION_MODES)[number];
export const DEFAULT_PUBLICATION_MODE: PublicationMode = 'density';

export type PublicationKind = NearbyDensityCountedType;
export const PUBLICATION_KINDS: readonly PublicationKind[] = NEARBY_DENSITY_COUNTED_TYPES;

/** Une publication posée sur la carte, au point que son auteur a consenti à rendre trouvable. */
export type MapPublication = {
  readonly id: string;
  readonly kind: PublicationKind;
  readonly point: GeoPoint;
  readonly distanceMeters: number | null;
  readonly post: FeedPost;
  /**
   * D'où vient le point (spec 2026-12-06 § 1) : `PLACE`, le lieu que l'auteur a donné (une épingle précise) ;
   * `ORIGIN`, la VILLE d'où la publication est partie (une zone diffuse, jamais une épingle). Absent sur une
   * ancienne publication : `PLACE`.
   */
  readonly geoSource: GeoSource;
  /** La ville d'origine, quand le serveur la connaît : le libellé de la zone. */
  readonly originCity: string | null;
};

export const GEO_SOURCES = ['PLACE', 'ORIGIN'] as const;
export type GeoSource = (typeof GEO_SOURCES)[number];

/** La maille d'une ville d'origine (grille CITY) : la zone qu'elle couvre sur la carte. */
export const ORIGIN_ZONE_DEGREES = 0.1;

/** Une zone d'origine : la ville d'une ou plusieurs publications, posées au même point de grille. */
export type OriginZone = { readonly key: string; readonly point: GeoPoint; readonly city: string | null; readonly publications: readonly MapPublication[] };

/** Les épingles précises : les publications plantées à leur LIEU. */
export const placePublications = (publications: readonly MapPublication[]): readonly MapPublication[] => publications.filter((item) => item.geoSource === 'PLACE');

/** Les publications plantées à leur VILLE d'origine, regroupées par point de grille, dans l'ordre servi. */
export function originZones(publications: readonly MapPublication[]): readonly OriginZone[] {
  return publications
    .filter((item) => item.geoSource === 'ORIGIN')
    .reduce<readonly OriginZone[]>((zones, item) => {
      const key = `${item.point.latitude},${item.point.longitude}`;
      const found = zones.find((zone) => zone.key === key);
      if (found === undefined) return [...zones, { key, point: item.point, city: item.originCity, publications: [item] }];
      return zones.map((zone) => (zone === found ? { ...zone, city: zone.city ?? item.originCity, publications: [...zone.publications, item] } : zone));
    }, []);
}

/** Les publications du cadre se demandent en mode liste à toute échelle, ailleurs sur une vue assez serrée. */
export const loadsPublications = (mode: PublicationMode, radiusKm: number): boolean => mode === 'list' || radiusKm <= PUBLICATION_PINS_MAX_RADIUS_KM;

/** Les épingles une à une : hors du mode liste, sur une vue assez serrée pour les montrer toutes. */
export const showsPublicationPins = (mode: PublicationMode, radiusKm: number): boolean => mode !== 'list' && radiusKm <= PUBLICATION_PINS_MAX_RADIUS_KM;

/** Une épingle par zone, avec son nombre : le mode épingles sur une vue large. */
export const showsZonePins = (mode: PublicationMode, radiusKm: number): boolean => mode === 'pins' && radiusKm > PUBLICATION_PINS_MAX_RADIUS_KM;

/** La nappe se peint hors du mode épingles, qui pose ses épingles à toute échelle. */
export const showsDensity = (mode: PublicationMode): boolean => mode !== 'pins';

const KILOMETERS_PER_DEGREE = 111.32;

/** La moitié de la plus grande étendue visible, en kilomètres (iso `UnifiedMapFrame(viewport:)`). */
export function viewRadiusKm(view: MapView): number {
  const box = viewBbox(view);
  const narrowing = Math.max(0.01, Math.cos((view.center.latitude * Math.PI) / 180));
  const latitudeKm = (box.maxLatitude - box.minLatitude) * KILOMETERS_PER_DEGREE;
  const longitudeKm = (box.maxLongitude - box.minLongitude) * KILOMETERS_PER_DEGREE * narrowing;
  return Math.max(latitudeKm, longitudeKm) / 2;
}

export type DensityCellSize = { readonly km: number; readonly degrees: number };

/** Les trois mailles que `resolveDensityGridStepDegrees` (passerelle) sait rendre, choisies par le rayon regardé. */
export function densityCellSize(radiusKm: number): DensityCellSize {
  if (radiusKm <= 5) return { km: 1, degrees: 0.01 };
  if (radiusKm <= 50) return { km: 10, degrees: 0.1 };
  return { km: 100, degrees: 1 };
}

/** La portée d'un halo, en côtés de cellule depuis son centre. */
export const DENSITY_REACH_IN_CELLS = 0.75;

export type DiffusionStop = { readonly at: number; readonly alpha: number };

export const diffusionStops = (alpha: number): readonly DiffusionStop[] => [
  { at: 0, alpha },
  { at: 0.4, alpha: alpha * 0.92 },
  { at: 0.75, alpha: alpha * 0.45 },
  { at: 1, alpha: 0 },
];

export type DensityShares = Readonly<Record<PublicationKind, number>>;
export type DensityPaint = { readonly kind: 'neutral' } | { readonly kind: 'typed'; readonly shares: DensityShares; readonly intensity: number };

const NEUTRAL_ALPHA = 0.22;

/** Les types allumés par les puces (#22650) : tous, tant qu'aucun filtre n'est posé. */
export const ALL_PUBLICATION_KINDS: ReadonlySet<PublicationKind> = new Set(PUBLICATION_KINDS);

type KindCounts = Readonly<Record<PublicationKind, number>>;

/** Les comptes des types allumés, les éteints à zéro ; `null` pour une cellule servie sans types. */
const litCounts = (cell: NearbyDensityCell, enabled: ReadonlySet<PublicationKind>): KindCounts | null => {
  const byType = cell.byType;
  if (byType === undefined) return null;
  const lit = (kind: PublicationKind): number => (enabled.has(kind) ? Math.max(0, byType[kind] ?? 0) : 0);
  return { POST: lit('POST'), REEL: lit('REEL'), STORY: lit('STORY'), STATUS: lit('STATUS') };
};

const sumOf = (counts: KindCounts | null): number => (counts === null ? 0 : PUBLICATION_KINDS.reduce((sum, kind) => sum + counts[kind], 0));

const allLit = (enabled: ReadonlySet<PublicationKind>): boolean => PUBLICATION_KINDS.every((type) => enabled.has(type));

/** Le compte le plus fourni parmi les cellules typées, sur les types allumés seulement : l'intensité se renormalise au filtre. */
export const densityPeak = (cells: readonly NearbyDensityCell[], enabled: ReadonlySet<PublicationKind> = ALL_PUBLICATION_KINDS): number =>
  cells.reduce((peak, cell) => Math.max(peak, sumOf(litCounts(cell, enabled))), 0);

/**
 * `null` : la cellule ne se peint pas (plus rien d'allumé). Une cellule servie sans types n'en a aucun : elle ne se
 * montre que lorsque tous les types sont allumés, et se retire dès qu'un filtre est posé (elle ne peut se réclamer
 * d'aucun).
 */
export function densityPaint(cell: NearbyDensityCell, peak: number, enabled: ReadonlySet<PublicationKind> = ALL_PUBLICATION_KINDS): DensityPaint | null {
  const counts = litCounts(cell, enabled);
  if (counts === null) return allLit(enabled) ? { kind: 'neutral' } : null;
  const sum = sumOf(counts);
  if (sum <= 0) return null;
  const shares: DensityShares = { POST: counts.POST / sum, REEL: counts.REEL / sum, STORY: counts.STORY / sum, STATUS: counts.STATUS / sum };
  return { kind: 'typed', shares, intensity: peak > 0 ? Math.min(1, sum / peak) : 1 };
}

/** Les types allumés d'une zone, le plus fourni d'abord ; aucun pour une cellule servie sans types. */
export function zoneKinds(cell: NearbyDensityCell, enabled: ReadonlySet<PublicationKind> = ALL_PUBLICATION_KINDS): readonly PublicationKind[] {
  const counts = litCounts(cell, enabled);
  return counts === null ? [] : PUBLICATION_KINDS.filter((type) => counts[type] > 0).sort((left, right) => counts[right] - counts[left]);
}

/** Le type qui nomme la zone (« surtout des réels ») ; `null` à égalité ou sous le seuil : la zone est mêlée. */
export function dominantKind(cell: NearbyDensityCell, enabled: ReadonlySet<PublicationKind> = ALL_PUBLICATION_KINDS): PublicationKind | null {
  const counts = litCounts(cell, enabled);
  const [first, second] = zoneKinds(cell, enabled);
  if (counts === null || first === undefined) return null;
  return second !== undefined && counts[second] === counts[first] ? null : first;
}

/** L'opacité d'une zone typée : plus elle compte de publications, plus elle est vive, de 0,2 à 0,95. */
export const vividness = (intensity: number): number => 0.2 + 0.75 * Math.min(1, Math.max(0, intensity));

const TOKEN: Readonly<Record<PublicationKind | 'neutral', string>> = {
  POST: 'var(--map-publication-post)',
  REEL: 'var(--map-publication-reel)',
  STORY: 'var(--map-publication-story)',
  STATUS: 'var(--map-publication-status)',
  neutral: 'var(--map-publication-neutral)',
};

const percent = (value: number): string => `${Math.round(value * 1000) / 10}%`;

const restShares = (shares: DensityShares, head: PublicationKind, weight: number): DensityShares => {
  const share = (kind: PublicationKind): number => (kind === head ? 0 : shares[kind] / weight);
  return { POST: share('POST'), REEL: share('REEL'), STORY: share('STORY'), STATUS: share('STATUS') };
};

/** Le mélange des types allumés, pondéré par leur part : `color-mix` imbriqués, un type pur reste son jeton. */
function mixedTint(shares: DensityShares): string {
  const present = PUBLICATION_KINDS.filter((type) => shares[type] > 0);
  const [head, ...rest] = present;
  if (head === undefined) return TOKEN.neutral;
  if (rest.length === 0) return TOKEN[head];
  const restWeight = rest.reduce((sum, type) => sum + shares[type], 0);
  const restTint = mixedTint(restShares(shares, head, restWeight));
  return `color-mix(in srgb, ${TOKEN[head]} ${percent(shares[head])}, ${restTint})`;
}

/** La teinte d'une zone : le mélange de ses types, ou le neutre d'une zone servie sans types. */
/** La teinte d'un type, la même pour sa nappe, ses épingles et sa puce. */
export const publicationKindTint = (kind: PublicationKind): string => TOKEN[kind];

export const densityTint = (paint: DensityPaint): string => (paint.kind === 'neutral' ? TOKEN.neutral : mixedTint(paint.shares));

/** Le fond d'un halo : un dégradé radial, sa teinte au cœur, éteint au bord. */
export function densityHaloBackground(paint: DensityPaint): string {
  const tint = densityTint(paint);
  const alpha = paint.kind === 'neutral' ? NEUTRAL_ALPHA : vividness(paint.intensity);
  const stops = diffusionStops(alpha).map((stop) => `color-mix(in srgb, ${tint} ${percent(stop.alpha)}, transparent) ${percent(stop.at)}`);
  return `radial-gradient(closest-side, ${stops.join(', ')})`;
}

/** Une épingle de zone : `count` nul pour une cellule servie sans compte — « quelque chose ici », sans chiffre inventé. */
export type ZonePin = { readonly cell: NearbyDensityCell; readonly count: number | null };

export const zonePins = (cells: readonly NearbyDensityCell[], enabled: ReadonlySet<PublicationKind> = ALL_PUBLICATION_KINDS): readonly ZonePin[] =>
  cells
    .filter((cell) => densityPaint(cell, 0, enabled) !== null)
    .map((cell) => ({ cell, count: cell.byType === undefined ? null : sumOf(litCounts(cell, enabled)) }))
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0));

/** Une zone : la cellule servie (centrée sur `cellLat`/`cellLng`, la passerelle arrondit) et sa maille, en degrés. */
export type MapZone = { readonly cell: NearbyDensityCell; readonly degrees: number };

export const cellContains = (point: GeoPoint, cell: NearbyDensityCell, degrees: number): boolean => {
  const half = degrees / 2;
  return point.latitude >= cell.cellLat - half && point.latitude < cell.cellLat + half && point.longitude >= cell.cellLng - half && point.longitude < cell.cellLng + half;
};

/** La zone qu'un toucher ouvre : toute cellule peinte, y compris servie sans compte. */
export const zoneAt = (point: GeoPoint, cells: readonly NearbyDensityCell[], degrees: number, enabled: ReadonlySet<PublicationKind> = ALL_PUBLICATION_KINDS): NearbyDensityCell | null =>
  cells.find((cell) => densityPaint(cell, 0, enabled) !== null && cellContains(point, cell, degrees)) ?? null;

/** La demi-diagonale d'une maille d'un degré, là où elle est la plus large (l'équateur), avec une marge (iso `UnifiedMapZone`). */
const ZONE_RADIUS_KM_PER_DEGREE = ((KILOMETERS_PER_DEGREE * Math.SQRT2) / 2) * 1.02;

/** Le cadre demandé pour lister une zone : il couvre sa cellule ; la liste, elle, ne déborde pas. */
export const zoneFrame = (zone: MapZone): { readonly latitude: number; readonly longitude: number; readonly radiusKm: number } => ({
  latitude: zone.cell.cellLat,
  longitude: zone.cell.cellLng,
  radiusKm: zone.degrees * ZONE_RADIUS_KM_PER_DEGREE,
});

export type PublicationRow = MapPublication & { readonly distanceMeters: number };

/** Les publications du cadre, de la plus proche du centre de la vue à la plus lointaine. */
export const publicationsNearestFirst = (publications: readonly MapPublication[], center: GeoPoint): readonly PublicationRow[] =>
  publications
    .map((item) => ({ ...item, distanceMeters: sharedLocationDistanceMeters(center, item.point) }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

const PUBLICATION_PATH: Readonly<Record<PublicationKind, string>> = { POST: '/post/', REEL: '/reel/', STORY: '/story/', STATUS: '/mood/' };

export const publicationHref = (publication: Pick<MapPublication, 'id' | 'kind'>): string => `${PUBLICATION_PATH[publication.kind]}${encodeURIComponent(publication.id)}`;

/** « 110 m », « 2,3 km », « 23 km » : la distance d'une ligne de la liste, dans la langue de l'interface. */
export function formatDistance(language: string, meters: number): string {
  if (meters < 1_000) return new Intl.NumberFormat(language, { style: 'unit', unit: 'meter', maximumFractionDigits: 0 }).format(Math.max(10, Math.round(meters / 10) * 10));
  const km = meters / 1_000;
  return new Intl.NumberFormat(language, { style: 'unit', unit: 'kilometer', maximumFractionDigits: km < 10 ? 1 : 0 }).format(km);
}

/** Les publications servies qui tombent DANS la cellule de la zone, de la plus proche de son centre à la plus lointaine. */
export const zonePublications = (publications: readonly MapPublication[], zone: MapZone): readonly PublicationRow[] =>
  publicationsNearestFirst(
    publications.filter((item) => cellContains(item.point, zone.cell, zone.degrees)),
    { latitude: zone.cell.cellLat, longitude: zone.cell.cellLng },
  );
