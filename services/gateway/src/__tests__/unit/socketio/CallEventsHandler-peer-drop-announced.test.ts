/**
 * #25850 — la socket d'un participant répondu tombe : les autres lisent
 * call:peer-reconnecting, son retour dans la grâce leur dit call:peer-reconnected.
 *
 * (en-tête hérité) CallEventsHandler — restart / transient-disconnect resilience
 *
 * A voice/video call's MEDIA is a direct peer-to-peer RTCPeerConnection
 * (DTLS-SRTP) the gateway never carries. A transient loss of the signaling
 * socket — a network blip, or the gateway restarting (deploy) — does NOT sever
 * the media. Previously the per-socket `disconnect` handler treated ANY socket
 * drop as a hangup (`leaveCall` → `call:ended`), so a gateway restart cut every
 * in-progress call even though the P2P media was still alive.
 *
 * These tests pin the two resilience mechanisms:
 *   1. `prepareForShutdown()` — during a graceful shutdown the disconnect storm
 *      leaves active calls untouched (no leaveCall, no call:ended).
 *   2. reconnect grace window — an involuntary disconnect of an ANSWERED call
 *      arms a timer instead of ending immediately; a re-join cancels it, expiry
 *      ends it. Pre-answer (ringing) disconnects still end immediately.
 */

import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

// ---------------------------------------------------------------------------
// Module-level mocks — must precede all imports
// ---------------------------------------------------------------------------

const mockLeaveCall = jest.fn<any>();
const mockCreateCallSummaryMessage = jest.fn<any>();
const mockJoinCall = jest.fn<any>();
const mockGenerateIceServers = jest.fn<any>();

jest.mock('../../../services/CallService', () => {
  class CallAlreadyEndedError extends Error {
    readonly endReason: string;
    constructor(endReason: string) {
      super('CALL_ENDED: This call has already ended');
      this.name = 'CallAlreadyEndedError';
      this.endReason = endReason;
    }
  }
  return {
    CallService: jest.fn().mockImplementation(() => ({
      leaveCall: mockLeaveCall,
      createCallSummaryMessage: mockCreateCallSummaryMessage,
      createLiveCallMessage: jest.fn<any>().mockResolvedValue(null),
      joinCall: mockJoinCall,
      generateIceServers: mockGenerateIceServers,
      getIceServerTtl: jest.fn<any>().mockReturnValue(86400),
      scheduleRingingTimeout: jest.fn<any>(),
      clearRingingTimeout: jest.fn<any>(),
      initiateCall: jest.fn<any>(),
      endCall: jest.fn<any>(),
      getCallSession: jest.fn<any>(),
      listHistory: jest.fn<any>(),
    })),
    CallAlreadyEndedError,
  };
});

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn(),
}));

jest.mock('../../../services/PushNotificationService', () => ({
  PushNotificationService: jest.fn(),
}));

jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn(),
  // Annoté sur la forme réelle (`SocketValidationResult<T>`, middleware/validation.ts)
  // plutôt que laissé inférer : sans contexte le paramètre d'un jest.fn() dans une
  // factory jest.mock() retombe sur `unknown`, et `r.success` y est un TS2339.
  // L'annotation de type est effacée à la compilation — aucune référence hors
  // portée n'atteint le runtime de la factory.
  isValidationFailure: jest.fn((r: SocketValidationResult<unknown>) => !r.success),
}));

jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter'),
    probes: { allowed: jest.fn<any>().mockResolvedValue(true) },
    module: { checkSocketRateLimit: jest.fn<any>().mockResolvedValue(true) },
  });
});

