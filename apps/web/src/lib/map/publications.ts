import { NEARBY_DENSITY_TYPES, type NearbyDensityCell, type NearbyDensityType } from '@meeshy/shared/types/nearby-density';

import type { FeedPost } from '@/lib/api/feed-pages';
import { sharedLocationDistanceMeters } from '@/lib/shared-locations/shared-location-sending';

import { viewBbox, type GeoPoint, type MapView } from './slippy';

/**
 * **LA COUCHE DES PUBLICATIONS DE LA CARTE, SES RÈGLES** (#21566) — miroir de
 * `UnifiedMapPublicationPins`, `UnifiedMapDensityDiffusion` et `UnifiedMapDensity`
 * (iOS, `apps/ios/Meeshy/Features/UnifiedMap/`, SDK `UnifiedMapRules.swift`).
 *
 * - La passerelle sert au plus une page des publications les plus proches du centre :
 *   sur une vue large, des épingles n'en montreraient qu'une poignée là où la densité
 *   en compte des centaines. Au-delà de 5 km de rayon, la densité seule ; en deçà, la
 *   densité (le mode par défaut) laisse paraître ses épingles au-dessus d'elle, et la
 *   liste lit ces mêmes publications.
 * - Une zone se peint en halo : le cœur garde sa teinte, la portée reste sous la cellule,
 *   chaque zone se lit comme un lieu, jamais comme un voile uniforme.
 * - Une cellule sous le seuil d'effectif n'a pas de types (`byType` absent) : elle se
 *   peint en gris neutre, elle ne se réclame d'aucun type.
 *
 * Pur : aucune horloge, aucun DOM. Les couleurs sont des jetons (`map-publications.css`).
 */

export const PUBLICATION_PINS_MAX_RADIUS_KM = 5;

export const PUBLICATION_MODES = ['density', 'pins', 'list'] as const;
export type PublicationMode = (typeof PUBLICATION_MODES)[number];
export const DEFAULT_PUBLICATION_MODE: PublicationMode = 'density';

export type PublicationKind = NearbyDensityType;

/** Une publication posée sur la carte, au point que son auteur a consenti à rendre trouvable. */
export type MapPublication = {
  readonly id: string;
  readonly kind: PublicationKind;
  readonly point: GeoPoint;
  readonly distanceMeters: number | null;
  readonly post: FeedPost;
};

export const loadsPublications = (radiusKm: number): boolean => radiusKm <= PUBLICATION_PINS_MAX_RADIUS_KM;

export const showsPublicationPins = (mode: PublicationMode, radiusKm: number): boolean => mode !== 'list' && loadsPublications(radiusKm);

export const showsDensity = (mode: PublicationMode, radiusKm: number): boolean => mode !== 'pins' || radiusKm > PUBLICATION_PINS_MAX_RADIUS_KM;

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

const typedSum = (cell: NearbyDensityCell): number => (cell.byType === undefined ? 0 : NEARBY_DENSITY_TYPES.reduce((sum, type) => sum + (cell.byType?.[type] ?? 0), 0));

/** Le compte le plus fourni parmi les cellules typées : l'intensité d'une zone s'y mesure. */
export const densityPeak = (cells: readonly NearbyDensityCell[]): number => cells.reduce((peak, cell) => Math.max(peak, typedSum(cell)), 0);

/** `null` : la cellule ne se peint pas (typée mais vide). */
export function densityPaint(cell: NearbyDensityCell, peak: number): DensityPaint | null {
  if (cell.byType === undefined) return { kind: 'neutral' };
  const sum = typedSum(cell);
  if (sum <= 0) return null;
  const byType = cell.byType;
  const shares = Object.fromEntries(NEARBY_DENSITY_TYPES.map((type) => [type, byType[type] / sum])) as DensityShares;
  return { kind: 'typed', shares, intensity: peak > 0 ? Math.min(1, sum / peak) : 1 };
}

/** L'opacité d'une zone typée : plus elle compte de publications, plus elle est vive, de 0,2 à 0,95. */
export const vividness = (intensity: number): number => 0.2 + 0.75 * Math.min(1, Math.max(0, intensity));

const TOKEN: Readonly<Record<PublicationKind | 'neutral', string>> = {
  POST: 'var(--map-publication-post)',
  REEL: 'var(--map-publication-reel)',
  STORY: 'var(--map-publication-story)',
  neutral: 'var(--map-publication-neutral)',
};

const percent = (value: number): string => `${Math.round(value * 1000) / 10}%`;

/** Le mélange des types allumés, pondéré par leur part : `color-mix` imbriqués, un type pur reste son jeton. */
function mixedTint(shares: DensityShares): string {
  const present = NEARBY_DENSITY_TYPES.filter((type) => shares[type] > 0);
  const [head, ...rest] = present;
  if (head === undefined) return TOKEN.neutral;
  if (rest.length === 0) return TOKEN[head];
  const restWeight = rest.reduce((sum, type) => sum + shares[type], 0);
  const restTint = mixedTint(Object.fromEntries(NEARBY_DENSITY_TYPES.map((type) => [type, type === head ? 0 : shares[type] / restWeight])) as DensityShares);
  return `color-mix(in srgb, ${TOKEN[head]} ${percent(shares[head])}, ${restTint})`;
}

/** Le fond d'un halo : un dégradé radial, sa teinte au cœur, éteint au bord. */
export function densityHaloBackground(paint: DensityPaint): string {
  const tint = paint.kind === 'neutral' ? TOKEN.neutral : mixedTint(paint.shares);
  const alpha = paint.kind === 'neutral' ? NEUTRAL_ALPHA : vividness(paint.intensity);
  const stops = diffusionStops(alpha).map((stop) => `color-mix(in srgb, ${tint} ${percent(stop.alpha)}, transparent) ${percent(stop.at)}`);
  return `radial-gradient(closest-side, ${stops.join(', ')})`;
}

export type PublicationRow = MapPublication & { readonly distanceMeters: number };

/** Les publications du cadre, de la plus proche du centre de la vue à la plus lointaine. */
export const publicationsNearestFirst = (publications: readonly MapPublication[], center: GeoPoint): readonly PublicationRow[] =>
  publications
    .map((item) => ({ ...item, distanceMeters: sharedLocationDistanceMeters(center, item.point) }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

const PUBLICATION_PATH: Readonly<Record<PublicationKind, string>> = { POST: '/post/', REEL: '/reel/', STORY: '/story/' };

export const publicationHref = (publication: Pick<MapPublication, 'id' | 'kind'>): string => `${PUBLICATION_PATH[publication.kind]}${encodeURIComponent(publication.id)}`;

/** « 110 m », « 2,3 km », « 23 km » : la distance d'une ligne de la liste, dans la langue de l'interface. */
export function formatDistance(language: string, meters: number): string {
  if (meters < 1_000) return new Intl.NumberFormat(language, { style: 'unit', unit: 'meter', maximumFractionDigits: 0 }).format(Math.max(10, Math.round(meters / 10) * 10));
  const km = meters / 1_000;
  return new Intl.NumberFormat(language, { style: 'unit', unit: 'kilometer', maximumFractionDigits: km < 10 ? 1 : 0 }).format(km);
}
