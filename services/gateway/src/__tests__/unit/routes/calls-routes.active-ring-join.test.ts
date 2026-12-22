/**
 * GET /calls/active — LA RELANCE NE REPREND QU'UN APPEL OÙ L'ON A PRIS PART (#24466).
 *
 * iOS et Android relisent cette route à la première connexion d'une app relancée
 * et REJOIGNENT seuls l'appel servi, micro ouvert. Or ils rejoignent la salle dès
 * la SONNERIE (`call:join` + `onRing`, #24453) : la ligne vivante d'un appelé qui
 * n'a jamais décroché — app tuée pendant qu'un groupe sonnait — ferait décrocher
 * l'appareil sans geste (#13504). Une ligne de sonnerie seule ne se sert donc
 * pas ; une ligne sans le marqueur (client ancien, ligne d'avant le champ) garde
 * son sens d'avant (#9223).
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

// ─── Module-level mock variables (hoisted before jest.mock()) ─────────────────

const mockInitiateCall = jest.fn<any>();
const mockGetCallSession = jest.fn<any>();
const mockGetCallTranscript = jest.fn<any>();
const mockEndCall = jest.fn<any>();
const mockJoinCall = jest.fn<any>();
const mockLeaveCall = jest.fn<any>();
const mockGetActiveCallForConversation = jest.fn<any>();
const mockListHistory = jest.fn<any>();
const mockFinalizeCallSummary = jest.fn<any>();
const mockBroadcastCallEndedIfTerminal = jest.fn<any>();
const mockInvalidateSignalCache = jest.fn<any>();
const mockBroadcastParticipantLeft = jest.fn<any>();

const mockSendSuccess = jest.fn<any>((reply: any, data: any, opts?: any) => {
  const statusCode = opts?.statusCode ?? 200;
  reply.statusCode = statusCode;
  reply._body = { success: true, data };
  return reply;
});

// ─── Module mocks ─────────────────────────────────────────────────────────────

jest.mock('../../../services/CallService', () => {
  // Mirrors the real CallAlreadyEndedError (services/CallService.ts) — same
  // message shape `parseCallHandlerError` splits on, plus the `endReason`
  // the production class carries on top of it. Issue #3581: endCall() now
  // throws this on a call already in a terminal state instead of returning
  // silently — the route must treat it as an idempotent 200, not an error.
  class CallAlreadyEndedError extends Error {
    readonly endReason: string;
    constructor(endReason: string) {
      super('CALL_ENDED: This call has already ended');
      this.name = 'CallAlreadyEndedError';
      this.endReason = endReason;
    }
  }
  return {
    CallService: jest.fn<any>().mockImplementation(() => ({
      initiateCall: (...args: any[]) => mockInitiateCall(...args),
      getCallSession: (...args: any[]) => mockGetCallSession(...args),
      getCallTranscript: (...args: any[]) => mockGetCallTranscript(...args),
      endCall: (...args: any[]) => mockEndCall(...args),
      joinCall: (...args: any[]) => mockJoinCall(...args),
      leaveCall: (...args: any[]) => mockLeaveCall(...args),
      getActiveCallForConversation: (...args: any[]) =>
        mockGetActiveCallForConversation(...args),
      listHistory: (...args: any[]) => mockListHistory(...args),
      finalizeCallSummary: (...args: any[]) => mockFinalizeCallSummary(...args),
      broadcastCallEndedIfTerminal: (...args: any[]) => mockBroadcastCallEndedIfTerminal(...args),
      invalidateSignalCache: (...args: any[]) => mockInvalidateSignalCache(...args),
      broadcastParticipantLeft: (...args: any[]) => mockBroadcastParticipantLeft(...args),
    })),
    CallAlreadyEndedError,
  };
});

jest.mock('../../../middleware/auth', () => ({
  createUnifiedAuthMiddleware: jest.fn<any>().mockReturnValue(jest.fn<any>()),
}));

jest.mock('../../../middleware/validation', () => ({
  createValidationMiddleware: jest.fn<any>().mockReturnValue(jest.fn<any>()),
}));

jest.mock('../../../middleware/rate-limit', () => ({
  ROUTE_RATE_LIMITS: { initiateCall: {}, joinCall: {}, callOperations: {}, activeCallProbe: {} },
}));

jest.mock('../../../utils/logger', () => ({
  logger: {
    info: jest.fn<any>(),
    warn: jest.fn<any>(),
    error: jest.fn<any>(),
    debug: jest.fn<any>(),
  },
}));

jest.mock('../../../utils/response', () => {
  const actual = jest.requireActual('../../../utils/response') as Record<string, any>;
  return {
    ...actual,
    sendSuccess: (...args: any[]) => mockSendSuccess(...args),
  };
});

// ─── Import SUT after mocks ────────────────────────────────────────────────────

import callRoutes from '../../../routes/calls';
import {
  USER_ID,
  createMockFastify,
  createMockReply,
  getRoute,
  makeActiveCall,
  makeRequest,
} from '../../helpers/calls-routes-harness';

const OTHER_USER_ID = '507f1f77bcf86cd799439066';

type Line = { leftAt?: Date | null; ringJoinedAt?: Date | null; answeredAt?: Date | null };

const row = (userId: string, line: Line = {}) => ({
  id: `row-${userId}`,
  participantId: `part-${userId}`,
  participant: { id: `part-${userId}`, userId, user: null },
  leftAt: null,
  ...line,
});

async function probe(participants: ReturnType<typeof row>[]) {
  const { fastify, routes } = createMockFastify({
    participant: { findFirst: jest.fn<any>() },
    callSession: {
      findFirst: jest.fn<any>().mockResolvedValue(makeActiveCall({ participants })),
    },
  });
  callRoutes(fastify);
  const reply = createMockReply();
  await getRoute(routes, 'GET', '/calls/active')(makeRequest(), reply);
  return reply;
}

describe('GET /calls/active — une ligne de sonnerie seule ne se reprend pas (#24466)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('rend 404 NO_ACTIVE_CALL quand la seule ligne vivante du demandeur est une sonnerie jamais décrochée', async () => {
    const reply = await probe([
      row(OTHER_USER_ID, { answeredAt: new Date() }),
      row(USER_ID, { ringJoinedAt: new Date(), answeredAt: null }),
    ]);

    expect(reply.status).toHaveBeenCalledWith(404);
    expect(reply._body?.error).toBe('NO_ACTIVE_CALL');
  });

  it('sert l’appel quand la ligne de sonnerie a décroché (réponse SDP échangée)', async () => {
    const reply = await probe([
      row(OTHER_USER_ID, { answeredAt: new Date() }),
      row(USER_ID, { ringJoinedAt: new Date(), answeredAt: new Date() }),
    ]);

    expect(reply._body).toMatchObject({ success: true });
  });

  it('sert l’appel d’une ligne sans marqueur — client ancien ou ligne d’avant le champ (#9223)', async () => {
    const reply = await probe([row(OTHER_USER_ID), row(USER_ID)]);

    expect(reply._body).toMatchObject({ success: true });
  });

  it('ne lit que les lignes du demandeur : la sonnerie d’un autre membre ne masque pas l’appel', async () => {
    const reply = await probe([
      row(OTHER_USER_ID, { ringJoinedAt: new Date(), answeredAt: null }),
      row(USER_ID, { answeredAt: new Date() }),
    ]);

    expect(reply._body).toMatchObject({ success: true });
  });

  it('une ligne quittée ne compte pas : seule la ligne vivante du demandeur décide', async () => {
    const reply = await probe([
      row(OTHER_USER_ID, { answeredAt: new Date() }),
      row(USER_ID, { leftAt: new Date(), answeredAt: new Date() }),
      row(USER_ID, { ringJoinedAt: new Date(), answeredAt: null }),
    ]);

    expect(reply.status).toHaveBeenCalledWith(404);
  });
});
