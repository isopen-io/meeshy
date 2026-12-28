/**
 * « Épie la conversation » (#26256) — de VRAIES sockets Socket.IO autour des
 * vrais `ConversationPeekingHandler` et `ConversationViewingHandler`, câblés
 * comme dans `MeeshySocketIOManager`. Seule la base est stubée.
 *
 *   Bob épie                 ──peeking:start──▶ Alice, jamais les appareils de Bob, jamais Mallory (bloquée)
 *   Carol se connecte        ──peeking:snapshot [Bob]──▶ Carol
 *   Bob ouvre                ──peeking:stop puis viewing:start──▶ Alice
 *   Bob épie puis disparaît  ──peeking:stop──▶ Alice
 *
 * @jest-environment node
 */
import { withBlockRawRead } from '../../__tests__/helpers/block-raw-read';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createServer, type Server as HTTPServer } from 'http';
import type { AddressInfo } from 'net';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { CLIENT_EVENTS, ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ConversationPeekingHandler } from '../handlers/ConversationPeekingHandler';
import { ConversationViewingHandler } from '../handlers/ConversationViewingHandler';
import { getSocketRateLimiter } from '../../utils/socket-rate-limiter';
import { closeConversationScreen, expireConversationRooms } from '../conversationRooms';
import type { SocketUser } from '../utils/socket-helpers';

const CONV = '507f1f77bcf86cd799439021';
const ALICE = '507f1f77bcf86cd7994391a1';
const BOB = '507f1f77bcf86cd7994391b2';
const CAROL = '507f1f77bcf86cd7994391c3';
const MALLORY = '507f1f77bcf86cd7994391d4';
const DAVE = '507f1f77bcf86cd7994391e5';
const MEMBERS = [ALICE, BOB, CAROL, MALLORY];

const prismaStub = {
  conversation: { findUnique: async () => null },
  participant: {
    findFirst: async ({ where }: { where: { userId?: string; conversationId?: string } }) =>
      where.conversationId === CONV && MEMBERS.includes(where.userId ?? '')
        ? { id: `p-${where.userId}`, displayName: where.userId, nickname: null }
        : null,
  },
  user: withBlockRawRead({
    findUnique: async ({ where }: { where: { id: string } }) => ({ blockedUserIds: where.id === BOB ? [MALLORY] : [] }),
    findMany: async ({ where }: { where: { blockedUserIds?: { has?: string } } }) =>
      where.blockedUserIds?.has === MALLORY ? [{ id: BOB }] : [],
  }),
} as unknown as PrismaClient;

type Received = { readonly event: string; readonly data: unknown };

