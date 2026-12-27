import type { FastifyInstance, FastifyRequest } from 'fastify';
import { callerRateKey } from '../../utils/client-rate-key';
import { createCustomRateLimiter } from '../../utils/rate-limiter.js';

export const REPLY_PREVIEW_PAGES_PER_MINUTE = 60;

/**
 * Joindre les premières réponses coûte une recherche par racine, soit jusqu'à une page entière (#26655). Au-delà du
 * budget du compte, la page part SANS aperçu, jamais en 429 : le client lit alors la route des réponses.
 */
export function replyPreviewBudget(fastify: FastifyInstance): (request: FastifyRequest, asked: number) => Promise<number> {
  const limiter = createCustomRateLimiter(
    { max: REPLY_PREVIEW_PAGES_PER_MINUTE, windowMs: 60_000, keyPrefix: 'post:reply-previews:u', message: 'Trop de requêtes. Patientez une minute.', keyGenerator: callerRateKey },
    fastify.redis ?? undefined,
  );
  return async (request, asked) => {
    if (asked === 0) return 0;
    const verdict = await limiter.consume(limiter.keyFor(request), 1);
    return verdict?.retryAfter === undefined ? asked : 0;
  };
}
