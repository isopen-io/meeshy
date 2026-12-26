import { describe, expect, it, jest } from '@jest/globals';
import { findFirstIn, findManyIn, findUniqueIn } from '../../../__tests__/helpers/mongo-where';
import { isAgentConversation } from '../agentConversation';
import { namesKnownTo } from '../knownNames';

const AGENT = { id: 'agent', username: 'meeshy_ia', role: 'AGENT', isActive: true };
const seats = [
  { id: 's1', conversationId: 'dm', userId: 'agent', conversation: { type: 'direct' } },
  { id: 's2', conversationId: 'friends', userId: 'awa', conversation: { type: 'direct' } },
  { id: 's3', conversationId: 'group', userId: 'agent', conversation: { type: 'group' } },
];
const db = (accounts: readonly Record<string, unknown>[]) => {
  const findSeat = jest.fn(findFirstIn(seats));
  return { prisma: { user: { findFirst: findFirstIn(accounts) }, participant: { findFirst: findSeat } } as never, findSeat };
};

describe('isAgentConversation (#24284)', () => {
  it('ne reconnaît que le tête-à-tête où l’agent siège', async () => {
    const { prisma } = db([AGENT]);
    await expect(Promise.all(['dm', 'friends', 'group', 'unknown'].map((id) => isAgentConversation(prisma, id)))).resolves.toEqual([true, false, false, false]);
  });

  it('garde son verdict : une seule lecture par conversation', async () => {
    const { prisma, findSeat } = db([AGENT]);
    await isAgentConversation(prisma, 'friends');
    await isAgentConversation(prisma, 'friends');
    expect(findSeat).toHaveBeenCalledTimes(1);
  });

  it('sans compte d’agent, ne conclut rien et ne garde rien', async () => {
    const { prisma, findSeat } = db([]);
    await expect(isAgentConversation(prisma, 'dm')).resolves.toBe(false);
    expect(findSeat).not.toHaveBeenCalled();
  });
});

describe('namesKnownTo (#24284)', () => {
  const kofi = { username: 'kofi_m', displayName: 'Kofi', firstName: null, lastName: null };
  const awa = { username: 'awa_d', displayName: null, firstName: 'Awa', lastName: 'Diallo' };
  const people = [{ id: 'awa', ...awa }, { id: 'kofi', ...kofi }, { id: 'zoe', ...kofi, username: 'zoe', displayName: 'Zoé' }, { id: 'yao', ...kofi, username: 'yao', displayName: 'Yao' }, { id: 'inconnue', ...kofi, username: 'inconnue', displayName: 'Inconnue' }];
  const book = {
    user: { findUnique: findUniqueIn(people), findMany: findManyIn(people).findMany },
    friendRequest: { findMany: async () => [{ senderId: 'awa', receiverId: 'kofi' }, { senderId: 'zoe', receiverId: 'awa' }] },
    userRelation: { findMany: async () => [{ userLowId: 'awa', userHighId: 'yao', grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC', transitions: [{ from: 'FRIEND' }] }] },
    contactAlias: { findMany: async () => [{ name: 'Tonton' }] },
    userContact: { findMany: async () => [{ displayName: null, usernames: ['mari'] }] },
  };

  it('réunit soi, ses amis d’aujourd’hui et d’hier, ses surnoms et son carnet', async () => {
    const names = await namesKnownTo(book as never, 'awa');
    expect([...names].sort()).toEqual(['Awa Diallo', 'Kofi', 'Tonton', 'Yao', 'Zoé', 'awa_d', 'kofi_m', 'mari', 'yao', 'zoe']);
  });

  it('lève quand une lecture échoue', async () => {
    const broken = { ...book, userContact: { findMany: async () => { throw new Error('mongo'); } } };
    await expect(namesKnownTo(broken as never, 'awa')).rejects.toThrow('mongo');
  });
});
