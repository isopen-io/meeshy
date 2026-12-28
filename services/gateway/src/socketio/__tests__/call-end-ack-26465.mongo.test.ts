/**
 * L'ACCUSÉ D'UN RACCROCHÉ N'ATTEND PAS LE FOURNISSEUR DE PUSH (#26465).
 *
 * Le client patiente trois secondes, puis tient le raccroché pour perdu et le
 * renvoie. Ici le fournisseur ne répond JAMAIS : l'accusé doit venir quand même,
 * et la push d'annulation doit bien être partie.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { startLiveCallWorld, until, type LiveCallWorld, type Phone } from '../../__tests__/helpers/live-call-world';
import { describeWithMongod } from '../../__tests__/helpers/mongod-suite';

jest.setTimeout(120_000);

const CLIENT_PATIENCE_MS = 3_000;

type SilentPush = { readonly userId: string; readonly payload: { readonly data?: Record<string, unknown> } };

describeWithMongod('l’accusé de call:end devant un fournisseur de push muet (#26465)', () => {
  let world: LiveCallWorld;
  const pushed: SilentPush[] = [];

  beforeAll(async () => {
    world = await startLiveCallWorld('call-end-ack');
    world.handler.setPushNotificationService({
      sendToUser: (push: SilentPush) => {
        pushed.push(push);
        return new Promise(() => undefined);
      }
    } as never);
  });

  beforeEach(() => {
    pushed.length = 0;
  });

  afterAll(async () => {
    await world?.stop();
  });

  const hangUp = (phone: Phone, callId: string, reason?: string) =>
    phone.client.timeout(CLIENT_PATIENCE_MS).emitWithAck(CALL_EVENTS.END, { callId, reason });

  const cancelled = (userId: string) =>
    pushed.some((push) => push.userId === userId && push.payload.data?.type === 'call_cancel');

  it('l’appelant qui renonce est accusé, et l’appelé reçoit son annulation', async () => {
    const call = await world.inCall('direct', 2, 1);

    expect(await hangUp(call.seated[0]!, call.callId)).toEqual({ success: true });

    expect((await world.written(call.callId)).status).toBe('missed');
    await until(() => cancelled(call.members[1]!.userId));
  });

  it('le refus d’un appel à deux est accusé, et les autres appareils du compte se taisent', async () => {
    const call = await world.inCall('direct', 2, 1);
    const phone = await world.connect(call.members[1]!.userId);

    expect(await hangUp(phone, call.callId, 'rejected')).toEqual({ success: true });

    await until(() => cancelled(call.members[1]!.userId));
  });

  it('le refus d’un appel de groupe est accusé, avant comme après avoir rejoint pour sonner', async () => {
    const call = await world.inCall('group', 4, 2);
    const early = await world.connect(call.members[2]!.userId);
    const late = call.members[3]!;
    await world.callService.joinCall({ callId: call.callId, userId: late.userId, participantId: late.participantId, settings: {}, onRing: true });
    const ringing = await world.connect(late.userId, call.callId);

    expect(await hangUp(early, call.callId, 'rejected')).toEqual({ success: true });
    expect(await hangUp(ringing, call.callId, 'rejected')).toEqual({ success: true });

    await until(() => cancelled(call.members[2]!.userId) && cancelled(late.userId));
  });
});
