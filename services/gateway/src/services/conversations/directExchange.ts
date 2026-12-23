import type { PrismaClient } from '@meeshy/shared/prisma/client';

export type DirectExchangeDb = Pick<PrismaClient, 'participant' | 'message'>;

/**
 * Ceux des `candidateIds` avec qui `userId` a échangé au moins un message en tête-à-tête, dans un sens ou dans
 * l'autre (#26118). Une conversation ouverte où personne n'a écrit ne compte pas. Quatre lectures au plus, quel que
 * soit le nombre de candidats ; seul le FAIT d'un message est lu, jamais son contenu.
 */
export async function directlyWrittenAmong(
  prisma: DirectExchangeDb,
  userId: string,
  candidateIds: readonly string[],
): Promise<string[]> {
  if (candidateIds.length === 0) return [];
  const theirs = await prisma.participant.findMany({
    where: { userId: { in: [...candidateIds] }, conversation: { type: 'direct' } },
    select: { id: true, userId: true, conversationId: true },
  });
  if (theirs.length === 0) return [];
  const mine = await prisma.participant.findMany({
    where: { userId, conversationId: { in: [...new Set(theirs.map((row) => row.conversationId))] } },
    select: { id: true, conversationId: true },
  });
  const shared = new Set(mine.map((row) => row.conversationId));
  const others = theirs.filter((row) => shared.has(row.conversationId));
  if (others.length === 0) return [];
  const written = await prisma.message.groupBy({
    by: ['conversationId'],
    where: { senderId: { in: [...mine, ...others].map((row) => row.id) }, messageSource: 'user' },
  });
  const spoken = new Set(written.map((row) => row.conversationId));
  return [...new Set(others.flatMap((row) => (row.userId && spoken.has(row.conversationId) ? [row.userId] : [])))];
}
