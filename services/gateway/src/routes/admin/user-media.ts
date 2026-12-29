/**
 * GET /admin/users/:userId/media — les médias d'un membre : ceux de ses posts
 * (`post.authorId`) et ceux de ses messages (`uploadedBy`), par récence.
 *
 * La LISTE s'ouvre à `canViewUsers`. Le FICHIER d'un message est une
 * correspondance privée : il suit la règle de la lecture d'une conversation
 * (`conversation-attachments-sovereign.ts`, #11510) — le rang d'administration,
 * un motif écrit sauf pour le rang souverain, et une trace. Sans cela, la ligne
 * reste ; son adresse et son nom tombent à `null` sous `isProtected`, que la
 * console affiche déjà : un client livré avant cette règle continue de
 * fonctionner.
 */
import type { FastifyInstance } from 'fastify';
import { requireUserViewAccess } from '../../middleware/admin-user-auth.middleware';
import { withAudit } from '../../middleware/authorize';
import { judgeReason } from '../../middleware/sovereign-reason';
import { validatePagination } from '../../utils/pagination';
import { sendInternalError, sendNotFound, sendPaginatedSuccess } from '../../utils/response';
import { logError } from '../../utils/logger.js';
import { countByIds, newestByIds } from '../../utils/read-by-ids';
import { authoredPostIds } from '../../services/posts/authoredPosts';
import { adminViewer } from './oversight-viewer';
import {
  attachmentProtectionSelect,
  messageProtectionSelect,
  mediaAttachmentIsProtected,
  type MessageProtectionContext
} from './media-protection';

const REASON_MIN_LENGTH = 10;
/** Le motif est recopié dans le journal à chaque page : la même borne que la lecture d'une conversation. */
const REASON_MAX_LENGTH = 500;

export function registerUserMediaRoute(fastify: FastifyInstance): void {
  fastify.get<{
    Params: { userId: string };
    Querystring: { offset?: string; limit?: string; reason?: string };
  }>('/admin/users/:userId/media', {
    preHandler: [fastify.authenticate, requireUserViewAccess]
  }, async (request, reply) => {
    try {
      const { userId } = request.params;
      const { offset = '0', limit } = request.query;
      const { offset: offsetNum, limit: limitNum } = validatePagination(offset, limit, { defaultLimit: 20, maxLimit: 100 });

      const userExists = await fastify.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
      if (!userExists) {
        return sendNotFound(reply, 'Utilisateur non trouvé');
      }

      // The first (offset + limit) of the merged stream are guaranteed to be
      // within the first (offset + limit) of each source, so taking that many
      // from each is sufficient for a correct slice after merge.
      const window = offsetNum + limitNum;
      const verdict = judgeReason(request, request.query.reason, REASON_MIN_LENGTH);
      const opensMessageFiles = verdict.ok && adminViewer(request).hasAdminRank;
      const postIds = await authoredPostIds(fastify.prisma, { authorId: userId });
      const attWhere = { uploadedBy: userId };
      const mediaSelect = {
        id: true, originalName: true, mimeType: true, fileUrl: true, thumbnailUrl: true,
        fileSize: true, width: true, height: true, duration: true, createdAt: true
      } as const;
      // #4157 c.4 / #4333 — la protection d'un média se lit aux DEUX niveaux
      // qui la déclarent : le MESSAGE et la PIÈCE JOINTE elle-même (voir
      // `media-protection.ts` pour la raison — une seule des deux lectures ne
      // suffit pas). `PostMedia` n'a AUCUNE de ces colonnes (vérifié au
      // schéma) : un post n'est pas éphémère, seul le versant
      // `messageAttachment` les demande.
      const [postMedia, attachments, postCount, attCount] = await Promise.all([
        newestByIds(postIds, window, (ids) => fastify.prisma.postMedia.findMany({
          where: { postId: { in: ids } },
          select: { ...mediaSelect, postId: true },
          orderBy: { createdAt: 'desc' },
          take: window
        })),
        fastify.prisma.messageAttachment.findMany({
          where: attWhere,
          select: {
            ...mediaSelect,
            messageId: true,
            ...attachmentProtectionSelect,
            message: { select: messageProtectionSelect }
          },
          orderBy: { createdAt: 'desc' },
          take: window
        }),
        countByIds(postIds, (ids) => fastify.prisma.postMedia.count({ where: { postId: { in: ids } } })),
        fastify.prisma.messageAttachment.count({ where: attWhere })
      ]);

      /**
       * Un média protégé reste LISTÉ — un administrateur doit pouvoir constater
       * qu'il existe, sa taille, sa date, le message qui le porte — mais son
       * CONTENU ne voyage pas : `fileUrl`, `thumbnailUrl` et `originalName` (un
       * nom dit souvent ce que le fichier contient) tombent à `null`, et
       * `isProtected` dit pourquoi la ligne est amputée, plutôt que de laisser
       * croire à un média sans fichier. Masquer la ligne entière priverait la
       * modération d'un fait qu'elle a le droit de connaître ; servir l'URL la
       * ferait sortir du produit par une porte que le reste du produit ferme.
       */
      const toMedia = (m: Record<string, unknown>, source: 'post' | 'message', contextId: unknown) => {
        const protege = source === 'message' && (!opensMessageFiles || mediaAttachmentIsProtected(
          m as Parameters<typeof mediaAttachmentIsProtected>[0],
          m.message as MessageProtectionContext | null | undefined
        ));
        return {
          id: m.id,
          originalName: protege ? null : m.originalName,
          mimeType: m.mimeType,
          fileUrl: protege ? null : m.fileUrl,
          thumbnailUrl: protege ? null : m.thumbnailUrl,
          fileSize: m.fileSize,
          width: m.width,
          height: m.height,
          duration: m.duration,
          createdAt: m.createdAt as string | Date,
          source,
          contextId,
          isProtected: protege
        };
      };

      const merged = [
        ...postMedia.map((m) => toMedia(m as Record<string, unknown>, 'post', (m as Record<string, unknown>).postId)),
        ...attachments.map((m) => toMedia(m as Record<string, unknown>, 'message', (m as Record<string, unknown>).messageId))
      ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      const pageSlice = merged.slice(offsetNum, offsetNum + limitNum);
      const total = postCount + attCount;

      if (opensMessageFiles) {
        await withAudit(request, {
          action: 'ADMIN_USER_MESSAGE_FILES_READ',
          entityId: userId,
          reason: verdict.reason?.slice(0, REASON_MAX_LENGTH),
          changes: { offset: offsetNum, limit: limitNum }
        });
      }

      return sendPaginatedSuccess(reply, pageSlice, {
        total,
        offset: offsetNum,
        limit: limitNum,
        hasMore: offsetNum + pageSlice.length < total
      });
    } catch (error) {
      logError(fastify.log, 'Error fetching user media', error);
      return sendInternalError(reply, 'Internal server error', { message: 'Failed to fetch user media' });
    }
  });
}
