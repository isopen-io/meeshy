import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';

import { commentMediaInclude, postAuthorSelect } from './postIncludes';

/**
 * Un commentaire tel qu'une LISTE le lit : les racines d'un fil, les réponses d'une racine, et les premières
 * réponses jointes aux racines (#26655).
 */
export const LISTED_COMMENT_SELECT = {
  id: true,
  content: true,
  originalLanguage: true,
  translations: true,
  likeCount: true,
  reactionSummary: true,
  replyCount: true,
  reactionCount: true,
  effectFlags: true,
  parentId: true,
  createdAt: true,
  metadata: true,
  // `postId` est REQUIS par le service de la citation (#6578) : la
  // re-lecture du média cité revérifie son appartenance au post commenté
  // sur la LIGNE relue — une garde d'écriture ne dit rien des lignes
  // écrites avant elle.
  postId: true,
  author: { select: postAuthorSelect },
  media: commentMediaInclude,
} as const satisfies Prisma.PostCommentSelect;

export type ListedComment = Prisma.PostCommentGetPayload<{ select: typeof LISTED_COMMENT_SELECT }>;
export type ReadComment = ListedComment & { readonly currentUserReactions: string[]; readonly isLikedByMe: boolean };

/**
 * `isLikedByMe` DÉRIVÉ des réactions du lecteur : le like d'un commentaire EST
 * une `CommentReaction`, exactement comme celui d'un post
 * (`PostFeedService.enrichWithLikeStatus`).
 *
 * Servi EXPLICITEMENT, y compris `false`, et y compris pour un lecteur
 * anonyme : c'est l'ABSENCE du champ qui faisait mentir le client (le SDK
 * décode un champ manquant en `?? false`), donc un commentaire liké
 * s'affichait éteint.
 */
export async function withReaderReactions<T extends { readonly id: string }>(
  prisma: Pick<PrismaClient, 'commentReaction'>,
  comments: readonly T[],
  readerId: string | undefined,
): Promise<Array<T & { currentUserReactions: string[]; isLikedByMe: boolean }>> {
  const own = readerId && comments.length > 0
    ? await prisma.commentReaction.findMany({
        where: { userId: readerId, commentId: { in: comments.map(({ id }) => id) } },
        select: { commentId: true, emoji: true },
      })
    : [];
  return comments.map((comment) => {
    const reactions = own.filter(({ commentId }) => commentId === comment.id).map(({ emoji }) => emoji);
    return { ...comment, currentUserReactions: reactions, isLikedByMe: reactions.length > 0 };
  });
}
