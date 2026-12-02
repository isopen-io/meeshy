/**
 * LE MODE DE DÉPLACEMENT d'un émetteur, au repos (#18742) : le dernier mode rapporté, SCELLÉ par
 * `secret-at-rest` et lié au compte, avec les lecteurs à qui il a été servi. AUCUN historique : une seule
 * clé, réécrite à chaque rapport, qui vit jusqu'à l'expiration SERVIE de l'état (30 min en mouvement,
 * 6 h immobile, depuis le DERNIER rapport) — un rattrapage ne repousse pas son expiration.
 */
import { MOTION_MODES, type MotionMode } from '@meeshy/shared/types/motion';
import { motionTtlMinutes, type MotionRecord } from '@meeshy/shared/utils/motion';
import { openSecret, sealSecret } from '../../utils/secret-at-rest';
import { withCacheLock, type ReachabilityCache } from '../phoneReachability/phoneReachabilityStore';

export type MotionCache = ReachabilityCache;

export type StoredMotion = MotionRecord & {
  /** Les lecteurs à qui l'état a été servi : qui en sort reçoit son effacement, et eux seuls. */
  readonly servedTo: readonly string[];
};

const id = (userId: string): string => userId.toLowerCase();
const stateKey = (userId: string): string => `motion:state:${id(userId)}`;
const contextOf = (userId: string): string => `Motion.state:${id(userId)}`;
const lockKey = (userId: string): string => `motion:lock:${id(userId)}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
const isMode = (value: unknown): value is MotionMode => (MOTION_MODES as readonly unknown[]).includes(value);

function parse(raw: string): StoredMotion | null {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value) || !isMode(value.mode)) return null;
  const since = text(value.since);
  const reportedAt = text(value.reportedAt);
  if (since === null || reportedAt === null) return null;
  const servedTo = Array.isArray(value.servedTo) ? value.servedTo.filter((v): v is string => text(v) !== null) : [];
  return { mode: value.mode, since, reportedAt, servedTo };
}

/** Les secondes qui restent avant la fin de vie de l'état, plus une minute d'arrondi (au moins une). */
const secondsLeft = (record: StoredMotion, now: number): number =>
  Math.max(1, Math.ceil((Date.parse(record.reportedAt) + (motionTtlMinutes(record.mode) + 1) * 60_000 - now) / 1000));

/** Sans clé de scellement dans un environnement servi, LÈVE : rien n'est rangé en clair. */
export async function storeMotion(cache: MotionCache, userId: string, record: StoredMotion, now: number): Promise<void> {
  await cache.set(stateKey(userId), sealSecret(JSON.stringify(record), contextOf(userId)), secondsLeft(record, now));
}

/** L'état rangé, ou `null` (absent, expiré, illisible, scellé pour un autre compte). */
export async function readMotion(cache: MotionCache, userId: string): Promise<StoredMotion | null> {
  const stored = await cache.get(stateKey(userId));
  if (stored === null) return null;
  try {
    return parse(openSecret(stored, contextOf(userId)));
  } catch {
    return null;
  }
}

export async function clearMotion(cache: MotionCache, userId: string): Promise<void> {
  await cache.del(stateKey(userId));
}

export function withMotionLock<T>(cache: MotionCache, userId: string, run: () => Promise<T>): Promise<T> {
  return withCacheLock(cache, lockKey(userId), run);
}
