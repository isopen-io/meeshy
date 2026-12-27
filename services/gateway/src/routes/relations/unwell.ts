import type { FastifyInstance } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { unwellPersonSettingsUpdateSchema } from '@meeshy/shared/types/unwell';
import { unwellRelayDepsOf } from '../../services/unwell/unwellDeps';
import { refreshUnwellBetween, unwellSnapshotFor } from '../../services/unwell/unwellRelay';
import { readUnwellPersonSettings, writeUnwellPersonSettings } from '../../services/unwell/unwellSettings';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { ReachabilityBusyError } from '../../services/phoneReachability/phoneReachabilityStore';
import { sendBadRequest, sendError, sendInternalError, sendNotFound, sendSuccess } from '../../utils/response';
import { itemsOf, type PersonSettingsParams, type RelationBlocks } from './blocks';
import { errorResponses, otherUserOf, relationLimiter, userIdParams } from './shared';
import { bloodLockFieldsOf, bloodLockResponseProperties } from './blood-lock';

/**
 * Le malaise déclaré (art. 9 RGPD) est HORS du verrou du Sang et de l'accord au palier (#18749) : servi
 * par défaut à chaque Sang une fois l'accord global donné, et une exclusion par personne s'écrit toujours —
 * `lockedByLevel` le dit faux pour ce réglage.
 */
const unwellLockFieldsOf = async (prisma: Parameters<typeof bloodLockFieldsOf>[0], ownerId: string, otherId: string) =>
  ({ ...(await bloodLockFieldsOf(prisma, ownerId, otherId)), lockedByLevel: false });

/** L'état servi, déclaré CHAMP PAR CHAMP : rien d'autre que ce que `UnwellState` porte ne quitte la passerelle. */
export const unwellStateResponseSchema = {
  type: 'object',
  properties: { userId: { type: 'string' }, since: { type: 'string' }, expiresAt: { type: 'string' } },
} as const;

const personSettingsSchema = { type: 'object', properties: { ...bloodLockResponseProperties, userId: { type: 'string' }, shared: { type: 'boolean' } } } as const;
const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const unwellErrors = { ...errorResponses, 403: errorResponseSchema, 503: errorResponseSchema } as const;

/**
 * « JE NE ME SENS PAS BIEN » de mes Sangs (#18749) : le rattrapage des états en cours, et l'exclusion
 * d'une personne du mien. Le direct passe par `unwell:declared` / `unwell:cleared`.
 */
export function registerRelationUnwell(fastify: FastifyInstance): RelationBlocks {
  const reads = relationLimiter(fastify, 'rel:unwell:r', 120);
  const writes = relationLimiter(fastify, 'rel:unwell:w', 30);
  const relayOf = () => unwellRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });
  const states = ({ readerId }: { readonly readerId: string }) => unwellSnapshotFor(relayOf(), readerId);
  const personSettings = async ({ prisma, ownerId, otherId, now }: PersonSettingsParams) =>
    ({ ...(await readUnwellPersonSettings(prisma, { ownerId, otherId, now })), ...(await unwellLockFieldsOf(prisma, ownerId, otherId)) });

  fastify.get('/unwell', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'Which of my Blood links currently declared they do not feel well, since when (to the minute) and until when it is served.',
      tags: ['relations'],
      summary: 'Unwell states of my links',
      response: { 200: envelope(itemsOf(unwellStateResponseSchema)), ...unwellErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await states({ readerId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Unwell snapshot error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get<{ Params: { userId: string } }>('/:userId/unwell/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'Whether this person is told when I declare I do not feel well. On by default for a Blood link once I consented; never locked.',
      tags: ['relations'],
      summary: 'Unwell alert sharing for one link',
      params: userIdParams,
      response: { 200: envelope(personSettingsSchema), ...unwellErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    try {
      return sendSuccess(reply, await personSettings({ prisma: fastify.prisma, ownerId: request.user!.userId, otherId, now: new Date() }));
    } catch (error) {
      logError(fastify.log, 'Unwell settings read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put<{ Params: { userId: string } }>('/:userId/unwell/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Tell this person when I declare I do not feel well, or exclude them.',
      tags: ['relations'],
      summary: 'Update unwell alert sharing for one link',
      params: userIdParams,
      response: { 200: envelope(personSettingsSchema), ...unwellErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    const parsed = unwellPersonSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Réglage illisible');
    try {
      const ownerId = request.user!.userId;
      const other = await fastify.prisma.user.findUnique({ where: { id: otherId }, select: { id: true } });
      if (!other) return sendNotFound(reply, 'Personne introuvable');
      const settings = await writeUnwellPersonSettings(fastify.prisma, { ownerId, otherId, update: { shared: parsed.data.shared }, now: new Date() });
      // Le réglage est DÉJÀ écrit (la loi ferme) ; un verrou resté pris fait rejouer l'effacement (503, audit #18750).
      const busy = await refreshUnwellBetween(relayOf(), { userA: ownerId, userB: otherId })
        .then(() => false)
        .catch((error: unknown) => {
          if (error instanceof ReachabilityBusyError) return true;
          logError(fastify.log, 'Unwell not refreshed after settings:', error);
          return false;
        });
      if (busy) return sendError(reply, 503, 'Réessayez dans un instant', { code: 'UNWELL_BUSY' });
      return sendSuccess(reply, { ...settings, ...(await unwellLockFieldsOf(fastify.prisma, ownerId, otherId)) });
    } catch (error) {
      logError(fastify.log, 'Unwell settings write error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  return {
    states: { schema: itemsOf(unwellStateResponseSchema), limiter: reads, read: states },
    personSettings: { schema: personSettingsSchema, limiter: reads, read: personSettings },
  };
}
