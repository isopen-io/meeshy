import type { FastifyInstance } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { sosAckSchema } from '@meeshy/shared/types/sos';
import { sosRelayDepsOf } from '../../services/sos/sosDeps';
import { ackSos, sosSnapshotFor } from '../../services/sos/sosRelay';
import { isSosLockBusy } from '../../services/sos/sosStore';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendBadRequest, sendError, sendInternalError, sendNotFound, sendSuccess } from '../../utils/response';
import { itemsOf, type RelationStateBlock } from './blocks';
import { errorResponses, otherUserOf, sealedRelationLimiter, userIdParams } from './shared';

const positionSchema = {
  type: 'object',
  properties: { latitude: { type: 'number' }, longitude: { type: 'number' }, accuracy: { type: 'number' }, recordedAt: { type: 'string' } },
} as const;
const batterySchema = { type: 'object', properties: { level: { type: 'number' }, charging: { type: 'boolean' } } } as const;

/** L'état servi à un lecteur, déclaré CHAMP PAR CHAMP : des comptes d'accusés, jamais l'identité des autres lecteurs. */
export const sosStateResponseSchema = {
  type: 'object',
  properties: {
    userId: { type: 'string' },
    startedAt: { type: 'string' },
    expiresAt: { type: 'string' },
    discreet: { type: 'boolean' },
    via: { type: 'string' },
    position: positionSchema,
    battery: batterySchema,
    seenCount: { type: 'number' },
    comingCount: { type: 'number' },
    myAck: { type: 'string', nullable: true },
    escalated: { type: 'boolean' },
  },
} as const;

const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const sosErrors = { ...errorResponses, 503: errorResponseSchema } as const;

/**
 * LE SOS de mes proches (#14148, #21115) : le rattrapage des SOS en cours (au retour dans l'app), et
 * l'accusé en un geste — « Je l'ai vu », « J'arrive ». Le direct passe par `sos:started|updated|ended`.
 */
export function registerRelationSos(fastify: FastifyInstance): RelationStateBlock {
  const reads = sealedRelationLimiter(fastify, 'me:hs9:r', 120);
  const acks = sealedRelationLimiter(fastify, 'me:hs9:a', 30);
  const relayOf = () => sosRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });
  const states = ({ readerId }: { readonly readerId: string }) => sosSnapshotFor(relayOf(), readerId);

  fastify.get('/sos', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'The SOS in progress that are served to me (as a Blood link, or as a designated Close link after escalation).',
      tags: ['relations'],
      summary: 'SOS in progress',
      response: { 200: envelope(itemsOf(sosStateResponseSchema)), ...sosErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await states({ readerId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'SOS snapshot error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.post<{ Params: { userId: string } }>('/:userId/sos/ack', {
    onRequest: [fastify.authenticate],
    preHandler: [acks.middleware()],
    schema: {
      description: 'Acknowledge an SOS served to me: « seen » or « coming ». The person in SOS learns who; other readers only see counts.',
      tags: ['relations'],
      summary: 'Acknowledge an SOS',
      params: userIdParams,
      response: { 200: envelope({ type: 'object', properties: { recorded: { type: 'boolean' } } }), ...sosErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const emitterId = otherUserOf(request, reply);
    if (!emitterId) return reply;
    const parsed = sosAckSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Accusé illisible');
    try {
      const outcome = await ackSos(relayOf(), { readerId: request.user!.userId, emitterId, kind: parsed.data.kind });
      if (outcome === 'not-found') return sendNotFound(reply, 'Aucun SOS en cours');
      return sendSuccess(reply, { recorded: outcome === 'recorded' });
    } catch (error) {
      if (isSosLockBusy(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'SOS_BUSY' });
      logError(fastify.log, 'SOS ack error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  return { schema: itemsOf(sosStateResponseSchema), limiter: reads, read: states };
}
