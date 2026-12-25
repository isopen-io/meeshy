/**
 * #25850 — la socket d'un participant d'un appel RÉPONDU tombe (son réseau est
 * tombé avec elle) : aucun `call:reconnecting` ne part de son client, donc c'est
 * la passerelle qui dit `call:peer-reconnecting` à ceux qui restent, dès que la
 * grâce s'arme, et `call:peer-reconnected` quand son `call:join` revient dans la
 * fenêtre. Rien quand une autre socket du compte tient encore la room de l'appel.
 * #26036 — et rien pour qui n'a pas décroché : seule une ligne répondue, ou celle
 * de l'initiateur, s'annonce ; un membre de groupe qui sonne encore n'est jamais
 * « en reconnexion ».
 *
 * Témoins sur le handler réel (`setupCallEvents`), sauf l'oubli des annonces
 * anciennes, qui porte sur l'horloge du registre.
 */

import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

// ---------------------------------------------------------------------------
// Module-level mocks — must precede all imports
// ---------------------------------------------------------------------------

const mockLeaveCall = jest.fn<any>();
const mockCreateCallSummaryMessage = jest.fn<any>();
const mockJoinCall = jest.fn<any>();
const mockGenerateIceServers = jest.fn<any>();
const mockGetCallSession = jest.fn<any>();
const mockUpdateCallStatus = jest.fn<any>();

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
      getCallSession: mockGetCallSession,
      updateCallStatus: mockUpdateCallStatus,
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
import { PeerReconnectionAnnouncer } from '../../../socketio/call-peer-reconnection';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { validateSocketEvent, type SocketValidationResult } from '../../../middleware/validation';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CALL_REJOIN_GRACE_MS } from '@meeshy/shared/types/call-rules';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { withLocalRooms } from '../../helpers/call-room-io';
import { withCallRoster } from '../../helpers/call-roster-double';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const USER_ID = 'user-abc';
const CALL_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439012';
const PARTICIPANT_ID = 'conv-participant-abc';
const PARTICIPANT_DBID = 'call-participant-row-abc';
const CALL_ROOM = `call:${CALL_ID}`;

type Line = { readonly role: string; readonly answeredAt?: Date | null; readonly ringJoinedAt?: Date | null };

const ANSWERED_LINE: Line = { role: 'participant', answeredAt: new Date('2026-12-18T10:00:00Z') };

const participation = (status: string, line: Line) => ({
  ...line,
  id: PARTICIPANT_DBID,
  participantId: PARTICIPANT_ID,
  callSessionId: CALL_ID,
  callSession: { mode: 'p2p', conversationId: CONV_ID, status },
});

type Setup = { readonly status: string; readonly line?: Line; readonly accountStillInCallRoom?: boolean };

