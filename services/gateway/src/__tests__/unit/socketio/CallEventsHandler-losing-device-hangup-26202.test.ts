/**
 * #26202 — refuser ou raccrocher sur l'appareil PERDANT (`call:end`, `call:leave`)
 * ne coupe pas l'appel qu'un autre appareil du compte vient de décrocher.
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

type SyncFn = (...args: unknown[]) => unknown;
type AsyncFn = (...args: unknown[]) => Promise<unknown>;
type SocketHandler = (...args: unknown[]) => unknown;

// ---------------------------------------------------------------------------
// Module-level mocks — must precede all imports
// ---------------------------------------------------------------------------

const mockJoinCall = jest.fn<AsyncFn>();
const mockGenerateIceServers = jest.fn<SyncFn>().mockReturnValue([]);
const mockClearRingingTimeout = jest.fn<SyncFn>();
const mockGetCallSession = jest.fn<AsyncFn>();
const mockUpdateCallStatus = jest.fn<AsyncFn>().mockResolvedValue(undefined);
const mockEndCall = jest.fn<AsyncFn>();
const mockLeaveCall = jest.fn<AsyncFn>();

jest.mock('../../../services/CallService', () => ({
  ...(jest.requireActual('../../../services/CallService') as object),
  CallService: jest.fn().mockImplementation(() => ({
    joinCall: mockJoinCall,
    generateIceServers: mockGenerateIceServers,
    clearRingingTimeout: mockClearRingingTimeout,
    getCallSession: mockGetCallSession,
    updateCallStatus: mockUpdateCallStatus,
    endCall: mockEndCall,
    leaveCall: mockLeaveCall,
    resolveEndReason: jest.fn<SyncFn>().mockImplementation((reason) => reason ?? 'completed'),
    getIceServerTtl: jest.fn<SyncFn>().mockReturnValue(86400),
  })),
}));

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn(),
}));

const mockSendToUser = jest.fn<AsyncFn>().mockResolvedValue(undefined);
jest.mock('../../../services/PushNotificationService', () => ({
  PushNotificationService: jest.fn().mockImplementation(() => ({
    sendToUser: mockSendToUser,
  })),
}));

jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn((_schema: unknown, data: unknown) => ({ success: true, data })),
  isValidationFailure: jest.fn((r: { success: boolean }) => !r.success),
}));

const mockCheckRateLimit = jest.fn<AsyncFn>().mockResolvedValue(true);
jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter'),
    probes: { allowed: mockCheckRateLimit },
    module: { checkSocketRateLimit: jest.fn<AsyncFn>().mockResolvedValue(true) },
  });
});

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

// ---------------------------------------------------------------------------
// Imports after mocks
// ---------------------------------------------------------------------------

import { CallEventsHandler } from '../../../socketio/CallEventsHandler';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { updateManyIn, type MongoDocument } from '../../helpers/mongo-where';
import { resetCacheStore } from '../../../services/CacheStore';
import { LOSING_DEVICE_WINDOW_MS } from '../../../socketio/call-device-holders';
import { withLocalRooms } from '../../helpers/call-room-io';

// ---------------------------------------------------------------------------
// Constants & factories
// ---------------------------------------------------------------------------

const CALLEE_ID = 'user-callee-abc';
const CALLER_ID = 'user-caller-xyz';
const CALL_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439012';
const CALLEE_PARTICIPANT_ROW_ID = 'participant-callee-row-001';
const CALLER_PARTICIPANT_ROW_ID = 'participant-caller-row-002';

const JOIN_DATA = { callId: CALL_ID };

beforeEach(() => resetCacheStore());

function makeCalleeParticipant(leftAt: Date | null = null) {
  return {
    id: CALLEE_PARTICIPANT_ROW_ID,
    callSessionId: CALL_ID,
    participantId: CALLEE_ID,
    participant: { userId: CALLEE_ID, displayName: 'Callee', user: { username: 'callee', avatar: null } },
    role: 'callee',
    joinedAt: new Date(),
    leftAt,
    isAudioEnabled: true,
    isVideoEnabled: false,
    connectionQuality: 'good',
  };
}

function makeCallerParticipant(leftAt: Date | null = null) {
  return {
    id: CALLER_PARTICIPANT_ROW_ID,
    callSessionId: CALL_ID,
    participantId: CALLER_ID,
    participant: { userId: CALLER_ID, displayName: 'Caller', user: { username: 'caller', avatar: null } },
    role: 'caller',
    joinedAt: new Date(),
    leftAt,
    isAudioEnabled: true,
    isVideoEnabled: false,
    connectionQuality: 'good',
  };
}

/** Session shape returned by CallService.joinCall (call:join handler). */
function makeJoinedCallSession(status: 'ringing' | 'active' = 'ringing') {
  return {
    id: CALL_ID,
    conversationId: CONV_ID,
    mode: 'audio',
    status,
    participants: [makeCallerParticipant(null), makeCalleeParticipant(null)],
  };
}

