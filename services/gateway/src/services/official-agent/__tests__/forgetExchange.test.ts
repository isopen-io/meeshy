import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

const calls: string[] = [];
let failing: 'obsolete' | 'mark' | 'purge' | null = null;
let whole = true;

jest.mock('../../conversations/obsoleteConversation', () => ({
  ...(jest.requireActual('../../conversations/obsoleteConversation') as object),
  obsoleteConversation: async (_deps: unknown, { conversationId, actorId }: { conversationId: string; actorId: string }) => {
    if (failing === 'obsolete') throw new Error('mongo down');
    calls.push(`obsolete ${conversationId} ${actorId}`);
    return { kind: 'obsoleted' };
  },
}));
jest.mock('../../../jobs/obsolete-conversation-purge', () => ({
  ...(jest.requireActual('../../../jobs/obsolete-conversation-purge') as object),
  purgeConversation: async (_prisma: unknown, _remover: unknown, conversationId: string) => {
    if (failing === 'purge') throw new Error('disk down');
    calls.push(`purge ${conversationId}`);
    return whole;
  },
}));
jest.mock('../../delivery-queue-registry', () => ({
  ...(jest.requireActual('../../delivery-queue-registry') as object),
  getSharedDeliveryQueue: () => ({ purgeMessage: async (id: string) => { calls.push(`queue ${id}`); } }),
}));

import { findFirstIn, findManyIn } from '../../../__tests__/helpers/mongo-where';
import { setSharedTranslationCache } from '../../message-translation/translationCacheRegistry';

import { FORGOTTEN_PURGE_AFTER, forgetExchange, type ForgetExchangeDeps } from '../forgetExchange';

const conversationOf = (type: string, ...members: string[]) => ({ type, participants: members.map((userId) => ({ userId })) });

function deps({ seats }: { seats: readonly { conversationId: string; type: string; members: string[] }[] }) {
  const reported: string[] = [];
  const rows = seats.map(({ conversationId, type, members }) => ({ conversationId, userId: 'agent', conversation: conversationOf(type, ...members) }));
  const value: ForgetExchangeDeps = {
    prisma: {
      user: { findFirst: findFirstIn([{ id: 'agent', username: 'meeshy_ia', role: 'AGENT', isActive: true }]) },
      participant: {
        findMany: async ({ where }: { where: { userId: string; conversation: { type: string; participants: { some: { userId: string } } } } }) =>
          rows.filter((row) => row.userId === where.userId && row.conversation.type === where.conversation.type
            && row.conversation.participants.some(({ userId }) => userId === where.conversation.participants.some.userId)),
      },
      conversation: {
        updateMany: async ({ where, data }: { where: { id: string; purgeAfter: unknown }; data: { purgeAfter: Date } }) => {
          if (failing === 'mark') throw new Error('mark refused');
          expect(where.purgeAfter).toEqual({ not: null });
          calls.push(`mark ${where.id} ${data.purgeAfter.getTime()}`);
          return { count: 1 };
        },
      },
      message: { findMany: findManyIn([{ id: 'm1', conversationId: 'dm1' }, { id: 'm9', conversationId: 'other' }]).findMany },
    } as never,
    answering: { stop: (userId) => { calls.push(`stop ${userId}`); }, settled: async (conversationId) => { calls.push(`settled ${conversationId}`); } },
    io: undefined, manager: undefined, announcer: undefined as never, attachments: {} as never,
    report: (message) => { reported.push(message); },
  };
  return { value, reported };
}

const AWA = { conversationId: 'dm1', type: 'direct', members: ['agent', 'awa'] };
const KOFI = { conversationId: 'dm2', type: 'direct', members: ['agent', 'kofi'] };

describe('Oublier notre échange (#24284)', () => {
  beforeEach(() => {
    calls.length = 0; failing = null; whole = true;
    setSharedTranslationCache({ invalidateCacheForMessage: (id) => { calls.push(`translations ${id}`); } });
  });
  afterEach(() => setSharedTranslationCache(undefined));

  it('retire la conversation, arrête la réponse en route, puis efface copies et contenu — les siens seuls', async () => {
    await expect(forgetExchange(deps({ seats: [AWA, KOFI] }).value, 'awa')).resolves.toBe(true);
    expect(calls).toEqual([
      'obsolete dm1 awa', `mark dm1 ${FORGOTTEN_PURGE_AFTER.getTime()}`, 'stop awa', 'settled dm1', 'translations m1', 'queue m1', 'purge dm1',
    ]);
  });

  it('un effacement interrompu n’échoue pas : retiré partout, le balayage finit', async () => {
    failing = 'purge';
    const w = deps({ seats: [AWA] });
    await expect(forgetExchange(w.value, 'awa')).resolves.toBe(false);
    expect(calls).toContain('obsolete dm1 awa');
    expect(w.reported).toHaveLength(1);
  });

  it('un échange trop long pour une passe se dit « pas encore fini »', async () => {
    whole = false;
    await expect(forgetExchange(deps({ seats: [AWA] }).value, 'awa')).resolves.toBe(false);
  });

  it('sans la marque qui garantit la reprise, rien n’est promis', async () => {
    failing = 'mark';
    await expect(forgetExchange(deps({ seats: [AWA] }).value, 'awa')).rejects.toThrow('mark refused');
    expect(calls).not.toContain('purge dm1');
  });

  it('une conversation qui n’a pas pu être retirée remonte l’échec : rien n’est promis', async () => {
    failing = 'obsolete';
    await expect(forgetExchange(deps({ seats: [AWA] }).value, 'awa')).rejects.toThrow('mongo down');
    expect(calls).toEqual([]);
  });

  it('sans échange, il n’y a rien à effacer', async () => {
    await expect(forgetExchange(deps({ seats: [KOFI] }).value, 'awa')).resolves.toBe(true);
    expect(calls).toEqual([]);
  });
});
