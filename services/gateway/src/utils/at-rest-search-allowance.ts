/**
 * LE DROIT D'UN COMPTE AUX LONGS BALAYAGES (#14367).
 *
 * Une recherche ouvre 2 000 messages chiffrés au repos ; sans résultat, elle en
 * ouvre jusqu'à 10 000 plutôt que de rendre une page vide. Ce surcoût a son
 * propre débit, par compte. Épuisé, il ne refuse rien : la recherche s'arrête
 * au plafond ordinaire et dit qu'il reste à chercher.
 */
import type { FastifyInstance } from 'fastify';
import { createCustomRateLimiter, type RateLimiter } from './rate-limiter';

export const LONG_SCANS_PER_MINUTE = 20;

/** Un seau par SERVEUR : sans Redis, chaque limiteur a sa mémoire, et les routes ne le partageraient plus. */
const LIMITERS = new WeakMap<object, RateLimiter>();

const limiterOf = (fastify: FastifyInstance): RateLimiter => {
  const existing = LIMITERS.get(fastify.server);
  if (existing) return existing;
  const created = createCustomRateLimiter(
    { max: LONG_SCANS_PER_MINUTE, windowMs: 60_000, keyPrefix: 'search:at-rest:long' },
    fastify.redis ?? undefined,
  );
  LIMITERS.set(fastify.server, created);
  return created;
};

/** Demandé une fois par long balayage ; débite et dit s'il est permis. Sans lecteur nommé, aucun long balayage : il puiserait dans un seau commun. */
export const longScanAllowance = (fastify: FastifyInstance, readerId: string | undefined): (() => Promise<boolean>) =>
  async () => {
    if (!readerId) return false;
    const verdict = await limiterOf(fastify).consume(`reader:${readerId}`, 1);
    return verdict?.retryAfter === undefined;
  };
