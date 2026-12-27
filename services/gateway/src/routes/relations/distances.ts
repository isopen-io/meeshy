import type { FastifyInstance } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { bloodDistanceDepsOf } from '../../services/bloodDistance/bloodDistanceDeps';
import { bloodDistanceSnapshotFor } from '../../services/bloodDistance/bloodDistanceRelay';
import { relationIoOf } from '../../socketio/relationEvents';
import { logError } from '../../utils/logger';
import { sendInternalError, sendSuccess } from '../../utils/response';
import { itemsOf, type RelationStateBlock } from './blocks';
import { errorResponses, relationLimiter } from './shared';

/** L'état servi, déclaré CHAMP PAR CHAMP : rien d'autre que ce que `BloodDistanceState` porte ne quitte la passerelle — jamais une coordonnée. */
export const bloodDistanceStateSchema = {
  type: 'object',
  properties: {
    userId: { type: 'string' },
    distance: { type: 'object', properties: { meters: { type: 'integer' }, bucket: { type: 'string' } } },
    measuredAt: { type: 'string' },
    expiresAt: { type: 'string' },
  },
} as const;

const envelope = (data: Record<string, unknown>) => ({ type: 'object', properties: { success: { type: 'boolean' }, data } }) as const;

/**
 * LA DISTANCE DE MES SANGS (#18752, PRX-01) : le rattrapage des distances servies, à la connexion. Le direct
 * passe par `blood-distance:updated` / `blood-distance:cleared`. Aucun réglage propre : la distance suit la
 * position du Sang (consentement, fantôme, coupure de réception), et le drapeau de la position — hors
 * drapeau, la liste est vide.
 */
export function registerRelationDistances(fastify: FastifyInstance): RelationStateBlock {
  const reads = relationLimiter(fastify, 'rel:distance:r', 120);
  const states = ({ readerId }: { readonly readerId: string }) =>
    bloodDistanceSnapshotFor(bloodDistanceDepsOf({ prisma: fastify.prisma, io: relationIoOf(fastify), report: (error) => logError(fastify.log, 'Blood distance side effect:', error) }), readerId);

  fastify.get('/distances', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'How far each Blood link whose location I already see is from me, computed by the server from the two latest locations and rounded (near < 100 m, 100 m steps under 1 km, 0.1 km under 10 km, whole km beyond) — never a coordinate.',
      tags: ['relations'],
      summary: 'Distances to my Blood links',
      response: { 200: envelope(itemsOf(bloodDistanceStateSchema)), ...errorResponses, 403: errorResponseSchema },
      security: [{ bearerAuth: [] }],
    },
  }, async (request, reply) => {
    try {
      return sendSuccess(reply, await states({ readerId: request.user!.userId }));
    } catch (error) {
      logError(fastify.log, 'Blood distance snapshot error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  return { schema: itemsOf(bloodDistanceStateSchema), limiter: reads, read: states };
}
