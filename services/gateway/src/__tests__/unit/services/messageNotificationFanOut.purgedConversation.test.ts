/**
 * #24284 — la purge d'une conversation effacée supprime ses messages PHYSIQUEMENT. Une ligne absente ne prouve donc
 * rien à elle seule : c'est la conversation effacée qui porte la preuve, et l'extrait copié dans la notification
 * part avec le reste.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { notifyMessageRecipients } from '../../../services/messaging/messageNotificationFanOut';

const CONV_ID = '507f1f77bcf86cd799439322';
const MSG_ID = '507f1f77bcf86cd799439351';
const SENDER_PART_ID = '507f1f77bcf86cd799439331';
const SENDER_USER_ID = '507f1f77bcf86cd799439341';
const PEER_USER_ID = '507f1f77bcf86cd799439342';

const makePrisma = (conversationDeletedAt: Date | null) => ({
  participant: { findUnique: jest.fn<any>().mockResolvedValue({ userId: SENDER_USER_ID, displayName: 'Alice', avatar: null }) },
  user: { findUnique: jest.fn<any>().mockResolvedValue({ username: 'alice', displayName: 'Alice', avatar: null }) },
  conversation: {
    findUnique: jest.fn<any>().mockResolvedValue({
      title: null,
      type: 'direct',
      deletedAt: conversationDeletedAt,
      participants: [{ userId: SENDER_USER_ID }, { userId: PEER_USER_ID }],
    }),
  },
  message: { findUnique: jest.fn<any>().mockResolvedValue(null), findMany: jest.fn<any>().mockResolvedValue([]) },
  notification: {
    findMany: jest.fn<any>().mockResolvedValue([{ id: 'notif-1', userId: PEER_USER_ID }]),
    deleteMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
  },
  messageAttachment: { findMany: jest.fn<any>().mockResolvedValue([]) },
  userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
});

const fanOut = (prisma: ReturnType<typeof makePrisma>) =>
  notifyMessageRecipients({
    prisma: prisma as any,
    notificationService: {
      createReplyNotification: jest.fn<any>().mockResolvedValue(null),
      createMentionNotificationsBatch: jest.fn<any>().mockResolvedValue(0),
      createMessageNotification: jest.fn<any>().mockResolvedValue(null),
    },
    message: {
      id: MSG_ID,
      messageType: 'text',
      replyToId: null,
      isEncrypted: false,
      encryptionMode: null,
      isViewOnce: false,
      isBlurred: false,
      effectFlags: 0,
      expiresAt: null,
      createdAt: new Date('2026-12-26T09:59:59Z'),
      encryptedContent: null,
    },
    senderParticipantId: SENDER_PART_ID,
    conversationId: CONV_ID,
    processedContent: 'à oublier',
  });

describe('notifyMessageRecipients — un message purgé avec sa conversation', () => {
  it('perd les notifications nées après la purge', async () => {
    const prisma = makePrisma(new Date('2026-12-26T10:00:00Z'));
    await fanOut(prisma);
    expect(prisma.notification.deleteMany).toHaveBeenCalledWith({ where: { messageId: MSG_ID } });
  });

  it('garde les notifications tant que la conversation vit : une réplique en retard ne prouve rien', async () => {
    const prisma = makePrisma(null);
    await fanOut(prisma);
    expect(prisma.notification.deleteMany).not.toHaveBeenCalled();
  });
});
