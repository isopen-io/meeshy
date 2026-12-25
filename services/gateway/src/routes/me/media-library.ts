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
 * l'auteur d'origine ne part jamais. Toute autre origine le nie en clair : un
 * client n'offre au Kernel que ce qui dit `false`.
 *
 * Écran P4 : chaque origine porte l'EXTRAIT du texte de sa publication (le
 * titre de sa section), et `q` ne garde que les publications de l'appelant
 * dont le texte le contient — « Chercher dans mes publications ». Le texte
 * d'une COPIE n'est pas l'œuvre de l'appelant : il ne part pas en extrait et
 * `q` ne le cherche pas (seules ses propres œuvres répondent à une recherche).
 * `contains` insensible est, sur MongoDB, un `$regex` `i` : sans casse,
 * sensible aux accents — le client filtre sous le doigt avec la même règle.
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

const EXCERPT_LENGTH = 80;

/** La première ligne du texte d'une publication, bornée ; rien pour un texte vide. */
export function mediaLibraryExcerpt(content: string | null | undefined): string | undefined {
  const line = (content ?? '').trim().split('\n')[0]?.trim() ?? '';
  return line ? line.slice(0, EXCERPT_LENGTH) : undefined;
}

function mediaLibraryQuery(value: unknown): string | null {
  const needle = typeof value === 'string' ? value.trim().slice(0, EXCERPT_LENGTH) : '';
  return needle || null;
}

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
    const needle = mediaLibraryQuery(q.q);
    const cursor = typeof q.cursor === 'string' && /^[a-f0-9]{24}$/.test(q.cursor) ? q.cursor : null;
    try {
      const posts = await fastify.prisma.post.findMany({
        where: {
          authorId: viewerId,
          type: KIND_TO_TYPE[kind],
          deletedAt: NOT_DELETED,
          ...(cursor ? { id: { lt: cursor } } : {}),
          ...(needle ? {
            content: { contains: needle, mode: 'insensitive' as const },
            AND: [{ OR: [{ snapshotAuthorId: null }, { snapshotAuthorId: { isSet: false } }, { snapshotAuthorId: viewerId }] }],
          } : {}),
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
        select: {
          id: true,
          type: true,
          createdAt: true,
          content: true,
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
      const items = page.flatMap((post) => {
        const isCopy = copiesAnotherOnesWork({ snapshotAuthorId: post.snapshotAuthorId, authorId: viewerId });
        const excerpt = isCopy ? undefined : mediaLibraryExcerpt(post.content);
        return post.media.map((m, index) => ({
          ...m,
          origin: {
            postId: post.id,
            type: post.type,
            createdAt: post.createdAt.toISOString(),
            mediaIndex: index,
            mediaCount: post.media.length,
            ...(excerpt ? { excerpt } : {}),
            copiesEphemeralSource: isCopy,
          },
        }));
      });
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
