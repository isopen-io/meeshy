import type { FastifyInstance } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { callAvailabilityPersonSettingsUpdateSchema } from '@meeshy/shared/types/call-availability';
import { callAvailabilityRelayDepsOf } from '../../services/callAvailability/callAvailabilityDeps';
import { callAvailabilitySnapshotFor, refreshCallAvailabilityBetween } from '../../services/callAvailability/callAvailabilityRelay';
import { readCallAvailabilityPersonSettings, writeCallAvailabilityPersonSettings } from '../../services/callAvailability/callAvailabilitySettings';
import { ReachabilityBusyError } from '../../services/phoneReachability/phoneReachabilityStore';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendBadRequest, sendError, sendInternalError, sendNotFound, sendSuccess } from '../../utils/response';
import { itemsOf, type PersonSettingsParams, type RelationBlocks } from './blocks';
import { errorResponses, otherUserOf, relationLimiter, userIdParams } from './shared';

/** Le statut servi, déclaré CHAMP PAR CHAMP : rien d'autre que ce que `CallAvailabilityState` porte ne quitte la passerelle. */
export const callAvailabilityStateResponseSchema = {
  type: 'object',
  properties: { userId: { type: 'string' }, since: { type: 'string' }, until: { type: 'string' } },
} as const;

const personSettingsSchema = { type: 'object', properties: { userId: { type: 'string' }, shared: { type: 'boolean' } } } as const;
const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const callAvailabilityErrors = { ...errorResponses, 503: errorResponseSchema } as const;

/**
 * « DISPO POUR UN APPEL » de mes liens (#18743) : le rattrapage des statuts en cours, et l'exclusion d'une
 * personne du mien (jamais verrouillée). Le direct passe par `call-availability:updated` / `:cleared`.
 */
export function registerRelationCallAvailability(fastify: FastifyInstance): RelationBlocks {
  const reads = relationLimiter(fastify, 'rel:call-availability:r', 120);
  const writes = relationLimiter(fastify, 'rel:call-availability:w', 30);
  const relayOf = () => callAvailabilityRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });
  const states = ({ readerId }: { readonly readerId: string }) => callAvailabilitySnapshotFor(relayOf(), readerId);
  const personSettings = ({ prisma, ownerId, otherId, now }: PersonSettingsParams) =>
    readCallAvailabilityPersonSettings(prisma, { ownerId, otherId, now });

  fastify.get('/call-availability', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'Which of my links currently said they are free for a call, since when (to the minute) and until when (rounded up).',
      tags: ['relations'],
      summary: 'Call availability of my links',
      response: { 200: envelope(itemsOf(callAvailabilityStateResponseSchema)), ...callAvailabilityErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await states({ readerId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Call availability snapshot error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get<{ Params: { userId: string } }>('/:userId/call-availability/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'Whether this person sees when I am free for a call. On by default from Friend; never locked; off while I am in ghost mode.',
      tags: ['relations'],
      summary: 'Call availability sharing for one link',
      params: userIdParams,
      response: { 200: envelope(personSettingsSchema), ...callAvailabilityErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    try {
      return sendSuccess(reply, await personSettings({ prisma: fastify.prisma, ownerId: request.user!.userId, otherId, now: new Date() }));
    } catch (error) {
      logError(fastify.log, 'Call availability settings read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put<{ Params: { userId: string } }>('/:userId/call-availability/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Let this person see when I am free for a call, or exclude them.',
      tags: ['relations'],
      summary: 'Update call availability sharing for one link',
      params: userIdParams,
      response: { 200: envelope(personSettingsSchema), ...callAvailabilityErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    const parsed = callAvailabilityPersonSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Réglage illisible');
    try {
      const ownerId = request.user!.userId;
      const other = await fastify.prisma.user.findUnique({ where: { id: otherId }, select: { id: true } });
      if (!other) return sendNotFound(reply, 'Personne introuvable');
      const settings = await writeCallAvailabilityPersonSettings(fastify.prisma, { ownerId, otherId, update: { shared: parsed.data.shared }, now: new Date() });
      // Le réglage est DÉJÀ écrit (la loi ferme) ; un verrou resté pris fait rejouer l'effacement (503).
      const busy = await refreshCallAvailabilityBetween(relayOf(), { userA: ownerId, userB: otherId })
        .then(() => false)
        .catch((error: unknown) => {
          if (error instanceof ReachabilityBusyError) return true;
          logError(fastify.log, 'Call availability not refreshed after settings:', error);
          return false;
        });
      if (busy) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'CALL_AVAILABILITY_BUSY' });
      return sendSuccess(reply, settings);
    } catch (error) {
      logError(fastify.log, 'Call availability settings write error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  return {
    states: { schema: itemsOf(callAvailabilityStateResponseSchema), limiter: reads, read: states },
    personSettings: { schema: personSettingsSchema, limiter: reads, read: personSettings },
  };
}
