/**
 * CE QU'UNE LIGNE NÉE MASQUÉE LAISSE AUTOUR D'ELLE (#26042) — la ligne elle-même ne se sert jamais à la personne qui
 * l'a masquée (`socketio/maskedReaders.ts`) ; restent la citation que l'auteur en fait, et le rang qu'elle donne à la
 * conversation. L'une la montrerait, l'autre laisserait une personne bloquée agir sur la liste de l'autre.
 *
 * Un « supprimer pour moi » n'est pas de cette famille : le lecteur a connu le message, sa citation reste la sienne.
 * Une lecture tombée se journalise et sert la page telle quelle : elle ne doit pas coûter une conversation entière.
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
  try {
    const masks = await prisma.userMessageDeletion.findMany({ where: { userId, deletedAt: BORN_MASKED_AT, messageId: { in: quoted } }, select: { messageId: true } });
    const masked = new Set(masks.map(({ messageId }) => messageId));
    return rows.map((row) =>
      quotedIdOf(row).some((id) => masked.has(id))
        ? { ...row, ...('replyToId' in (row as object) ? { replyToId: null } : {}), ...('replyTo' in (row as object) ? { replyTo: null } : {}) }
        : row);
  } catch (error) {
    logger.warn('born-masked quotes unreadable — page served with its quotes', { error });
    return [...rows];
  }
}

type RankedRow = { readonly id: string; readonly lastMessageAt?: Date | null; readonly createdAt?: Date | null };

/**
 * Le rang SERVI ignore une ligne née masquée à ce lecteur : `lastMessageAt` redevient l'instant de son dernier message
 * visible, jamais plus tard que la colonne. Une lecture presque toujours vide, puis une par conversation touchée.
 */
export async function withVisibleRank<T extends RankedRow>(
  prisma: Pick<PrismaClient, 'userMessageDeletion' | 'message'>,
  userId: string | null | undefined,
  rows: readonly T[],
): Promise<T[]> {
  if (!userId || rows.length === 0) return [...rows];
  try {
    const masks = await prisma.userMessageDeletion.findMany({
      where: { userId, deletedAt: BORN_MASKED_AT, message: { conversationId: { in: rows.map(({ id }) => id) } } },
      select: { message: { select: { conversationId: true } } },
    });
    const touched = new Set(masks.map(({ message }) => message.conversationId));
    return await Promise.all(rows.map(async (row) => {
      if (!touched.has(row.id) || !row.lastMessageAt) return row;
      const latest = await prisma.message.findFirst({
        where: { conversationId: row.id, deletedAt: null, userDeletions: { none: { userId, deletedAt: BORN_MASKED_AT } } },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      const visible = latest?.createdAt ?? row.createdAt;
      return visible && visible < row.lastMessageAt ? { ...row, lastMessageAt: visible } : row;
    }));
  } catch (error) {
    logger.warn('born-masked ranks unreadable — raw rank served', { error });
    return [...rows];
  }
}
