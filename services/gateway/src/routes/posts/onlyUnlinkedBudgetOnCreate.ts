import type { FastifyInstance } from 'fastify';
import type { PostVisibility, PrismaClient } from '@meeshy/shared/prisma/client';
import type { ChosenLinkDb } from '../../services/posts/chosenRecipientLinks';
import { inheritsAnotherOnesChoice, repostAudienceList } from '../../services/posts/repostEditAudience';
import { OnlyUnlinkedBudgetRefused, releaseOnlyUnlinkedBudget, spendOnlyUnlinkedBudget } from './onlyUnlinkedBudget';

type Creation = {
  readonly fastify: FastifyInstance;
  readonly prisma: ChosenLinkDb & Pick<PrismaClient, 'post'>;
  readonly authorId: string;
  /** Absente, une republication garde l'audience de sa source. */
  readonly visibility?: PostVisibility;
  readonly visibilityUserIds?: readonly string[];
  readonly repostOfId?: string;
};

/** Les personnes que l'AUTEUR choisit : la liste qui sera écrite, sauf celle qu'un autre a choisie. */
async function chosenByAuthor({ prisma, authorId, visibility, visibilityUserIds, repostOfId }: Creation): Promise<readonly string[]> {
  if (visibility !== undefined && visibility !== 'ONLY') return [];
  if (!repostOfId) return visibility === 'ONLY' ? visibilityUserIds ?? [] : [];
  const source = await prisma.post.findFirst({
    where: { id: repostOfId },
    select: { authorId: true, repostOfId: true, originalRepostOfId: true, snapshotAuthorId: true, audienceAuthorId: true, visibility: true, visibilityUserIds: true },
  });
  if (!source || (visibility ?? source.visibility) !== 'ONLY' || inheritsAnotherOnesChoice(source, authorId)) return [];
  return repostAudienceList(source, 'ONLY', visibilityUserIds, authorId);
}

/**
 * #14105 — une création `ONLY` débite ses choisis sans lien avant d'écrire, et
 * les rend si l'écriture échoue. Republier ne dispense pas du compte (#7422) :
 * depuis une source publique la liste vient du republieur, et depuis la sienne
 * c'est encore lui qui a choisi. À appeler DANS l'opération journalisée : une
 * création rejouée ne recompte rien.
 */
export async function withOnlyUnlinkedBudget<T>(creation: Creation, write: () => Promise<T>): Promise<T> {
  const { fastify, prisma, authorId } = creation;
  const chosenIds = await chosenByAuthor(creation);
  if (chosenIds.length === 0) return write();
  const spent = await spendOnlyUnlinkedBudget({ fastify, prisma, authorId, chosenIds });
  if (!spent.allowed) throw new OnlyUnlinkedBudgetRefused(spent);
  return write().catch(async (error: unknown) => {
    await releaseOnlyUnlinkedBudget({ fastify, authorId, unlinked: spent.unlinked });
    throw error;
  });
}
