import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { HISTORY_FLOOR_PARTICIPANT_SELECT, loadHistoryFloor } from '../historyFloor';

/**
 * D'où partent les accusés d'un membre qui n'a encore aucune position : de son arrivée quand l'histoire d'avant lui est
 * fermée, `null` (l'origine) quand elle lui est ouverte. La borne se compare par `createdAt > borne` : d'où la
 * milliseconde, qui garde le message écrit à l'instant même de l'arrivée.
 *
 * Un droit illisible fait échouer l'accusé, que le client rejoue : le lire « ouvert » graverait toute l'histoire.
 */
export async function arrivalFloorOf(
  prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink'>,
  participantId: string,
): Promise<Date | null> {
  const member = await prisma.participant.findUnique({ where: { id: participantId }, select: HISTORY_FLOOR_PARTICIPANT_SELECT });
  const floor = member ? await loadHistoryFloor(prisma, member) : null;
  return floor && new Date(floor.getTime() - 1);
}
