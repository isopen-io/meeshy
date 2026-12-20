import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { MentionedUser } from '@meeshy/shared/types';

import { resolveMentionedUsers } from '../MentionService';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { reachablePostMentions, type PostMentionReachPrisma } from './postMentionReach';

/**
 * Qui un COMMENTAIRE a le droit de nommer (#24762) : la loi de portée des
 * posts (#24657), jugée pour l'auteur du commentaire sur le post qui le range.
 * Une loi illisible ne nomme personne — rien ne s'écrit, rien ne se notifie.
 */
export async function admitCommentMentions(
  prisma: PostMentionReachPrisma,
  params: { readonly postId: string; readonly commenterId: string; readonly candidateIds: readonly string[] }
): Promise<string[]> {
  if (params.candidateIds.length === 0) return [];
  try {
    const reachable = await reachablePostMentions(prisma, {
      postId: params.postId,
      authorId: params.commenterId,
      candidateIds: params.candidateIds,
    });
    return params.candidateIds.filter((id) => reachable.has(id));
  } catch (error) {
    enhancedLogger.warn('[commentMentions] reach unreadable, nobody named', { error });
    return [];
  }
}

type ServedComment = { readonly id: string; readonly content?: string | null };

/**
 * Les mentions qu'une page de commentaires DÉCRIT : celles que l'écriture a
 * retenues (`CommentMention`), jamais un pseudo relu dans le texte brut — qui
 * servait le nom et l'avatar de tout compte actif, bloqué ou caché compris.
 * Une lecture en échec ne décrit personne.
 */
export async function servedCommentMentions(
  prisma: PrismaClient,
  comments: readonly ServedComment[]
): Promise<MentionedUser[]> {
  const written = comments.filter((comment): comment is ServedComment & { content: string } => Boolean(comment.content));
  if (written.length === 0) return [];
  try {
    const rows = await prisma.commentMention.findMany({
      where: { commentId: { in: written.map((comment) => comment.id) } },
      select: { mentionedUser: { select: { username: true } } },
    });
    const validated = rows.map((row) => row.mentionedUser.username);
    return await resolveMentionedUsers(prisma, written.map((comment) => comment.content), { validated });
  } catch (error) {
    enhancedLogger.warn('[commentMentions] served mentions unreadable', { error });
    return [];
  }
}
