import type { FastifyInstance } from 'fastify';
import { batteryAskDepsOf } from '../../services/battery/batteryDeps';
import { answerBatteryAsk, requestBatteryAsk } from '../../services/battery/batteryAsk';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendInternalError } from '../../utils/response';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { sendBatteryAck } from './battery';
import { errorResponses, otherUserOf, relationLimiter, userIdParams } from './shared';

const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const askErrors = { ...errorResponses, 403: errorResponseSchema, 410: errorResponseSchema, 503: errorResponseSchema } as const;
const askIdParams = {
  type: 'object',
  required: ['askId'],
  properties: { askId: { type: 'string', pattern: '^[0-9a-fA-F]{32}$' } },
} as const;

/**
 * « TU AS LA CHARGE ? » par REST (`services/battery/batteryAsk.ts`) : la demande, et la
 * réponse que l'action « Oui » / « Non » d'une notification envoie quand l'application n'a
 * pas de socket ouverte. Les mêmes accusés que `battery:ask` / `battery:ask-answer`.
 */
export function registerRelationBatteryAsk(fastify: FastifyInstance): void {
  const writes = relationLimiter(fastify, 'rel:battery:ask', 30);
  const depsOf = () => batteryAskDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });

  fastify.post<{ Params: { userId: string }; Body: { own?: unknown } }>('/:userId/battery/ask', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Ask a Blood link "do you have charge?" (once every 5 minutes per pair). The request names me and carries my own battery level; their Yes or No sends their level back once.',
      tags: ['relations'],
      summary: 'Ask for battery charge',
      params: userIdParams,
      response: { 200: envelope({ type: 'object', properties: { askId: { type: 'string' }, askedAt: { type: 'string' } } }), ...askErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    const own = (request.body as { own?: unknown } | undefined)?.own;
    try {
      const ack = await requestBatteryAsk(depsOf(), { askerId: request.user!.userId, payload: own === undefined ? { userId: otherId } : { userId: otherId, own } });
      return sendBatteryAck(reply, ack);
    } catch (error) {
      logError(fastify.log, 'Battery ask error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.post<{ Params: { askId: string } }>('/battery/asks/:askId/answer', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Answer "do you have charge?" with Yes or No: either answer sends my battery level to the asker, once. Dismissing the notification sends nothing.',
      tags: ['relations'],
      summary: 'Answer a battery charge request',
      params: askIdParams,
      response: { 200: envelope({ type: 'object', properties: { answeredAt: { type: 'string' } } }), ...askErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    try {
      const ack = await answerBatteryAsk(depsOf(), { answererId: request.user!.userId, payload: { askId: request.params.askId, answer: body['answer'], report: body['report'] } });
      return sendBatteryAck(reply, ack);
    } catch (error) {
      logError(fastify.log, 'Battery ask answer error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
