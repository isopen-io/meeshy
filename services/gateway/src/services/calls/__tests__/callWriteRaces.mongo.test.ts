/**
 * LES ÉCRITURES CONCURRENTES D'UN APPEL, SUR UN MONGODB RÉEL (#26465).
 *
 * Un appel est écrit par plusieurs mains à la fois : le raccroché croise la
 * jointure, le décroché croise un battement, la fin forcée croise la télémétrie.
 * Seul un vrai serveur rend un conflit de version ou un P2034 : chaque témoin
 * place l'écriture concurrente à l'endroit exact où elle fait perdre l'autre,
 * puis relit la ligne écrite.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import type { CallStatus, PrismaClient } from '@meeshy/shared/prisma/client';
import { CallEndReason } from '@meeshy/shared/prisma/client';

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { CallAlreadyEndedError, CallService } from '../../CallService';

jest.setTimeout(120_000);

type Hook = () => Promise<unknown>;

/** Le même client, dont la PREMIÈRE lecture nommée est suivie de l'écriture concurrente. */
const thenAfterFirst = (prisma: PrismaClient, model: 'callSession', method: 'findUnique', hook: Hook): PrismaClient => {
  const pending = [hook];
  const table = new Proxy(prisma[model], {
    get: (target, key) => {
      const member = Reflect.get(target, key) as (...args: unknown[]) => Promise<unknown>;
      if (key !== method) return member;
      return async (...args: unknown[]) => {
        const row = await member.apply(target, args);
        await pending.shift()?.();
        return row;
      };
    }
  });
  return new Proxy(prisma, { get: (target, key) => (key === model ? table : Reflect.get(target, key)) }) as PrismaClient;
};

/** Le même client, dont chaque transaction voit passer l'écriture concurrente juste après son instantané. */
const thenInsideTransactions = (prisma: PrismaClient, callId: string, hook: Hook, times: number) => {
  const seen = { transactions: 0 };
  const run = prisma.$transaction.bind(prisma) as unknown as (body: (tx: PrismaClient) => Promise<unknown>) => Promise<unknown>;
  const racing = (body: (tx: PrismaClient) => Promise<unknown>) =>
    run(async (tx) => {
      seen.transactions += 1;
      await tx.callSession.findUnique({ where: { id: callId }, select: { id: true } });
      if (seen.transactions <= times) await hook();
      return body(tx);
    });
  const client = new Proxy(prisma, { get: (target, key) => (key === '$transaction' ? racing : Reflect.get(target, key)) }) as PrismaClient;
  return { client, seen };
};

