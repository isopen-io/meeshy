/**
 * UN APPELÉ QUI A DÉCROCHÉ PUIS RACCROCHE AVANT LA RÉPONSE SDP N'EST PLUS
 * CLASSÉ « MANQUÉ » (#23539).
 *
 * Le double Prisma tient un ÉTAT, comme celui de `CallService.endCallWriteConflict`
 * (#8293) : le témoin assert sur la ligne ÉCRITE, jamais sur les appels — un
 * statut est ce que la base porte après la transaction.
 *
 * Deux moitiés, et aucune ne subsume l'autre :
 *   1. le STATUT que `endCall` persiste (ici) ;
 *   2. le fait qu'aucune notification « appel manqué » ne part — qui se lit
 *      à DEUX endroits, tous deux exercés en bas de ce fichier : la garde du
 *      gestionnaire (`if (callSession.status === 'missed')`, dont le témoin
 *      existant est « does not attempt missed-call handling for a normally
 *      completed call », `CallEventsHandler-end.test.ts`) et le relevé des
 *      destinataires, qui exclut déjà quiconque tient une ligne d'appel.
 */

import { describe, it, expect, jest } from '@jest/globals';

import { CallService } from '../../../services/CallService';
import { unrespondedParticipantUserIds } from '../../../services/calls/unrespondedParticipants';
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

const CALLER: Row = { id: 'row-caller', participantId: 'part-caller', role: ParticipantRole.initiator, leftAt: null };
const CALLEE: Row = { id: 'row-callee', participantId: 'part-callee', role: ParticipantRole.participant, leftAt: null };

/** Une sonnerie en cours : la réponse SDP n'est pas arrivée, `answeredAt` est nul. */
const ringingCall = (participants: Row[] = [CALLER, CALLEE]): Session => ({
  id: 'call-23539',
  conversationId: 'conv-23539',
  status: CallStatus.connecting,
  version: 7,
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

  const tx = {
    callParticipant: {
      updateMany: async ({ data }: { data: { leftAt: Date } }) => {
        const open = state.session.participants.filter((row) => row.leftAt === null);
        state.session = {
          ...state.session,
          participants: state.session.participants.map((row) =>
            row.leftAt === null ? { ...row, leftAt: data.leftAt } : row
          )
        };
        return { count: open.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: { leftAt: Date } }) => {
        state.session = {
          ...state.session,
          participants: state.session.participants.map((row) =>
            row.id === where.id ? { ...row, leftAt: data.leftAt } : row
          )
        };
        return {};
      },
      count: async () =>
        state.session.participants.filter((row) => row.leftAt === null).length
    },
    callSession: {
      updateMany: async ({ where, data }: { where: { version: number }; data: Record<string, unknown> }) => {
        if (where.version !== state.session.version) return { count: 0 };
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
    callParticipant: { findFirst: jest.fn(async () => snapshot().participants.find((row) => row.leftAt === null) ?? null) },
    conversation: {
      findUnique: jest.fn(async () => ({ type: conversationType })),
      updateMany: jest.fn(async () => ({ count: 1 }))
    },
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx))
  };

  return { prisma, state };
};

const serviceOver = (prisma: unknown) => new CallService(prisma as ConstructorParameters<typeof CallService>[0]);

describe('une fin pré-réponse émise par un appelé qui a DÉCROCHÉ (#23539)', () => {
  it('termine l’appel au lieu de le manquer : statut `ended`, raison `completed`, durée nulle', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    const ended = await serviceOver(prisma).endCall('call-23539', 'user-callee', 'part-callee');

    expect(state.session.status).toBe(CallStatus.ended);
    expect(state.session.endReason).toBe(CallEndReason.completed);
    expect(state.session.duration).toBe(0);
    expect(ended.status).toBe(CallStatus.ended);
  });

  it('ne rend donc PAS le statut sur lequel le gestionnaire branche l’« appel manqué »', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).endCall('call-23539', 'user-callee', 'part-callee');

    // La garde du gestionnaire est `if ((callSession.status as string) === 'missed')`
    // (`CallEventsHandler`, chemin `call:end`) : ce statut-là ne la franchit pas.
    expect(state.session.status as string).not.toBe('missed');
  });

  it('garde `rejected` quand l’appelé dit explicitement qu’il REFUSE (#23503)', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).endCall('call-23539', 'user-callee', 'part-callee', false, 'rejected');

    expect(state.session.status).toBe(CallStatus.rejected);
    expect(state.session.endReason).toBe(CallEndReason.rejected);
  });

  it('laisse `missed` à l’annulation de l’INITIATEUR, dont la ligne ne prouve aucun décroché', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).endCall('call-23539', 'user-caller', 'part-caller');

    expect(state.session.status).toBe(CallStatus.missed);
    expect(state.session.endReason).toBe(CallEndReason.missed);
  });

  it('laisse `missed` à un refus AVANT la jointure, qui ne tient aucune ligne', async () => {
    const { prisma, state } = fakePrisma(ringingCall([CALLER]), 'direct');

    await serviceOver(prisma).endCall('call-23539', 'user-callee', 'part-callee', false, undefined, {
      preJoinDecline: true
    });

    expect(state.session.status).toBe(CallStatus.missed);
  });

  it('laisse `missed` dans un GROUPE, où ce statut porte l’« appel manqué » des autres invités', async () => {
    // Dernier actif d'un appel de groupe jamais décroché : les invités qui
    // n'ont jamais rejoint attendent leur notification, et seul `missed` la
    // déclenche.
    const { prisma, state } = fakePrisma(
      ringingCall([{ ...CALLER, leftAt: new Date() }, CALLEE]),
      'group'
    );

    await serviceOver(prisma).endCall('call-23539', 'user-callee', 'part-callee');

    expect(state.session.status).toBe(CallStatus.missed);
  });

  it('reste `ended` quand l’appel AVAIT été décroché — la loi ne touche pas le cas nominal', async () => {
    const answered = { ...ringingCall(), status: CallStatus.active, answeredAt: new Date(Date.now() - 42_000) };
    const { prisma, state } = fakePrisma(answered, 'direct');

    await serviceOver(prisma).endCall('call-23539', 'user-callee', 'part-callee');

    expect(state.session.status).toBe(CallStatus.ended);
    expect(state.session.duration).toBeGreaterThan(0);
  });
});

describe('le relevé des destinataires d’un « appel manqué » exclut qui tient une ligne d’appel', () => {
  /**
   * SECONDE moitié du critère de #23539, MESURÉE et non supposée : l'issue
   * annonçait que `handleMissedCall` notifiait « y compris celui qui vient de
   * raccrocher ». C'est faux — `unrespondedParticipantUserIds` retire tout
   * membre dont l'appel porte une ligne. Le témoin gèle ce fait, qui est la
   * seule raison pour laquelle le lot n'a pas à toucher l'éventail.
   */
  it('ne rend pas l’appelé dont la ligne d’appel existe, même quittée', async () => {
    const prisma = {
      callSession: {
        findUnique: jest.fn(async () => ({
          id: 'call-23539',
          initiatorId: 'user-caller',
          participants: [
            { participantId: 'part-caller' },
            { participantId: 'part-callee', leftAt: new Date() }
          ],
          conversation: {
            participants: [
              { id: 'part-caller', userId: 'user-caller' },
              { id: 'part-callee', userId: 'user-callee' },
              { id: 'part-silent', userId: 'user-silent' }
            ]
          }
        }))
      }
    };

    const recipients = await unrespondedParticipantUserIds(prisma as never, 'call-23539');

    expect(recipients).toEqual(['user-silent']);
  });
});
