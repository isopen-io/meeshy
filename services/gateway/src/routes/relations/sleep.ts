import type { FastifyInstance } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { sleepPersonSettingsUpdateSchema } from '@meeshy/shared/types/sleep';
import { sleepRelayDepsOf } from '../../services/sleep/sleepDeps';
import { refreshSleepBetween, sleepSnapshotFor } from '../../services/sleep/sleepRelay';
import { readSleepPersonSettings, writeSleepPersonSettings } from '../../services/sleep/sleepSettings';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendBadRequest, sendInternalError, sendNotFound, sendSuccess } from '../../utils/response';
import { itemsOf, type PersonSettingsParams, type RelationBlocks } from './blocks';
import { errorResponses, otherUserOf, relationLimiter, userIdParams } from './shared';
import { bloodLockFieldsOf, bloodLockResponseProperties } from './blood-lock';

/**
 * Le sommeil (art. 9 RGPD par inférence) est HORS du verrou du Sang et de l'accord au palier (#18740) :
 * seul un accord STOCKÉ ouvre, au Proche comme au Sang, et un retrait par personne s'écrit toujours —
 * `lockedByLevel` le dit faux pour ce réglage. Un défaut ouvert au Sang attend une décision du porteur.
 */
const sleepLockFieldsOf = async (prisma: Parameters<typeof bloodLockFieldsOf>[0], ownerId: string, otherId: string) =>
  ({ ...(await bloodLockFieldsOf(prisma, ownerId, otherId)), lockedByLevel: false });

/** L'état servi, déclaré CHAMP PAR CHAMP : rien d'autre que ce que `SleepState` porte ne quitte la passerelle. */
export const sleepStateSchema = {
  type: 'object',
  properties: { userId: { type: 'string' }, state: { type: 'string' }, since: { type: 'string' }, source: { type: 'string' }, expiresAt: { type: 'string' } },
} as const;

const personSettingsSchema = { type: 'object', properties: { ...bloodLockResponseProperties, userId: { type: 'string' }, shared: { type: 'boolean' } } } as const;
const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const sleepErrors = { ...errorResponses, 403: errorResponseSchema } as const;

/**
 * LE SOMMEIL DÉDUIT de mes Proches et Sangs (#18740) : le rattrapage des états en cours, et ce que je
 * partage du mien à une personne. Le direct passe par `sleep:updated` / `sleep:cleared`.
 */
export function registerRelationSleep(fastify: FastifyInstance): RelationBlocks {
  const reads = relationLimiter(fastify, 'rel:sleep:r', 120);
  const writes = relationLimiter(fastify, 'rel:sleep:w', 30);
  const relayOf = () => sleepRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });
  const states = ({ readerId }: { readonly readerId: string }) => sleepSnapshotFor(relayOf(), readerId);
  const personSettings = async ({ prisma, ownerId, otherId, now }: PersonSettingsParams) =>
    ({ ...(await readSleepPersonSettings(prisma, { ownerId, otherId, now })), ...(await sleepLockFieldsOf(prisma, ownerId, otherId)) });

  fastify.get('/sleep', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'Whether my Close and Blood links who share it with me are asleep or awake, as their device inferred or they corrected it.',
      tags: ['relations'],
      summary: 'Sleep states of my links',
      response: { 200: envelope(itemsOf(sleepStateSchema)), ...sleepErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await states({ readerId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Sleep snapshot error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get<{ Params: { userId: string } }>('/:userId/sleep/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'Whether this person sees whether I am asleep. Off until I turn it on, at Close as at Blood.',
      tags: ['relations'],
      summary: 'Sleep sharing for one link',
      params: userIdParams,
      response: { 200: envelope(personSettingsSchema), ...sleepErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    try {
      return sendSuccess(reply, await personSettings({ prisma: fastify.prisma, ownerId: request.user!.userId, otherId, now: new Date() }));
    } catch (error) {
      logError(fastify.log, 'Sleep settings read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put<{ Params: { userId: string } }>('/:userId/sleep/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Share whether I am asleep with this person, or stop sharing it.',
      tags: ['relations'],
      summary: 'Update sleep sharing for one link',
      params: userIdParams,
      response: { 200: envelope(personSettingsSchema), ...sleepErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    const parsed = sleepPersonSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Réglage illisible');
    try {
      const ownerId = request.user!.userId;
      const other = await fastify.prisma.user.findUnique({ where: { id: otherId }, select: { id: true } });
      if (!other) return sendNotFound(reply, 'Personne introuvable');
      const settings = await writeSleepPersonSettings(fastify.prisma, { ownerId, otherId, update: { shared: parsed.data.shared }, now: new Date() });
      await refreshSleepBetween(relayOf(), { userA: ownerId, userB: otherId })
        .catch((error: unknown) => logError(fastify.log, 'Sleep not refreshed after settings:', error));
      return sendSuccess(reply, { ...settings, ...(await sleepLockFieldsOf(fastify.prisma, ownerId, otherId)) });
    } catch (error) {
      logError(fastify.log, 'Sleep settings write error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  return {
    states: { schema: itemsOf(sleepStateSchema), limiter: reads, read: states },
    personSettings: { schema: personSettingsSchema, limiter: reads, read: personSettings },
  };
}
