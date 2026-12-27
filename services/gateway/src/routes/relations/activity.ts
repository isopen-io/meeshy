import type { FastifyInstance } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { activityPersonSettingsUpdateSchema } from '@meeshy/shared/types/activity';
import { activityRelayDepsOf } from '../../services/activity/activityDeps';
import { activitySnapshotFor, refreshActivityBetween } from '../../services/activity/activityRelay';
import { readActivityPersonSettings, writeActivityPersonSettings } from '../../services/activity/activitySettings';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { ReachabilityBusyError } from '../../services/phoneReachability/phoneReachabilityStore';
import { sendBadRequest, sendError, sendInternalError, sendNotFound, sendSuccess } from '../../utils/response';
import { itemsOf, type PersonSettingsParams, type RelationBlocks } from './blocks';
import { errorResponses, otherUserOf, relationLimiter, userIdParams } from './shared';
import { bloodLockFieldsOf, bloodLockResponseProperties } from './blood-lock';

/**
 * Les pas du jour (santé par inférence, art. 9 RGPD) sont HORS du verrou du Sang et de l'accord au palier
 * (#18750) : servis par défaut à chaque Sang une fois l'accord global donné, et une exclusion par personne
 * s'écrit toujours — `lockedByLevel` le dit faux pour ce réglage.
 */
const activityLockFieldsOf = async (prisma: Parameters<typeof bloodLockFieldsOf>[0], ownerId: string, otherId: string) =>
  ({ ...(await bloodLockFieldsOf(prisma, ownerId, otherId)), lockedByLevel: false });

/** L'état servi, déclaré CHAMP PAR CHAMP : rien d'autre que ce que `ActivityState` porte ne quitte la passerelle. */
export const activityStateResponseSchema = {
  type: 'object',
  properties: {
    userId: { type: 'string' },
    day: { type: 'string' },
    steps: { type: 'integer' },
    distanceMeters: { type: 'integer' },
    updatedAt: { type: 'string' },
    expiresAt: { type: 'string' },
  },
} as const;

const personSettingsSchema = { type: 'object', properties: { ...bloodLockResponseProperties, userId: { type: 'string' }, shared: { type: 'boolean' } } } as const;
const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const activityErrors = { ...errorResponses, 403: errorResponseSchema, 503: errorResponseSchema } as const;

/**
 * LES PAS DU JOUR de mes Sangs (#18750) : le rattrapage des états en cours, et l'exclusion d'une personne
 * du mien. Le direct passe par `activity:updated` / `activity:cleared`.
 */
export function registerRelationActivity(fastify: FastifyInstance): RelationBlocks {
  const reads = relationLimiter(fastify, 'rel:activity:r', 120);
  const writes = relationLimiter(fastify, 'rel:activity:w', 30);
  const relayOf = () => activityRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });
  const states = ({ readerId }: { readonly readerId: string }) => activitySnapshotFor(relayOf(), readerId);
  const personSettings = async ({ prisma, ownerId, otherId, now }: PersonSettingsParams) =>
    ({ ...(await readActivityPersonSettings(prisma, { ownerId, otherId, now })), ...(await activityLockFieldsOf(prisma, ownerId, otherId)) });

  fastify.get('/activity', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'The rounded steps (and distance when known) of the current local day of each Blood link who shares them with me, last changed to the minute, and until when it is served.',
      tags: ['relations'],
      summary: 'Steps of the day of my links',
      response: { 200: envelope(itemsOf(activityStateResponseSchema)), ...activityErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await states({ readerId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Activity snapshot error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get<{ Params: { userId: string } }>('/:userId/activity/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'Whether this person sees my steps of the day. On by default for a Blood link once I consented; never locked.',
      tags: ['relations'],
      summary: 'Steps sharing for one link',
      params: userIdParams,
      response: { 200: envelope(personSettingsSchema), ...activityErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    try {
      return sendSuccess(reply, await personSettings({ prisma: fastify.prisma, ownerId: request.user!.userId, otherId, now: new Date() }));
    } catch (error) {
      logError(fastify.log, 'Activity settings read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put<{ Params: { userId: string } }>('/:userId/activity/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Share my steps of the day with this person, or exclude them.',
      tags: ['relations'],
      summary: 'Update steps sharing for one link',
      params: userIdParams,
      response: { 200: envelope(personSettingsSchema), ...activityErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    const parsed = activityPersonSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Réglage illisible');
    try {
      const ownerId = request.user!.userId;
      const other = await fastify.prisma.user.findUnique({ where: { id: otherId }, select: { id: true } });
      if (!other) return sendNotFound(reply, 'Personne introuvable');
      const settings = await writeActivityPersonSettings(fastify.prisma, { ownerId, otherId, update: { shared: parsed.data.shared }, now: new Date() });
      // Le réglage est DÉJÀ écrit (la loi ferme) ; un verrou resté pris fait rejouer l'effacement (503, audit #18750).
      const busy = await refreshActivityBetween(relayOf(), { userA: ownerId, userB: otherId })
        .then(() => false)
        .catch((error: unknown) => {
          if (error instanceof ReachabilityBusyError) return true;
          logError(fastify.log, 'Activity not refreshed after settings:', error);
          return false;
        });
      if (busy) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'ACTIVITY_BUSY' });
      return sendSuccess(reply, { ...settings, ...(await activityLockFieldsOf(fastify.prisma, ownerId, otherId)) });
    } catch (error) {
      logError(fastify.log, 'Activity settings write error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  return {
    states: { schema: itemsOf(activityStateResponseSchema), limiter: reads, read: states },
    personSettings: { schema: personSettingsSchema, limiter: reads, read: personSettings },
  };
}
