/**
 * #26334 — une réponse dont le message cité est au bout de sa durée de vie : elle reste, sa citation part.
 *
 * Ni « supprimé », que le `deletedAt` du balayage ferait dire. Ni « expiré » : la citation scellée d'une flamme fait
 * disparaître la RÉPONSE entière sur iOS et sur le web (#8630), et une durée de vie ne tue pas ce qui la cite. Les
 * vraies routes, leurs vrais sérialiseurs, un MongoDB réel.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance } from 'fastify';

const asked = { by: '' };
const authenticated = () => ({
  type: 'user', isAuthenticated: true, isAnonymous: false, hasFullAccess: true, userId: asked.by, registeredUser: { id: asked.by, role: 'USER' },
});
jest.mock('../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../services/CacheStore') as object),
  getCacheStore: () => ({ isAvailable: () => false, get: async () => null, set: async () => undefined, del: async () => undefined }),
}));
jest.mock('../../../middleware/auth', () => ({
  ...(jest.requireActual('../../../middleware/auth') as object),
  createUnifiedAuthMiddleware: () => async (request: Record<string, unknown>) => { request.authContext = authenticated(); },
}));

import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { registerMessagesRoutes } from '../../../routes/conversations/messages';
import { registerMessagesAdvancedRoutes } from '../../../routes/conversations/messages-advanced';
import { registerThreadsRoutes } from '../../../routes/conversations/threads';
import { registerMessagesRetrievalRoutes } from '../../../routes/links/messages-retrieval';
import messageRoutes from '../../../routes/messages';
import { account, conversation, fromNow, HOUR, member, message, MINUTE, type RealPrisma } from './world-on-mongo';

jest.setTimeout(180_000);

const SECRET = 'le code est 4271';
const settled = () => new Promise((resolve) => setTimeout(resolve, 400));

type Served = Record<string, unknown>;

const rowOf = (body: unknown, id: string): Served | undefined => {
  if (Array.isArray(body)) return body.map((item) => rowOf(item, id)).find(Boolean);
  if (typeof body !== 'object' || body === null) return undefined;
  const row = body as Served;
  if (row.id === id && 'content' in row) return row;
  return Object.values(row).map((value) => rowOf(value, id)).find(Boolean);
};

const running = () => ({ createdAt: fromNow(-HOUR), lifetimeSeconds: 7200, lifetimeStartedAt: fromNow(-HOUR), lifetimeEndsAt: fromNow(HOUR) });
const ended = () => ({ ...running(), lifetimeSeconds: 3540, lifetimeEndsAt: fromNow(-MINUTE) });

const ENDED: ReadonlyArray<[string, () => Record<string, unknown>]> = [
  ['que le balayage n’a pas encore fermé', ended],
  ['fermé par le balayage', () => ({ ...ended(), deletedAt: fromNow(-MINUTE / 2), lifetimeAnnouncedAt: fromNow(-MINUTE / 2) })],
  ['supprimé par son auteur avant une échéance passée depuis', () => ({ ...ended(), deletedAt: fromNow(-10 * MINUTE) })],
];

describeWithMongod('la citation d’un message au bout de sa durée de vie, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: RealPrisma;
  let app: FastifyInstance;
  let emitted: Array<{ readonly event: string; readonly payload: Served }> = [];

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('message_lifetime_quote'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    const room = { to: () => room, except: () => room, emit: (event: string, payload: Served) => { emitted.push({ event, payload }); return true; } };
    const manager = { getIO: () => room, enqueueOfflineMessageMutation: async () => undefined, broadcastMessage: async () => undefined };
    const translationService = { handleNewMessage: async () => undefined, retranslateMessageAsync: async () => undefined, getZmqClient: () => null };
    app.decorate('prisma', prisma as never);
    Object.assign(app, {
      translationService, notificationService: null, mentionService: null,
      socketIOHandler: { getManager: () => manager, broadcastMessage: async () => undefined },
    });
    const asReader = async (request: object) => { Object.assign(request, { authContext: authenticated() }); };
    registerMessagesRoutes(app, prisma as never, translationService as never, asReader, asReader);
    registerMessagesAdvancedRoutes(app, prisma as never, asReader);
    registerThreadsRoutes(app, prisma as never, asReader);
    await app.register(messageRoutes);
    await app.register(registerMessagesRetrievalRoutes);
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    emitted = [];
    await prisma.$runCommandRaw({ dropDatabase: 1 });
  });

  /** Alice a écrit le code, Bob lui a répondu « merci » : la réponse, elle, n'a pas de durée. */
  const answered = async (quotedIs: Record<string, unknown>) => {
    const [alice, bob] = [await account(prisma), await account(prisma)];
    const conv = await conversation(prisma);
    const [a, b] = [await member(prisma, conv.id, alice.id), await member(prisma, conv.id, bob.id)];
    await prisma.conversationShareLink.create({ data: { conversationId: conv.id, linkId: 'mshy_test', identifier: 'mshy_test', createdBy: alice.id } as never });
    const quoted = await message(prisma, conv.id, a.id, { content: SECRET, ...quotedIs });
    const reply = await message(prisma, conv.id, b.id, { content: 'merci', replyToId: quoted.id, pinnedAt: new Date(), pinnedBy: bob.id });
    return { alice, bob, conv, quoted, reply };
  };
  type World = Awaited<ReturnType<typeof answered>>;

  const call = async (by: string, request: { method: 'GET' | 'PUT' | 'PATCH'; url: string; payload?: object }) => {
    asked.by = by;
    const response = await app.inject(request);
    await settled();
    expect({ url: request.url, status: response.statusCode, corps: response.statusCode === 200 ? '' : response.body }).toEqual({ url: request.url, status: 200, corps: '' });
    return { text: response.body, body: response.json() as unknown };
  };

  const QUOTING_DOORS: ReadonlyArray<[string, (world: World) => string]> = [
    ['la liste', ({ conv }) => `/conversations/${conv.id}/messages?limit=20&include_replies=true`],
    ['le fil de réponses', ({ conv, reply }) => `/conversations/${conv.id}/threads/${reply.id}`],
    ['le lien de partage', () => '/links/mshy_test/messages'],
  ];
  const OTHER_DOORS: ReadonlyArray<[string, (world: World) => string]> = [
    ['la recherche', ({ conv }) => `/conversations/${conv.id}/messages/search?q=merci`],
    ['les messages épinglés', ({ conv }) => `/conversations/${conv.id}/pinned-messages`],
    ['le message seul', ({ reply }) => `/messages/${reply.id}`],
  ];

  describe.each([...QUOTING_DOORS, ...OTHER_DOORS])('%s', (_door, urlOf) => {
    it.each(ENDED)('cité %s : la réponse reste, sans citation', async (_state, quotedIs) => {
      const world = await answered(quotedIs());
      const { text, body } = await call(world.alice.id, { method: 'GET', url: urlOf(world) });
      const row = rowOf(body, world.reply.id);
      expect({ content: row?.content, replyTo: row?.replyTo ?? null, expiresAt: row?.expiresAt ?? null }).toEqual({ content: 'merci', replyTo: null, expiresAt: null });
      expect(text).not.toContain('4271');
    });
  });

  it.each(QUOTING_DOORS)('%s : la réponse nomme toujours ce qu’elle cite, et dit qu’il n’y a plus rien à en montrer', async (door, urlOf) => {
    const world = await answered(ended());
    const row = rowOf((await call(world.alice.id, { method: 'GET', url: urlOf(world) })).body, world.reply.id);
    expect({ dit: row && 'replyTo' in row, replyTo: row?.replyTo }).toEqual({ dit: true, replyTo: null });
    if (door !== 'le lien de partage') expect(row?.replyToId).toBe(world.quoted.id);
  });

  it.each(QUOTING_DOORS)('%s : un cité encore vivant garde sa citation, un cité supprimé avant l’heure la dit supprimée', async (_door, urlOf) => {
    const alive = await answered(running());
    const kept = rowOf((await call(alive.alice.id, { method: 'GET', url: urlOf(alive) })).body, alive.reply.id);
    expect((kept?.replyTo as Served).content).toBe(SECRET);

    await prisma.$runCommandRaw({ dropDatabase: 1 });
    const removed = await answered({ ...running(), deletedAt: fromNow(-MINUTE) });
    const { text, body } = await call(removed.alice.id, { method: 'GET', url: urlOf(removed) });
    expect(rowOf(body, removed.reply.id)?.replyTo).toMatchObject({ content: '', deletedAt: (removed.quoted.deletedAt as Date).toISOString() });
    expect(text).not.toContain('4271');
  });

  const EDITS: ReadonlyArray<[string, (world: World) => { method: 'PUT' | 'PATCH'; url: string; payload: object }]> = [
    ['PUT /conversations/:id/messages/:id', ({ conv, reply }) => ({ method: 'PUT', url: `/conversations/${conv.id}/messages/${reply.id}`, payload: { content: 'merci bien' } })],
    ['PATCH /messages/:id', ({ reply }) => ({ method: 'PATCH', url: `/messages/${reply.id}`, payload: { content: 'merci bien' } })],
    ['PUT /messages/:id', ({ reply }) => ({ method: 'PUT', url: `/messages/${reply.id}`, payload: { content: 'merci bien' } })],
  ];

  describe.each(EDITS)('%s, sur la réponse', (_door, request) => {
    it.each(ENDED)('cité %s : la réponse HTTP et la diffusion retirent la citation', async (_state, quotedIs) => {
      const world = await answered(quotedIs());
      const { text, body } = await call(world.bob.id, request(world));
      const broadcast = emitted.filter(({ event }) => event === 'message:edited').map(({ payload }) => payload);
      expect(broadcast.length).toBeGreaterThan(0);
      for (const row of [rowOf(body, world.reply.id), ...broadcast]) {
        expect({ content: row?.content, replyTo: row?.replyTo, replyToId: row?.replyToId, expiresAt: row?.expiresAt ?? null })
          .toEqual({ content: 'merci bien', replyTo: null, replyToId: world.quoted.id, expiresAt: null });
      }
      expect(`${text}${JSON.stringify(broadcast)}`).not.toContain('4271');
    });

    it('cité vivant : la citation accompagne la modification', async () => {
      const world = await answered(running());
      const { body } = await call(world.bob.id, request(world));
      const broadcast = emitted.filter(({ event }) => event === 'message:edited').map(({ payload }) => payload);
      for (const row of [rowOf(body, world.reply.id), ...broadcast]) expect((row?.replyTo as Served | undefined)?.content).toBe(SECRET);
    });
  });
});
