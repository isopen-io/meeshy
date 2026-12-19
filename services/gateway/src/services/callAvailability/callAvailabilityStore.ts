/**
 * LE STATUT « DISPO POUR UN APPEL » au repos (#18743) : la pose et sa fin, SCELLÉES par `secret-at-rest` et
 * liées au compte, avec les lecteurs à qui il est servi et ceux qui en ont reçu le push. Vit jusqu'à sa fin
 * annoncée (12 h au plus) : AUCUN historique.
 *
 * À côté, les POSES poussées des dernières 24 h (le plafond anti-abus) et la marque de bannière livrée,
 * scellées elles aussi. Toutes les clés sont NOMMÉES par un pseudonyme (HMAC) : aucune ne porte l'identifiant.
 */
import { CALL_AVAILABILITY_CONFIG } from '@meeshy/shared/types/call-availability';
import type { CallAvailabilityRecord } from '@meeshy/shared/utils/call-availability';
import { openSecret, sealedPseudonym, sealSecret } from '../../utils/secret-at-rest';
import { withCacheLock, type ReachabilityCache } from '../phoneReachability/phoneReachabilityStore';

export type CallAvailabilityCache = ReachabilityCache;

export type StoredCallAvailability = CallAvailabilityRecord & {
  /** Les lecteurs à qui le statut est servi : eux seuls reçoivent son effacement. */
  readonly servedTo: readonly string[];
  /** Ceux parmi `servedTo` à qui le push a VRAIMENT été livré : eux seuls reçoivent la fin. */
  readonly pushedTo: readonly string[];
};

const id = (userId: string): string => userId.toLowerCase();
const nameOf = (userId: string): string => sealedPseudonym('call-availability.key', userId);
const stateKey = (userId: string): string => `cavail:state:${nameOf(userId)}`;
const openingsKey = (userId: string): string => `cavail:pushed:${nameOf(userId)}`;
const lockKey = (userId: string): string => `cavail:lock:${nameOf(userId)}`;
const bannerKey = (emitterId: string, readerId: string): string => `cavail:banner:${nameOf(emitterId)}:${nameOf(readerId)}`;
const contextOf = (userId: string): string => `CallAvailability.state:${id(userId)}`;
const openingsContextOf = (userId: string): string => `CallAvailability.pushed:${id(userId)}`;
const bannerContextOf = (emitterId: string, readerId: string): string => `CallAvailability.banner:${id(emitterId)}:${id(readerId)}`;
const DAY_SECONDS = 24 * 60 * 60;
const MAX_SECONDS = CALL_AVAILABILITY_CONFIG.eveningMaxMinutes * 60;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
const ids = (value: unknown): readonly string[] => (Array.isArray(value) ? value.filter((v): v is string => text(v) !== null) : []);

async function readSealed(cache: CallAvailabilityCache, key: string, context: string): Promise<unknown> {
  const stored = await cache.get(key);
  if (stored === null) return null;
  try {
    return JSON.parse(openSecret(stored, context));
  } catch {
    return null;
  }
}

const ttlSeconds = (record: CallAvailabilityRecord, now: number): number => Math.max(1, Math.min(MAX_SECONDS, Math.ceil((Date.parse(record.until) - now) / 1000)));

/** Sans clé de scellement dans un environnement servi, LÈVE : rien n'est rangé en clair. */
export async function storeCallAvailability(cache: CallAvailabilityCache, userId: string, record: StoredCallAvailability, now: number): Promise<void> {
  await cache.set(stateKey(userId), sealSecret(JSON.stringify(record), contextOf(userId)), ttlSeconds(record, now));
}

/** Le statut rangé, ou `null` (absent, illisible, scellé pour un autre compte). La fin se juge chez l'appelant. */
export async function readStoredCallAvailability(cache: CallAvailabilityCache, userId: string): Promise<StoredCallAvailability | null> {
  const value = await readSealed(cache, stateKey(userId), contextOf(userId));
  if (!isRecord(value)) return null;
  const since = text(value.since);
  const until = text(value.until);
  if (since === null || until === null) return null;
  return { since, until, servedTo: ids(value.servedTo), pushedTo: ids(value.pushedTo) };
}

export async function deleteStoredCallAvailability(cache: CallAvailabilityCache, userId: string): Promise<void> {
  await cache.del(stateKey(userId));
}

/** Les poses poussées des dernières 24 h, pour le plafond anti-abus. */
export async function readCallAvailabilityOpenings(cache: CallAvailabilityCache, userId: string): Promise<readonly string[]> {
  return ids(await readSealed(cache, openingsKey(userId), openingsContextOf(userId)));
}

export async function storeCallAvailabilityOpenings(cache: CallAvailabilityCache, userId: string, openings: readonly string[]): Promise<void> {
  await cache.set(openingsKey(userId), sealSecret(JSON.stringify(openings), openingsContextOf(userId)), DAY_SECONDS);
}

/**
 * La BANNIÈRE livrée à un lecteur pour une pose, rangée SANS verrou juste après le push : l'extinction la
 * retrouve même quand l'inscription sous verrou n'a pas pu se faire. Liée au DÉBUT de la pose.
 */
export async function markCallAvailabilityBanner(
  cache: CallAvailabilityCache,
  params: { readonly emitterId: string; readonly readerId: string; readonly record: CallAvailabilityRecord; readonly now: number },
): Promise<void> {
  const value = sealSecret(params.record.since, bannerContextOf(params.emitterId, params.readerId));
  await cache.set(bannerKey(params.emitterId, params.readerId), value, ttlSeconds(params.record, params.now));
}

/** La bannière livrée pour CETTE pose ? Une marque d'une pose antérieure ne compte pas. */
export async function hasCallAvailabilityBanner(
  cache: CallAvailabilityCache,
  params: { readonly emitterId: string; readonly readerId: string; readonly record: CallAvailabilityRecord },
): Promise<boolean> {
  const stored = await cache.get(bannerKey(params.emitterId, params.readerId));
  if (stored === null) return false;
  try {
    return openSecret(stored, bannerContextOf(params.emitterId, params.readerId)) === params.record.since;
  } catch {
    return false;
  }
}

export async function forgetCallAvailabilityBanner(cache: CallAvailabilityCache, emitterId: string, readerId: string): Promise<void> {
  await cache.del(bannerKey(emitterId, readerId));
}

export function withCallAvailabilityLock<T>(cache: CallAvailabilityCache, userId: string, run: () => Promise<T>): Promise<T> {
  return withCacheLock(cache, lockKey(userId), run);
}
