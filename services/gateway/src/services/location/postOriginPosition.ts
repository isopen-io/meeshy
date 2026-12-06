/**
 * Position d'ORIGINE d'une publication — la ville d'où elle part.
 *
 * Deux positions vivent sur une publication, et elles ne disent pas la même
 * chose :
 *
 * | position | qui la donne | précision | colonne |
 * |---|---|---|---|
 * | ORIGINE | l'appareil, systématiquement, à la publication | la VILLE (grille CITY, ~10 km), jamais plus fine | `originGeoPoint`, `originCity`, `originCountryCode` |
 * | LIEU | l'auteur, quand il nomme une adresse ou un lieu | celle du lieu, servie par le badge | `metadata.location` (`sharedPlace.ts`) |
 *
 * La carte des publications plante chaque publication sur UN point,
 * `geoPoint` : le LIEU quand l'auteur en a donné un (précis), sinon
 * l'ORIGINE (la ville). `geoSource` dit lequel des deux a été retenu, pour
 * que les clients dessinent une zone et non une épingle quand c'est la ville.
 *
 * La coordonnée exacte de l'appareil n'est JAMAIS écrite : le serveur la
 * ramène à la cellule CITY avant toute écriture, même si le client l'a déjà
 * arrondie (les clients actuels arrondissent avant l'envoi, pour que la
 * position précise ne quitte pas l'appareil ; le serveur ré-arrondit en
 * défense). L'auteur coupe le tout par `privacy.attachCityToPublications`
 * (défaut activé, annoncé par les CGU § « Localisation des publications »).
 */
import { quantizeCoordinate, type DiscoverabilityPrecision, type GeoPoint } from './geoDiscoverability';

export const ORIGIN_PRECISION: DiscoverabilityPrecision = 'CITY';

export type GeoSource = 'PLACE' | 'ORIGIN';

export type OriginPosition = {
  readonly geoPoint: GeoPoint;
  readonly city: string | null;
  readonly countryCode: string | null;
};

export type PlacedGeo = {
  readonly geoPoint: GeoPoint | null;
  readonly geoPrecision: DiscoverabilityPrecision | null;
};

export type PostGeoColumns = {
  readonly geoPoint: GeoPoint | null;
  readonly geoPrecision: DiscoverabilityPrecision | null;
  readonly geoSource: GeoSource | null;
  readonly originGeoPoint: GeoPoint | null;
  readonly originCity: string | null;
  readonly originCountryCode: string | null;
};

const MAX_CITY_LENGTH = 120;
const COUNTRY_CODE = /^[A-Za-z]{2}$/;

function boundedCity(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed.slice(0, MAX_CITY_LENGTH);
}

function countryCode(value: unknown): string | null {
  return typeof value === 'string' && COUNTRY_CODE.test(value.trim()) ? value.trim().toUpperCase() : null;
}

/**
 * Valide le champ `originPosition` d'une requête de publication. Rejette tout
 * objet sans coordonnées valides ; la ville et le pays sont facultatifs (le
 * web n'a pas de géocodage inverse) et bornés plutôt que refusés.
 */
export function parseOriginPosition(input: unknown): OriginPosition | null {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return null;
  const obj = input as Record<string, unknown>;
  const geoPoint = quantizeCoordinate(obj['latitude'], obj['longitude'], ORIGIN_PRECISION);
  if (!geoPoint) return null;
  return { geoPoint, city: boundedCity(obj['city']), countryCode: countryCode(obj['countryCode']) };
}

/** Le point retenu par la carte : le lieu s'il existe, la ville sinon. */
function mapPoint(placed: PlacedGeo, origin: GeoPoint | null): Pick<PostGeoColumns, 'geoPoint' | 'geoPrecision' | 'geoSource'> {
  if (placed.geoPoint) return { geoPoint: placed.geoPoint, geoPrecision: placed.geoPrecision, geoSource: 'PLACE' };
  if (origin) return { geoPoint: origin, geoPrecision: ORIGIN_PRECISION, geoSource: 'ORIGIN' };
  return { geoPoint: null, geoPrecision: null, geoSource: null };
}

/**
 * Les colonnes géographiques d'une publication neuve. `attachesOrigin` est la
 * préférence de l'auteur : coupée, l'origine envoyée est ignorée entière
 * (ni ville, ni point), le lieu nommé reste.
 */
export function resolvePostGeo(params: {
  readonly placed: PlacedGeo;
  readonly origin: OriginPosition | null;
  readonly attachesOrigin: boolean;
}): PostGeoColumns {
  const origin = params.attachesOrigin ? params.origin : null;
  return {
    ...mapPoint(params.placed, origin?.geoPoint ?? null),
    originGeoPoint: origin?.geoPoint ?? null,
    originCity: origin?.city ?? null,
    originCountryCode: origin?.countryCode ?? null,
  };
}

function storedGeoPoint(value: unknown): GeoPoint | null {
  if (value === null || typeof value !== 'object') return null;
  const coordinates = (value as { coordinates?: unknown }).coordinates;
  if (!Array.isArray(coordinates) || coordinates.length !== 2) return null;
  return quantizeCoordinate(coordinates[1], coordinates[0], ORIGIN_PRECISION);
}

/**
 * Après l'édition du lieu : un lieu retiré rend la publication à sa VILLE
 * d'origine (elle ne quitte la carte que si elle n'en a pas), un lieu changé
 * reprend la main. L'origine elle-même ne s'édite pas : elle dit d'où la
 * publication est partie.
 */
export function geoAfterPlaceEdit(
  placed: PlacedGeo,
  storedOrigin: unknown
): Pick<PostGeoColumns, 'geoPoint' | 'geoPrecision' | 'geoSource'> {
  return mapPoint(placed, storedGeoPoint(storedOrigin));
}
