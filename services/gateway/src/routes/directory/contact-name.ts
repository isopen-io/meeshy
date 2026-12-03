import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';
import type { AuthenticatedRequest } from '../users/types';
import { AUTH_ERROR_CODES } from '../../utils/auth-error-codes';
import { callerRateKey } from '../../utils/client-rate-key';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { createCustomRateLimiter } from '../../utils/rate-limiter.js';
import { sendBadRequest, sendInternalError, sendNotFound, sendSuccess, sendUnauthorized } from '../../utils/response.js';
import { aliasOf, cleanAlias, setAlias, CONTACT_ALIAS_MAX } from '../../services/friendship/contactAlias';
import { directConversationIdsOf } from '../../services/conversations/directPair';
import { writeConversationPreferences } from '../../services/conversationPreferencesSync';

const logger = enhancedLogger.child({ module: 'directory/contact-name' });

const acteur = (request: FastifyRequest): string | undefined => (request as AuthenticatedRequest).user?.userId;

type Corps = { name?: string | null };

const sameName = (a: string | null, b: string | null): boolean =>
  (a ?? '').toLocaleLowerCase() === (b ?? '').toLocaleLowerCase();

/**
 * Les tête-à-tête de la paire SUIVENT le nom personnel tant que leur nom n'a pas
 * été choisi à part : un nom de conversation vide, ou resté égal à l'ancien nom
 * personnel, prend le nouveau ; un nom de conversation choisi à la main ne bouge
 * pas. Vider le nom personnel rend à ces conversations le nom de profil.
 */
async function suivreDansLesConversations(
  fastify: FastifyInstance,
  { ownerId, targetUserId, before, after }: { ownerId: string; targetUserId: string; before: string | null; after: string | null }
): Promise<void> {
  const conversationIds = await directConversationIdsOf(fastify.prisma, { userId: ownerId, peerId: targetUserId });
  if (conversationIds.length === 0) return;
  const preferences = await fastify.prisma.userConversationPreferences.findMany({
    where: { userId: ownerId, conversationId: { in: [...conversationIds] } },
    select: { conversationId: true, customName: true },
    take: conversationIds.length,
  });
  const nameOf = new Map(preferences.map((row) => [row.conversationId, cleanAlias(row.customName)] as const));
  const followers = conversationIds.filter((id) => {
    const current = nameOf.get(id) ?? null;
    return (current === null || sameName(current, before)) && !sameName(current, after);
  });
  await Promise.all(followers.map((conversationId) =>
    writeConversationPreferences(fastify, { userId: ownerId, conversationId, data: { customName: after } })
  ));
}

/**
 * Le nom PERSONNEL qu'on donne à quelqu'un (#21416) : posé par le carnet
 * d'adresses à la réconciliation, changé ou vidé ici. Vidé, les clients
 * affichent le nom de profil. Il n'est servi qu'à son propriétaire.
 */
export async function directoryContactNameRoutes(fastify: FastifyInstance) {
  const writes = createCustomRateLimiter(
    { max: 60, windowMs: 60_000, keyPrefix: 'dir:contact-name:u', message: 'Trop de renommages. Patiente une minute.', keyGenerator: callerRateKey },
    fastify.redis ?? undefined,
  );

  fastify.put<{ Params: { userId: string }; Body: Corps }>('/people/:userId/contact-name', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Set or clear the name the caller gives this person. null or blank clears it: clients then show the profile name. Idempotent.',
      tags: ['directory'],
      summary: 'Rename a person for yourself',
      params: { type: 'object', required: ['userId'], properties: { userId: { type: 'string' } } },
      body: {
        type: 'object',
        required: ['name'],
        additionalProperties: false,
        properties: { name: { type: 'string', nullable: true, maxLength: 200 } },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                userId: { type: 'string' },
                contactName: { type: 'string', nullable: true, maxLength: CONTACT_ALIAS_MAX },
              },
            },
          },
        },
        400: errorResponseSchema,
        401: errorResponseSchema,
        404: errorResponseSchema,
        429: errorResponseSchema,
        500: errorResponseSchema,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Params: { userId: string }; Body: Corps }>, reply: FastifyReply) => {
    const ownerId = acteur(request);
    if (!ownerId) return sendUnauthorized(reply, 'Authentication required', { code: AUTH_ERROR_CODES.UNAUTHORIZED });
    const targetUserId = request.params.userId;
    if (!isValidObjectId(targetUserId) || targetUserId === ownerId) return sendBadRequest(reply, 'Invalid user');
    try {
      const target = await fastify.prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true } });
      if (!target) return sendNotFound(reply, 'User not found');

      const before = await aliasOf(fastify.prisma, ownerId, targetUserId);
      const after = await setAlias(fastify.prisma, { ownerId, targetUserId, name: request.body.name ?? null });
      await suivreDansLesConversations(fastify, { ownerId, targetUserId, before, after })
        .catch((error: unknown) => logger.warn('contact name saved but the direct conversations did not follow', { ownerId, error: String(error) }));

      return sendSuccess(reply, { userId: targetUserId, contactName: after });
    } catch (error) {
      logger.error('Contact name write failed', error as Error);
      return sendInternalError(reply, 'Failed to rename this person');
    }
  });
}