function setup({ status, line = ANSWERED_LINE, accountStillInCallRoom = false }: Setup) {
  const prisma = {
    callParticipant: {
      findMany: jest.fn<any>().mockResolvedValue([participation(status, line)]),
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
  const io = withLocalRooms({
    to: jest.fn((room: string) => ({ emit: jest.fn((event: string, payload: unknown) => { emissions.push({ room, event, payload }); }) })),
    in: jest.fn(() => ({ fetchSockets: jest.fn<any>().mockResolvedValue(accountStillInCallRoom ? [{ id: 'socket-autre-appareil' }] : []) })),
  });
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
  new CallEventsHandler(withCallRoster(prisma, { getCallSession: mockGetCallSession })[0]).setupCallEvents(socket as any, io as any, () => USER_ID);
  const dropped = () => emissions.filter((e) => e.event === SERVER_EVENTS.CALL_PEER_RECONNECTING);
  const relayedReconnecting = () => socketRoomEmissions.filter((e) => e.event === SERVER_EVENTS.CALL_PEER_RECONNECTING);
  const back = () => socketRoomEmissions.filter((e) => e.event === SERVER_EVENTS.CALL_PEER_RECONNECTED);
  return { handlers, dropped, relayedReconnecting, back };
}

const liveParticipant = (userId: string, participantId: string) => ({ id: `row-${userId}`, participantId, leftAt: null, participant: { userId } });

const sessionOf = (status: string, participants: ReadonlyArray<ReturnType<typeof liveParticipant>>) => ({ id: CALL_ID, status, participants });

const clientSaysReconnecting = (participants: ReadonlyArray<ReturnType<typeof liveParticipant>>) => {
  mockGetCallSession.mockResolvedValue(sessionOf('active', participants));
  mockUpdateCallStatus.mockResolvedValue(sessionOf('reconnecting', participants));
};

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
    const { handlers, dropped } = setup({ status });

    await handlers['disconnect']();

    expect(dropped()).toEqual([
      { room: CALL_ROOM, event: SERVER_EVENTS.CALL_PEER_RECONNECTING, payload: { callId: CALL_ID, participantId: PARTICIPANT_ID, userId: USER_ID, attempt: 1 } },
    ]);
  });

  it('appel en sonnerie : rien ne part', async () => {
    const { handlers, dropped } = setup({ status: 'ringing' });

    await handlers['disconnect']();

    expect(dropped()).toEqual([]);
  });

  it.each<[string, Line]>([
    ['en sonnerie seule', { role: 'participant', answeredAt: null, ringJoinedAt: new Date('2026-12-18T10:00:00Z') }],
    ['jointe sans réponse (client sans marqueur de sonnerie)', { role: 'participant', answeredAt: null, ringJoinedAt: null }],
  ])('appel de groupe actif, ligne %s : sa socket tombe, rien ne part à la room', async (_label, line) => {
    const { handlers, dropped } = setup({ status: 'active', line });

    await handlers['disconnect']();

    expect(dropped()).toEqual([]);
  });

  it('un membre en sonnerie qui revient n\'est pas dit reconnecté', async () => {
    const { handlers, back } = setup({ status: 'active', line: { role: 'participant', answeredAt: null } });
    successfulJoin();

    await handlers['disconnect']();
    await handlers[CALL_EVENTS.JOIN]({ callId: CALL_ID, settings: {} }, jest.fn());

    expect(back()).toEqual([]);
  });

  it('la ligne de l\'initiateur, jamais marquée répondue, s\'annonce', async () => {
    const { handlers, dropped } = setup({ status: 'active', line: { role: 'initiator', answeredAt: null } });

    await handlers['disconnect']();

    expect(dropped()).toHaveLength(1);
  });

  it('un second disconnect pour le même participant ne double pas l\'annonce', async () => {
    const { handlers, dropped } = setup({ status: 'active' });

    await handlers['disconnect']();
    await handlers['disconnect']();

    expect(dropped()).toHaveLength(1);
  });

  it('retour dans la grâce : call:join dit peer-reconnected à la room, émetteur exclu', async () => {
    const { handlers, back } = setup({ status: 'active' });
    successfulJoin();

    await handlers['disconnect']();
    await handlers[CALL_EVENTS.JOIN]({ callId: CALL_ID, settings: {} }, jest.fn());

    expect(back().map((e) => [e.room, e.payload])).toEqual([
      [CALL_ROOM, { callId: CALL_ID, participantId: PARTICIPANT_ID, userId: USER_ID }],
    ]);
  });

  it('un join sans chute préalable ne dit rien', async () => {
    const { handlers, back } = setup({ status: 'active' });
    successfulJoin();

    await handlers[CALL_EVENTS.JOIN]({ callId: CALL_ID, settings: {} }, jest.fn());

    expect(back()).toEqual([]);
  });

  it('expiration sans retour : aucun peer-reconnected, la fin de l\'appel parle', async () => {
    const { handlers, back } = setup({ status: 'active' });

    await handlers['disconnect']();
    await jest.advanceTimersByTimeAsync(CALL_REJOIN_GRACE_MS + 1_000);

    expect(back()).toEqual([]);
  });

  it('une autre socket du compte tient encore la room de l\'appel : rien ne part', async () => {
    const { handlers, dropped } = setup({ status: 'active', accountStillInCallRoom: true });

    await handlers['disconnect']();

    expect(dropped()).toEqual([]);
  });

  it('le client l\'avait déjà dit (call:reconnecting) avant de perdre sa socket : la room ne le lit qu\'une fois', async () => {
    const { handlers, dropped, relayedReconnecting } = setup({ status: 'active' });
    clientSaysReconnecting([liveParticipant(USER_ID, PARTICIPANT_ID), liveParticipant('user-reste', 'participant-reste')]);

    await handlers[CALL_EVENTS.RECONNECTING]({ callId: CALL_ID, participantId: PARTICIPANT_ID, attempt: 1 });
    await handlers['disconnect']();

    expect(relayedReconnecting()).toHaveLength(1);
    expect(dropped()).toEqual([]);
  });

  it('appel à trois : le call:reconnecting du client ne se relaie pas, la chute de sa socket se dit', async () => {
    const { handlers, dropped, relayedReconnecting } = setup({ status: 'active' });
    clientSaysReconnecting([
      liveParticipant(USER_ID, PARTICIPANT_ID),
      liveParticipant('user-deux', 'participant-deux'),
      liveParticipant('user-trois', 'participant-trois'),
    ]);

    await handlers[CALL_EVENTS.RECONNECTING]({ callId: CALL_ID, participantId: PARTICIPANT_ID, attempt: 1 });
    await handlers['disconnect']();

    expect(relayedReconnecting()).toEqual([]);
    expect(dropped()).toHaveLength(1);
  });

  it('une annonce vieille d\'une heure est oubliée : une nouvelle chute se dit', () => {
    let now = 0;
    const announcer = new PeerReconnectionAnnouncer(() => now);
    const sent: string[] = [];
    const io = { to: () => ({ emit: (event: string) => { sent.push(event); } }) };
    const peer = { callId: CALL_ID, participantId: PARTICIPANT_ID, userId: USER_ID };

    announcer.socketDropped(io as never, peer, ANSWERED_LINE);
    now = 61 * 60 * 1000;
    announcer.socketDropped(io as never, peer, ANSWERED_LINE);

    expect(sent).toEqual([SERVER_EVENTS.CALL_PEER_RECONNECTING, SERVER_EVENTS.CALL_PEER_RECONNECTING]);
  });
});
