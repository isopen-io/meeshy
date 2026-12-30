import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { generateDefaultConversationTitle } from '@meeshy/shared/utils/conversation-helpers';

import { withoutRequestColumns } from '../../services/messaging/messageRequests';
import { PARTICIPATION_VIVANTE } from './utils/access-control';

/**
 * L'issue d'une ouverture de conversation, telle que le journal la retient
 * (#8682) : `id` pour la relire, `finish` pour ce qui suit l'écriture et compose
 * le corps servi. `finish` se joue HORS du journal — une fois la conversation
 * écrite, une panne ne doit plus libérer la clé.
 */
export type OpenedConversation = {
  readonly id: string;
  readonly statusCode: 200 | 201;
  readonly finish: () => Promise<Readonly<Record<string, unknown>>>;
};

type TitledConversation = {
  readonly type: string;
  readonly title: string | null;
  readonly participants: readonly {
    readonly userId: string | null;
    readonly user?: { readonly username?: string | null; readonly displayName?: string | null } | null;
  }[];
};

/** Un tête-à-tête n'a pas de titre — le client y met l'interlocuteur ; un groupe sans titre en reçoit un de ses membres. */
export function createdConversationTitle(conversation: TitledConversation, userId: string): string | null {
  if (conversation.type === 'direct') return conversation.title || null;
  if (conversation.title && conversation.title.trim() !== '') return conversation.title;
  return generateDefaultConversationTitle(
    conversation.participants.map((participant) => ({
      id: participant.userId as string,
      displayName: participant.user?.displayName ?? undefined,
      username: participant.user?.username ?? undefined,
    })),
    userId,
  );
}

/**
 * La conversation qu'une clé a déjà ouverte, relue pour son créateur — `null`
 * (donc 410) si elle est supprimée ou s'il n'en est plus membre.
 *
 * Le temps a pu passer depuis la première réponse : les membres partis n'y
 * figurent plus, et la présence des autres est tue — la première réponse n'en
 * portait aucune, ses lignes venaient de naître.
 */
export async function replayedConversation(
  prisma: PrismaClient,
  { conversationId, userId }: { readonly conversationId: string; readonly userId: string },
): Promise<OpenedConversation | null> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, isActive: true, participants: { some: { userId, ...PARTICIPATION_VIVANTE } } },
    include: {
      participants: {
        where: { ...PARTICIPATION_VIVANTE },
        include: { user: { select: { id: true, username: true, displayName: true, avatar: true, banner: true } } },
      },
    },
  });
  if (!conversation) return null;
  return {
    id: conversation.id,
    statusCode: 201,
    finish: async () => ({
      ...conversation,
      participants: withoutRequestColumns(conversation.participants).map((participant) => ({ ...participant, isOnline: false, lastActiveAt: null })),
      title: createdConversationTitle(conversation, userId),
    }),
  };
}