/** Session shape returned by CallService.getCallSession (call:signal handler). */
function makeSignalSession(overrides: Partial<{ answeredAt: Date | null; initiatorId: string }> = {}) {
  return {
    id: CALL_ID,
    conversationId: CONV_ID,
    initiatorId: overrides.initiatorId ?? CALLER_ID,
    answeredAt: 'answeredAt' in overrides ? overrides.answeredAt : null,
    status: 'ringing',
    conversation: { type: 'direct' },
    invitedUserIds: [],
    participants: [
      { participantId: CALLER_PARTICIPANT_ROW_ID, leftAt: null, participant: { userId: CALLER_ID } },
      { participantId: CALLEE_PARTICIPANT_ROW_ID, leftAt: null, participant: { userId: CALLEE_ID } },
    ],
  };
}

function makeAnswerSignal(from: string, to: string) {
  return {
    callId: CALL_ID,
    signal: { type: 'answer' as const, from, to, sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n' },
  };
}

function makePrisma() {
  return {
    callSession: { findUnique: jest.fn<AsyncFn>().mockResolvedValue({ conversationId: CONV_ID }) },
    participant: { findFirst: jest.fn<AsyncFn>().mockResolvedValue({ id: CALLEE_PARTICIPANT_ROW_ID }) },
  } as unknown as PrismaClient;
}

function makeSocket(socketId = 'socket-1') {
  const handlers: Record<string, SocketHandler> = {};
  const directEmit = jest.fn<SyncFn>();
  const toEmit = jest.fn<SyncFn>();
  const socket = {
    id: socketId,
    on: jest.fn((event: string, fn: SocketHandler) => {
      handlers[event] = fn;
    }),
    join: jest.fn<SyncFn>(),
    leave: jest.fn<SyncFn>(),
    emit: directEmit,
    to: jest.fn<SyncFn>().mockReturnValue({ emit: toEmit }),
    rooms: new Set<string>([`call:${CALL_ID}`]),
    data: {},
  };
  return { socket, handlers, directEmit, toEmit };
}

function makeIo() {
  const roomEmit = jest.fn<SyncFn>();
  const fetchSockets = jest.fn<AsyncFn>().mockResolvedValue([]);
  const io = withLocalRooms({
    to: jest.fn<SyncFn>().mockReturnValue({ emit: roomEmit }),
    in: jest.fn<SyncFn>().mockReturnValue({ fetchSockets }),
  });
  return { io, roomEmit, fetchSockets };
}

/** All ALREADY_ANSWERED calls emitted via `socket.to(...).emit(...)`. */
function alreadyAnsweredCalls(toEmit: jest.Mock<SyncFn>) {
  return toEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.ALREADY_ANSWERED);
}


function answeredJoinSession() {
  return { ...makeJoinedCallSession('active'), initiatorId: CALLER_ID, answeredAt: new Date('2026-12-22T10:00:05.000Z') };
}

async function answerFrom(handler: CallEventsHandler, answerer: ReturnType<typeof makeSocket>, io: unknown, getUserId: (s: string) => string) {
  handler.setupCallEvents(answerer.socket as never, io as never, getUserId);
  mockGetCallSession.mockResolvedValue(makeSignalSession({ answeredAt: null, initiatorId: CALLER_ID }));
  await answerer.handlers[CALL_EVENTS.SIGNAL](makeAnswerSignal(CALLEE_ID, CALLER_ID), jest.fn());
}

const getUserId = (sid: string) => (sid === 'caller-socket' ? CALLER_ID : CALLEE_ID);
const listed = (...ids: string[]) => ids.map((id) => ({ id, leave: jest.fn() }));
const answeredSession = (type: 'direct' | 'group' = 'direct') => ({
  ...makeSignalSession({ answeredAt: new Date('2026-12-23T10:00:00.000Z'), initiatorId: CALLER_ID }),
  status: 'active',
  conversation: { type },
});

