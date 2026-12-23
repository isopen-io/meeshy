import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { buildPostReplyTo, POST_REPLY_SNAPSHOT_SELECT, type PostReplyTo } from './postReplySnapshot';

/**
 * Gèle un snapshot du post cité (`metadata.postReplyTo`) au moment de la
 * réponse. Best-effort : en cas d'échec ou de post introuvable, retourne null
 * (l'enrichissement GET retombe sur la résolution live de `storyReplyToId`).
 */
export async function capturePostReplyTo(prisma: Pick<PrismaClient, 'post'>, postId: string): Promise<PostReplyTo | null> {
  try {
    const post = await prisma.post.findUnique({
      where: { id: postId },
      select: POST_REPLY_SNAPSHOT_SELECT,
    });
    if (!post) return null;
    return buildPostReplyTo(post);
  } catch (error) {
    enhancedLogger.warn('capturePostReplyTo failed', { postId, error });
    return null;
  }
}
