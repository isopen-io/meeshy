/**
 * #26132 — l'éventail d'un message écarte qui a fait taire la communauté de la conversation.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';

import { listeningRegularRecipients } from '../../../services/messaging/listeningRegularRecipients';

const CONVERSATION = '507f1f77bcf86cd799439022';
const COMMUNITY = '507f1f77bcf86cd799439066';

type Db = Parameters<typeof listeningRegularRecipients>[0];

const world = () => {
  const findConversation = jest.fn();
  const prisma = {
    conversation: { findUnique: findConversation },
    userConversationPreferences: { findMany: async () => [{ userId: 'salon-muet' }] },
    userCommunityPreferences: { findMany: async () => [{ userId: 'communaute-muette', communityId: COMMUNITY }] },
  };
  return { prisma: prisma as unknown as Db, findConversation };
};

const CANDIDATES = ['ecoute', 'salon-muet', 'communaute-muette'];

describe('listeningRegularRecipients', () => {
  it('applique la sourdine du salon ET celle de sa communauté, sans relire la conversation', async () => {
    const { prisma, findConversation } = world();
    const listening = await listeningRegularRecipients(prisma, { conversationId: CONVERSATION, communityId: COMMUNITY }, CANDIDATES, jest.fn());
    expect(listening).toEqual(['ecoute']);
    expect(findConversation).not.toHaveBeenCalled();
  });

  it('hors communauté, seule la sourdine du salon écarte', async () => {
    const { prisma } = world();
    expect(await listeningRegularRecipients(prisma, { conversationId: CONVERSATION, communityId: null }, CANDIDATES, jest.fn()))
      .toEqual(['ecoute', 'communaute-muette']);
  });
});
