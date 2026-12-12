/**
 * UNE FIN PRÉ-RÉPONSE NE MANQUE À PERSONNE QUAND QUELQU'UN A DÉCROCHÉ, ET LA
 * RAISON ANNONCÉE SURVIT — SUR LES DEUX VERBES (#23559).
 *
 * Suivi de #23539 (cycle 263), qui a posé la loi du décroché sur `endCall`
 * SEUL. `leaveCall` portait deux écarts, et aucun ne subsume l'autre :
 *
 *   1. il JETTE son `endReasonHint` sur ses branches pré-réponse
 *      (`wasPreAnswered ? CallEndReason.missed : (hint ?? completed)`), là où
 *      `endCall` ne normalise que la raison par DÉFAUT ;
 *   2. il n'applique PAS `preAnswerEndProvesPickup`, donc un appelé qui a
 *      décroché puis quitte avant la réponse SDP reste « manqué ».
 *
 * Le témoin le plus important de ce fichier est le DERNIER : il gèle le fait
 * que `leaveCall` ne grave jamais un statut hors de `{ended, missed}`. Trois
 * gardes du gestionnaire diffusent `call:ended` sur la paire LITTÉRALE
 * `'ended' || 'missed'` (`CallEventsHandler` :746, :2497, :2750) — y rendre
 * `failed` ou `rejected` SUPPRIMERAIT la diffusion et laisserait le pair « en
 * appel » jusqu'au ramassage de `CallCleanupService`. C'est pourquoi
 * « interrompu » se dit par la RAISON et non par un statut neuf.
 */

import { describe, it, expect, jest } from '@jest/globals';

import { CallService } from '../../../services/CallService';
import { CallEndReason, CallStatus, ParticipantRole } from '@meeshy/shared/prisma/client';
import { buildCallSummary } from '@meeshy/shared/utils/call-summary';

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
  id: 'call-23559',
  conversationId: 'conv-23559',
  status: CallStatus.connecting,
  version: 11,
  answeredAt: null,
  endedAt: null,
  endReason: null,
  duration: 0,
  metadata: { type: 'audio' },
  participants
});

/**
 * Double Prisma À ÉTAT, patron de `CallService.preAnswerPickup-23539` : le
 * témoin assert sur la ligne ÉCRITE, jamais sur les appels — un statut est ce
 * que la base porte après la transaction. `findFirst` filtre sur
 * `participantId`, comme la vraie requête de `leaveCall` : sans ce filtre, tout
 * départ tomberait sur la ligne de l'initiateur et le témoin mesurerait un
 * autre émetteur que le sien.
 */
const fakePrisma = (initial: Session, conversationType: 'direct' | 'group') => {
  const state = { session: initial };
  const snapshot = () => ({
    ...state.session,
    participants: state.session.participants.map((row) => ({ ...row }))
  });
  const liveRows = () => state.session.participants.filter((row) => row.leftAt === null);

  const stamp = (keep: (row: Row) => boolean, leftAt: Date) => {
    state.session = {
      ...state.session,
      participants: state.session.participants.map((row) =>
        row.leftAt === null && !keep(row) ? { ...row, leftAt } : row
      )
    };
  };

  const tx = {
    callParticipant: {
      update: async ({ where, data }: { where: { id: string }; data: { leftAt: Date } }) => {
        stamp((row) => row.id !== where.id, data.leftAt);
        return {};
      },
      updateMany: async ({ where, data }: { where: { id?: { not: string } }; data: { leftAt: Date } }) => {
        const excluded = where.id?.not;
        const touched = liveRows().filter((row) => row.id !== excluded).length;
        stamp((row) => row.id === excluded, data.leftAt);
        return { count: touched };
      },
      count: async ({ where }: { where: { id?: { not: string } } }) =>
        liveRows().filter((row) => row.id !== where.id?.not).length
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
    callParticipant: {
      findFirst: jest.fn(async ({ where }: { where: { participantId: string } }) =>
        liveRows().find((row) => row.participantId === where.participantId) ?? null
      ),
      update: jest.fn(async () => ({}))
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

/** Ce que l'utilisateur LIT de la ligne gravée — la chaîne jusqu'au pixel. */
const summaryOf = (session: Session) =>
  buildCallSummary({
    status: session.status,
    endReason: session.endReason,
    callType: 'audio',
    durationSeconds: session.duration
  });

describe('un départ pré-réponse émis par un appelé qui a DÉCROCHÉ (#23559)', () => {
  it('termine l’appel au lieu de le manquer : statut `ended`, raison `completed`', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).leaveCall({ callId: 'call-23559', userId: 'user-callee', participantId: 'part-callee' });

    expect(state.session.status).toBe(CallStatus.ended);
    expect(state.session.endReason).toBe(CallEndReason.completed);
    expect(state.session.duration).toBe(0);
  });

  it('dit « interrompu » quand le lien est perdu APRÈS le décroché et avant la réponse SDP', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).leaveCall({
      callId: 'call-23559',
      userId: 'user-callee',
      participantId: 'part-callee',
      endReasonHint: CallEndReason.connectionLost
    });

    expect(state.session.endReason).toBe(CallEndReason.connectionLost);
    // Le statut reste `ended` — c'est la RAISON qui porte « interrompu », via
    // `FAILURE_END_REASONS`. Un statut `failed` dirait la même chose au résumé
    // et ferait taire les trois gardes de diffusion (voir l'en-tête).
    expect(state.session.status).toBe(CallStatus.ended);
    expect(summaryOf(state.session)?.outcome).toBe('failed');
    expect(summaryOf(state.session)?.content).toBe('Appel audio interrompu');
  });

  it('ne rend donc PAS le statut sur lequel le gestionnaire branche l’« appel manqué »', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).leaveCall({
      callId: 'call-23559',
      userId: 'user-callee',
      participantId: 'part-callee',
      endReasonHint: CallEndReason.connectionLost
    });

    expect(state.session.status as string).not.toBe('missed');
  });
});

