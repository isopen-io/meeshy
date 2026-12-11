/**
 * `GET /users/identities?ids=` — L'IDENTITÉ DES PERSONNES RÉDUITES, PAR LOT (#23242).
 *
 * Un client qui annonce `identity-ref` reçoit dans les listes des personnes
 * réduites à `{ id, identityVersion }` (`routes/conversations/list-identity-refs.ts`).
 * Il les résout dans son cache, et ne demande ici que les identités qu'il ne
 * connaît pas ou dont la version a changé.
 *
 * Ce que la route sert est EXACTEMENT ce que la réduction retire : pseudo, nom
 * affiché, avatar, contour, plus la version calculée sur ces champs servis —
 * la même que celle des listes, par construction (`servedPerson`).
 *
 * Les portes sont celles de la fiche (`servirProfilPublic`), dont elle ne sert
 * qu'une partie :
 * - un lecteur sans compte (invité de lien) ne lit rien, avant toute lecture ;
 * - une personne qui a BLOQUÉ le lecteur est ABSENTE de la réponse, comme un
 *   identifiant inconnu : les deux sont indiscernables ;
 * - aucune présence, aucun courriel, aucun rôle : le `select` ne les lit pas.
 *
 * La réponse ne dépend que de l'ENSEMBLE demandé (trié, dédoublonné), et part
 * sous ETag fort avec `Cache-Control: private, no-cache` : une revalidation
 * inchangée coûte un 304 sans corps. Le débit est borné par compte, et le
 * nombre d'identifiants DISTINCTS demandés par 24 heures aussi, par compte
 * (#23280) et par adresse (#23290) (`utils/identity-lookup-budget.ts`) :
 * `429 IDENTITY_LOOKUP_BUDGET_EXCEEDED` au-delà, ou quand Redis a évincé un
 * budget avant sa fin (#23292), `503 IDENTITY_LOOKUP_BUDGET_UNAVAILABLE` si
 * Redis ne répond pas.
 */
import { accountsBlockingViewer } from '../../utils/accounts-blocking-viewer';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema, personIdentitiesResponseSchema } from '@meeshy/shared/types/api-schemas';

import { AVATAR_RING_COLUMN, servedPerson } from '../../services/appearance/authorProfileDecor';
import { isGuestViewer, sendAccountRequired, type GuestViewerContext } from '../../services/guests/guestMemberVisibility';
import { sendWithETag } from '../../utils/etag';
import {
  admitIdentityLookup,
  IdentityLookupBudgetUnavailable,
  refuseIdentityLookupBudget,
  refuseIdentityLookupUnavailable,
} from '../../utils/identity-lookup-budget';
import { logError, logWarn } from '../../utils/logger.js';
import { sendBadRequest, sendInternalError, sendSuccess } from '../../utils/response';
import { profileViewerId } from './profile-block-gate';

export const MAX_IDENTITIES_PER_REQUEST = 100;
export const IDENTITIES_RATE_LIMIT_PER_MINUTE = 60;

const OBJECT_ID = /^[0-9a-f]{24}$/i;

const IDENTITY_SELECT = { id: true, username: true, displayName: true, avatar: true, ...AVATAR_RING_COLUMN } as const;

export function decodeIdentityIds(raw: string | undefined): { ids: string[] } | { refusal: string } {
  const ids = [...new Set((raw ?? '').split(',').map((id) => id.trim().toLowerCase()).filter((id) => id.length > 0))].sort();
  if (ids.length === 0) return { refusal: 'Query param "ids" is required' };
  if (ids.length > MAX_IDENTITIES_PER_REQUEST) return { refusal: `Max ${MAX_IDENTITIES_PER_REQUEST} ids per request` };
  if (!ids.every((id) => OBJECT_ID.test(id))) return { refusal: 'Every id must be a 24-hex user id' };
  return { ids };
}

type IdentitiesPrisma = {
  readonly user: {
    findMany(args: { where: Record<string, unknown>; select: Record<string, unknown>; take?: number }): Promise<readonly Record<string, unknown>[]>;
  };
};

/**
 * Les identités SERVIES à ce lecteur : une personne qui l'a bloqué est absente
 * (`accountsBlockingViewer`).
 */
export async function servedIdentities(prisma: IdentitiesPrisma, viewerId: string, ids: readonly string[]) {
  const [people, blocked] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: [...ids] } }, select: IDENTITY_SELECT, take: ids.length }),
    accountsBlockingViewer(prisma, viewerId, ids),
  ]);
  return people
    .filter((row) => !blocked.has(String(row['id'])))
    .map((row) => servedPerson(row as { equippedAvatarRing?: string | null }))
    .sort((a, b) => String(a['id']).localeCompare(String(b['id'])));
}

export async function getUserIdentities(fastify: FastifyInstance) {
  fastify.get<{ Querystring: { ids?: string } }>('/users/identities', {
    preValidation: [fastify.authenticate],
    config: {
      rateLimit: {
        max: IDENTITIES_RATE_LIMIT_PER_MINUTE,
        timeWindow: '1 minute',
        hook: 'preHandler' as const,
        // Fail-CLOSED (#4687, audit #23242 constat 2) : ce débit est la seule borne d'une lecture de 100 identités par
        // requête ; Redis muet ne doit pas l'effacer. Un client cache-first garde ce qu'il connaît en attendant.
        skipOnError: false,
        keyGenerator: (request: FastifyRequest) => `user-identities:${profileViewerId(request) ?? `ip:${request.ip}`}`,
      },
    },
    schema: {
      description: 'Identities (username, displayName, avatar, ring, identityVersion) of the requested users the viewer may see — #23242',
      tags: ['users'],
      summary: 'Get user identities by id, in batch',
      querystring: {
        type: 'object',
        properties: { ids: { type: 'string', description: `Comma-separated user ids (max ${MAX_IDENTITIES_PER_REQUEST})` } },
        required: ['ids'],
      },
      response: {
        200: personIdentitiesResponseSchema,
        400: errorResponseSchema,
        401: errorResponseSchema,
        403: errorResponseSchema,
        429: errorResponseSchema,
        500: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
  }, async (request: FastifyRequest<{ Querystring: { ids?: string } }>, reply: FastifyReply) => {
    const viewerId = profileViewerId(request);
    if (!viewerId || isGuestViewer((request as FastifyRequest & { authContext?: GuestViewerContext }).authContext)) {
      return sendAccountRequired(reply, 'A Meeshy account is required to read identities');
    }
    const decoded = decodeIdentityIds(request.query.ids);
    if ('refusal' in decoded) return sendBadRequest(reply, decoded.refusal);
    try {
      const budget = await admitIdentityLookup(fastify, { viewerId, ip: request.ip }, decoded.ids);
      if (budget.evicted) logWarn(fastify.log, '[users/identities] A distinct-identity budget was evicted by Redis before its window ended: refusing until it does (#23292)');
      if (!budget.allowed) return refuseIdentityLookupBudget(reply, budget.retryAfterMs);
    } catch (error) {
      if (!(error instanceof IdentityLookupBudgetUnavailable)) throw error;
      logError(fastify.log, '[users/identities] Budget store unavailable, refusing', error);
      return refuseIdentityLookupUnavailable(reply);
    }
    try {
      const body = { success: true, data: { people: await servedIdentities(fastify.prisma as unknown as IdentitiesPrisma, viewerId, decoded.ids) } };
      if (sendWithETag(request, reply, body)) return reply;
      return sendSuccess(reply, body.data);
    } catch (error) {
      logError(fastify.log, '[users/identities] Failed to serve identities', error);
      return sendInternalError(reply, 'Failed to serve identities');
    }
  });
}
