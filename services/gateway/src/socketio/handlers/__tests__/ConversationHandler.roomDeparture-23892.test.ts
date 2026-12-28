/**
 * #23892 — un départ DÉLIBÉRÉ du salon du fil est un fait de joignabilité.
 *
 * `socketReachability.ts` énonce la loi : « un compte est joignable pour une
 * conversation dès qu'UNE de ses sockets est dans la room ». Les deux seuls
 * écrivains de cette loi étaient des ÉCHECS de jonction (`AuthHandler`,
 * `midSessionRoomAdmission`) — et il existe un troisième chemin pour SORTIR
 * d'une room, que rien n'inscrivait : `socket.leave(room)`, émis par les deux
 * clients mobiles à la fermeture du dernier écran de la conversation.
 *
 * Les trois témoins ci-dessous sont les trois moments de ce fait, et le
 * TROISIÈME est celui qui compte le plus : un marqueur qui ne s'EFFACE pas
 * enfilerait pour toujours, ce qui est pire que de ne rien marquer.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

const mockNormalizeConversationId = jest.fn() as jest.Mock<any>;
const mockValidateSocketEvent = jest.fn() as jest.Mock<any>;
const mockCheckLimit = jest.fn() as jest.Mock<any>;

jest.mock('../../utils/socket-helpers', () => ({
  normalizeConversationId: (...args: unknown[]) => mockNormalizeConversationId(...args),
}));

jest.mock('../../../utils/socket-rate-limiter.js', () => {
  const { limiterModuleDouble } = require('../../../__tests__/helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter.js'),
    probes: { allowed: (...a: unknown[]) => mockCheckLimit(...a) },
  });
});

jest.mock('../../../middleware/validation.js', () => ({
  validateSocketEvent: (...args: unknown[]) => mockValidateSocketEvent(...args),
}));

jest.mock('../../../validation/socket-event-schemas.js', () => ({
  SocketConversationJoinSchema: {},
  SocketConversationLeaveSchema: {},
}));

jest.mock('../../../services/ConversationStatsService', () => ({
  conversationStatsService: { updateOnNewMessage: jest.fn(), getOrCompute: jest.fn() },
}));

jest.mock('../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: { child: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));

import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { ConversationHandler } from '../ConversationHandler';
import { readSocketReachability } from '../../socketReachability';

const CONV_ID = '507f1f77bcf86cd799439011';
const USER_ID = '507f1f77bcf86cd799439012';
const SOCKET_ID = 'socket-xyz';

/**
 * Le namespace est NÉCESSAIRE : `liveSocketsOf` ne dérive l'entrée du compte
 * qu'à partir des sockets qu'il peut LIRE — sans lui, elle rend « je ne sais
 * pas » et l'entrée reste telle quelle. Un double qui l'oublie rend donc un
 * verdict vert sur une entrée jamais écrite.
 */
function makeWorld() {
  const sockets = new Map<string, any>();
  const socket: any = {
    id: SOCKET_ID,
    data: {},
    emit: jest.fn(),
    rooms: new Set<string>([SOCKET_ID, ROOMS.conversation(CONV_ID)]),
    join: jest.fn(async (room: string) => { socket.rooms.add(room); }),
    leave: jest.fn(async (room: string) => { socket.rooms.delete(room); }),
    nsp: { sockets },
  };
  sockets.set(SOCKET_ID, socket);
  const connectedUsers = new Map<string, any>([
    [USER_ID, { id: USER_ID, socketId: SOCKET_ID, isAnonymous: false, language: 'fr', resolvedLanguages: [], userId: USER_ID }],
  ]);
  const handler = new ConversationHandler({
    prisma: {
      conversation: { findUnique: jest.fn<any>().mockResolvedValue({ id: CONV_ID, identifier: 'c' }) },
      participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'participant-1', bannedAt: null, leftAt: null, isActive: true }) },
    } as any,
    connectedUsers,
    socketToUser: new Map([[SOCKET_ID, USER_ID]]),
    userSockets: new Map([[USER_ID, new Set([SOCKET_ID])]]),
    readStatusService: { measureUnreadCount: jest.fn<any>().mockResolvedValue({ count: 0, complete: true }) } as any,
  });
  return { handler, socket, sockets, connectedUsers };
}

