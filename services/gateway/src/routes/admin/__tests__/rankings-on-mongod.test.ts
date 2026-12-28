/**
 * Les classements d'administration comptés par un vrai MongoDB (#26481) : chaque critère, son ordre et ses comptes.
 *
 * Le monde tient en cinq conversations. Alice a quatre participations, Bob et Carole deux, un invité une seule : un
 * compte coupé avant d'être ramené à la personne donne un autre ordre.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { messagesRoutes } from '../messages';
import { systemRankingsRoutes } from '../system-rankings';

jest.mock('../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../services/CacheStore') as object),
  getCacheStore: () => ({ get: async () => null, set: async () => undefined, del: async () => undefined }),
}));
jest.setTimeout(120_000);

const id = (family: string, n: number): string => `${family}${n.toString(16).padStart(24 - family.length, '0')}`;
const TEN_DAYS_AGO = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
const [ALICE, BOB, CAROLE] = [id('a', 1), id('a', 2), id('a', 3)];
const group = (n: number) => id('c', n);
const seat = { alice: (n: number) => id('b', 10 + n), bob: (n: number) => id('b', 20 + n), carole: (n: number) => id('b', 30 + n), guest: id('b', 41) };
const NAMES: Readonly<Record<string, string>> = { [ALICE]: 'alice', [BOB]: 'bob', [CAROLE]: 'carole', [seat.guest]: 'invité' };

const PEOPLE: ReadonlyArray<readonly [string, ReadonlyArray<readonly [string, number]>]> = [
  ['messages_sent', [['carole', 9], ['alice', 7], ['bob', 1], ['invité', 1]]],
  ['reactions_given', [['alice', 2], ['carole', 2], ['bob', 1]]],
  ['reactions_received', [['alice', 3], ['bob', 1], ['invité', 1]]],
  ['replies_received', [['alice', 7], ['bob', 2]]],
  ['mentions_received', [['bob', 2], ['carole', 2]]],
  ['mentions_sent', [['alice', 3], ['bob', 1]]],
  ['conversations_joined', [['alice', 4], ['bob', 2], ['carole', 2]]],
  ['communities_created', [['alice', 2], ['carole', 1]]],
  ['share_links_created', [['alice', 2], ['bob', 1]]],
  ['files_shared', [['alice', 2], ['bob', 1], ['invité', 1]]],
  ['reports_sent', [['alice', 2]]],
  ['reports_received', [['bob', 1]]],
  ['friend_requests_sent', [['alice', 2], ['bob', 1]]],
  ['friend_requests_received', [['carole', 2], ['bob', 1]]],
  ['calls_initiated', [['alice', 3], ['bob', 2]]],
  ['call_participations', [['alice', 4], ['bob', 2], ['carole', 2]]],
  ['most_referrals_via_affiliate', [['alice', 1]]],
  ['most_referrals_via_sharelinks', [['alice', 5], ['bob', 4]]],
  ['most_contacts', [['alice', 2], ['bob', 1], ['carole', 1]]],
  ['most_tracking_links_created', [['bob', 2], ['alice', 1]]],
  ['most_tracking_link_clicks', [['bob', 7], ['alice', 1]]],
];
const CONVERSATIONS: ReadonlyArray<readonly [string, ReadonlyArray<readonly [string, number]>]> = [
  ['message_count', [['groupe-1', 13], ['groupe-2', 2]]],
  ['member_count', [['groupe-1', 4], ['groupe-2', 3]]],
  ['reaction_count', [['groupe-1', 4], ['groupe-2', 1]]],
  ['files_shared', [['groupe-1', 3], ['groupe-2', 1]]],
  ['call_count', [['groupe-1', 2]]],
];
const MESSAGES: ReadonlyArray<readonly [string, readonly [string, number]]> = [
  ['most_reactions', [id('d', 1), 2]],
  ['most_replies', [id('d', 8), 2]],
  ['most_mentions', [id('d', 1), 2]],
];
const WITHOUT_PERIOD = new Set(['most_contacts', 'member_count']);

async function world(prisma: ReturnType<typeof realPrisma>) {
  const at = { createdAt: TEN_DAYS_AGO };
  await prisma.user.createMany({ data: ([[ALICE, 'alice'], [BOB, 'bob'], [CAROLE, 'carole']] as const).map(([userId, username]) => ({
    id: userId, username, displayName: username, firstName: username, lastName: 'X', email: `${username}@exemple.test`, password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr',
  })) as never });
  await prisma.conversation.createMany({ data: [1, 2, 3, 4].map((n) => ({ id: group(n), identifier: `groupe-${n}`, title: `groupe-${n}`, type: 'group', ...at })) as never });
  const member = (participantId: string, n: number, userId: string | null, role: string, minutes = 0) => ({
    id: participantId, conversationId: group(n), userId, type: userId ? 'user' : 'anonymous', displayName: userId ? NAMES[userId]! : 'invité', role, permissions: {}, joinedAt: new Date(TEN_DAYS_AGO.getTime() + minutes * 60_000),
  });
  await prisma.participant.createMany({ data: [
    member(seat.bob(1), 1, BOB, 'admin'), member(seat.alice(1), 1, ALICE, 'creator', 1), member(seat.carole(1), 1, CAROLE, 'member', 2), member(seat.guest, 1, null, 'member', 3),
    member(seat.carole(2), 2, CAROLE, 'creator'), member(seat.alice(2), 2, ALICE, 'member', 1), member(seat.bob(2), 2, BOB, 'member', 2),
    member(seat.alice(3), 3, ALICE, 'CREATOR'), member(seat.alice(4), 4, ALICE, 'admin'),
  ] as never });
  const message = (n: number, senderId: string, conversation: number, more: Record<string, unknown> = {}) => ({
    id: id('d', n), conversationId: group(conversation), senderId, content: 'mot', originalLanguage: 'fr', messageType: 'text', deletedAt: null, ...at, ...more,
  });
  await prisma.message.createMany({ data: [
    ...[1, 2, 3, 4, 1, 2, 3].map((n, index) => message(index + 1, seat.alice(n), n, index === 0 ? { messageType: 'video' } : index === 1 ? { messageType: 'file' } : {})),
    message(8, seat.bob(1), 1, { messageType: 'image' }), message(9, seat.guest, 1, { messageType: 'audio' }),
    ...[1, 2, 3, 4, 5, 6, 7, 8, 8].map((answered, index) => message(20 + index, seat.carole(1), 1, { replyToId: id('d', answered) })),
    message(40, seat.carole(1), 1, { deletedAt: TEN_DAYS_AGO, messageType: 'image' }),
  ] as never });
  await prisma.reaction.createMany({ data: ([[1, seat.bob(1)], [1, seat.carole(1)], [2, seat.carole(2)], [8, seat.alice(1)], [9, seat.alice(1)]] as const).map(([n, participantId]) => ({ messageId: id('d', n), participantId, emoji: '👍', ...at })) });
  await prisma.mention.createMany({ data: ([[1, BOB], [1, CAROLE], [2, BOB], [8, CAROLE]] as const).map(([n, mentionedUserId]) => ({ messageId: id('d', n), mentionedUserId, mentionedAt: TEN_DAYS_AGO })) });
  await prisma.callSession.createMany({ data: ([[1, 1, ALICE], [2, 2, ALICE], [3, 3, ALICE], [4, 4, BOB], [5, 1, BOB]] as const).map(([n, conversation, initiatorId]) => ({ id: id('e', n), conversationId: group(conversation), initiatorId, startedAt: TEN_DAYS_AGO })) as never });
  await prisma.callParticipant.createMany({ data: ([[1, seat.bob(1)], [5, seat.bob(1)], [1, seat.carole(1)], [5, seat.carole(1)], [1, seat.alice(1)], [2, seat.alice(2)], [3, seat.alice(3)], [4, seat.alice(4)]] as const).map(([n, participantId]) => ({ callSessionId: id('e', n), participantId, joinedAt: TEN_DAYS_AGO })) as never });
  await prisma.conversationShareLink.createMany({ data: ([[ALICE, 3], [ALICE, 2], [BOB, 4]] as const).map(([createdBy, currentUses], n) => ({ linkId: `lien-${n}`, identifier: `lien-${n}`, conversationId: group(1), createdBy, currentUses, ...at })) as never });
  await prisma.trackingLink.createMany({ data: ([[ALICE, 1], [BOB, 5], [BOB, 2], [null, 9]] as const).map(([createdBy, totalClicks], n) => ({ token: `suivi-${n}`, originalUrl: 'https://exemple.test', shortUrl: `/l/${n}`, createdBy, totalClicks, ...at })) as never });
  await prisma.friendRequest.createMany({ data: ([[ALICE, BOB, 'accepted'], [ALICE, CAROLE, 'accepted'], [BOB, CAROLE, 'pending']] as const).map(([senderId, receiverId, status]) => ({ senderId, receiverId, status, ...at })) });
  await prisma.affiliateRelation.create({ data: { affiliateTokenId: id('f', 1), affiliateUserId: ALICE, referredUserId: BOB, ...at } as never });
  await prisma.report.createMany({ data: ([['user', BOB], ['message', id('d', 1)]] as const).map(([reportedType, reportedEntityId]) => ({ reportedType, reportedEntityId, reporterId: ALICE, reportType: 'spam', ...at })) as never });
}

describeWithMongod('les classements d’administration, comptés par la base', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;

  const ranked = async (entity: string, criterion: string, more = '&period=30d') => {
    const response = await app.inject({ method: 'GET', url: `/ranking?entityType=${entity}&criterion=${criterion}${more}` });
    expect(response.statusCode).toBe(200);
    return response.json().data.rankings as ReadonlyArray<{ readonly id: string; readonly identifier?: string; readonly username?: string; readonly displayName?: string; readonly guest?: boolean; readonly count: number }>;
  };

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('classements'));
    await world(prisma);
    app = Fastify({ logger: false });
    app.decorate('prisma', prisma as never);
    app.decorate('authenticate', async (request: { authContext?: unknown }) => {
      request.authContext = { isAuthenticated: true, registeredUser: { id: ALICE, role: 'ADMIN', username: 'alice' } };
    });
    await app.register(messagesRoutes, { prefix: '/messages' });
    await app.register(systemRankingsRoutes);
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  it.each(PEOPLE)('personnes, %s', async (criterion, expected) => {
    const rows = await ranked('users', criterion);

    expect(rows.map((row) => [NAMES[row.id], row.count])).toEqual(expected);
    expect(rows.every((row) => (row.id === seat.guest ? row.guest === true && row.displayName === 'invité' : row.username === NAMES[row.id]))).toBe(true);
  });

  it.each(PEOPLE)('personnes, %s : borné, il garde les premiers', async (criterion, expected) => {
    for (const limit of [1, 2]) {
      expect((await ranked('users', criterion, `&period=30d&limit=${limit}`)).map((row) => [NAMES[row.id], row.count])).toEqual(expected.slice(0, limit));
    }
  });

  it.each(CONVERSATIONS)('conversations, %s', async (criterion, expected) => {
    expect((await ranked('conversations', criterion, `&period=30d&limit=${expected.length}`)).map((row) => [row.identifier, row.count])).toEqual(expected);
  });

  it.each(MESSAGES)('messages, %s', async (criterion, expected) => {
    expect((await ranked('messages', criterion, '&period=30d&limit=1')).map((row) => [row.id, row.count])).toEqual([expected]);
  });

  it.each([
    ...PEOPLE.map(([criterion]) => ['users', criterion] as const),
    ...CONVERSATIONS.map(([criterion]) => ['conversations', criterion] as const),
    ...MESSAGES.map(([criterion]) => ['messages', criterion] as const),
  ])('%s, %s : la période écarte ce qui la précède', async (entity, criterion) => {
    expect((await ranked(entity, criterion, '&period=1d')).length > 0).toBe(WITHOUT_PERIOD.has(criterion));
  });

  it('un compte dont la participation a disparu garde sa ligne, sous l’identifiant compté', async () => {
    const [gone, call] = [id('b', 99), id('e', 9)];
    const orphan = await prisma.callParticipant.create({ data: { callSessionId: call, participantId: gone, joinedAt: TEN_DAYS_AGO } as never });
    const rows = await ranked('users', 'call_participations');
    await prisma.callParticipant.delete({ where: { id: orphan.id } });

    expect(rows.at(-1)).toMatchObject({ id: gone, username: 'Unknown', guest: false, count: 1 });
  });

  it('une réaction dont le message a disparu ne compte pour personne', async () => {
    const orphan = await prisma.reaction.create({ data: { messageId: id('d', 99), participantId: seat.alice(1), emoji: '👍', createdAt: TEN_DAYS_AGO } });
    const received = await ranked('users', 'reactions_received');
    const conversations = await ranked('conversations', 'reaction_count');
    await prisma.reaction.delete({ where: { id: orphan.id } });

    expect(received.map((row) => row.count)).toEqual([3, 1, 1]);
    expect(conversations.map((row) => row.count)).toEqual([4, 1]);
  });

  it('GET /admin/messages/stats : les plus gros expéditeurs, une ligne par personne', async () => {
    const response = await app.inject({ method: 'GET', url: '/messages/stats?period=30d' });

    expect(response.json().data.topSenders).toEqual([
      { userId: CAROLE, username: 'carole', displayName: 'carole', guest: false, messageCount: 9 },
      { userId: ALICE, username: 'alice', displayName: 'alice', guest: false, messageCount: 7 },
      { userId: BOB, username: 'bob', displayName: 'bob', guest: false, messageCount: 1 },
      { userId: seat.guest, username: 'Unknown', displayName: 'invité', guest: true, messageCount: 1 },
    ]);
  });
});
