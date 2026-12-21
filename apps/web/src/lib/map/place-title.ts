import type { GeoPoint } from './slippy';

export const PLACE_LEVELS = ['country', 'region', 'city', 'district', 'landmark'] as const;
export type PlaceLevel = (typeof PLACE_LEVELS)[number];

export type PlaceParts = { readonly [level in PlaceLevel]?: string | null | undefined } & { readonly water?: string | null | undefined };

export type PlaceTitle = { readonly level: PlaceLevel; readonly text: string };

export const PLACE_COUNTRY_FROM_KM = 400;
export const PLACE_REGION_FROM_KM = 60;
export const PLACE_CITY_FROM_KM = 6;
export const PLACE_DISTRICT_FROM_KM = 0.8;

export function placeLevelOf(radiusKm: number): PlaceLevel {
  if (!Number.isFinite(radiusKm) || radiusKm >= PLACE_COUNTRY_FROM_KM) return 'country';
  if (radiusKm >= PLACE_REGION_FROM_KM) return 'region';
  if (radiusKm >= PLACE_CITY_FROM_KM) return 'city';
  return radiusKm >= PLACE_DISTRICT_FROM_KM ? 'district' : 'landmark';
}

export function placeFallbackOrder(level: PlaceLevel): readonly PlaceLevel[] {
  const rank = PLACE_LEVELS.indexOf(level);
  return [level, ...PLACE_LEVELS.slice(0, rank).reverse(), ...PLACE_LEVELS.slice(rank + 1)];
}

const said = (raw: string | null | undefined): string | null => {
  const trimmed = raw?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

export function resolvePlaceTitle({ radiusKm, parts }: { readonly radiusKm: number; readonly parts: PlaceParts }): PlaceTitle | null {
  const wanted = placeLevelOf(radiusKm);
  const named = placeFallbackOrder(wanted).flatMap((level) => {
    const text = said(parts[level]);
    return text === null ? [] : [{ level, text }];
  })[0];
  if (named !== undefined) return named;
  const water = said(parts.water);
  return water === null ? null : { level: wanted, text: water };
}

const MESH_DEGREES = { country: 1, region: 0.25, city: 0.05, district: 0.01, landmark: 0.002 } as const satisfies Readonly<Record<PlaceLevel, number>>;

export const placeMeshDegrees = (level: PlaceLevel): number => MESH_DEGREES[level];

export function placeCacheKey(center: GeoPoint, level: PlaceLevel): string {
  const mesh = MESH_DEGREES[level];
  return `${level}:${Math.round(center.latitude / mesh)}:${Math.round(center.longitude / mesh)}`;
}
