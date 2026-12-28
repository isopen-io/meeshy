import * as postsEndpoints from '@meeshy/shared/api/endpoints/posts';
import * as socialEndpoints from '@meeshy/shared/api/endpoints/social';
import { dedupeMapPublications } from '@meeshy/shared/types/map-publication';
import type { NearbyDensityCell } from '@meeshy/shared/types/nearby-density';

import { mapSearchQuery, matchesPublicationSearch } from '@/lib/map/map-search';
import { densityCellSize, GEO_SOURCES, PUBLICATION_KINDS, type MapPublication } from '@/lib/map/publications';
import type { GeoPoint } from '@/lib/map/slippy';

import { unwrap } from './client';
import type { DataSource } from './config';
import { CANVAS_CAPS_HEADERS, type FeedPost } from './feed-pages';
import type { ApiResult, HttpTransport } from './http';
import { readSurface } from './surface-identity-refs';

/**
 * **LES PUBLICATIONS PROCHES, CÔTÉ PORT** (#21566) — la page des publications les plus proches
 * du centre (`GET social/posts?scope=nearby`, successeur de l'alias déprécié `/posts/nearby`,
 * même noyau `chargerPostsProches`) et la carte de densité (`GET /posts/nearby/density`).
 *
 * - Le point qui plante l'épingle est `geoPoint`, celui que l'auteur a consenti à rendre
 *   trouvable, GeoJSON `[lng, lat]` — jamais le badge de lieu affiché.
 * - Le cadre demandé est QUANTIFIÉ (rayon en puissance de deux, centre sur la maille) : un
 *   glisser de quelques pixels garde la même clé de cache, et les deux routes ont un plafond
 *   de débit par lecteur (30 par minute).
 * - `geoSource` dit d'où vient ce point (spec 2026-12-06) : `PLACE` (le lieu donné, absent = PLACE) ou `ORIGIN`
 *   (la ville d'origine, ~10 km, libellée par `originCity`) — la couche peint une zone pour l'origine.
 * - Tolérant et fermé : une ligne illisible se saute, une cellule sans types se lit sous le seuil.
 */

export type NearbyDeps = { readonly source: DataSource; readonly transport: HttpTransport };
export type NearbyFrame = { readonly latitude: number; readonly longitude: number; readonly radiusKm: number };

const MAX_RADIUS_KM = 20_000;
const PAGE_LIMIT = 50;

type Wire = Readonly<Record<string, unknown>>;

const objectOf = (raw: unknown): Wire | null => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Wire) : null);
const finiteWithin = (value: unknown, min: number, max: number): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
const countOf = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0);

function pointOf(raw: unknown): GeoPoint | null {
  const coordinates = objectOf(raw)?.coordinates;
  if (!Array.isArray(coordinates)) return null;
  const longitude = finiteWithin(coordinates[0], -180, 180);
  const latitude = finiteWithin(coordinates[1], -90, 90);
  return latitude === null || longitude === null ? null : { latitude, longitude };
}

export function decodeNearbyPublication(raw: unknown): MapPublication | null {
  const wire = objectOf(raw);
  const id = typeof wire?.id === 'string' && wire.id !== '' ? wire.id : null;
  const kind = PUBLICATION_KINDS.find((candidate) => candidate === wire?.type);
  const point = pointOf(wire?.geoPoint);
  if (wire === null || id === null || kind === undefined || point === null) return null;
  const distanceMeters = finiteWithin(wire.distanceMeters, 0, Number.MAX_SAFE_INTEGER);
  const geoSource = GEO_SOURCES.find((candidate) => candidate === wire.geoSource) ?? 'PLACE';
  const originCity = typeof wire.originCity === 'string' && wire.originCity.trim() !== '' ? wire.originCity.trim() : null;
  return { id, kind, point, distanceMeters, post: wire as unknown as FeedPost, geoSource, originCity };
}

export function decodeNearbyDensityCell(raw: unknown): NearbyDensityCell | null {
  const wire = objectOf(raw);
  const cellLat = finiteWithin(wire?.cellLat, -90, 90);
  const cellLng = finiteWithin(wire?.cellLng, -180, 180);
  if (wire === null || cellLat === null || cellLng === null) return null;
  const byType = objectOf(wire.byType);
  const count = Math.max(1, countOf(wire.count));
  if (byType === null) return { cellLat, cellLng, count };
  const moods = byType.STATUS === undefined ? {} : { STATUS: countOf(byType.STATUS) };
  return { cellLat, cellLng, count, byType: { POST: countOf(byType.POST), REEL: countOf(byType.REEL), STORY: countOf(byType.STORY), ...moods } };
}

