/**
 * #26334 — ce que l'AUTEUR d'un message lit de son échéance, porte par porte :
 * en directe elle dit quand l'autre a reçu, donc jamais plus que l'accusé de
 * réception. Les vraies routes, leurs vrais sérialiseurs, un MongoDB réel.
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
import mentionRoutes from '../../../routes/mentions';
import messageRoutes from '../../../routes/messages';
import { syncRoutes } from '../../../routes/sync/index';
import { NotificationService } from '../../../services/notifications/NotificationService';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import {
  account, conversation, directWorld, fromNow, HOUR, member, message, MINUTE, received, withholdsReceipts, type RealPrisma,
} from './world-on-mongo';

jest.setTimeout(180_000);

const ONE_HOUR = 3600;
const settled = () => new Promise((resolve) => setTimeout(resolve, 400));

type Emission = { readonly event: string; readonly payload: Record<string, unknown> };
type Served = Record<string, unknown>;

/** Le message de cet id dans une réponse, où qu'il soit rangé, citations exclues. */
const servedAs = (body: unknown, id: string): Served | undefined => {
  if (Array.isArray(body)) return body.map((item) => servedAs(item, id)).find(Boolean);
  if (typeof body !== 'object' || body === null) return undefined;
  const { replyTo: _quoted, ...row } = body as Served;
  if (row.id === id && 'content' in row) return row;
  return Object.values(row).map((value) => servedAs(value, id)).find(Boolean);
};

