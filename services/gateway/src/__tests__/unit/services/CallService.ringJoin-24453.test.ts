/**
 * UN APPELÉ QUI REJOINT PENDANT LA SONNERIE N'EST PAS COMPTÉ DÉCROCHÉ (#24453).
 *
 * Le double Prisme tient un ÉTAT (comme #23539) : les témoins lisent la ligne
 * ÉCRITE, jamais les appels.
 */

import { describe, it, expect, jest } from '@jest/globals';

import { CallService } from '../../../services/CallService';
import { unrespondedParticipantUserIds } from '../../../services/calls/unrespondedParticipants';
import { preAnswerEndOutcome } from '../../../services/calls/preAnswerPickup';
import { clearRingJoin } from '../../../services/calls/ringJoin';
import { socketJoinCallSchema } from '../../../validation/call-schemas';
import { CallEndReason, CallStatus, ParticipantRole } from '@meeshy/shared/prisma/client';

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

jest.mock('../../../services/TURNCredentialService', () => ({
  TURNCredentialService: jest.fn().mockImplementation(() => ({
    generateCredentials: jest.fn().mockReturnValue([]),
    isConfigured: jest.fn().mockReturnValue(true),
    getStatus: jest.fn().mockReturnValue({})
  }))
}));

type Row = {
  id: string;
  participantId: string;
  role: ParticipantRole;
  leftAt: Date | null;
  answeredAt?: Date | null;
  ringJoinedAt?: Date | null;
};
type Session = {
  id: string;
  conversationId: string;
  status: CallStatus;
  version: number;
  answeredAt: Date | null;
  endedAt: Date | null;
  endReason: CallEndReason | null;
  duration: number;
  metadata: Record<string, unknown>;
  participants: Row[];
};

const CALLER: Row = { id: 'row-caller', participantId: 'part-caller', role: ParticipantRole.initiator, leftAt: null };
const ringingCallee = (extra: Partial<Row> = {}): Row => ({
  id: 'row-callee',
  participantId: 'part-callee',
  role: ParticipantRole.participant,
  leftAt: null,
  ringJoinedAt: new Date(),
  ...extra
});

const ringingCall = (participants: Row[]): Session => ({
  id: 'call-24453',
  conversationId: 'conv-24453',
  status: CallStatus.ringing,
  version: 3,
  answeredAt: null,
  endedAt: null,
  endReason: null,
  duration: 0,
  metadata: { type: 'audio' },
  participants
});

const fakePrisma = (initial: Session, conversationType: 'direct' | 'group') => {
  const state = { session: initial };
  const snapshot = () => ({
    ...state.session,
    participants: state.session.participants.map((row) => ({ ...row }))
  });
  const patchRow = (id: string, data: Partial<Row>) => {
    state.session = {
      ...state.session,
      participants: state.session.participants.map((row) => (row.id === id ? { ...row, ...data } : row))
    };
  };

  const callParticipant = {
    create: async ({ data }: { data: Row & { participantId: string } }) => {
      state.session = {
        ...state.session,
        participants: [...state.session.participants, { ...data, id: `row-${data.participantId}` }]
      };
      return {};
    },
    updateMany: async ({ where, data }: { where: { id?: string }; data: Partial<Row> }) => {
      if (data.leftAt !== undefined) {
        state.session = {
          ...state.session,
          participants: state.session.participants.map((row) =>
            row.leftAt === null ? { ...row, leftAt: data.leftAt as Date } : row
          )
        };
        return { count: 1 };
      }
      if (where.id) patchRow(where.id, data);
      return { count: 1 };
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
      patchRow(where.id, data);
      return {};
    },
    count: async () => state.session.participants.filter((row) => row.leftAt === null).length
  };
  const tx = {
    callParticipant,
    callSession: {
      updateMany: async ({ where, data }: { where: { version: number }; data: Record<string, unknown> }) => {
        if (where.version !== state.session.version) return { count: 0 };
        state.session = {
          ...state.session,
          ...(data.status ? { status: data.status as CallStatus } : {}),
          ...(data.endedAt ? { endedAt: data.endedAt as Date } : {}),
          ...(data.endReason ? { endReason: data.endReason as CallEndReason } : {}),
          ...(typeof data.duration === 'number' ? { duration: data.duration } : {}),
          version: state.session.version + 1
        };
        return { count: 1 };
      }
    }
  };
  const prisma = {
    callSession: { findUnique: jest.fn(async () => snapshot()) },
    callParticipant: {
      ...callParticipant,
      findFirst: jest.fn(async ({ where }: { where: { participantId?: string } }) =>
        snapshot().participants.find(
          (row) => row.leftAt === null && (!where.participantId || row.participantId === where.participantId)
        ) ?? null
      )
    },
    participant: { findFirst: jest.fn(async () => ({ id: 'part-callee' })) },
    conversation: {
      findUnique: jest.fn(async () => ({ type: conversationType })),
      updateMany: jest.fn(async () => ({ count: 1 }))
    },
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx))
  };
  return { prisma, state };
};

const serviceOver = (prisma: unknown) => new CallService(prisma as ConstructorParameters<typeof CallService>[0]);
const callee = (state: { session: Session }) => state.session.participants.find((r) => r.id === 'row-callee');

