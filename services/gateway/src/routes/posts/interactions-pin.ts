/**
 * L'ÉPINGLAGE D'UNE PUBLICATION — deux routes, un seul service.
 *
 * Sorti de `interactions.ts` le 2026-12-04 : ce fichier était à 999 lignes, une
 * sous le plafond de 1 000 du cliquet #4426, et la règle du dépôt est
 * d'EXTRAIRE avant d'ajouter. L'extraction se fait par RESPONSABILITÉ et non par
 * tranche — épingler est une surface entière, qui ne dépend que de
 * `PostService.pinPost` / `unpinPost` et ne partage aucun état avec les onze
 * autres routes du fichier d'origine.
 *
 * La règle qu'elles portent est inchangée : seul l'AUTEUR épingle, et le refus
 * distingue « pas l'auteur » (403) de « introuvable » (404) — ce que l'auteur
 * d'une publication peut apprendre sans rien révéler à personne d'autre.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PostService } from '../../services/PostService';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { sendForbidden, sendInternalError, sendNotFound, sendSuccess, sendUnauthorized } from '../../utils/response';
import { postIdParamsSchema, type PostParams } from './types';

export function registerPinRoutes(
  fastify: FastifyInstance,
  postService: PostService,
  /* `any` comme chez l'appelant : la passerelle n'a pas de type partagé pour un
     `preValidation`, et en inventer un ici le ferait diverger du site d'origine. */
  requiredAuth: any,
): void {
  // POST /posts/:postId/pin — Pin a post (author only)
  fastify.post('/posts/:postId/pin', {
    schema: { params: postIdParamsSchema },
    preValidation: [requiredAuth],
  }, async (request: FastifyRequest<{ Params: PostParams }>, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext?.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      const { postId } = request.params;
      const post = await postService.pinPost(postId, authContext.registeredUser.id);
      if (!post) {
        return sendNotFound(reply, 'Post not found', { code: 'POST_NOT_FOUND' });
      }

      return sendSuccess(reply, { pinned: true });
    } catch (error) {
      if (error instanceof Error && error.message === 'FORBIDDEN') {
        return sendForbidden(reply, 'Only the author can pin this post', { code: 'FORBIDDEN' });
      }
      enhancedLogger.error('[POST /posts/:postId/pin]', error);
      return sendInternalError(reply, 'Internal server error', { code: 'INTERNAL_ERROR' });
    }
  });

  // DELETE /posts/:postId/pin — Unpin a post (author only)
  fastify.delete('/posts/:postId/pin', {
    schema: { params: postIdParamsSchema },
    preValidation: [requiredAuth],
  }, async (request: FastifyRequest<{ Params: PostParams }>, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext?.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      const { postId } = request.params;
      const post = await postService.unpinPost(postId, authContext.registeredUser.id);
      if (!post) {
        return sendNotFound(reply, 'Post not found', { code: 'POST_NOT_FOUND' });
      }

      return sendSuccess(reply, { pinned: false });
    } catch (error) {
      if (error instanceof Error && error.message === 'FORBIDDEN') {
        return sendForbidden(reply, 'Only the author can unpin this post', { code: 'FORBIDDEN' });
      }
      enhancedLogger.error('[DELETE /posts/:postId/pin]', error);
      return sendInternalError(reply, 'Internal server error', { code: 'INTERNAL_ERROR' });
    }
  });
}
