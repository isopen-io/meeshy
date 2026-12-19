import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { getBlockedUserIdsAmong } from '../../utils/blocking';
import { undiscoverableAmongOrThrow } from '../profile-discoverability';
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
 *    `contextIds` y ajoute ceux que l'appelant sait dans le contexte sans
 *    qu'ils y interviennent — l'auteur du post qu'un COMMENTAIRE nomme
 *    (#24762), que la recherche propose aussi (`threadParticipants`).
 *
 * Le refus est silencieux et identique pour bloqué, caché et inconnu : rien ne
 * s'écrit, rien ne se notifie. TOUTE lecture en échec LÈVE, découvrabilité
 * comprise (`undiscoverableAmongOrThrow`, jamais le repli « tous cachés ») :
 * l'appelant s'abstient. À l'édition, le repli ferait de chaque mention vivante
 * un partant, ligne supprimée et notification rétractée.
 */
export type PostMentionReachPrisma = Pick<
  PrismaClient,
  'user' | 'userPreferences' | 'userPreference' | 'friendRequest' | 'userRelation' | 'postComment' | 'postReaction'
>;

export async function reachablePostMentions(
  prisma: PostMentionReachPrisma,
  params: {
    readonly postId: string;
    readonly authorId: string;
    readonly candidateIds: readonly string[];
    readonly contextIds?: readonly string[];
  }
): Promise<ReadonlySet<string>> {
  const { postId, authorId } = params;
  const declaredContext = new Set(params.contextIds ?? []);
  const candidates = [...new Set(params.candidateIds)].filter((id) => id && id !== authorId);
  if (candidates.length === 0) return new Set();

  const [blocked, hidden] = await Promise.all([
    getBlockedUserIdsAmong(prisma, authorId, candidates),
    undiscoverableAmongOrThrow(prisma, authorId, candidates),
  ]);
  const hiddenOutsideBlock = [...hidden].filter((id) => !blocked.has(id) && !declaredContext.has(id));
  const participants = await participantsAmong(prisma, postId, hiddenOutsideBlock);
  const inContext = new Set([...participants, ...declaredContext]);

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
