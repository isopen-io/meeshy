/**
 * #26042 — `GET /sync?collections=conversations` : une conversation silencieuse n'existe que chez qui l'a créée, et une
 * ligne née masquée ne donne pas son rang. Les doubles ÉVALUENT les `where` de la route montée.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';
import { BORN_MASKED_AT } from '../../../socketio/maskedReaders';
import { findManyIn, matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

const USER_ID = '507f1f77bcf86cd799439000';
const PEER_ID = '507f1f77bcf86cd799439001';
const SILENT = '507f1f77bcf86cd799439a01';
const MINE = '507f1f77bcf86cd799439a02';
const TOUCHED = '507f1f77bcf86cd799439a03';

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => async (req: FastifyRequest) => {
    (req as unknown as { authContext: unknown }).authContext = { userId: USER_ID, type: 'user', registeredUser: { role: 'USER' } };
  },
}));

jest.mock('../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));

import { syncRoutes } from '../../../routes/sync';

const AT = (h: number) => new Date(Date.UTC(2026, 11, 2, h));
const row = (id: string, creator: string, firstMessageSentAt: Date | null): MongoDocument => ({
  id, identifier: `mee_${id}`, type: 'direct', title: null, description: null, avatar: null, banner: null, communityId: null, isActive: true,
  closedAt: null, memberCount: 2, lastMessageAt: AT(10), defaultWriteRole: 'everyone', isAnnouncementChannel: false, slowModeSeconds: 0,
  encryptionMode: 'server', encryptionProtocol: 'aes-256-gcm', autoTranslateEnabled: false, createdAt: AT(1), updatedAt: AT(10), firstMessageSentAt,
  participants: [{ id: `p1-${id}`, userId: creator, role: 'creator' }, { id: `p2-${id}`, userId: creator === USER_ID ? PEER_ID : USER_ID, role: 'member' }],
});
const ROWS = [row(SILENT, PEER_ID, null), row(MINE, USER_ID, null), row(TOUCHED, PEER_ID, AT(2))];

const none = { findMany: async () => [] };
const prisma = {
  participant: { findMany: async (args: { where?: { OR?: unknown } }) => (args.where?.OR ? [] : ROWS.map(({ id }) => ({ id: `me-${String(id)}`, conversationId: id }))) },
  conversation: { findMany: async (args: { where: MongoDocument }) => ROWS.filter((r) => matchesMongoWhere(r, args.where)) },
  userMessageDeletion: findManyIn([{ userId: USER_ID, messageId: 'phantom', deletedAt: BORN_MASKED_AT, message: { conversationId: TOUCHED } }]),
  message: { ...none, findFirst: async () => ({ createdAt: AT(5) }) },
  reaction: none, userConversationPreferences: none, conversationShareLink: none, user: none,
  userEventSeq: { findUnique: async () => null },
};

const sync = async () => {
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma as never);
  app.decorate('redis', null as never);
  await app.register(syncRoutes);
  const res = await app.inject({ method: 'GET', url: '/sync?since=2026-12-01T00:00:00.000Z&collections=conversations' });
  await app.close();
  expect(res.statusCode).toBe(200);
  return res.json().data.collections.conversations.added as { id: string; lastMessageAt: string }[];
};

describe('GET /sync (conversations) et la ligne née masquée', () => {
  it('ne sert pas la conversation silencieuse d’un autre, sert la mienne', async () => {
    expect((await sync()).map(({ id }) => id)).toEqual([MINE, TOUCHED]);
  });

  it('sert le rang du dernier message que JE vois', async () => {
    const served = await sync();
    expect(served.find(({ id }) => id === TOUCHED)?.lastMessageAt).toBe(AT(5).toISOString());
    expect(served.find(({ id }) => id === MINE)?.lastMessageAt).toBe(AT(10).toISOString());
  });
});
