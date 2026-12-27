/**
 * LES MEMBRES EN LIGNE d'une conversation. Un inscrit est en ligne par son COMPTE : sa ligne
 * `Participant` ne date que son arrivée (`participantActivity`, #26479). Les comptes se lisent donc
 * d'abord, par leurs identifiants, plutôt que par une jointure faite pour chaque membre.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { scanLiveParticipants } from '../../socketio/conversationAudienceRooms';
import { readByIds } from '../../utils/read-by-ids';
import { idAmong } from './memberConversations';

type Reader = Pick<PrismaClient, 'participant' | 'user'>;

const onlineAmong = async (prisma: Reader, userIds: readonly string[]): Promise<{ in: string[] }> => {
  const online = await readByIds(userIds, (ids) =>
    prisma.user.findMany({ where: { id: { in: ids }, isOnline: true }, select: { id: true }, take: ids.length }));
  return idAmong(online.map((account) => account.id));
};

/** Les participations en ligne parmi ces comptes, et eux seuls. */
export const onlineAccountsWhere = async (prisma: Reader, userIds: readonly string[]): Promise<Prisma.ParticipantWhereInput> =>
  ({ userId: await onlineAmong(prisma, userIds) });

/** Toutes les participations en ligne d'une conversation, invités sans compte compris. */
export async function onlineMembersWhere(prisma: Reader, conversationId: string): Promise<Prisma.ParticipantWhereInput> {
  const { rows } = await scanLiveParticipants<{ userId: string | null }>(prisma, conversationId, { userId: true }, {
    scanLabel: 'online-members',
    onError: (error) => { throw error; }, // « personne en ligne » serait faux : la route répond une erreur
  });
  const userIds = rows.flatMap((member) => (member.userId ? [member.userId] : []));
  return { OR: [{ userId: await onlineAmong(prisma, userIds) }, { type: 'anonymous', isOnline: true }] };
}
