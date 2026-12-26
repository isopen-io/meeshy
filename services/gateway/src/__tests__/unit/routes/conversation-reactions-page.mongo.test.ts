/**
 * Les réactions d'une conversation, sans lire celles des autres (#26474), sur un MongoDB réel.
 *
 * @jest-environment node
 */
import Fastify from 'fastify';
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { registerMessagesAdvancedReadRoutes } from '../../../routes/conversations/messages-advanced-reads';

jest.setTimeout(180_000);

const id = (family: string, n: number): string => `${family}${n.toString(16).padStart(24 - family.length, '0')}`;
const READER = id('a', 1);
const NEWCOMER = id('a', 2);
const [HERE, ELSEWHERE] = [id('c', 1), id('c', 2)];
const at = (n: number) => new Date(Date.parse('2026-12-10T00:00:00.000Z') + n * 60_000);
const range = (count: number) => Array.from({ length: count }, (_, n) => n);

describeWithMongod('GET /conversations/:id/reactions', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;

  const thread = async (conversationId: string, family: string, messages: number, seats: number) => {
    await prisma.conversation.create({ data: { id: conversationId, identifier: `fil-${family}`, type: 'group' } });
    await prisma.participant.createMany({ data: range(seats).map((n) => ({
      id: id(`b${family}`, n), conversationId, type: 'user', displayName: `Siège ${n}`, role: 'member', permissions: {}, isActive: n !== 2,
      ...(conversationId === HERE && n < 2 ? { userId: n === 0 ? READER : NEWCOMER, joinedAt: at(n * 20) } : {}),
    })) as never });
    await prisma.message.createMany({ data: range(messages).map((n) => ({ id: id(`d${family}`, n), conversationId, senderId: id(`b${family}`, 0), content: 'mot', originalLanguage: 'fr', createdAt: at(n), deletedAt: n === 5 ? new Date() : null })) as never });
    await prisma.reaction.createMany({ data: range(messages).flatMap((n) => range(seats).map((s) => ({ messageId: id(`d${family}`, n), participantId: id(`b${family}`, s), emoji: '👍', createdAt: at(n * seats + s) }))) as never });
  };

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('reactions'));
    for (const [collection, key] of [['Participant', { conversationId: 1 }], ['Reaction', { participantId: 1, createdAt: -1 }], ['Reaction', { messageId: 1 }]] as const) {
      await prisma.$runCommandRaw({ createIndexes: collection, indexes: [{ key, name: `${Object.keys(key).join('_')}_1` }] });
    }
    await prisma.user.createMany({ data: [READER, NEWCOMER].map((userId, n) => ({ id: userId, username: `membre${n}`, displayName: `Membre ${n}`, firstName: 'M', lastName: 'M', email: `m${n}@exemple.test`, password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr' })) as never });
    await thread(HERE, '1', 40, 4);
    await thread(ELSEWHERE, '2', 300, 4);
    await prisma.$runCommandRaw({ update: 'Message', updates: [{ q: { _id: { $oid: id('d1', 7) } }, u: { $unset: { deletedAt: 1 } } }] });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  type Served = { readonly reactions: ReadonlyArray<{ readonly messageId: string; readonly reactions: ReadonlyArray<{ readonly count: number }> }>; readonly total: number; readonly hasMore: boolean };
  const ask = async (userId: string, query = ''): Promise<Served> => {
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.addHook('onRoute', (route) => { delete route.schema; });
    registerMessagesAdvancedReadRoutes(app, prisma, async (request: { authContext?: unknown }) => {
      request.authContext = { type: 'registered', isAuthenticated: true, isAnonymous: false, userId, registeredUser: { id: userId, role: 'USER' } };
    });
    const response = await app.inject({ method: 'GET', url: `/conversations/${HERE}/reactions${query}` });
    await app.close();
    expect(response.statusCode).toBe(200);
    return (response.json() as { data: Served }).data;
  };
  /** Ce que rendait le filtre par la relation `message`. */
  const byRelation = async (since: Date | null, offset: number, limit: number) => {
    const where = { message: { conversationId: HERE, deletedAt: null, ...(since ? { createdAt: { gte: since } } : {}) } };
    const rows = await prisma.reaction.findMany({ where, orderBy: { createdAt: 'desc' }, skip: offset, take: limit, select: { messageId: true } });
    return { messages: [...new Set(rows.map((row) => row.messageId))], total: await prisma.reaction.count({ where }) };
  };
  const messagesOf = (served: Served) => served.reactions.map(({ messageId }) => messageId);

  it.each([
    ['la première page', READER, null, 0, 100],
    ['une page plus loin', READER, null, 100, 30],
    ['la dernière', READER, null, 140, 100],
    ['un lecteur arrivé plus tard', NEWCOMER, 20, 0, 100],
  ])('%s : les mêmes réactions, dans le même ordre, et le même total', async (_, userId, since, offset, limit) => {
    if (since !== null) await prisma.participant.updateMany({ where: { userId }, data: { permissions: { canViewHistory: false } } as never });
    const expected = await byRelation(since === null ? null : at(since), offset, limit);

    const served = await ask(userId, `?offset=${offset}&limit=${limit}`);

    expect(messagesOf(served)).toEqual(expected.messages);
    expect(served.total).toBe(expected.total);
    expect(served.hasMore).toBe(offset + served.reactions.flatMap((message) => message.reactions).reduce((sum, { count }) => sum + count, 0) < expected.total);
  });

  it('n’examine pas les réactions des autres conversations', async () => {
    const examined = await examinedBy(prisma, () => ask(READER));

    expect(examined.Reaction).toBeLessThanOrEqual(40 * 4 + 100);
  });
});