/** A décroche (B connectée au même instant), puis l'appel est lu comme décroché. */
async function heldByA(type: 'direct' | 'group' = 'direct') {
  const handler = new CallEventsHandler(makePrisma());
  const { io, roomEmit, fetchSockets } = makeIo();
  fetchSockets.mockResolvedValue(listed('socket-A', 'socket-B', 'caller-socket'));
  await answerFrom(handler, makeSocket('socket-A'), io, getUserId);
  mockGetCallSession.mockResolvedValue(answeredSession(type));
  mockEndCall.mockResolvedValue({ ...answeredSession(type), status: 'ended', endReason: 'completed', duration: 3 });
  mockLeaveCall.mockResolvedValue({ ...answeredSession(type), status: 'active' });
  roomEmit.mockClear();
  const connect = (socketId: string) => {
    const device = makeSocket(socketId);
    handler.setupCallEvents(device.socket as never, io as never, getUserId);
    return device;
  };
  return { handler, io, roomEmit, fetchSockets, connect };
}

const toldAnsweredElsewhere = (device: ReturnType<typeof makeSocket>) =>
  device.directEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.ALREADY_ANSWERED);

const refusedWithError = (device: ReturnType<typeof makeSocket>) =>
  device.directEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.ERROR);

const endedSeenByPeers = (device: ReturnType<typeof makeSocket>, roomEmit: jest.Mock<SyncFn>) =>
  [...device.toEmit.mock.calls, ...roomEmit.mock.calls].filter(
    ([ev]) => ev === CALL_EVENTS.ENDED || ev === CALL_EVENTS.PARTICIPANT_LEFT
  );

