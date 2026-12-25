/**
 * LE COÛT DE LA LISTE SUIT LE LECTEUR, PAS LA PLATEFORME (#26456).
 *
 * Sur un MongoDB réel, avec le vrai client Prisma et le profileur : un double
 * ne montre pas qu'un filtre de relation se compile en une jointure faite pour
 * chaque conversation de la plateforme, ni qu'un `take` imbriqué lit tout
 * l'historique. On mesure, on agrandit ce que le lecteur ne lit pas, on
 * remesure : le nombre de documents examinés ne bouge pas, et la réponse non plus.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { registerConversationListRoute } from '../../../../routes/conversations/core-list';
import { resolveListCursor } from '../../../../routes/conversations/list-cursor';
import { registerSearchRoutes } from '../../../../routes/conversations/search';
import { directConversationIdsOf, directLookupWheres, firstSharedFound, otherReadableDirectOf } from '../../../../services/conversations/directPair';

jest.setTimeout(180_000);

const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const user = (n: number): string => id(1, n);
const conversation = (n: number): string => id(2, n);
const VIEWER = user(1);
const PEER = user(2);
const SALON = conversation(1);
const DIRECT = conversation(2);
const START = Date.parse('2026-12-01T00:00:00.000Z');
const at = (minutes: number): Date => new Date(START + minutes * 60_000);

/** Les index du schéma dont ces lectures se servent. */
const INDEXES: Readonly<Record<string, readonly Record<string, 1>[]>> = {
  Conversation: [{ type: 1 }, { isActive: 1 }, { isActive: 1, lastMessageAt: 1 }, { isActive: 1, updatedAt: 1 }, { closedAt: 1 }],
  Participant: [{ userId: 1, isActive: 1 }, { userId: 1 }, { conversationId: 1, isActive: 1 }, { conversationId: 1 }],
  Message: [{ conversationId: 1, deletedAt: 1, createdAt: 1 }],
};

type Prisma = ReturnType<typeof realPrisma>;
type Examined = Readonly<Record<string, number>>;

const account = (n: number) => ({
  id: user(n), username: `personne${n}`, displayName: `Personne ${n}`, firstName: 'P', lastName: String(n),
  email: `p${n}@exemple.test`, password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr',
});

const membership = (n: number, conversationId: string, userId: string) => ({
  id: id(3, n), conversationId, userId, type: 'user', displayName: `m${n}`, role: 'member', permissions: {
    canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true, canSendAudios: true, canSendLocations: true, canSendLinks: true,
  },
});

const line = (n: number, conversationId: string, senderId: string) => ({
  id: id(4, n), conversationId, senderId, content: `Ligne ${n}`, originalLanguage: 'fr', createdAt: at(n), deletedAt: null,
});

/** Un changement de plan déplace quelques lectures ; relire les inconnus en ajouterait au moins une par conversation. */
const PLAN_NOISE = 50;

const expectSameCost = (after: Examined, before: Examined): void => {
  for (const collection of ['Conversation', 'Participant', 'Message']) {
    expect({ collection, more: Math.max(0, (after[collection] ?? 0) - (before[collection] ?? 0) - PLAN_NOISE) }).toEqual({ collection, more: 0 });
  }
};

