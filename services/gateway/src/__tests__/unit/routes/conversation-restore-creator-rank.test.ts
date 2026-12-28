/**
 * Le créateur qui supprime la conversation « pour lui » passe la main : revenir ne lui
 * rend pas son rang à côté de son successeur. Les deux gestes par leurs routes, sur un
 * MongoDB réel.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

jest.mock('../../../middleware/auth', () => ({
  ...jest.requireActual<typeof import('../../../middleware/auth')>('../../../middleware/auth'),
  createUnifiedAuthMiddleware: () => async (request: FastifyRequest) => {
    const userId = String(request.headers['x-user']);
    Object.assign(request, { authContext: { type: 'registered', isAuthenticated: true, isAnonymous: false, hasFullAccess: true, userId } });
  },
}));

import userDeletionsRoutes from '../../../routes/user-deletions';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';

describeWithMongod('le rang d’un créateur qui part puis revient', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('creator_rank'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('socketIOHandler', { getManager: () => null } as never);
    await app.register(userDeletionsRoutes);
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const member = async (conversationId: string, name: string, line: { readonly role: string; readonly deletedForMe?: Date; readonly joinedAt: Date }) => {
    const user = await prisma.user.create({
      data: { username: name, firstName: 'P', lastName: 'P', email: `${name}@example.test`, password: 'x', referralCode: name },
    });
    await prisma.participant.create({
      data: {
        conversationId, userId: user.id, type: 'user', displayName: name, isActive: !line.deletedForMe, permissions: {}, bannedAt: null,
        role: line.role, joinedAt: line.joinedAt, deletedForMe: line.deletedForMe ?? null,
      },
    });
    return user.id;
  };

  const group = async (slug: string) => (await prisma.conversation.create({ data: { identifier: slug, type: 'group' } })).id;

  const gesture = async (method: 'DELETE' | 'POST', conversationId: string, verb: string, userId: string) => {
    const response = await app.inject({ method, url: `/api/conversations/${conversationId}/${verb}`, headers: { 'x-user': userId } });
    return response.statusCode;
  };
  const leave = (conversationId: string, userId: string) => gesture('DELETE', conversationId, 'delete-for-me', userId);
  const restore = (conversationId: string, userId: string) => gesture('POST', conversationId, 'restore-for-me', userId);

  const ranks = async (conversationId: string) => {
    const rows = await prisma.participant.findMany({ where: { conversationId, isActive: true }, select: { displayName: true, role: true } });
    return Object.fromEntries(rows.map(({ displayName, role }) => [displayName, role]));
  };

  const [january, february, march] = [1, 2, 3].map((month) => new Date(Date.UTC(2026, month, 1)));

  it('le créateur revient simple membre, et son successeur garde la conversation', async () => {
    const conversationId = await group('cession');
    const ana = await member(conversationId, 'ana', { role: 'creator', joinedAt: january });
    await member(conversationId, 'ben', { role: 'member', joinedAt: february });
    await member(conversationId, 'cleo', { role: 'member', joinedAt: march });

    expect(await leave(conversationId, ana)).toBe(200);
    expect(await ranks(conversationId)).toEqual({ ben: 'creator', cleo: 'member' });

    expect(await restore(conversationId, ana)).toBe(200);
    expect(await ranks(conversationId)).toEqual({ ana: 'member', ben: 'creator', cleo: 'member' });
  });

  it.each(['creator', 'CREATOR'])('une ligne partie avant cette règle, encore « %s », se rattrape au retour', async (role) => {
    const slug = `avant-${role}`;
    const conversationId = await group(slug);
    const ana = await member(conversationId, `${slug}-a`, { role, joinedAt: january, deletedForMe: march });
    await member(conversationId, `${slug}-b`, { role, joinedAt: february });

    expect(await restore(conversationId, ana)).toBe(200);
    expect(await ranks(conversationId)).toEqual({ [`${slug}-a`]: 'member', [`${slug}-b`]: role });
  });

  it('sans autre créateur en place, le créateur retrouve son rang', async () => {
    const conversationId = await group('seul');
    const ana = await member(conversationId, 'seul-a', { role: 'creator', joinedAt: january, deletedForMe: march });
    await member(conversationId, 'seul-b', { role: 'admin', joinedAt: february });

    expect(await restore(conversationId, ana)).toBe(200);
    expect(await ranks(conversationId)).toEqual({ 'seul-a': 'creator', 'seul-b': 'admin' });
  });

  it('un administrateur qui part et revient garde son rang', async () => {
    const conversationId = await group('admin');
    await member(conversationId, 'admin-a', { role: 'creator', joinedAt: january });
    const ben = await member(conversationId, 'admin-b', { role: 'admin', joinedAt: february });

    expect(await leave(conversationId, ben)).toBe(200);
    expect(await restore(conversationId, ben)).toBe(200);
    expect(await ranks(conversationId)).toEqual({ 'admin-a': 'creator', 'admin-b': 'admin' });
  });
});
