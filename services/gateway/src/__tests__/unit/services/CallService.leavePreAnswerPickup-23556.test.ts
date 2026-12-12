/**
 * UN MÊME GESTE, UN MÊME VERDICT, QUEL QUE SOIT LE TRANSPORT (#23556).
 *
 * #23539 a appris à `endCall` qu'un appelé qui a DÉCROCHÉ puis raccroche avant
 * la réponse SDP n'a pas manqué l'appel. `leaveCall` — `call:leave`, la route
 * REST de départ, le départ forcé — gardait son propre classement et rendait
 * `missed` pour ce même geste. Le témoin compare les deux chemins sur la ligne
 * ÉCRITE : statut, raison, durée. Le gestionnaire branche l'« appel manqué »
 * (`call:missed`, `handleMissedCall`, résumé « manqué ») sur ce seul statut.
 *
 * Les chemins SANS ligne vivante (branche idempotente de `leaveCall`,
 * `forceEndOrphanedCallSession`) n'ont aucune preuve de décroché : ils gardent
 * `missed`, et ce témoin le fige.
 */

import { describe, it, expect, jest } from '@jest/globals';

import { CallService } from '../../../services/CallService';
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

type Row = { id: string; participantId: string; role: ParticipantRole; leftAt: Date | null };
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

const CALL_ID = 'call-23556';
const CALLER: Row = { id: 'row-caller', participantId: 'part-caller', role: ParticipantRole.initiator, leftAt: null };
const CALLEE: Row = { id: 'row-callee', participantId: 'part-callee', role: ParticipantRole.participant, leftAt: null };

const ringingCall = (participants: Row[] = [CALLER, CALLEE]): Session => ({
  id: CALL_ID,
  conversationId: 'conv-23556',
  status: CallStatus.connecting,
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
  const stampOpen = (leftAt: Date, keep: (row: Row) => boolean) => {
    state.session = {
      ...state.session,
      participants: state.session.participants.map((row) =>
        row.leftAt === null && !keep(row) ? { ...row, leftAt } : row
      )
    };
  };

  const tx = {
    callParticipant: {
      updateMany: async ({ where, data }: { where: { id?: { not: string } }; data: { leftAt: Date } }) => {
        stampOpen(data.leftAt, (row) => row.id === where.id?.not);
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: { leftAt: Date } }) => {
        stampOpen(data.leftAt, (row) => row.id !== where.id);
        return {};
      },
      count: async ({ where }: { where: { id: { not: string } } }) =>
        state.session.participants.filter((row) => row.leftAt === null && row.id !== where.id.not).length
    },
    callSession: {
      updateMany: async ({ where, data }: { where: { version?: number }; data: Record<string, unknown> }) => {
        if (where.version !== undefined && where.version !== state.session.version) return { count: 0 };
        if (state.session.endedAt) return { count: 0 };
        state.session = {
          ...state.session,
          status: data.status as CallStatus,
          endedAt: data.endedAt as Date,
          endReason: data.endReason as CallEndReason,
          duration: data.duration as number,
          version: state.session.version + 1
        };
        return { count: 1 };
      }
    }
  };

  const prisma = {
    callSession: { findUnique: jest.fn(async () => snapshot()) },
    callParticipant: {
      findFirst: jest.fn(async ({ where }: { where: { participantId: string } }) =>
        snapshot().participants.find((row) => row.leftAt === null && row.participantId === where.participantId) ?? null)
    },
    conversation: {
      findUnique: jest.fn(async () => ({ type: conversationType })),
      updateMany: jest.fn(async () => ({ count: 1 }))
    },
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx))
  };

  return { prisma, state };
};

const serviceOver = (prisma: unknown) => new CallService(prisma as ConstructorParameters<typeof CallService>[0]);

const verdictOf = (session: Session) => ({
  status: session.status,
  endReason: session.endReason,
  duration: session.duration
});

