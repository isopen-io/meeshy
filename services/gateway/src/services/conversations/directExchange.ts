import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { readByIds } from '../../utils/read-by-ids';

export type DirectExchangeDb = Pick<PrismaClient, 'participant' | '$runCommandRaw'>;

/**
 * Ceux des `candidateIds` avec qui `userId` a échangé au moins un message en tête-à-tête, dans un sens ou dans
 * l'autre (#26118). Une conversation ouverte où personne n'a écrit ne compte pas. On part des tête-à-tête du
 * LECTEUR, pas de toutes les conversations des candidats ; seul le FAIT d'un message est lu, jamais son contenu.
 */
export async function directlyWrittenAmong(
  prisma: DirectExchangeDb,
  userId: string,
  candidateIds: readonly string[],
): Promise<string[]> {
  if (candidateIds.length === 0) return [];
  const mine = await prisma.participant.findMany({
    where: { userId, conversation: { type: 'direct' } },
    select: { conversationId: true },
  });
  const directIds = [...new Set(mine.map((row) => row.conversationId))];
  const theirs = await readByIds(directIds, (part) =>
    prisma.participant.findMany({
      where: { conversationId: { in: part }, userId: { in: [...candidateIds] } },
      select: { userId: true, conversationId: true },
    }),
  );
  const shared = theirs.flatMap((row) => (row.userId ? [{ userId: row.userId, conversationId: row.conversationId }] : []));
  const written = await conversationsWithMessages(prisma, [...new Set(shared.map((row) => row.conversationId))]);
  return [...new Set(shared.flatMap((row) => (written.has(row.conversationId) ? [row.userId] : [])))];
}

/** `distinct` s'arrête à la première clé de l'index `[conversationId, messageSource]` : aucun message n'est lu. */
async function conversationsWithMessages(prisma: DirectExchangeDb, conversationIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (conversationIds.length === 0) return new Set();
  const { values } = await prisma.$runCommandRaw({
    distinct: 'Message',
    key: 'conversationId',
    query: { conversationId: { $in: conversationIds.map((id) => ({ $oid: id })) }, messageSource: 'user' },
  });
  if (!Array.isArray(values)) throw new Error('distinct Message.conversationId returned no values');
  return new Set(values.flatMap((value) => (typeof value === 'object' && value !== null && '$oid' in value ? [String(value.$oid)] : [])));
}
