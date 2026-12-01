/**
 * Le blocage retire chez A les notifications de B ; la révocation doit dire
 * à Android que la bannière du GROUPE porte encore le message de C (#19138).
 * Témoin de câblage : `retractNotificationsFromActor` → hub d'annonce →
 * transport, avec le registre de bannières que le service tient de Prisma.
 *
 * @jest-environment node
 */

jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (input: string) => input?.replace(/<[^>]*>/g, '') ?? '' },
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
  securityLogger: { logViolation: jest.fn() },
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })) },
}));

jest.mock('@meeshy/shared/prisma/client', () => {
  const mockPrisma = {
    notification: { deleteMany: jest.fn(), count: jest.fn(), findMany: jest.fn() },
    userPreferences: { findUnique: jest.fn() },
    $runCommandRaw: jest.fn(),
  };
  return { PrismaClient: jest.fn(() => mockPrisma) };
});

import { describe, it, expect, jest } from '@jest/globals';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { NotificationService } from '../../../services/notifications/NotificationService';

const ALICE = '64a000000000000000000001';
const BOB = '64a000000000000000000002';
const GROUP = '507f1f77bcf86cd799439021';
const BOB_ROW = '64d000000000000000000001';

describe('NotificationService — blocage dans un groupe partagé', () => {
  it('la révocation des messages de B nomme le groupe PARTIEL, où le message de C reste non lu', async () => {
    const prisma: any = new PrismaClient();
    const service = new NotificationService(prisma);
    service.setSocketIO({ to: jest.fn().mockReturnThis(), emit: jest.fn() } as never, new Map());
    const sendToUser = jest.fn<any>().mockResolvedValue([]);
    service.setPushNotificationService({ sendToUser } as never);
    prisma.notification.count.mockResolvedValue(0);
    prisma.notification.deleteMany.mockResolvedValue({ count: 1 });
    prisma.userPreferences.findUnique.mockResolvedValue(null);
    prisma.$runCommandRaw.mockImplementation(async (command: any) =>
      command.find === 'Notification'
        ? {
            cursor: {
              firstBatch: [
                { _id: { $oid: BOB_ROW }, type: 'new_message', context: { conversationId: GROUP }, delivery: { pushSent: true } },
              ],
            },
          }
        : { cursor: { firstBatch: [{ _id: { userId: { $oid: ALICE }, conversationId: GROUP } }] } }
    );

    await service.retractNotificationsFromActor(ALICE, BOB, 'all');
    await service.flushPendingRevocations();

    const revocation = sendToUser.mock.calls
      .map((call: any[]) => call[0])
      .find((push: any) => push.payload.data.type === 'notification_revoked');
    expect(revocation?.payload.data).toEqual({
      type: 'notification_revoked',
      notificationIds: BOB_ROW,
      conversationIds: GROUP,
      types: 'new_message',
      partialConversationIds: GROUP,
    });
  });
});
