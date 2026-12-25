/**
 * UN DÉPART QUI ÉCHOUE NE COUPE QUE CE QU'IL AURAIT COUPÉ (#26465).
 *
 * Vraie base, vrai serveur Socket.IO, vrais clients : une seule erreur
 * passagère est glissée dans le service d'appel, puis on lit la ligne écrite et
 * ce que chacun a reçu.
 *
 * @jest-environment node
 */
import { afterAll, afterEach, beforeAll, expect, it, jest } from '@jest/globals';

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import type { CallStatus } from '@meeshy/shared/prisma/client';
import { CLIENT_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { startLiveCallWorld, until, type LiveCallWorld, type Phone } from '../../__tests__/helpers/live-call-world';
import { describeWithMongod } from '../../__tests__/helpers/mongod-suite';

jest.setTimeout(120_000);

const OUTAGE = new Error('panne passagère');

describeWithMongod('la reprise d’un départ en échec, sur une vraie base (#26465)', () => {
  let world: LiveCallWorld;

  beforeAll(async () => {
    world = await startLiveCallWorld('call-departure-recovery');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await world?.stop();
  });

  const hangUp = (phone: Phone, callId: string, reason?: string) =>
    new Promise<{ success: boolean }>((resolve) => phone.client.emit(CALL_EVENTS.END, { callId, reason }, resolve));

  const gestures = [
    { name: 'call:leave', go: (phone: Phone, call: { callId: string }) => phone.client.emit(CALL_EVENTS.LEAVE, { callId: call.callId }) },
    { name: 'call:force-leave', go: (phone: Phone, call: { conversationId: string }) => phone.client.emit(CLIENT_EVENTS.CALL_FORCE_LEAVE, { conversationId: call.conversationId }) },
    { name: 'call:end', go: (phone: Phone, call: { callId: string }) => phone.client.emit(CALL_EVENTS.END, { callId: call.callId }) }
  ] as const;

  it.each(gestures)('en groupe, $name en échec fait partir la personne seule : les autres gardent leur appel', async ({ go }) => {
    const call = await world.inCall('group', 3, 3);
    jest.spyOn(world.callService, 'leaveCall').mockRejectedValueOnce(OUTAGE);

    go(call.seated[1]!, { callId: call.callId, conversationId: call.conversationId });

    await until(async () => (await world.written(call.callId)).live.length < 3);
    await until(() => call.seated[2]!.heard.includes(CALL_EVENTS.PARTICIPANT_LEFT));
    const after = await world.written(call.callId);
    expect(['ended', 'missed', 'failed', 'rejected']).not.toContain(after.status);
    expect(after.live).toEqual([call.members[0]!.participantId, call.members[2]!.participantId].sort());
    expect(call.seated[0]!.heard).not.toContain(CALL_EVENTS.ENDED);
    expect(call.seated[2]!.heard).not.toContain(CALL_EVENTS.ENDED);
  });

  it('une personne étrangère à l’appel n’y change rien, même si sa demande tombe sur une panne', async () => {
    const call = await world.inCall('direct', 2, 2);
    const before = await world.written(call.callId);
    const { members: [stranger] } = await world.people('direct', 1);
    const phone = await world.connect(stranger!.userId);
    jest.spyOn(world.callService, 'getCallSession').mockRejectedValueOnce(OUTAGE);

    phone.client.emit(CALL_EVENTS.LEAVE, { callId: call.callId });
    await until(() => phone.heard.includes(CALL_EVENTS.ERROR));

    expect(await world.written(call.callId)).toEqual(before);
    expect(call.seated.flatMap(({ heard }) => heard)).toEqual(['ready', 'ready']);
  });

  it('un membre du groupe qui n’a jamais rejoint n’arrête pas l’appel des autres', async () => {
    const call = await world.inCall('group', 4, 3);
    const before = await world.written(call.callId);
    const phone = await world.connect(call.members[3]!.userId);
    jest.spyOn(world.callService, 'endCall').mockRejectedValueOnce(OUTAGE);

    expect(await hangUp(phone, call.callId, 'rejected')).toEqual({ success: false });

    expect(await world.written(call.callId)).toEqual(before);
    expect(call.seated.flatMap(({ heard }) => heard)).not.toContain(CALL_EVENTS.ENDED);
  });

  it.each([gestures[0], gestures[1]])('à deux, $name en échec termine bien l’appel des deux', async ({ go }) => {
    const call = await world.inCall('direct', 2, 2);
    jest.spyOn(world.callService, 'leaveCall').mockRejectedValueOnce(OUTAGE);

    go(call.seated[1]!, { callId: call.callId, conversationId: call.conversationId });

    await until(() => call.seated[0]!.heard.includes(CALL_EVENTS.ENDED));
    expect((await world.written(call.callId)).live).toEqual([]);
  });

  it('à deux, un refus donné avant d’avoir rejoint termine l’appel malgré la panne', async () => {
    const call = await world.inCall('direct', 2, 1);
    const phone = await world.connect(call.members[1]!.userId);
    jest.spyOn(world.callService, 'endCall').mockRejectedValueOnce(OUTAGE);

    expect(await hangUp(phone, call.callId, 'rejected')).toEqual({ success: false });

    expect(await world.written(call.callId)).toEqual({ status: 'rejected', live: [] });
    await until(() => call.seated[0]!.heard.includes(CALL_EVENTS.ENDED));
  });

  it('en groupe décroché, la dernière personne laissée par une reprise ne garde pas un appel sans fin', async () => {
    const call = await world.inCall('group', 3, 2);
    await world.callService.updateCallStatus(call.callId, 'active' as CallStatus);
    const watched = jest.spyOn(world.callService.loneSurvivorGrace, 'arm');
    jest.spyOn(world.callService, 'leaveCall').mockRejectedValueOnce(OUTAGE);

    await hangUp(call.seated[1]!, call.callId);

    expect((await world.written(call.callId)).live).toEqual([call.members[0]!.participantId]);
    expect(watched.mock.calls).toEqual([[call.callId]]);
  });

  it('un départ écrit dont la relecture échoue s’annonce aux autres, et la personne sort de la salle', async () => {
    const call = await world.inCall('group', 3, 3);
    const leave = world.callService.leaveCall.bind(world.callService);
    const leftAt = async () => (await world.prisma.callParticipant.findFirstOrThrow({ where: { callSessionId: call.callId, participantId: call.members[1]!.participantId } })).leftAt;
    let written: Date | null = null;
    jest.spyOn(world.callService, 'leaveCall').mockImplementationOnce(async (data) => {
      await leave(data);
      written = await leftAt();
      throw OUTAGE;
    });

    call.seated[1]!.client.emit(CALL_EVENTS.LEAVE, { callId: call.callId });

    await until(() => call.seated[2]!.heard.includes(CALL_EVENTS.PARTICIPANT_LEFT));
    await until(async () => (await world.io.in(ROOMS.call(call.callId)).fetchSockets()).length === 2);
    expect(call.seated[0]!.heard).not.toContain(CALL_EVENTS.ENDED);
    expect(written).not.toBeNull();
    expect(await leftAt()).toEqual(written);
    expect((await world.written(call.callId)).live).toEqual([call.members[0]!.participantId, call.members[2]!.participantId].sort());
  });

  it('la sortie de reprise se rejoue quand un battement croise son écriture', async () => {
    const call = await world.inCall('group', 3, 3);
    jest.spyOn(world.callService, 'leaveCall').mockRejectedValueOnce(OUTAGE);
    const run = world.prisma.$transaction.bind(world.prisma) as unknown as (body: unknown) => Promise<unknown>;
    const attempts = { count: 0 };
    jest.spyOn(world.prisma, '$transaction').mockImplementation(((body: unknown) => {
      attempts.count += 1;
      return attempts.count <= 2 ? Promise.reject(Object.assign(new Error('write conflict'), { code: 'P2034' })) : run(body);
    }) as never);

    call.seated[1]!.client.emit(CALL_EVENTS.LEAVE, { callId: call.callId });

    await until(async () => (await world.written(call.callId)).live.length === 2);
    expect(attempts.count).toBe(3);
  });
});