describe('`leaveCall` rend le verdict de `endCall` à l’appelé qui a DÉCROCHÉ (#23556)', () => {
  it('termine l’appel en duo : statut `ended`, raison `completed`, durée nulle', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).leaveCall({ callId: CALL_ID, userId: 'user-callee', participantId: 'part-callee' });

    expect(verdictOf(state.session)).toEqual({ status: CallStatus.ended, endReason: CallEndReason.completed, duration: 0 });
  });

  it('écrit EXACTEMENT ce que `call:end` écrit pour le même geste', async () => {
    const byEnd = fakePrisma(ringingCall(), 'direct');
    const byLeave = fakePrisma(ringingCall(), 'direct');

    await serviceOver(byEnd.prisma).endCall(CALL_ID, 'user-callee', 'part-callee');
    await serviceOver(byLeave.prisma).leaveCall({ callId: CALL_ID, userId: 'user-callee', participantId: 'part-callee' });

    expect(verdictOf(byLeave.state.session)).toEqual(verdictOf(byEnd.state.session));
  });

  it('vaut aussi quand l’appelant passe la raison par défaut `completed` explicitement', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).leaveCall({
      callId: CALL_ID, userId: 'user-callee', participantId: 'part-callee', endReasonHint: CallEndReason.completed
    });

    expect(state.session.status).toBe(CallStatus.ended);
  });

  it('laisse `missed` à l’INITIATEUR qui quitte pendant la sonnerie', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).leaveCall({ callId: CALL_ID, userId: 'user-caller', participantId: 'part-caller' });

    expect(verdictOf(state.session)).toEqual({ status: CallStatus.missed, endReason: CallEndReason.missed, duration: 0 });
  });

  it('laisse `missed` dans un GROUPE, où ce statut porte l’« appel manqué » des autres invités', async () => {
    const { prisma, state } = fakePrisma(ringingCall([{ ...CALLER, leftAt: new Date() }, CALLEE]), 'group');

    await serviceOver(prisma).leaveCall({ callId: CALL_ID, userId: 'user-callee', participantId: 'part-callee' });

    expect(verdictOf(state.session)).toEqual({ status: CallStatus.missed, endReason: CallEndReason.missed, duration: 0 });
  });

  it('laisse `missed` à une perte de connexion, qui ne dit pas « j’ai raccroché »', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).leaveCall({
      callId: CALL_ID, userId: 'user-callee', participantId: 'part-callee', endReasonHint: CallEndReason.connectionLost
    });

    expect(verdictOf(state.session)).toEqual({ status: CallStatus.missed, endReason: CallEndReason.missed, duration: 0 });
  });
});

describe('une raison EXPLICITE avant la réponse garde sa raison, seul le statut devient `missed` (#23556)', () => {
  it('`call:end` avec `failed` : statut `missed`, raison `failed` — jamais réécrite en `missed`', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).endCall(CALL_ID, 'user-callee', 'part-callee', false, 'failed');

    expect(verdictOf(state.session)).toEqual({ status: CallStatus.missed, endReason: CallEndReason.failed, duration: 0 });
  });
});

describe('les fins SANS ligne vivante gardent `missed` : rien n’y prouve un décroché (#23556)', () => {
  it('branche idempotente de `leaveCall` : le partant n’a plus de ligne vivante', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER, { ...CALLEE, leftAt: new Date() }]), 'direct');

    await serviceOver(prisma).leaveCall({ callId: CALL_ID, userId: 'user-callee', participantId: 'part-callee' });

    expect(verdictOf(state.session)).toEqual({ status: CallStatus.missed, endReason: CallEndReason.missed, duration: 0 });
  });

  it('`forceEndOrphanedCallSession` : aucun rapporteur, donc aucune preuve', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).forceEndOrphanedCallSession(CALL_ID, CallEndReason.completed);

    expect(verdictOf(state.session)).toEqual({ status: CallStatus.missed, endReason: CallEndReason.missed, duration: 0 });
  });
});