jest.mock('../../../utils/logger', () => ({
  logger: {
    info: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

// ---------------------------------------------------------------------------
// Imports after mocks
// ---------------------------------------------------------------------------

import { CallEventsHandler } from '../../../socketio/CallEventsHandler';
import { PeerReconnectionLedger, announcePeerDropped } from '../../../socketio/call-peer-reconnection';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { validateSocketEvent, type SocketValidationResult } from '../../../middleware/validation';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CallEndReason } from '@meeshy/shared/prisma/client';
import { CALL_REJOIN_GRACE_MS } from '@meeshy/shared/types/call-rules';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

const USER_ID = 'user-abc';
const CALL_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439012';
const PARTICIPANT_ID = 'conv-participant-abc';
const PARTICIPANT_DBID = 'call-participant-row-abc';
const CALL_ROOM = `call:${CALL_ID}`;

const participation = (status: string) => ({
  id: PARTICIPANT_DBID,
  participantId: PARTICIPANT_ID,
  callSessionId: CALL_ID,
  callSession: { mode: 'p2p', conversationId: CONV_ID, status },
});

function setup(status: string) {
  const prisma = {
    callParticipant: {
      findMany: jest.fn<any>().mockResolvedValue([participation(status)]),
      findUnique: jest.fn<any>().mockResolvedValue({ leftAt: null, callSession: { status: 'active' } }),
      update: jest.fn<any>(),
      count: jest.fn<any>().mockResolvedValue(0),
    },
    callSession: { findUnique: jest.fn<any>().mockResolvedValue({ id: CALL_ID, conversationId: CONV_ID }) },
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({ id: PARTICIPANT_ID }),
      findMany: jest.fn<any>().mockResolvedValue([{ id: PARTICIPANT_ID }]),
    },
    $transaction: jest.fn<any>(),
  } as unknown as PrismaClient;
  const emissions: Array<{ room: string; event: string; payload: any }> = [];
  const io = {
    to: jest.fn((room: string) => ({ emit: jest.fn((event: string, payload: unknown) => { emissions.push({ room, event, payload }); }) })),
    in: jest.fn(() => ({ fetchSockets: jest.fn<any>().mockResolvedValue([]) })),
  };
  const handlers: Record<string, (...args: any[]) => any> = {};
  const socketRoomEmissions: Array<{ room: string; event: string; payload: any }> = [];
  const socket = {
    id: 'socket-25850',
    on: jest.fn((event: string, fn: (...args: any[]) => any) => { handlers[event] = fn; }),
    emit: jest.fn<any>(),
    join: jest.fn<any>(),
    leave: jest.fn<any>(),
    rooms: new Set<string>(),
    to: jest.fn((room: string) => ({ emit: jest.fn((event: string, payload: unknown) => { socketRoomEmissions.push({ room, event, payload }); }) })),
    data: {},
  };
  new CallEventsHandler(prisma).setupCallEvents(socket as any, io as any, () => USER_ID);
  const dropped = () => emissions.filter((e) => e.event === SERVER_EVENTS.CALL_PEER_RECONNECTING);
  const back = () => socketRoomEmissions.filter((e) => e.event === SERVER_EVENTS.CALL_PEER_RECONNECTED);
  return { handlers, dropped, back };
}

const successfulJoin = () => {
  mockJoinCall.mockResolvedValue({
    callSession: {
      id: CALL_ID,
      mode: 'p2p',
      participants: [{ id: PARTICIPANT_DBID, participantId: PARTICIPANT_ID, callSessionId: CALL_ID, leftAt: null, participant: { userId: USER_ID } }],
    },
    iceServers: [],
  });
  mockGenerateIceServers.mockReturnValue([]);
};

describe('#25850 — la chute de socket est dite à ceux qui restent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    (validateSocketEvent as jest.MockedFunction<any>).mockReturnValue({ success: true });
    mockCreateCallSummaryMessage.mockResolvedValue(null);
    mockLeaveCall.mockResolvedValue({ id: CALL_ID, status: 'ended', duration: 1, endReason: 'completed', conversationId: CONV_ID });
  });
  afterEach(() => jest.useRealTimers());

  it.each(['active', 'reconnecting'])('appel %s : la room de l\'appel lit peer-reconnecting une fois, identité estampillée', async (status) => {
    const { handlers, dropped } = setup(status);

    await handlers['disconnect']();

    expect(dropped()).toEqual([
      { room: CALL_ROOM, event: SERVER_EVENTS.CALL_PEER_RECONNECTING, payload: { callId: CALL_ID, participantId: PARTICIPANT_ID, userId: USER_ID, attempt: 1 } },
    ]);
  });

  it('appel en sonnerie : rien ne part', async () => {
    const { handlers, dropped } = setup('ringing');

    await handlers['disconnect']();

    expect(dropped()).toEqual([]);
  });

  it('un second disconnect pour le même participant ne double pas l\'annonce', async () => {
    const { handlers, dropped } = setup('active');

    await handlers['disconnect']();
    await handlers['disconnect']();

    expect(dropped()).toHaveLength(1);
  });

  it('retour dans la grâce : call:join dit peer-reconnected à la room, émetteur exclu', async () => {
    const { handlers, back } = setup('active');
    successfulJoin();

    await handlers['disconnect']();
    await handlers[CALL_EVENTS.JOIN]({ callId: CALL_ID, settings: {} }, jest.fn());

    expect(back().map((e) => [e.room, e.payload])).toEqual([
      [CALL_ROOM, { callId: CALL_ID, participantId: PARTICIPANT_ID, userId: USER_ID }],
    ]);
  });

  it('un join sans chute préalable ne dit rien', async () => {
    const { handlers, back } = setup('active');
    successfulJoin();

    await handlers[CALL_EVENTS.JOIN]({ callId: CALL_ID, settings: {} }, jest.fn());

    expect(back()).toEqual([]);
  });

  it('expiration sans retour : aucun peer-reconnected, la fin de l\'appel parle', async () => {
    const { handlers, back } = setup('active');

    await handlers['disconnect']();
    await jest.advanceTimersByTimeAsync(CALL_REJOIN_GRACE_MS + 1_000);

    expect(back()).toEqual([]);
  });

  it('le client l\'avait déjà dit (call:reconnecting) : la chute ne double pas', () => {
    const ledger = new PeerReconnectionLedger();
    const sent: string[] = [];
    const io = { to: () => ({ emit: (event: string) => { sent.push(event); } }) };
    ledger.note(CALL_ID, USER_ID);

    announcePeerDropped(io as any, ledger, { callId: CALL_ID, participantId: PARTICIPANT_ID, userId: USER_ID, answered: true });

    expect(sent).toEqual([]);
  });

  it('une annonce vieille d\'une heure est oubliée', () => {
    let now = 0;
    const ledger = new PeerReconnectionLedger(() => now);
    ledger.note(CALL_ID, USER_ID);
    now = 61 * 60 * 1000;

    expect(ledger.note(CALL_ID, USER_ID)).toBe(true);
  });
});
