/**
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ActStreakRecorder } from '../ActStreakRecorder';

type ActRow = { currentDays: number; longestDays: number; lastDay: string };

const storeWith = (row: ActRow) => {
  const state = { row };
  const prisma = {
    engagementActStreak: {
      findUnique: jest.fn(async () => ({ ...state.row })),
      updateMany: jest.fn(async (args: { data: ActRow }) => {
        state.row = { ...args.data };
        return { count: 1 };
      }),
    },
  } as unknown as Pick<PrismaClient, 'engagementActStreak'>;
  return { prisma, state };
};

describe('ActStreakRecorder traverse la coupure du 22 au 30 novembre (#21187)', () => {
  it('une série d’acte de 76 jours au 22 reprend le 30 à 77 dans le fuseau du compte', async () => {
    const { prisma, state } = storeWith({ currentDays: 76, longestDays: 76, lastDay: '2026-11-22' });

    const advance = await new ActStreakRecorder(prisma).advance('u1', 'conversation', '2026-11-30', 'Asia/Tokyo');

    expect(advance).toEqual({ previousDays: 76, currentDays: 77 });
    expect(state.row).toEqual({ currentDays: 77, longestDays: 77, lastDay: '2026-11-30' });
  });

  it('à Tokyo le 22 n’est pas neutre : arrêtée le 21, la série repart à 1', async () => {
    const { prisma } = storeWith({ currentDays: 76, longestDays: 76, lastDay: '2026-11-21' });

    expect(await new ActStreakRecorder(prisma).advance('u1', 'post', '2026-11-30', 'Asia/Tokyo')).toEqual({ previousDays: 0, currentDays: 1 });
  });
});
