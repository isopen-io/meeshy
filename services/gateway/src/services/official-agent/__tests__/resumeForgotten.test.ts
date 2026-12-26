import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

const purged: string[] = [];
let failing: (id: string) => boolean = () => false;

jest.mock('../../../jobs/obsolete-conversation-purge', () => ({
  ...(jest.requireActual('../../../jobs/obsolete-conversation-purge') as object),
  purgeConversation: async (_prisma: unknown, _remover: unknown, conversationId: string) => {
    if (failing(conversationId)) throw new Error('disk down');
    purged.push(conversationId);
    return true;
  },
}));

import { findFirstIn, findManyIn, type MongoDocument } from '../../../__tests__/helpers/mongo-where';
import { BackgroundJobsManager } from '../../../jobs';
import { FORGOTTEN_PURGE_AFTER, resumeForgottenExchanges } from '../forgetExchange';

const YESTERDAY = new Date('2026-12-25T12:00:00.000Z');
const AGENT = { id: 'agent', username: 'meeshy_ia', role: 'AGENT', isActive: true };

const conversation = (id: string, over: MongoDocument = {}): MongoDocument => ({
  id, type: 'direct', isActive: false, deletedAt: YESTERDAY, purgeAfter: FORGOTTEN_PURGE_AFTER,
  participants: [{ userId: 'agent' }, { userId: 'awa' }], ...over,
});

const world = (conversations: MongoDocument[], people: MongoDocument[] = [AGENT]) => {
  const reported: string[] = [];
  const prisma = {
    user: { findFirst: findFirstIn(people) },
    conversation: { findMany: findManyIn(conversations).findMany },
    message: { findMany: async () => [], findFirst: async () => null },
  };
  return { prisma, reported, resume: () => resumeForgottenExchanges({ prisma: prisma as never, attachments: {} as never, report: (message) => { reported.push(message); } }) };
};

beforeEach(() => { purged.length = 0; failing = () => false; });

describe('« Oublier » interrompu : la reprise (#24284)', () => {
  it('finit ce que la personne a demandé d’oublier, et rien d’autre', async () => {
    const w = world([
      conversation('forgotten'),
      conversation('members-already-gone', { participants: [] }),
      conversation('done', { purgeAfter: null }),
      conversation('obsolete-48h', { purgeAfter: YESTERDAY }),
      conversation('alive', { isActive: true, deletedAt: null, purgeAfter: null }),
      conversation('marked-but-open', { isActive: true }),
      conversation('marked-but-not-deleted', { deletedAt: null }),
      conversation('group', { type: 'group' }),
      conversation('between-people', { participants: [{ userId: 'awa' }, { userId: 'kofi' }] }),
    ]);
    await expect(w.resume()).resolves.toEqual({ found: 2, erased: 2 });
    expect(purged).toEqual(['forgotten', 'members-already-gone']);
  });

  it('un échec se dit et n’arrête pas les suivants', async () => {
    failing = (id) => id === 'first';
    const w = world([conversation('first'), conversation('second')]);
    await expect(w.resume()).resolves.toEqual({ found: 2, erased: 1 });
    expect(purged).toEqual(['second']);
    expect(w.reported).toHaveLength(1);
  });

  it('finit aussi quand le compte de l’agent a été désactivé entre-temps', async () => {
    await expect(world([conversation('forgotten')], [{ ...AGENT, isActive: false }]).resume()).resolves.toEqual({ found: 1, erased: 1 });
  });

  it('cent échecs tenaces ne bloquent pas les suivants', async () => {
    failing = (id) => id.startsWith('stuck');
    const stuck = Array.from({ length: 100 }, (_, i) => conversation(`stuck-${String(i).padStart(3, '0')}`));
    await expect(world([...stuck, conversation('zoe')]).resume()).resolves.toEqual({ found: 101, erased: 1 });
    expect(purged).toEqual(['zoe']);
  });

  it('sans compte d’agent, ne touche à rien', async () => {
    await expect(world([conversation('forgotten')], []).resume()).resolves.toEqual({ found: 0, erased: 0 });
    expect(purged).toEqual([]);
  });

  describe('au démarrage de la passerelle', () => {
    const saved = process.env.OBSOLETE_CONVERSATION_PURGE_ENABLED;
    afterEach(() => {
      if (saved === undefined) delete process.env.OBSOLETE_CONVERSATION_PURGE_ENABLED;
      else process.env.OBSOLETE_CONVERSATION_PURGE_ENABLED = saved;
    });

    it('passe même quand la purge générale est désarmée', async () => {
      delete process.env.OBSOLETE_CONVERSATION_PURGE_ENABLED;
      const manager = new BackgroundJobsManager(world([conversation('forgotten')]).prisma as never, {} as never);
      manager.startAll();
      for (let turn = 0; turn < 50 && purged.length === 0; turn += 1) await new Promise((resolve) => setImmediate(resolve));
      await manager.stopAll();
      expect(purged).toEqual(['forgotten']);
    });
  });
});
