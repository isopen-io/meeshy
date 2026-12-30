import type { FastifyInstance } from 'fastify';
import type { PostVisibility, PrismaClient } from '@meeshy/shared/prisma/client';
import type { ChosenLinkDb } from '../../services/posts/chosenRecipientLinks';
import { editedAudience } from '../../services/posts/repostEditAudience';
import { spendOnlyUnlinkedBudget, type OnlyUnlinkedVerdict } from './onlyUnlinkedBudget';

/**
 * #14105 — à l'édition, seuls les choisis AJOUTÉS à un post ONLY comptent au
 * plafond des choisis sans lien ; une liste EXCEPT qui devient ONLY n'était pas
 * une liste de choisis. Le compte porte sur la liste qui sera ÉCRITE
 * (`editedAudience`), pas sur celle que le client envoie : une republication
 * l'hérite de sa source (#7422), et n'en est quitte que si un AUTRE l'a choisie.
 * Une audience plus large que la source lève ici, avant tout débit.
 */
export async function spendOnlyUnlinkedBudgetOnEdit(
  fastify: FastifyInstance,
  prisma: ChosenLinkDb & Pick<PrismaClient, 'post'>,
  params: { postId: string; authorId: string; update: { visibility?: PostVisibility; visibilityUserIds?: string[] } }
): Promise<OnlyUnlinkedVerdict> {
  const allowed = { allowed: true, retryAfter: 0, unlinked: 0 };
  if (params.update.visibility === undefined && params.update.visibilityUserIds === undefined) return allowed;
  const stored = await prisma.post.findFirst({
    where: { id: params.postId, authorId: params.authorId },
    select: { visibility: true, visibilityUserIds: true, authorId: true, repostOfId: true, originalRepostOfId: true, snapshotAuthorId: true, audienceAuthorId: true },
  });
  if (!stored || (params.update.visibility ?? stored.visibility) !== 'ONLY') return allowed;
  const written = await editedAudience(prisma, stored, params.update);
  // Compter la liste déjà écrite, ou en dispenser les noms qui y figurent, dirait
  // par le plafond qui un autre a choisi : seuls les noms de la requête comptent.
  if (written.chosenByAnother || (written.storedMayBeInherited && !params.update.visibilityUserIds?.length)) return allowed;
  return spendOnlyUnlinkedBudget({
    fastify,
    prisma,
    authorId: params.authorId,
    chosenIds: written.list ?? stored.visibilityUserIds ?? [],
    previouslyChosen: stored.visibility === 'ONLY' && !written.storedMayBeInherited ? stored.visibilityUserIds ?? [] : [],
  });
}
