/**
 * `GET /me/media-library` — la source « Scènes » du sélecteur d'attachements
 * (conception § 3.1, S3) : les médias de MES stories, réels et publications,
 * aplatis, chacun avec la référence de sa publication (`postId`, type, date),
 * pour l'envoyer comme média qui garde son origine ou comme lien.
 *
 * Seuls les posts de l'appelant, non supprimés. Pagination keyset sur les
 * posts (un post apporte tous ses médias, dans leur ordre).
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { UnifiedAuthRequest } from '../../middleware/auth';
import { validatePagination } from '../../utils/pagination';
import { sendError, sendInternalError, sendSuccess } from '../../utils/response.js';
import { enhancedLogger } from '../../utils/logger-enhanced';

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
    const q = (request.query ?? {}) as Record<string, unknown>;
    const kind = mediaLibraryKind(q.kind);
    if (!kind) return sendError(reply, 400, 'kind must be story, reel or post', { code: 'INVALID_KIND' });
    /* #21606 — même SSOT, mêmes deux défauts refermés que sur `me/kernel.ts` :
       `?limit=0` rendait une page pleine, et `?limit=30.7` un `take`
       fractionnaire. Page au curseur, donc l'`offset` du SSOT ne sert pas. */
    const { limit } = validatePagination('0', typeof q.limit === 'string' ? q.limit : undefined, { defaultLimit: 30, maxLimit: 60 });
    const cursor = typeof q.cursor === 'string' && /^[a-f0-9]{24}$/.test(q.cursor) ? q.cursor : null;
    try {
      const posts = await fastify.prisma.post.findMany({
        where: {
          authorId: ctx.registeredUser.id,
          type: KIND_TO_TYPE[kind],
          deletedAt: null,
          ...(cursor ? { id: { lt: cursor } } : {}),
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
        select: {
          id: true,
          type: true,
          createdAt: true,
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
