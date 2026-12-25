/**
 * Le tableau de bord d'une personne se lit depuis ce qu'ELLE a, pas depuis la plateforme (#26481).
 *
 * Sur un vrai MongoDB, avec son profileur : on lit, d'autres écrivent, on relit. La réponse ne bouge pas, et ce que la
 * base examine non plus.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { getDashboardStats } from '../../../../routes/users/preferences';
import { userStatsRoutes } from '../../../../routes/user-stats';

jest.setTimeout(180_000);

const id = (family: string, n: number): string => `${family}${n.toString(16).padStart(24 - family.length, '0')}`;
const user = (n: number) => id('a', n);
const conversation = (n: number) => id('c', n);
const seat = (n: number) => id('b', n);
const VIEWER = user(1);
const PEER = user(2);
const STRANGER = user(3);
const HOUR = 3_600_000;
const NOW = Date.now();
const ago = (hours: number) => new Date(NOW - hours * HOUR);
const [SALON, DIRECT, QUIET, LEFT] = [1, 2, 3, 4].map(conversation) as string[];

const INDEXES: Readonly<Record<string, readonly Record<string, 1>[]>> = {
  Conversation: [{ isActive: 1, updatedAt: 1 }],
  Participant: [{ userId: 1, isActive: 1 }, { conversationId: 1, isActive: 1 }],
  Message: [{ conversationId: 1, deletedAt: 1, createdAt: 1 }, { senderId: 1 }],
  CommunityMember: [{ userId: 1 }, { communityId: 1 }],
};

type Examined = Readonly<Record<string, number>>;

describeWithMongod('le tableau de bord d’une personne', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;
  let written = 0;

  const seats = (rows: ReadonlyArray<readonly [number, string, string, Record<string, unknown>?]>) => prisma.participant.createMany({
    data: rows.map(([n, conversationId, userId, extra]) => ({ id: seat(n), conversationId, userId, type: 'user', displayName: `m${n}`, role: 'member', isActive: true, bannedAt: null, joinedAt: ago(9_000), permissions: { canViewHistory: true }, ...extra })) as never,
  });
  const messages = (rows: ReadonlyArray<readonly [string, number, number, Record<string, unknown>?]>) => prisma.message.createMany({
    data: rows.map(([conversationId, sender, hours, extra]) => ({ id: id('d', ++written), conversationId, senderId: seat(sender), content: `il y a ${hours} h`, originalLanguage: 'fr', createdAt: ago(hours), deletedAt: null, ...extra })) as never,
  });

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('tableau'));
    for (const [collection, keys] of Object.entries(INDEXES)) {
      await prisma.$runCommandRaw({ createIndexes: collection, indexes: keys.map((key) => ({ key, name: Object.keys(key).join('_') })) });
    }
    await prisma.user.createMany({ data: [1, 2, 3].map((n) => ({ id: user(n), username: `personne${n}`, displayName: `Personne ${n}`, firstName: 'P', lastName: String(n), email: `p${n}@exemple.test`, password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr' })) as never });
    await prisma.conversation.createMany({ data: [
      { id: SALON, identifier: 'salon', type: 'group', title: 'Salon' }, { id: DIRECT, identifier: 'direct', type: 'direct' },
      { id: QUIET, identifier: 'calme', type: 'group' }, { id: LEFT, identifier: 'quittee', type: 'group', title: 'Quittée' },
    ] });
    for (const [conversationId, hours] of [[SALON, 1], [DIRECT, 2], [QUIET, 90], [LEFT, 0]] as const) {
      await prisma.$runCommandRaw({ update: 'Conversation', updates: [{ q: { _id: { $oid: conversationId } }, u: { $set: { updatedAt: { $date: ago(hours).toISOString() } } } }] });
    }
    await seats([[1, SALON, VIEWER], [2, SALON, PEER], [3, DIRECT, PEER], [4, DIRECT, VIEWER], [5, QUIET, VIEWER], [6, LEFT, VIEWER, { isActive: false }]]);
    await messages([[SALON, 1, 1], [SALON, 2, 3], [DIRECT, 4, 30], [DIRECT, 3, 26], [QUIET, 5, 300], [LEFT, 6, 2], [SALON, 1, 4, { deletedAt: ago(3) }]]);
    await prisma.community.create({ data: { id: id('e', 1), identifier: 'mshy_club', name: 'Le club', createdBy: PEER, isPrivate: true } as never });
    await prisma.communityMember.createMany({ data: [VIEWER, PEER].map((userId) => ({ communityId: id('e', 1), userId, isActive: true })) as never });

    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('authenticate', async (request) => {
      Object.assign(request, { user: { userId: VIEWER }, authContext: { isAuthenticated: true, userId: VIEWER, registeredUser: { id: VIEWER } } });
    });
    await getDashboardStats(app);
    await app.register(userStatsRoutes);
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const get = async (url: string) => {
    const reply = await app.inject({ method: 'GET', url });
    expect(reply.statusCode).toBe(200);
    return reply.json().data;
  };

  /** Les documents que la base examine pour cette lecture, par collection. */
  const examinedBy = async (url: string): Promise<Examined> => {
    await get(url);
    await prisma.$runCommandRaw({ profile: 0 });
    await prisma.$runCommandRaw({ drop: 'system.profile' }).catch(() => undefined);
    await prisma.$runCommandRaw({ profile: 2 });
    await get(url);
    await prisma.$runCommandRaw({ profile: 0 });
    const { cursor } = await prisma.$runCommandRaw({ find: 'system.profile', batchSize: 5_000 }) as unknown as { cursor: { firstBatch: ReadonlyArray<{ ns: string; docsExamined?: number }> } };
    return cursor.firstBatch.reduce<Examined>((total, { ns, docsExamined = 0 }) => ({ ...total, [ns.slice(ns.indexOf('.') + 1)]: (total[ns.slice(ns.indexOf('.') + 1)] ?? 0) + docsExamined }), {});
  };

  /** Deux cents conversations d'inconnus, et quatre cents messages, dont la moitié dans le salon que la personne lit. */
  const othersWrite = async (round: number) => {
    const numbers = Array.from({ length: 200 }, (_, n) => 1_000 * round + n);
    await prisma.conversation.createMany({ data: numbers.map((n) => ({ id: conversation(n), identifier: `inconnus-${n}`, type: 'group', title: `Inconnus ${n}` })) });
    await seats(numbers.map((n) => [n, conversation(n), STRANGER] as const));
    await messages(numbers.flatMap((n) => [[conversation(n), n, 5] as const, [SALON, 2, 50 + (n % 1_000)] as const]));
  };

  it('compte et montre ce qui est à elle', async () => {
    const { stats, recentConversations, recentCommunities } = await get('/users/me/dashboard-stats');

    expect(stats).toMatchObject({ totalConversations: 3, activeConversations: 1, totalMessages: 3, translationsToday: 2, totalCommunities: 1, totalLinks: 0 });
    expect(recentConversations.map((row: { title: string; lastMessage: { content: string } | null }) => [row.title, row.lastMessage?.content]))
      .toEqual([['Salon', 'il y a 1 h'], ['Personne 2', 'il y a 26 h'], ['calme', 'il y a 300 h']]);
    expect(recentCommunities).toEqual([{ id: id('e', 1), name: 'Le club', description: null, isPrivate: true, memberCount: 2 }]);
  });

  it('compte ses messages par jour, conversations quittées comprises', async () => {
    const timeline: ReadonlyArray<{ messages: number }> = await get('/users/me/stats/timeline?days=30');

    expect(timeline).toHaveLength(30);
    expect(timeline.reduce((total, day) => total + day.messages, 0)).toBe(4);
  });

  it.each([['/users/me/dashboard-stats', 1], ['/users/me/stats/timeline?days=30', 2]])('%s : ce que les autres écrivent n’y ajoute rien', async (url, round) => {
    const [answer, before] = [await get(url), await examinedBy(url)];
    await othersWrite(round);
    const [after, examined] = [await get(url), await examinedBy(url)];

    expect({ ...after, stats: { ...after.stats, lastUpdated: null } }).toEqual({ ...answer, stats: { ...answer.stats, lastUpdated: null } });
    for (const collection of ['Conversation', 'Participant', 'Message']) {
      expect({ collection, more: Math.max(0, (examined[collection] ?? 0) - (before[collection] ?? 0) - 40) }).toEqual({ collection, more: 0 });
    }
  });
});
