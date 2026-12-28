import type { FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { RateLimiter } from './rate-limiter';
import { phoneRateLimitKey } from './phone-lookup';

const HOUR_MS = 60 * 60 * 1000;
const QUARTER_MS = 15 * 60 * 1000;
const byIp = (request: FastifyRequest): string => `ip:${request.ip || 'unknown'}`;
const byPhone = (request: FastifyRequest): string =>
  phoneRateLimitKey((request.body as { phoneNumber?: unknown } | undefined)?.phoneNumber);

/**
 * Les plafonds de `POST /auth/send-phone-code` et `POST /auth/verify-phone`, par
 * adresse IP et par numéro. La fenêtre d'essai (15 min) dépasse la vie d'un code
 * (10 min) : cinq essais au plus par code.
 */
export function phoneCodeGuards(redis?: Redis) {
  const guard = (scope: string, max: number, windowMs: number, keyGenerator: (request: FastifyRequest) => string, message: string) =>
    new RateLimiter({ max, windowMs, keyPrefix: `auth:phone-code:${scope}`, message, keyGenerator }, redis).middleware();
  const tooManySends = 'Trop de codes demandés. Veuillez réessayer dans une heure.';
  const tooManyAttempts = 'Trop de tentatives de vérification. Veuillez réessayer dans 15 minutes.';
  return {
    send: [guard('send:ip', 10, HOUR_MS, byIp, tooManySends), guard('send:phone', 3, HOUR_MS, byPhone, tooManySends)],
    verify: [guard('verify:ip', 20, QUARTER_MS, byIp, tooManyAttempts), guard('verify:phone', 5, QUARTER_MS, byPhone, tooManyAttempts)],
  };
}