describeWithMongod('l’échéance servie à l’auteur, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: RealPrisma;
  let app: FastifyInstance;
  let emitted: Emission[] = [];

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('message_lifetime_served'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    const room = { to: () => room, except: () => room, emit: (event: string, payload: Record<string, unknown>) => { emitted.push({ event, payload }); return true; } };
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
    await app.register(mentionRoutes);
    await app.register(syncRoutes);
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
    clearPrivacyPreferencesCache();
    await prisma.$runCommandRaw({ dropDatabase: 1 });
  });

  const receivedAt = () => fromNow(-MINUTE);
  /** Alice a écrit à Bob il y a dix minutes ; il a reçu il y a une minute, et répondu. */
  const inDirect = async () => {
    const world = await directWorld(prisma, ONE_HOUR);
    const sent = await message(prisma, world.conv.id, world.a.id, {
      ...received(ONE_HOUR, receivedAt()), createdAt: fromNow(-10 * MINUTE), pinnedAt: new Date(), pinnedBy: world.alice.id,
    });
    await message(prisma, world.conv.id, world.b.id, { content: 'réponse', replyToId: sent.id });
    await prisma.mention.create({ data: { messageId: sent.id, mentionedUserId: world.alice.id } });
    await prisma.mention.create({ data: { messageId: sent.id, mentionedUserId: world.bob.id } });
    return { ...world, sent };
  };
  type World = Awaited<ReturnType<typeof inDirect>>;

  const call = async (by: string, request: { method: 'GET' | 'POST' | 'PUT' | 'PATCH'; url: string; payload?: object }) => {
    asked.by = by;
    const response = await app.inject(request);
    await settled();
    return { status: response.statusCode, text: response.body, body: response.json() as unknown };
  };
  const read = async (by: string, url: string, id: string) => {
    const { status, text, body } = await call(by, { method: 'GET', url });
    expect({ url, status, corps: status === 200 ? '' : text }).toEqual({ url, status: 200, corps: '' });
    return { text, row: servedAs(body, id) };
  };
  const deadlineOf = (row: Served | undefined) => row && { lifetimeSeconds: row.lifetimeSeconds, lifetimeEndsAt: row.lifetimeEndsAt };
  const iso = (date: Date | null) => (date as Date).toISOString();

  const sinceYesterday = encodeURIComponent(fromNow(-24 * HOUR).toISOString());
  const doors: ReadonlyArray<[string, (world: World) => string]> = [
    ['la liste', ({ conv }) => `/conversations/${conv.id}/messages?limit=20`],
    ['la recherche', ({ conv }) => `/conversations/${conv.id}/messages/search?q=texte`],
    ['les messages épinglés', ({ conv }) => `/conversations/${conv.id}/pinned-messages`],
    ['le fil de réponses', ({ conv, sent }) => `/conversations/${conv.id}/threads/${sent.id}`],
    ['le message seul', ({ sent }) => `/messages/${sent.id}`],
    ['les mentions', () => '/mentions/me'],
    ['le rattrapage', () => `/sync?since=${sinceYesterday}&collections=messages`],
  ];

  describe.each(doors)('%s', (_door, urlOf) => {
    it('un auteur fantôme ne lit pas quand l’autre a reçu', async () => {
      const world = await inDirect();
      await withholdsReceipts(prisma, world.alice.id);
      const { text, row } = await read(world.alice.id, urlOf(world), world.sent.id);
      expect(deadlineOf(row)).toEqual({ lifetimeSeconds: ONE_HOUR, lifetimeEndsAt: null });
      expect(text).not.toContain(iso(world.sent.lifetimeStartedAt));
      expect(text).not.toContain(iso(world.sent.lifetimeEndsAt));
    });

    it('réception partagée : l’échéance, jamais la colonne de la réception', async () => {
      const world = await inDirect();
      const { text, row } = await read(world.alice.id, urlOf(world), world.sent.id);
      expect(deadlineOf(row)).toEqual({ lifetimeSeconds: ONE_HOUR, lifetimeEndsAt: iso(world.sent.lifetimeEndsAt) });
      expect(text).not.toContain(iso(world.sent.lifetimeStartedAt));
    });

    it('le destinataire lit toujours la sienne', async () => {
      const world = await inDirect();
      await withholdsReceipts(prisma, world.bob.id);
      const { row } = await read(world.bob.id, urlOf(world), world.sent.id);
      expect(deadlineOf(row)).toEqual({ lifetimeSeconds: ONE_HOUR, lifetimeEndsAt: iso(world.sent.lifetimeEndsAt) });
    });
  });

  it('le rattrapage qui ne demande que l’échéance la retient aussi', async () => {
    const world = await inDirect();
    await withholdsReceipts(prisma, world.alice.id);
    const url = `/sync?since=${sinceYesterday}&collections=messages&fields=messages.id,messages.lifetimeEndsAt`;
    const { status, text } = await call(world.alice.id, { method: 'GET', url });
    expect({ status, dit: text.includes(iso(world.sent.lifetimeEndsAt)) }).toEqual({ status: 200, dit: false });
    expect(text).toContain(world.sent.id);
  });

  it('en groupe, l’auteur la lit : elle ne dit que l’heure de l’envoi', async () => {
    const [alice, bob] = [await account(prisma), await account(prisma)];
    const conv = await conversation(prisma, { messageLifetimeSeconds: ONE_HOUR });
    const [a, b] = [await member(prisma, conv.id, alice.id), await member(prisma, conv.id, bob.id)];
    await withholdsReceipts(prisma, bob.id);
    const link = await prisma.conversationShareLink.create({ data: { conversationId: conv.id, linkId: 'mshy_test', identifier: 'mshy_test', createdBy: alice.id } as never });
    const sent = await message(prisma, conv.id, a.id, { ...received(ONE_HOUR, receivedAt()), pinnedAt: new Date(), pinnedBy: alice.id });
    await message(prisma, conv.id, b.id, { content: 'réponse', replyToId: sent.id });
    await prisma.mention.create({ data: { messageId: sent.id, mentionedUserId: alice.id } });
    const served = [];
    for (const url of [...doors.map(([, urlOf]) => urlOf({ conv, sent } as unknown as World)), `/links/${link.linkId}/messages`]) {
      const { row } = await read(alice.id, url, sent.id);
      served.push({ url, ...deadlineOf(row) });
    }
    expect(served).toEqual(served.map(({ url }) => ({ url, lifetimeSeconds: ONE_HOUR, lifetimeEndsAt: iso(sent.lifetimeEndsAt) })));
  });

  describe('la réponse d’un envoi', () => {
    const sends: ReadonlyArray<[string, (conversationId: string) => { method: 'POST'; url: string; payload: object }]> = [
      ['un message', (id) => ({ method: 'POST', url: `/conversations/${id}/messages`, payload: { content: 'bonjour', originalLanguage: 'fr' } })],
      ['un sondage', (id) => ({ method: 'POST', url: `/conversations/${id}/polls`, payload: { question: 'Où ?', options: ['ici', 'là'] } })],
    ];

    it.each(sends)('%s à un fantôme : l’auteur apprend la durée, pas qu’elle court déjà', async (_what, request) => {
      const { alice, bob, conv, a } = await directWorld(prisma, ONE_HOUR);
      await withholdsReceipts(prisma, bob.id);
      const { status, text, body } = await call(alice.id, request(conv.id));
      const stored = await prisma.message.findFirst({ where: { conversationId: conv.id, senderId: a.id } });
      expect({ status, corps: stored ? '' : text }).toEqual({ status: expect.any(Number), corps: '' });
      expect(deadlineOf(servedAs(body, (stored as { id: string }).id))).toEqual({ lifetimeSeconds: ONE_HOUR, lifetimeEndsAt: null });
      expect(text).not.toContain('lifetimeStartedAt');
    });

    it.each(sends)('%s à un groupe : la date', async (_what, request) => {
      const [alice, bob] = [await account(prisma), await account(prisma)];
      const conv = await conversation(prisma, { messageLifetimeSeconds: ONE_HOUR });
      const [a] = [await member(prisma, conv.id, alice.id), await member(prisma, conv.id, bob.id)];
      const { body } = await call(alice.id, request(conv.id));
      const stored = await prisma.message.findFirst({ where: { conversationId: conv.id, senderId: a.id } }) as { id: string; lifetimeEndsAt: Date };
      expect(deadlineOf(servedAs(body, stored.id))).toEqual({ lifetimeSeconds: ONE_HOUR, lifetimeEndsAt: iso(stored.lifetimeEndsAt) });
    });
  });

  describe('la notification d’une réaction, adressée à l’auteur', () => {
    const noticedAfter = async (withhold: (world: World) => Promise<unknown>) => {
      const world = await inDirect();
      await withhold(world);
      await new NotificationService(prisma as never).createReactionNotification({
        messageAuthorId: world.alice.id, reactorUserId: world.bob.id, messageId: world.sent.id, conversationId: world.conv.id, reactionEmoji: '👍',
      });
      const { expiresAt } = await prisma.notification.findFirstOrThrow({ where: { userId: world.alice.id, type: 'message_reaction' } });
      return { ends: (expiresAt as Date).getTime(), messageEnds: (world.sent.lifetimeEndsAt as Date).getTime() };
    };

    it('réception partagée : elle s’arrête avec le message', async () => {
      const { ends, messageEnds } = await noticedAfter(async () => undefined);
      expect(ends).toBe(messageEnds);
    });

    it('un auteur fantôme : une durée entière comptée d’ici, qui ne date pas la réception', async () => {
      const { ends, messageEnds } = await noticedAfter(({ alice }) => withholdsReceipts(prisma, alice.id));
      expect(Math.round((ends - messageEnds) / MINUTE)).toBe(1);
    });
  });

  describe('la modification d’un message', () => {
    const edits: ReadonlyArray<[string, (world: World) => { method: 'PUT' | 'PATCH'; url: string; payload: object }]> = [
      ['PUT /conversations/:id/messages/:id', ({ conv, sent }) => ({ method: 'PUT', url: `/conversations/${conv.id}/messages/${sent.id}`, payload: { content: 'corrigé' } })],
      ['PATCH /messages/:id', ({ sent }) => ({ method: 'PATCH', url: `/messages/${sent.id}`, payload: { content: 'corrigé' } })],
      ['PUT /messages/:id', ({ sent }) => ({ method: 'PUT', url: `/messages/${sent.id}`, payload: { content: 'corrigé' } })],
    ];

    it.each(edits)('%s : ni la réponse ni la diffusion ne disent quand l’autre a reçu', async (_door, request) => {
      const world = await inDirect();
      await withholdsReceipts(prisma, world.alice.id);
      const { status, text } = await call(world.alice.id, request(world));
      const broadcast = emitted.filter(({ event }) => event === 'message:edited').map(({ payload }) => JSON.stringify(payload));
      expect({ status, diffusions: broadcast.length > 0 }).toEqual({ status: 200, diffusions: true });
      for (const said of [text, ...broadcast]) {
        expect(said).not.toContain(iso(world.sent.lifetimeStartedAt));
        expect(said).not.toContain(iso(world.sent.lifetimeEndsAt));
      }
    });
  });
});
