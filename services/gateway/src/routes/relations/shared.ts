import type { FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { createCustomRateLimiter } from '../../utils/rate-limiter.js';
import { createHash } from 'node:crypto';
import { callerRateKey } from '../../utils/client-rate-key';
import { sealedPseudonym } from '../../utils/secret-at-rest';
import { sendBadRequest, sendError } from '../../utils/response';

/** Un identifiant MongoDB : 24 caractères hexadécimaux. */
export const OBJECT_ID = /^[0-9a-f]{24}$/i;

export const userIdParams = {
  type: 'object',
  required: ['userId'],
  properties: { userId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
} as const;

/**
 * Le lien tel que les clients le lisent (`RelationLinkView`) — déclaré CHAMP PAR CHAMP :
 * un champ non déclaré est supprimé par le sérialiseur, et un champ déclaré est un
 * champ SERVI. Ni nom, ni présence, ni cool-down n'y figurent, par construction.
 */
export const relationLinkSchema = {
  type: 'object',
  properties: {
    userId: { type: 'string' },
    effectiveLevel: { type: 'string' },
    grantedByMe: { type: 'string' },
    since: { type: 'string', nullable: true },
    progress: {
      type: 'object',
      properties: {
        activeWeeks: { type: 'number' },
        needed: { type: 'number', nullable: true },
        missing: { type: 'array', items: { type: 'string' } },
      },
    },
    eligibleFor: { type: 'string', nullable: true },
  },
} as const;

/**
 * Le lien de la LISTE (`GET /relations`) : `relationLinkSchema` plus `identity` (#19401), additif et
 * demandé (`?expand=identity`). Quatre champs, déclarés un à un : un champ voisin chargé par erreur
 * (présence, pays, fuseau) est supprimé par le sérialiseur.
 */
export const relationListLinkSchema = {
  type: 'object',
  properties: {
    ...relationLinkSchema.properties,
    identity: {
      type: 'object',
      properties: {
        username: { type: 'string' },
        displayName: { type: 'string', nullable: true },
        avatar: { type: 'string', nullable: true },
        avatarRing: {
          type: 'object',
          nullable: true,
          properties: { pack: { type: 'string' }, item: { type: 'string' }, origin: { type: 'string' }, contract: { type: 'string', nullable: true } },
        },
      },
    },
  },
} as const;

export const errorResponses = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  404: errorResponseSchema,
  409: errorResponseSchema,
  426: errorResponseSchema,
  429: errorResponseSchema,
  500: errorResponseSchema,
} as const;

export const relationLimiter = (fastify: { redis?: unknown }, keyPrefix: string, max: number) =>
  createCustomRateLimiter(
    { max, windowMs: 60_000, keyPrefix, message: 'Trop de requêtes. Patientez une minute.', keyGenerator: callerRateKey },
    (fastify.redis ?? undefined) as never,
  );

/**
 * Le nom d'appelant d'un limiteur de SANTÉ (chute, malaise) : un pseudonyme, jamais `user:<id>` — la clé
 * Redis d'un seau dirait sinon, en clair et pendant sa fenêtre, « ce compte vient d'agir sur sa santé ».
 * Sans clé de pseudonymisation (environnement mal configuré), une empreinte plutôt que l'identifiant.
 */
const sealedCallerRateKey = (request: FastifyRequest): string => {
  const caller = callerRateKey(request);
  try {
    return sealedPseudonym('rate.sealed-caller', caller);
  } catch {
    return createHash('sha256').update(`rate.sealed-caller:${caller}`).digest('hex');
  }
};

/**
 * Le limiteur d'une route de SANTÉ : même fenêtre que `relationLimiter`, sous un préfixe NEUTRE (`me:hs<n>:…`,
 * qui ne dit ni la chute ni le malaise) et un appelant pseudonymisé (F2, audit de #18749).
 */
export const sealedRelationLimiter = (fastify: { redis?: unknown }, neutralPrefix: `me:hs${number}:${string}`, max: number) =>
  createCustomRateLimiter(
    { max, windowMs: 60_000, keyPrefix: neutralPrefix, message: 'Trop de requêtes. Patientez une minute.', keyGenerator: sealedCallerRateKey },
    (fastify.redis ?? undefined) as never,
  );

/** L'autre personne de la route : un identifiant lisible, en minuscules (casse libre d'un ObjectId), qui n'est pas soi. */
export function otherUserOf(request: FastifyRequest<{ Params: { userId: string } }>, reply: FastifyReply): string | null {
  const otherId = request.params.userId.toLowerCase();
  if (!OBJECT_ID.test(otherId) || otherId === request.user!.userId.toLowerCase()) {
    sendBadRequest(reply, 'Identifiant invalide');
    return null;
  }
  return otherId;
}

export const sendCoded = (reply: FastifyReply, status: number, message: string, code: string) =>
  sendError(reply, status, message, { code });