beforeEach(() => {
  mockNormalizeConversationId.mockResolvedValue(CONV_ID);
  mockValidateSocketEvent.mockImplementation((_s: unknown, d: unknown) => ({ success: true, data: d }));
  mockCheckLimit.mockResolvedValue(true);
});

describe('#23892 — le départ du salon du fil', () => {
  it('inscrit la conversation quittée sur la SOCKET', async () => {
    const { handler, socket } = makeWorld();

    await handler.handleConversationLeave(socket, { conversationId: CONV_ID });

    expect(readSocketReachability(socket)?.leftConversations?.has(CONV_ID)).toBe(true);
  });

  it("dérive l'entrée du COMPTE, que la file hors ligne lit", async () => {
    const { handler, socket, connectedUsers } = makeWorld();

    await handler.handleConversationLeave(socket, { conversationId: CONV_ID });

    expect(connectedUsers.get(USER_ID)?.leftConversations?.has(CONV_ID)).toBe(true);
  });

  it('EFFACE le fait au retour dans la conversation', async () => {
    const { handler, socket, connectedUsers } = makeWorld();

    await handler.handleConversationLeave(socket, { conversationId: CONV_ID });
    await handler.handleConversationJoin(socket, { conversationId: CONV_ID });

    expect(readSocketReachability(socket)?.leftConversations?.has(CONV_ID) ?? false).toBe(false);
    expect(connectedUsers.get(USER_ID)?.leftConversations?.has(CONV_ID) ?? false).toBe(false);
  });

  it("un SECOND appareil resté dans le salon garde le compte joignable", async () => {
    const { handler, socket, sockets, connectedUsers } = makeWorld();
    const other: any = { id: 'socket-2', data: {}, emit: jest.fn(), join: jest.fn(), leave: jest.fn(), nsp: { sockets } };
    sockets.set('socket-2', other);
    (handler as any).userSockets.set(USER_ID, new Set([SOCKET_ID, 'socket-2']));

    await handler.handleConversationLeave(socket, { conversationId: CONV_ID });

    expect(connectedUsers.get(USER_ID)?.leftConversations?.has(CONV_ID) ?? false).toBe(false);
  });
});

/**
 * #26256 — sortir de la room n'est pas sortir de la conversation : la liste la
 * montre encore, et 👀 s'y lit.
 */
describe('#26256 — le membre qui ferme le fil reste joignable pour sa liste', () => {
  const inRooms = (socket: any) => ({
    open: socket.rooms.has(ROOMS.conversation(CONV_ID)),
    closed: socket.rooms.has(ROOMS.conversationClosed(CONV_ID)),
  });

  it('fermer le fil échange une room contre l’autre, le rouvrir les échange à nouveau', async () => {
    const { handler, socket } = makeWorld();
    await handler.handleConversationLeave(socket, { conversationId: CONV_ID });
    expect(inRooms(socket)).toEqual({ open: false, closed: true });
    await handler.handleConversationLeave(socket, { conversationId: CONV_ID });
    expect(inRooms(socket)).toEqual({ open: false, closed: true });
    await handler.handleConversationJoin(socket, { conversationId: CONV_ID });
    expect(inRooms(socket)).toEqual({ open: true, closed: false });
  });

  it('une socket qui n’était pas dans la room n’y gagne rien', async () => {
    const { handler, socket } = makeWorld();
    socket.rooms.delete(ROOMS.conversation(CONV_ID));
    await handler.handleConversationLeave(socket, { conversationId: CONV_ID });
    expect(inRooms(socket)).toEqual({ open: false, closed: false });
  });
});
