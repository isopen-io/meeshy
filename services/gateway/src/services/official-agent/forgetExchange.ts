import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { purgeConversation, type ObsoleteAttachmentRemover, type ObsoletePurgePrisma } from '../../jobs/obsolete-conversation-purge';
import { obsoleteConversation, type ObsoleteConversationDeps } from '../conversations/obsoleteConversation';
import { getSharedDeliveryQueue } from '../delivery-queue-registry';
import { officialAgentId } from './account';

/**
 * « OUBLIER NOTRE ÉCHANGE » (#24284) — supprimé des deux côtés, tout de suite.
 *
 * La conversation quitte d'abord la liste de tous les appareils (`obsoleteConversation`), puis
 * ses messages, pièces, notifications et copies en file s'effacent. Si l'effacement s'arrête en
 * route, la marque de purge reste : le balayage des conversations obsolètes le finit.
 */
export type ForgetExchangeDeps = Pick<ObsoleteConversationDeps, 'io' | 'manager' | 'announcer'> & {
  readonly prisma: PrismaClient;
  readonly attachments: ObsoleteAttachmentRemover;
  readonly report: (message: string, error: unknown) => void;
};

/** Tous les têtes-à-têtes de la personne avec l'agent, vivants, fermés ou quittés. */
async function exchangesWith(prisma: PrismaClient, userId: string, agentId: string): Promise<readonly string[]> {
  const seats = await prisma.participant.findMany({
    where: { userId: agentId, conversation: { type: 'direct', participants: { some: { userId } } } },
    select: { conversationId: true },
  });
  return [...new Set(seats.map((seat) => seat.conversationId))];
}

async function forgetQueuedCopies(prisma: PrismaClient, conversationId: string): Promise<void> {
  const queue = getSharedDeliveryQueue();
  if (!queue) return;
  const messages = await prisma.message.findMany({ where: { conversationId }, select: { id: true } });
  await Promise.all(messages.map((message) => queue.purgeMessage(message.id)));
}

/** Rend `false` quand un échange est encore en cours d'effacement (le balayage le finira). LÈVE si l'un n'a pas pu être retiré. */
export async function forgetExchange(deps: ForgetExchangeDeps, userId: string): Promise<boolean> {
  const { prisma, attachments, report } = deps;
  const agentId = await officialAgentId(prisma);
  if (!agentId) return true;
  let erased = true;
  for (const conversationId of await exchangesWith(prisma, userId, agentId)) {
    await obsoleteConversation(deps, { conversationId, actorId: userId });
    try {
      await forgetQueuedCopies(prisma, conversationId);
      erased = (await purgeConversation(prisma as ObsoletePurgePrisma, attachments, conversationId)) && erased;
    } catch (error) {
      erased = false;
      report('agent exchange: erasure left to the sweep', error);
    }
  }
  return erased;
}
