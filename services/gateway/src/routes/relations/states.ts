import type { FastifyInstance, FastifyRequest } from 'fastify';
import { RELATION_STATE_KINDS, type RelationStateKind } from '@meeshy/shared/types/relation-states';
import { blocksSchema, composeBlocks, requestedBlocks, type AggregateBlocks } from '../../utils/aggregate-blocks';
import { logError } from '../../utils/logger';
import { sendInternalError, sendSuccess } from '../../utils/response';
import { errorResponses, relationLimiter } from './shared';

export type RelationStateBlocks = AggregateBlocks<RelationStateKind, { readonly readerId: string }>;

/**
 * LES ÉTATS DE MES PROCHES EN UNE RÉPONSE (#26659) : `GET /relations/states?kinds=battery,sleep,…`, le
 * rattrapage d'une connexion en un aller-retour au lieu de quatorze.
 *
 * Aucune règle ne vit ici. Chaque bloc est le verdict de sa route unitaire (niveau, accord de la cible, âge
 * de la mesure, verrou, registre des lecteurs servis), lu par la même fonction et compté par le même
 * compteur ; les liens, les blocages et les comptes se lisent une fois pour tous (`sharedReads`). Un état
 * refusé, limité ou en panne est ABSENT : le client garde ce qu'il montre et relit la route de cet état.
 *
 * `private, no-store` : la réponse réunit des positions et des états de santé, et une batterie ou une heure
 * qui bouge la change à chaque lecture. Un cache n'y gagnerait rien et en garderait une copie.
 */
export function registerRelationStates(fastify: FastifyInstance, blocks: RelationStateBlocks): void {
  const reads = relationLimiter(fastify, 'rel:states:r', 120);

  fastify.get('/states', {
    onRequest: [fastify.authenticate],
    preHandler: [reads.middleware()],
    schema: {
      description: 'Several shared states of my links in one response: `?kinds=` names the per-state routes to read (GET /relations/<kind>), all of them when absent; an unknown name is ignored. Each block is exactly the `data` of its own route, under its own rules and quota; a block that is refused, rate-limited or failing is absent — absent never means empty.',
      tags: ['relations'],
      summary: 'Shared states of my links, grouped',
      querystring: { type: 'object', properties: { kinds: { type: 'string', maxLength: 512 } } },
      response: {
        200: { type: 'object', properties: { success: { type: 'boolean' }, data: { type: 'object', properties: { states: blocksSchema(blocks) } } } },
        ...errorResponses,
      },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Querystring: { kinds?: string } }>, reply) => {
    try {
      const states = await composeBlocks({
        blocks,
        requested: requestedBlocks(request.query.kinds, RELATION_STATE_KINDS),
        params: { readerId: request.user!.userId },
        request,
        onFailure: (kind, error) => logError(fastify.log, `Relation states: ${kind} not served:`, error),
      });
      return sendSuccess(reply.header('Cache-Control', 'private, no-store'), { states });
    } catch (error) {
      logError(fastify.log, 'Relation states error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
