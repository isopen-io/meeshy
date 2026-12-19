import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { getBlockedUserIdsAmong } from '../../utils/blocking';
import { undiscoverableAmong } from '../profile-discoverability';
import { unsetOrNull } from '../../utils/prisma-unset';

/**
 * Qui un post a le droit de NOMMER (#24657) — la loi que la recherche de
 * mention d'un post applique déjà (`MentionSuggestionFinder.forPost`), et que
 * la portée annuaire d'une conversation applique à l'envoi
 * (`MentionService.reachableInDirectory`, #24602).
 *
 *  - Aucun compte en relation de blocage avec l'auteur, dans un sens ou dans
 *    l'autre — quel que soit le post : la recherche ne les propose nulle part.
 *  - Aucun compte caché (#8104) que l'auteur ne peut pas trouver, sauf s'il
 *    INTERVIENT sur ce post (commentateur, réacteur) : la recherche le propose
 *    alors dans le contexte, et une suggestion n'est jamais refusée (#7852).
 *
 * Le refus est silencieux et identique pour bloqué, caché et inconnu : rien ne
 * s'écrit, rien ne se notifie. Une lecture de blocage ou de contexte en échec
 * LÈVE — l'appelant s'abstient et ne nomme personne ; la découvrabilité, elle,
 * se ferme d'elle-même (`undiscoverableAmong`).
 */
export type PostMentionReachPrisma = Pick<
  PrismaClient,
  'user' | 'userPreferences' | 'userPreference' | 'friendRequest' | 'userRelation' | 'postComment' | 'postReaction'
>;

export async function reachablePostMentions(
  prisma: PostMentionReachPrisma,
  params: { readonly postId: string; readonly authorId: string; readonly candidateIds: readonly string[] }
): Promise<ReadonlySet<string>> {
  const { postId, authorId } = params;
  const candidates = [...new Set(params.candidateIds)].filter((id) => id && id !== authorId);
  if (candidates.length === 0) return new Set();

  const [blocked, hidden] = await Promise.all([
    getBlockedUserIdsAmong(prisma, authorId, candidates),
    undiscoverableAmong(prisma, authorId, candidates),
  ]);
  const hiddenOutsideBlock = [...hidden].filter((id) => !blocked.has(id));
  const inContext = await participantsAmong(prisma, postId, hiddenOutsideBlock);

  return new Set(
    candidates.filter((id) => !blocked.has(id) && (!hidden.has(id) || inContext.has(id)))
  );
}

/** Ceux, parmi `ids`, qui commentent ou réagissent à ce post — lu seulement quand quelqu'un est caché. */
async function participantsAmong(
  prisma: PostMentionReachPrisma,
  postId: string,
  ids: readonly string[]
): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const [commenters, reactors] = await Promise.all([
    prisma.postComment.findMany({
      where: { postId, authorId: { in: [...ids] }, ...unsetOrNull('deletedAt') },
      select: { authorId: true },
    }),
    prisma.postReaction.findMany({
      where: { postId, userId: { in: [...ids] } },
      select: { userId: true },
    }),
  ]);
  return new Set([...commenters.map((row) => row.authorId), ...reactors.map((row) => row.userId)]);
}
