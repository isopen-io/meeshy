import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { generateDefaultConversationTitle } from '@meeshy/shared/utils/conversation-helpers';

import { withoutRequestColumns } from '../../services/messaging/messageRequests';
import { applyCommunityAdmission } from '../../services/conversations/communityMembershipSync';
import { givenBackOnFailure, spendCommunitySalonAdmissionUndoable } from '../../services/conversations/communitySalonAdmissionBudget';
import { planResumedAdmission } from '../../services/conversations/resumedCommunityAdmission';
import { communityMemberAnnouncerFrom } from '../../services/community-member-broadcast';
import { refuseCommunityAddition } from '../../utils/community-addition-budget';
import { answered } from '../../utils/mutation-refusal';
import { MutationResultGone } from '../../utils/withMutationLog';
import type { PresenceViewer } from '../../services/PresenceVisibilityService';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { gateParticipantsPresence, withoutAccountActivity, type ServedParticipation } from './participants-presence';
import { PARTICIPATION_VIVANTE } from './utils/access-control';

const logger = enhancedLogger.child({ module: 'conversations/core' });

export const CREATE_CONVERSATION = 'createConversation';

/** Le corps composé par une ouverture, AVANT la porte de présence (`openingServedTo`). */
type OpenedBody = Readonly<Record<string, unknown>> & { readonly participants: readonly ServedParticipation[] };

/**
 * L'issue d'une ouverture de conversation, telle que le journal la retient
 * (#8682) : `id` pour la relire, `finish` pour ce qui suit l'écriture et compose
 * le corps servi. `finish` se joue HORS du journal — une fois la conversation
 * écrite, une panne ne doit plus libérer la clé.
 */
export type OpenedConversation = {
  readonly id: string;
  readonly statusCode: 200 | 201;
  readonly finish: () => Promise<OpenedBody>;
};

/**
 * Le membre tel que les trois ouvertures (naître, rouvrir, rejouer) le lisent :
 * ses deux noms composent le titre d'un groupe qui n'en a pas (#8970), et son
 * activité ne sort que par `openingServedTo`.
 */
export const CREATED_MEMBER_SELECT = {
  id: true, username: true, displayName: true, firstName: true, lastName: true, avatar: true, banner: true, isOnline: true, lastActiveAt: true,
} as const;

/**
 * La réponse d'une ouverture, pour CE lecteur. Les trois branches de la route
 * sortent par ici : la présence d'un membre y suit la loi unique
 * (`gateParticipantsPresence`), quelle que soit la façon d'ouvrir. La
 * conversation existe déjà : si la loi ne se lit pas, la présence se tait et la
 * réponse part.
 */
export async function openingServedTo(prisma: PrismaClient, viewer: PresenceViewer, body: OpenedBody) {
  const { participants } = body;
  const served = await gateParticipantsPresence({ prisma, viewer }, participants).catch((error: unknown) => {
    logger.warn('presence law unreadable, conversation served without it', { error: String(error) });
    return participants.map((row) => ({ ...row, user: withoutAccountActivity(row.user), isOnline: false, lastActiveAt: null }));
  });
  return { ...body, participants: served };
}

type TitledConversation = {
  readonly type: string;
  readonly title: string | null;
  readonly participants: readonly {
    readonly userId: string | null;
    readonly user?: { readonly username: string; readonly displayName: string | null; readonly firstName: string; readonly lastName: string } | null;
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
      firstName: participant.user?.firstName ?? undefined,
      lastName: participant.user?.lastName ?? undefined,
    })),
    userId,
  );
}

/**
 * L'identifiant de la conversation qu'une clé ouvre, DÉRIVÉ d'elle : si le processus meurt entre l'écriture et le
 * journal, ou si l'index du journal manque, la seconde création se heurte à la première au lieu de la doubler.
 */
export const conversationIdOfKey = (userId: string, clientMutationId: string): string =>
  createHash('sha256').update(`conversation:${userId}:${clientMutationId}`).digest('hex').slice(0, 24);

type Replay = {
  readonly fastify: FastifyInstance;
  readonly prisma: PrismaClient;
  readonly reply: FastifyReply;
  readonly userId: string;
  /** Ceux que la requête nomme : seuls eux peuvent encore devoir entrer dans la communauté. */
  readonly participantIds: readonly string[];
};

/** Fait entrer dans la communauté ceux qu'une première réponse en échec a laissés dehors, au prix et sous la loi de l'entrée. */
async function resumeAdmission(
  { fastify, prisma, reply, userId }: Replay,
  salon: { readonly communityId: string; readonly participantIds: readonly string[]; readonly openedAt: Date },
): Promise<void> {
  const admission = await planResumedAdmission(prisma, { ...salon, actorId: userId });
  if (!admission) return;
  const spend = await spendCommunitySalonAdmissionUndoable(fastify, userId, admission);
  if (!spend.verdict.allowed) return answered(refuseCommunityAddition(reply, spend.verdict));
  await givenBackOnFailure(spend, applyCommunityAdmission(prisma, salon.communityId, admission, communityMemberAnnouncerFrom(fastify)));
}

/**
 * La conversation qu'une clé a déjà ouverte, relue pour son créateur — `null`
 * (donc 410) si elle est supprimée ou s'il n'en est plus membre.
 *
 * Le temps a pu passer depuis la première réponse : les membres partis n'y
 * figurent plus.
 */
export async function replayedConversation(replay: Replay, conversationId: string): Promise<OpenedConversation | null> {
  const { prisma, userId } = replay;
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, isActive: true, participants: { some: { userId, ...PARTICIPATION_VIVANTE } } },
    include: {
      participants: {
        where: { ...PARTICIPATION_VIVANTE },
        include: { user: { select: CREATED_MEMBER_SELECT } },
      },
    },
  });
  if (!conversation) return null;
  const { communityId, createdAt: openedAt } = conversation;
  return {
    id: conversation.id,
    statusCode: 201,
    finish: async () => {
      const present = new Set(conversation.participants.map((participant) => participant.userId));
      if (communityId) await resumeAdmission(replay, { communityId, openedAt, participantIds: replay.participantIds.filter((id) => present.has(id)) });
      return {
        ...conversation,
        participants: withoutRequestColumns(conversation.participants),
        title: createdConversationTitle(conversation, userId),
      };
    },
  };
}

/** La création s'est heurtée à une conversation que la MÊME clé avait déjà ouverte : on la resert. Tout autre refus remonte. */
export async function openedByAnEarlierTry(replay: Replay, conversationId: string | undefined, error: unknown): Promise<OpenedConversation> {
  if (conversationId === undefined || (error as { readonly code?: unknown } | null)?.code !== 'P2002') throw error;
  const earlier = await replayedConversation(replay, conversationId);
  if (earlier) return earlier;
  const written = await replay.prisma.conversation.findUnique({ where: { id: conversationId }, select: { id: true } });
  throw written ? new MutationResultGone(conversationId, CREATE_CONVERSATION) : error;
}
