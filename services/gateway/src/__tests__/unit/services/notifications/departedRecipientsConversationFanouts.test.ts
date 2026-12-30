/**
 * Un compte supprimé ou désactivé ne reçoit rien d'une conversation (#19224, suivi de #14260).
 *
 * La purge d'un compte laisse ses participations actives : sans garde, chaque éventail de conversation
 * écrivait une ligne `Notification` à son nom et la poussait. Les éventails de messages et de mentions
 * l'écartent depuis #18910 ; ces témoins couvrent les autres — réaction, arrivée, exclusion, départ,
 * changement de rôle, ajout, invitation, appel manqué — chacun avec un compte mort et un compte vivant
 * dans la même audience, pour que « rien n'est parti » ne se lise pas comme un éventail éteint.
 *
 * @jest-environment node
 */

jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (input: string) => input?.replace(/<[^>]*>/g, '') ?? '' },
}));

jest.mock('../../../../utils/sanitize', () => ({
  SecuritySanitizer: {
    sanitizeText: jest.fn((s: string) => s ?? ''),
    sanitizeUsername: jest.fn((s: string) => s ?? ''),
    sanitizeURL: jest.fn((s: string) => s ?? null),
    sanitizeJSON: jest.fn((x: unknown) => x),
    isValidNotificationType: jest.fn(() => true),
    isValidPriority: jest.fn(() => true),
  },
}));

jest.mock('../../../../utils/logger-enhanced', () => ({
  notificationLogger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
  securityLogger: { logViolation: jest.fn() },
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })) },
}));

jest.mock('../../../../services/calls/callRingPolicy', () => ({
  ringableCallees: jest.fn(async (_prisma: unknown, input: { calleeUserIds: string[] }) => [...input.calleeUserIds]),
}));

