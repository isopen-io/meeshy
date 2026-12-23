/**
 * LA CITATION D'UNE LIGNE NÉE MASQUÉE (#26042) — la ligne elle-même ne se sert jamais à la personne à qui elle est
 * masquée (`socketio/maskedReaders.ts`) ; la citation que l'auteur en fait la montrerait.
 *
 * Un « supprimer pour moi » n'est pas de cette famille : le lecteur a connu le message, sa citation reste la sienne.
 * Une lecture tombée se journalise et sert la page sans aucune de ses citations : aucune n'a pu être vérifiée.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { BORN_MASKED_AT } from '../../socketio/maskedReaders';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'BornMaskedLines' });

type QuotingRow = { readonly replyToId?: string | null; readonly replyTo?: unknown };

/** Les mêmes lignes, sans citation là où le message cité est né masqué à ce lecteur. Une lecture, si la page cite. */
export async function withoutBornMaskedQuotes<T>(
  prisma: Pick<PrismaClient, 'userMessageDeletion'>,
  userId: string | null | undefined,
  rows: readonly T[],
): Promise<T[]> {
  const quotedIdOf = (row: T): string[] => {
    const { replyToId, replyTo } = row as QuotingRow;
    const id = replyToId ?? (replyTo as { readonly id?: unknown } | null | undefined)?.id;
    return typeof id === 'string' ? [id] : [];
  };
  const quoted = [...new Set(rows.flatMap(quotedIdOf))];
  if (!userId || quoted.length === 0) return [...rows];
  const withoutQuotesOf = (hidden: (id: string) => boolean): T[] => rows.map((row) =>
    quotedIdOf(row).some(hidden)
      ? { ...row, ...('replyToId' in (row as object) ? { replyToId: null } : {}), ...('replyTo' in (row as object) ? { replyTo: null } : {}) }
      : row);
  try {
    const masks = await prisma.userMessageDeletion.findMany({ where: { userId, deletedAt: BORN_MASKED_AT, messageId: { in: quoted } }, select: { messageId: true } });
    const masked = new Set(masks.map(({ messageId }) => messageId));
    return withoutQuotesOf((id) => masked.has(id));
  } catch (error) {
    logger.warn('born-masked quotes unreadable — page served without its quotes', { error });
    return withoutQuotesOf(() => true);
  }
}
