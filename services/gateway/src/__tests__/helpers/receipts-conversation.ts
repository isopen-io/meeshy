/**
 * Une conversation de trois personnes sur la vraie route des accusés, la vraie page de messages et le vrai
 * `MessageReadStatusService`, au-dessus d'une base en mémoire (#26650). Ce que chacun reçoit se lit sur ce qui est parti.
 *
 * L'appelant double `middleware/auth` par `asReader` (`jest.mock` ne se partage pas).
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { conversationReceiptsRoutes } from '../../routes/conversations/receipts';
import { registerMessagesRoutes } from '../../routes/conversations/messages';
import messageReadStatusRoutes from '../../routes/message-read-status';
import { MessageReadStatusService } from '../../services/MessageReadStatusService';
import { bloodBondWorld, sangRelation, type WorldPrivacy } from './blood-bond-world';
import { makeChainableIO } from './chainable-io';
import { FakePrismaStore, nextFakeObjectId } from '../support/fakePrismaStore';

export const READER = { participant: '507f1f77bcf86cd799439711', user: '507f1f77bcf86cd799439712' };
export const AUTHOR = { participant: '507f1f77bcf86cd799439713', user: '507f1f77bcf86cd799439714' };
export const PEER = { participant: '507f1f77bcf86cd799439715', user: '507f1f77bcf86cd799439716' };
/** Un invité de lien n'a pas de compte : sa ligne `Participant` est sa seule identité. */
export const GUEST = { participant: '507f1f77bcf86cd799439717', user: null };
export const CONVERSATION = '507f1f77bcf86cd799439701';
export const GHOST = { showReadReceipts: false, showDeliveryReceipts: false };

const account = (userId: string) => ({ userId, type: 'registered', isAuthenticated: true, isAnonymous: false, hasFullAccess: true });

/** Le jeton dit qui parle : l'auteur sous `AUTHOR_TOKEN`, l'invité sous une session, le lecteur sinon. */
export const AUTHOR_TOKEN = 'Bearer author-token';
export const asReader = async (request: { authContext?: unknown; headers: Record<string, unknown> }) => {
  request.authContext = request.headers['x-session-token']
    ? { userId: GUEST.participant, participantId: GUEST.participant, type: 'anonymous', isAuthenticated: true, isAnonymous: true, hasFullAccess: false }
    : account(request.headers.authorization === AUTHOR_TOKEN ? AUTHOR.user : READER.user);
};

/** La fenêtre de deux secondes où un accusé identique n'atteint même pas la base. */
export const pastDedupWindow = () =>
  (MessageReadStatusService as unknown as { recentActionCache: Map<string, number> }).recentActionCache.clear();

export type Receipt = { readonly type: string; readonly participantId: string; readonly summary: { readonly messageId?: string; readonly deliveredCount: number; readonly readCount: number } };

type Query = (args: Record<string, any>) => Promise<unknown>;
type Table = Readonly<Record<string, Query>>;
export type Scene = { readonly privacy?: WorldPrivacy; readonly bonded?: boolean; readonly withGuest?: boolean };

export async function openConversation({ privacy, bonded, withGuest }: Scene = {}) {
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
  const accounts = { ...world.prisma, user: { ...world.prisma.user, findFirst: async () => null } };
  const stored = store.asPrismaClient() as Record<string, Table>;
  const tables = new Proxy({} as Record<string, Table>, {
    get: (_target, model: string) => (model in accounts ? Reflect.get(accounts, model) : stored[model]),
  });
  const incidents = new Map<string, Table>();
  const prisma = new Proxy({}, {
    get: (_target, model: string) =>
      incidents.has(model) ? Object.assign(Object.create(tables[model]), incidents.get(model)) : tables[model],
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
    io,
    prisma,
    service: new MessageReadStatusService(prisma as never),
    /** La base répond autrement sur ces requêtes d'un modèle, jusqu'à l'appel de la fonction rendue. */
    disturb: (model: string, incident: (table: Table) => Table): (() => void) => {
      incidents.set(model, incident(tables[model]));
      return () => { incidents.delete(model); };
    },
    write: (minute: number, more: Record<string, unknown> = {}): string => {
      const id = nextFakeObjectId();
      store.seed('message', { id, conversationId: CONVERSATION, senderId: AUTHOR.participant, deletedAt: null, createdAt: new Date(Date.UTC(2026, 11, 20, 10, minute)), ...more });
      return id;
    },
    deliveredTo: ({ participant }: { readonly participant: string }) =>
      store.rows('messageStatusEntry').filter((row) => row.participantId === participant && row.deliveredAt).map((row) => row.messageId),
    readBy: ({ participant }: { readonly participant: string }) =>
      store.rows('messageStatusEntry').filter((row) => row.participantId === participant && row.readAt).map((row) => row.messageId),
    receiptsTo: ({ user }: { readonly user: string }) =>
      io._sendsFor(SERVER_EVENTS.READ_STATUS_UPDATED).filter((send) => isServed(send, ROOMS.user(user))).map((send) => send.payload as Receipt),
    badges: () => io._sendsFor(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED).map((send) => ({ rooms: send.rooms, unreadCount: (send.payload as { unreadCount: number }).unreadCount })),
  };
}

export const post = (app: FastifyInstance, door: string, payload: object = {}) =>
  app.inject({ method: 'POST', url: `/conversations/${CONVERSATION}/${door}`, headers: { authorization: 'Bearer test-token' }, payload });

export const openThread = (app: FastifyInstance, headers: Record<string, string> = { authorization: 'Bearer test-token' }) =>
  app.inject({ method: 'GET', url: `/conversations/${CONVERSATION}/messages`, headers });

/** La page de messages grave sa remise après avoir répondu. */
export const settled = (ms = 50) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
