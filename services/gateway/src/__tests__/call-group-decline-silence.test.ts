/**
 * #25563 — refuser un appel de GROUPE avant d'avoir rejoint ne termine pas
 * l'appel : ni `call:ended` ni `call_cancel` ne partent, et l'autre appareil du
 * même compte sonne jusqu'à son délai. Le refus ne parle qu'à CE compte —
 * et, sur la socket, qu'à ses appareils qui SONNENT : `call:ended` veut dire
 * « fini » pour un client livré, et l'appel de groupe continue (#9223).
 */
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { buildCallSilentPush } from '../services/call-push-mirroring';
import { silenceDecliningAccountDevices } from '../socketio/call-group-decline';
import { withLocalRooms } from './helpers/call-room-io';

type FakeSocket = { readonly id: string; readonly rooms: ReadonlySet<string> };

const ringing = (id: string): FakeSocket => ({ id, rooms: new Set([id, ROOMS.user('u1'), ROOMS.call('c1')]) });
const idle = (id: string): FakeSocket => ({ id, rooms: new Set([id, ROOMS.user('u1'), 'conversation:g1']) });

const makeIo = (accountSockets: readonly FakeSocket[] = []) => {
  const emit = jest.fn();
  const to = jest.fn(() => ({ emit }));
  const fetchSockets = jest.fn(async () => accountSockets);
  const inRoom = jest.fn(() => ({ fetchSockets }));
  return { io: withLocalRooms({ to, in: inRoom }) as never, to, emit, inRoom };
};

describe('silenceDecliningAccountDevices', () => {
  it('ends the ring on the account sockets that ring in the call room, and on them alone (#9223)', async () => {
    const { io, to, emit, inRoom } = makeIo([ringing('s-ring'), idle('s-idle')]);
    const pushService = { sendToUser: jest.fn().mockResolvedValue(undefined) };

    await silenceDecliningAccountDevices({ io, pushService: () => pushService }, { callId: 'c1', userId: 'u1' });

    expect(inRoom).toHaveBeenCalledWith(ROOMS.user('u1'));
    expect(to).toHaveBeenCalledTimes(1);
    expect(to).toHaveBeenCalledWith(['s-ring']);
    expect(emit).toHaveBeenCalledWith(CALL_EVENTS.ENDED, { callId: 'c1', duration: 0, reason: 'rejected' });
  });

  it('never tells a device that only shows the conversation that the call is over: no socket event when none rings', async () => {
    const { io, to, emit } = makeIo([idle('s-idle')]);
    const pushService = { sendToUser: jest.fn().mockResolvedValue(undefined) };

    await silenceDecliningAccountDevices({ io, pushService: () => pushService }, { callId: 'c1', userId: 'u1' });

    expect(to).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
    expect(pushService.sendToUser).toHaveBeenCalledTimes(1);
  });

  it('a failed socket lookup still sends the push', async () => {
    const io = withLocalRooms({ to: jest.fn(), in: jest.fn(() => ({ fetchSockets: jest.fn(async () => { throw new Error('adapter down'); }) })) }) as never;
    const pushService = { sendToUser: jest.fn().mockResolvedValue(undefined) };

    await expect(
      silenceDecliningAccountDevices({ io, pushService: () => pushService }, { callId: 'c1', userId: 'u1' })
    ).resolves.toBeUndefined();
    expect(pushService.sendToUser).toHaveBeenCalledTimes(1);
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
