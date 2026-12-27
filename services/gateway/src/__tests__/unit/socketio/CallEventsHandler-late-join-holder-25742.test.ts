/**
 * #25742 — deux appareils du même compte décrochent en même temps : un seul garde
 * l'appel. Un call:join TARDIF de l'appareil perdant (après answeredAt) ne déloge
 * pas l'appareil qui a répondu ; une vraie reconnexion du répondant reprend (#9111).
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

jest.mock('../../../services/CallService', () => ({
  ...(jest.requireActual('../../../services/CallService') as object),
  CallService: jest.fn().mockImplementation(() => ({
    joinCall: mockJoinCall,
    generateIceServers: mockGenerateIceServers,
    clearRingingTimeout: mockClearRingingTimeout,
    getCallSession: mockGetCallSession,
    updateCallStatus: mockUpdateCallStatus,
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
import { getCacheStore, resetCacheStore } from '../../../services/CacheStore';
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

describe("CallEventsHandler — un call:join tardif ne déloge pas l'appareil qui tient l'appel (#25742)", () => {
  beforeEach(() => jest.clearAllMocks());

  it('A répond, puis B (même compte) rejoint : A reste dans la salle, B reçoit already-answered', async () => {
    const getUserId = (sid: string) => (sid === 'caller-socket' ? CALLER_ID : CALLEE_ID);
    const handler = new CallEventsHandler(makePrisma());
    const { io, fetchSockets } = makeIo();
    const aLeave = jest.fn();
    const a = makeSocket('socket-A');
    fetchSockets.mockResolvedValue([{ id: 'caller-socket', leave: jest.fn() }, { id: 'socket-B', leave: jest.fn() }]);
    await answerFrom(handler, a, io, getUserId);

    const b = makeSocket('socket-B');
    handler.setupCallEvents(b.socket as never, io as never, getUserId);
    fetchSockets.mockResolvedValue([{ id: 'socket-A', leave: aLeave }, { id: 'socket-B', leave: jest.fn() }, { id: 'caller-socket', leave: jest.fn() }]);
    mockJoinCall.mockResolvedValue({ callSession: answeredJoinSession(), iceServers: [], rejoined: true });
    const ack = jest.fn();
    await b.handlers[CALL_EVENTS.JOIN](JOIN_DATA, ack);

    expect(aLeave).not.toHaveBeenCalled();
    expect(b.socket.leave).toHaveBeenCalled();
    expect(b.directEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.ALREADY_ANSWERED)).toHaveLength(1);
  });

  it('A se reconnecte sur une socket neuve (l\'ancienne a disparu) : A2 reprend', async () => {
    const getUserId = (sid: string) => (sid === 'caller-socket' ? CALLER_ID : CALLEE_ID);
    const handler = new CallEventsHandler(makePrisma());
    const { io, fetchSockets } = makeIo();
    const a = makeSocket('socket-A');
    fetchSockets.mockResolvedValue([{ id: 'caller-socket', leave: jest.fn() }]);
    await answerFrom(handler, a, io, getUserId);

    const a2 = makeSocket('socket-A2');
    handler.setupCallEvents(a2.socket as never, io as never, getUserId);
    fetchSockets.mockResolvedValue([{ id: 'socket-A2', leave: jest.fn() }, { id: 'caller-socket', leave: jest.fn() }]);
    mockJoinCall.mockResolvedValue({ callSession: answeredJoinSession(), iceServers: [], rejoined: true });
    await a2.handlers[CALL_EVENTS.JOIN](JOIN_DATA, jest.fn());

    expect(a2.socket.leave).not.toHaveBeenCalled();
    expect(a2.directEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.ALREADY_ANSWERED)).toHaveLength(0);
  });

  it('un appareil réveillé après le décroché rejoint en SONNANT (socket neuve, onRing) : il ne déloge pas A', async () => {
    const getUserId = (sid: string) => (sid === 'caller-socket' ? CALLER_ID : CALLEE_ID);
    const handler = new CallEventsHandler(makePrisma());
    const { io, fetchSockets } = makeIo();
    const a = makeSocket('socket-A');
    fetchSockets.mockResolvedValue([{ id: 'socket-A', leave: jest.fn() }, { id: 'caller-socket', leave: jest.fn() }]);
    await answerFrom(handler, a, io, getUserId);

    const late = makeSocket('socket-reveillee');
    handler.setupCallEvents(late.socket as never, io as never, getUserId);
    const aLeave = jest.fn();
    fetchSockets.mockResolvedValue([{ id: 'socket-A', leave: aLeave }, { id: 'socket-reveillee', leave: jest.fn() }]);
    mockJoinCall.mockResolvedValue({ callSession: answeredJoinSession(), iceServers: [], rejoined: true });
    await late.handlers[CALL_EVENTS.JOIN]({ ...JOIN_DATA, onRing: true }, jest.fn());

    expect(aLeave).not.toHaveBeenCalled();
    expect(late.directEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.ALREADY_ANSWERED)).toHaveLength(1);
  });
});

describe('CallEventsHandler — deux réponses SDP concurrentes du même compte désignent UN gagnant (#25742)', () => {
  beforeEach(() => jest.clearAllMocks());

  const getUserId = (sid: string) => (sid === 'caller-socket' ? CALLER_ID : CALLEE_ID);
  const connected = () => [
    { id: 'socket-A', leave: jest.fn() },
    { id: 'socket-B', leave: jest.fn() },
    { id: 'caller-socket', leave: jest.fn() },
  ];

  it('A et B répondent avant que answeredAt soit écrit : seul B reçoit already-answered et sa réponse n\'est pas relayée', async () => {
    const handler = new CallEventsHandler(makePrisma());
    const { io, roomEmit, fetchSockets } = makeIo();
    fetchSockets.mockResolvedValue(connected());
    mockGetCallSession.mockResolvedValue(makeSignalSession({ answeredAt: null, initiatorId: CALLER_ID }));
    const a = makeSocket('socket-A');
    const b = makeSocket('socket-B');
    handler.setupCallEvents(a.socket as never, io as never, getUserId);
    handler.setupCallEvents(b.socket as never, io as never, getUserId);

    const ackA = jest.fn();
    const ackB = jest.fn();
    await Promise.all([
      a.handlers[CALL_EVENTS.SIGNAL](makeAnswerSignal(CALLEE_ID, CALLER_ID), ackA),
      b.handlers[CALL_EVENTS.SIGNAL](makeAnswerSignal(CALLEE_ID, CALLER_ID), ackB),
    ]);

    expect(alreadyAnsweredCalls(a.toEmit)).toHaveLength(1);
    expect(alreadyAnsweredCalls(b.toEmit)).toHaveLength(0);
    expect(a.directEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.ALREADY_ANSWERED)).toHaveLength(0);
    expect(b.directEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.ALREADY_ANSWERED)).toHaveLength(1);
    expect(b.socket.leave).toHaveBeenCalled();
    expect(roomEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.SIGNAL)).toHaveLength(1);
    expect(ackB).toHaveBeenCalledWith({ success: true });
    expect(mockUpdateCallStatus).toHaveBeenCalledTimes(1);
  });

  it('A a disparu : la réponse de B est servie', async () => {
    const handler = new CallEventsHandler(makePrisma());
    const { io, roomEmit, fetchSockets } = makeIo();
    fetchSockets.mockResolvedValue(connected());
    const a = makeSocket('socket-A');
    await answerFrom(handler, a, io, getUserId);

    fetchSockets.mockResolvedValue([{ id: 'socket-B', leave: jest.fn() }, { id: 'caller-socket', leave: jest.fn() }]);
    roomEmit.mockClear();
    const b = makeSocket('socket-B');
    await answerFrom(handler, b, io, getUserId);

    expect(b.directEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.ALREADY_ANSWERED)).toHaveLength(0);
    expect(roomEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.SIGNAL)).toHaveLength(1);
  });

  it('une renégociation de A reste servie', async () => {
    const handler = new CallEventsHandler(makePrisma());
    const { io, roomEmit, fetchSockets } = makeIo();
    fetchSockets.mockResolvedValue(connected());
    const a = makeSocket('socket-A');
    await answerFrom(handler, a, io, getUserId);
    roomEmit.mockClear();
    await answerFrom(handler, a, io, getUserId);

    expect(roomEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.SIGNAL)).toHaveLength(1);
  });
});

describe('CallEventsHandler — en groupe, le miroir « décroché ailleurs » suit la ligne du répondant (#25742)', () => {
  beforeEach(() => jest.clearAllMocks());

  const getUserId = (sid: string) => (sid === 'caller-socket' ? CALLER_ID : CALLEE_ID);
  const groupSession = (mineAnsweredAt: Date | null) => ({
    ...makeSignalSession({ answeredAt: new Date('2026-12-22T10:00:00.000Z'), initiatorId: CALLER_ID }),
    conversation: { type: 'group' },
    participants: [
      { participantId: CALLER_PARTICIPANT_ROW_ID, leftAt: null, participant: { userId: CALLER_ID } },
      { participantId: CALLEE_PARTICIPANT_ROW_ID, leftAt: null, answeredAt: mineAnsweredAt, participant: { userId: CALLEE_ID } },
    ],
  });

  const answerInGroup = async (mineAnsweredAt: Date | null, targetPresent: boolean) => {
    const handler = new CallEventsHandler(makePrisma());
    const { io, fetchSockets } = makeIo();
    fetchSockets.mockResolvedValue(targetPresent ? [{ id: 'caller-socket', leave: jest.fn() }] : []);
    mockGetCallSession.mockResolvedValue(groupSession(mineAnsweredAt));
    const a = makeSocket('socket-A');
    handler.setupCallEvents(a.socket as never, io as never, getUserId);
    await a.handlers[CALL_EVENTS.SIGNAL](makeAnswerSignal(CALLEE_ID, CALLER_ID), jest.fn());
    return a;
  };

  it.each([true, false])('le second invité fait taire ses autres appareils (offrant joignable : %s)', async (targetPresent) => {
    const a = await answerInGroup(null, targetPresent);

    expect(alreadyAnsweredCalls(a.toEmit)).toHaveLength(1);
  });

  it('une renégociation d\'un membre déjà décroché ne redit rien', async () => {
    const a = await answerInGroup(new Date('2026-12-22T10:00:02.000Z'), true);

    expect(alreadyAnsweredCalls(a.toEmit)).toHaveLength(0);
  });
});

describe("CallEventsHandler — l'appareil perdant ne signale plus rien au pair (#25742, audit)", () => {
  beforeEach(() => jest.clearAllMocks());

  const getUserId = (sid: string) => (sid === 'caller-socket' ? CALLER_ID : CALLEE_ID);
  const candidateFrom = (from: string, to: string) => ({
    callId: CALL_ID,
    signal: { type: 'ice-candidate' as const, from, to, candidate: 'candidate:1 1 udp 2122260223 192.0.2.7 54321 typ host ufrag loser' },
  });

  it('A tient l\'appel : un candidat ICE de B (perdant) n\'atteint pas l\'appelant', async () => {
    const handler = new CallEventsHandler(makePrisma());
    const { io, roomEmit, fetchSockets } = makeIo();
    fetchSockets.mockResolvedValue([
      { id: 'socket-A', leave: jest.fn() },
      { id: 'socket-B', leave: jest.fn() },
      { id: 'caller-socket', leave: jest.fn() },
    ]);
    await answerFrom(handler, makeSocket('socket-A'), io, getUserId);
    roomEmit.mockClear();

    const b = makeSocket('socket-B');
    handler.setupCallEvents(b.socket as never, io as never, getUserId);
    const ack = jest.fn();
    await b.handlers[CALL_EVENTS.SIGNAL](candidateFrom(CALLEE_ID, CALLER_ID), ack);

    expect(roomEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.SIGNAL)).toHaveLength(0);
    expect(ack).toHaveBeenCalledWith({ success: true });
  });

  it('les candidats ICE de A, qui tient l\'appel, restent relayés', async () => {
    const handler = new CallEventsHandler(makePrisma());
    const { io, roomEmit, fetchSockets } = makeIo();
    fetchSockets.mockResolvedValue([
      { id: 'socket-A', leave: jest.fn() },
      { id: 'socket-B', leave: jest.fn() },
      { id: 'caller-socket', leave: jest.fn() },
    ]);
    const a = makeSocket('socket-A');
    await answerFrom(handler, a, io, getUserId);
    roomEmit.mockClear();

    await a.handlers[CALL_EVENTS.SIGNAL](candidateFrom(CALLEE_ID, CALLER_ID), jest.fn());

    expect(roomEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.SIGNAL)).toHaveLength(1);
  });
});

describe("CallEventsHandler — la tenue est partagée entre gestionnaires (#26106)", () => {
  beforeEach(() => jest.clearAllMocks());

  const getUserId = (sid: string) => (sid === 'caller-socket' ? CALLER_ID : CALLEE_ID);
  const connected = () => [
    { id: 'socket-A', leave: jest.fn() },
    { id: 'socket-B', leave: jest.fn() },
    { id: 'caller-socket', leave: jest.fn() },
  ];

  it("la réponse de B, reçue par un AUTRE gestionnaire qui ne connaît pas la socket de A, n'est pas relayée", async () => {
    const { io, roomEmit, fetchSockets } = makeIo();
    fetchSockets.mockResolvedValue(connected());
    await answerFrom(new CallEventsHandler(makePrisma()), makeSocket('socket-A'), io, getUserId);
    roomEmit.mockClear();

    const b = makeSocket('socket-B');
    const otherNodeKnows = (sid: string) => (sid === 'socket-A' ? undefined : getUserId(sid));
    await answerFrom(new CallEventsHandler(makePrisma()), b, io, otherNodeKnows as (sid: string) => string);

    expect(b.directEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.ALREADY_ANSWERED)).toHaveLength(1);
    expect(roomEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.SIGNAL)).toHaveLength(0);
  });

  it('magasin muet : la réponse se relaie sur la désignation en mémoire, et celle de B reste refusée', async () => {
    jest.spyOn(getCacheStore(), 'setnxStrict').mockRejectedValue(new Error('redis down'));
    jest.spyOn(getCacheStore(), 'getStrict').mockRejectedValue(new Error('redis down'));
    const { io, roomEmit, fetchSockets } = makeIo();
    fetchSockets.mockResolvedValue(connected());
    const handler = new CallEventsHandler(makePrisma());
    const a = makeSocket('socket-A');
    handler.setupCallEvents(a.socket as never, io as never, getUserId);
    mockGetCallSession.mockResolvedValue(makeSignalSession({ answeredAt: null, initiatorId: CALLER_ID }));
    const ack = jest.fn();

    await a.handlers[CALL_EVENTS.SIGNAL](makeAnswerSignal(CALLEE_ID, CALLER_ID), ack);

    expect(ack).toHaveBeenCalledWith({ success: true });
    expect(roomEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.SIGNAL)).toHaveLength(1);
    roomEmit.mockClear();

    const b = makeSocket('socket-B');
    handler.setupCallEvents(b.socket as never, io as never, getUserId);
    await b.handlers[CALL_EVENTS.SIGNAL](makeAnswerSignal(CALLEE_ID, CALLER_ID), jest.fn());

    expect(b.directEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.ALREADY_ANSWERED)).toHaveLength(1);
    expect(roomEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.SIGNAL)).toHaveLength(0);
  });
});

describe('CallEventsHandler — ce que la tenue coûte et quand elle s’efface (#26191)', () => {
  beforeEach(() => jest.clearAllMocks());

  const getUserId = (sid: string) => (sid === 'caller-socket' ? CALLER_ID : CALLEE_ID);
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  it('les candidats ICE d’un compte sans tenue ne lisent le magasin qu’une fois', async () => {
    const getStrict = jest.spyOn(getCacheStore(), 'getStrict');
    const { io, roomEmit } = makeIo();
    mockGetCallSession.mockResolvedValue(makeSignalSession({ initiatorId: CALLER_ID }));
    const handler = new CallEventsHandler(makePrisma());
    const a = makeSocket('socket-A');
    handler.setupCallEvents(a.socket as never, withLocalRooms({ ...io, in: () => ({ fetchSockets: async () => [{ id: 'caller-socket' }] }) }) as never, getUserId);
    const signal = { callId: CALL_ID, signal: { type: 'ice-candidate' as const, from: CALLEE_ID, to: CALLER_ID, candidate: 'candidate:1 1 udp 1 192.0.2.7 9 typ host' } };

    await a.handlers[CALL_EVENTS.SIGNAL](signal, jest.fn());
    await a.handlers[CALL_EVENTS.SIGNAL](signal, jest.fn());

    expect(getStrict).toHaveBeenCalledTimes(1);
    expect(roomEmit.mock.calls.filter(([ev]) => ev === CALL_EVENTS.SIGNAL)).toHaveLength(2);
    getStrict.mockRestore();
  });

  it('toute fin diffusée, même par un gestionnaire qui n’a rien servi, efface la tenue', async () => {
    const { io, fetchSockets } = makeIo();
    fetchSockets.mockResolvedValue([{ id: 'socket-A', leave: jest.fn() }, { id: 'caller-socket', leave: jest.fn() }]);
    await answerFrom(new CallEventsHandler(makePrisma()), makeSocket('socket-A'), io, getUserId);
    const key = `call:device-holder:${CALL_ID}:${CALLEE_ID}`;
    expect(await getCacheStore().getStrict(key)).not.toBeNull();
    const prisma = {
      ...makePrisma(),
      callParticipant: { findMany: jest.fn<AsyncFn>().mockResolvedValue([{ participantId: CALLEE_PARTICIPANT_ROW_ID, participant: { userId: CALLEE_ID } }]) },
    } as unknown as PrismaClient;

    await new CallEventsHandler(prisma)
      .broadcastCallEndedForTerminatedCall(io as never, CALL_ID, CONV_ID, { callId: CALL_ID, duration: 0, reason: 'completed' } as never)
      .catch(() => undefined);
    await settle();

    expect(await getCacheStore().getStrict(key)).toBeNull();
  });
});
