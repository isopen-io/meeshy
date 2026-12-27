/**
 * #24471 — celui qui est resté dans l'appel apprend que l'autre se reconnecte.
 *
 * `call:reconnecting` / `call:reconnected` (client → serveur) relaient, à la
 * room de l'appel émetteur exclu, `call:peer-reconnecting` /
 * `call:peer-reconnected`, identité estampillée par le serveur.
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

jest.mock('../../services/CallService', () => ({
  ...(jest.requireActual('../../services/CallService') as object),
  CallService: jest.fn(),
}));

jest.mock('../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn(),
}));

jest.mock('../../services/PushNotificationService', () => ({
  PushNotificationService: jest.fn(),
}));

jest.mock('../../middleware/validation', () => ({
  validateSocketEvent: jest.fn(() => ({ success: true })),
  isValidationFailure: jest.fn((r: any) => !r.success),
}));

jest.mock('../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../__tests__/helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../utils/socket-rate-limiter'),
    probes: { allowed: jest.fn().mockResolvedValue(true) },
    module: { checkSocketRateLimit: jest.fn().mockResolvedValue(true) },
  });
});

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { CallEventsHandler } from '../CallEventsHandler';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { withCallRoster } from '../../__tests__/helpers/call-roster-double';

const USER_ID = 'user-peer-reconnect';
const PARTICIPANT_ID = 'participant-1';
const CALL_ID = '507f1f77bcf86cd799439011';
const CALL_ROOM = `call:${CALL_ID}`;

type Scenario = {
  readonly status?: string;
  readonly statusAfterUpdate?: string | null;
  readonly participants?: ReadonlyArray<{ id?: string; participantId: string; leftAt: Date | null; participant: { userId: string } }>;
};

const activeParticipant = () => ({ participantId: PARTICIPANT_ID, leftAt: null, participant: { userId: USER_ID } });

function setup(scenario: Scenario = {}) {
  const participants = scenario.participants ?? [activeParticipant()];
  const status = scenario.status ?? 'active';
  const statusAfterUpdate = scenario.statusAfterUpdate === undefined ? 'reconnecting' : scenario.statusAfterUpdate;
  const callService = {
    getCallSession: jest.fn<any>().mockResolvedValue({ status, participants }),
    updateCallStatus: jest.fn<any>(async () => {
      if (statusAfterUpdate === null) throw new Error('db down');
      return { status: statusAfterUpdate, participants };
    }),
  } as any;
  const prisma = {
    callSession: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    participant: { findFirst: jest.fn<any>().mockResolvedValue(null) },
  } as unknown as PrismaClient;

  const handlers: Record<string, (...args: any[]) => any> = {};
  const roomEmit = jest.fn();
  const ioEmit = jest.fn();
  const socket = {
    id: 'socket-peer-1',
    on: jest.fn((event: string, fn: (...args: any[]) => any) => {
      handlers[event] = fn;
    }),
    emit: jest.fn(),
    to: jest.fn().mockReturnValue({ emit: roomEmit }),
    rooms: new Set<string>(['socket-peer-1', CALL_ROOM]),
    data: {},
  };
  const io = { to: jest.fn().mockReturnValue({ emit: ioEmit }) };

  new CallEventsHandler(...withCallRoster(prisma, callService)).setupCallEvents(socket as any, io as any, () => USER_ID);

  const relayed = (event: string) => roomEmit.mock.calls.filter(([name]) => name === event).map(([, payload]) => payload);
  const broadcastToAll = (event: string) => ioEmit.mock.calls.filter(([name]) => name === event);
  return { handlers, socket, relayed, broadcastToAll };
}

describe('call:peer-reconnecting / call:peer-reconnected (#24471)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('relays call:peer-reconnecting to the call room, sender excluded, identity stamped by the server', async () => {
    const { handlers, socket, relayed, broadcastToAll } = setup();

    await handlers[CALL_EVENTS.RECONNECTING]({ callId: CALL_ID, participantId: 'forged-participant', attempt: 2 });

    expect(socket.to).toHaveBeenCalledWith(CALL_ROOM);
    expect(relayed(SERVER_EVENTS.CALL_PEER_RECONNECTING)).toEqual([
      { callId: CALL_ID, participantId: PARTICIPANT_ID, userId: USER_ID, attempt: 2 },
    ]);
    expect(broadcastToAll(SERVER_EVENTS.CALL_PEER_RECONNECTING)).toEqual([]);
  });

  it('carries CallParticipant.participantId, never the row id call:participant-left carries — clients match by userId (#25359)', async () => {
    const ROW_ID = 'call-participant-row-1';
    const participants = [{ ...activeParticipant(), id: ROW_ID }];
    const lost = setup({ participants });
    const back = setup({ participants, status: 'reconnecting', statusAfterUpdate: 'active' });

    await lost.handlers[CALL_EVENTS.RECONNECTING]({ callId: CALL_ID, participantId: PARTICIPANT_ID, attempt: 1 });
    await back.handlers[CALL_EVENTS.RECONNECTED]({ callId: CALL_ID, participantId: PARTICIPANT_ID });

    const frames = [...lost.relayed(SERVER_EVENTS.CALL_PEER_RECONNECTING), ...back.relayed(SERVER_EVENTS.CALL_PEER_RECONNECTED)];
    expect(frames).toHaveLength(2);
    frames.forEach((frame) => {
      expect(frame).toMatchObject({ participantId: PARTICIPANT_ID, userId: USER_ID });
      expect(frame.participantId).not.toBe(ROW_ID);
    });
  });

  it('relays nothing when the caller is not an active participant of THIS call', async () => {
    const { handlers, relayed } = setup({ participants: [] });

    await handlers[CALL_EVENTS.RECONNECTING]({ callId: CALL_ID, participantId: PARTICIPANT_ID, attempt: 1 });

    expect(relayed(SERVER_EVENTS.CALL_PEER_RECONNECTING)).toEqual([]);
  });

  it('relays nothing while the call still rings: the server refused the reconnecting transition', async () => {
    const { handlers, relayed } = setup({ status: 'ringing', statusAfterUpdate: 'ringing' });

    await handlers[CALL_EVENTS.RECONNECTING]({ callId: CALL_ID, participantId: PARTICIPANT_ID, attempt: 1 });

    expect(relayed(SERVER_EVENTS.CALL_PEER_RECONNECTING)).toEqual([]);
  });

  it('relays nothing when the call has already ended', async () => {
    const { handlers, relayed } = setup({ status: 'ended', statusAfterUpdate: 'ended' });

    await handlers[CALL_EVENTS.RECONNECTING]({ callId: CALL_ID, participantId: PARTICIPANT_ID, attempt: 1 });

    expect(relayed(SERVER_EVENTS.CALL_PEER_RECONNECTING)).toEqual([]);
  });

  it('relays call:peer-reconnected on a genuine reconnect, stamped by the server', async () => {
    const { handlers, relayed } = setup({ status: 'reconnecting', statusAfterUpdate: 'active' });

    await handlers[CALL_EVENTS.RECONNECTED]({ callId: CALL_ID, participantId: 'forged-participant' });

    expect(relayed(SERVER_EVENTS.CALL_PEER_RECONNECTED)).toEqual([
      { callId: CALL_ID, participantId: PARTICIPANT_ID, userId: USER_ID },
    ]);
  });

  it('relays no end when no reconnect was in flight', async () => {
    const { handlers, relayed } = setup({ status: 'ringing', statusAfterUpdate: 'ringing' });

    await handlers[CALL_EVENTS.RECONNECTED]({ callId: CALL_ID, participantId: PARTICIPANT_ID });

    expect(relayed(SERVER_EVENTS.CALL_PEER_RECONNECTED)).toEqual([]);
  });

  it('relays no end when the call ended between the check and the write', async () => {
    const { handlers, relayed } = setup({ status: 'reconnecting', statusAfterUpdate: 'ended' });

    await handlers[CALL_EVENTS.RECONNECTED]({ callId: CALL_ID, participantId: PARTICIPANT_ID });

    expect(relayed(SERVER_EVENTS.CALL_PEER_RECONNECTED)).toEqual([]);
  });

  it('relays no end when the server could not write the transition', async () => {
    const { handlers, relayed } = setup({ status: 'reconnecting', statusAfterUpdate: null });

    await handlers[CALL_EVENTS.RECONNECTED]({ callId: CALL_ID, participantId: PARTICIPANT_ID });

    expect(relayed(SERVER_EVENTS.CALL_PEER_RECONNECTED)).toEqual([]);
  });

  it('#25850 — relays neither half in a call with more than two live participants: the call-wide event cannot say WHICH link failed', async () => {
    const participants = [
      activeParticipant(),
      { participantId: 'participant-2', leftAt: null, participant: { userId: 'user-2' } },
      { participantId: 'participant-3', leftAt: null, participant: { userId: 'user-3' } },
    ];
    const lost = setup({ participants });
    const back = setup({ participants, status: 'reconnecting', statusAfterUpdate: 'active' });

    await lost.handlers[CALL_EVENTS.RECONNECTING]({ callId: CALL_ID, participantId: PARTICIPANT_ID, attempt: 1 });
    await back.handlers[CALL_EVENTS.RECONNECTED]({ callId: CALL_ID, participantId: PARTICIPANT_ID });

    expect(lost.relayed(SERVER_EVENTS.CALL_PEER_RECONNECTING)).toEqual([]);
    expect(back.relayed(SERVER_EVENTS.CALL_PEER_RECONNECTED)).toEqual([]);
  });

  it('#25850 — still relays in a group call down to two live participants: one link, no ambiguity', async () => {
    const participants = [
      activeParticipant(),
      { participantId: 'participant-2', leftAt: null, participant: { userId: 'user-2' } },
      { participantId: 'participant-3', leftAt: new Date(0), participant: { userId: 'user-3' } },
    ];
    const { handlers, relayed } = setup({ participants });

    await handlers[CALL_EVENTS.RECONNECTING]({ callId: CALL_ID, participantId: PARTICIPANT_ID, attempt: 1 });

    expect(relayed(SERVER_EVENTS.CALL_PEER_RECONNECTING)).toHaveLength(1);
  });

  it('relays no end to a non participant', async () => {
    const { handlers, relayed } = setup({ status: 'reconnecting', statusAfterUpdate: 'active', participants: [] });

    await handlers[CALL_EVENTS.RECONNECTED]({ callId: CALL_ID, participantId: PARTICIPANT_ID });

    expect(relayed(SERVER_EVENTS.CALL_PEER_RECONNECTED)).toEqual([]);
  });
});
