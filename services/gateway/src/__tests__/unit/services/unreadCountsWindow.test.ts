/**
 * #26466 — à chaque envoi, les pastilles d'un groupe se comptent sur une fenêtre bornée.
 *
 * Un seul membre jamais venu faisait relire tout l'historique : 19 913 messages par envoi dans un groupe de 200
 * (445 ms, dont 265 ms de processeur). Au-delà de la fenêtre, le compte du retardataire ne se prouve plus : il se tait,
 * comme tout compte non prouvé, et sa pastille « 99+ » reste celle que la liste lui a servie.
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';
import { measureUnreadCounts, UNREAD_WINDOW_ROWS } from '../../../services/unreadCountsCore';

const CONVERSATION = 'c1';
const START = Date.parse('2026-01-01T00:00:00Z');
const at = (n: number) => new Date(START + n * 1000);

const messages = (total: number): MongoDocument[] =>
  Array.from({ length: total }, (_, n) => ({
    id: `m${n}`, conversationId: CONVERSATION, deletedAt: null, senderId: 'auteur', createdAt: at(n), messageSource: 'user', messageType: 'text', expiresAt: null,
  }));

type Lecture = { where: MongoDocument; orderBy: { createdAt: 'asc' | 'desc' }; take?: number };

const base = (rows: MongoDocument[]) => {
  const rendues: number[] = [];
  const findMany = async ({ where, orderBy, take }: Lecture) => {
    const sens = orderBy.createdAt === 'asc' ? 1 : -1;
    const lues = rows
      .filter((row) => matchesMongoWhere(row, where))
      .sort((a, b) => sens * ((a.createdAt as Date).getTime() - (b.createdAt as Date).getTime()))
      .slice(0, take);
    rendues.push(lues.length);
    return lues;
  };
  return { prisma: { message: { findMany } } as unknown as PrismaClient, rendues };
};

const plancher = (id: string, floor: Date | null, masques?: string[]) => ({
  id, floorMs: floor?.getTime() ?? null, hiddenMessageIds: masques ? new Set(masques) : null,
});

describe('les pastilles d’un groupe ancien', () => {
  const TOTAL = UNREAD_WINDOW_ROWS + 500;

  it('ne relit pas tout l’historique parce qu’un membre n’est jamais venu', async () => {
    const { prisma, rendues } = base(messages(TOTAL));

    await measureUnreadCounts(prisma, CONVERSATION, [plancher('dormant', null), plancher('present', at(TOTAL - 4))]);

    expect(rendues).toEqual([UNREAD_WINDOW_ROWS]);
  });

  it('compte juste le membre à jour, et tait celui que la fenêtre ne couvre pas', async () => {
    const { prisma } = base(messages(TOTAL));

    const measured = await measureUnreadCounts(prisma, CONVERSATION, [
      plancher('dormant', null),
      plancher('absent', at(10)),
      plancher('present', at(TOTAL - 4)),
      plancher('masque', at(TOTAL - 4), [`m${TOTAL - 1}`]),
    ]);

    expect(measured.counts.get('present')).toBe(3);
    expect(measured.counts.get('masque')).toBe(2);
    expect([...measured.unproven].sort()).toEqual(['absent', 'dormant']);
    expect([...measured.beyondWindow!].sort()).toEqual(['absent', 'dormant']);
    expect(measured.counts.get('dormant')).toBeGreaterThan(99);
  });

  it('le membre dont le plancher est le plus ancien message de la fenêtre est compté juste', async () => {
    const { prisma } = base(messages(TOTAL));

    const measured = await measureUnreadCounts(prisma, CONVERSATION, [plancher('dormant', null), plancher('bord', at(TOTAL - UNREAD_WINDOW_ROWS))]);

    expect(measured.unproven.has('bord')).toBe(false);
    expect(measured.counts.get('bord')).toBe(UNREAD_WINDOW_ROWS - 1);
  });

  it('un groupe que la fenêtre couvre en entier se compte comme avant', async () => {
    const { prisma } = base(messages(40));

    const measured = await measureUnreadCounts(prisma, CONVERSATION, [plancher('dormant', null), plancher('present', at(36))]);

    expect(measured.complete).toBe(true);
    expect(measured.counts).toEqual(new Map([['dormant', 40], ['present', 3]]));
  });

  it('un lecteur seul qui a masqué des messages garde un compte exact, si loin qu’il soit', async () => {
    const { prisma } = base(messages(TOTAL));

    const measured = await measureUnreadCounts(prisma, CONVERSATION, [plancher('seul', null, ['m0', 'm1'])]);

    expect(measured.complete).toBe(true);
    expect(measured.counts.get('seul')).toBe(TOTAL - 2);
  });
});
