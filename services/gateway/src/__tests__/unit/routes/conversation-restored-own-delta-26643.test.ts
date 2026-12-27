/**
 * #26643 — restaurer une conversation « pour moi » est un fait PERSONNEL : elle revient au delta de la personne, et le
 * delta de l'autre membre n'en dit rien. Les doubles ÉVALUENT les `where` des deux routes montées.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

const ME = '507f1f77bcf86cd799439000';
const PEER = '507f1f77bcf86cd799439001';
const CONV = '507f1f77bcf86cd799439a01';

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: () => async (req: FastifyRequest) => {
    const userId = String(req.headers['x-as']);
    (req as unknown as { authContext: unknown }).authContext = { userId, type: 'user', hasFullAccess: true, registeredUser: { id: userId, role: 'USER' } };
  },
}));

jest.mock('../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));

import { syncRoutes } from '../../../routes/sync';
import userDeletionsRoutes from '../../../routes/user-deletions';

const LONG_AGO = new Date('2026-12-01T10:00:00.000Z');
const SINCE = '2026-12-20T00:00:00.000Z';

type Clock = { id: string; userId: string; conversationId: string; updatedAt?: Date } & Record<string, unknown>;

/** `firstMessageSentAt` nul : personne d'autre que son créateur ne sait encore que ce fil existe. */
function world(options: { readonly firstMessageSentAt?: Date | null; readonly creator?: string; readonly clocks?: readonly Clock[] } = {}) {
  const { firstMessageSentAt = LONG_AGO, creator = PEER, clocks = [] } = options;
  const conversation: MongoDocument = {
    id: CONV, identifier: 'mee_a', type: 'direct', title: null, description: null, avatar: null, banner: null, communityId: null, isActive: true,
    closedAt: null, deletedAt: null, memberCount: 2, lastMessageAt: LONG_AGO, defaultWriteRole: 'everyone', isAnnouncementChannel: false, slowModeSeconds: 0,
    encryptionMode: 'server', encryptionProtocol: 'aes-256-gcm', encryptionEnabledAt: null, autoTranslateEnabled: false,
    createdAt: LONG_AGO, updatedAt: LONG_AGO, firstMessageSentAt,
    participants: [ME, PEER].map((userId) => ({ id: `p-${userId}`, userId, role: userId === creator ? 'creator' : 'member' })),
  };
  const seat = { deletedForMe: new Date('2026-12-10T10:00:00.000Z') as Date | null, isActive: false };
  const clocksById = new Map(clocks.map((clock) => [clock.id, clock] as const));
  const store = (clock: Clock) => { clocksById.set(clock.id, clock); return clock; };
  const none = { findMany: async () => [], findUnique: async () => null, findFirst: async () => null };

  const prisma = {
    participant: {
      findFirst: async () => ({ id: `p-${ME}`, bannedAt: null, language: 'fr', conversation, ...seat }),
      update: async ({ data }: { data: typeof seat }) => Object.assign(seat, data),
      findMany: async ({ where }: { where: { userId?: string; OR?: unknown } }) => (where.OR || !where.userId ? [] : [{ id: `p-${where.userId}`, conversationId: CONV, role: 'member' }]),
      groupBy: async () => [],
    },
    conversation: {
      findMany: async ({ where }: { where: MongoDocument }) => [conversation].filter((row) => matchesMongoWhere(row, where)),
      findFirst: async ({ where }: { where: MongoDocument }) => [conversation].find((row) => matchesMongoWhere(row, where)) ?? null,
      updateMany: async ({ data }: { data: MongoDocument }) => { Object.assign(conversation, data); return { count: 1 }; },
    },
    ownConversationClock: {
      findMany: async ({ where }: { where: { id: { gte: string; lt: string } } }) => [...clocksById.values()].filter(({ id }) => id >= where.id.gte && id < where.id.lt),
      updateMany: async ({ where, data }: { where: { id: string }; data: Partial<Clock> }) => {
        const known = clocksById.get(where.id);
        if (known) store({ ...known, ...data });
        return { count: known ? 1 : 0 };
      },
      // Comme Prisma : `@updatedAt` ne se pose pas sur une mise à jour VIDE.
      upsert: async ({ where, create, update }: { where: { id: string }; create: Clock; update: Partial<Clock> }) => {
        const known = clocksById.get(where.id);
        return store(known ? { ...known, ...update } : { updatedAt: new Date(), ...create });
      },
    },
    message: none, reaction: none, userMessageDeletion: none, userConversationPreferences: none, conversationShareLink: none, user: none, userEventSeq: none,
  };

  const mount = async () => {
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('redis', null as never);
    await app.register(syncRoutes);
    await app.register(userDeletionsRoutes);
    return app;
  };
  const inject = async (as: string, method: 'GET' | 'POST', url: string) => {
    const app = await mount();
    const res = await app.inject({ method, url, headers: { 'x-as': as } });
    await app.close();
    expect(res.statusCode).toBe(200);
    return res.json();
  };
  const delta = async (as: string): Promise<string[]> => {
    const { added, modified } = (await inject(as, 'GET', `/sync?since=${SINCE}&collections=conversations`)).data.collections.conversations;
    return [...added, ...modified].map(({ id }: { id: string }) => id);
  };
  return { conversation, delta, restore: () => inject(ME, 'POST', `/api/conversations/${CONV}/restore-for-me`) };
}

describe('#26643 — la conversation restaurée ne revient que chez la personne qui la restaure', () => {
  it('est au delta de la personne, jamais à celui de l’autre membre, et la ligne partagée ne bouge pas', async () => {
    const { conversation, delta, restore } = world();
    expect(await delta(ME)).toEqual([]);

    await restore();

    expect(await delta(ME)).toEqual([CONV]);
    expect(await delta(PEER)).toEqual([]);
    expect(conversation.updatedAt).toEqual(LONG_AGO);
  });

  it('avance l’horloge que la personne tenait déjà, silencieuse pour l’autre comprise', async () => {
    const { delta, restore } = world({ firstMessageSentAt: null, clocks: [{ id: `${ME}:${CONV}`, userId: ME, conversationId: CONV, lineAt: LONG_AGO, activityAt: null, reactionAt: null, reactionId: null, updatedAt: LONG_AGO }] });
    expect(await delta(ME)).toEqual([]);

    await restore();

    expect(await delta(ME)).toEqual([CONV]);
  });

  it('ne révèle pas une conversation silencieuse qu’un autre a créée', async () => {
    const { delta, restore } = world({ firstMessageSentAt: null });
    await restore();
    expect(await delta(ME)).toEqual([]);
  });

  it('rend au créateur sa propre conversation silencieuse', async () => {
    const { delta, restore } = world({ firstMessageSentAt: null, creator: ME });
    await restore();
    expect(await delta(ME)).toEqual([CONV]);
  });
});
