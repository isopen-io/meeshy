/**
 * UN RACCROCHÉ DE GROUPE CROISÉ PAR UNE ARRIVÉE (#26465).
 *
 * La personne qui raccroche est seule quand la passerelle lit l'appel ; un
 * membre entre avant que la fin soit écrite. L'écriture se redécide, et l'appel
 * continue sans elle : ce que la passerelle annonce doit dire la même chose que
 * la base. Vraie base, vrai serveur Socket.IO, vrais clients.
 *
 * @jest-environment node
 */
import { afterAll, afterEach, beforeAll, expect, it, jest } from '@jest/globals';

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { startLiveCallWorld, type LiveCallWorld } from '../../__tests__/helpers/live-call-world';
import { describeWithMongod } from '../../__tests__/helpers/mongod-suite';

jest.setTimeout(120_000);

describeWithMongod('un raccroché de groupe croisé par une arrivée, sur une vraie base (#26465)', () => {
  let world: LiveCallWorld;

  beforeAll(async () => {
    world = await startLiveCallWorld('call-end-crossed-by-join');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await world?.stop();
  });

  it('l’appel qui continue n’est pas annoncé fini, et sa sonnerie garde son échéance', async () => {
    const call = await world.inCall('group', 3, 1);
    const [, arriving, absent] = call.members;
    const arrivingPhone = await world.connect(arriving!.userId, call.callId);
    const absentPhone = await world.connect(absent!.userId);
    const summarised = jest.spyOn(world.callService, 'createCallSummaryMessage');
    const ringingCleared = jest.spyOn(world.callService, 'clearRingingTimeout');
    const end = world.callService.endCall.bind(world.callService);
    jest.spyOn(world.callService, 'endCall').mockImplementationOnce(async (...asked) => {
      await world.callService.joinCall({ callId: call.callId, userId: arriving!.userId, participantId: arriving!.participantId, settings: {}, onRing: true });
      return end(...asked);
    });

    const ack = await new Promise((resolve) => call.seated[0]!.client.emit(CALL_EVENTS.END, { callId: call.callId }, resolve));
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(ack).toEqual({ success: true });
    expect(await world.written(call.callId)).toEqual({ status: 'ringing', live: [arriving!.participantId] });
    expect(ringingCleared).not.toHaveBeenCalled();
    expect(summarised).not.toHaveBeenCalled();
    expect(absentPhone.heard).toEqual(['ready']);
    expect(arrivingPhone.heard.at(-1)).toBe(CALL_EVENTS.PARTICIPANT_LEFT);
    const still = await world.io.in(ROOMS.call(call.callId)).fetchSockets();
    expect(still.map(({ handshake }) => handshake.auth['userId'])).toEqual([arriving!.userId]);
  });
});
