import { sendNeverJoinedCancellationPushes } from '../call-missed-notifications';

type Line = { ringJoinedAt?: Date | null; answeredAt?: Date | null; participant: { userId: string } };

const run = async (lines: Line[], endedBy = 'caller', reason?: string) => {
  const sendToUser = jest.fn().mockResolvedValue(undefined);
  const prisma = {
    participant: { findMany: jest.fn().mockResolvedValue(['caller', 'callee', 'other'].map((userId) => ({ userId }))) },
    callParticipant: { findMany: jest.fn().mockResolvedValue(lines) },
    callSession: { findUnique: jest.fn().mockResolvedValue({ initiatorId: 'caller' }) },
  };
  await sendNeverJoinedCancellationPushes(
    { prisma: prisma as never, pushService: { sendToUser } as never },
    { callId: 'c1', conversationId: 'v1', endedBy, reason }
  );
  return sendToUser.mock.calls.map(([payload]) => (payload as { userId: string }).userId).sort();
};

const callerLine: Line = { ringJoinedAt: null, participant: { userId: 'caller' } };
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

  it('le raccroché de l\'appelant avant réponse ne prévient pas l\'appelant', async () => {
    expect(await run([], 'caller', 'missed')).toEqual(['callee', 'other']);
    expect(await run([], 'caller', 'rejected')).toEqual(['callee', 'other']);
  });
});