import { describe, it, expect, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { NotificationService } from '../../../../services/notifications/NotificationService';
import { sendMissedCallNotifications } from '../../../../socketio/call-missed-notifications';

const CONV = '507f1f77bcf86cd799439011';
const ACTOR = '507f1f77bcf86cd799439022';
const LIVING = '507f1f77bcf86cd799439033';
const DEAD = '507f1f77bcf86cd799439044';
const MESSAGE = '507f1f77bcf86cd799439055';

type UserWhere = { id?: { in?: string[] }; OR?: unknown[] };

const worldWithDead = (dead: readonly string[], options: { departedReadFails?: boolean } = {}) => {
  const findMany = jest.fn(async (query: { where?: UserWhere }) => {
    if (query.where?.OR) {
      if (options.departedReadFails) throw new Error('mongo down');
      return (query.where.id?.in ?? []).filter((id) => dead.includes(id)).map((id) => ({ id }));
    }
    return [];
  });
  const prisma = {
    notification: {
      create: jest.fn(async ({ data }: { data: { userId: string } }) => ({ id: `n-${data.userId}`, ...data, delivery: { emailSent: false, pushSent: false } })),
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
    },
    user: {
      findUnique: jest.fn(async () => ({ username: 'actor', displayName: 'Actor', avatar: null })),
      findMany,
    },
    conversation: { findUnique: jest.fn(async () => ({ title: 'Le groupe', type: 'group' })) },
    message: { findUnique: jest.fn(async () => ({ content: 'salut', expiresAt: null, messageType: 'text', createdAt: new Date(), isViewOnce: false, isBlurred: false, isEncrypted: false, effectFlags: 0, attachments: [] })) },
    participant: { count: jest.fn(async () => 3) },
    userPreferences: { findUnique: jest.fn(async () => null) },
    userConversationPreferences: { findMany: jest.fn(async () => []) },
  };
  const service = new NotificationService(prisma as unknown as PrismaClient);
  const recipients = (): string[] => prisma.notification.create.mock.calls.map(([arg]) => arg.data.userId);
  return { prisma, service, recipients };
};

describe('les éventails de conversation écartent les comptes supprimés ou désactivés', () => {
  it('member_joined (lot) : le mort ne reçoit rien, le vivant reçoit', async () => {
    const { service, recipients } = worldWithDead([DEAD]);

    const created = await service.createMemberJoinedNotificationsBatch([LIVING, DEAD], { newMemberUserId: ACTOR, conversationId: CONV });

    expect(created).toBe(1);
    expect(recipients()).toEqual([LIVING]);
  });

  it('member_joined (unitaire) : un destinataire mort ne reçoit rien', async () => {
    const { service, recipients } = worldWithDead([DEAD]);

    await expect(service.createMemberJoinedNotification({ recipientUserId: DEAD, newMemberUserId: ACTOR, conversationId: CONV })).resolves.toBeNull();

    expect(recipients()).toEqual([]);
  });

  it('message_reaction : l’auteur mort du message réagi ne reçoit rien', async () => {
    const { service, recipients } = worldWithDead([DEAD]);

    const notification = await service.createReactionNotification({ messageAuthorId: DEAD, reactorUserId: ACTOR, messageId: MESSAGE, conversationId: CONV, reactionEmoji: '❤️' });

    expect(notification).toBeNull();
    expect(recipients()).toEqual([]);
  });

  it('message_reaction : l’auteur vivant reçoit toujours', async () => {
    const { service, recipients } = worldWithDead([DEAD]);

    await service.createReactionNotification({ messageAuthorId: LIVING, reactorUserId: ACTOR, messageId: MESSAGE, conversationId: CONV, reactionEmoji: '❤️' });

    expect(recipients()).toEqual([LIVING]);
  });

  it.each([
    ['member_removed', (s: NotificationService, to: string) => s.createMemberRemovedNotification({ recipientUserId: to, removedByUserId: ACTOR, conversationId: CONV })],
    ['member_left', (s: NotificationService, to: string) => s.createMemberLeftNotification({ recipientUserId: to, memberUserId: ACTOR, conversationId: CONV })],
    ['member_role_changed', (s: NotificationService, to: string) => s.createMemberRoleChangedNotification({ recipientUserId: to, changedByUserId: ACTOR, conversationId: CONV, newRole: 'ADMIN', previousRole: 'MEMBER' })],
    ['added_to_conversation', (s: NotificationService, to: string) => s.createAddedToConversationNotification({ recipientUserId: to, addedByUserId: ACTOR, conversationId: CONV })],
    ['removed_from_conversation', (s: NotificationService, to: string) => s.createRemovedFromConversationNotification({ recipientUserId: to, removedByUserId: ACTOR, conversationId: CONV })],
    ['new_conversation_group', (s: NotificationService, to: string) => s.createConversationInviteNotification({ invitedUserId: to, inviterId: ACTOR, inviterUsername: 'actor', conversationId: CONV, conversationTitle: 'Le groupe', conversationType: 'group' })],
  ])('%s : rien vers le mort, la notification vers le vivant', async (_type, create) => {
    const { service, recipients } = worldWithDead([DEAD]);

    await expect(create(service, DEAD)).resolves.toBeNull();
    await create(service, LIVING);

    expect(recipients()).toEqual([LIVING]);
  });

  it('une lecture de l’état des comptes en échec n’envoie rien (fail-closed)', async () => {
    const { service, recipients } = worldWithDead([], { departedReadFails: true });

    const created = await service.createMemberJoinedNotificationsBatch([LIVING], { newMemberUserId: ACTOR, conversationId: CONV });

    expect(created).toBe(0);
    expect(recipients()).toEqual([]);
  });

  it('l’audience entière se juge en UNE lecture, jamais une par destinataire', async () => {
    const { prisma, service } = worldWithDead([DEAD]);

    await service.createMemberJoinedNotificationsBatch([LIVING, DEAD, ACTOR], { newMemberUserId: MESSAGE, conversationId: CONV });

    const departedReads = prisma.user.findMany.mock.calls.filter(([query]) => query.where?.OR);
    expect(departedReads).toHaveLength(1);
  });
});

describe('appel manqué unitaire (createMissedCallNotification) : le compte mort ne reçoit rien', () => {
  const missedCall = (recipientUserId: string) => ({
    recipientUserId,
    callerId: ACTOR,
    conversationId: CONV,
    callSessionId: 'call-1',
    callType: 'audio' as const,
  });

  it('vers un compte mort : null et aucune notification créée', async () => {
    const { prisma, service, recipients } = worldWithDead([DEAD]);

    const result = await service.createMissedCallNotification(missedCall(DEAD));

    expect(result).toBeNull();
    expect(prisma.notification.create).not.toHaveBeenCalled();
    expect(recipients()).toEqual([]);
  });

  it('vers un compte vivant : la notification d’appel manqué part', async () => {
    const { prisma, service, recipients } = worldWithDead([DEAD]);

    const result = await service.createMissedCallNotification(missedCall(LIVING));

    expect(result).not.toBeNull();
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect((prisma.notification.create.mock.calls[0] as [{ data: { type: string } }])[0].data.type).toBe('missed_call');
    expect(recipients()).toEqual([LIVING]);
  });

  it('une lecture de l’état des comptes en échec : null, rien n’est envoyé (fail-closed)', async () => {
    const { prisma, service, recipients } = worldWithDead([], { departedReadFails: true });

    const result = await service.createMissedCallNotification(missedCall(LIVING));

    expect(result).toBeNull();
    expect(prisma.notification.create).not.toHaveBeenCalled();
    expect(recipients()).toEqual([]);
  });

  it('l’état du destinataire se juge en UNE lecture groupée', async () => {
    const { prisma, service } = worldWithDead([DEAD]);

    await service.createMissedCallNotification(missedCall(DEAD));

    const departedReads = prisma.user.findMany.mock.calls.filter(([query]) => query.where?.OR);
    expect(departedReads).toHaveLength(1);
  });
});

describe('appel manqué : le compte mort ne reçoit pas de notification', () => {
  it('seul le vivant reçoit « appel manqué »', async () => {
    const { prisma } = worldWithDead([DEAD]);
    const createMissedCallNotification = jest.fn(async (_params: { recipientUserId: string }) => null);
    const deps = {
      prisma: {
        ...prisma,
        callSession: { findUnique: jest.fn(async () => ({ id: 'call-1', initiatorId: ACTOR, conversationId: CONV, metadata: { type: 'audio' } })) },
      } as unknown as PrismaClient,
      callService: { getUnrespondedParticipants: jest.fn(async () => [LIVING, DEAD]) },
      notificationService: { createMissedCallNotification },
    };

    await sendMissedCallNotifications(deps as never, 'call-1');

    expect(createMissedCallNotification.mock.calls.map(([arg]) => (arg as { recipientUserId: string }).recipientUserId)).toEqual([LIVING]);
  });
});
