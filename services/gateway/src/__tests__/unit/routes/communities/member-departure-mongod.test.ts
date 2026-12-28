/**
 * Retirer un membre ou partir éteint TOUTES ses appartenances actives, sur un MongoDB RÉEL : deux adhésions
 * simultanées ont pu en laisser deux, et l'accès se décide sur l'existence d'UNE ligne active.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { registerMemberRoutes } from '../../../../routes/communities/members';
import { registerMembershipRoutes } from '../../../../routes/communities/membership';

jest.setTimeout(120_000);

const ADMIN = 'a1'.repeat(12);
const LEAVER = 'b1'.repeat(12);
const STAYER = 'b2'.repeat(12);
const COMMUNITY = 'c1'.repeat(12);
const ELSEWHERE = 'c2'.repeat(12);

describeWithMongod('le départ d’un membre entré deux fois, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('community_departure'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('authenticate', async (request: FastifyRequest) => {
      const id = String(request.headers['x-account']);
      Object.assign(request, { authContext: { type: 'user', isAuthenticated: true, isAnonymous: false, userId: id, registeredUser: { id, role: 'USER' } } });
    });
    await registerMemberRoutes(app);
    await registerMembershipRoutes(app);
    await app.ready();
    const account = (id: string, username: string) => ({ id, username, email: `${username}@example.com`, password: 'x', firstName: 'A', lastName: 'B' });
    await prisma.user.createMany({ data: [account(ADMIN, 'intendante'), account(LEAVER, 'partante'), account(STAYER, 'restante')] });
    await prisma.community.createMany({
      data: [
        { id: COMMUNITY, identifier: 'club', name: 'Club', isPrivate: true, createdBy: ADMIN },
        { id: ELSEWHERE, identifier: 'autre', name: 'Autre', isPrivate: true, createdBy: ADMIN },
      ],
    });
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  beforeEach(async () => {
    await prisma.communityMember.deleteMany({});
    await prisma.communityMember.createMany({
      data: [
        { communityId: COMMUNITY, userId: ADMIN, role: 'admin' },
        { communityId: COMMUNITY, userId: LEAVER },
        { communityId: COMMUNITY, userId: LEAVER },
        { communityId: COMMUNITY, userId: STAYER },
        { communityId: ELSEWHERE, userId: LEAVER },
      ],
    });
  });

  const activeRows = (userId: string, communityId = COMMUNITY) => prisma.communityMember.count({ where: { communityId, userId, isActive: true } });
  const membersReadBy = async (account: string) =>
    (await app.inject({ method: 'GET', url: `/communities/${COMMUNITY}/members`, headers: { 'x-account': account } })).statusCode;

  it.each([
    ['retiré par un administrateur', { method: 'DELETE', url: `/communities/${COMMUNITY}/members/${LEAVER}`, headers: { 'x-account': ADMIN } }],
    ['qui part de lui-même', { method: 'POST', url: `/communities/${COMMUNITY}/leave`, headers: { 'x-account': LEAVER } }],
  ] as const)('un membre %s ne garde aucune appartenance active et ne lit plus la communauté', async (_name, departure) => {
    expect(await membersReadBy(LEAVER)).toBe(200);

    expect((await app.inject(departure)).statusCode).toBe(200);

    expect(await activeRows(LEAVER)).toBe(0);
    expect(await prisma.communityMember.count({ where: { communityId: COMMUNITY, userId: LEAVER, leftAt: { not: null } } })).toBe(2);
    expect(await membersReadBy(LEAVER)).not.toBe(200);
    expect([await activeRows(ADMIN), await activeRows(STAYER), await activeRows(LEAVER, ELSEWHERE)]).toEqual([1, 1, 1]);
  });

  it('un second départ répond comme un départ sans appartenance, et ne redate rien', async () => {
    const removal = { method: 'DELETE', url: `/communities/${COMMUNITY}/members/${LEAVER}`, headers: { 'x-account': ADMIN } } as const;
    const leave = { method: 'POST', url: `/communities/${COMMUNITY}/leave`, headers: { 'x-account': LEAVER } } as const;
    await app.inject(removal);
    const dates = () => prisma.communityMember.findMany({ where: { communityId: COMMUNITY, userId: LEAVER }, select: { leftAt: true }, orderBy: { id: 'asc' } });
    const before = await dates();

    const [again, gone] = [await app.inject(removal), await app.inject(leave)];

    expect([again.statusCode, again.json().error]).toEqual([404, 'Member not found in this community']);
    expect([gone.statusCode, gone.json().error]).toEqual([404, 'Community not found']);
    expect(await dates()).toEqual(before);
  });
});
