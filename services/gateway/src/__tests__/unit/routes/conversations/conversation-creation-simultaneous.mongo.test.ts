/**
 * #8682 — deux `POST /conversations` SIMULTANÉS portant la même clé, sur un MongoDB réel : seul l'index unique de
 * `mutation_logs` les départage, et aucun double ne le prouve. La vraie route, le vrai journal, la vraie base.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

jest.mock('../../../../services/EncryptionService', () => ({
  getEncryptionService: jest.fn(async () => ({ activationKeyId: async () => 'server-key' })),
}));

import { registerCreateConversationRoute } from '../../../../routes/conversations/core-lifecycle';
import { registerClientMutationIdHook } from '../../../../middleware/clientMutationId';
import { MutationLogService } from '../../../../services/MutationLogService';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';

const CMID = 'cmid_550e8400-e29b-41d4-a716-446655448682';

describeWithMongod('POST /conversations, une clé envoyée plusieurs fois au même instant (#8682)', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;
  let people: { readonly ada: string; readonly bob: string; readonly eve: string };

  const person = async (name: string) =>
    (await prisma.user.create({
      data: { username: name, firstName: 'P', lastName: 'P', displayName: name, email: `${name}@example.test`, password: 'x', referralCode: name },
    })).id;
  const open = (by: string, payload: Record<string, unknown>, key: string | null = CMID) =>
    app.inject({ method: 'POST', url: '/conversations', headers: { 'x-user': by, ...(key ? { 'x-client-mutation-id': key } : {}) }, payload });
  const together = <T>(count: number, run: () => Promise<T>) => Promise.all(Array.from({ length: count }, run));

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('conversation_creation'));
    people = { ada: await person('ada'), bob: await person('bob'), eve: await person('eve') };
    await prisma.$runCommandRaw({
      createIndexes: 'mutation_logs',
      indexes: [{ key: { userId: 1, clientMutationId: 1 }, name: 'mutation_logs_userId_clientMutationId_key', unique: true }],
    });
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('mutationLogService', new MutationLogService(prisma as never) as never);
    registerClientMutationIdHook(app);
    registerCreateConversationRoute(app, prisma as never, async (request: FastifyRequest) => {
      const userId = String(request.headers['x-user']);
      Object.assign(request, { authContext: { type: 'registered', isAuthenticated: true, isAnonymous: false, hasFullAccess: true, userId, registeredUser: { id: userId, role: 'USER' } } });
    });
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  beforeEach(async () => {
    await prisma.participant.deleteMany({});
    await prisma.conversation.deleteMany({});
    await prisma.mutationLog.deleteMany({});
  });

  it.each(['group', 'direct'])('dix envois ensemble (%s) : une création, neuf « en cours », et le rejeu rend la même', async (type) => {
    const payload = { type, participantIds: [people.bob], ...(type === 'group' ? { title: 'Équipe' } : {}) };

    const answers = await together(10, () => open(people.ada, payload));
    const replay = await open(people.ada, payload);

    const created = answers.filter(({ statusCode }) => statusCode === 201);
    const ids = [...created, replay].map((answer) => answer.json().data.id);
    expect(answers.filter(({ statusCode }) => statusCode !== 201).every((answer) => answer.statusCode === 409 && answer.json().code === 'MUTATION_IN_FLIGHT')).toBe(true);
    expect(created.length).toBeGreaterThanOrEqual(1);
    expect(replay.statusCode).toBe(201);
    expect(new Set(ids).size).toBe(1);
    expect(await prisma.conversation.count()).toBe(1);
    expect((await prisma.participant.findMany({ select: { userId: true } })).map(({ userId }) => userId).sort()).toEqual([people.ada, people.bob].sort());
  });

  it('la même clé de deux comptes au même instant ouvre deux conversations', async () => {
    const group = { type: 'group', title: 'Équipe', participantIds: [people.bob] };

    const [ada, eve] = await Promise.all([open(people.ada, group), open(people.eve, group)]);

    expect([ada.statusCode, eve.statusCode]).toEqual([201, 201]);
    expect(eve.json().data.id).not.toBe(ada.json().data.id);
    expect(await prisma.conversation.count()).toBe(2);
  });

  it('le rejeu ne sert ni un membre banni, ni la conversation à qui en a été banni', async () => {
    const group = { type: 'group', title: 'Équipe', participantIds: [people.bob] };
    const ban = (userId: string) => prisma.participant.updateMany({ where: { userId }, data: { bannedAt: new Date() } });
    await open(people.ada, group);

    await ban(people.bob);
    const withoutBob = await open(people.ada, group);
    await ban(people.ada);
    const refused = await open(people.ada, group);

    expect(withoutBob.json().data.participants.map((member: { readonly userId: string }) => member.userId)).toEqual([people.ada]);
    expect([refused.statusCode, refused.json().code]).toEqual([410, 'MUTATION_RESULT_GONE']);
    expect(await prisma.conversation.count()).toBe(1);
  });

  it('sans clé, rien ne change : deux groupes demandés font deux groupes', async () => {
    const group = { type: 'group', title: 'Équipe', participantIds: [people.bob] };

    expect((await together(2, () => open(people.ada, group, null))).map(({ statusCode }) => statusCode)).toEqual([201, 201]);
    expect(await prisma.conversation.count()).toBe(2);
  });
});
