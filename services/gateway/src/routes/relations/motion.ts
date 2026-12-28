import type { FastifyInstance } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { motionPersonSettingsUpdateSchema } from '@meeshy/shared/types/motion';
import { motionRelayDepsOf } from '../../services/motion/motionDeps';
import { motionSnapshotFor, refreshMotionBetween } from '../../services/motion/motionRelay';
import { readMotionPersonSettings, writeMotionPersonSettings } from '../../services/motion/motionSettings';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendBadRequest, sendInternalError, sendNotFound, sendSuccess } from '../../utils/response';
import { itemsOf, type PersonSettingsParams, type RelationBlocks } from './blocks';
import { errorResponses, otherUserOf, relationLimiter, userIdParams } from './shared';
import { bloodLockFieldsOf, bloodLockResponseProperties } from './blood-lock';

/**
 * Le mode de déplacement est HORS du pacte du Sang (#18742) : seul un accord STOCKÉ par personne l'ouvre,
 * et un retrait par personne s'écrit toujours — `lockedByLevel` le dit faux pour ce réglage. Son entrée
 * au pacte (défaut actif + verrou) attend une décision du porteur.
 */
const motionLockFieldsOf = async (prisma: Parameters<typeof bloodLockFieldsOf>[0], ownerId: string, otherId: string) =>
  ({ ...(await bloodLockFieldsOf(prisma, ownerId, otherId)), lockedByLevel: false });

/** L'état servi, déclaré CHAMP PAR CHAMP : rien d'autre que ce que `MotionState` porte ne quitte la passerelle. */
export const motionStateSchema = {
  type: 'object',
  properties: { userId: { type: 'string' }, mode: { type: 'string' }, since: { type: 'string' }, expiresAt: { type: 'string' } },
} as const;

const personSettingsSchema = { type: 'object', properties: { ...bloodLockResponseProperties, userId: { type: 'string' }, shared: { type: 'boolean' } } } as const;
const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;
const motionErrors = { ...errorResponses, 403: errorResponseSchema } as const;

/**
 * LE MODE DE DÉPLACEMENT de mes Sangs (#18742, TEL-06 ; ACT-02 #18754) : le rattrapage des modes en cours,
 * et ce que je partage du mien à une personne. Le direct passe par `motion:updated` / `motion:cleared`.
 */
export function registerRelationMotion(fastify: FastifyInstance): RelationBlocks {
  const reads = relationLimiter(fastify, 'rel:motion:r', 120);
  const writes = relationLimiter(fastify, 'rel:motion:w', 30);
  const relayOf = () => motionRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });
  const states = ({ readerId }: { readonly readerId: string }) => motionSnapshotFor(relayOf(), readerId);
  const personSettings = async ({ prisma, ownerId, otherId, now }: PersonSettingsParams) =>
    ({ ...(await readMotionPersonSettings(prisma, { ownerId, otherId, now })), ...(await motionLockFieldsOf(prisma, ownerId, otherId)) });

  fastify.get('/motion', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'How my Blood links who share it with me are moving right now (walking, cycling, automotive, transit, stationary) and since when — never where.',
      tags: ['relations'],
      summary: 'Motion modes of my links',
      response: { 200: envelope(itemsOf(motionStateSchema)), ...motionErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await states({ readerId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Motion snapshot error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.get<{ Params: { userId: string } }>('/:userId/motion/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'Whether this person sees how I am moving. Off until I turn it on, at Blood.',
      tags: ['relations'],
      summary: 'Motion sharing for one link',
      params: userIdParams,
      response: { 200: envelope(personSettingsSchema), ...motionErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    try {
      return sendSuccess(reply, await personSettings({ prisma: fastify.prisma, ownerId: request.user!.userId, otherId, now: new Date() }));
    } catch (error) {
      logError(fastify.log, 'Motion settings read error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put<{ Params: { userId: string } }>('/:userId/motion/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [writes.middleware()],
    schema: {
      description: 'Share or withdraw, with this person, how I am moving.',
      tags: ['relations'],
      summary: 'Update motion sharing for one link',
      params: userIdParams,
      response: { 200: envelope(personSettingsSchema), ...motionErrors },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    const otherId = otherUserOf(request, reply);
    if (!otherId) return reply;
    const parsed = motionPersonSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) return sendBadRequest(reply, 'Réglage illisible');
    try {
      const ownerId = request.user!.userId;
      const other = await fastify.prisma.user.findUnique({ where: { id: otherId }, select: { id: true } });
      if (!other) return sendNotFound(reply, 'Personne introuvable');
      const settings = await writeMotionPersonSettings(fastify.prisma, { ownerId, otherId, update: { shared: parsed.data.shared }, now: new Date() });
      await refreshMotionBetween(relayOf(), { userA: ownerId, userB: otherId })
        .catch((error: unknown) => logError(fastify.log, 'Motion not refreshed after settings:', error));
      return sendSuccess(reply, { ...settings, ...(await motionLockFieldsOf(fastify.prisma, ownerId, otherId)) });
    } catch (error) {
      logError(fastify.log, 'Motion settings write error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  return {
    states: { schema: itemsOf(motionStateSchema), limiter: reads, read: states },
    personSettings: { schema: personSettingsSchema, limiter: reads, read: personSettings },
  };
}
