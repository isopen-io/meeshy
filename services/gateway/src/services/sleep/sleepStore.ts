/**
 * L'ÉTAT DU SOMMEIL d'un émetteur, au repos (#18740) : le dernier état rapporté, SCELLÉ par
 * `secret-at-rest` et lié au compte, avec les lecteurs à qui il a été servi. AUCUN historique : une
 * seule clé, réécrite à chaque rapport, qui vit au plus `SLEEP_CONFIG.stateTtlMinutes` (16 h) depuis
 * le DERNIER rapport — un rattrapage ne repousse pas son expiration.
 */
import { SLEEP_CONFIG, SLEEP_SOURCES, SLEEP_STATES, type SleepSource, type SleepStateValue } from '@meeshy/shared/types/sleep';
import type { SleepRecord } from '@meeshy/shared/utils/sleep';
import { openSecret, sealSecret } from '../../utils/secret-at-rest';
import { withCacheLock, type ReachabilityCache } from '../phoneReachability/phoneReachabilityStore';

export type SleepCache = ReachabilityCache;

export type StoredSleep = SleepRecord & {
  /** Les lecteurs à qui l'état a été servi : qui en sort reçoit son effacement. */
  readonly servedTo: readonly string[];
};

const id = (userId: string): string => userId.toLowerCase();
const stateKey = (userId: string): string => `sleep:state:${id(userId)}`;
const contextOf = (userId: string): string => `Sleep.state:${id(userId)}`;
const lockKey = (userId: string): string => `sleep:lock:${id(userId)}`;
const wokeKey = (userId: string): string => `sleep:woke:${id(userId)}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
const isState = (value: unknown): value is SleepStateValue => (SLEEP_STATES as readonly unknown[]).includes(value);
const isSource = (value: unknown): value is SleepSource => (SLEEP_SOURCES as readonly unknown[]).includes(value);

function parse(raw: string): StoredSleep | null {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value) || !isState(value.state) || !isSource(value.source)) return null;
  const since = text(value.since);
  const reportedAt = text(value.reportedAt);
  if (since === null || reportedAt === null) return null;
  const servedTo = Array.isArray(value.servedTo) ? value.servedTo.filter((v): v is string => text(v) !== null) : [];
  return { state: value.state, since, source: value.source, reportedAt, servedTo };
}

/** Les secondes qui restent avant la fin de vie de l'état, comptées depuis son dernier rapport (au moins une). */
const secondsLeft = (record: StoredSleep, now: number): number =>
  Math.max(1, Math.ceil((Date.parse(record.reportedAt) + SLEEP_CONFIG.stateTtlMinutes * 60_000 - now) / 1000));

/** Sans clé de scellement dans un environnement servi, LÈVE : rien n'est rangé en clair. */
export async function storeSleep(cache: SleepCache, userId: string, record: StoredSleep, now: number): Promise<void> {
  await cache.set(stateKey(userId), sealSecret(JSON.stringify(record), contextOf(userId)), secondsLeft(record, now));
}

/** L'état rangé, ou `null` (absent, expiré, illisible, scellé pour un autre compte). */
export async function readSleep(cache: SleepCache, userId: string): Promise<StoredSleep | null> {
  const stored = await cache.get(stateKey(userId));
  if (stored === null) return null;
  try {
    return parse(openSecret(stored, contextOf(userId)));
  } catch {
    return null;
  }
}

export async function clearSleep(cache: SleepCache, userId: string): Promise<void> {
  await cache.del(stateKey(userId));
}

/** Prend la seule annonce de réveil de la fenêtre (`wakeAnnounceWindowMinutes`) : `true` une fois, puis `false`. */
export function takeWakeAnnouncement(cache: SleepCache, userId: string): Promise<boolean> {
  return cache.setnx(wokeKey(userId), '1', SLEEP_CONFIG.wakeAnnounceWindowMinutes * 60);
}

export async function forgetWakeAnnouncement(cache: SleepCache, userId: string): Promise<void> {
  await cache.del(wokeKey(userId));
}

export function withSleepLock<T>(cache: SleepCache, userId: string, run: () => Promise<T>): Promise<T> {
  return withCacheLock(cache, lockKey(userId), run);
}
