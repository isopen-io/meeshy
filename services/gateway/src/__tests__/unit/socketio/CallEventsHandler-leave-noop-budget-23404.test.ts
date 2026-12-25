/**
 * #23404 — « un pré-vol de nettoyage d'appel qui ne nettoie rien ne consomme
 * plus le budget qui terminera l'appel ».
 *
 * Ce témoin monte le VRAI `SocketRateLimiter` — le module n'est pas doublé —
 * parce que la propriété gardée est un COMPTE sur un seau partagé : un double
 * qui rend le verdict qu'on lui dit ne peut pas la voir (§ « un témoin de
 * VALEUR n'atteste une clause que si son double la LIT »).
 *
 * Ce qu'il mesure, et c'est la preuve demandée par l'issue : vingt pré-vols
 * SANS zombie — le cas NOMINAL, iOS en émettant un avant chaque appel sortant —
 * ne ferment pas le seau qui terminera l'appel.
 *
 * @jest-environment node
 */
import { jest, describe, it, expect, beforeEach, afterAll } from '@jest/globals';

const mockLeaveCall = jest.fn<any>();
const mockGetCallSession = jest.fn<any>();

jest.mock('../../../services/CallService', () => ({
  ...(jest.requireActual('../../../services/CallService') as object),
  CallService: jest.fn().mockImplementation(() => ({
    leaveCall: mockLeaveCall,
    getCallSession: mockGetCallSession,
    createCallSummaryMessage: jest.fn<any>().mockResolvedValue(null),
    createLiveCallMessage: jest.fn<any>().mockResolvedValue(null),
    initiateCall: jest.fn<any>(),
    joinCall: jest.fn<any>(),
    endCall: jest.fn<any>(),
    generateIceServers: jest.fn<any>().mockReturnValue([]),
    clearRingingTimeout: jest.fn<any>(),
    scheduleRingingTimeout: jest.fn<any>(),
    listHistory: jest.fn<any>(),
    handleMissedCall: jest.fn<any>(),
  })),
}));

jest.mock('../../../services/notifications/NotificationService', () => ({ NotificationService: jest.fn() }));
jest.mock('../../../services/PushNotificationService', () => ({ PushNotificationService: jest.fn() }));

jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn(() => ({ success: true })),
  isValidationFailure: jest.fn((r: any) => !r.success),
}));

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { CallEventsHandler } from '../../../socketio/CallEventsHandler';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { getSocketRateLimiter, SOCKET_RATE_LIMITS } from '../../../utils/socket-rate-limiter';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { withLocalRooms } from '../../helpers/call-room-io';

const USER_ID = 'user-prevol';
const CALL_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439012';
const BUDGET = SOCKET_RATE_LIMITS.CALL_LEAVE;
const ALLOWANCE = SOCKET_RATE_LIMITS.CALL_LEAVE_NOOP;

const limiter = getSocketRateLimiter();
const compte = async (): Promise<number> => (await limiter.getRateLimitInfo(USER_ID, BUDGET)).count;

const zombie = () => ({
  id: CALL_ID,
  conversationId: CONV_ID,
  status: 'active',
  participants: [
    { id: 'call-participant-abc', participantId: 'membership-abc', callSessionId: CALL_ID, leftAt: null, participant: { userId: USER_ID } },
  ],
});

function makePrisma(activeCalls: readonly unknown[]) {
  return {
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({ id: 'membership-abc' }),
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
    callSession: {
      findMany: jest.fn<any>().mockResolvedValue(activeCalls),
      findUnique: jest.fn<any>().mockResolvedValue({ conversationId: CONV_ID }),
    },
  } as unknown as PrismaClient;
}

function monte(activeCalls: readonly unknown[] = []) {
  const handlers: Record<string, (...args: any[]) => any> = {};
  const socket = {
    id: 'socket-prevol',
    on: jest.fn((event: string, fn: (...args: any[]) => any) => { handlers[event] = fn; }),
    emit: jest.fn<any>(),
    join: jest.fn<any>(),
    leave: jest.fn<any>(),
    to: jest.fn<any>().mockReturnValue({ emit: jest.fn() }),
    data: {},
  };
  const io = withLocalRooms({
    to: jest.fn<any>().mockReturnValue({ emit: jest.fn() }),
    in: jest.fn<any>().mockReturnValue({ fetchSockets: jest.fn<any>().mockResolvedValue([]) }),
  });
  const handler = new CallEventsHandler(makePrisma(activeCalls));
  handler.setupCallEvents(socket as any, io as any, () => USER_ID);
  return { handlers, socket, handler };
}

