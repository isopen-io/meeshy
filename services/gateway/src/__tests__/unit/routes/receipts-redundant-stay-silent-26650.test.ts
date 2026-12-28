/**
 * Un accusé qui ne change rien ne diffuse rien (#26650).
 *
 * Les versions installées d'iOS et d'Android postent `mark-as-received` à chaque message reçu et à chaque ouverture de
 * fil, alors que la remise automatique l'a déjà gravée : chaque appel rediffusait `read-status:updated` à toute la
 * conversation, avec les coches que chacun avait déjà. Une passerelle qui se tait les soulage sans mise à jour.
 *
 * La vraie route et le vrai `MessageReadStatusService`, sur une base en mémoire : ce qui a changé se juge sur ce que
 * l'écriture a laissé, jamais sur un compte doublé.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { conversationReceiptsRoutes } from '../../../routes/conversations/receipts';
import { registerMessagesRoutes } from '../../../routes/conversations/messages';
import messageReadStatusRoutes from '../../../routes/message-read-status';
import { MessageReadStatusService } from '../../../services/MessageReadStatusService';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import { bloodBondWorld, sangRelation, type WorldPrivacy } from '../../helpers/blood-bond-world';
import { makeChainableIO } from '../../helpers/chainable-io';
import { FakePrismaStore, nextFakeObjectId } from '../../support/fakePrismaStore';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

jest.mock('../../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }, logError: jest.fn(), logInfo: jest.fn(), logWarn: jest.fn() }));

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn().mockImplementation(() => ({ markConversationNotificationsAsRead: async () => 0 })),
}));

const READER = { participant: '507f1f77bcf86cd799439711', user: '507f1f77bcf86cd799439712' };
const AUTHOR = { participant: '507f1f77bcf86cd799439713', user: '507f1f77bcf86cd799439714' };
const PEER = { participant: '507f1f77bcf86cd799439715', user: '507f1f77bcf86cd799439716' };
/** Un invité de lien n'a pas de compte : sa ligne `Participant` est sa seule identité. */
const GUEST = { participant: '507f1f77bcf86cd799439717', user: null };
const CONVERSATION = '507f1f77bcf86cd799439701';
const GHOST = { showReadReceipts: false, showDeliveryReceipts: false };

const asReader = async (request: { authContext?: unknown; headers: Record<string, unknown> }) => {
  request.authContext = request.headers['x-session-token']
    ? { userId: GUEST.participant, participantId: GUEST.participant, type: 'anonymous', isAuthenticated: true, isAnonymous: true, hasFullAccess: false }
    : { userId: READER.user, type: 'registered', isAuthenticated: true, isAnonymous: false, hasFullAccess: true };
};
jest.mock('../../../middleware/auth', () => ({ createUnifiedAuthMiddleware: () => asReader }));

/** La fenêtre de deux secondes où un accusé identique n'atteint même pas la base. */
const pastDedupWindow = () =>
  (MessageReadStatusService as unknown as { recentActionCache: Map<string, number> }).recentActionCache.clear();

type Scene = { readonly privacy?: WorldPrivacy; readonly bonded?: boolean; readonly withGuest?: boolean };

async function openConversation({ privacy, bonded, withGuest }: Scene = {}) {
  const store = new FakePrismaStore();
  const people = [READER, AUTHOR, PEER];
  [...people, ...(withGuest ? [GUEST] : [])].forEach(({ participant, user }) => store.seed('participant', {
    id: participant, conversationId: CONVERSATION, userId: user, isActive: true, bannedAt: null, role: 'member',
    joinedAt: new Date('2020-01-01T00:00:00Z'), shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, user: null,
  }));
  const world = bloodBondWorld({
    users: people.map(({ user }) => ({ id: user })),
    relations: bonded ? [sangRelation(READER.user, AUTHOR.user)] : [],
    privacy,
  });
  const stored = store.asPrismaClient() as Record<string, object>;
  const accounts = { ...world.prisma, user: { ...world.prisma.user, findFirst: async () => null } };
  const cursorOutage = { active: false };
  const prisma = new Proxy({}, {
    get: (_target, model: string) => {
      if (model in accounts) return Reflect.get(accounts, model);
      if (model !== 'conversationReadCursor' || !cursorOutage.active) return stored[model];
      return Object.assign(Object.create(stored[model]), { findUnique: async () => { throw new Error('base indisponible'); } });
    },
  });
  const io = makeChainableIO();
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('socketIOHandler', { getManager: () => ({ getIO: () => io }) } as never);
  await app.register(conversationReceiptsRoutes);
  await app.register(messageReadStatusRoutes);
  registerMessagesRoutes(app, prisma as never, {} as never, asReader as never, asReader as never);
  await app.ready();

  const isServed = (send: { rooms: string[]; excepts: string[] }, room: string) =>
    !send.excepts.includes(room) && (send.rooms.includes(room) || send.rooms.includes(ROOMS.conversation(CONVERSATION)));
  return {
    app,
    cursorOutage,
    service: new MessageReadStatusService(prisma as never),
    write: (minute: number): string => {
      const id = nextFakeObjectId();
      store.seed('message', { id, conversationId: CONVERSATION, senderId: AUTHOR.participant, deletedAt: null, createdAt: new Date(Date.UTC(2026, 11, 20, 10, minute)) });
      return id;
    },
    deliveredTo: ({ participant }: { readonly participant: string }) =>
      store.rows('messageStatusEntry').filter((row) => row.participantId === participant && row.deliveredAt).map((row) => row.messageId),
    receiptsTo: ({ user }: { readonly user: string }) =>
      io._sendsFor(SERVER_EVENTS.READ_STATUS_UPDATED).filter((send) => isServed(send, ROOMS.user(user))).map((send) => send.payload as { type: string; summary: { messageId?: string; deliveredCount: number; readCount: number } }),
    badges: () => io._sendsFor(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED).map((send) => ({ rooms: send.rooms, unreadCount: (send.payload as { unreadCount: number }).unreadCount })),
  };
}

