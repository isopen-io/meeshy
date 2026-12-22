/**
 * #25890 — un décroché qui échoue avant de joindre l'appel termine l'appel en
 * `failed` ; l'autre appareil de l'appelé, réveillé par la seule push, doit
 * cesser de sonner (push silencieuse `call_cancel`), une fois par appel, et
 * sans « appel manqué ».
 */
import { jest, describe, it, expect } from '@jest/globals';

jest.mock('../../../services/CallService', () => ({
  ...(jest.requireActual('../../../services/CallService') as object),
  CallService: jest.fn().mockImplementation(() => ({})),
}));
jest.mock('../../../services/notifications/NotificationService', () => ({ NotificationService: jest.fn() }));
jest.mock('../../../services/PushNotificationService', () => ({ PushNotificationService: jest.fn() }));
jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { CallEventsHandler } from '../../../socketio/CallEventsHandler';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

const CALL_ID = '507f1f77bcf86cd799439011';
const CONV_ID = '507f1f77bcf86cd799439012';

const makeHandler = (answeredAt: Date | null) => {
  const prisma = {
    participant: { findMany: jest.fn<any>().mockResolvedValue([{ userId: 'caller' }, { userId: 'callee' }]) },
    callParticipant: {
      findMany: jest.fn<any>().mockResolvedValue([
        { role: 'initiator', ringJoinedAt: null, answeredAt: null, participant: { userId: 'caller' } },
        { role: 'participant', ringJoinedAt: new Date(), answeredAt: null, participant: { userId: 'callee' } },
      ]),
    },
    callSession: { findUnique: jest.fn<any>().mockResolvedValue({ answeredAt }) },
  } as unknown as PrismaClient;
  const sendToUser = jest.fn<any>().mockResolvedValue(undefined);
  const handler = new CallEventsHandler(prisma);
  handler.setPushNotificationService({ sendToUser } as any);
  const io = { to: jest.fn().mockReturnValue({ emit: jest.fn() }) } as any;
  return { handler, io, sendToUser };
};

const end = (h: ReturnType<typeof makeHandler>, reason: string) =>
  h.handler.broadcastCallEndedForTerminatedCall(h.io, CALL_ID, CONV_ID, {
    callId: CALL_ID, duration: 0, endedBy: 'callee', reason,
  } as any);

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
