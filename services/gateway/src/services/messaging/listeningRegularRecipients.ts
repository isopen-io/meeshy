import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { withoutCommunitySilence, type CommunityLevelDb } from '../notifications/communityNotificationLevel';

type ListeningDb = CommunityLevelDb & Pick<PrismaClient, 'userConversationPreferences'>;

/**
 * Les candidats qui veulent encore de `new_message` dans cette conversation :
 * une seule requête élargie écarte « mentions seulement » ET la sourdine (les
 * deux suppriment `new_message` ; une mention perce la sourdine par son lot
 * dédié). Le niveau de la communauté s'applique ensuite (#26132).
 *
 * Repli OUVERT, comme `filterMutedRecipients` : préférence illisible = tout le
 * monde reste notifié. Une préférence de confort qu'on ne sait plus lire ne
 * doit pas se transformer en silence pour toute la conversation.
 */
export async function listeningRegularRecipients(
  prisma: ListeningDb,
  { conversationId, communityId }: { readonly conversationId: string; readonly communityId: string | null },
  candidates: readonly string[],
  onError?: (error: unknown) => void
): Promise<string[]> {
  if (candidates.length === 0) return [];

  try {
    const conversationPrefs = await prisma.userConversationPreferences.findMany({
      where: {
        conversationId,
        userId: { in: [...candidates] },
        OR: [{ mentionsOnly: true }, { isMuted: true }],
      },
      select: { userId: true },
    });

    const suppressedUserIds = new Set(conversationPrefs.map(p => p.userId));
    const listening = candidates.filter(id => !suppressedUserIds.has(id));
    return await withoutCommunitySilence(prisma, { conversationId, communityId, userIds: listening, kind: 'ambient' });
  } catch (error) {
    onError?.(new Error(
      'Conversation preferences unreadable — every regular recipient stays notified',
      { cause: error }
    ));
    return [...candidates];
  }
}
