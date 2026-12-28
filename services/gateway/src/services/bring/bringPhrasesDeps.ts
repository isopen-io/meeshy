/** Le câblage de {@link recordBringPhrase} (#26042) sur l'instance Fastify. */
import type { FastifyInstance } from 'fastify';
import { bringMessageClientId } from '@meeshy/shared/utils/bring-message';
import { logError } from '../../utils/logger';
import { noticeDelivery } from '../conversations/conversationNotice';
import { createDirectConversation } from '../conversations/createDirectConversation';
import { ConversationBridgeService } from '../ConversationBridgeService';
import { conversationMessageStatsService, statsAuthorKey } from '../ConversationMessageStatsService';
import { MessageReadStatusService } from '../MessageReadStatusService';
import { announceSenderBacklogRead } from '../messaging/senderBacklogRead';
import { writingReceipt } from '../../socketio/owedReceipts';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import { PrivacyPreferencesService } from '../PrivacyPreferencesService';
import { getCacheStore } from '../CacheStore';
import { noticeSealerOf } from '../conversations/noticeAtRest';
import { withCacheLock } from '../phoneReachability/phoneReachabilityStore';
import { thresholdsNow } from '../relations/relationRequestGate';
import { judge, receptionPrefs, type BringLawDeps } from './bringLaw';
import { bringServiceEnabled } from './bringPush';
import type { BringPhraseDeps, WrittenBringMessage } from './bringPhrases';

export function bringPhraseDepsOf(fastify: FastifyInstance): BringPhraseDeps {
  const report = (message: string, error: unknown): void => logError(fastify.log, message, error);
  const law: BringLawDeps = { prisma: fastify.prisma, thresholds: thresholdsNow(), now: () => new Date(), enabled: bringServiceEnabled(), report };
  return {
    prisma: fastify.prisma,
    notice: noticeDelivery(fastify.socketIOHandler),
    createConversation: (pair, birth) =>
      createDirectConversation({ prisma: fastify.prisma, manager: fastify.socketIOHandler?.getManager(), report }, pair, birth),
    allowed: async (fromUserId, toUserId) => (await judge(law, fromUserId, toUserId)).ok,
    showsPreview: async (userId) => (await receptionPrefs(law, userId)).showPreview,
    cache: getCacheStore(),
    exclusively: (key, run) => withCacheLock(getCacheStore(), key, run),
    seal: noticeSealerOf(fastify.prisma),
    notifications: getSharedNotificationService() ?? null,
    afterWrite: async (written) => {
      const effects = await Promise.allSettled([written.unheard ? undefined : countMessage(fastify, written), readWhatWasAnswered(fastify, written)]);
      effects.forEach((effect) => { if (effect.status === 'rejected') report('Bring phrase effect failed:', effect.reason); });
    },
    now: () => new Date(),
    report,
  };
}

/** La suppression d'un message décompte ses compteurs : une ligne de Bring doit donc y être entrée. */
const countMessage = ({ prisma }: FastifyInstance, { conversationId, author, content, language, messageId }: WrittenBringMessage): Promise<void> =>
  conversationMessageStatsService.onNewMessage(prisma, conversationId, statsAuthorKey(author.id, author.userId), content, [], language, 'text', messageId);

/**
 * Répondre lit la conversation, comme tout envoi (`MessagingService`) ; mais depuis l'écran de sonnerie, seul le
 * message du Bring a été VU : l'accusé de lecture ne se pose que sur lui. Faire sonner ne lit rien.
 * La lecture se dit où elle s'écrit (#26650) : l'accusé de l'ouverture du fil, redondant, ne la rattrape plus.
 */
async function readWhatWasAnswered({ prisma, socketIOHandler }: FastifyInstance, { conversationId, author, messageId, mark }: WrittenBringMessage): Promise<void> {
  if (mark.direction !== 'reply') return;
  const rung = await prisma.message.findFirst({
    where: { conversationId, clientMessageId: bringMessageClientId({ bringId: mark.bringId, direction: 'sent' }) },
    select: { id: true },
  });
  const readStatusService = new MessageReadStatusService(prisma);
  const frozenSince = new Date();
  const frozenCount = await writingReceipt({ conversationId, participantId: author.id }, frozenSince, () =>
    readStatusService.markMessagesAsRead(author.id, conversationId, messageId, { messageIds: rung ? [rung.id, messageId] : [messageId] }));
  await announceSenderBacklogRead({
    depsProvider: () => ({
      io: socketIOHandler?.getManager()?.getIO(),
      prisma,
      readStatusService,
      privacyPreferencesService: new PrivacyPreferencesService(prisma),
      bridgeService: new ConversationBridgeService(prisma),
    }),
    frozenCount,
    frozenSince,
    participantId: author.id,
    conversationId,
    senderUserId: author.userId,
  });
}
