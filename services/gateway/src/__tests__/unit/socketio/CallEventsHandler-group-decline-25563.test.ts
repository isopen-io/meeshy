/**
 * CallEventsHandler — call:end handler
 *
 * Covers the call-termination flow: happy path (broadcast to both rooms, ack),
 * fallback branches (duration=null→0, endReason=null→'completed'), error paths
 * (endCall throws with and without .message), non-participant guard, and
 * unauthenticated guard.
 *
 * Branch targets (Istanbul):
 *  - Line 1593: `callSession.endReason || 'completed'` → null branch
 *  - Line 1597: `callSession.duration || 0`             → null branch
 *  - Lines 1624-1632: catch block + `error.message || 'Failed to end call'`
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

// ---------------------------------------------------------------------------
// Module-level mocks — must precede all imports
// ---------------------------------------------------------------------------

const mockEndCall = jest.fn<any>();
const mockClearRingingTimeout = jest.fn<any>();
const mockCreateCallSummaryMessage = jest.fn<any>();
const mockForceEndOrphanedCallSession = jest.fn<any>();
const mockGetCallSession = jest.fn<any>();
const mockResolveEndReason = jest.fn((reason?: string) => {
  switch (reason) {
    case 'missed': return 'missed';
    case 'rejected': return 'rejected';
    case 'failed': return 'failed';
    case 'connectionLost': return 'connectionLost';
    case 'heartbeatTimeout': return 'heartbeatTimeout';
    case 'garbageCollected': return 'garbageCollected';
    default: return 'completed';
  }
}) as jest.Mock<any>;

jest.mock('../../../services/CallService', () => {
  // Mirrors the real CallAlreadyEndedError (services/CallService.ts) — same
  // message shape `parseCallHandlerError` splits on, plus the `endReason`
  // the production class carries on top of it. Issue #3581: endCall() now
  // throws this on a call already in a terminal state instead of returning
  // silently — the handler must treat it as an idempotent no-op.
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
      endCall: mockEndCall,
      clearRingingTimeout: mockClearRingingTimeout,
      createCallSummaryMessage: mockCreateCallSummaryMessage,
      createLiveCallMessage: jest.fn<any>().mockResolvedValue(null),
      forceEndOrphanedCallSession: mockForceEndOrphanedCallSession,
      getCallSession: mockGetCallSession,
      resolveEndReason: mockResolveEndReason,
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
  isValidationFailure: jest.fn((r) => !r.success),
}));

const mockCheckRateLimit = jest.fn<any>().mockResolvedValue(true);
jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter'),
    probes: { allowed: mockCheckRateLimit },
    module: { checkSocketRateLimit: jest.fn().mockResolvedValue(true) },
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
import { CallAlreadyEndedError } from '../../../services/CallService';
import { CALL_EVENTS, CALL_ERROR_CODES } from '@meeshy/shared/types/video-call';
import { validateSocketEvent } from '../../../middleware/validation';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CALLER_ID = 'user-caller-abc';
const CALL_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439012';
const PARTICIPANT_ID = 'participant-abc';

const END_DATA = { callId: CALL_ID, reason: 'hangup' };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCallSession(overrides: Partial<{
  id: string;
  conversationId: string;
  duration: number | null;
  endReason: string | null;
  status: string;
}> = {}) {
  return {
    id: CALL_ID,
    conversationId: CONV_ID,
    duration: 60,
    endReason: 'hangup',
    status: 'ended',
    ...overrides,
  };
}

function makePrisma(overrides: {
  callSessionFindUnique?: jest.MockedFunction<any>;
  participantFindFirst?: jest.MockedFunction<any>;
} = {}) {
  return {
    callSession: {
      findUnique: overrides.callSessionFindUnique
        ?? jest.fn<any>().mockResolvedValue({ conversationId: CONV_ID }),
    },
    participant: {
      findFirst: overrides.participantFindFirst
        ?? jest.fn<any>().mockResolvedValue({ id: PARTICIPANT_ID }),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
  } as unknown as PrismaClient;
}

function makeSocket(rooms: string[] = []) {
  const handlers: Record<string, (...args: any[]) => any> = {};
  const directEmit = jest.fn<any>();
  const socketToEmit = jest.fn<any>();
  const socket = {
    id: 'socket-test-1',
    on: jest.fn((event: string, fn: (...args: any[]) => any) => {
      handlers[event] = fn;
    }),
    emit: directEmit,
    to: jest.fn().mockReturnValue({ emit: socketToEmit }),
    leave: jest.fn<any>(),
    rooms: new Set<string>(['socket-test-1', ...rooms]),
    data: {},
  };
  return { socket, handlers, directEmit, socketToEmit };
}

function makeIo() {
  const roomEmit = jest.fn<any>();
  const fetchSockets = jest.fn<any>().mockResolvedValue([]);
  const io = {
    to: jest.fn<any>().mockReturnValue({ emit: roomEmit }),
    in: jest.fn<any>().mockReturnValue({ fetchSockets }),
  };
  return { io, roomEmit, fetchSockets };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------


describe('CallEventsHandler — call:end, refus de groupe (#25563)', () => {
  const REJECT_DATA = { callId: CALL_ID, reason: 'rejected' };

  beforeEach(() => {
    jest.clearAllMocks();
    (validateSocketEvent as jest.MockedFunction<any>).mockReturnValue({ success: true });
  });

    it('group call (#25563): the decliner\'s other devices stop ringing — user room + call_cancel to that account alone', async () => {
      mockGetCallSession.mockResolvedValue({
        answeredAt: null,
        participants: [{ participantId: 'other-participant', leftAt: null, participant: { userId: 'other-user' } }],
      });
      mockEndCall.mockResolvedValue(makeCallSession({ status: 'ringing' }));

      const prisma = makePrisma();
      const { socket, handlers } = makeSocket();
      const { io, roomEmit } = makeIo();
      const pushService = { sendToUser: jest.fn<any>().mockResolvedValue(undefined) };

      const handler = new CallEventsHandler(prisma);
      handler.setPushNotificationService(pushService as any);
      handler.setupCallEvents(socket as any, io, () => CALLER_ID);
      await handlers[CALL_EVENTS.END](REJECT_DATA, jest.fn<any>());

      expect(io.to).toHaveBeenCalledTimes(1);
      expect(io.to).toHaveBeenCalledWith(`user:${CALLER_ID}`);
      expect(roomEmit).toHaveBeenCalledWith(CALL_EVENTS.ENDED, { callId: CALL_ID, duration: 0, reason: 'rejected' });
      expect(pushService.sendToUser).toHaveBeenCalledTimes(1);
      expect(pushService.sendToUser).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: CALLER_ID,
          payload: expect.objectContaining({ data: { type: 'call_cancel', callId: CALL_ID, reason: 'declined_elsewhere' } }),
        })
      );
    });
});
