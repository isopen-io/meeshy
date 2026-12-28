/**
 * LE DÉBIT DES DEMANDES DE TRADUCTION SE COMPTE PAR CONTENU (C19, #26658).
 *
 * Un limiteur de route compte des REQUÊTES : un lot de vingt contenus n'y pèserait
 * qu'une fois, et grouper multiplierait le travail admis par vingt. Le même plafond
 * qu'avant (20 par minute et par compte) vaut donc pour les contenus, isolés ou
 * groupés, dans un seul compteur. Un lot qui dépasse garde ses premiers contenus ;
 * les suivants sont refusés un par un.
 *
 * Fermé en cas de panne (#4147) : un compteur qui ne répond pas n'admet rien.
 */
import type { FastifyInstance } from 'fastify';
import { createCustomRateLimiter, rateLimitDisabled } from '../utils/rate-limiter';

export const TRANSLATION_TARGETS_PER_MINUTE = 20;
const WINDOW_MS = 60_000;

export type TokensTaken = {
  /** Combien de contenus passent, les premiers du lot. */
  readonly admitted: number;
  /** Secondes à attendre pour les autres ; `null` quand tous passent. */
  readonly retryAfter: number | null;
};

export function translationTargetTokens(fastify: FastifyInstance) {
  const limiter = createCustomRateLimiter(
    { max: TRANSLATION_TARGETS_PER_MINUTE, windowMs: WINDOW_MS, keyPrefix: 'ratelimit:translation-requests' },
    fastify.redis ?? undefined,
  );

  return {
    take: async (userId: string, wanted: number): Promise<TokensTaken> => {
      if (rateLimitDisabled()) return { admitted: wanted, retryAfter: null };
      const verdicts = await Promise.all(Array.from({ length: wanted }, () => limiter.consume(userId, 1)));
      const admitted = verdicts.filter((verdict) => verdict !== null && verdict.retryAfter === undefined).length;
      if (admitted === wanted) return { admitted, retryAfter: null };
      const waits = verdicts.flatMap((verdict) => verdict?.retryAfter ?? []);
      return { admitted, retryAfter: Math.max(1, ...waits) };
    },
  };
}
