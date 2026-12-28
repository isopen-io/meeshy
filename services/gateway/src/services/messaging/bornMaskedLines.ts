/**
 * LA CITATION D'UNE LIGNE NÉE MASQUÉE (#26042) — la ligne elle-même ne se sert jamais à la personne à qui elle est
 * masquée (`socketio/maskedReaders.ts`) ; la citation que l'auteur en fait la montrerait.
 *
 * Un « supprimer pour moi » n'est pas de cette famille : le lecteur a connu le message, sa citation reste la sienne.
 * Une lecture tombée se journalise et ne tait que ce qui POURRAIT montrer une ligne masquée (#26082) : elle n'existe que
 * chez son auteur, lui seul peut la citer, donc seule une autre personne qui se cite elle-même est en doute, ou une
 * citation dont un auteur manque.
 */
import { withoutAttachmentReplyTo } from './attachmentReplySnapshot';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { BORN_MASKED_AT } from '../../socketio/maskedReaders';
import { loadQuotedAuthors } from './quoteCascade';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'BornMaskedLines' });

type Authored = { readonly senderId?: string | null; readonly sender?: { readonly id?: string | null; readonly userId?: string | null } | null };
type QuotingRow = Authored & { readonly replyToId?: string | null; readonly replyTo?: unknown };

const authorOf = (row: Authored | null | undefined): string | null => row?.senderId ?? row?.sender?.id ?? null;

const isMine = (row: QuotingRow, readerUserId: string): boolean => row.sender?.userId === readerUserId;

/** L'auteur de chaque message cité : sur la ligne quand la page l'a lu, sinon relu (synchro et recherche n'ont que l'id). */
async function quotedAuthors(prisma: Pick<PrismaClient, 'message'>, rows: readonly QuotingRow[]): Promise<ReadonlyMap<string, string | null>> {
  const carried = rows.flatMap(({ replyToId, replyTo }) => {
    const id = replyToId ?? (replyTo as { readonly id?: string } | null | undefined)?.id;
    return id ? [[id, authorOf(replyTo as Authored | null | undefined)] as const] : [];
  });
  const known = new Map<string, string | null>(carried.flatMap(([id, author]) => (author === null ? [] : [[id, author] as const])));
  const missing = [...new Set(carried.map(([id]) => id).filter((id) => !known.has(id)))];
  if (missing.length === 0) return known;
  try {
    return new Map([...known, ...(await loadQuotedAuthors(prisma, missing))]);
  } catch (error) {
    logger.warn('quoted authors unreadable — those quotes are withheld', { error });
    return known;
  }
}

/** L'identifiant du message que la ligne cite, en liste vide ou d'un élément. */
export const quotedIdOf = (row: unknown): string[] => {
  const { replyToId, replyTo } = row as QuotingRow;
  const id = replyToId ?? (replyTo as { readonly id?: unknown } | null | undefined)?.id;
  return typeof id === 'string' ? [id] : [];
};

/** La ligne sans sa citation, pièce nommée comprise : seules les clés qu'elle porte déjà changent. */
export const rowWithoutQuote = <T>(row: T): T => ({
  ...row,
  ...('replyToId' in (row as object) ? { replyToId: null } : {}),
  ...('replyTo' in (row as object) ? { replyTo: null } : {}),
  ...('metadata' in (row as object) ? { metadata: withoutAttachmentReplyTo((row as { metadata?: unknown }).metadata) } : {}),
});

/** Les mêmes lignes, sans citation là où le message cité est né masqué à ce lecteur. Une lecture, si la page cite. */
export async function withoutBornMaskedQuotes<T>(
  prisma: Pick<PrismaClient, 'userMessageDeletion' | 'message'>,
  userId: string | null | undefined,
  rows: readonly T[],
): Promise<T[]> {
  const quoted = [...new Set(rows.flatMap(quotedIdOf))];
  if (!userId || quoted.length === 0) return [...rows];
  const withoutQuotesOf = (hidden: (id: string, row: T) => boolean): T[] => rows.map((row) =>
    quotedIdOf(row).some((id) => hidden(id, row)) ? rowWithoutQuote(row) : row);
  try {
    const masks = await prisma.userMessageDeletion.findMany({ where: { userId, deletedAt: BORN_MASKED_AT, messageId: { in: quoted } }, select: { messageId: true } });
    const masked = new Set(masks.map(({ messageId }) => messageId));
    return withoutQuotesOf((id) => masked.has(id));
  } catch (error) {
    logger.warn('born-masked quotes unreadable — self-quotes of others withheld', { error });
    const doubtful = (rows as readonly QuotingRow[]).filter((row) => !isMine(row, userId));
    const authors = await quotedAuthors(prisma, doubtful);
    return withoutQuotesOf((id, row) => {
      const [quoting, quotedAuthor] = [authorOf(row as QuotingRow), authors.get(id)];
      return !isMine(row as QuotingRow, userId) && (!quoting || !quotedAuthor || quoting === quotedAuthor);
    });
  }
}
