/**
 * La distance d'un Sang, côté calcul (#18752) : le grand cercle entre deux positions, puis l'ARRONDI servi.
 * Pures, sans horloge ni réseau : la passerelle juge qui la voit, ces fonctions disent ce qu'elle vaut.
 *
 * L'arrondi, pour ne pas servir plus précis que nécessaire et ne pas re-émettre à chaque mètre :
 * - incertitude cumulée `u` (somme des `accuracy` des deux points, absente = 0) au plus 100 m :
 *   sous 100 m « tout près » (`near`, sans chiffre) ; jusqu'à 1 km, par 100 m ; de 1 à 10 km, au dixième ;
 *   au-delà, au kilomètre entier ;
 * - `u` entre 100 m et 1 km : la distance n'est servie que si elle dépasse son incertitude, et alors au
 *   kilomètre entier, jamais sous 1 km — ni chiffre fin, ni « tout près », qu'on ne saurait affirmer ;
 * - `u` au-delà de 1 km : aucune distance.
 */
import { BLOOD_DISTANCE_CONFIG, type BloodDistanceValue } from '../types/blood-distance.js';

const EARTH_RADIUS_METERS = 6_371_000;
const HUNDRED = 100;
const KILOMETER = 1000;
const TEN_KILOMETERS = 10_000;

type Point = { readonly latitude: number; readonly longitude: number };

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Distance du grand cercle (haversine), en mètres. */
export function greatCircleMeters(a: Point, b: Point): number {
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

const roundTo = (meters: number, step: number): number => Math.round(meters / step) * step;

const asKm = (meters: number): BloodDistanceValue => ({ meters, bucket: 'km' });

function fine(meters: number): BloodDistanceValue {
  if (meters < BLOOD_DISTANCE_CONFIG.nearMeters) return { meters: 0, bucket: 'near' };
  if (meters >= TEN_KILOMETERS) return asKm(Math.max(TEN_KILOMETERS, roundTo(meters, KILOMETER)));
  const rounded = roundTo(meters, HUNDRED);
  return rounded < KILOMETER ? { meters: rounded, bucket: 'meters' } : asKm(rounded);
}

/** La distance servie, ou `null` quand elle ne doit pas l'être (illisible, trop incertaine, sous son incertitude). */
export function servedBloodDistance(params: { readonly meters: number; readonly uncertaintyMeters: number }): BloodDistanceValue | null {
  const { meters, uncertaintyMeters: u } = params;
  if (!Number.isFinite(meters) || meters < 0 || !Number.isFinite(u) || u < 0) return null;
  if (u > BLOOD_DISTANCE_CONFIG.maxUncertaintyMeters) return null;
  if (u <= BLOOD_DISTANCE_CONFIG.nearMeters) return fine(meters);
  if (meters <= u) return null;
  return asKm(Math.max(KILOMETER, roundTo(meters, KILOMETER)));
}

/** Deux distances servies identiques : rien à ré-émettre. */
export const sameServedDistance = (a: BloodDistanceValue | null, b: BloodDistanceValue | null): boolean =>
  a !== null && b !== null && a.meters === b.meters && a.bucket === b.bucket;
