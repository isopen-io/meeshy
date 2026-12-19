/**
 * Une messagerie ADMISE s'annonce comme telle (#21180) : le lot `regular` la
 * remet en `voicemail`, avec la nature de la pièce pour que le corps la
 * décrive. Un vocal ordinaire — ou une messagerie rétrogradée, qui n'a plus
 * d'appel — reste un `new_message`, sans clé de plus.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { notifyMessageRecipients } from '../../../services/messaging/messageNotificationFanOut';

const CONV_ID = '507f1f77bcf86cd799439022';
const MSG_ID = '507f1f77bcf86cd799439051';
const SENDER_PART_ID = '507f1f77bcf86cd799439031';
const SENDER_USER_ID = '507f1f77bcf86cd799439041';
const PEER_USER_ID = '507f1f77bcf86cd799439042';
const CALL_ID = '65a1b2c3d4e5f60718293a4b';

const audio = (overrides: Record<string, unknown>) => ({
  id: '507f1f77bcf86cd799439061',
  mimeType: 'audio/mp4', fileName: 'voice.m4a', originalName: 'voice.m4a', fileSize: 1024, duration: 31000,
  width: null, height: null, fileUrl: '/u/voice.m4a', thumbnailUrl: null, transcription: null, translations: null,
  isViewOnce: false, isBlurred: false, effectFlags: 0, pageCount: null, lineCount: null,
  audioKind: 'voice', voicemailCallId: null,
  ...overrides,
});

const fanOut = async (attachments: unknown[], messageOverrides: Record<string, unknown> = {}) => {
  const prisma = {
    participant: { findUnique: jest.fn<any>().mockResolvedValue({ userId: SENDER_USER_ID, displayName: 'Jean', avatar: null }) },
    user: { findUnique: jest.fn<any>().mockResolvedValue({ username: 'jean', displayName: 'Jean', avatar: null }) },
    conversation: {
      findUnique: jest.fn<any>().mockResolvedValue({
        title: null, type: 'direct', participants: [{ userId: SENDER_USER_ID }, { userId: PEER_USER_ID }],
      }),
    },
    message: { findUnique: jest.fn<any>().mockResolvedValue({ deletedAt: null }) },
    notification: { findMany: jest.fn<any>().mockResolvedValue([]), deleteMany: jest.fn<any>().mockResolvedValue({ count: 0 }) },
    messageAttachment: { findMany: jest.fn<any>().mockResolvedValue(attachments) },
    userConversationPreferences: { findMany: jest.fn<any>().mockResolvedValue([]) },
  };
  const notificationService = {
    createReplyNotification: jest.fn<any>().mockResolvedValue(null),
    createMentionNotificationsBatch: jest.fn<any>().mockResolvedValue(0),
    createMessageNotification: jest.fn<any>().mockResolvedValue(null),
  };
  await notifyMessageRecipients({
    prisma: prisma as any,
    notificationService,
    message: {
      id: MSG_ID, messageType: 'audio', replyToId: null, isEncrypted: false, encryptionMode: null,
      isViewOnce: false, isBlurred: false, effectFlags: 0, expiresAt: null,
      createdAt: new Date('2026-12-01T10:01:00Z'), encryptedContent: null,
      ...messageOverrides,
    },
    senderParticipantId: SENDER_PART_ID,
    conversationId: CONV_ID,
    processedContent: '',
  });
  return {
    params: notificationService.createMessageNotification.mock.calls[0]?.[0] as Record<string, unknown>,
    select: (prisma.messageAttachment.findMany.mock.calls[0]?.[0] as { select: Record<string, unknown> }).select,
  };
};

describe('notifyMessageRecipients — la messagerie d’appel manqué', () => {
  it('annonce une messagerie admise en voicemail, et dit sa nature au corps', async () => {
    const { params } = await fanOut([audio({ audioKind: 'voicemail', voicemailCallId: CALL_ID })]);
    expect(params.recipientUserId).toBe(PEER_USER_ID);
    expect(params.notificationType).toBe('voicemail');
    expect(params.attachments).toEqual([expect.objectContaining({ type: 'audio', audioKind: 'voicemail' })]);
  });

  it('laisse un vocal ordinaire en new_message, sans clé de plus', async () => {
    const { params } = await fanOut([audio({})]);
    expect('notificationType' in params).toBe(false);
  });

  it('ne fait pas une messagerie d’une pièce sans appel', async () => {
    const { params } = await fanOut([audio({ audioKind: 'voicemail', voicemailCallId: null })]);
    expect('notificationType' in params).toBe(false);
  });

  it('lit la nature et l’appel de chaque pièce', async () => {
    const { select } = await fanOut([audio({})]);
    expect(select).toMatchObject({ audioKind: true, voicemailCallId: true });
  });

  it('ne laisse partir ni la transcription ni le fichier d’une messagerie à vue unique', async () => {
    const { params } = await fanOut(
      [audio({ audioKind: 'voicemail', voicemailCallId: CALL_ID, transcription: { text: 'le code du portail est 4821' } })],
      { isViewOnce: true },
    );
    expect(params.notificationType).toBe('voicemail');
    expect(JSON.stringify(params)).not.toContain('4821');
    expect(params.firstAttachmentUrl).toBeUndefined();
  });
});
