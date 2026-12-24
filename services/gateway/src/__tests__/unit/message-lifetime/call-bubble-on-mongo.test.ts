/**
 * #26334 — la bulle d'un appel, dans une conversation dont les messages vivent
 * moins longtemps que lui. Le vrai `CallService`, sur un MongoDB réel.
 *
 * @jest-environment node
 */
import { isWithinMessageLifetime } from '@meeshy/shared/utils/message-lifetime';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { CallService } from '../../../services/CallService';
import { MessageLifetimeSweepService } from '../../../services/MessageLifetimeSweepService';
import { resolveFileRouteVerdict } from '../../../services/attachments/fileRouteVerdict';
import { linkCallRecording } from '../../../services/calls/callRecordingLink';
import { finishOriginConversation } from '../../../services/calls/originConversationCall';
import { refreshEndedCallSummaryMeasures } from '../../../services/calls/callSummaryLateRefresh';
import { startMessageLifetimes } from '../../../services/messaging/messageLifetime';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import { account, conversation, directWorld, fromNow, HOUR, member, MINUTE, type RealPrisma } from './world-on-mongo';

jest.setTimeout(120_000);

const FIVE_MINUTES = 300;

describeWithMongod('la bulle d’un appel plus long que la durée de vie, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: RealPrisma;
  let service: CallService;
  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('message_lifetime_calls'));
    service = new CallService(prisma as never);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    clearPrivacyPreferencesCache();
    await prisma.$runCommandRaw({ dropDatabase: 1 });
  });

  const bubble = (id: string) => prisma.message.findUniqueOrThrow({ where: { id } });
  const sweep = () => new MessageLifetimeSweepService(prisma as never, { resolveManager: () => null }).sweep(undefined);
  const startCall = (conversationId: string, initiatorId: string, over: Record<string, unknown> = {}) =>
    prisma.callSession.create({
      data: { conversationId, initiatorId, status: 'active', startedAt: new Date(), answeredAt: new Date(), metadata: { type: 'video' }, ...over } as never,
    });
  const end = (id: string, over: Record<string, unknown> = {}) =>
    prisma.callSession.update({ where: { id }, data: { status: 'ended', endedAt: new Date(), duration: 1200, endReason: 'completed', ...over } as never });

  /** L'horloge avance : tout ce que la base date de cet appel recule d'autant, puis le balayage passe. */
  const elapses = async (callId: string, messageIds: readonly string[], ms: number) => {
    const back = (date: Date | null) => (date ? new Date(date.getTime() - ms) : null);
    for (const id of messageIds) {
      const { createdAt, lifetimeStartedAt, lifetimeEndsAt } = await bubble(id);
      await prisma.message.update({
        where: { id },
        data: { createdAt: back(createdAt) as Date, lifetimeStartedAt: back(lifetimeStartedAt), lifetimeEndsAt: back(lifetimeEndsAt) },
      });
    }
    await prisma.callSession.update({ where: { id: callId }, data: { startedAt: fromNow(-ms), answeredAt: fromNow(-ms) } as never });
    await sweep();
  };

  /** Vingt minutes d'appel dans un groupe dont les messages en vivent cinq. */
  const twentyMinuteCall = async () => {
    const [alice, bob] = [await account(prisma), await account(prisma)];
    const conv = await conversation(prisma, { messageLifetimeSeconds: FIVE_MINUTES });
    await member(prisma, conv.id, alice.id);
    await member(prisma, conv.id, bob.id);
    const call = await startCall(conv.id, alice.id);
    const live = await service.createLiveCallMessage(call.id);
    if (!live) throw new Error('la bulle « en cours » n’est pas née');
    await elapses(call.id, [live.id], 20 * MINUTE);
    return { alice, bob, conv, call, liveId: live.id };
  };

  /** Vit-elle encore, et combien de temps, à partir de maintenant ? */
  const remaining = async (id: string) => {
    const row = await bubble(id);
    return {
      reads: row.deletedAt === null && isWithinMessageLifetime(row, new Date()),
      minutes: row.lifetimeEndsAt ? Math.round((row.lifetimeEndsAt.getTime() - Date.now()) / MINUTE) : null,
    };
  };

  it('tant que l’appel vit, elle n’a pas d’échéance', async () => {
    const { liveId } = await twentyMinuteCall();
    expect(await remaining(liveId)).toEqual({ reads: true, minutes: null });
  });

  it('son résumé se lit la durée réglée, entière, à partir de la fin de l’appel', async () => {
    const { call, liveId } = await twentyMinuteCall();
    await end(call.id);
    expect(await service.createCallSummaryMessage(call.id)).toMatchObject({ kind: 'updated', message: { id: liveId, lifetimeSeconds: FIVE_MINUTES } });
    expect(await remaining(liveId)).toEqual({ reads: true, minutes: 5 });
  });

  it('un appel que la passerelle a dû clore elle-même la grave aussi', async () => {
    const { call, liveId } = await twentyMinuteCall();
    await end(call.id, { endReason: 'garbageCollected' });
    expect(await service.createCallSummaryMessage(call.id)).toMatchObject({ kind: 'updated' });
    expect(await remaining(liveId)).toEqual({ reads: true, minutes: 5 });
  });

  it('en directe, le résumé attend d’être reçu : l’avoir été « en cours » ne compte pas', async () => {
    const { alice, conv, a, b } = await directWorld(prisma, FIVE_MINUTES);
    const call = await startCall(conv.id, alice.id);
    const live = await service.createLiveCallMessage(call.id);
    const id = (live as { id: string }).id;
    const receives = async () => startMessageLifetimes(prisma as never, { conversationId: conv.id, participantId: b.id, messages: [await bubble(id)], at: new Date() });
    await receives();
    await end(call.id);
    await service.createCallSummaryMessage(call.id);
    expect(await bubble(id)).toMatchObject({ senderId: a.id, lifetimeSeconds: FIVE_MINUTES, lifetimeStartedAt: null });
    await receives();
    expect(await remaining(id)).toEqual({ reads: true, minutes: 5 });
  });

  it('un appel parti dans un groupe laisse au tête-à-tête un résumé qui suit le réglage du tête-à-tête', async () => {
    const { alice, conv: origin, a } = await directWorld(prisma, FIVE_MINUTES);
    const group = await conversation(prisma, { messageLifetimeSeconds: 3600 });
    await member(prisma, group.id, alice.id);
    const call = await startCall(origin.id, alice.id);
    const originBubble = await service.createLiveCallMessage(call.id);
    const originId = (originBubble as { id: string }).id;
    await prisma.callSession.update({ where: { id: call.id }, data: { conversationId: group.id, originConversationId: origin.id } as never });
    await end(call.id);
    const summary = await service.createCallSummaryMessage(call.id);
    await finishOriginConversation(prisma as never, summary?.message);
    expect(await bubble(originId)).toMatchObject({ senderId: a.id, metadata: { kind: 'call' }, lifetimeSeconds: FIVE_MINUTES, lifetimeEndsAt: expect.any(Date) });
    expect(summary?.message).toMatchObject({ conversationId: group.id, lifetimeSeconds: 3600 });
  });

  it.each([
    ['encore lu suit un relevé tardif', () => fromNow(HOUR), 1],
    ['arrivé à échéance ne se réécrit plus', () => fromNow(-1000), 0],
  ])('un résumé %s', async (_state, endsAt, edits) => {
    const { call, liveId } = await twentyMinuteCall();
    await end(call.id);
    await service.createCallSummaryMessage(call.id);
    await prisma.message.update({ where: { id: liveId }, data: { lifetimeEndsAt: endsAt() } });
    await prisma.callSession.update({ where: { id: call.id }, data: { bytesSentTotal: 123_456 } });
    expect((await refreshEndedCallSummaryMeasures(prisma as never, call.id)).edited).toHaveLength(edits);
  });

  describe('l’enregistrement d’un appel rejoint sa bulle', () => {
    const recorded = async (world: Awaited<ReturnType<typeof twentyMinuteCall>>) => {
      const both = [world.alice.id, world.bob.id];
      const recording = await prisma.callRecording.create({
        data: { callSessionId: world.call.id, requesterId: world.alice.id, requiredUserIds: both, consentedUserIds: both, startedAt: fromNow(-19 * MINUTE), stoppedAt: fromNow(-MINUTE), kind: 'audio' } as never,
      });
      const file = await prisma.messageAttachment.create({
        data: { fileName: 'enr.m4a', originalName: 'enr.m4a', mimeType: 'audio/mp4', fileSize: 10, filePath: '2026/12/enr.m4a', fileUrl: '/x', uploadedBy: world.alice.id } as never,
      });
      const discarded = jest.fn(async (_attachmentId: string) => undefined);
      const link = () => linkCallRecording(
        prisma as never,
        { userId: world.alice.id, callId: world.call.id, recordingId: recording.id, attachmentId: file.id },
        new Date(),
        discarded,
      );
      const isServed = async () => (await resolveFileRouteVerdict('2026/12/enr.m4a', prisma as never, new Date())).kind === 'serve';
      const claimed = async () => ({
        attachedTo: (await prisma.messageAttachment.findUniqueOrThrow({ where: { id: file.id } })).messageId ?? null,
        linkedAt: (await prisma.callRecording.findUniqueOrThrow({ where: { id: recording.id } })).linkedAt ?? null,
      });
      return { file, link, isServed, claimed, discarded };
    };

    it('le résumé repart de là : il reste cinq minutes entières pour l’écouter', async () => {
      const world = await twentyMinuteCall();
      const { link, isServed, discarded } = await recorded(world);
      await end(world.call.id);
      await service.createCallSummaryMessage(world.call.id);
      await elapses(world.call.id, [world.liveId], 3 * MINUTE);
      expect(await link()).toMatchObject({ kind: 'linked', message: { id: world.liveId, lifetimeSeconds: FIVE_MINUTES } });
      expect(await remaining(world.liveId)).toEqual({ reads: true, minutes: 5 });
      expect(await isServed()).toBe(true);
      expect(discarded).not.toHaveBeenCalled();
    });

    it('pendant l’appel, la bulle n’en prend aucune échéance', async () => {
      const world = await twentyMinuteCall();
      const { link } = await recorded(world);
      expect(await link()).toMatchObject({ kind: 'linked' });
      expect(await remaining(world.liveId)).toEqual({ reads: true, minutes: null });
    });

    it.each([
      ['arrivé à échéance', { lifetimeEndsAt: new Date(Date.now() - HOUR) }],
      ['supprimé', { deletedAt: new Date(Date.now() - HOUR) }],
    ])('le résumé %s ne se rouvre pas : le fichier déposé est refusé, et effacé', async (_state, gone) => {
      const world = await twentyMinuteCall();
      const { file, link, claimed, discarded } = await recorded(world);
      await end(world.call.id);
      await service.createCallSummaryMessage(world.call.id);
      await prisma.message.update({ where: { id: world.liveId }, data: gone });
      expect(await link()).toEqual({ kind: 'refused', status: 404, code: 'CALL_BUBBLE_GONE' });
      expect(discarded).toHaveBeenCalledWith(file.id);
      expect(await claimed()).toEqual({ attachedTo: null, linkedAt: null });
      expect(await remaining(world.liveId)).toMatchObject({ reads: false });
    });

    it('sans durée réglée, rien ne se grave', async () => {
      const world = await twentyMinuteCall();
      const { link } = await recorded(world);
      await prisma.conversation.update({ where: { id: world.conv.id }, data: { messageLifetimeSeconds: null } });
      await end(world.call.id);
      await service.createCallSummaryMessage(world.call.id);
      const before = (await bubble(world.liveId)).updatedAt;
      expect(await link()).toMatchObject({ kind: 'linked' });
      expect(await bubble(world.liveId)).toMatchObject({ lifetimeSeconds: null, lifetimeEndsAt: null, updatedAt: before });
    });
  });
});
