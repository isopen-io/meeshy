/**
 * La messagerie d'appel manqué s'annonce en `voicemail` (#21180) : sa ligne et
 * sa charge portent ce type, son titre dit « Message de X après un appel
 * manqué », son corps décrit la pièce sans rien en montrer, et le réglage
 * « Messagerie » (`voicemailEnabled`) la gouverne seul.
 *
 * @jest-environment node
 */

jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (input: string) => input?.replace(/<[^>]*>/g, '') || '' },
}));

jest.mock('../../../utils/sanitize', () => ({
  SecuritySanitizer: {
    sanitizeText: jest.fn((input: string) => input?.replace(/<[^>]*>/g, '') || ''),
    sanitizeUsername: jest.fn((input: string) => input?.replace(/[^a-zA-Z0-9_.-]/g, '').substring(0, 50) || ''),
    sanitizeURL: jest.fn((input: string) => input || null),
    sanitizeJSON: jest.fn((input: unknown) => input),
    isValidNotificationType: jest.fn(() => true),
    isValidPriority: jest.fn(() => true),
  },
}));

jest.mock('@meeshy/shared/prisma/client', () => {
  const mockPrisma = {
    notification: {
      create: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    notificationPreference: { findUnique: jest.fn() },
    userPreferences: { findUnique: jest.fn() },
    userConversationPreferences: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findUnique: jest.fn() },
    conversation: { findUnique: jest.fn() },
    // Race-condition guard in createMessageNotification refetches the live message.
    message: { findUnique: jest.fn() },
  };
  return { PrismaClient: jest.fn(() => mockPrisma) };
});

jest.mock('firebase-admin/app', () => ({
  getApps: jest.fn(() => []),
  initializeApp: jest.fn(),
  cert: jest.fn(),
}));
jest.mock('firebase-admin/messaging', () => ({
  getMessaging: jest.fn(() => ({ send: jest.fn().mockResolvedValue('message-id') })),
}));

jest.mock('fs', () => ({
  existsSync: jest.fn().mockReturnValue(false),
  readFileSync: jest.fn(),
}));

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../../utils/logger-enhanced'),
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
  securityLogger: { logViolation: jest.fn(), logAttempt: jest.fn(), logSuccess: jest.fn() },
}));

import { NotificationService } from '../../../services/notifications/NotificationService';
import { PrismaClient } from '@meeshy/shared/prisma/client';

const RECIPIENT_ID = '507f1f77bcf86cd799439011';
const SENDER_ID = '507f1f77bcf86cd799439012';
const CONVERSATION_ID = '507f1f77bcf86cd799439013';
const MESSAGE_ID = '507f1f77bcf86cd799439014';

const voicemailPiece = { type: 'audio' as const, filename: 'voice.m4a', mimeType: 'audio/mp4', audioKind: 'voicemail' };

describe('NotificationService — la messagerie d’appel manqué', () => {
  let service: NotificationService;
  let prisma: any;
  let sendToUser: jest.Mock;

  const announce = (overrides: Record<string, unknown> = {}) =>
    service.createMessageNotification({
      recipientUserId: RECIPIENT_ID,
      senderId: SENDER_ID,
      messageId: MESSAGE_ID,
      conversationId: CONVERSATION_ID,
      messagePreview: '',
      hasAttachments: true,
      attachmentCount: 1,
      firstAttachmentType: 'audio',
      attachments: [voicemailPiece],
      notificationType: 'voicemail',
      ...overrides,
    });

  const created = () => prisma.notification.create.mock.calls[0][0].data;
  const pushed = () => (sendToUser.mock.calls[0] as Array<{ payload: { data: Record<string, string>; category?: string; body: string } }>)[0].payload;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = new PrismaClient();
    service = new NotificationService(prisma as any);
    service.setSocketIO({ to: jest.fn().mockReturnThis(), emit: jest.fn() } as any, new Map());
    sendToUser = jest.fn().mockResolvedValue(undefined);
    service.setPushNotificationService({ sendToUser } as any);
    prisma.userPreferences.findUnique.mockResolvedValue({ notification: { systemLanguage: 'fr' } });
    prisma.notification.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'notif-1', isRead: false, createdAt: new Date(), ...data,
    }));
    prisma.message.findUnique.mockResolvedValue({ deletedAt: null, expiresAt: null, isViewOnce: false, viewOnceCount: 0 });
    prisma.user.findUnique.mockResolvedValue({ username: 'jean', displayName: 'Jean', avatar: null, systemLanguage: 'fr' });
    prisma.conversation.findUnique.mockResolvedValue({ title: null, type: 'direct' });
  });

  it('persiste et pousse le type voicemail, rangé parmi les messages', async () => {
    await announce();
    expect(created().type).toBe('voicemail');
    expect(pushed().data.type).toBe('voicemail');
    expect(pushed().data.conversationId).toBe(CONVERSATION_ID);
    expect(pushed().data.messageId).toBe(MESSAGE_ID);
    expect(pushed().category).toBe('MEESHY_MESSAGE');
  });

  it('titre la ligne « Message de Jean après un appel manqué » et décrit la pièce au corps', async () => {
    await announce();
    expect(created().title).toBe('Message de Jean après un appel manqué');
    expect(created().content).toBe('Message après un appel manqué');
  });

  it('se tait quand le réglage « Messagerie » est coupé, même si les messages passent', async () => {
    prisma.userPreferences.findUnique.mockResolvedValue({ notification: { voicemailEnabled: false, newMessageEnabled: true } });
    await expect(announce()).resolves.toBeNull();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('garde new_message pour tout autre message', async () => {
    await announce({ notificationType: undefined, attachments: [{ ...voicemailPiece, audioKind: 'voice' }] });
    expect(created().type).toBe('new_message');
  });
});
