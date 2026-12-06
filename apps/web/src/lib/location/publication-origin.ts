import { APP_PREFERENCES_QUERY_KEY } from '@/lib/api/me-keys';
import { appQueryClient } from '@/lib/api/query-client';

/**
 * **LA VILLE D'ORIGINE D'UNE PUBLICATION** (spec `2026-12-06-ville-des-publications-et-tu-as-la-charge-design.md` § 1) —
 * ce que `POST /api/v1/posts` reçoit en `originPosition` : la position de l'appareil ARRONDIE à 0,1° (grille CITY,
 * ~10 km) — la position précise ne quitte jamais l'appareil. Le web omet `city` et `countryCode` (pas de géocodage
 * inverse ici) ; le serveur ré-arrondit en défense.
 *
 * Jointe seulement si l'autorisation de localisation est DÉJÀ accordée (Permissions API `granted` : aucune demande
 * au moment de publier) ET que le réglage « Joindre ma ville à mes publications » n'est pas coupé. Une position
 * récente (10 min) suffit ; passé {@link ORIGIN_TIMEOUT_MS}, ou au moindre échec, la publication part sans ville :
 * jamais elle n'attend davantage.
 */

export type OriginPosition = { readonly latitude: number; readonly longitude: number };

export const ORIGIN_TIMEOUT_MS = 1_500;
const ORIGIN_MAX_AGE_MS = 10 * 60_000;

type PermissionsLike = { readonly query: (descriptor: { readonly name: 'geolocation' }) => Promise<{ readonly state: string }> };
type GeolocationLike = Pick<Geolocation, 'getCurrentPosition'>;

export type PublicationOriginDeps = {
  readonly permissions: PermissionsLike | undefined;
  readonly geolocation: GeolocationLike | undefined;
  /** Le réglage `privacy.attachCityToPublications` : coupé ⇒ rien ne part. */
  readonly cityAllowed: () => boolean;
  readonly timeoutMs?: number;
};

/** La grille CITY : 0,1°, arrondi au plus proche (48.8973 → 48.9, 2.2531 → 2.3). */
export const roundToCityGrid = (value: number): number => Math.round(Math.round(value * 10 * 1e6) / 1e6) / 10;

const cityAllowedByPreferences = (): boolean =>
  appQueryClient.getQueryData<{ readonly attachCityToPublications?: boolean }>(APP_PREFERENCES_QUERY_KEY)?.attachCityToPublications !== false;

const browserDeps = (): PublicationOriginDeps => ({
  permissions: globalThis.navigator?.permissions as PermissionsLike | undefined,
  geolocation: globalThis.navigator?.geolocation,
  cityAllowed: cityAllowedByPreferences,
});

const within = <T,>(promise: Promise<T>, ms: number, fallback: T): Promise<T> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });

async function grantedPosition(deps: PublicationOriginDeps, timeoutMs: number): Promise<OriginPosition | null> {
  const { permissions, geolocation } = deps;
  if (permissions === undefined || geolocation === undefined) return null;
  const status = await permissions.query({ name: 'geolocation' });
  if (status.state !== 'granted') return null;
  return new Promise((resolve) => {
    geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve(Number.isFinite(coords.latitude) && Number.isFinite(coords.longitude) ? { latitude: roundToCityGrid(coords.latitude), longitude: roundToCityGrid(coords.longitude) } : null),
      () => resolve(null),
      { enableHighAccuracy: false, maximumAge: ORIGIN_MAX_AGE_MS, timeout: timeoutMs },
    );
  });
}

/** Ce qu'un port de publication appelle : injectable par ses témoins. */
export type OriginResolver = () => Promise<{ readonly originPosition?: OriginPosition }>;

/** À répandre dans le corps de la publication : `{ originPosition }` ou rien. Ne lève jamais. */
export async function publicationOrigin(deps: PublicationOriginDeps = browserDeps()): ReturnType<OriginResolver> {
  if (!deps.cityAllowed()) return {};
  const timeoutMs = deps.timeoutMs ?? ORIGIN_TIMEOUT_MS;
  const position = await within(grantedPosition(deps, timeoutMs), timeoutMs, null);
  return position === null ? {} : { originPosition: position };
}
