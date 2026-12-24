/**
 * #26215 — la notification d'une réponse porte le texte de la RÉPONSE et l'identifiant du cité, jamais son texte : elle n'a
 * pas à interroger le plancher d'historique. Ce témoin tombe le jour où elle se mettrait à le citer.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { notifyMessageRecipients } from '../messageNotificationFanOut';

const TEXT = 'le code du coffre est 4271';

describe('notification de réponse (#26215)', () => {
  it('annonce la réponse sans le texte du message cité', async () => {
    const calls: unknown[] = [];
    const record = (result: unknown) => jest.fn(async (...args: unknown[]) => { calls.push(args); return result; });
    const cited = { id: 'cited', senderId: 'p-ada', replyToId: null, content: TEXT, effectFlags: 0, createdAt: new Date(0), sender: { id: 'p-ada', userId: 'u-ada' } };
    const members = ['ada', 'bob', 'cleo'].map((name) => ({ userId: `u-${name}`, messageRequestAt: null, shareLinkId: null, joinedAt: new Date(0), user: { isActive: true, deletedAt: null } }));
    const prisma = {
      message: { findUnique: jest.fn(async () => cited), findMany: jest.fn(async () => [cited]), findFirst: jest.fn(async () => cited) },
      conversation: { findUnique: jest.fn(async () => ({ title: 'T', type: 'group', communityId: null, encryptionMode: null, participants: members })) },
      participant: { findUnique: jest.fn(async ({ where }: any) => ({ id: where.id, userId: where.id.replace('p-', 'u-'), user: { username: 'bob', displayName: 'Bob', avatar: null } })), findMany: jest.fn(async () => []) },
      user: { findUnique: jest.fn(async () => ({ username: 'bob', displayName: 'Bob', avatar: null })) },
      messageAttachment: { findMany: jest.fn(async () => []) },
      messageStatusEntry: { findMany: jest.fn(async () => []) },
      userConversationPreferences: { findMany: jest.fn(async () => []) },
      userMessageDeletion: { findMany: jest.fn(async () => []) },
    };
    const notificationService = {
      createReplyNotification: record({ id: 'n' }), createMessageNotification: record({ id: 'n' }), createMentionNotificationsBatch: record(0),
    };
    const failures: unknown[] = [];

    await notifyMessageRecipients({
      prisma: prisma as never, notificationService: notificationService as never,
      message: { id: 'reply', replyToId: 'cited', messageType: 'text', content: 'je réponds', createdAt: new Date() } as never,
      senderParticipantId: 'p-bob', conversationId: 'c', processedContent: 'je réponds', onError: (error) => failures.push(error),
    });

    expect(failures).toEqual([]);
    expect(notificationService.createReplyNotification).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(calls)).toContain('je réponds');
    expect(JSON.stringify(calls)).not.toContain('4271');
  });
});