describe('un manque est une PAIRE, et elle ne se scinde pas (#23559)', () => {
  /**
   * `missed` TIENT à l'annulation de l'initiateur : c'est lui qui porte
   * l'« appel manqué » de l'appelé, qui n'a jamais su qu'on l'appelait. Et la
   * RAISON dit `missed` avec lui — les lecteurs d'aval lisent cette paire par
   * des moitiés différentes, et `sendCallCancellationPushes`
   * (`CallEventsHandler` :456) lit la RAISON pour éteindre la sonnerie
   * fantôme. Garder `connectionLost` ici rendrait l'appel à moitié manqué :
   * bulle « manqué », notification partie, et sonnerie fantôme qui continue.
   */
  it('grave `missed` / `missed` à l’annulation de l’initiateur, quelle que soit la raison annoncée', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).leaveCall({
      callId: 'call-23559',
      userId: 'user-caller',
      participantId: 'part-caller',
      endReasonHint: CallEndReason.connectionLost
    });

    expect(state.session.status).toBe(CallStatus.missed);
    expect(state.session.endReason).toBe(CallEndReason.missed);
    expect(summaryOf(state.session)?.outcome).toBe('missed');
  });

  it('normalise la raison par DÉFAUT en `missed`, comme `endCall`', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).leaveCall({ callId: 'call-23559', userId: 'user-caller', participantId: 'part-caller' });

    expect(state.session.status).toBe(CallStatus.missed);
    expect(state.session.endReason).toBe(CallEndReason.missed);
  });

  it('laisse `missed` dans un GROUPE, où ce statut porte l’« appel manqué » des autres invités', async () => {
    const { prisma, state } = fakePrisma(
      ringingCall([{ ...CALLER, leftAt: new Date() }, CALLEE]),
      'group'
    );

    await serviceOver(prisma).leaveCall({ callId: 'call-23559', userId: 'user-callee', participantId: 'part-callee' });

    expect(state.session.status).toBe(CallStatus.missed);
  });
});

describe('le cas nominal et la borne de structure (#23559)', () => {
  it('garde sa raison ET sa durée quand l’appel AVAIT été décroché', async () => {
    const answered = { ...ringingCall(), status: CallStatus.active, answeredAt: new Date(Date.now() - 42_000) };
    const { prisma, state } = fakePrisma(answered, 'direct');

    await serviceOver(prisma).leaveCall({
      callId: 'call-23559',
      userId: 'user-callee',
      participantId: 'part-callee',
      endReasonHint: CallEndReason.connectionLost
    });

    expect(state.session.status).toBe(CallStatus.ended);
    expect(state.session.endReason).toBe(CallEndReason.connectionLost);
    expect(state.session.duration).toBeGreaterThan(0);
  });

  /**
   * LA BORNE DE STRUCTURE. Les trois gardes de diffusion du gestionnaire
   * n'acceptent que la paire littérale `'ended' | 'missed'` : tout autre statut
   * gravé ici fait TAIRE `call:ended`. Ce témoin est la raison pour laquelle ce
   * lot ne grave pas `failed`, et il tombera sur le lot qui l'essaiera.
   */
  it('ne grave JAMAIS un statut que les gardes de diffusion ne connaissent pas', async () => {
    const diffusables: ReadonlyArray<string> = ['ended', 'missed'];

    for (const reason of Object.values(CallEndReason)) {
      for (const leaver of [CALLER, CALLEE]) {
        const { prisma, state } = fakePrisma(ringingCall(), 'direct');

        await serviceOver(prisma).leaveCall({
          callId: 'call-23559',
          userId: `user-${leaver.participantId}`,
          participantId: leaver.participantId,
          endReasonHint: reason
        });

        expect(diffusables).toContain(state.session.status as string);
      }
    }
  });
});

describe('la loi partagée vaut aussi pour `endCall`, dont elle élargit la preuve (#23559)', () => {
  /**
   * #23539 gatait la preuve de décroché sur `effectiveReason === completed`,
   * si bien qu'une raison annoncée l'ANNULAIT : un lien perdu après le
   * décroché et avant la réponse SDP repartait en « manqué ». La loi partagée
   * n'interroge plus la raison pour décider du décroché — seulement pour
   * décider de ce qu'elle grave.
   */
  it('dit « interrompu » pour un lien perdu après le décroché, via `call:end` aussi', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).endCall('call-23559', 'user-callee', 'part-callee', false, 'connectionLost');

    expect(state.session.status).toBe(CallStatus.ended);
    expect(state.session.endReason).toBe(CallEndReason.connectionLost);
    expect(summaryOf(state.session)?.content).toBe('Appel audio interrompu');
  });

  /**
   * L'ASYMÉTRIE de #23539 tient dans les deux sens : le client déclare un
   * refus, le serveur ne l'infère jamais — et la preuve de décroché ne peut
   * pas ANNULER un refus que le client vient d'énoncer. Sans cette borne, un
   * appelé qui a rejoint puis refuse verrait son refus rendu « Appel audio ».
   */
  it('ne laisse pas la preuve de décroché annuler un refus DÉCLARÉ', async () => {
    const { prisma, state } = fakePrisma(ringingCall(), 'direct');

    await serviceOver(prisma).endCall('call-23559', 'user-callee', 'part-callee', false, 'rejected');

    expect(state.session.status).toBe(CallStatus.rejected);
    expect(state.session.endReason).toBe(CallEndReason.rejected);
    expect(summaryOf(state.session)?.outcome).toBe('rejected');
  });
});
