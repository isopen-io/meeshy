import type { CacheStore } from '../services/CacheStore';
import { enhancedLogger } from './logger-enhanced';

const logger = enhancedLogger.child({ module: 'AttemptSlots' });

type SlotStore = { setnx(key: string, value: string, ttlSeconds: number): Promise<boolean> };

/**
 * Prend l'un des `max` essais de `scope` et rend son rang, ou `null` quand ils sont tous pris.
 *
 * Chaque essai est une clé posée par `SET NX` : deux requêtes simultanées ne prennent jamais le même, là où un
 * compteur lu puis réécrit laisse passer toutes celles qui l'ont lu avant la première écriture. L'essai se prend
 * AVANT de comparer le code, et se perd même si le processus s'arrête entre les deux.
 */
export async function claimAttempt(store: SlotStore, scope: string, max: number, ttlSeconds: number): Promise<number | null> {
  for (let rank = 1; rank <= max; rank += 1) {
    if (await store.setnx(`${scope}:${rank}`, '1', ttlSeconds)) return rank;
  }
  return null;
}

/** Rend l'essai `rank` de `scope`, pris par `claimAttempt` et finalement sans emploi. */
export async function releaseAttempt(store: Pick<CacheStore, 'del'>, scope: string, rank: number): Promise<void> {
  await store.del(`${scope}:${rank}`);
}

export type AttemptLimit = { readonly scope: string; readonly max: number; readonly ttlSeconds: number };

export type AttemptsClaim = {
  readonly admitted: boolean;
  /** Les limites où il ne reste rien : celle qui refuse, ou celles dont le dernier essai vient d'être pris. */
  readonly exhausted: readonly AttemptLimit[];
  /** Rend les essais pris, quand ils sont finalement sans emploi. */
  readonly release: () => Promise<void>;
};

/**
 * Prend un essai dans CHACUNE de ces limites, ou n'en garde aucun dès que l'une est pleine : une demande refusée ne
 * prolonge rien. LÈVE quand Redis est configuré et n'a pas répondu.
 */
export async function claimEveryAttempt(
  cache: Pick<CacheStore, 'setnxStrict' | 'del'>,
  limits: readonly AttemptLimit[],
): Promise<AttemptsClaim> {
  const store: SlotStore = { setnx: (key, value, ttlSeconds) => cache.setnxStrict(key, value, ttlSeconds) };
  const taken: Array<{ readonly limit: AttemptLimit; readonly rank: number }> = [];
  const release = async () => {
    const outcomes = await Promise.allSettled(taken.map(({ limit, rank }) => releaseAttempt(cache, limit.scope, rank)));
    if (outcomes.some(({ status }) => status === 'rejected')) logger.warn('essais non rendus, ils expireront seuls');
  };
  try {
    for (const limit of limits) {
      const rank = await claimAttempt(store, limit.scope, limit.max, limit.ttlSeconds);
      if (rank === null) {
        await release();
        return { admitted: false, exhausted: [limit], release: async () => undefined };
      }
      taken.push({ limit, rank });
    }
    return { admitted: true, exhausted: taken.filter(({ limit, rank }) => rank === limit.max).map(({ limit }) => limit), release };
  } catch (error) {
    await release();
    throw error;
  }
}
