import type { FastifyInstance } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { callAvailabilitySetSchema } from '@meeshy/shared/types/call-availability';
import { callAvailabilityRelayDepsOf } from '../../services/callAvailability/callAvailabilityDeps';
import { clearCallAvailability, readCallAvailability, setCallAvailability } from '../../services/callAvailability/callAvailabilityRelay';
import { ReachabilityBusyError } from '../../services/phoneReachability/phoneReachabilityStore';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendBadRequest, sendError, sendInternalError, sendSuccess } from '../../utils/response';
import { errorResponses, sealedRelationLimiter } from '../relations/shared';
import { oncePerServer } from '../../utils/aggregate-blocks';
import type { DeviceSettingsBlock } from './device-settings-block';

const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const setAckSchema = {
  type: 'object',
  properties: { recorded: { type: 'boolean' }, since: { type: 'string' }, availableUntil: { type: 'string' }, servedCount: { type: 'integer' } },
} as const;
const mineSchema = {
  type: 'object',
  properties: { available: { type: 'boolean' }, since: { type: 'string', nullable: true }, availableUntil: { type: 'string', nullable: true } },
} as const;
const callAvailabilityErrors = { ...errorResponses, 503: errorResponseSchema } as const;

const busyReply = (error: unknown): boolean => error instanceof ReachabilityBusyError;

const relayDepsOf = (fastify: FastifyInstance) => callAvailabilityRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });

/** Ce que `GET /me/call-availability` sert, tel que `GET /me/device/settings` le réunit (#26646). */
export const callAvailabilitySettingsBlock = oncePerServer((fastify): DeviceSettingsBlock => ({
  schema: mineSchema,
  limiter: sealedRelationLimiter(fastify, 'me:hs5:r', 120),
  read: ({ userId }) => readCallAvailability(relayDepsOf(fastify), userId),
}));

/**
 * « DISPO POUR UN APPEL » côté ÉMETTEUR (#18743, TEL-07) : la pose pour une durée FERMÉE (« 1 h », « ce
 * soir ») avec le fuseau de l'appareil, l'extinction, et la relecture de mon statut sur tous mes appareils.
 * Le geste vaut accord : aucun accord global n'est demandé. Le limiteur est nommé par pseudonyme. Jamais un
 * message de conversation.
 */
export default async function callAvailabilityMeRoutes(fastify: FastifyInstance): Promise<void> {
  const writes = sealedRelationLimiter(fastify, 'me:hs5:w', 30);
  const served = callAvailabilitySettingsBlock(fastify);
  const reads = served.limiter;
  const relayOf = () => relayDepsOf(fastify);

  fastify.put('/call-availability', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: '« Free for a call » — tells my Friends (and above) I can be called, for one hour or until tonight (local midnight, 12 h at most). Setting it again replaces the end. Never a conversation message.',
      tags: ['me'],
      summary: 'Set my call availability',
      response: { 200: envelope(setAckSchema), ...callAvailabilityErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const parsed = callAvailabilitySetSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Disponibilité illisible');
    try {
      const outcome = await setCallAvailability(relayOf(), { userId: request.user!.userId, duration: parsed.data.until, timeZone: parsed.data.timezone });
      return sendSuccess(reply, { recorded: outcome.kind === 'recorded', since: outcome.state.since, availableUntil: outcome.state.until, servedCount: outcome.servedCount });
    } catch (error) {
      if (busyReply(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'CALL_AVAILABILITY_BUSY' });
      logError(fastify.log, 'Call availability set error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.delete('/call-availability', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Switch my call availability off: it disappears for everyone who saw it, and the delivered banner is replaced.',
      tags: ['me'],
      summary: 'Clear my call availability',
      response: { 200: envelope({ type: 'object', properties: { cleared: { type: 'boolean' } } }), ...callAvailabilityErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, { cleared: await clearCallAvailability(relayOf(), request.user!.userId) });
    } catch (error) {
      if (busyReply(error)) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'CALL_AVAILABILITY_BUSY' });
      logError(fastify.log, 'Call availability clear error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get('/call-availability', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'My own call availability, as my readers see it (since to the minute, until rounded up), for every one of my devices.',
      tags: ['me'],
      summary: 'My call availability',
      response: { 200: envelope(mineSchema), ...callAvailabilityErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await served.read({ prisma: fastify.prisma, userId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Call availability read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