describeWithMongod('les écritures concurrentes d’un appel, sur un MongoDB réel (#26465)', () => {
  let replicaSet: ReplicaSet;
  let prisma: PrismaClient;
  const services: CallService[] = [];
  const serviceOver = (client: PrismaClient): CallService => {
    const service = new CallService(client);
    services.push(service);
    return service;
  };

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('call-write-races'));
  });

  afterAll(async () => {
    services.forEach((service) => service.destroy());
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const permissions = {
    canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true,
    canSendAudios: true, canSendLocations: true, canSendLinks: true
  };

  const people = async (type: 'direct' | 'group', count: number) => {
    const conversation = await prisma.conversation.create({ data: { identifier: `c-${Date.now()}-${Math.random()}`, type } });
    const members = await Promise.all(Array.from({ length: count }, async (_, index) => {
      const username = `u-${index}-${conversation.id}`;
      const user = await prisma.user.create({ data: { username, firstName: 'A', lastName: 'B', email: `${username}@example.test`, password: 'x' } });
      const participant = await prisma.participant.create({
        data: { conversationId: conversation.id, userId: user.id, type: 'user', displayName: username, role: 'member', language: 'fr', isActive: true, permissions }
      });
      return { userId: user.id, participantId: participant.id };
    }));
    return { conversationId: conversation.id, members };
  };

  const ringing = async (type: 'direct' | 'group' = 'direct', count = 2) => {
    const { conversationId, members } = await people(type, count);
    const caller = members[0]!;
    const plain = serviceOver(prisma);
    const call = await plain.initiateCall({ conversationId, initiatorId: caller.userId, participantId: caller.participantId, type: 'audio' });
    const join = (index: number, onRing = true) =>
      plain.joinCall({ callId: call.id, userId: members[index]!.userId, participantId: members[index]!.participantId, settings: {}, onRing });
    return { callId: call.id, conversationId, members, caller, callee: members[1]!, plain, join };
  };

  const answered = async (secondsAgo: number) => {
    const call = await ringing();
    await call.join(1, false);
    await prisma.callSession.update({
      where: { id: call.callId },
      data: { status: 'active' as CallStatus, answeredAt: new Date(Date.now() - secondsAgo * 1_000) }
    });
    return call;
  };

  const written = async (callId: string, conversationId: string) => {
    const row = await prisma.callSession.findUniqueOrThrow({ where: { id: callId }, include: { participants: true } });
    const { activeCallId } = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { activeCallId: true } });
    return { ...row, open: row.participants.filter((line) => !line.leftAt).length, activeCallId };
  };

  /** Une écriture étrangère à la fin de l'appel : un battement, un relevé de qualité. */
  const touchLine = (callId: string) => async () => {
    const line = await prisma.callParticipant.findFirstOrThrow({ where: { callSessionId: callId }, orderBy: { id: 'desc' } });
    await prisma.callParticipant.update({ where: { id: line.id }, data: { lastHeartbeatAt: new Date() } });
  };
  const bumpVersion = (callId: string) => () =>
    prisma.callSession.update({ where: { id: callId }, data: { version: { increment: 1 } } });

  it('call:end : une jointure arrivée pendant le raccroché ne le fait pas perdre', async () => {
    const { callId, conversationId, caller, plain, join } = await ringing();
    const session = await plain.getCallSession(callId);
    await join(1);

    const ended = await plain.endCall(callId, caller.userId, caller.participantId, false, undefined, { session });

    expect(ended.status).toBe('missed');
    expect(await written(callId, conversationId)).toMatchObject({ status: 'missed', endReason: 'missed', duration: 0, open: 0, activeCallId: null });
  });

  it('call:leave : une jointure arrivée pendant le départ ne le fait pas perdre', async () => {
    const { callId, conversationId, caller, join } = await ringing();
    const racing = serviceOver(thenAfterFirst(prisma, 'callSession', 'findUnique', () => join(1)));

    await racing.leaveCall({ callId, userId: caller.userId, participantId: caller.participantId });

    expect(await written(callId, conversationId)).toMatchObject({ status: 'missed', open: 0, activeCallId: null });
  });

  it('call:leave rejoué, ligne déjà quittée : la fin est écrite malgré une jointure concurrente', async () => {
    const { callId, conversationId, caller, join } = await ringing();
    await prisma.callParticipant.updateMany({ where: { callSessionId: callId, participantId: caller.participantId }, data: { leftAt: new Date() } });
    const racing = serviceOver(thenAfterFirst(prisma, 'callSession', 'findUnique', () => join(1)));

    await racing.leaveCall({ callId, userId: caller.userId, participantId: caller.participantId });

    expect(await written(callId, conversationId)).toMatchObject({ status: 'missed', open: 0, activeCallId: null });
  });

  it('call:leave rejoué, ligne déjà quittée : un battement concurrent ne fait pas perdre la fin', async () => {
    const { callId, conversationId, caller, join } = await ringing();
    await join(1);
    await prisma.callParticipant.updateMany({ where: { callSessionId: callId, participantId: caller.participantId }, data: { leftAt: new Date() } });
    const { client } = thenInsideTransactions(prisma, callId, touchLine(callId), 1);

    await serviceOver(client).leaveCall({ callId, userId: caller.userId, participantId: caller.participantId });

    expect(await written(callId, conversationId)).toMatchObject({ status: 'missed', open: 0, activeCallId: null });
  });

  it('un raccroché rejoué n’écrit la durée qu’une fois, et ne touche pas aux octets', async () => {
    const { callId, conversationId, caller, plain } = await answered(40);
    await prisma.callSession.update({ where: { id: callId }, data: { bytesSent: 1_000, bytesReceived: 2_000 } });
    const session = await plain.getCallSession(callId);
    await bumpVersion(callId)();
    await bumpVersion(callId)();

    await plain.endCall(callId, caller.userId, caller.participantId, false, undefined, { session });

    const after = await written(callId, conversationId);
    expect(after).toMatchObject({ status: 'ended', endReason: 'completed', open: 0, activeCallId: null });
    expect(after.version).toBe(session.version + 3);
    expect([40, 41, 42]).toContain(after.duration);
    expect([Number(after.bytesSent), Number(after.bytesReceived)]).toEqual([1_000, 2_000]);
  });

  it('un groupe rejoint pendant le raccroché continue : seul celui qui raccroche sort', async () => {
    const { callId, conversationId, caller, plain, join } = await ringing('group', 3);
    const session = await plain.getCallSession(callId);
    await join(1);

    await plain.endCall(callId, caller.userId, caller.participantId, false, undefined, { session });

    const after = await written(callId, conversationId);
    expect(after).toMatchObject({ status: 'ringing', open: 1, activeCallId: callId });
    expect(after.participants.find((line) => line.participantId === caller.participantId)?.leftAt).toBeInstanceOf(Date);
  });

  it('un refus sans avoir rejoint ne coupe pas l’appel que le même compte vient de prendre ailleurs', async () => {
    const { callId, conversationId, callee, plain, join } = await ringing();
    const racing = serviceOver(thenAfterFirst(prisma, 'callSession', 'findUnique', async () => {
      await join(1, false);
      await plain.updateCallStatus(callId, 'active' as CallStatus);
    }));

    await expect(racing.endCall(callId, callee.userId, callee.participantId, false, 'rejected', { preJoinDecline: true }))
      .rejects.toBeInstanceOf(CallAlreadyEndedError);

    expect(await written(callId, conversationId)).toMatchObject({ status: 'active', open: 2, activeCallId: callId });
  });

  it('un refus sans avoir rejoint tient quand un autre appareil du compte ne fait que sonner', async () => {
    const { callId, conversationId, callee, join } = await ringing();
    const racing = serviceOver(thenAfterFirst(prisma, 'callSession', 'findUnique', () => join(1)));

    await racing.endCall(callId, callee.userId, callee.participantId, false, 'rejected', { preJoinDecline: true });

    expect(await written(callId, conversationId)).toMatchObject({ status: 'rejected', endReason: 'rejected', open: 0, activeCallId: null });
  });

  it('un conflit qui ne cesse pas remonte après un nombre borné d’essais, sans rien écrire', async () => {
    const { callId, conversationId, caller, plain } = await answered(5);
    const session = await plain.getCallSession(callId);
    const reads = { count: 0 };
    const storm = new Proxy(prisma, {
      get: (target, key) => {
        if (key !== '$transaction') return Reflect.get(target, key);
        return async (body: (tx: PrismaClient) => Promise<unknown>) => {
          reads.count += 1;
          await bumpVersion(callId)();
          return (target.$transaction as unknown as (b: typeof body) => Promise<unknown>).call(target, body);
        };
      }
    }) as PrismaClient;

    await expect(serviceOver(storm).endCall(callId, caller.userId, caller.participantId, false, undefined, { session }))
      .rejects.toThrow(/CALL_STATE_CONFLICT/);

    expect(reads.count).toBe(4);
    expect(await written(callId, conversationId)).toMatchObject({ status: 'active', endedAt: null, open: 2, activeCallId: callId });
  });

  it('la fin forcée est écrite malgré un battement concurrent', async () => {
    const { callId, conversationId } = await answered(30);
    const { client, seen } = thenInsideTransactions(prisma, callId, touchLine(callId), 2);

    const forced = await serviceOver(client).forceEndOrphanedCallSession(callId, CallEndReason.connectionLost);

    expect(seen.transactions).toBe(3);
    expect(forced).toMatchObject({ status: 'ended', endReason: 'connectionLost' });
    expect(await written(callId, conversationId)).toMatchObject({ status: 'ended', endReason: 'connectionLost', open: 0, activeCallId: null });
  });

  it('la fin forcée ne range pas en « manqué » un appel décroché entre sa lecture et son écriture', async () => {
    const { callId, conversationId, plain, join } = await ringing();
    await join(1, false);
    const racing = serviceOver(thenAfterFirst(prisma, 'callSession', 'findUnique', () => plain.updateCallStatus(callId, 'active' as CallStatus)));

    await racing.forceEndOrphanedCallSession(callId, CallEndReason.connectionLost);

    expect(await written(callId, conversationId)).toMatchObject({ status: 'ended', endReason: 'connectionLost', open: 0 });
  });

  it('la fin forcée laisse intact un appel qu’un autre a terminé pendant le conflit', async () => {
    const { callId, conversationId, caller, plain } = await answered(30);
    const { client } = thenInsideTransactions(prisma, callId, () => plain.endCall(callId, caller.userId, caller.participantId), 1);

    const forced = await serviceOver(client).forceEndOrphanedCallSession(callId, CallEndReason.connectionLost);

    expect(forced).toBeNull();
    expect(await written(callId, conversationId)).toMatchObject({ status: 'ended', endReason: 'completed' });
  });

  it('un décroché n’est pas perdu dans une écriture concurrente', async () => {
    const { callId, conversationId, join } = await ringing();
    await join(1, false);
    const racing = serviceOver(thenAfterFirst(prisma, 'callSession', 'findUnique', bumpVersion(callId)));

    const session = await racing.updateCallStatus(callId, 'active' as CallStatus);

    expect(session.status).toBe('active');
    expect((await written(callId, conversationId)).answeredAt).toBeInstanceOf(Date);
  });

  it('un décroché ne rouvre pas un appel terminé pendant son écriture', async () => {
    const { callId, conversationId, caller, plain, join } = await ringing();
    await join(1, false);
    const racing = serviceOver(thenAfterFirst(prisma, 'callSession', 'findUnique', () => plain.endCall(callId, caller.userId, caller.participantId)));

    await racing.updateCallStatus(callId, 'active' as CallStatus);

    expect(await written(callId, conversationId)).toMatchObject({ status: 'missed', answeredAt: null, open: 0 });
  });
});
