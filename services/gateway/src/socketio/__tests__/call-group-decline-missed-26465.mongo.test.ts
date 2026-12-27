/**
 * REFUSER UN APPEL DE GROUPE N'EST PAS LE MANQUER (#26465).
 *
 * Vraie base, vrais clients : à l'échéance de la sonnerie, seules les personnes
 * qui n'ont rien répondu reçoivent « appel manqué ».
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { startLiveCallWorld, type LiveCallWorld, type Person, type Phone } from '../../__tests__/helpers/live-call-world';
import type { CallInvitationLifecycle } from '../call-invite-lifecycle';
import { describeWithMongod } from '../../__tests__/helpers/mongod-suite';

jest.setTimeout(120_000);

describeWithMongod('« appel manqué » d’un appel de groupe, sur une vraie base (#26465)', () => {
  let world: LiveCallWorld;
  const missed: string[] = [];

  beforeAll(async () => {
    world = await startLiveCallWorld('call-group-decline-missed');
    world.handler.setNotificationService({
      createMissedCallNotification: async ({ recipientUserId }: { recipientUserId: string }) => {
        missed.push(recipientUserId);
      }
    } as never);
  });

  beforeEach(() => {
    missed.length = 0;
  });

  afterAll(async () => {
    await world?.stop();
  });

  const decline = (phone: Phone, callId: string) =>
    phone.client.timeout(5_000).emitWithAck(CALL_EVENTS.END, { callId, reason: 'rejected' });

  const ring = async (person: Person, callId: string) => {
    await world.callService.joinCall({ callId, userId: person.userId, participantId: person.participantId, settings: {}, onRing: true });
    return world.connect(person.userId, callId);
  };

  it('ne vise que la personne qui n’a rien répondu : ni celle qui a refusé, ni celle qui sonnait puis a refusé', async () => {
    const call = await world.inCall('group', 5, 2);
    const [, , early, ringing, absent] = call.members;

    expect(await decline(await world.connect(early!.userId), call.callId)).toEqual({ success: true });
    expect(await decline(await ring(ringing!, call.callId), call.callId)).toEqual({ success: true });
    await world.handler.createMissedCallNotifications(call.callId);

    expect(missed).toEqual([absent!.userId]);
  });

  it('une personne qui a refusé puis qu’on a fait sonner de nouveau manque bien ce second appel', async () => {
    const call = await world.inCall('group', 3, 2);
    const invited = call.members[2]!;
    await decline(await world.connect(invited.userId), call.callId);

    const { callInvitations } = world.handler as unknown as { callInvitations: CallInvitationLifecycle };
    callInvitations.arm(world.io, {
      callId: call.callId, conversationId: call.conversationId, inviterUserId: call.members[0]!.userId, inviteeUserId: invited.userId, callType: 'audio'
    });
    await world.handler.createMissedCallNotifications(call.callId);

    expect(missed).toEqual([invited.userId]);
  });
});
