/**
 * `GET /users/me/stats` sert les trois comptes de « Mes contenus » (#19398,
 * #19470) sous les clés que l'iOS lit déjà (`UserStats.starredMessagesCount`,
 * `bookmarksCount`, `packsCount`, `ProfileSavedContentRows`). Les comptes
 * viennent des MÊMES lecteurs que `GET /users/me/contents/summary` ; une
 * lecture qui échoue ne casse pas les statistiques et n'invente aucun zéro :
 * les trois clés sont absentes, la rangée garde son chevron.
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

jest.mock('../../../utils/logger', () => ({ logError: jest.fn(), logInfo: jest.fn() }));
jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { userStatsRoutes } from '../../../routes/user-stats';
import type { ContentsSummaryReaders } from '../../../routes/me/contents-summary';

const USER_ID = '507f1f77bcf86cd799439011';

function statsPrisma(): PrismaClient {
  return {
    message: { count: jest.fn(async () => 0), groupBy: jest.fn(async () => []), findMany: jest.fn(async () => []) },
    participant: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
    friendRequest: { count: jest.fn(async () => 0) },
    user: withBlockRawRead({ findUnique: jest.fn(async () => ({ createdAt: new Date() })), findMany: jest.fn(async () => []) }),
    post: { count: jest.fn(async () => 0) },
  } as unknown as PrismaClient;
}

const readers = (overrides: Partial<ContentsSummaryReaders> = {}): ContentsSummaryReaders => ({
  starredMessages: async () => 48,
  bookmarkedPosts: async () => 112,
  ownedPacks: async () => 6,
  ...overrides,
});

async function build(contents: ContentsSummaryReaders): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('prisma', statsPrisma());
  app.decorate('authenticate', async (req: FastifyRequest, _reply: FastifyReply) => {
    (req as unknown as Record<string, unknown>).user = { userId: USER_ID };
  });
  await app.register(userStatsRoutes, { contents });
  await app.ready();
  return app;
}

describe('GET /users/me/stats — « Mes contenus »', () => {
  it('sert les trois comptes sous les clés que le client lit', async () => {
    const seen: string[] = [];
    const app = await build(readers({ starredMessages: async (userId) => { seen.push(userId); return 48; } }));
    const res = await app.inject({ method: 'GET', url: '/users/me/stats' });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ starredMessagesCount: 48, bookmarksCount: 112, packsCount: 6 });
    expect(seen).toEqual([USER_ID]);
  });

  it("une lecture qui échoue garde les statistiques et n'invente aucun compte", async () => {
    const app = await build(readers({ bookmarkedPosts: async () => { throw new Error('boom'); } }));
    const res = await app.inject({ method: 'GET', url: '/users/me/stats' });
    await app.close();

    expect(res.statusCode).toBe(200);
    const data = res.json().data as Record<string, unknown>;
    expect(data.totalMessages).toBe(0);
    expect(data).not.toHaveProperty('starredMessagesCount');
    expect(data).not.toHaveProperty('bookmarksCount');
    expect(data).not.toHaveProperty('packsCount');
  });
});
