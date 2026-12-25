import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { idParts } from '../../utils/read-by-ids';

/**
 * Compte ce qu'une personne a écrit. Un message ne connaît que la place de son auteur (`senderId`) : filtrer par
 * `sender: { userId }` fait joindre à MongoDB toutes les places de tous les messages. On lit ses places une fois,
 * quittées comprises (un message écrit avant un départ reste écrit), puis on compte par l'index.
 */
export async function authoredMessageCounter(
  prisma: Pick<PrismaClient, 'participant' | 'message'>,
  userId: string,
): Promise<(where: Prisma.MessageWhereInput) => Promise<number>> {
  const seats = await prisma.participant.findMany({ where: { userId }, select: { id: true } });
  const parts = idParts(seats.map((seat) => seat.id));
  return async (where) => {
    const counts = await Promise.all(parts.map((ids) => prisma.message.count({ where: { ...where, senderId: { in: ids } } })));
    return counts.reduce((total, count) => total + count, 0);
  };
}
