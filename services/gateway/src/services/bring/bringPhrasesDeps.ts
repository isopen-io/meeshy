/** Le câblage de {@link recordBringPhrase} (#26042) sur l'instance Fastify. */
import type { FastifyInstance } from 'fastify';
import { bringMessageClientId } from '@meeshy/shared/utils/bring-message';
import { logError } from '../../utils/logger';
import { noticeDelivery } from '../conversations/conversationNotice';
import { createDirectConversation } from '../conversations/createDirectConversation';
import { conversationMessageStatsService, statsAuthorKey } from '../ConversationMessageStatsService';
import { MessageReadStatusService } from '../MessageReadStatusService';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import type { BringPhraseDeps, WrittenBringMessage } from './bringPhrases';

export function bringPhraseDepsOf(fastify: FastifyInstance): BringPhraseDeps {
  const report = (message: string, error: unknown): void => logError(fastify.log, message, error);
  return {
    prisma: fastify.prisma,
    notice: noticeDelivery(fastify.socketIOHandler),
    createConversation: (pair) =>
      createDirectConversation({ prisma: fastify.prisma, manager: fastify.socketIOHandler?.getManager(), report }, pair),
    notifications: getSharedNotificationService() ?? null,
    afterWrite: async (written) => {
      const effects = await Promise.allSettled([countMessage(fastify, written), readWhatWasAnswered(fastify, written)]);
      effects.forEach((effect) => { if (effect.status === 'rejected') report('Bring phrase effect failed:', effect.reason); });
    },
    now: () => new Date(),
    report,
  };
}

/** La suppression d'un message décompte ses compteurs : une ligne de Bring doit donc y être entrée. */
const countMessage = ({ prisma }: FastifyInstance, { conversationId, author, content, language }: WrittenBringMessage): Promise<void> =>
  conversationMessageStatsService.onNewMessage(prisma, conversationId, statsAuthorKey(author.id, author.userId), content, [], language, 'text');

/**
 * Répondre lit la conversation, comme tout envoi (`MessagingService`) ; mais depuis l'écran de sonnerie, seul le
 * message du Bring a été VU : l'accusé de lecture ne se pose que sur lui. Faire sonner ne lit rien.
 */
async function readWhatWasAnswered({ prisma }: FastifyInstance, { conversationId, author, messageId, mark }: WrittenBringMessage): Promise<void> {
  if (mark.direction !== 'reply') return;
  const rung = await prisma.message.findFirst({
    where: { conversationId, clientMessageId: bringMessageClientId({ bringId: mark.bringId, direction: 'sent' }) },
    select: { id: true },
  });
  await new MessageReadStatusService(prisma).markMessagesAsRead(author.id, conversationId, messageId, {
    messageIds: rung ? [rung.id, messageId] : [messageId],
  });
}
