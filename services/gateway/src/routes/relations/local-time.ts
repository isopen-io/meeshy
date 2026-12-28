import type { FastifyInstance } from 'fastify';
import { localTimeRelayDepsOf } from '../../services/localTime/localTimeDeps';
import { localTimeSnapshotFor } from '../../services/localTime/localTimeRelay';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendInternalError, sendSuccess } from '../../utils/response';
import { itemsOf, type RelationStateBlock } from './blocks';
import { errorResponses, relationLimiter } from './shared';

/** L'état servi, déclaré CHAMP PAR CHAMP : rien d'autre que ce que `LocalTimeState` porte ne quitte la passerelle. */
export const localTimeStateSchema = { type: 'object', properties: { userId: { type: 'string' }, timeZone: { type: 'string' } } } as const;

/**
 * L'HEURE LOCALE de mes Amis, Proches et Sangs (#18739) : le rattrapage des fuseaux servis. Le direct
 * passe par `local-time:updated` / `local-time:cleared`.
 */
export function registerRelationLocalTime(fastify: FastifyInstance): RelationStateBlock {
  const reads = relationLimiter(fastify, 'rel:ltime:r', 120);
  const relayOf = () => localTimeRelayDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify) });
  const states = ({ readerId }: { readonly readerId: string }) => localTimeSnapshotFor(relayOf(), readerId);

  fastify.get('/local-times', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'The time zone of every Friend, Close or Blood link who shares it with me — never a position.',
      tags: ['relations'],
      summary: 'Local times of my links',
      response: { 200: { type: 'object', properties: { success: { type: 'boolean' }, data: itemsOf(localTimeStateSchema) } }, ...errorResponses },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await states({ readerId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Local time snapshot error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  return { schema: itemsOf(localTimeStateSchema), limiter: reads, read: states };
}
