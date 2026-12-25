import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { countByIds } from '../../utils/read-by-ids';

/**
 * Les places d'une personne, quittées comprises : un message écrit avant un départ reste écrit. Un message ou une
 * réaction ne connaît que cette place : filtrer par `sender: { userId }` ferait joindre à MongoDB celles de tout le monde.
 */
export async function seatIdsOf(prisma: Pick<PrismaClient, 'participant'>, userId: string): Promise<string[]> {
  const seats = await prisma.participant.findMany({ where: { userId }, select: { id: true } });
  return seats.map((seat) => seat.id);
}

/** Compte ce qu'une personne a écrit : ses places se lisent une fois, chaque compte passe par l'index `senderId`. */
export async function authoredMessageCounter(
  prisma: Pick<PrismaClient, 'participant' | 'message'>,
  userId: string,
): Promise<(where: Prisma.MessageWhereInput) => Promise<number>> {
  const seats = await seatIdsOf(prisma, userId);
  return (where) => countByIds(seats, (ids) => prisma.message.count({ where: { ...where, senderId: { in: ids } } }));
}