describe('une fin pré-réponse d’un appelé qui n’a fait que REJOINDRE LA SONNERIE (#24453)', () => {
  it('reste `missed` : la ligne marquée ne prouve aucun décroché', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER, ringingCallee()]), 'direct');

    await serviceOver(prisma).endCall('call-24453', 'user-callee', 'part-callee', false, CallEndReason.connectionLost);

    expect(state.session.status).toBe(CallStatus.missed);
    expect(state.session.endReason).toBe(CallEndReason.missed);
  });

  it('#25503 : `endCall` avec la raison `failed` se grave `ended`/`failed`, sans appel manqué', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER, ringingCallee()]), 'direct');

    await serviceOver(prisma).endCall('call-24453', 'user-callee', 'part-callee', false, CallEndReason.failed);

    expect(state.session.status).toBe(CallStatus.ended);
    expect(state.session.endReason).toBe(CallEndReason.failed);
  });

  it('#25503 : `leaveCall` avec la raison `failed` se grave `ended`/`failed` aussi (loi partagée des deux verbes)', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER, ringingCallee()]), 'direct');

    await serviceOver(prisma).leaveCall({
      callId: 'call-24453',
      userId: 'user-callee',
      participantId: 'part-callee',
      endReasonHint: CallEndReason.failed
    } as never);

    expect(state.session.status).toBe(CallStatus.ended);
    expect(state.session.endReason).toBe(CallEndReason.failed);
  });

  it('reste `missed` par `leaveCall` aussi (socket perdue)', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER, ringingCallee()]), 'direct');

    await serviceOver(prisma).leaveCall({
      callId: 'call-24453',
      userId: 'user-callee',
      participantId: 'part-callee',
      endReasonHint: CallEndReason.connectionLost
    } as never);

    expect(state.session.status).toBe(CallStatus.missed);
  });

  it('devient `ended` (#23539 tenu) une fois la ligne décrochée : jointure SANS marqueur', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER, ringingCallee()]), 'direct');
    const service = serviceOver(prisma);

    await service.joinCall({ callId: 'call-24453', userId: 'user-callee', participantId: 'part-callee' });
    expect(callee(state)?.ringJoinedAt).toBeNull();

    await service.endCall('call-24453', 'user-callee', 'part-callee');

    expect(state.session.status).toBe(CallStatus.ended);
    expect(state.session.endReason).toBe(CallEndReason.completed);
  });

  it('devient `ended` quand la ligne porte la réponse SDP (`answeredAt`)', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER, ringingCallee({ answeredAt: new Date() })]), 'direct');

    await serviceOver(prisma).endCall('call-24453', 'user-callee', 'part-callee');

    expect(state.session.status).toBe(CallStatus.ended);
  });

  it('une rejointure MARQUÉE d’une ligne déjà marquée ne la décroche pas', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER, ringingCallee()]), 'direct');
    const service = serviceOver(prisma);

    await service.joinCall({ callId: 'call-24453', userId: 'user-callee', participantId: 'part-callee', onRing: true });
    await service.endCall('call-24453', 'user-callee', 'part-callee');

    expect(callee(state)?.ringJoinedAt).toBeInstanceOf(Date);
    expect(state.session.status).toBe(CallStatus.missed);
  });

  it('garde `rejected` pour un refus déclaré, marqueur ou non', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER, ringingCallee()]), 'direct');

    await serviceOver(prisma).endCall('call-24453', 'user-callee', 'part-callee', false, 'rejected');

    expect(state.session.status).toBe(CallStatus.rejected);
  });

  it('un client SANS marqueur garde le verdict d’aujourd’hui : `ended`', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER, ringingCallee({ ringJoinedAt: undefined })]), 'direct');

    await serviceOver(prisma).endCall('call-24453', 'user-callee', 'part-callee');

    expect(state.session.status).toBe(CallStatus.ended);
  });
});

describe('un appel de GROUPE est inchangé par le marqueur', () => {
  const THIRD: Row = { id: 'row-third', participantId: 'part-third', role: ParticipantRole.participant, leftAt: null };

  it('le départ d’un appelé en sonnerie seule laisse l’appel ouvert aux autres', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER, ringingCallee(), THIRD]), 'group');

    await serviceOver(prisma).endCall('call-24453', 'user-callee', 'part-callee');

    expect(state.session.status).toBe(CallStatus.ringing);
    expect(state.session.endedAt).toBeNull();
    expect(callee(state)?.leftAt).toBeInstanceOf(Date);
  });

  it('la loi ne lit jamais la preuve de décroché hors tête-à-tête, marqueur ou non', () => {
    const groupPickup = { reporterHoldsLiveRow: true, reporterIsInitiator: false, isDirectCall: false };
    const base = { wasPreAnswered: true, effectiveReason: CallEndReason.completed };
    expect(preAnswerEndOutcome({ ...base, pickup: groupPickup }).isMissed).toBe(true);
    expect(preAnswerEndOutcome({ ...base, pickup: { ...groupPickup, reporterIsRingJoinOnly: true } }).isMissed).toBe(true);
  });
});

