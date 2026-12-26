import type { CacheStore } from '../services/CacheStore';

/** Ce qu'il faut pour marquer une passe. `CacheStore` le tient. */
export type PeriodMarkStore = Pick<CacheStore, 'setnx' | 'set' | 'del'>;

const CLAIM_SECONDS = 3_600;

/**
 * Une passe coûteuse, une fois par période, redémarrages et autres passerelles
 * compris (#26468). La marque vit dans Redis : perdue, la passe se rejoue, donc
 * `run` doit être sans danger à rejouer.
 *
 * `run` dit si elle est allée au bout. Sinon, ou si elle échoue, la marque est
 * rendue ; un processus tué en pleine passe la laisse expirer en une heure.
 * Rend faux quand la passe était déjà faite.
 */
export async function runOncePerPeriod(params: {
  readonly store: PeriodMarkStore;
  readonly key: string;
  readonly periodSeconds: number;
  readonly run: () => Promise<boolean>;
}): Promise<boolean> {
  const { store, key, periodSeconds, run } = params;
  if (!(await store.setnx(key, 'running', Math.min(CLAIM_SECONDS, periodSeconds)))) return false;
  let complete = false;
  try {
    complete = await run();
  } finally {
    if (complete) await store.set(key, 'done', periodSeconds);
    else await store.del(key);
  }
  return true;
}