describe('call:force-leave — un pré-vol qui ne nettoie rien ne ferme pas la terminaison (#23404)', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await limiter.reset(USER_ID, BUDGET);
    await limiter.reset(USER_ID, ALLOWANCE);
    mockLeaveCall.mockResolvedValue({ id: CALL_ID, conversationId: CONV_ID, status: 'ended', duration: 0, endReason: null, mode: 'p2p' });
  });

  afterAll(() => {
    limiter.destroy();
  });

  it('un pré-vol SANS zombie rend son jeton : le seau retombe à zéro', async () => {
    const { handlers } = monte([]);

    await handlers['call:force-leave']({ conversationId: CONV_ID });

    expect(mockLeaveCall).not.toHaveBeenCalled();
    expect(await compte()).toBe(0);
  });

  it('VINGT pré-vols sans zombie laissent de quoi TERMINER l’appel — le seau n’est pas fermé', async () => {
    const { handlers } = monte([]);

    for (let i = 0; i < BUDGET.maxRequests; i += 1) {
      await handlers['call:force-leave']({ conversationId: CONV_ID });
    }

    /* Dix rendus couverts par l'allocation, dix non : le seau garde exactement
       ce que l'allocation n'a pas couvert, et il reste de la place. */
    expect(await compte()).toBe(BUDGET.maxRequests - ALLOWANCE.maxRequests);
    const terminaison = await limiter.spend(USER_ID, BUDGET);
    expect(terminaison.allowed).toBe(true);
  });

  it('un pré-vol qui nettoie VRAIMENT un zombie paie son jeton', async () => {
    const { handlers } = monte([zombie()]);

    await handlers['call:force-leave']({ conversationId: CONV_ID });

    expect(mockLeaveCall).toHaveBeenCalledTimes(1);
    expect(await compte()).toBe(1);
  });

  it('un pré-vol dont le nettoyage ÉCHOUE paie son jeton (#20795) — une tentative n’est pas un no-op', async () => {
    mockLeaveCall.mockRejectedValue(new Error('base indisponible'));
    const { handlers } = monte([zombie()]);

    await handlers['call:force-leave']({ conversationId: CONV_ID });

    expect(await compte()).toBe(1);
  });
});

describe('call:leave — un départ d’un participant DÉJÀ parti rend son jeton (#23404)', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await limiter.reset(USER_ID, BUDGET);
    await limiter.reset(USER_ID, ALLOWANCE);
  });

  afterAll(() => {
    limiter.destroy();
  });

  it('participant déjà parti : rien n’est quitté, le jeton se rend', async () => {
    mockGetCallSession.mockResolvedValue({
      id: CALL_ID,
      conversationId: CONV_ID,
      participants: [
        { id: 'p1', participantId: 'membership-abc', leftAt: new Date(), participant: { userId: USER_ID } },
      ],
    });
    const { handlers } = monte([]);

    await handlers[CALL_EVENTS.LEAVE]({ callId: CALL_ID });

    expect(mockLeaveCall).not.toHaveBeenCalled();
    expect(await compte()).toBe(0);
  });

  it('un départ RÉEL paie son jeton', async () => {
    mockGetCallSession.mockResolvedValue({
      id: CALL_ID,
      conversationId: CONV_ID,
      participants: [
        { id: 'p1', participantId: 'membership-abc', leftAt: null, participant: { userId: USER_ID } },
      ],
    });
    mockLeaveCall.mockResolvedValue({ id: CALL_ID, conversationId: CONV_ID, status: 'active', duration: 0, endReason: null, mode: 'p2p', participants: [] });
    const { handlers } = monte([]);

    await handlers[CALL_EVENTS.LEAVE]({ callId: CALL_ID });

    expect(mockLeaveCall).toHaveBeenCalledTimes(1);
    expect(await compte()).toBe(1);
  });
});