describe('la jointure écrit le marqueur sur la LIGNE', () => {
  it('`onRing: true` pose `ringJoinedAt` à la création', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER]), 'direct');

    await serviceOver(prisma).joinCall({ callId: 'call-24453', userId: 'user-callee', participantId: 'part-callee', onRing: true });

    expect(callee(state) ?? state.session.participants.find((r) => r.participantId === 'part-callee')).toMatchObject({
      ringJoinedAt: expect.any(Date)
    });
  });

  it('sans marqueur : `ringJoinedAt` nul à la création (sens d’aujourd’hui)', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER]), 'direct');

    await serviceOver(prisma).joinCall({ callId: 'call-24453', userId: 'user-callee', participantId: 'part-callee' });

    expect(state.session.participants.find((r) => r.participantId === 'part-callee')?.ringJoinedAt).toBeNull();
  });
});

describe('la loi pure et son relevé de destinataires', () => {
  const pickup = { reporterHoldsLiveRow: true, reporterIsInitiator: false, isDirectCall: true };

  it('`reporterIsRingJoinOnly` retire la preuve ; absent, le sens d’avant', () => {
    const base = { wasPreAnswered: true, effectiveReason: CallEndReason.completed };
    expect(preAnswerEndOutcome({ ...base, pickup: { ...pickup, reporterIsRingJoinOnly: true } }).isMissed).toBe(true);
    expect(preAnswerEndOutcome({ ...base, pickup }).isMissed).toBe(false);
  });

  it('#25503 : une sonnerie seule qui annonce un échec garde sa raison et ne se range pas « manqué »', () => {
    const ringOnly = { ...pickup, reporterIsRingJoinOnly: true };
    expect(preAnswerEndOutcome({ wasPreAnswered: true, effectiveReason: CallEndReason.failed, pickup: ringOnly }))
      .toEqual({ isMissed: false, endReason: CallEndReason.failed });
    expect(preAnswerEndOutcome({ wasPreAnswered: true, effectiveReason: CallEndReason.connectionLost, pickup: ringOnly }).isMissed).toBe(true);
  });

  it('#25503 : sans échec annoncé, ou hors tête-à-tête, ou initiateur, la sonnerie seule reste « manquée »', () => {
    const ringOnly = { ...pickup, reporterIsRingJoinOnly: true };
    const missed = { isMissed: true, endReason: CallEndReason.missed };
    expect(preAnswerEndOutcome({ wasPreAnswered: true, effectiveReason: CallEndReason.completed, pickup: ringOnly })).toEqual(missed);
    expect(preAnswerEndOutcome({ wasPreAnswered: true, effectiveReason: CallEndReason.failed, pickup: { ...ringOnly, isDirectCall: false } })).toEqual(missed);
    expect(preAnswerEndOutcome({ wasPreAnswered: true, effectiveReason: CallEndReason.failed, pickup: { ...ringOnly, reporterIsInitiator: true } })).toEqual(missed);
  });

  it('un appelé en sonnerie seule reste destinataire de l’« appel manqué »', async () => {
    const prisma = {
      callSession: {
        findUnique: jest.fn(async () => ({
          id: 'call-24453',
          initiatorId: 'user-caller',
          participants: [{ participantId: 'part-caller' }, { participantId: 'part-callee', ringJoinedAt: new Date(), answeredAt: null }],
          conversation: {
            participants: [
              { id: 'part-caller', userId: 'user-caller' },
              { id: 'part-callee', userId: 'user-callee' }
            ]
          }
        }))
      }
    };

    expect(await unrespondedParticipantUserIds(prisma as never, 'call-24453')).toEqual(['user-callee']);
  });

  it('`call:join` accepte `onRing` et reste non strict (ancien client inchangé)', () => {
    const callId = 'a'.repeat(24);
    expect(socketJoinCallSchema.safeParse({ callId, onRing: true }).success).toBe(true);
    expect(socketJoinCallSchema.safeParse({ callId }).success).toBe(true);
    expect(socketJoinCallSchema.safeParse({ callId, extra: 1 }).success).toBe(true);
  });
});

describe('le décroché efface le marqueur sans jamais faire échouer la jointure', () => {
  const marked = { id: 'row-callee', ringJoinedAt: new Date(), answeredAt: null };

  it('une panne d’écriture se journalise et la jointure continue', async () => {
    const prisma = { callParticipant: { updateMany: jest.fn(async () => { throw new Error('write conflict'); }) } };

    await expect(clearRingJoin(prisma as never, marked, undefined)).resolves.toBeUndefined();
    expect(prisma.callParticipant.updateMany).toHaveBeenCalledTimes(1);
  });

  it('n’écrit rien pour une jointure marquée ni pour une ligne sans marqueur', async () => {
    const prisma = { callParticipant: { updateMany: jest.fn(async () => ({ count: 1 })) } };

    await clearRingJoin(prisma as never, marked, true);
    await clearRingJoin(prisma as never, { id: 'row-old', answeredAt: null }, undefined);

    expect(prisma.callParticipant.updateMany).not.toHaveBeenCalled();
  });
});
