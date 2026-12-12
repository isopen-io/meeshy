import type { FastifyRequest } from 'fastify';
import { callerRateKey } from '../../utils/client-rate-key';

/**
 * Le débit des deux portes qui disent si un identifiant LISIBLE de communauté
 * est pris (#23541) : `GET /communities/check-identifier/:identifier`
 * (`available: false`) et `POST /communities` (409). Une communauté privée ne
 * se révèle plus par son ObjectId (#21978) ; par le nom qu'on devine, elle se
 * révèle encore — la disponibilité est nécessaire à la création, comme un nom
 * d'utilisateur. La réponse reste, la SONDE est bornée, par compte.
 *
 * - Vérification : 30 par 10 minutes. Le client Android vérifie après 400 ms
 *   de pause dans la frappe : une création ordinaire en fait quelques-unes.
 *   Fail-FERMÉ : ce débit est la seule borne de l'oracle, et un client qui
 *   reçoit un refus laisse la création décider (Android revient à « non vérifié »).
 * - Création : 10 par heure. Fail-OUVERT : une panne du compteur ne doit pas
 *   fermer la création de communautés, et le 409 n'y est qu'un bit par appel.
 */
export const COMMUNITY_IDENTIFIER_PROBE_RATE = { max: 30, timeWindow: '10 minutes' } as const;
export const COMMUNITY_CREATION_RATE = { max: 10, timeWindow: '1 hour' } as const;

type Rate = { readonly max: number; readonly timeWindow: string };

export function communityIdentifierRateLimit(bucket: string, rate: Rate, sensDeLEchec: 'ferme' | 'ouvert') {
  return {
    ...rate,
    hook: 'preHandler' as const,
    skipOnError: sensDeLEchec === 'ouvert',
    keyGenerator: (request: FastifyRequest) => `communities:${bucket}:${callerRateKey(request)}`,
    errorResponseBuilder: () => ({
      success: false,
      statusCode: 429,
      error: 'Too many requests (communities). Please try again later.',
      code: 'RATE_LIMIT_EXCEEDED',
    }),
  };
}
