/**
 * LE RECALCUL DES STATISTIQUES LIT PAR PAGES, ET UNE SEULE FOIS (#26457).
 *
 * Une conversation se relisait en une seule requête, contenus et pièces jointes
 * compris, et chaque appel simultané relançait la sienne. Le double ci-dessous
 * évalue le `where`, l'ordre et le `take` reçus : une page mal enchaînée y rend
 * un total faux.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ConversationMessageStatsService } from '../../../services/ConversationMessageStatsService';
import { ORPHANED_SENDER_PRISMA_MESSAGE } from '../../helpers/orphaned-sender-db';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';
import { applyUpdateCommand } from '../../helpers/mongo-update-pipeline';

const CONVERSATION = '6a26ce7a0000000000000001';
const START = Date.parse('2026-12-20T00:00:00.000Z');

const messageId = (n: number): string => `6b26${n.toString(16).padStart(20, '0')}`;
const author = (n: number): string => `6c26${n.toString(16).padStart(20, '0')}`;

type Read = { readonly where: MongoDocument; readonly take?: number };
type Line = MongoDocument & { readonly id: string; readonly createdAt: Date };

const line = (n: number, createdAt = new Date(START + n * 1000)): Line => ({
  id: messageId(n), conversationId: CONVERSATION, deletedAt: null, createdAt, content: 'un mot', senderId: author(900 + (n % 3)),
  originalLanguage: 'fr', messageType: 'text', sender: { userId: author(n % 3) }, attachments: [], userDeletions: [],
});

const lines = (count: number): Line[] => Array.from({ length: count }, (_, n) => line(n));

/** L'ordre des ex aequo est celui de la base : le double le rend à l'envers, pour qu'aucun témoin ne s'y fie. */
const ascending = (a: Line, b: Line): number => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? 1 : -1);

function world(stored: readonly Line[], onRead: (nth: number, add: (row: Line) => void) => void = () => undefined) {
  const messages = [...stored];
  const reads: Read[] = [];
  const rows = new Map<string, Record<string, unknown>>();
  const prisma = {
    conversationMessageStats: {
      findUnique: async () => rows.get(CONVERSATION) ?? null,
      upsert: async ({ create }: { readonly create: Record<string, unknown> }) => {
        rows.set(CONVERSATION, { ...create, updatedAt: new Date() });
        return rows.get(CONVERSATION);
      },
    },
    message: {
      aggregateRaw: async () => [],
      findMany: async (args: Read) => {
        reads.push(args);
        const page = messages.filter((row) => matchesMongoWhere(row, args.where)).sort(ascending).slice(0, args.take ?? messages.length);
        await new Promise((resolve) => setImmediate(resolve));
        onRead(reads.length, (row) => { messages.push(row); });
        return page;
      },
    },
    $runCommandRaw: async (command: unknown) => {
      const { reply, row } = applyUpdateCommand(command, rows.get(CONVERSATION));
      if (row) rows.set(CONVERSATION, row);
      return reply;
    },
  };
  return { prisma: prisma as unknown as PrismaClient, reads, stored: () => rows.get(CONVERSATION) };
}

const freshService = (): ConversationMessageStatsService => {
  (ConversationMessageStatsService as unknown as { instance: ConversationMessageStatsService | null }).instance = null;
  return ConversationMessageStatsService.getInstance();
};