describe('« Épie la conversation » — e2e sur de vraies sockets', () => {
  let httpServer: HTTPServer;
  let io: SocketIOServer;
  let port: number;
  const clients: ClientSocket[] = [];

  beforeAll(async () => {
    httpServer = createServer();
    io = new SocketIOServer(httpServer);
    const connectedUsers = new Map<string, SocketUser>();
    const socketToUser = new Map<string, string>();
    const deps = {
      io: io as never,
      prisma: prismaStub,
      privacyPreferencesService: { shouldShowOnlineStatus: async () => true, shouldShareTrace: async () => true },
      connectedUsers,
      socketToUser,
    };
    const later: { peeking?: ConversationPeekingHandler } = {};
    const viewing = new ConversationViewingHandler({ ...deps, onOpened: opening => later.peeking?.opened(opening), onClosed: ids => later.peeking?.closed(ids) });
    const peeking = new ConversationPeekingHandler({ ...deps, viewing });
    later.peeking = peeking;

    io.on('connection', async socket => {
      const userId = socket.handshake.auth.userId as string;
      viewing.listen(socket as never);
      peeking.listen(socket as never);
      socket.on(CLIENT_EVENTS.CONVERSATION_LEAVE, () => closeConversationScreen(socket as never, CONV));
      connectedUsers.set(userId, { id: userId, socketId: socket.id, isAnonymous: false, language: 'fr' } as SocketUser);
      socketToUser.set(socket.id, userId);
      await socket.join(MEMBERS.includes(userId) ? [ROOMS.user(userId), ROOMS.conversation(CONV)] : [ROOMS.user(userId)]);
      socket.emit(SERVER_EVENTS.AUTHENTICATED, { success: true, user: { id: userId } });
      await peeking.afterAuthentication(socket as never);
    });
    await new Promise<void>(resolve => {
      httpServer.listen(0, () => {
        port = (httpServer.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    clients.forEach(client => client.disconnect());
    getSocketRateLimiter().destroy();
    io?.close();
    await new Promise<void>(resolve => httpServer.close(() => resolve()));
  });

  const connect = async (userId: string) => {
    const socket = ioClient(`http://localhost:${port}`, { transports: ['websocket'], auth: { userId }, autoConnect: false });
    const received: Received[] = [];
    socket.onAny((event: string, data: unknown) => {
      if (/^(peeking|viewing):(start|stop|snapshot)$/.test(event)) received.push({ event, data });
    });
    const authenticated = new Promise<void>(resolve => socket.once(SERVER_EVENTS.AUTHENTICATED, () => resolve()));
    socket.connect();
    await authenticated;
    clients.push(socket);
    return { socket, received };
  };
  const settle = () => new Promise(resolve => setTimeout(resolve, 200));

  it('les membres voient l’épiage tant qu’il dure, l’ouverture le remplace, la disparition l’éteint', async () => {
    const alice = await connect(ALICE);
    const mallory = await connect(MALLORY);
    const bob = await connect(BOB);
    const bobTablet = await connect(BOB);
    const seen = { userId: BOB, conversationId: CONV };

    bob.socket.emit(CLIENT_EVENTS.PEEKING_START, { conversationId: CONV });
    await settle();
    const carol = await connect(CAROL);
    const lateMallory = await connect(MALLORY);
    await settle();
    expect(carol.received).toEqual([{ event: SERVER_EVENTS.PEEKING_SNAPSHOT, data: { conversationId: CONV, userIds: [BOB] } }]);

    bobTablet.socket.emit(CLIENT_EVENTS.VIEWING_START, { conversationId: CONV });
    await settle();
    bobTablet.socket.emit(CLIENT_EVENTS.VIEWING_STOP, { conversationId: CONV });
    await settle();
    bobTablet.socket.emit(CLIENT_EVENTS.PEEKING_START, { conversationId: CONV });
    await settle();
    bob.socket.disconnect();
    bobTablet.socket.disconnect();
    await settle();

    expect(alice.received).toEqual([
      { event: SERVER_EVENTS.PEEKING_START, data: seen },
      { event: SERVER_EVENTS.PEEKING_STOP, data: seen },
      { event: SERVER_EVENTS.VIEWING_START, data: seen },
      { event: SERVER_EVENTS.VIEWING_STOP, data: seen },
      { event: SERVER_EVENTS.PEEKING_START, data: seen },
      { event: SERVER_EVENTS.PEEKING_STOP, data: seen },
    ]);
    const peeksOf = ({ received }: { received: readonly Received[] }) => received.filter(({ event }) => event.startsWith('peeking:'));
    expect([mallory, lateMallory, bob, bobTablet].flatMap(peeksOf)).toEqual([]);
  });

  it('un membre qui a fermé le fil et revient à sa liste voit 👀 naître et finir ; un étranger ou un membre retiré, jamais', async () => {
    const seen = { userId: BOB, conversationId: CONV };
    const bob = await connect(BOB);
    const alice = await connect(ALICE);
    const carol = await connect(CAROL);
    const mallory = await connect(MALLORY);
    const outsider = await connect(DAVE);
    [alice, carol, mallory, outsider].forEach(({ socket }) => socket.emit(CLIENT_EVENTS.CONVERSATION_LEAVE, { conversationId: CONV }));
    await settle();
    const removed = await io.in(ROOMS.user(CAROL)).fetchSockets();
    await Promise.all(removed.map(socket => expireConversationRooms(socket, CONV)));

    bob.socket.emit(CLIENT_EVENTS.PEEKING_START, { conversationId: CONV });
    await settle();
    bob.socket.emit(CLIENT_EVENTS.PEEKING_STOP, { conversationId: CONV });
    await settle();
    expect(alice.received).toEqual([
      { event: SERVER_EVENTS.PEEKING_START, data: seen },
      { event: SERVER_EVENTS.PEEKING_STOP, data: seen },
    ]);
    expect([carol, mallory, outsider].flatMap(({ received }) => received)).toEqual([]);
  });

  it('un membre qui ferme le fil PENDANT l’épiage en reçoit la fin', async () => {
    const bob = await connect(BOB);
    const alice = await connect(ALICE);
    bob.socket.emit(CLIENT_EVENTS.PEEKING_START, { conversationId: CONV });
    await settle();
    alice.socket.emit(CLIENT_EVENTS.CONVERSATION_LEAVE, { conversationId: CONV });
    await settle();
    bob.socket.disconnect();
    await settle();
    expect(alice.received.map(({ event }) => event)).toEqual([SERVER_EVENTS.PEEKING_START, SERVER_EVENTS.PEEKING_STOP]);
  });
});
