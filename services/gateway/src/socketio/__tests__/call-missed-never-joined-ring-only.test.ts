import { sendNeverJoinedCancellationPushes } from '../call-missed-notifications';

type Line = { role?: string; ringJoinedAt?: Date | null; answeredAt?: Date | null; participant: { userId: string } };

const fanOut = async (lines: Line[], endedBy = 'caller', reason?: string, answeredAt: Date | null = null) => {
  const sendToUser = jest.fn().mockResolvedValue(undefined);
  const prisma = {
    participant: { findMany: jest.fn().mockResolvedValue(['caller', 'callee', 'other'].map((userId) => ({ userId }))) },
    callParticipant: { findMany: jest.fn().mockResolvedValue(lines) },
    callSession: { findUnique: jest.fn().mockResolvedValue({ answeredAt }) },
  };
  await sendNeverJoinedCancellationPushes(
    { prisma: prisma as never, pushService: { sendToUser } as never },
    { callId: 'c1', conversationId: 'v1', endedBy, reason }
  );
  return sendToUser.mock.calls.map(([push]) => push as { userId: string; payload: { data: Record<string, string> } });
};

const run = async (lines: Line[], endedBy = 'caller', reason?: string, answeredAt: Date | null = null) =>
  (await fanOut(lines, endedBy, reason, answeredAt)).map((push) => push.userId).sort();

const cancelReasons = async (lines: Line[], endedBy: string, reason?: string) =>
  Object.fromEntries((await fanOut(lines, endedBy, reason)).map((push) => [push.userId, push.payload.data.reason ?? null]));

const callerLine: Line = { role: 'initiator', ringJoinedAt: null, participant: { userId: 'caller' } };
const ring = new Date('2026-12-18T10:00:00Z');

describe('call_cancel après un appel manqué', () => {
  it('prévient un appelé en sonnerie seule (ligne marquée, sans réponse)', async () => {
    expect(await run([{ ringJoinedAt: ring, participant: { userId: 'callee' } }])).toEqual(['callee', 'other']);
  });

  it('ne prévient pas un appelé décroché (ligne sans marqueur)', async () => {
    expect(await run([{ ringJoinedAt: null, participant: { userId: 'callee' } }])).toEqual(['other']);
  });

  it('ne prévient pas un appelé dont la ligne marquée porte answeredAt', async () => {
    expect(await run([{ ringJoinedAt: ring, answeredAt: ring, participant: { userId: 'callee' } }])).toEqual(['other']);
  });

  it('une ligne ancienne sans la clé garde le sens d’avant (exclu)', async () => {
    expect(await run([{ participant: { userId: 'callee' } }])).toEqual(['other']);
  });

  it('un compte avec une ligne décrochée et une ligne de sonnerie reste exclu', async () => {
    expect(
      await run([
        { ringJoinedAt: ring, participant: { userId: 'callee' } },
        { ringJoinedAt: null, participant: { userId: 'callee' } },
      ])
    ).toEqual(['other']);
  });

  it('exclut toujours endedBy, même en sonnerie seule', async () => {
    expect(await run([{ ringJoinedAt: ring, participant: { userId: 'caller' } }])).toEqual(['callee', 'other']);
  });

  it('un refus de l\'appelé prévient SON compte (autres appareils sans socket)', async () => {
    expect(await run([callerLine, { ringJoinedAt: ring, participant: { userId: 'callee' } }], 'callee', 'rejected')).toEqual(['callee', 'other']);
  });

  it('un refus sans ligne de sonnerie prévient aussi le compte de l\'appelé', async () => {
    expect(await run([callerLine], 'callee', 'rejected')).toEqual(['callee', 'other']);
  });

  it('un refus depuis une ligne SANS marqueur (iOS rejoint à la sonnerie sans onRing) prévient le compte de l\'appelé', async () => {
    expect(await run([callerLine, { ringJoinedAt: null, participant: { userId: 'callee' } }], 'callee', 'rejected')).toEqual(['callee', 'other']);
  });

  it('un refus d\'un appelé qui avait répondu ne le prévient pas', async () => {
    expect(await run([callerLine, { ringJoinedAt: null, answeredAt: ring, participant: { userId: 'callee' } }], 'callee', 'rejected')).toEqual(['other']);
  });

  it('un refus dont l\'initiateur est inconnu garde endedBy exclu (doute)', async () => {
    expect(await run([{ ringJoinedAt: ring, participant: { userId: 'callee' } }], 'callee', 'rejected')).toEqual(['caller', 'other']);
  });

  it('le raccroché de l\'appelant avant réponse ne prévient pas l\'appelant', async () => {
    expect(await run([callerLine], 'caller', 'missed')).toEqual(['callee', 'other']);
    expect(await run([callerLine], 'caller', 'rejected')).toEqual(['callee', 'other']);
    expect(await run([], 'caller', 'rejected')).toEqual(['callee', 'other']);
  });

  it('le compte de l\'appelé qui REFUSE apprend que le refus vient d\'ailleurs ; les autres membres non (#25563)', async () => {
    expect(await cancelReasons([callerLine, { ringJoinedAt: ring, participant: { userId: 'callee' } }], 'callee', 'rejected')).toEqual({
      callee: 'declined_elsewhere',
      other: null,
    });
  });

  it('un appel manqué ne dit aucun refus (#25563)', async () => {
    expect(await cancelReasons([callerLine], 'caller', 'missed')).toEqual({ callee: null, other: null });
  });
});

describe('call_cancel après un décroché qui échoue (#25890)', () => {
  const calleeRing: Line = { ringJoinedAt: ring, participant: { userId: 'callee' } };

  it('une fin failed avant réponse éteint les autres appareils de l\'appelé qui échoue et les membres jamais joints', async () => {
    expect(await run([callerLine, calleeRing], 'callee', 'failed')).toEqual(['callee', 'other']);
  });

  it('la push de l\'échec ne dit pas « refusé ailleurs »', async () => {
    expect(await cancelReasons([callerLine, calleeRing], 'callee', 'failed')).toEqual({ callee: null, other: null });
  });

  it('une fin failed APRÈS réponse n\'envoie rien', async () => {
    expect(await run([callerLine, calleeRing], 'callee', 'failed', ring)).toEqual([]);
  });

  it('un failed de l\'initiateur n\'avertit pas l\'initiateur', async () => {
    expect(await run([callerLine], 'caller', 'failed')).toEqual(['callee', 'other']);
  });

  it('missed et rejected ne consultent pas la session (inchangés)', async () => {
    expect(await run([callerLine], 'caller', 'missed', ring)).toEqual(['callee', 'other']);
  });
});