const roundTo = (value: number, step: number): number => Math.round(Math.round(value / step) * step * 1e6) / 1e6;

/** Le cadre tel qu'il part : rayon arrondi à la puissance de deux au-dessus, centre sur la maille de ce rayon. */
export function nearbyRequestFrame(center: GeoPoint, radiusKm: number): NearbyFrame {
  const bucket = Math.min(MAX_RADIUS_KM, 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(1, radiusKm)))));
  const step = densityCellSize(bucket).degrees;
  return { latitude: roundTo(center.latitude, step), longitude: roundTo(center.longitude, step), radiusKm: bucket };
}

const queryOf = (frame: NearbyFrame): Record<string, string> => ({ lat: String(frame.latitude), lng: String(frame.longitude), radiusKm: String(frame.radiusKm) });

const withSignal = (signal: AbortSignal | undefined) => (signal === undefined ? {} : { signal });

const servedFor = (publications: readonly MapPublication[], q: string | null): readonly MapPublication[] => {
  const unique = dedupeMapPublications(publications);
  return q === null ? unique : unique.filter((publication) => matchesPublicationSearch(publication, q));
};

export async function loadNearbyPublications(deps: NearbyDeps & { readonly frame: NearbyFrame; readonly q?: string | null; readonly signal?: AbortSignal }): Promise<ApiResult<readonly MapPublication[]>> {
  const q = mapSearchQuery(deps.q ?? '');
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const { fixtureNearbyPublications } = await import('./fixtures-map');
    return { ok: true, data: servedFor(fixtureNearbyPublications(deps.frame), q) };
  }
  const query = new URLSearchParams({ scope: 'nearby', ...queryOf(deps.frame), limit: String(PAGE_LIMIT), ...(q === null ? {} : { q }) });
  const result = await readSurface<unknown>(deps, 'feed', { method: 'GET', path: `${socialEndpoints.posts}?${query.toString()}`, headers: CANVAS_CAPS_HEADERS, ...withSignal(deps.signal) });
  if (!result.ok) return result;
  return { ok: true, data: servedFor(Array.isArray(result.data) ? result.data.flatMap((row) => decodeNearbyPublication(row) ?? []) : [], q) };
}

export async function loadNearbyDensity(deps: NearbyDeps & { readonly frame: NearbyFrame; readonly signal?: AbortSignal }): Promise<ApiResult<readonly NearbyDensityCell[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const { fixtureNearbyDensity } = await import('./fixtures-map');
    return { ok: true, data: fixtureNearbyDensity(deps.frame) };
  }
  const query = new URLSearchParams({ ...queryOf(deps.frame), cellSizeKm: String(densityCellSize(deps.frame.radiusKm).km) });
  const result = await deps.transport.request<unknown>({ method: 'GET', path: `${postsEndpoints.nearbyDensity}?${query.toString()}`, ...withSignal(deps.signal) });
  if (!result.ok) return result;
  return { ok: true, data: Array.isArray(result.data) ? result.data.flatMap((row) => decodeNearbyDensityCell(row) ?? []) : [] };
}

const NEARBY_STALE_TIME = 60_000;
const frameKey = (frame: NearbyFrame): string => `${frame.latitude},${frame.longitude},${frame.radiusKm}`;

export const nearbyPublicationsQueryOptions = (deps: NearbyDeps, frame: NearbyFrame, q: string | null = null) => ({
  queryKey: ['map', 'nearby-publications', frameKey(frame), q ?? ''] as const,
  staleTime: NEARBY_STALE_TIME,
  queryFn: async ({ signal }: { readonly signal?: AbortSignal }) => unwrap(await loadNearbyPublications({ ...deps, frame, q, ...withSignal(signal) })),
});

export const nearbyDensityQueryOptions = (deps: NearbyDeps, frame: NearbyFrame) => ({
  queryKey: ['map', 'nearby-density', frameKey(frame)] as const,
  staleTime: NEARBY_STALE_TIME,
  queryFn: async ({ signal }: { readonly signal?: AbortSignal }) => unwrap(await loadNearbyDensity({ ...deps, frame, ...withSignal(signal) })),
});
