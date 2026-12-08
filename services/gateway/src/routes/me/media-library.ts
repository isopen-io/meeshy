/**
 * `GET /me/media-library` — la source « Scènes » du sélecteur d'attachements
 * (conception § 3.1, S3) : les médias de MES stories, réels et publications,
 * aplatis, chacun avec la référence de sa publication (`postId`, type, date),
 * pour l'envoyer comme média qui garde son origine ou comme lien.
 *
 * Seuls les posts de l'appelant, non supprimés. Pagination keyset sur les
 * posts (un post apporte tous ses médias, dans leur ordre).
 *
 * La COPIE d'une story d'un autre (`snapshotAuthorId`) est rangée sous
 * l'appelant : son origine porte `copiesEphemeralSource`, l'identifiant de
 * l'auteur d'origine ne part jamais. Le client ne l'offre pas au Kernel.
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { UnifiedAuthRequest } from '../../middleware/auth';
import { sendError, sendInternalError, sendSuccess } from '../../utils/response.js';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { validatePagination } from '../../utils/pagination';
import { NOT_DELETED } from '../../services/posts/softDelete';
import { copiesAnotherOnesWork } from '../../services/posts/copyMarker';

const logger = enhancedLogger.child({ module: 'MediaLibrary' });

const KIND_TO_TYPE = { story: 'STORY', reel: 'REEL', post: 'POST' } as const;
export type MediaLibraryKind = keyof typeof KIND_TO_TYPE;

export function mediaLibraryKind(value: unknown): MediaLibraryKind | null {
  return value === 'story' || value === 'reel' || value === 'post' ? value : null;
}

export default async function mediaLibraryMeRoutes(fastify: FastifyInstance) {
  fastify.get('/media-library', { preValidation: [fastify.authenticate] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ctx = (request as unknown as UnifiedAuthRequest).authContext;
    if (!ctx?.isAuthenticated || !ctx.registeredUser) return sendError(reply, 401, 'Authentication required', { code: 'UNAUTHORIZED' });
    const viewerId = ctx.registeredUser.id;
    const q = (request.query ?? {}) as Record<string, unknown>;
    const kind = mediaLibraryKind(q.kind);
    if (!kind) return sendError(reply, 400, 'kind must be story, reel or post', { code: 'INVALID_KIND' });
    // SSOT de la pagination (#21564) : une seule source décode une borne de page.
    const { limit } = validatePagination(undefined, typeof q.limit === 'string' ? q.limit : undefined, { defaultLimit: 30, maxLimit: 60 });
    const cursor = typeof q.cursor === 'string' && /^[a-f0-9]{24}$/.test(q.cursor) ? q.cursor : null;
    try {
      const posts = await fastify.prisma.post.findMany({
        where: {
          authorId: viewerId,
          type: KIND_TO_TYPE[kind],
          deletedAt: NOT_DELETED,
          ...(cursor ? { id: { lt: cursor } } : {}),
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
        select: {
          id: true,
          type: true,
          createdAt: true,
          snapshotAuthorId: true,
          media: {
            orderBy: { order: 'asc' },
            select: {
              id: true, mimeType: true, fileUrl: true, thumbnailUrl: true, thumbHash: true,
              width: true, height: true, duration: true, fileSize: true, originalName: true,
            },
          },
        },
      });
      const hasMore = posts.length > limit;
      const page = posts.slice(0, limit);
      const items = page.flatMap((post) =>
        post.media.map((m, index) => ({
          ...m,
          origin: {
            postId: post.id,
            type: post.type,
            createdAt: post.createdAt.toISOString(),
            mediaIndex: index,
            mediaCount: post.media.length,
            ...(copiesAnotherOnesWork({ snapshotAuthorId: post.snapshotAuthorId, authorId: viewerId }) ? { copiesEphemeralSource: true } : {}),
          },
        }))
      );
      reply.header('Cache-Control', 'private, no-cache');
      return sendSuccess(reply, items, {
        pagination: { limit, hasMore, nextCursor: hasMore ? page[page.length - 1]!.id : null },
      });
    } catch (error) {
      logger.error('media library read failed', error);
      return sendInternalError(reply, 'Failed to read media library');
    }
  });
}
