import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { RateLimiter } from './rate-limiter';

type Caller = { readonly authContext?: { readonly userId?: string }; readonly user?: { readonly userId?: string }; readonly ip: string };

/**
 * Le plafond des gestes qui redemandent le mot de passe à une session ouverte
 * (pseudo, mot de passe, suppression du compte) : UN seau par compte, pour qu'un
 * jeton volé ne devine pas le mot de passe en alternant les adresses.
 */
export const passwordConfirmGuard = (redis?: Redis) =>
  new RateLimiter(
    {
      max: 10,
      windowMs: 10 * 60 * 1000,
      keyPrefix: 'auth:password-confirm',
      message: 'Trop de tentatives. Veuillez réessayer dans 10 minutes.',
      keyGenerator: (request) => {
        const caller = request as unknown as Caller;
        return `user:${caller.authContext?.userId ?? caller.user?.userId ?? caller.ip}`;
      },
    },
    redis,
  ).middleware();

/** Le même seau, sur une route où le mot de passe est FACULTATIF : seul un essai de mot de passe y compte. */
export const optionalPasswordConfirmGuard = (redis?: Redis) => {
  const guard = passwordConfirmGuard(redis);
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const { currentPassword } = (request.body ?? {}) as { readonly currentPassword?: unknown };
    if (currentPassword !== undefined) await guard(request, reply);
  };
};
