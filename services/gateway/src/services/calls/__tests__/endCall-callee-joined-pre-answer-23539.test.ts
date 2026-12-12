/**
 * #23539 — un appelé qui a REJOINT et raccroche avant la réponse SDP refuse
 * l'appel : `endCall` écrit `rejected`, jamais `missed`, donc aucune
 * notification « appel manqué » ne part (le handler `call:end` ne la déclenche
 * que sur `missed`). Le double Prisma tient un état ; le témoin assert dessus.
 */

import { describe, it, expect, jest } from '@jest/globals';

import { CallService } from '../../CallService';
import { CallEndReason, CallStatus, ParticipantRole } from '@meeshy/shared/prisma/client';

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

jest.mock('../../TURNCredentialService', () => ({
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
  metadata: Record<string, unknown>;
  participants: Row[];
};

const connectingCall = (): Session => ({
  id: 'call-23539',
  conversationId: 'conv-23539',
  status: CallStatus.connecting,
  version: 2,
  answeredAt: null,
  endedAt: null,
  endReason: null,
  metadata: { type: 'audio' },
  participants: [
    { id: 'row-caller', participantId: 'part-caller', role: ParticipantRole.initiator, leftAt: null },
    { id: 'row-callee', participantId: 'part-callee', role: ParticipantRole.participant, leftAt: null }
  ]
});

const fakePrisma = (initial: Session, conversationType: 'direct' | 'group' = 'direct') => {
  const state = { session: initial };
  const tx = {
    callParticipant: {
      updateMany: async ({ data }: { data: { leftAt: Date } }) => {
        state.session = {
          ...state.session,
          participants: state.session.participants.map((row) =>
            row.leftAt === null ? { ...row, leftAt: data.leftAt } : row
          )
        };
        return { count: 2 };
      }
    },
    callSession: {
      updateMany: async ({ where, data }: { where: { version: number }; data: Record<string, unknown> }) => {
        if (where.version !== state.session.version) return { count: 0 };
        state.session = {
          ...state.session,
          status: data.status as CallStatus,
          endedAt: data.endedAt as Date,
          endReason: data.endReason as CallEndReason,
          version: state.session.version + 1
        };
        return { count: 1 };
      }
    }
  };
  const prisma = {
    callSession: {
      findUnique: jest.fn(async () => ({
        ...state.session,
        participants: state.session.participants.map((row) => ({ ...row }))
      }))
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

describe('endCall d’un appelé joint avant la réponse SDP (#23539)', () => {
  it('écrit un refus quand l’appelé joint raccroche sans raison', async () => {
    const { prisma, state } = fakePrisma(connectingCall());

    const ended = await serviceOver(prisma).endCall('call-23539', 'user-callee', 'part-callee');

    expect(state.session.status).toBe(CallStatus.rejected);
    expect(state.session.endReason).toBe(CallEndReason.rejected);
    expect(ended.status).toBe(CallStatus.rejected);
  });

  it('garde « manqué » quand l’initiateur annule avant la réponse', async () => {
    const { prisma, state } = fakePrisma(connectingCall());

    await serviceOver(prisma).endCall('call-23539', 'user-caller', 'part-caller');

    expect(state.session.status).toBe(CallStatus.missed);
    expect(state.session.endReason).toBe(CallEndReason.missed);
  });

  it('garde « manqué » sur un appel de GROUPE quand l’appelé joint raccroche en dernier, l’initiateur déjà parti', async () => {
    const call = connectingCall();
    const initiatorLeft: Session = {
      ...call,
      participants: call.participants.map((row) =>
        row.participantId === 'part-caller' ? { ...row, leftAt: new Date(Date.now() - 5_000) } : row
      )
    };
    const { prisma, state } = fakePrisma(initiatorLeft, 'group');

    await serviceOver(prisma).endCall('call-23539', 'user-callee', 'part-callee');

    expect(state.session.status).toBe(CallStatus.missed);
    expect(state.session.endReason).toBe(CallEndReason.missed);
  });
});
