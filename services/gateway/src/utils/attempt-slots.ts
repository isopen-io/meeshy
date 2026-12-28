import type { CacheStore } from '../services/CacheStore';

type SlotStore = Pick<CacheStore, 'setnx'>;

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
