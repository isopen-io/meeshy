import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import {
  SHARED_LOCATION_ARRIVAL_DISTANCE_MAX_METERS,
  SHARED_LOCATION_CIRCLES,
  SHARED_LOCATION_DEFAULT_PRECISION,
  SHARED_LOCATION_MOTIONS,
  SHARED_LOCATION_PRECISIONS,
  type SharedLocationRequestKind,
  type SharedLocationSource,
} from '@meeshy/shared/types/shared-location-constants';
import type { SharedLocationChangedEventData, SharedLocationEndedItem, SharedLocationOwnRecipient, SharedLocationOwnSnapshot, SharedLocationServedArrival } from '@meeshy/shared/types/shared-location';

import { finestPerPerson } from '@/lib/map/person-dedupe';
import { bboxQuery, type GeoBbox } from '@/lib/map/slippy';

import { unwrap } from './client';
import { HORS_DISQUE_PREFIXE } from './souverain';
import type { DataSource } from './config';
import type { ApiResult, HttpTransport } from './http';

/**
 * **LES POSITIONS QU'ON ME PARTAGE, CÔTÉ PORT** (#16984) — `GET /relations/locations?bbox=`
 * (`routes/relations/locations.ts`) : les partages en cours qui me sont destinés, chacun
 * DÉJÀ tronqué à la précision que son émetteur m'a donnée. Le direct passe ensuite par
 * `location:share-changed` (`lib/shared-locations/shared-locations-live.ts`).
 *
 * Décodé à la main (le web n'embarque pas Zod sur ce chemin), TOLÉRANT et FERMÉ :
 * - une ligne illisible se saute, elle ne fait pas tomber les autres ;
 * - une précision inconnue se lit `city`, la plus floue — jamais plus fine ;
 * - seuls les champs servis traversent : rien n'est fabriqué, rien ne voyage à côté ;
 * - le cercle (#17013, #17966) ne traverse que s'il est connu : absent ou inconnu, le marqueur
 *   reste neutre — jamais un cercle deviné ;
 * - le début du partage (#19458) et le déplacement (#19887, servi à la précision exacte seulement)
 *   traversent s'ils sont lisibles, sinon rien n'est dit : un ajout que la fiche lit (#22650) ;
 * - l'arrivée (#24711, servie au seul lecteur exact par #24706) traverse ses DEUX champs s'ils sont lisibles, rien
 *   d'autre ; absente, rien n'est dit — et le direct remplace la ligne entière, donc un événement sans elle l'efface.
 */

export type SharedLocation = SharedLocationChangedEventData;
export type SharedLocationDeps = { readonly source: DataSource; readonly transport: HttpTransport };

type Wire = Readonly<Record<string, unknown>>;

const objectOf = (raw: unknown): Wire | null => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Wire) : null);
const textOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const numberWithin = (value: unknown, min: number, max: number): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
const instantOf = (value: unknown): string | null => {
  const text = textOf(value);
  return text !== null && !Number.isNaN(Date.parse(text)) ? text : null;
};

const arrivalOf = (raw: unknown): SharedLocationServedArrival | null => {
  const wire = objectOf(raw);
  const arrivesAt = instantOf(wire?.arrivesAt);
  const remainingMeters = numberWithin(wire?.remainingMeters, 0, SHARED_LOCATION_ARRIVAL_DISTANCE_MAX_METERS);
  return arrivesAt === null || remainingMeters === null ? null : { arrivesAt, remainingMeters };
};

