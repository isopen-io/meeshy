import type { FastifyInstance, FastifyReply } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { RELATION_CHECK_ERROR_CODES, type RelationCheckErrorCode } from '@meeshy/shared/types/relation-check';
import { answerRelationCheck, requestRelationCheck, type RelationCheckOutcome } from '../../services/relationCheck/relationCheck';
import { relationCheckDepsOf } from '../../services/relationCheck/relationCheckDeps';
import { logError } from '../../utils/logger';
import { sendInternalError, sendSuccess } from '../../utils/response';
import { errorResponses, otherUserOf, relationLimiter, sendCoded, userIdParams } from './shared';

const STATUS: Record<RelationCheckErrorCode, number> = {
  [RELATION_CHECK_ERROR_CODES.INVALID]: 400,
  [RELATION_CHECK_ERROR_CODES.FORBIDDEN]: 403,
  [RELATION_CHECK_ERROR_CODES.TOO_SOON]: 429,
  [RELATION_CHECK_ERROR_CODES.GONE]: 410,
};

const sendOutcome = <T>(reply: FastifyReply, outcome: RelationCheckOutcome<T>) =>
  'code' in outcome ? sendCoded(reply, STATUS[outcome.code], outcome.error, outcome.code) : sendSuccess(reply, outcome.data);

const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const checkErrors = { ...errorResponses, 403: errorResponseSchema, 410: errorResponseSchema } as const;
const askIdParams = {
  type: 'object',
  required: ['askId'],
  properties: { askId: { type: 'string', pattern: '^[0-9a-fA-F]{32}$' } },
} as const;

/**
 * « TU VAS BIEN ? » et « DISPO POUR UN APPEL ? » par REST (#25268, `services/relationCheck/relationCheck.ts`) :
 * la demande, et la réponse que l'app ou un bouton de notification envoie. Aucun événement socket :
 * les deux notifications partent par `notification:new` et le push.
 */
export function registerRelationCheck(fastify: FastifyInstance): void {
  const writes = relationLimiter(fastify, 'rel:check:u', 30);
  const depsOf = () => relationCheckDepsOf({ prisma: fastify.prisma });

  fastify.post<{ Params: { userId: string }; Body: { kind?: unknown } }>('/:userId/check/ask', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Ask a link (from Friend up) "are you okay?" (kind wellbeing) or "free for a call?" (kind call), once every 10 minutes per pair and kind. The request names me; they answer with one gesture, and the answer comes back as a notification.',
      tags: ['relations'],
      summary: 'Ask "are you okay?" or "free for a call?"',
      params: userIdParams,
      body: { type: 'object', required: ['kind'], properties: { kind: { type: 'string', enum: ['wellbeing', 'call'] } } },
      response: {
        200: envelope({ type: 'object', properties: { askId: { type: 'string' }, kind: { type: 'string' }, askedAt: { type: 'string' } } }),
        ...checkErrors,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    try {
      const outcome = await requestRelationCheck(depsOf(), { askerId: request.user!.userId, targetId: otherId, body: request.body });
      return sendOutcome(reply, outcome);
    } catch (error) {
      logError(fastify.log, 'Relation check ask error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.post<{ Params: { askId: string }; Body: { answer?: unknown } }>('/checks/:askId/answer', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Answer "are you okay?" (fine) or "free for a call?" (available, not-now). The asker gets the answer as a notification; dismissing sends nothing.',
      tags: ['relations'],
      summary: 'Answer "are you okay?" or "free for a call?"',
      params: askIdParams,
      body: { type: 'object', required: ['answer'], properties: { answer: { type: 'string', enum: ['fine', 'available', 'not-now'] } } },
      response: {
        200: envelope({ type: 'object', properties: { kind: { type: 'string' }, answer: { type: 'string' }, answeredAt: { type: 'string' } } }),
        ...checkErrors,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      const outcome = await answerRelationCheck(depsOf(), { answererId: request.user!.userId, askId: request.params.askId, body: request.body });
      return sendOutcome(reply, outcome);
    } catch (error) {
      logError(fastify.log, 'Relation check answer error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
