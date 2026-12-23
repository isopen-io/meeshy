import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import {
  FRIEND_SUGGESTIONS_POOL_MAX,
  FRIEND_SUGGESTION_REASON_KINDS,
  FriendSuggestionsResponseSchema,
} from '@meeshy/shared/types/friend-suggestions';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';
import { FriendSuggestionService } from '../../services/friendSuggestions/FriendSuggestionService';
import type { AuthenticatedRequest } from '../users/types';
import { AUTH_ERROR_CODES } from '../../utils/auth-error-codes';
import { callerRateKey } from '../../utils/client-rate-key';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { createCustomRateLimiter } from '../../utils/rate-limiter.js';
import { sendBadRequest, sendInternalError, sendNotFound, sendSuccess, sendUnauthorized } from '../../utils/response.js';

const logger = enhancedLogger.child({ module: 'DirectorySuggestions' });

function acteur(request: FastifyRequest): string | null {
  const ctx = (request as AuthenticatedRequest).authContext;
  return ctx?.isAuthenticated && ctx.registeredUser ? (ctx.userId ?? null) : null;
}

const reasonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kind'],
  properties: {
    kind: { type: 'string', enum: [...FRIEND_SUGGESTION_REASON_KINDS] },
    count: { type: 'integer', description: 'mutual-friends, in-a-friends-contacts, shared-community' },
    communityName: { type: 'string', nullable: true, description: 'shared-community only' },
    languages: { type: 'array', items: { type: 'string' }, description: 'shared-language only' },
  },
} as const;

const decorItemSchema = {
  type: 'object',
  nullable: true,
  additionalProperties: false,
  required: ['pack', 'item', 'origin', 'contract'],
  properties: {
    pack: { type: 'string' },
    item: { type: 'string' },
    origin: { type: 'string', enum: ['builtin', 'official', 'community'] },
    contract: { type: 'string', nullable: true },
  },
} as const;

const suggestionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'username', 'displayName', 'avatarUrl', 'reasons'],
  properties: {
    id: { type: 'string' },
    username: { type: 'string' },
    displayName: { type: 'string' },
    avatarUrl: { type: 'string', nullable: true },
    reasons: { type: 'array', items: reasonSchema },
    languages: { type: 'array', items: { type: 'string' } },
    countryCode: { type: 'string', nullable: true, description: 'Only when it differs from the caller’s country' },
    bannerUrl: { type: 'string', nullable: true },
    accentColor: { type: 'string', nullable: true },
    profileDecor: {
      type: 'object',
      additionalProperties: false,
      properties: { avatarRing: decorItemSchema, banner: decorItemSchema, bannerFrame: decorItemSchema },
    },
    suggestedOn: { type: 'string', nullable: true, description: 'UTC day the person was suggested, YYYY-MM-DD' },
  },
} as const;

const selectionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['day', 'dailyLimit', 'refreshesAt', 'suggestions'],
  properties: {
    day: { type: 'string', description: 'UTC day of the selection, YYYY-MM-DD' },
    dailyLimit: { type: 'integer' },
    refreshesAt: { type: 'string', format: 'date-time' },
    suggestions: { type: 'array', maxItems: FRIEND_SUGGESTIONS_POOL_MAX, items: suggestionSchema },
  },
} as const;

const errors = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  404: errorResponseSchema,
  429: errorResponseSchema,
  500: errorResponseSchema,
} as const;

/**
 * Les suggestions d'amis (#21314) : de 1 à 10 personnes de plus par jour UTC,
 * ajoutées aux précédentes encore disponibles jusqu'à cent (#26118), chacune
 * avec ce qui la relie au lecteur. La charge est le contrat partagé
 * (`FriendSuggestionsResponseSchema`), validé avant l'envoi : aucun champ de
 * présence ni voisin ne peut partir.
 */
export async function directorySuggestionsRoutes(fastify: FastifyInstance) {
  const service = new FriendSuggestionService(fastify.prisma);
  const reads = createCustomRateLimiter(
    { max: 30, windowMs: 60_000, keyPrefix: 'dir:suggestions:u', message: 'Trop de lectures des suggestions. Patientez une minute.', keyGenerator: callerRateKey },
    fastify.redis ?? undefined,
  );
  const writes = createCustomRateLimiter(
    { max: 30, windowMs: 60_000, keyPrefix: 'dir:suggestions:dismiss:u', message: 'Trop de suggestions écartées. Patientez une minute.', keyGenerator: callerRateKey },
    fastify.redis ?? undefined,
  );

  fastify.get('/suggestions', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'The latest 100 people suggested to the caller and still available, newest first, each with what links them. New people join once per UTC day; a person leaves on a friend request, an acquaintance link, a direct message or a dismissal.',
      tags: ['directory'],
      summary: 'Read the friend suggestions',
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: selectionSchema,
          },
        },
        ...errors,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const viewerId = acteur(request);
    if (!viewerId) return sendUnauthorized(reply, 'Authentication required', { code: AUTH_ERROR_CODES.UNAUTHORIZED });
    try {
      const selection = await service.today(viewerId);
      if (!selection) return sendNotFound(reply, 'User not found');
      return sendSuccess(reply, FriendSuggestionsResponseSchema.parse(selection));
    } catch (error) {
      logger.error('Friend suggestions read failed', error as Error);
      return sendInternalError(reply, 'Failed to read friend suggestions');
    }
  });

  fastify.post('/suggestions/:userId/dismiss', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Dismiss a suggested person: they leave the list and do not come back before the cooldown. Idempotent.',
      tags: ['directory'],
      summary: 'Dismiss a friend suggestion',
      params: {
        type: 'object',
        required: ['userId'],
        properties: { userId: { type: 'string' } },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              additionalProperties: false,
              required: ['dismissed'],
              properties: { dismissed: { type: 'boolean' } },
            },
          },
        },
        ...errors,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const viewerId = acteur(request);
    if (!viewerId) return sendUnauthorized(reply, 'Authentication required', { code: AUTH_ERROR_CODES.UNAUTHORIZED });
    const { userId } = request.params as { userId: string };
    if (!isValidObjectId(userId)) return sendBadRequest(reply, 'Invalid user id');
    try {
      const outcome = await service.dismiss(viewerId, userId);
      if (outcome === 'not-found') {
        return sendNotFound(reply, 'This person was not suggested to you', { code: 'SUGGESTION_NOT_FOUND' });
      }
      return sendSuccess(reply, { dismissed: true });
    } catch (error) {
      logger.error('Friend suggestion dismissal failed', error as Error);
      return sendInternalError(reply, 'Failed to dismiss the suggestion');
    }
  });
}