const post = (app: FastifyInstance, door: string, payload: object = {}) =>
  app.inject({ method: 'POST', url: `/conversations/${CONVERSATION}/${door}`, headers: { authorization: 'Bearer test-token' }, payload });

describe('un accusé qui ne change rien ne diffuse rien (#26650)', () => {
  beforeEach(() => {
    pastDedupWindow();
    clearPrivacyPreferencesCache();
  });

  describe.each([
    ['receipts', { type: 'received' }],
    ['mark-as-received', {}],
  ] as const)('POST …/%s', (door, payload) => {
    it('deux accusés identiques de suite : une seule diffusion', async () => {
      const { app, write, receiptsTo } = await openConversation();
      write(1);

      const first = await post(app, door, payload);
      const second = await post(app, door, payload);
      pastDedupWindow();
      const later = await post(app, door, payload);

      expect([first, second, later].map((response) => response.statusCode)).toEqual([200, 200, 200]);
      expect(receiptsTo(AUTHOR)).toHaveLength(1);
      expect(receiptsTo(PEER)).toHaveLength(1);
      expect(receiptsTo(AUTHOR)[0].summary.deliveredCount).toBe(1);
    });

    it('un accusé qui avance le curseur : une diffusion', async () => {
      const { app, write, receiptsTo } = await openConversation();
      write(1);
      await post(app, door, payload);
      const arrived = write(2);

      await post(app, door, payload);

      expect(receiptsTo(AUTHOR)).toHaveLength(2);
      expect(receiptsTo(AUTHOR)[1].summary).toMatchObject({ messageId: arrived, deliveredCount: 1 });
    });

    it('un curseur illisible : la diffusion part, comme avant', async () => {
      const { app, write, receiptsTo, cursorOutage } = await openConversation();
      write(1);
      await post(app, door, payload);
      cursorOutage.active = true;

      await post(app, door, payload);

      expect(receiptsTo(AUTHOR)).toHaveLength(2);
    });
  });

  it('un push déjà acquitté et rejoué ne rediffuse pas la remise de son message', async () => {
    const { app, write, receiptsTo } = await openConversation();
    const messageIds = [write(1)];

    await post(app, 'receipts', { type: 'delivered', messageIds });
    await post(app, 'receipts', { type: 'delivered', messageIds });

    expect(receiptsTo(AUTHOR)).toHaveLength(1);
  });

  describe('une lecture', () => {
    it.each([
      ['les messages affichés', (id: string) => ({ type: 'read', messageIds: [id] })],
      ['la position atteinte', (id: string) => ({ type: 'read', caughtUpToMessageId: id })],
    ] as const)('rejouée avec %s : les autres n’en reçoivent qu’une, la pastille du lecteur se recale aux deux', async (_label, body) => {
      const { app, write, receiptsTo, badges } = await openConversation();
      const read = body(write(1));

      await post(app, 'receipts', read);
      await post(app, 'receipts', read);

      expect(receiptsTo(AUTHOR)).toHaveLength(1);
      expect(receiptsTo(PEER)).toHaveLength(1);
      expect(receiptsTo(READER)).toHaveLength(1);
      expect(badges()).toEqual([
        { rooms: [ROOMS.user(READER.user)], unreadCount: 0 },
        { rooms: [ROOMS.user(READER.user)], unreadCount: 0 },
      ]);
    });

    it('après « marquer non lu », relire avance le curseur sans rien graver : la lecture se diffuse', async () => {
      const { app, write, receiptsTo, badges } = await openConversation();
      const read = { type: 'read', messageIds: [write(1)] };
      await post(app, 'receipts', read);
      await post(app, 'mark-unread');

      const again = await post(app, 'receipts', read);

      expect(again.json().data).toEqual({ type: 'read', markedCount: 0, unreadCount: 0 });
      expect(receiptsTo(AUTHOR)).toHaveLength(2);
      expect(badges().map(({ unreadCount }) => unreadCount)).toEqual([0, 1, 0]);
    });
  });

  it.each(['receipts', 'mark-as-received'])('la remise automatique a déjà parlé : l’accusé des versions installées (…/%s) se tait', async (door) => {
    const { app, write, receiptsTo, service } = await openConversation();
    await service.markMessagesAsReceived(READER.participant, CONVERSATION, write(1));
    await new Promise((resolve) => setTimeout(resolve, 5));

    await post(app, door, door === 'receipts' ? { type: 'received' } : {});

    expect(receiptsTo(AUTHOR)).toHaveLength(0);
  });

  describe('ouvrir un fil, comme une version installée : sa page de messages, puis son accusé', () => {
    const open = (app: FastifyInstance, headers: Record<string, string> = { authorization: 'Bearer test-token' }) =>
      app.inject({ method: 'GET', url: `/conversations/${CONVERSATION}/messages`, headers });
    const written = () => new Promise((resolve) => setTimeout(resolve, 50));

    it('la page grave la remise et le dit à l’auteur, l’accusé qui la suit n’ajoute rien', async () => {
      const { app, write, receiptsTo } = await openConversation();
      const arrived = write(1);

      expect((await open(app)).statusCode).toBe(200);
      await written();
      expect(receiptsTo(AUTHOR).map(({ type, summary }) => ({ type, messageId: summary.messageId, delivered: summary.deliveredCount })))
        .toEqual([{ type: 'received', messageId: arrived, delivered: 1 }]);

      await post(app, 'mark-as-received');
      expect(receiptsTo(AUTHOR)).toHaveLength(1);
    });

    it('l’invité d’un lien est nommé par sa participation, jamais par un compte', async () => {
      const { app, write, receiptsTo } = await openConversation({ withGuest: true });
      const arrived = write(1);

      expect((await open(app, { 'x-session-token': 'guest-token' })).statusCode).toBe(200);
      await written();

      expect(receiptsTo(AUTHOR)).toEqual([
        expect.objectContaining({ type: 'received', participantId: GUEST.participant, userId: null, summary: expect.objectContaining({ messageId: arrived, deliveredCount: 1 }) }),
      ]);
    });

    it('un fantôme ouvre son fil : sa remise se grave, et personne ne l’apprend', async () => {
      const { app, write, receiptsTo, deliveredTo } = await openConversation({ privacy: { [READER.user]: GHOST } });
      const arrived = write(1);

      expect((await open(app)).statusCode).toBe(200);
      await written();

      expect(deliveredTo(READER)).toEqual([arrived]);
      expect([...receiptsTo(AUTHOR), ...receiptsTo(PEER)]).toEqual([]);
    });

    it('rouvrir un fil déjà remis ne dit rien', async () => {
      const { app, write, receiptsTo } = await openConversation();
      write(1);
      await post(app, 'mark-as-received');

      expect((await open(app)).statusCode).toBe(200);
      await written();
      await post(app, 'mark-as-received');

      expect(receiptsTo(AUTHOR)).toHaveLength(1);
    });
  });

  it('la réponse HTTP d’un accusé redondant reste celle que les versions installées décodent', async () => {
    const { app, write } = await openConversation();
    write(1);
    await post(app, 'receipts', { type: 'received' });

    const collection = await post(app, 'receipts', { type: 'received' });
    const alias = await post(app, 'mark-as-received');

    expect(collection.json()).toMatchObject({ success: true, data: { type: 'received', markedCount: 0, unreadCount: 1 } });
    expect(alias.json()).toMatchObject({ success: true, data: { markedCount: 0 } });
  });

  it('un fantôme déjà remis se dit encore à son Sang, et à personne d’autre', async () => {
    const { app, write, receiptsTo } = await openConversation({ privacy: { [READER.user]: GHOST }, bonded: true });
    write(1);

    await post(app, 'receipts', { type: 'received' });
    await post(app, 'receipts', { type: 'received' });

    expect(receiptsTo(AUTHOR)).toHaveLength(2);
    expect(receiptsTo(PEER)).toHaveLength(0);
  });
});