describe("CallEventsHandler — le raccroché de l'appareil perdant ne coupe rien (#26202)", () => {
  beforeEach(() => jest.clearAllMocks());

  it.each(['rejected', 'completed', undefined])(
    'call:end (raison %s) de B : acquitté, rien ne se termine, B seul apprend que l’appel est pris',
    async (reason) => {
      const { roomEmit, connect } = await heldByA();
      const b = connect('socket-B');
      const ack = jest.fn();

      await b.handlers[CALL_EVENTS.END]({ callId: CALL_ID, reason }, ack);

      expect(ack).toHaveBeenCalledWith({ success: true });
      expect(mockEndCall).not.toHaveBeenCalled();
      expect(endedSeenByPeers(b, roomEmit)).toHaveLength(0);
      expect(toldAnsweredElsewhere(b)).toEqual([[CALL_EVENTS.ALREADY_ANSWERED, { callId: CALL_ID }]]);
      expect(alreadyAnsweredCalls(b.toEmit)).toHaveLength(0);
      expect(b.socket.leave).toHaveBeenCalledWith(`call:${CALL_ID}`);
    }
  );

  it('call:leave de B (sans accusé : aucun client n’en demande) : le compte ne quitte pas l’appel que A tient, sans erreur', async () => {
    const { roomEmit, connect } = await heldByA();
    const b = connect('socket-B');

    await b.handlers[CALL_EVENTS.LEAVE]({ callId: CALL_ID });

    expect(refusedWithError(b)).toHaveLength(0);
    expect(mockLeaveCall).not.toHaveBeenCalled();
    expect(endedSeenByPeers(b, roomEmit)).toHaveLength(0);
    expect(toldAnsweredElsewhere(b)).toHaveLength(1);
    expect(b.socket.leave).toHaveBeenCalledWith(`call:${CALL_ID}`);
  });

  it('call:leave de A, qui tient l’appel : le compte quitte', async () => {
    const { connect } = await heldByA();
    const a = connect('socket-A');

    await a.handlers[CALL_EVENTS.LEAVE]({ callId: CALL_ID });

    expect(mockLeaveCall).toHaveBeenCalledTimes(1);
    expect(refusedWithError(a)).toHaveLength(0);
    expect(toldAnsweredElsewhere(a)).toHaveLength(0);
  });

  it('en groupe, B ne retire pas le compte que A tient', async () => {
    const { roomEmit, connect } = await heldByA('group');
    const b = connect('socket-B');

    await b.handlers[CALL_EVENTS.END]({ callId: CALL_ID, reason: 'rejected' }, jest.fn());

    expect(mockEndCall).not.toHaveBeenCalled();
    expect(endedSeenByPeers(b, roomEmit)).toHaveLength(0);
  });

  it('refus avant toute ligne de participant : B ne décline pas au nom du compte que A tient', async () => {
    const { roomEmit, connect } = await heldByA();
    mockGetCallSession.mockResolvedValue({ ...answeredSession(), participants: [] });
    const b = connect('socket-B');
    const ack = jest.fn();

    await b.handlers[CALL_EVENTS.END]({ callId: CALL_ID, reason: 'rejected' }, ack);

    expect(ack).toHaveBeenCalledWith({ success: true });
    expect(mockEndCall).not.toHaveBeenCalled();
    expect(endedSeenByPeers(b, roomEmit)).toHaveLength(0);
    expect(toldAnsweredElsewhere(b)).toHaveLength(1);
  });

  it('A, qui tient l’appel, raccroche : l’appel se termine', async () => {
    const { connect } = await heldByA();
    const a = connect('socket-A');

    await a.handlers[CALL_EVENTS.END]({ callId: CALL_ID, reason: 'completed' }, jest.fn());

    expect(mockEndCall).toHaveBeenCalledTimes(1);
    expect(toldAnsweredElsewhere(a)).toHaveLength(0);
  });

  it('A reconnectée sur une socket neuve raccroche : l’appel se termine', async () => {
    const { connect, fetchSockets } = await heldByA();
    fetchSockets.mockResolvedValue(listed('socket-A2', 'caller-socket'));
    const a2 = connect('socket-A2');

    await a2.handlers[CALL_EVENTS.END]({ callId: CALL_ID, reason: 'completed' }, jest.fn());

    expect(mockEndCall).toHaveBeenCalledTimes(1);
    expect(toldAnsweredElsewhere(a2)).toHaveLength(0);
  });

  it('A disparue : B raccroche l’appel', async () => {
    const { connect, fetchSockets } = await heldByA();
    fetchSockets.mockResolvedValue(listed('socket-B', 'caller-socket'));
    const b = connect('socket-B');

    await b.handlers[CALL_EVENTS.END]({ callId: CALL_ID, reason: 'completed' }, jest.fn());

    expect(mockEndCall).toHaveBeenCalledTimes(1);
  });

  it('passé la fenêtre de 30 s, le raccroché de B est un geste délibéré', async () => {
    const realNow = Date.now.bind(Date);
    let skew = 0;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => realNow() + skew);
    const { connect } = await heldByA();
    skew = LOSING_DEVICE_WINDOW_MS + 1;
    const b = connect('socket-B');

    await b.handlers[CALL_EVENTS.LEAVE]({ callId: CALL_ID });

    expect(mockLeaveCall).toHaveBeenCalledTimes(1);
    expect(toldAnsweredElsewhere(b)).toHaveLength(0);
    clock.mockRestore();
  });

  it('B réveillée par la push VoIP rejoue son refus sur une socket NEUVE : le refus ne coupe pas l’appel que A tient', async () => {
    const { roomEmit, connect, fetchSockets } = await heldByA();
    fetchSockets.mockResolvedValue(listed('socket-A', 'socket-B2', 'caller-socket'));
    const b2 = connect('socket-B2');
    const ack = jest.fn();

    await b2.handlers[CALL_EVENTS.END]({ callId: CALL_ID, reason: 'rejected' }, ack);

    expect(ack).toHaveBeenCalledWith({ success: true });
    expect(mockEndCall).not.toHaveBeenCalled();
    expect(endedSeenByPeers(b2, roomEmit)).toHaveLength(0);
    expect(toldAnsweredElsewhere(b2)).toHaveLength(1);
  });

  it('un refus réconcilié APRÈS la fenêtre ne coupe pas l’appel que A tient encore', async () => {
    const realNow = Date.now.bind(Date);
    let skew = 0;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => realNow() + skew);
    const { connect, fetchSockets } = await heldByA();
    skew = LOSING_DEVICE_WINDOW_MS + 1;
    fetchSockets.mockResolvedValue(listed('socket-A', 'socket-B2', 'caller-socket'));
    const b2 = connect('socket-B2');

    await b2.handlers[CALL_EVENTS.END]({ callId: CALL_ID, reason: 'rejected' }, jest.fn());

    expect(mockEndCall).not.toHaveBeenCalled();
    expect(toldAnsweredElsewhere(b2)).toHaveLength(1);
    clock.mockRestore();
  });

  it('le refus d’une socket neuve, A disparue : l’appel se termine', async () => {
    const { connect, fetchSockets } = await heldByA();
    fetchSockets.mockResolvedValue(listed('socket-B2', 'caller-socket'));
    const b2 = connect('socket-B2');

    await b2.handlers[CALL_EVENTS.END]({ callId: CALL_ID, reason: 'rejected' }, jest.fn());

    expect(mockEndCall).toHaveBeenCalledTimes(1);
  });

  it('l’appelant, d’un AUTRE compte, raccroche : jamais concerné', async () => {
    const { connect } = await heldByA();
    const caller = connect('caller-socket');

    await caller.handlers[CALL_EVENTS.END]({ callId: CALL_ID, reason: 'completed' }, jest.fn());

    expect(mockEndCall).toHaveBeenCalledTimes(1);
    expect(toldAnsweredElsewhere(caller)).toHaveLength(0);
  });
});
