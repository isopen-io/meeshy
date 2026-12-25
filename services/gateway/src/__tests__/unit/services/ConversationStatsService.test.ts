/**
 * Les statistiques servies à l'ouverture d'une conversation (`conversation:stats`).
 *
 * Le monde est tenu par des lignes telles que MongoDB les garde, et c'est la réponse qui est jugée, jamais l'ordre des
 * lectures.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';
import type { ConversationStatsService as Service } from '../../../services/ConversationStatsService';

const GROUP = 'groupe';
const HOUR = 60 * 60 * 1000;

type Tables = { conversation: MongoDocument[]; message: MongoDocument[]; participant: MongoDocument[]; user: MongoDocument[] };

const account = (id: string, systemLanguage = 'fr', fields: MongoDocument = {}): MongoDocument => ({
  id, username: id, firstName: id.toUpperCase(), lastName: 'Test', avatar: null, displayName: null, systemLanguage, isActive: true, ...fields,
});
const member = (userId: string | null, fields: MongoDocument = {}): MongoDocument => ({ conversationId: GROUP, userId, isActive: true, ...fields });
const message = (originalLanguage: string, fields: MongoDocument = {}): MongoDocument => ({ conversationId: GROUP, originalLanguage, deletedAt: null, ...fields });

const world = (tables: Partial<Tables> = {}, down: ReadonlyArray<keyof Tables> = []) => {
  const rows: Tables = { conversation: [{ id: GROUP, identifier: 'mshy_groupe' }], message: [], participant: [], user: [], ...tables };
  const asked: Array<{ table: keyof Tables; where: MongoDocument }> = [];
  const read = async (table: keyof Tables, where: MongoDocument): Promise<MongoDocument[]> => {
    asked.push({ table, where });
    if (down.includes(table)) throw new Error('base indisponible');
    return rows[table].filter((row) => matchesMongoWhere(row, where));
  };
  const prisma = {
    conversation: { findFirst: async ({ where }: { where: MongoDocument }) => (await read('conversation', where))[0] ?? null },
    message: {
      groupBy: async ({ where }: { where: MongoDocument }) => {
        const found = await read('message', where);
        return [...new Set(found.map((row) => row.originalLanguage))].map((originalLanguage) => ({
          originalLanguage, _count: { _all: found.filter((row) => row.originalLanguage === originalLanguage).length },
        }));
      },
    },
    participant: {
      findMany: async ({ where }: { where: MongoDocument }) =>
        (await read('participant', where)).map((row) => ({ ...row, user: rows.user.find(({ id }) => id === row.userId) ?? null })),
    },
    user: { findMany: async ({ where }: { where: MongoDocument }) => read('user', where) },
  } as unknown as PrismaClient;
  return { prisma, rows, asked };
};

describe('ConversationStatsService', () => {
  let service: Service;

  beforeEach(async () => {
    jest.resetModules();
    jest.useFakeTimers();
    service = (await import('../../../services/ConversationStatsService')).conversationStatsService;
  });
  afterEach(() => { jest.useRealTimers(); });

  const statsOf = (prisma: PrismaClient, connected: string[] = [], conversationId = GROUP) =>
    service.getOrCompute(prisma, conversationId, () => connected);

  describe('les comptes', () => {
    it('compte les messages et les membres par langue, sans les messages supprimés ni les membres partis ou bannis', async () => {
      const { prisma } = world({
        message: [message('fr'), message('fr'), message('en'), message('en', { deletedAt: new Date(1) }), message('de', { conversationId: 'autre' })],
        participant: [member('awa'), member('ben'), member('parti', { isActive: false }), member('banni', { bannedAt: new Date(1) })],
        user: [account('awa', 'fr'), account('ben', 'en'), account('parti'), account('banni')],
      });

      expect(await statsOf(prisma)).toEqual({
        messagesPerLanguage: { fr: 2, en: 1 }, participantCount: 2, participantsPerLanguage: { fr: 1, en: 1 }, onlineUsers: [], updatedAt: expect.any(Date),
      });
    });

    it('réunit les variantes d’une même langue', async () => {
      const { prisma } = world({
        message: [message('en'), message('en-US'), message('EN'), message('pt-BR')],
        participant: [member('awa'), member('ben')],
        user: [account('awa', 'fr_FR'), account('ben', 'FR')],
      });

      const stats = await statsOf(prisma);

      expect(stats.messagesPerLanguage).toEqual({ en: 3, pt: 1 });
      expect(stats.participantsPerLanguage).toEqual({ fr: 2 });
    });

    it('un membre sans compte compte parmi les membres, sans langue', async () => {
      const { prisma } = world({ participant: [member('awa'), member(null)], user: [account('awa')] });

      expect(await statsOf(prisma)).toMatchObject({ participantCount: 2, participantsPerLanguage: { fr: 1 } });
    });

    it('dans la conversation globale, les membres sont tous les comptes actifs', async () => {
      const { prisma } = world({
        conversation: [{ id: 'globale', identifier: 'meeshy' }],
        message: [message('fr', { conversationId: 'globale' })],
        user: [account('awa', 'fr'), account('ben', 'en-US'), account('dormant', 'de', { isActive: false })],
      });

      expect(await statsOf(prisma, ['awa'], 'meeshy')).toMatchObject({
        messagesPerLanguage: { fr: 1 }, participantCount: 2, participantsPerLanguage: { fr: 1, en: 1 }, onlineUsers: [{ id: 'awa' }],
      });
    });

    it.each([GROUP, 'meeshy'])('une conversation introuvable (%s) rend des statistiques vides', async (id) => {
      const { prisma } = world({ conversation: [], user: [account('awa')] });

      expect(await statsOf(prisma, ['awa'], id)).toEqual({
        messagesPerLanguage: {}, participantCount: 0, participantsPerLanguage: {}, onlineUsers: [], updatedAt: expect.any(Date),
      });
    });

    it('une lecture en panne laisse servir les autres', async () => {
      const tables = { message: [message('fr')], participant: [member('awa')], user: [account('awa')] };

      expect(await statsOf(world(tables, ['message']).prisma)).toMatchObject({ messagesPerLanguage: {}, participantCount: 1 });
      jest.advanceTimersByTime(HOUR);
      expect(await statsOf(world(tables, ['participant']).prisma, ['awa'])).toMatchObject({ messagesPerLanguage: { fr: 1 }, participantCount: 0, onlineUsers: [] });
      jest.advanceTimersByTime(HOUR);
      expect((await statsOf(world(tables, ['user']).prisma, ['awa'])).onlineUsers).toEqual([]);
    });
  });

  describe('leur durée', () => {
    it('les comptes se gardent une heure, puis se relisent', async () => {
      const { prisma, rows } = world({ message: [message('fr')] });
      await statsOf(prisma);
      rows.message.push(message('fr'));

      jest.advanceTimersByTime(HOUR - 1);
      expect((await statsOf(prisma)).messagesPerLanguage).toEqual({ fr: 1 });
      jest.advanceTimersByTime(1);
      expect((await statsOf(prisma)).messagesPerLanguage).toEqual({ fr: 2 });
    });

    it('la mémoire des conversations périmées est rendue', async () => {
      const { prisma } = world();
      const kept = (service as unknown as { cache: Map<string, unknown> }).cache;
      await statsOf(prisma);

      jest.advanceTimersByTime(HOUR - 1);
      expect(kept.size).toBe(1);
      jest.advanceTimersByTime(HOUR / 4);
      expect(kept.size).toBe(0);
    });
  });

  describe('qui est en ligne', () => {
    const tables = {
      participant: [member('awa'), member('ben'), member('banni', { bannedAt: new Date(1) }), member(null)],
      user: [account('awa', 'fr', { avatar: 'a.png', displayName: 'Awa' }), account('ben'), account('banni'), account('ailleurs')],
    };

    it('nomme les membres connectés, jamais un connecté d’une autre conversation ni un banni', async () => {
      expect((await statsOf(world(tables).prisma, ['awa', 'banni', 'ailleurs'])).onlineUsers).toEqual([
        { id: 'awa', username: 'awa', firstName: 'AWA', lastName: 'Test', avatar: 'a.png', systemLanguage: 'fr', displayName: 'Awa' },
      ]);
    });

    it('se relit à chaque ouverture, même quand les comptes sont gardés', async () => {
      const { prisma } = world(tables);

      expect((await statsOf(prisma, ['awa'])).onlineUsers.map(({ id }) => id)).toEqual(['awa']);
      expect((await statsOf(prisma, ['ben'])).onlineUsers.map(({ id }) => id)).toEqual(['ben']);
      expect((await statsOf(prisma, [])).onlineUsers).toEqual([]);
    });

    it('n’interroge jamais la base avec tous les connectés de la passerelle (#26466)', async () => {
      const { prisma, asked } = world(tables);
      const everyone = Array.from({ length: 5000 }, (_, n) => `connecte-${n}`);

      await statsOf(prisma, [...everyone, 'awa']);

      expect(JSON.stringify(asked)).not.toContain('connecte-');
    });
  });
});
