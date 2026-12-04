/**
 * LA LISTE DES RÉPONSES D'UN COMMENTAIRE — une route, une surface.
 *
 * Sortie de `comments.ts` le 2026-12-04 : ce fichier était à 999 lignes, une
 * sous le plafond de 1 000 du cliquet #4426, et la règle du dépôt est
 * d'EXTRAIRE avant d'ajouter. L'extraction se fait par RESPONSABILITÉ et non par
 * tranche : lister les réponses est une surface entière, qui ne partage aucun
 * état avec les autres routes du fichier d'origine.
 *
 * ─── CETTE ROUTE EST LE TROISIÈME CHEMIN DE LECTURE D'UN COMMENTAIRE ──────
 *
 * Et c'est ce qui l'a rendue intéressante au moment de l'extraction. #20721
 * écrivait que la loi des auteurs du fil vivait là « que seuls les chemins
 * d'AJOUT et de LECTURE interrogent » ; il y en a TROIS en lecture — traduire,
 * synchroniser le roster, et CELUI-CI — et le troisième ne gardait que
 * l'audience du post (#21498). Les réponses des TIERS au commentaire d'un auteur
 * séparé étaient donc servies : `withoutSeparatedAuthors` n'écarte que les
 * lignes de cet auteur lui-même.
 *
 * > Une énumération de chemins porte DEUX affirmations : « ces chemins
 * > appliquent la règle » — vérifiable — et « ce sont les chemins où elle
 * > s'applique » — presque jamais vérifiée.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { UnifiedAuthRequest } from '../../middleware/auth';
import type { PostCommentService } from '../../services/PostCommentService';
import { canUserConsumeThread, loadCommentPostAcl } from '../../services/posts/postVisibility';
import { resolveMentionedUsers } from '../../services/MentionService';
import { serveCitedPostMedia } from '../../services/posts/citedPostMediaBackfill';
import { hoistCommentCarriers } from './commentCarriers';
import { threadReadSeparated } from './separationGates';
import { FeedQuerySchema, type CommentParams } from './types';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { sendBadRequest, sendInternalError, sendNotFound, sendSuccess } from '../../utils/response';

export function registerCommentRepliesRoute(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  commentService: PostCommentService,
  /**
   * Le `preValidation` de Fastify, TYPÉ — et non `any` comme au site d'origine
   * (`comments.ts`, dette héritée). Un fichier NEUF ne reprend pas une dette que
   * le cliquet refuse, et `tsc` accepte cette forme sans rien changer ailleurs.
   */
  requiredAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>,
): void {
  // GET /posts/:postId/comments/:commentId/replies — Replies to a comment
  fastify.get('/posts/:postId/comments/:commentId/replies', {
    preValidation: [requiredAuth],
  }, async (request: FastifyRequest<{ Params: CommentParams }>, reply: FastifyReply) => {
    try {
      const { commentId } = request.params;
      const query = FeedQuerySchema.safeParse(request.query);
      // Une requête malformée est REFUSÉE, jamais remplacée par des défauts
      // (#4339, dette nommée par `no-silent-query-fallback-guard`). Le repli
      // silencieux rendait la première page à qui demandait `?limit=abc` ou
      // `?cursor=<expiré>` : l'appelant croyait paginer, et recevait
      // indéfiniment le même début de fil sans qu'aucune erreur ne le dise.
      if (!query.success) {
        return sendBadRequest(reply, 'Invalid query parameters', { code: 'VALIDATION_ERROR' });
      }
      const { cursor, limit } = query.data;

      const authContext = (request as UnifiedAuthRequest).authContext;
      const currentUserId = authContext.type === 'user' && !authContext.isAnonymous ? authContext.userId : undefined;

      // Le post est résolu DEPUIS le commentaire : cette route n'adresse la
      // cible que par `commentId`, donc le `:postId` du chemin peut nommer
      // n'importe quel post public tout en visant le fil d'un post privé.
      // La porte de LECTURE du fil, troisième de son espèce (#21498) :
      // `separationGates.ts` § `threadReadSeparated`.
      const thread = await loadCommentPostAcl(prisma, commentId);
      if (
        !thread ||
        !(await canUserConsumeThread(prisma, thread, currentUserId)) ||
        (await threadReadSeparated(prisma, thread, currentUserId))
      ) {
        return sendNotFound(reply, 'Comment not found', { code: 'COMMENT_NOT_FOUND' });
      }

      const result = await commentService.getReplies(commentId, cursor, limit, currentUserId);

      const replyContents = result.items
        .map((c: any) => c.content as string)
        .filter(Boolean);
      const replyMentionedUsers = replyContents.length > 0
        ? await resolveMentionedUsers(prisma, replyContents)
        : [];

      reply.header('Cache-Control', 'private, no-cache');
      const reponsesServies = await serveCitedPostMedia(
        prisma,
        result.items.map((r) => hoistCommentCarriers(r as unknown as Record<string, unknown>)),
      );
      return sendSuccess(reply, reponsesServies, {
        pagination: { limit, hasMore: result.hasMore, nextCursor: result.nextCursor },
        meta: { mentionedUsers: replyMentionedUsers },
      });
    } catch (error) {
      enhancedLogger.error('[GET comments/:commentId/replies]', error);
      return sendInternalError(reply, 'Internal server error', { code: 'INTERNAL_ERROR' });
    }
  });
}
