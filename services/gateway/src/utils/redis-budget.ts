import type { Redis } from 'ioredis';

/**
 * Compte `by` sur une fenêtre fixe et rend le total.
 *
 * L'incrément et l'échéance partent dans la même transaction, et l'échéance à CHAQUE appel : posée au
 * seul premier, une pose ratée faisait un compteur sans fin. `NX` ne repousse jamais une fenêtre
 * ouverte, et rend son échéance à une clé qui l'avait perdue.
 */
export async function consumeBudget(redis: Pick<Redis, 'multi'>, key: string, by: number, ttlSeconds: number): Promise<number> {
  const replies = await redis.multi().incrby(key, by).expire(key, ttlSeconds, 'NX').exec();
  const [error, total] = replies?.[0] ?? [new Error('budget counter: no reply'), null];
  if (error || typeof total !== 'number') throw error ?? new Error('budget counter: unexpected reply');
  return total;
}
