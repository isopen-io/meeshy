/**
 * LA MÉMOIRE DES STATISTIQUES EST BORNÉE (#26457).
 *
 * Une ligne porte la carte de tous les auteurs d'une conversation : gardée pour
 * chaque conversation jamais consultée depuis, elle ne quittait plus le processus.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ConversationMessageStatsService } from '../../../services/ConversationMessageStatsService';

const FLOOR = new Date('2026-12-01T00:00:00.000Z');
const nth = (n: number): string => n.toString(16).padStart(24, '0');

const world = () => {
  const reads = new Map<string, number>();
  const read = (conversationId: string): void => { reads.set(conversationId, (reads.get(conversationId) ?? 0) + 1); };
  const prisma = {
    conversationMessageStats: {
      findUnique: async ({ where }: { readonly where: { readonly conversationId: string } }) => {
        read(where.conversationId);
        return { conversationId: where.conversationId, totalMessages: 1, participantStats: {}, dailyActivity: {}, hourlyDistribution: {}, languageDistribution: {} };
      },
    },
    message: { findMany: async ({ where }: { readonly where: { readonly conversationId: string } }) => { read(where.conversationId); return []; } },
  };
  (ConversationMessageStatsService as unknown as { instance: ConversationMessageStatsService | null }).instance = null;
  return { service: ConversationMessageStatsService.getInstance(), prisma: prisma as unknown as PrismaClient, reads };
};

describe.each([
  ['d’une conversation', (service: ConversationMessageStatsService, prisma: PrismaClient, id: string) => service.getStats(prisma, id)],
  ['d’un lecteur à plancher', (service: ConversationMessageStatsService, prisma: PrismaClient, id: string) => service.getStatsUnderFloor(prisma, id, FLOOR)],
])('les statistiques gardées en mémoire, %s', (_label, ask) => {
  it('au-delà de mille conversations, la plus ancienne se relit et les récentes restent', async () => {
    const { service, prisma, reads } = world();
    for (let n = 0; n <= 1000; n += 1) await ask(service, prisma, nth(n));

    await ask(service, prisma, nth(1000));
    await ask(service, prisma, nth(1));
    await ask(service, prisma, nth(0));

    expect([reads.get(nth(1000)), reads.get(nth(1)), reads.get(nth(0))]).toEqual([1, 1, 2]);
  });
});
