/**
 * LA DISTANCE SERVIE d'une PAIRE de Sangs, au repos (#18752) : pour chacun des deux lecteurs, l'état qui
 * lui a été servi — rien d'autre. Une clé par paire, SCELLÉE par `secret-at-rest` et liée à la paire,
 * qui vit jusqu'à la dernière expiration servie : ni position, ni historique, ni journal des distances.
 * C'est aussi le registre « servi à » : seul un lecteur qui y figure reçoit un effacement.
 */
import { bloodDistanceStateSchema, type BloodDistanceState } from '@meeshy/shared/types/blood-distance';
import { openSecret, sealSecret } from '../../utils/secret-at-rest';
import { withCacheLock, type ReachabilityCache } from '../phoneReachability/phoneReachabilityStore';

export type BloodDistanceCache = ReachabilityCache;

/** Par lecteur, l'état qui lui a été servi (son `userId` est l'autre membre de la paire). */
export type StoredBloodDistance = { readonly served: Readonly<Record<string, BloodDistanceState>> };

const pairOf = (a: string, b: string): string => [a.toLowerCase(), b.toLowerCase()].sort().join(':');
const stateKey = (a: string, b: string): string => `blood-distance:pair:${pairOf(a, b)}`;
const lockKey = (a: string, b: string): string => `blood-distance:lock:${pairOf(a, b)}`;
const contextOf = (a: string, b: string): string => `BloodDistance.pair:${pairOf(a, b)}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function parse(raw: string): StoredBloodDistance | null {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value) || !isRecord(value.served)) return null;
  const served = Object.entries(value.served).flatMap(([readerId, state]) => {
    const parsed = bloodDistanceStateSchema.safeParse(state);
    return parsed.success ? [[readerId, parsed.data] as const] : [];
  });
  return { served: Object.fromEntries(served) };
}

/** L'état rangé, ou `null` (absent, illisible, scellé pour une autre paire). */
export async function readBloodDistance(cache: BloodDistanceCache, a: string, b: string): Promise<StoredBloodDistance | null> {
  const stored = await cache.get(stateKey(a, b));
  if (stored === null) return null;
  try {
    return parse(openSecret(stored, contextOf(a, b)));
  } catch {
    return null;
  }
}

/** Range la paire jusqu'à sa dernière expiration servie (plus une minute) ; vide, la clé disparaît. Sans clé de scellement servie, LÈVE. */
export async function storeBloodDistance(cache: BloodDistanceCache, a: string, b: string, record: StoredBloodDistance, now: number): Promise<void> {
  const states = Object.values(record.served);
  if (states.length === 0) {
    await cache.del(stateKey(a, b));
    return;
  }
  const until = Math.max(...states.map((state) => Date.parse(state.expiresAt)));
  const seconds = Math.max(1, Math.ceil((until + 60_000 - now) / 1000));
  await cache.set(stateKey(a, b), sealSecret(JSON.stringify(record), contextOf(a, b)), seconds);
}

/** Sérialise les pas d'UNE paire à travers la flotte. LÈVE (`ReachabilityBusyError`) quand le verrou reste pris. */
export function withBloodDistanceLock<T>(cache: BloodDistanceCache, a: string, b: string, run: () => Promise<T>): Promise<T> {
  return withCacheLock(cache, lockKey(a, b), run);
}