describeWithMongod('ce que lit la liste ne grandit pas avec ce que le lecteur ne voit pas', () => {
  let mongo: ReplicaSet;
  let prisma: Prisma;
  let app: FastifyInstance;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('liste'));
    for (const [collection, keys] of Object.entries(INDEXES)) {
      await prisma.$runCommandRaw({ createIndexes: collection, indexes: keys.map((key) => ({ key, name: Object.keys(key).join('_') })) });
    }
    await prisma.user.createMany({ data: [1, 2, 3, 4].map(account) as never });
    await prisma.conversation.createMany({ data: [
      { id: SALON, identifier: 'salon', type: 'group', title: 'Salon commun', lastMessageAt: at(20) },
      { id: DIRECT, identifier: 'direct', type: 'direct', lastMessageAt: at(30) },
    ] });
    await prisma.participant.createMany({ data: [
      membership(1, SALON, VIEWER), membership(2, SALON, PEER), membership(3, DIRECT, VIEWER), membership(4, DIRECT, PEER),
    ] as never });
    await prisma.message.createMany({ data: Array.from({ length: 20 }, (_, n) => line(n + 1, SALON, id(3, 2))) as never });

    const auth = async (request: { authContext?: unknown }) => {
      request.authContext = { type: 'user', isAuthenticated: true, isAnonymous: false, userId: VIEWER, registeredUser: { id: VIEWER, role: 'USER', systemLanguage: 'fr' } };
    };
    app = Fastify({ logger: false, ajv: { customOptions: { strict: 'log' as const, keywords: ['example'] } } });
    registerConversationListRoute(app as never, prisma as never, auth);
    registerSearchRoutes(app as never, prisma as never, auth);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  /** Ce que `run` rend, et les documents que MongoDB a examinés pour lui, par collection. */
  const measured = async <T>(run: () => Promise<T>): Promise<{ readonly result: T; readonly examined: Examined }> => {
    await run();
    await prisma.$runCommandRaw({ profile: 0 });
    await prisma.$runCommandRaw({ drop: 'system.profile' }).catch(() => undefined);
    await prisma.$runCommandRaw({ profile: 2 });
    const result = await run();
    await prisma.$runCommandRaw({ profile: 0 });
    const { cursor } = await prisma.$runCommandRaw({ find: 'system.profile', batchSize: 5_000 }) as unknown as {
      readonly cursor: { readonly firstBatch: ReadonlyArray<{ readonly ns: string; readonly docsExamined?: number }> };
    };
    const examined = cursor.firstBatch.reduce<Examined>((total, { ns, docsExamined = 0 }) => {
      const collection = ns.slice(ns.indexOf('.') + 1);
      return { ...total, [collection]: (total[collection] ?? 0) + docsExamined };
    }, {});
    return { result, examined };
  };

  const get = (url: string) => async () => {
    const reply = await app.inject({ method: 'GET', url });
    expect(reply.statusCode).toBe(200);
    return reply.json().data as ReadonlyArray<{ readonly id: string; readonly lastMessage?: { readonly content: string } | null }>;
  };

  /** Trois cents conversations d'inconnus, plus récentes que celles du lecteur. */
  const strangersArrive = async (round: number): Promise<void> => {
    const numbers = Array.from({ length: 300 }, (_, n) => 1_000 * round + n);
    await prisma.conversation.createMany({ data: numbers.map((n) => ({
      id: conversation(n), identifier: `inconnus-${n}`, type: n % 2 ? 'direct' : 'group', title: `Inconnus ${n}`, lastMessageAt: at(1_000 + n),
    })) });
    await prisma.participant.createMany({ data: numbers.flatMap((n) => [
      membership(10 * n, conversation(n), user(3)), membership(10 * n + 1, conversation(n), user(4)),
    ]) as never });
  };

  it.each([
    ['la liste', () => get('/conversations?limit=30&offset=0'), [DIRECT, SALON]],
    ['la liste d’une paire', () => get(`/conversations?limit=30&withUserId=${PEER}`), [DIRECT, SALON]],
    ['le delta', () => get(`/conversations?limit=30&updatedSince=${at(0).toISOString()}`), [DIRECT, SALON]],
    ['la recherche', () => get('/conversations/search?q=Personne%202'), [DIRECT, SALON]],
    ['une liste vide', () => get(`/conversations?limit=30&withUserId=${user(9)}`), []],
  ])('%s : trois cents conversations d’inconnus de plus ne coûtent rien', async (label, reading, expected) => {
    const read = reading();
    const before = await measured(read);
    await strangersArrive(['la liste', 'la liste d’une paire', 'le delta', 'la recherche', 'une liste vide'].indexOf(label) + 1);
    const after = await measured(read);
    expect([...before.result.map((row) => row.id)].sort()).toEqual([...expected].sort());
    expect(after.result).toEqual(before.result);
    expectSameCost(after.examined, before.examined);
  });

  const salonGrows = (round: number) => prisma.participant.createMany({
    data: Array.from({ length: 300 }, (_, n) => membership(100_000 * round + n, SALON, user(100_000 * round + n))) as never,
  });

  it('la page qui suit un salon ne relit pas les membres de ce salon', async () => {
    const resume = () => resolveListCursor({ prisma, beforeCursor: SALON, userId: VIEWER });
    const before = await measured(resume);
    await salonGrows(6);
    const after = await measured(resume);
    expect(before.result).toEqual({ genre: 'borne', rang: at(20), id: SALON });
    expect(after.result).toEqual(before.result);
    expectSameCost(after.examined, before.examined);
  });

  const PAIR = { userId: VIEWER, peerId: PEER };
  it.each([
    ['par leurs identifiants', () => directConversationIdsOf(prisma as never, PAIR), [DIRECT]],
    ['quand il s’agit de l’AUTRE lisible', () => otherReadableDirectOf(prisma as never, { conversationId: SALON, pair: PAIR }), DIRECT],
    ['quand on rouvre une conversation', () => firstSharedFound(prisma as never, PAIR, directLookupWheres(PAIR, { plaintext: false }), (where) =>
      prisma.conversation.findFirst({ where, select: { id: true } })), { id: DIRECT }],
  ])('le tête-à-tête d’une paire se trouve sans examiner ceux des autres, ni les membres d’un salon commun, %s', async (label, find: () => Promise<unknown>, expected) => {
    const round = label === 'par leurs identifiants' ? 7 : label === 'quand on rouvre une conversation' ? 8 : 9;
    const before = await measured(find);
    await strangersArrive(round);
    await salonGrows(round);
    const after = await measured(find);
    expect(before.result).toEqual(expected);
    expect(after.result).toEqual(expected);
    expectSameCost(after.examined, before.examined);
  });

  it.each([
    ['la liste', () => get('/conversations?limit=30&offset=0'), 1],
    ['la recherche', () => get('/conversations/search?q=Personne%202'), 2],
  ])('%s : cinq cents messages plus anciens ne coûtent rien à l’aperçu', async (_label, reading, round) => {
    const read = reading();
    const before = await measured(read);
    await prisma.message.createMany({ data: Array.from({ length: 500 }, (_, n) => ({
      ...line(n, SALON, id(3, 2)), id: id(5, 1_000 * round + n), createdAt: at(-1_000 * round - n),
    })) as never });
    const after = await measured(read);
    expect(before.result.find((row) => row.id === SALON)?.lastMessage?.content).toBe('Ligne 20');
    expect(after.result).toEqual(before.result);
    expectSameCost(after.examined, before.examined);
  });
});
