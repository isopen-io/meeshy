import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { notificationLogger } from '../../utils/logger-enhanced';

export type CommunityLevelDb = Pick<PrismaClient, 'conversation' | 'userCommunityPreferences'>;

/** `mention` : le destinataire est nommé. `ambient` : tout le reste de ce qui se passe dans la conversation. */
export type CommunityNoticeKind = 'ambient' | 'mention';

const SILENCED_LEVELS = { ambient: ['mentions', 'none'], mention: ['none'] } as const satisfies Record<CommunityNoticeKind, readonly string[]>;

/**
 * LE NIVEAU DE NOTIFICATION D'UNE COMMUNAUTÉ (#26132), appliqué à ses conversations :
 *
 * | réglage | message, réponse, réaction, arrivée, départ | mention |
 * |---|---|---|
 * | `all` | notifié | notifiée |
 * | `mentions`, ou communauté en sourdine | tu | notifiée |
 * | `none` | tu | tue |
 *
 * Ce dont le destinataire est le SUJET (on l'ajoute, on le retire, son rôle change) ne passe pas ici, comme pour la
 * sourdine d'une conversation (`mutedRecipients.ts`). Repli OUVERT, pour la même raison qu'elle : un réglage de confort
 * illisible ne fait pas taire toute une communauté.
 *
 * Les réglages qui font taire se lisent AVANT la conversation : presque personne n'en a, et une notification ordinaire ne
 * paie alors aucune lecture de plus. `communityId` dispense de cette seconde lecture qui connaît déjà la conversation.
 */
export async function withoutCommunitySilence(
  prisma: CommunityLevelDb,
  params: {
    readonly conversationId: string;
    readonly communityId?: string | null;
    readonly userIds: readonly string[];
    readonly kind: CommunityNoticeKind;
  },
): Promise<string[]> {
  const { conversationId, userIds, kind } = params;
  if (userIds.length === 0) return [];
  try {
    if (params.communityId === null) return [...userIds];
    const rows = await prisma.userCommunityPreferences.findMany({
      where: {
        userId: { in: [...userIds] },
        ...(params.communityId ? { communityId: params.communityId } : {}),
        OR: [{ notificationLevel: { in: [...SILENCED_LEVELS[kind]] } }, ...(kind === 'ambient' ? [{ isMuted: true }] : [])],
      },
      select: { userId: true, communityId: true },
    });
    if (rows.length === 0) return [...userIds];
    const communityId = params.communityId ?? (await communityOf(prisma, conversationId));
    const silenced = new Set(rows.filter((row) => row.communityId === communityId).map((row) => row.userId));
    return userIds.filter((id) => !silenced.has(id));
  } catch (error) {
    notificationLogger.warn('Niveau de notification de la communauté illisible — tous les destinataires restent notifiés', {
      error,
      conversationId,
      audienceSize: userIds.length,
    });
    return [...userIds];
  }
}

async function communityOf(prisma: CommunityLevelDb, conversationId: string): Promise<string | null> {
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { communityId: true } });
  return conversation?.communityId ?? null;
}
