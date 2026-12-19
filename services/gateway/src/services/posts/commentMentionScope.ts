import type { PrismaClient } from '@meeshy/shared/prisma/client';

import type { MentionedUsersScope } from '../MentionService';
import { enhancedLogger } from '../../utils/logger-enhanced';

/**
 * Ce qu'un fil de commentaires a le droit de DÉCRIRE dans `meta.mentionedUsers`
 * (#24762) : les seules mentions ÉCRITES (`CommentMention`), qui ont passé la
 * loi de portée des posts (`reachablePostMentions`) à l'écriture. Le texte brut
 * ne fait plus foi : « @pseudo » d'un compte bloqué ou caché n'y sert ni nom ni
 * avatar.
 *
 * Une lecture en échec ne sert RIEN — jamais le texte brut à la place : le pire
 * d'une panne est un pseudo non décoré, pas un oracle de nom.
 */
export async function commentMentionScope(
  prisma: Pick<PrismaClient, 'commentMention'>,
  commentIds: readonly string[]
): Promise<MentionedUsersScope> {
  if (commentIds.length === 0) return { validated: [] };
  try {
    const rows = await prisma.commentMention.findMany({
      where: { commentId: { in: [...commentIds] } },
      select: { mentionedUser: { select: { username: true } } },
    });
    return { validated: rows.map((row) => row.mentionedUser.username) };
  } catch (error) {
    enhancedLogger.warn('[commentMentionScope] lecture des mentions écrites impossible', { error });
    return { validated: [] };
  }
}
