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
  const INDEX = 'mutation_logs_userId_clientMutationId_key';
  const holdKeysUnique = () => prisma.$runCommandRaw({ createIndexes: 'mutation_logs', indexes: [{ key: { userId: 1, clientMutationId: 1 }, name: INDEX, unique: true }] });
  /** La base, moins l'entrée en communauté tant que `communityDown` est vrai. */
  let communityDown = false;
  const refusingCommunity = () => new Proxy(prisma, {
    get: (target, name) => name !== 'communityMember' ? Reflect.get(target, name) : new Proxy(target.communityMember, {
      get: (members, verb) => communityDown && ['create', 'createMany', 'updateMany'].includes(String(verb))
        ? async () => { throw new Error('base coupée'); }
        : Reflect.get(members, verb),
    }),
  });
  const clubOf = async (createdBy: string) =>
    (await prisma.community.create({ data: { identifier: `mshy_${Math.random()}`, name: 'club', isPrivate: true, createdBy, members: { create: { userId: createdBy, role: 'admin' } } } })).id;
  const membersOf = async (communityId: string) =>
    (await prisma.communityMember.findMany({ where: { communityId, isActive: true }, select: { userId: true } })).map(({ userId }) => userId).sort();
  const together = <T>(count: number, run: () => Promise<T>) => Promise.all(Array.from({ length: count }, run));

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('conversation_creation'));
    people = { ada: await person('ada'), bob: await person('bob'), eve: await person('eve') };
    await holdKeysUnique();
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('mutationLogService', new MutationLogService(prisma as never) as never);
    registerClientMutationIdHook(app);
    registerCreateConversationRoute(app, refusingCommunity() as never, async (request: FastifyRequest) => {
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
    communityDown = false;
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

  it('le processus meurt entre la conversation et sa clé : la reprise retrouve la même', async () => {
    const group = { type: 'group', title: 'Équipe', participantIds: [people.bob] };
    const first = await open(people.ada, group);
    await prisma.mutationLog.updateMany({ data: { resultId: null, createdAt: new Date(Date.now() - 10 * 60_000) } });

    const again = await open(people.ada, group);

    expect(again.statusCode).toBe(201);
    expect(again.json().data.id).toBe(first.json().data.id);
    expect(await prisma.conversation.count()).toBe(1);
  });

  it('même sans l’index unique du journal, dix envois ensemble ne créent qu’une conversation', async () => {
    await prisma.$runCommandRaw({ dropIndexes: 'mutation_logs', index: INDEX });
    try {
      const answers = await together(10, () => open(people.ada, { type: 'group', title: 'Équipe', participantIds: [people.bob] }));

      expect(answers.filter(({ statusCode }) => ![201, 409].includes(statusCode)).map((answer) => answer.body)).toEqual([]);
      expect(await prisma.conversation.count()).toBe(1);
    } finally {
      await prisma.mutationLog.deleteMany({});
      await holdKeysUnique();
    }
  });

  it('l’entrée dans la communauté a échoué : le rejeu la rejoue, et la personne y est', async () => {
    const communityId = await clubOf(people.ada);
    const salon = { type: 'group', title: 'Salon', communityId, participantIds: [people.bob] };
    communityDown = true;
    const first = await open(people.ada, salon);
    communityDown = false;

    const replay = await open(people.ada, salon);

    expect([first.statusCode, replay.statusCode]).toEqual([500, 201]);
    expect(await membersOf(communityId)).toEqual([people.ada, people.bob].sort());
    expect(await prisma.conversation.count()).toBe(1);
  });

  it('le rejeu échoue tant que l’entrée échoue : jamais 201 pour quelqu’un qui n’y est pas', async () => {
    const communityId = await clubOf(people.ada);
    const salon = { type: 'group', title: 'Salon', communityId, participantIds: [people.bob] };
    communityDown = true;

    expect([(await open(people.ada, salon)).statusCode, (await open(people.ada, salon)).statusCode]).toEqual([500, 500]);
  });

  it('un rejeu tardif ne fait pas revenir quelqu’un qui a quitté la communauté, ou en a été retiré, depuis', async () => {
    const communityId = await clubOf(people.ada);
    const salon = { type: 'group', title: 'Salon', communityId, participantIds: [people.bob, people.eve] };
    await open(people.ada, salon);
    await prisma.communityMember.updateMany({ where: { communityId, userId: people.bob }, data: { isActive: false, leftAt: new Date() } });
    await prisma.communityMember.updateMany({ where: { communityId, userId: people.eve }, data: { isActive: false, leftAt: null } });

    expect((await open(people.ada, salon)).statusCode).toBe(201);
    expect(await membersOf(communityId)).toEqual([people.ada]);
  });

  it('qui n’a plus le droit de faire entrer ne fait entrer personne par un rejeu', async () => {
    const communityId = await clubOf(people.eve);
    await prisma.communityMember.create({ data: { communityId, userId: people.ada, role: 'moderator' } });
    const salon = { type: 'group', title: 'Salon', communityId, participantIds: [people.bob] };
    communityDown = true;
    await open(people.ada, salon);
    communityDown = false;
    await prisma.communityMember.updateMany({ where: { communityId, userId: people.ada }, data: { role: 'member' } });

    expect((await open(people.ada, salon)).statusCode).toBe(201);
    expect(await membersOf(communityId)).toEqual([people.ada, people.eve].sort());
  });

  it('sans clé, rien ne change : deux groupes demandés font deux groupes', async () => {
    const group = { type: 'group', title: 'Équipe', participantIds: [people.bob] };

    expect((await together(2, () => open(people.ada, group, null))).map(({ statusCode }) => statusCode)).toEqual([201, 201]);
    expect(await prisma.conversation.count()).toBe(2);
  });
});
