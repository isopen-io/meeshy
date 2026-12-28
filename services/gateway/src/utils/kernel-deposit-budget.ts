/**
 * Les seaux de débit des dépôts du Kernel (#25158), par compte. Bornes de
 * RESSOURCE : quand Redis ne répond plus, la mémoire du processus compte à sa
 * place. Un refus mène au parcours du code, jamais à une impasse.
 */
import type { FastifyInstance } from 'fastify';
import { KERNEL_DEPOSIT_LIMITS } from '@meeshy/shared/types/kernel-deposit';
import { createCustomRateLimiter } from './rate-limiter';

const HOUR_MS = 60 * 60 * 1000;

/** Rend les secondes à attendre, ou 0 quand la place est prise. */
type Spend = (userId: string) => Promise<number>;

function bucket(redis: FastifyInstance['redis'], config: { readonly max: number; readonly windowMs: number; readonly keyPrefix: string }): Spend {
  const shared = createCustomRateLimiter(config, redis ?? undefined);
  const local = createCustomRateLimiter(config);
  return async (userId) => {
    const place = (await shared.consume(userId, 1)) ?? (await local.consume(userId, 1));
    return place?.retryAfter === undefined ? 0 : Math.max(1, place.retryAfter);
  };
}

export type KernelDepositBudget = { readonly spendToken: Spend; readonly spendKeyWrite: Spend };

export function kernelDepositBudget({ redis }: Pick<FastifyInstance, 'redis'>): KernelDepositBudget {
  const { tokensPerHour, tokensPerDay, keyWritesPerHour } = KERNEL_DEPOSIT_LIMITS;
  const hour = bucket(redis, { max: tokensPerHour, windowMs: HOUR_MS, keyPrefix: 'kernel:deposit:tokens:h' });
  const day = bucket(redis, { max: tokensPerDay, windowMs: 24 * HOUR_MS, keyPrefix: 'kernel:deposit:tokens:d' });
  return {
    // Le jour ne se débite que si l'heure accepte : une demande refusée ne lui coûte rien.
    spendToken: async (userId) => (await hour(userId)) || day(userId),
    spendKeyWrite: bucket(redis, { max: keyWritesPerHour, windowMs: HOUR_MS, keyPrefix: 'kernel:deposit:keys:h' }),
  };
}