export function decodeSharedLocation(raw: unknown): SharedLocation | null {
  const wire = objectOf(raw);
  if (wire === null) return null;
  const userId = textOf(wire.userId);
  const latitude = numberWithin(wire.latitude, -90, 90);
  const longitude = numberWithin(wire.longitude, -180, 180);
  const radiusMeters = numberWithin(wire.radiusMeters, 0, Number.MAX_SAFE_INTEGER);
  const updatedAt = instantOf(wire.updatedAt);
  const expiresAt = instantOf(wire.expiresAt);
  if (userId === null || latitude === null || longitude === null || radiusMeters === null || updatedAt === null || expiresAt === null) return null;
  const precision = SHARED_LOCATION_PRECISIONS.find((candidate) => candidate === wire.precision) ?? SHARED_LOCATION_DEFAULT_PRECISION;
  const circle = SHARED_LOCATION_CIRCLES.find((candidate) => candidate === wire.circle);
  const startedAt = instantOf(wire.startedAt);
  const motion = SHARED_LOCATION_MOTIONS.find((candidate) => candidate === wire.motion);
  const arrival = arrivalOf(wire.arrival);
  return {
    userId,
    latitude,
    longitude,
    precision,
    radiusMeters,
    ...(circle === undefined ? {} : { circle }),
    updatedAt,
    expiresAt,
    ...(startedAt === null ? {} : { startedAt }),
    ...(motion === undefined ? {} : { motion }),
    ...(arrival === null ? {} : { arrival }),
  };
}

/** Ce que le rattrapage sert : les partages en cours et, si on les demande, ceux qui viennent de finir (#19202). */
export type SharedLocationsServed = { readonly items: readonly SharedLocation[]; readonly ended: readonly SharedLocationEndedItem[] };

/** Un partage fini : qui, quand, son cercle — jamais une position ; une ligne illisible se saute. */
export function decodeSharedLocationEnded(raw: unknown): SharedLocationEndedItem | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const endedAt = instantOf(wire?.endedAt);
  if (wire === null || userId === null || endedAt === null) return null;
  const circle = SHARED_LOCATION_CIRCLES.find((candidate) => candidate === wire.circle);
  return { userId, endedAt, ...(circle === undefined ? {} : { circle }) };
}

async function loadSharedLocationsServed(
  deps: SharedLocationDeps & { readonly bbox: GeoBbox; readonly includeEnded?: boolean; readonly signal?: AbortSignal },
): Promise<ApiResult<SharedLocationsServed>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const { fixtureSharedLocations } = await import('./fixtures-map');
    return { ok: true, data: { items: fixtureSharedLocations(deps.bbox), ended: [] } };
  }
  const result = await deps.transport.request<unknown>({
    method: 'GET',
    path: `${relationsEndpoints.locations}?bbox=${bboxQuery(deps.bbox)}${deps.includeEnded === true ? '&include=ended' : ''}`,
    ...(deps.signal === undefined ? {} : { signal: deps.signal }),
  });
  if (!result.ok) return result;
  const wire = objectOf(result.data);
  const rows = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
  return {
    ok: true,
    data: { items: finestPerPerson(rows(wire?.items).flatMap((row) => decodeSharedLocation(row) ?? [])), ended: rows(wire?.ended).flatMap((row) => decodeSharedLocationEnded(row) ?? []) },
  };
}

export async function loadSharedLocations(deps: SharedLocationDeps & { readonly bbox: GeoBbox; readonly signal?: AbortSignal }): Promise<ApiResult<readonly SharedLocation[]>> {
  const result = await loadSharedLocationsServed(deps);
  return result.ok ? { ok: true, data: result.data.items } : result;
}

export type SharedLocationRequestOutcome = 'sent' | 'too-soon' | 'forbidden' | 'offline' | 'failed';

/**
 * « Redemander » (un partage fini) et « Prolonger » (un partage en cours) : une demande adressée à l'émetteur
 * (`POST /relations/:userId/location/request`, #19202). Une par paire et par fenêtre : trop tôt se dit.
 */
export async function requestSharedLocation({ deps, userId, kind }: { readonly deps: SharedLocationDeps; readonly userId: string; readonly kind: SharedLocationRequestKind }): Promise<SharedLocationRequestOutcome> {
  if (__FIXTURES__ && deps.source === 'fixtures') return 'sent';
  const result = await deps.transport.request<unknown>({ method: 'POST', path: relationsEndpoints.byUserIdLocationRequest(userId), body: { kind } });
  if (result.ok) return 'sent';
  if (result.status === 429) return 'too-soon';
  if (result.status === 403) return 'forbidden';
  return result.status === 0 ? 'offline' : 'failed';
}

const OBJECT_ID = /^[a-f0-9]{24}$/i;

