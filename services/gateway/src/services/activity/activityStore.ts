/**
 * MES PAS DU JOUR au repos (#18750, SAN-04) : la seule valeur ARRONDIE du jour courant, SCELLÉE par
 * `secret-at-rest` et liée au compte, avec les Sangs à qui elle est servie. Une seule clé, réécrite quand
 * la valeur change, qui vit au plus jusqu'à minuit local + 2 h (jamais deux jours) : AUCUN historique,
 * aucune heure par heure. Les clés sont NOMMÉES par un pseudonyme (HMAC) : aucune ne porte l'identifiant.
 */
import { activityEndsAt, type ActivityRecord } from '@meeshy/shared/utils/activity';
import { openSecret, sealedPseudonym, sealSecret } from '../../utils/secret-at-rest';
import { withCacheLock, type ReachabilityCache } from '../phoneReachability/phoneReachabilityStore';

export type ActivityCache = ReachabilityCache;

export type StoredActivity = ActivityRecord & {
  /** La valeur PUBLIÉE, seule servie aux lecteurs : elle suit la valeur rangée à cadence grossière (audit #18750). */
  readonly published: ActivityRecord;
  /** Les lecteurs à qui l'état est servi : eux seuls reçoivent son effacement. */
  readonly servedTo: readonly string[];
};

const id = (userId: string): string => userId.toLowerCase();
const nameOf = (userId: string): string => sealedPseudonym('activity.key', userId);
const stateKey = (userId: string): string => `activity:state:${nameOf(userId)}`;
const lockKey = (userId: string): string => `activity:lock:${nameOf(userId)}`;
const contextOf = (userId: string): string => `Activity.state:${id(userId)}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null);

function recordFrom(value: Record<string, unknown>): ActivityRecord | null {
  const day = text(value.day);
  const timeZone = text(value.timeZone);
  const changedAt = text(value.changedAt);
  const steps = count(value.steps);
  if (day === null || timeZone === null || changedAt === null || steps === null) return null;
  return { day, steps, distanceMeters: count(value.distanceMeters), timeZone, changedAt };
}

function parse(raw: string): StoredActivity | null {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value)) return null;
  const record = recordFrom(value);
  if (record === null) return null;
  const published = (isRecord(value.published) ? recordFrom(value.published) : null) ?? record;
  const servedTo = Array.isArray(value.servedTo) ? value.servedTo.filter((v): v is string => text(v) !== null) : [];
  return { ...record, published, servedTo };
}

const ttlSeconds = (record: ActivityRecord, now: number): number => Math.max(1, Math.ceil((activityEndsAt(record) - now) / 1000));

/** Sans clé de scellement dans un environnement servi, LÈVE : rien n'est rangé en clair. */
export async function storeActivity(cache: ActivityCache, userId: string, record: StoredActivity, now: number): Promise<void> {
  await cache.set(stateKey(userId), sealSecret(JSON.stringify(record), contextOf(userId)), ttlSeconds(record, now));
}

/** L'état rangé, ou `null` (absent, illisible, scellé pour un autre compte). L'expiration se juge chez l'appelant. */
export async function readActivity(cache: ActivityCache, userId: string): Promise<StoredActivity | null> {
  const stored = await cache.get(stateKey(userId));
  if (stored === null) return null;
  try {
    return parse(openSecret(stored, contextOf(userId)));
  } catch {
    return null;
  }
}

export async function clearActivity(cache: ActivityCache, userId: string): Promise<void> {
  await cache.del(stateKey(userId));
}

export function withActivityLock<T>(cache: ActivityCache, userId: string, run: () => Promise<T>): Promise<T> {
  return withCacheLock(cache, lockKey(userId), run);
}