describe('recalcul des statistiques d’une conversation', () => {
  let service: ConversationMessageStatsService;
  beforeEach(() => { service = freshService(); });

  it('lit par pages de 500, et compte chaque message une fois', async () => {
    const { prisma, reads, stored } = world(lines(1200));

    await service.recompute(prisma, CONVERSATION);

    expect(reads.map((read) => read.take)).toEqual([500, 500, 500]);
    expect(stored()).toMatchObject({ totalMessages: 1200, totalWords: 2400, hourlyDistribution: { '0': 1200 }, languageDistribution: { fr: 1200 } });
    expect((stored()?.participantStats as Record<string, { messageCount: number }>)[author(1)].messageCount).toBe(400);
  });

  it('ne saute ni ne répète des messages écrits à la même milliseconde, même s’ils remplissent plus d’une page', async () => {
    const sameInstant = new Date(START + 300_000);
    const { prisma, stored } = world(Array.from({ length: 1700 }, (_, n) => (n >= 300 && n < 1500 ? line(n, sameInstant) : line(n))));

    await service.recompute(prisma, CONVERSATION);

    expect(stored()?.totalMessages).toBe(1700);
  });

  it('une page pleine puis plus rien : la lecture s’arrête', async () => {
    const { prisma, reads, stored } = world(lines(500));

    await service.recompute(prisma, CONVERSATION);

    expect(reads).toHaveLength(2);
    expect(stored()?.totalMessages).toBe(500);
  });

  it('dix lecteurs simultanés partagent une seule lecture, et reçoivent la même réponse', async () => {
    const { prisma, reads } = world(lines(700));

    const served = await Promise.all(Array.from({ length: 10 }, () => service.getStats(prisma, CONVERSATION)));

    expect(reads).toHaveLength(2);
    expect(served.map((stats) => stats.totalMessages)).toEqual(Array.from({ length: 10 }, () => 700));
  });

  it('un message écrit pendant un recalcul, après sa dernière page, est compté', async () => {
    let arrival: Promise<void> | null = null;
    const { prisma, stored } = world(lines(700), (nth, add) => {
      if (nth !== 2) return;
      add(line(5000));
      arrival = service.onNewMessage(prisma, CONVERSATION, author(1), 'un mot', [], 'fr');
    });

    await service.getStats(prisma, CONVERSATION);
    await arrival;

    expect(stored()?.totalMessages).toBe(701);
  });

  it('une rafale pendant un recalcul compte entière, et n’en relance aucun', async () => {
    const burst: Promise<void>[] = [];
    const { prisma, reads, stored } = world(lines(700), (nth, add) => {
      if (nth !== 2) return;
      for (let n = 0; n < 20; n += 1) {
        add(line(5000 + n));
        burst.push(service.onNewMessage(prisma, CONVERSATION, author(1), 'un mot', [], 'fr'));
      }
    });

    await service.getStats(prisma, CONVERSATION);
    await Promise.all(burst);

    expect(reads).toHaveLength(2);
    expect(stored()?.totalMessages).toBe(720);
  });

  it('un message compté par un recalcul de plus d’une minute, que le suivant fait encore attendre, ne compte qu’une fois (#26558)', async () => {
    const clock = { now: START + 3_600_000 };
    const time = jest.spyOn(Date, 'now').mockImplementation(() => clock.now);
    const effects: Promise<void>[] = [];
    const { prisma, reads, stored } = world(lines(700), (nth, add) => {
      if (nth === 1) {
        effects.push(service.onMessageEdited(prisma, CONVERSATION, author(1), 'un mot', 'un mot'));
        add(line(5000, new Date(clock.now)));
        effects.push(service.onNewMessage(prisma, CONVERSATION, author(1), 'un mot', [], 'fr', 'text', messageId(5000)));
      }
      if (nth === 2) clock.now += 61_000;
    });

    try {
      await service.getStats(prisma, CONVERSATION);
      await Promise.all(effects);
      for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    } finally {
      time.mockRestore();
    }

    expect(reads).toHaveLength(4);
    expect(stored()?.totalMessages).toBe(701);
  });

  it('un recalcul qui échoue ne bloque pas le suivant', async () => {
    const { prisma, stored } = world(lines(3), (nth) => {
      if (nth === 1) throw new Error('base injoignable');
    });

    await expect(service.getStats(prisma, CONVERSATION)).rejects.toThrow('base injoignable');
    await service.getStats(prisma, CONVERSATION);

    expect(stored()?.totalMessages).toBe(3);
  });

  it('un expéditeur disparu trouvé en deuxième page fait relire depuis le début, sans compter deux fois', async () => {
    const { prisma, reads, stored } = world(lines(700), (nth) => {
      if (nth === 2) throw new Error(ORPHANED_SENDER_PRISMA_MESSAGE);
    });

    await service.recompute(prisma, CONVERSATION);

    expect(reads).toHaveLength(4);
    expect(stored()?.totalMessages).toBe(700);
  });

  it('la première lecture sert les mêmes types de contenu que les suivantes', async () => {
    const { prisma } = world(lines(4));

    const first = await service.getStats(prisma, CONVERSATION);
    const second = await service.getStats(prisma, CONVERSATION);

    expect(first.contentTypes).toEqual({ text: 4, image: 0, audio: 0, video: 0, file: 0, location: 0 });
    expect(first).toEqual(second);
  });
});
