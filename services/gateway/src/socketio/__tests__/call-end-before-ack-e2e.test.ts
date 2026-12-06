/**
 * UN RACCROCHÉ AVANT L'ACCUSÉ DE `call:initiate` (#3575), côté passerelle.
 *
 * L'appelant ne connaît le `callId` qu'à l'accusé ; s'il a raccroché avant,
 * le client (web : `apps/web/src/lib/calls/engine.ts`, `start`) émet
 * `call:end { callId }` dès que l'accusé arrive. Ce `call:end` atteint une
 * session encore SONNANTE, que l'appelé n'a jamais rejointe : il n'est que
 * dans sa room personnelle.
 *
 * Vraies sockets Socket.IO, validation Zod et rooms réelles ; seul le service
 * métier est une doublure à états (ringing → missed, puis
 * `CallAlreadyEndedError` au second `call:end`, comme `CallService.endCall`
 * — dont les transitions réelles sont tenues par `CallService.test.ts` :
 * « resolves a pre-answer end (still ringing) as missed » et « duplicate
 * call:end »). Ce témoin verrouille la COUTURE : l'appelé sonnant apprend la
 * fin une fois, et un doublon de `call:end` ne rediffuse rien.
 */

import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { createServer, Server as HTTPServer } from 'http';
import { AddressInfo } from 'net';
import { Server as SocketIOServer } from 'socket.io';
import { io as ioClient, Socket as ClientSocket } from 'socket.io-client';
import { CallEventsHandler } from '../CallEventsHandler';
import { getSocketRateLimiter } from '../../utils/socket-rate-limiter';
import { CallAlreadyEndedError, type CallService } from '../../services/CallService';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { openCallRingTables } from '../../__tests__/helpers/call-ring-policy-tables';

const CALL_ID = '507f1f77bcf86cd799439041';
const CONV_ID = '507f1f77bcf86cd799439042';
const CALLER = 'user-caller';
const CALLEE = 'user-callee';

const callerRow = {
  id: 'cp-caller',
  callSessionId: CALL_ID,
  participantId: 'p-caller',
  role: 'initiator',
  joinedAt: new Date(),
  leftAt: null,
  isAudioEnabled: true,
  isVideoEnabled: false,
  connectionQuality: null,
  participant: { userId: CALLER, displayName: 'Caller', user: { username: 'caller', displayName: 'Caller', avatar: null } },
};

const state = { status: 'ringing', endCalls: [] as Array<{ callId: string; reason?: string }> };

const sessionView = () => ({
  id: CALL_ID,
  conversationId: CONV_ID,
  mode: 'p2p',
  status: state.status,
  metadata: { type: 'audio' },
  initiatorId: CALLER,
  answeredAt: null,
  endReason: state.status === 'ringing' ? null : 'missed',
  duration: 0,
  initiator: { id: CALLER, username: 'caller', displayName: 'Caller', avatar: null },
  participants: [callerRow],
});

const callServiceStub = {
  initiateCall: async () => {
    state.status = 'ringing';
    return sessionView();
  },
  getCallSession: async () => sessionView(),
  generateIceServers: () => [],
  getIceServerTtl: () => 86400,
  scheduleRingingTimeout: () => undefined,
  clearRingingTimeout: () => undefined,
  updateCallStatus: async () => undefined,
  createCallSummaryMessage: async () => null,
  createLiveCallMessage: async () => null,
  persistCallStats: async () => undefined,
  endCall: async (callId: string, _userId: string, _participantId: unknown, _isAnonymous: unknown, reason?: string) => {
    state.endCalls.push({ callId, reason });
    if (state.status !== 'ringing') throw new CallAlreadyEndedError('missed');
    state.status = 'missed';
    return sessionView();
  },
  resolveEndReason: (reason?: string) => (reason === 'rejected' ? 'rejected' : reason === 'missed' ? 'missed' : 'completed'),
} as unknown as CallService;

const prismaStub = {
  ...openCallRingTables(),
  participant: {
    findFirst: async () => ({ id: 'p-caller' }),
    findMany: async () => [{ userId: CALLER }, { userId: CALLEE }],
  },
  callSession: {
    findUnique: async () => ({ conversationId: CONV_ID, status: state.status, conversation: { encryptionMode: null }, invitedUserIds: [] }),
  },
  user: { findMany: async () => [] },
} as unknown as PrismaClient;

function connectClient(port: number, userId: string): Promise<ClientSocket> {
  const socket = ioClient(`http://localhost:${port}`, { transports: ['websocket'], auth: { userId } });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('connect timeout')), 5_000);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
  });
}

function nextEvent<T = unknown>(socket: ClientSocket, event: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), 5_000);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

const emitWithAck = <T>(socket: ClientSocket, event: string, payload: unknown): Promise<T> =>
  new Promise<T>((resolve) => socket.emit(event, payload, resolve));

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('call:end émis à l’accusé d’un appel déjà raccroché (#3575)', () => {
  let httpServer: HTTPServer;
  let io: SocketIOServer;
  let handler: CallEventsHandler;
  let caller: ClientSocket;
  let callee: ClientSocket;

  beforeAll(async () => {
    httpServer = createServer();
    io = new SocketIOServer(httpServer);
    handler = new CallEventsHandler(prismaStub, callServiceStub);
    const userBySocket = new Map<string, string>();
    io.on('connection', (socket) => {
      const userId = socket.handshake.auth.userId as string;
      userBySocket.set(socket.id, userId);
      void socket.join(ROOMS.user(userId));
      handler.setupCallEvents(socket, io, (socketId) => userBySocket.get(socketId));
    });
    const port = await new Promise<number>((resolve) => {
      httpServer.listen(0, () => resolve((httpServer.address() as AddressInfo).port));
    });
    caller = await connectClient(port, CALLER);
    callee = await connectClient(port, CALLEE);
  });

  afterAll(async () => {
    for (const c of [caller, callee]) c?.disconnect();
    handler?.destroy();
    getSocketRateLimiter().destroy();
    io?.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  it('l’appelé qui sonne apprend la fin UNE fois, et le doublon de call:end ne rediffuse rien', async () => {
    const endedAtCallee: Array<{ callId: string }> = [];
    callee.on(CALL_EVENTS.ENDED, (payload: { callId: string }) => endedAtCallee.push(payload));

    const ring = nextEvent<{ callId: string }>(callee, CALL_EVENTS.INITIATED);
    const initiateAck = await emitWithAck<{ success: boolean; data?: { callId: string } }>(caller, CALL_EVENTS.INITIATE, { conversationId: CONV_ID, type: 'audio' });
    expect(initiateAck.success).toBe(true);
    expect((await ring).callId).toBe(CALL_ID);

    const callId = initiateAck.data?.callId as string;
    const endAck = await emitWithAck<{ success: boolean }>(caller, CALL_EVENTS.END, { callId });
    expect(endAck.success).toBe(true);
    await settle(300);

    expect(state.status).toBe('missed');
    expect(state.endCalls).toEqual([{ callId: CALL_ID, reason: undefined }]);
    expect(endedAtCallee.map((event) => event.callId)).toEqual([CALL_ID]);

    const duplicateAck = await emitWithAck<{ success: boolean }>(caller, CALL_EVENTS.END, { callId });
    expect(duplicateAck.success).toBe(true);
    await settle(300);

    expect(state.endCalls).toHaveLength(2);
    expect(endedAtCallee).toHaveLength(1);
  }, 20_000);
});
