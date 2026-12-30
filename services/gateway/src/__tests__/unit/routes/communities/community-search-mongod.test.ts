/**
 * `GET /communities/search` sur un MongoDB RÉEL : ce qu'elle trouve et ce qu'elle montre, et ce qu'elle lit
 * pour le faire — les adhésions des communautés qu'elle ne sert pas ne se parcourent pas.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { registerSearchRoutes } from '../../../../routes/communities/search';

jest.setTimeout(120_000);

const id = (family: string, rank: number) => family + rank.toString(16).padStart(24 - family.length, '0');
const account = (rank: number, username: string, more: { displayName?: string; firstName?: string; lastName?: string; isActive?: boolean } = {}) =>
  ({ id: id('a', rank), username, email: `${username}@example.com`, password: 'x', firstName: 'Prénom', lastName: 'Nom', isOnline: true, ...more });

const READER = id('a', 1);
const NAMED = account(2, 'zebulon-ecrit');
const DISPLAYED = account(3, 'compte-3', { displayName: 'Tante Zebulon' });
const FIRST_NAMED = account(4, 'compte-4', { firstName: 'Zebulon' });
const LAST_NAMED = account(5, 'compte-5', { lastName: 'ZEBULON' });
const CLOSED = account(6, 'compte-6', { firstName: 'Zebulon', isActive: false });
const CROWD = Array.from({ length: 7 }, (_, rank) => account(10 + rank, `foule-${rank}`));

const community = (rank: number, name: string, more: { identifier?: string; description?: string; isPrivate?: boolean; deletedAt?: Date } = {}) =>
  ({ id: id('c', rank), identifier: `mshy_groupe-${rank}`, name, isPrivate: false, createdBy: READER, createdAt: new Date(Date.UTC(2026, 0, rank)), ...more });
const BY_NAME = community(1, 'Les amis de Zebulon');
const BY_IDENTIFIER = community(2, 'Deux', { identifier: 'mshy_zebulon-club' });
const BY_DESCRIPTION = community(3, 'Trois', { description: 'Autour de zebulon &amp; compagnie' });
const BY_MEMBERS = [community(4, 'Quatre'), community(5, 'Cinq'), community(6, 'Six'), community(7, 'Sept')];
const [WITH_NAMED, WITH_DISPLAYED, WITH_FIRST_NAMED, WITH_LAST_NAMED] = BY_MEMBERS;
const ONLY_A_LEAVER = community(8, 'Huit');
const ONLY_A_CLOSED_ACCOUNT = community(9, 'Neuf');
const PRIVATE = community(10, 'Zebulon privé', { isPrivate: true });
const DEACTIVATED = community(11, 'Zebulon fermé', { deletedAt: new Date(Date.UTC(2026, 2, 1)) });
const ELSEWHERE = Array.from({ length: 40 }, (_, rank) => community(12 + (rank % 17), `Ailleurs ${rank}`)).map((row, rank) => ({ ...row, id: id('c', 100 + rank), identifier: `mshy_ailleurs-${rank}` }));
const FOUND_NEWEST_FIRST = [WITH_LAST_NAMED, WITH_FIRST_NAMED, WITH_DISPLAYED, WITH_NAMED, BY_DESCRIPTION, BY_IDENTIFIER, BY_NAME].map((row) => row.id);

const joined = (rank: number) => new Date(Date.UTC(2026, 1, 1, 0, rank));
const member = (communityId: string, userId: string, rank: number, present = true) => ({ communityId, userId, joinedAt: joined(rank), ...(present ? {} : { leftAt: new Date(Date.UTC(2026, 2, 1)) }) });

type Served = {
  readonly id: string; readonly name: string; readonly description: string | null; readonly memberCount: number; readonly conversationCount: number;
  readonly creator: { readonly id: string; readonly username: string };
  readonly members: readonly { readonly userId: string; readonly role: string; readonly user: { readonly username: string; readonly isOnline: boolean } }[];
};

describeWithMongod('la recherche de communautés, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('community_search'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('authenticate', async (request: FastifyRequest) => {
      Object.assign(request, { authContext: { type: 'user', isAuthenticated: true, isAnonymous: false, userId: READER, registeredUser: { id: READER, role: 'USER' } } });
    });
    await registerSearchRoutes(app);
    await app.ready();

    await prisma.user.createMany({ data: [account(1, 'lectrice'), NAMED, DISPLAYED, FIRST_NAMED, LAST_NAMED, CLOSED, ...CROWD] });
    await prisma.community.createMany({
      data: [BY_NAME, BY_IDENTIFIER, BY_DESCRIPTION, ...BY_MEMBERS, ONLY_A_LEAVER, ONLY_A_CLOSED_ACCOUNT, PRIVATE, DEACTIVATED, ...ELSEWHERE],
    });
    await prisma.$runCommandRaw({
      createIndexes: 'CommunityMember',
      indexes: [
        { key: { communityId: 1, isActive: 1, joinedAt: 1 }, name: 'communityId_isActive_joinedAt' },
        { key: { userId: 1, isActive: 1 }, name: 'userId_isActive' },
      ],
    });
    await prisma.communityMember.createMany({
      data: [
        member(BY_NAME.id, CROWD[6].id, 1, false),
        ...[0, 1, 2, 3, 4, 5].map((rank) => member(BY_NAME.id, CROWD[rank].id, 10 + rank)),
        member(WITH_NAMED.id, NAMED.id, 1), member(WITH_DISPLAYED.id, DISPLAYED.id, 1), member(WITH_FIRST_NAMED.id, FIRST_NAMED.id, 1), member(WITH_LAST_NAMED.id, LAST_NAMED.id, 1),
        member(ONLY_A_LEAVER.id, NAMED.id, 1, false), member(ONLY_A_CLOSED_ACCOUNT.id, CLOSED.id, 1),
        member(PRIVATE.id, NAMED.id, 1), member(DEACTIVATED.id, NAMED.id, 1),
        ...ELSEWHERE.flatMap((row) => CROWD.map((person, rank) => member(row.id, person.id, rank))),
      ],
    });
    await prisma.conversation.createMany({
      data: [true, true, false].map((isActive, rank) => ({ identifier: `salon-${rank}`, type: 'group', title: 'Salon', communityId: BY_NAME.id, isActive })),
    });
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const search = async (query: string) => {
    const reply = await app.inject({ method: 'GET', url: `/communities/search?${query}` });
    expect(reply.statusCode).toBe(200);
    return reply.json() as { readonly data: readonly Served[]; readonly pagination: Record<string, unknown> };
  };
  const idsOf = (rows: readonly Served[]) => rows.map((row) => row.id);

  it('trouve par le nom, l’identifiant, la description et le nom d’un membre actif, la plus récente d’abord', async () => {
    const { data, pagination } = await search('q=zebulon');
    expect(idsOf(data)).toEqual(FOUND_NEWEST_FIRST);
    expect(pagination).toEqual({ total: 7, limit: 20, offset: 0, hasMore: false });
  });

  it('la casse ne compte pas, et les pages se suivent sans trou ni reprise', async () => {
    const [first, second] = [await search('q=ZEBULON&limit=4'), await search('q=ZEBULON&limit=4&offset=4')];
    expect([...idsOf(first.data), ...idsOf(second.data)]).toEqual(FOUND_NEWEST_FIRST);
    expect([first.pagination, second.pagination]).toEqual([{ total: 7, limit: 4, offset: 0, hasMore: true }, { total: 7, limit: 4, offset: 4, hasMore: false }]);
  });

  it('montre le créateur, les cinq premiers membres actifs sans leur présence, et les effectifs actifs', async () => {
    const { data } = await search('q=les%20amis');
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ name: 'Les amis de Zebulon', memberCount: 6, conversationCount: 2, creator: { id: READER, username: 'lectrice' } });
    expect(data[0].members.map((row) => [row.userId, row.role, row.user.username, row.user.isOnline])).toEqual(
      CROWD.slice(0, 5).map((person) => [person.id, 'member', person.username, false]),
    );
  });

  it('une communauté sans membre ni salon s’affiche à zéro, sa description telle qu’écrite', async () => {
    const { data } = await search('q=trois');
    expect(data).toMatchObject([{ id: BY_DESCRIPTION.id, description: 'Autour de zebulon & compagnie', memberCount: 0, conversationCount: 0, members: [] }]);
  });

  it('lit la page servie, jamais les adhésions des communautés qu’elle ne sert pas', async () => {
    const documentsRead = async (query: string) => {
      await prisma.$runCommandRaw({ profile: 0 });
      await prisma.$runCommandRaw({ drop: 'system.profile' }).catch(() => undefined);
      await prisma.$runCommandRaw({ profile: 2 });
      await search(query);
      await prisma.$runCommandRaw({ profile: 0 });
      const { cursor } = await prisma.$runCommandRaw({ find: 'system.profile', filter: { docsExamined: { $gt: 0 } }, batchSize: 1000 }) as unknown as { cursor: { firstBatch: { docsExamined: number }[] } };
      return cursor.firstBatch.reduce((sum, operation) => sum + operation.docsExamined, 0);
    };
    const [memberships, communities, accounts] = [await prisma.communityMember.count(), await prisma.community.count(), await prisma.user.count()];
    expect([memberships, communities, accounts]).toEqual([295, 51, 13]);
    // La recherche par texte parcourt les communautés (page puis total) et les comptes : c'est son plancher.
    const floor = 2 * communities + accounts;

    expect(await documentsRead('q=introuvable')).toBeLessThanOrEqual(floor);
    expect(await documentsRead('q=zebulon')).toBeLessThanOrEqual(floor + 100);
  });
});
