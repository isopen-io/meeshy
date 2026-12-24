/**
 * Surface FLAMME-ŒIL (#8302) — `POST /conversations/:id/messages/after-read/consume`.
 *
 * Le client appelle cette route quand le lecteur QUITTE une conversation où il
 * a vu des messages flamme-œil. Chacun disparaît chez LUI : `message:expired`
 * vers sa room personnelle (tous ses appareils), ses bannières retirées. Les
 * autres lecteurs, et l'expéditeur, ne voient rien changer — l'expéditeur garde
 * la bulle jusqu'à ce que tous l'aient vue (`consumeAfterReadMessages`).
 *
 * Même authentification que le suivi de lecture (`participantAuth`) : un invité
 * de lien partagé lit, donc consomme — sa ligne `MessageStatusEntry` est
 * indexée sur `Participant.id`, comme celle d'un membre.
 */
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  AFTER_READ_CONSUME_MAX_IDS,
  consumeAfterReadRequestSchema,
  consumeAfterReadResponseDataSchema,
  errorResponseSchema,
} from '@meeshy/shared/types/api-schemas';
import { consumeAfterReadAndAnnounce } from '../../services/messaging/afterReadConsumption';
import { historyReaderFromAuthContext } from '../../services/historyFloor';
import { idsOpenedByHistory } from '../../services/messaging/messageReadAccess';
import { resolveConversationId } from '../../utils/conversation-id-cache';
import { canAccessConversation, resolveCallerParticipant, refuserCommeIntrouvable } from './utils/access-control';
import { sendSuccess, sendBadRequest, sendForbidden, sendInternalError } from '../../utils/response.js';
import type { UnifiedAuthRequest } from '../../middleware/auth';
import { logger } from './messages-shared';

const ConsumeAfterReadBodySchema = z.object({
  messageIds: z
    .array(z.string().regex(/^[0-9a-fA-F]{24}$/))
    .min(1)
    .max(AFTER_READ_CONSUME_MAX_IDS),
});

export function registerMessageAfterReadRoutes(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  participantAuth: unknown,
) {
  fastify.post<{
    Params: { id: string };
    Body: { messageIds: string[] };
  }>('/conversations/:id/messages/after-read/consume', {
    schema: {
      description: 'Flamme-œil (#8302) : les messages vus puis quittés disparaissent chez l\'appelant seul',
      tags: ['conversations', 'messages'],
      summary: 'Consume after-read ephemeral messages',
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string', description: 'Conversation ID or identifier' } },
      },
      body: consumeAfterReadRequestSchema,
      response: {
        200: {
          type: 'object',
          properties: { success: { type: 'boolean' }, data: consumeAfterReadResponseDataSchema },
        },
        400: errorResponseSchema,
        401: errorResponseSchema,
        403: errorResponseSchema,
        404: errorResponseSchema,
        500: errorResponseSchema,
      },
    },
    preValidation: [participantAuth as never],
  }, async (request, reply) => {
    try {
      const body = ConsumeAfterReadBodySchema.safeParse(request.body);
      if (!body.success) {
        return sendBadRequest(reply, 'messageIds must hold 1 to 200 message ids');
      }

      const authRequest = request as UnifiedAuthRequest;
      const { id } = request.params;

      const conversationId = await resolveConversationId(prisma, id);
      if (!conversationId) {
        return refuserCommeIntrouvable(reply);
      }

      const hasAccess = await canAccessConversation(prisma, authRequest.authContext, conversationId, id);
      if (!hasAccess) {
        return sendForbidden(reply, 'Access denied');
      }

      const caller = await resolveCallerParticipant(prisma, authRequest.authContext, conversationId);
      if (!caller) {
        return sendForbidden(reply, 'Not a participant');
      }

      const named = await prisma.message.findMany({
        where: { id: { in: body.data.messageIds }, conversationId },
        select: { id: true, conversationId: true, createdAt: true },
        take: AFTER_READ_CONSUME_MAX_IDS,
      });
      // #26334 — consommer une flamme la CLÔT : la durée de vie de la conversation
      // ne l'empêche pas, sinon un message échu échapperait à sa destruction.
      const opened = await idsOpenedByHistory(prisma, historyReaderFromAuthContext(authRequest.authContext), named.map((row) => ({ ...row, lifetimeEndsAt: null })));

      const { consumed } = await consumeAfterReadAndAnnounce({
        prisma,
        manager: fastify.socketIOHandler?.getManager(),
        conversationId,
        participantId: caller.id,
        readerKey: (authRequest.authContext.isAnonymous ? undefined : authRequest.authContext.userId) ?? caller.id,
        messageIds: body.data.messageIds.filter((messageId) => opened.has(messageId)),
        now: new Date(),
        onError: (error) => logger.warn('after-read burn announce failed', error),
      });

      return sendSuccess(reply, { consumed });
    } catch (error) {
      logger.error('Error consuming after-read messages', error);
      return sendInternalError(reply, 'Error consuming after-read messages');
    }
  });
}