const decodeOwnRecipient = (raw: unknown): SharedLocationOwnRecipient | null => {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const expiresAt = instantOf(wire?.expiresAt);
  if (wire === null || userId === null || !OBJECT_ID.test(userId) || expiresAt === null) return null;
  const precision = SHARED_LOCATION_PRECISIONS.find((candidate) => candidate === wire.precision) ?? SHARED_LOCATION_DEFAULT_PRECISION;
  return { userId: userId.toLowerCase(), precision, expiresAt };
};

/**
 * MON partage, tel que la passerelle le sert (`GET /relations/locations/mine`, #18389). Une réponse
 * sans liste lisible vaut `null` (« je ne sais pas ») : le centre garde alors la sienne, plutôt que de
 * lire une panne comme « plus aucun partage ». Une ligne illisible se saute.
 */
export function decodeOwnSharedLocation(raw: unknown): SharedLocationOwnSnapshot | null {
  const wire = objectOf(raw);
  if (wire === null || !Array.isArray(wire.recipients)) return null;
  const recipients = wire.recipients.flatMap((row) => decodeOwnRecipient(row) ?? []);
  const own = { recipients, expiresAt: instantOf(wire.expiresAt), ...sourceOf(wire.source), ...(wire.acceptsExpectedStart === true ? { acceptsExpectedStart: true } : {}) };
  return typeof wire.startedAt === 'string' ? { ...own, startedAt: wire.startedAt } : own;
}

/**
 * D'où vient le point servi (#20126) : absente (passerelle d'avant, ou aucun partage), rien n'est dit ; une valeur
 * inconnue se lit comme un point choisi — dans le doute, la position réelle ne remplace rien sans qu'on le demande.
 */
const sourceOf = (raw: unknown): { readonly source?: SharedLocationSource } => {
  if (raw === undefined || raw === null) return {};
  return { source: raw === 'device' ? 'device' : 'manual' };
};

/** `null` : hors ligne, refus, passerelle d'avant (404) ou données de démonstration — rien n'est conclu. */
export async function loadOwnSharedLocation(deps: SharedLocationDeps): Promise<SharedLocationOwnSnapshot | null> {
  if (__FIXTURES__ && deps.source === 'fixtures') return null;
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.locationsMine });
  return result.ok ? decodeOwnSharedLocation(result.data) : null;
}

/**
 * Sous le préfixe qui ne touche pas le disque (`souverain.ts`) : le cache de requêtes est
 * déshydraté dans `localStorage`, et la position d'un lien n'a rien à y survivre — ni à la
 * session, ni au partage, ni à un blocage. Le seau `api` du service worker l'exclut aussi
 * (`net/api-runtime-cache.ts`) : sans cela, sa copie disque était rejouée hors réseau.
 */
export const SHARED_LOCATIONS_QUERY_KEY = [HORS_DISQUE_PREFIXE, 'relations', 'locations'] as const;

/** Un rattrapage dit SON emprise et l'instant (horloge locale) où il est parti : il fait foi dans cette emprise, à cet instant. */
export type SharedLocationsSnapshot = { readonly items: readonly SharedLocation[]; readonly ended: readonly SharedLocationEndedItem[]; readonly bbox: GeoBbox; readonly requestedAt: number };

/** `includeEnded` : le rattrapage du monde de la carte unifiée demande aussi les partages finis (le rail les estompe). */
export function sharedLocationsQueryOptions(deps: SharedLocationDeps, bbox: GeoBbox, options: { readonly includeEnded?: boolean } = {}) {
  return {
    queryKey: [...SHARED_LOCATIONS_QUERY_KEY, bboxQuery(bbox), options.includeEnded === true ? 'ended' : 'live'] as const,
    queryFn: async ({ signal }: { readonly signal?: AbortSignal }): Promise<SharedLocationsSnapshot> => {
      const requestedAt = Date.now();
      const served = unwrap(await loadSharedLocationsServed({ ...deps, bbox, ...(options.includeEnded === true ? { includeEnded: true } : {}), ...(signal === undefined ? {} : { signal }) }));
      return { ...served, bbox, requestedAt };
    },
  };
}
