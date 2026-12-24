/**
 * CE QUI SUIT UN CHANGEMENT DE DURÉE DE VIE des messages (#26334), une fois écrit
 * et annoncé : une ligne du fil le dit, et l'analyse que l'assistant avait rangée
 * s'efface (#26374). QUI en a le droit se juge avant, dans `conversationUpdateRights.ts`.
 *
 * L'effacement suit les deux sens du changement : tant qu'une durée est réglée rien
 * ne se range, donc ce qui est là date d'avant elle, ou d'un passage de l'assistant
 * qui courait pendant qu'elle changeait.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { NoticeActor } from '@meeshy/shared/utils/conversation-notice';
import { forgetConversationAnalysis } from './conversationAnalysis';
import { postRepeatableNotice, type RepeatedNoticeDeps } from './repeatedNotice';

export type MessageLifetimeChange = {
  readonly conversationId: string;
  readonly userId: string;
  readonly actor: NoticeActor;
  readonly before: number | null | undefined;
  /** `undefined` : la requête n'en parlait pas. */
  readonly after: number | null | undefined;
};

/** Rien ici n'annule le réglage. À appeler APRÈS `conversation:updated`, que la ligne du fil ne doit pas devancer. */
export async function settleMessageLifetime(
  { prisma, gateway }: { readonly prisma: PrismaClient; readonly gateway: RepeatedNoticeDeps['gateway'] },
  { conversationId, userId, actor, before, after }: MessageLifetimeChange,
): Promise<void> {
  if (after === undefined || after === (before ?? null)) return;
  await Promise.all([
    forgetConversationAnalysis(prisma, conversationId),
    postRepeatableNotice(
      { prisma, gateway },
      { conversationId, notice: { kind: 'message-lifetime', actor, seconds: after }, actorUserId: userId },
    ),
  ]);
}
