import type { FastifyInstance, FastifyReply } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { LOCATION_ASK_GONE, type LocationAskErrorCode } from '@meeshy/shared/types/location-ask';
import { SHARED_LOCATION_ERROR_CODES } from '@meeshy/shared/types/shared-location-constants';
import { locationAskDepsOf, locationKnownReadDepsOf } from '../../services/locationAsk/locationAskDeps';
import { answerLocationAsk, requestLocationAsk } from '../../services/locationAsk/locationAsk';
import { withdrawKnownPosition } from '../../services/locationAsk/locationKnownServed';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendInternalError, sendSuccess } from '../../utils/response';
import { errorResponses, otherUserOf, relationLimiter, sendCoded, userIdParams } from './shared';

const STATUS: Record<LocationAskErrorCode, number> = {
  [SHARED_LOCATION_ERROR_CODES.INVALID]: 400,
  [SHARED_LOCATION_ERROR_CODES.NOT_SHARING]: 409,
  [SHARED_LOCATION_ERROR_CODES.RATE_LIMITED]: 429,
  [SHARED_LOCATION_ERROR_CODES.UNAVAILABLE]: 503,
  [SHARED_LOCATION_ERROR_CODES.REQUEST_FORBIDDEN]: 403,
  [SHARED_LOCATION_ERROR_CODES.REQUEST_TOO_SOON]: 429,
  [SHARED_LOCATION_ERROR_CODES.FIXED_POINT]: 409,
  [SHARED_LOCATION_ERROR_CODES.STARTED_ELSEWHERE]: 409,
  [LOCATION_ASK_GONE]: 410,
};

export const sendLocationAskAck = <T>(
  reply: FastifyReply,
  ack: { readonly success: true; readonly data: T } | { readonly success: false; readonly error: string; readonly code: LocationAskErrorCode },
) => ('code' in ack ? sendCoded(reply, STATUS[ack.code], ack.error, ack.code) : sendSuccess(reply, ack.data));

const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const askErrors = { ...errorResponses, 403: errorResponseSchema, 410: errorResponseSchema, 503: errorResponseSchema } as const;
const askIdParams = {
  type: 'object',
  required: ['askId'],
  properties: { askId: { type: 'string', pattern: '^[0-9a-fA-F]{32}$' } },
} as const;

/**
 * « TU ES OÙ ? » par REST (#23174, `services/locationAsk/locationAsk.ts`) : la demande, la réponse que
 * l'action « Oui » / « Non » d'une notification envoie quand l'application n'a pas de socket ouverte, et
 * le retrait de MA dernière position connue chez quelqu'un. Les mêmes accusés que `location:ask` /
 * `location:ask-answer`. Les réponses sont déclarées champ par champ : aucune coordonnée n'en sort.
 */
export function registerRelationLocationAsk(fastify: FastifyInstance): void {
  const writes = relationLimiter(fastify, 'rel:location-ask:u', 30);
  const depsOf = () => locationAskDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });

  fastify.post<{ Params: { userId: string }; Body: { own?: unknown } }>('/:userId/location/ask', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Ask a link (from Friend up) "where are you?", once every 30 minutes per pair. The request names me and may carry my own exact location, which becomes my last known location on their map; only their explicit Yes sends theirs back, once.',
      tags: ['relations'],
      summary: 'Ask for a location',
      params: userIdParams,
      response: { 200: envelope({ type: 'object', properties: { askId: { type: 'string' }, askedAt: { type: 'string' } } }), ...askErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    const own = (request.body as { own?: unknown } | undefined)?.own;
    try {
      const ack = await requestLocationAsk(depsOf(), { askerId: request.user!.userId, payload: own === undefined ? { userId: otherId } : { userId: otherId, own } });
      return sendLocationAskAck(reply, ack);
    } catch (error) {
      logError(fastify.log, 'Location ask error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.post<{ Params: { askId: string } }>('/location/asks/:askId/answer', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Answer "where are you?": Yes sends my exact location to the asker, once, as my last known location on their map; No sends nothing. Dismissing the notification sends nothing.',
      tags: ['relations'],
      summary: 'Answer a location request',
      params: askIdParams,
      response: { 200: envelope({ type: 'object', properties: { answeredAt: { type: 'string' } } }), ...askErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const payload = { askId: request.params.askId, answer: body['answer'], ...(body['position'] === undefined ? {} : { position: body['position'] }) };
    try {
      const ack = await answerLocationAsk(depsOf(), { answererId: request.user!.userId, payload });
      return sendLocationAskAck(reply, ack);
    } catch (error) {
      logError(fastify.log, 'Location ask answer error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.delete<{ Params: { userId: string } }>('/:userId/location/known', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Withdraw my last known location from this person\'s map. Idempotent: nothing kept is not an error.',
      tags: ['relations'],
      summary: 'Withdraw my last known location',
      params: userIdParams,
      response: { 200: envelope({ type: 'object', properties: { withdrawn: { type: 'boolean' } } }), ...askErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const readerId = otherUserOf(request, reply);
    if (!readerId) return reply;
    try {
      await withdrawKnownPosition(locationKnownReadDepsOf({ prisma: fastify.prisma }), { emitterId: request.user!.userId, readerId });
      return sendSuccess(reply, { withdrawn: true });
    } catch (error) {
      logError(fastify.log, 'Location known withdraw error:', error);
      return sendCoded(reply, 503, 'Position momentanément indisponible', SHARED_LOCATION_ERROR_CODES.UNAVAILABLE);
    }
  });
}
