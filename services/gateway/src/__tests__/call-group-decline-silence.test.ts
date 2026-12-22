/**
 * #25563 — refuser un appel de GROUPE avant d'avoir rejoint ne termine pas
 * l'appel : ni `call:ended` ni `call_cancel` ne partent, et l'autre appareil du
 * même compte sonne jusqu'à son délai. Le refus ne parle qu'à CE compte.
 */
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { buildCallSilentPush } from '../services/call-push-mirroring';
import { silenceDecliningAccountDevices } from '../socketio/call-group-decline';

const makeIo = () => {
  const emit = jest.fn();
  const to = jest.fn(() => ({ emit }));
  return { io: { to } as never, to, emit };
};

describe('silenceDecliningAccountDevices', () => {
  it('ends the ring on the decliner user room only, without touching the call room', async () => {
    const { io, to, emit } = makeIo();
    const pushService = { sendToUser: jest.fn().mockResolvedValue(undefined) };

    await silenceDecliningAccountDevices({ io, pushService: () => pushService }, { callId: 'c1', userId: 'u1' });

    expect(to).toHaveBeenCalledTimes(1);
    expect(to).toHaveBeenCalledWith(ROOMS.user('u1'));
    expect(emit).toHaveBeenCalledWith(CALL_EVENTS.ENDED, { callId: 'c1', duration: 0, reason: 'rejected' });
  });

  it('sends the call_cancel push to the decliner alone, saying it was declined elsewhere', async () => {
    const { io } = makeIo();
    const pushService = { sendToUser: jest.fn().mockResolvedValue(undefined) };

    await silenceDecliningAccountDevices({ io, pushService: () => pushService }, { callId: 'c1', userId: 'u1' });

    expect(pushService.sendToUser).toHaveBeenCalledTimes(1);
    expect(pushService.sendToUser).toHaveBeenCalledWith(
      buildCallSilentPush({ userId: 'u1', type: 'call_cancel', callId: 'c1', reason: 'declined_elsewhere' })
    );
  });

  it('survives a push failure and a missing push service', async () => {
    const { io } = makeIo();
    const failing = { sendToUser: jest.fn().mockRejectedValue(new Error('apns down')) };

    await expect(
      silenceDecliningAccountDevices({ io, pushService: () => failing }, { callId: 'c1', userId: 'u1' })
    ).resolves.toBeUndefined();
    await expect(
      silenceDecliningAccountDevices({ io, pushService: () => null }, { callId: 'c1', userId: 'u1' })
    ).resolves.toBeUndefined();
  });
});

describe('buildCallSilentPush reason (additive, #9223)', () => {
  it('leaves the payload untouched without a reason, so an old client sees the same data', () => {
    expect(buildCallSilentPush({ userId: 'u', type: 'call_cancel', callId: 'c' }).payload.data).toEqual({
      type: 'call_cancel',
      callId: 'c',
    });
  });

  it('adds the reason beside type and callId when given', () => {
    expect(
      buildCallSilentPush({ userId: 'u', type: 'call_cancel', callId: 'c', reason: 'declined_elsewhere' }).payload.data
    ).toEqual({ type: 'call_cancel', callId: 'c', reason: 'declined_elsewhere' });
  });
});
