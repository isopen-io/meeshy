/**
 * #25890 — un décroché qui échoue avant de joindre l'appel termine l'appel en
 * `failed` ; l'autre appareil de l'appelé, réveillé par la seule push, doit
 * cesser de sonner (push silencieuse `call_cancel`), une fois par appel, et
 * sans « appel manqué ».
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockEndCall = jest.fn<any>();
const mockGetCallSession = jest.fn<any>();

jest.mock('../../../services/CallService', () => ({
  ...(jest.requireActual('../../../services/CallService') as object),
  CallService: jest.fn().mockImplementation(() => ({
    endCall: mockEndCall,
    getCallSession: mockGetCallSession,
    clearRingingTimeout: jest.fn(),
    createCallSummaryMessage: jest.fn<any>().mockResolvedValue(null),
    createLiveCallMessage: jest.fn<any>().mockResolvedValue(null),
    forceEndOrphanedCallSession: jest.fn<any>(),
    resolveEndReason: jest.fn((reason?: string) => reason ?? 'completed'),
  })),
}));
jest.mock('../../../services/notifications/NotificationService', () => ({ NotificationService: jest.fn() }));
jest.mock('../../../services/PushNotificationService', () => ({ PushNotificationService: jest.fn() }));
jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn(() => ({ success: true })),
  isValidationFailure: jest.fn((r: { success: boolean }) => !r.success),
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
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { CallEventsHandler } from '../../../socketio/CallEventsHandler';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { withLocalRooms } from '../../helpers/call-room-io';

const CALL_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439012';

const callerLine = { role: 'initiator', ringJoinedAt: null, answeredAt: null, participant: { userId: 'caller' } };
const calleeRingLine = { role: 'participant', ringJoinedAt: new Date(), answeredAt: null, participant: { userId: 'callee' } };

const makePrisma = (answeredAt: Date | null) =>
  ({
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({ id: 'part-callee' }),
      findMany: jest.fn<any>().mockResolvedValue([{ userId: 'caller' }, { userId: 'callee' }]),
    },
    callParticipant: { findMany: jest.fn<any>().mockResolvedValue([callerLine, calleeRingLine]) },
    callSession: { findUnique: jest.fn<any>().mockResolvedValue({ answeredAt, conversationId: CONV_ID }) },
  }) as unknown as PrismaClient;

const makeHandler = (answeredAt: Date | null) => {
  const sendToUser = jest.fn<any>().mockResolvedValue(undefined);
  const handler = new CallEventsHandler(makePrisma(answeredAt));
  handler.setPushNotificationService({ sendToUser } as any);
  const io = withLocalRooms({
    to: jest.fn().mockReturnValue({ emit: jest.fn() }),
    in: jest.fn().mockReturnValue({ fetchSockets: jest.fn<any>().mockResolvedValue([]) }),
  }) as any;
  return { handler, io, sendToUser };
};

/** La push part à côté de l'annonce : on lui laisse le temps de partir avant de dire qu'elle n'est pas partie. */
const end = async (h: ReturnType<typeof makeHandler>, reason: string) => {
  await h.handler.broadcastCallEndedForTerminatedCall(h.io, CALL_ID, CONV_ID, {
    callId: CALL_ID, duration: 0, endedBy: 'callee', reason,
  } as any);
  await new Promise(setImmediate);
};

describe('call_cancel après un décroché en échec (#25890)', () => {
  it('failed avant réponse : la push part une fois, même si la fin est rejouée', async () => {
    const h = makeHandler(null);
    await end(h, 'failed');
    await end(h, 'failed');
    expect(h.sendToUser).toHaveBeenCalledTimes(1);
    expect(h.sendToUser.mock.calls[0][0]).toMatchObject({ userId: 'callee' });
  });

  it('failed après réponse : aucune push', async () => {
    const h = makeHandler(new Date());
    await end(h, 'failed');
    expect(h.sendToUser).not.toHaveBeenCalled();
  });

  it('rejected reste annoncé', async () => {
    const h = makeHandler(null);
    await end(h, 'rejected');
    expect(h.sendToUser).toHaveBeenCalledTimes(1);
  });

  it('completed ne coupe rien', async () => {
    const h = makeHandler(null);
    await end(h, 'completed');
    expect(h.sendToUser).not.toHaveBeenCalled();
  });
});

describe('call:end « failed » d\'un appelé en sonnerie seule (#25890, de bout en bout)', () => {
  beforeEach(() => jest.clearAllMocks());

  const endFromRingingCallee = async (graved: { status: string; endReason: string }) => {
    mockGetCallSession.mockResolvedValue({
      answeredAt: null,
      conversation: { type: 'direct' },
      invitedUserIds: [],
      participants: [
        { id: 'line-callee', participantId: 'part-callee', leftAt: null, ...calleeRingLine },
        { id: 'line-caller', participantId: 'part-caller', leftAt: null, ...callerLine },
      ],
    });
    mockEndCall.mockResolvedValue({ id: CALL_ID, conversationId: CONV_ID, duration: 0, ...graved });
    const h = makeHandler(null);
    const missedNotice = jest.spyOn(h.handler as any, 'handleMissedCall').mockResolvedValue(undefined as never);
    const handlers: Record<string, (...args: any[]) => any> = {};
    const socket = {
      id: 'socket-callee-web',
      on: jest.fn((event: string, fn: (...args: any[]) => any) => { handlers[event] = fn; }),
      emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: jest.fn() }),
      leave: jest.fn<any>(),
      rooms: new Set<string>(['socket-callee-web']),
      data: {},
    };
    h.handler.setupCallEvents(socket as any, h.io, () => 'callee');
    const ack = jest.fn();
    await handlers[CALL_EVENTS.END]({ callId: CALL_ID, reason: 'failed' }, ack);
    // La push part sans retenir l'accusé (#26465) : on la laisse sortir.
    await new Promise((resolve) => setImmediate(resolve));
    return { ...h, ack, missedNotice };
  };

  it('éteint l\'autre appareil de l\'appelé par une push call_cancel sans raison, et ne crée aucun appel manqué', async () => {
    const { sendToUser, missedNotice, ack } = await endFromRingingCallee({ status: 'ended', endReason: 'failed' });

    expect(ack).toHaveBeenCalledWith({ success: true });
    expect(sendToUser).toHaveBeenCalledTimes(1);
    expect(sendToUser).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'callee',
        payload: expect.objectContaining({ data: { type: 'call_cancel', callId: CALL_ID } }),
      })
    );
    expect(missedNotice).not.toHaveBeenCalled();
  });

  it('témoin de contraste : la même fin rangée « manqué » notifie l\'appel manqué', async () => {
    const { missedNotice } = await endFromRingingCallee({ status: 'missed', endReason: 'missed' });

    expect(missedNotice).toHaveBeenCalledWith(CALL_ID);
  });
});
