/**
 * TOUT ÉCRIVAIN TERMINAL D'UN APPEL PRÉ-RÉPONSE GRAVE UNE PAIRE COHÉRENTE (#23570).
 *
 * #23559 a posé la règle « un manque est une PAIRE, et elle ne se scinde pas »
 * sur `endCall` et `leaveCall`. Le TROISIÈME écrivain terminal —
 * `forceEndOrphanedCallSession` — a été laissé de côté, et il garde l'ancienne
 * règle : pré-réponse avec une raison ANNONCÉE, il grave `missed` /
 * `connectionLost`.
 *
 * Pourquoi la paire scindée coûte : ses deux moitiés partent chacune de son côté.
 *
 *   `handleMissedCall`             lit le STATUT  → notifie « appel manqué »
 *   `sendCallCancellationPushes`   lit la RAISON  → n'éteint PAS la sonnerie fantôme
 *
 * Donc l'appelé reçoit une notification « appel manqué » PENDANT que son
 * téléphone continue de sonner, jusqu'à son propre délai client.
 *
 * Et ce n'est pas hypothétique : `CallEventsHandler` :1071 appelle ce site avec
 * `CallEndReason.connectionLost` CODÉ EN DUR, sur le chemin de récupération
 * d'erreur de déconnexion.
 *
 * CE QUE CE FICHIER GÈLE, et c'est sa raison d'être : l'INVARIANT, sur les TROIS
 * écrivains à la fois, plutôt que la garde d'en face. Une fois la paire tenue
 * partout, ancrer `sendCallCancellationPushes` sur le statut devient équivalent
 * à l'ancrer sur la raison — et ce témoin est ce qui le gardera équivalent.
 */

import { describe, it, expect, jest } from '@jest/globals';

import { CallService } from '../../../services/CallService';
import { preAnswerEndOutcome } from '../../../services/calls/preAnswerPickup';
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

/**
 * LA PAIRE, dans la SEULE direction qui porte le dommage : **un statut de manque
 * implique une raison de manque.** Ainsi `handleMissedCall` (qui lit le STATUT)
 * ne peut pas partir sans que `sendCallCancellationPushes` (qui lit la RAISON)
 * parte aussi — c'est-à-dire sans qu'une notification « appel manqué » arrive
 * pendant que le téléphone sonne encore.
 *
 * **La CONVERSE n'est PAS exigée, et c'est mesuré.** Le premier jet de ce
 * prédicat l'exigeait, et il a rendu dix-sept entrées « incohérentes » qui sont
 * toutes de la même forme : `ended` portant une raison de manque — un client qui
 * déclare `reason: 'missed'` ou `'rejected'` sur un appel DÉCROCHÉ. Aucune n'est
 * nuisible : la poussée d'annulation ne va qu'à ceux qui n'ont JAMAIS rejoint,
 * donc éteindre leur sonnerie quand l'appel se termine est juste ; et
 * `handleMissedCall`, gaté sur le statut, se tait comme il doit. Normaliser le
 * statut en `missed` pour « refermer » la paire déclencherait au contraire une
 * notification « appel manqué » pour un appel qui a bien eu lieu — un défaut
 * PIRE que celui qu'on corrige.
 */
const paireEstCoherente = (statut: CallStatus, raison: CallEndReason): boolean => {
  if (statut === CallStatus.missed) return raison === CallEndReason.missed;
  if (statut === CallStatus.rejected) return raison === CallEndReason.rejected;
  return true;
};

type Session = {
  status: CallStatus;
  endReason: CallEndReason | null;
  duration: number;
  endedAt: Date | null;
  answeredAt: Date | null;
  version: number;
};

/** Double Prisma à ÉTAT : le témoin assert sur la ligne ÉCRITE. */
const fakePrismaForForceEnd = (answeredAt: Date | null) => {
  const state: { session: Session } = {
    session: { status: CallStatus.ringing, endReason: null, duration: 0, endedAt: null, answeredAt, version: 3 }
  };

  const tx = {
    callSession: {
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        state.session = {
          ...state.session,
          status: data.status as CallStatus,
          endReason: data.endReason as CallEndReason,
          duration: data.duration as number,
          endedAt: data.endedAt as Date
        };
        return { count: 1 };
      }
    },
    callParticipant: { updateMany: async () => ({ count: 1 }) }
  };

  const prisma = {
    callSession: {
      findUnique: jest.fn(async () => ({
        startedAt: new Date(Date.now() - 60_000),
        conversationId: 'conv-23570',
        answeredAt: state.session.answeredAt
      }))
    },
    conversation: { updateMany: jest.fn(async () => ({ count: 1 })) },
    $transaction: jest.fn(async (cb: (c: typeof tx) => Promise<unknown>) => cb(tx))
  };

  return { prisma, state };
};

const serviceOver = (prisma: unknown) => new CallService(prisma as ConstructorParameters<typeof CallService>[0]);

describe('forceEndOrphanedCallSession — la paire d’un appel pré-réponse (#23570)', () => {
  it('grave `missed` / `missed` pour un `connectionLost` pré-réponse, jamais la paire scindée', async () => {
    const { prisma, state } = fakePrismaForForceEnd(null);

    const rendu = await serviceOver(prisma).forceEndOrphanedCallSession('call-23570', CallEndReason.connectionLost);

    expect(state.session.status).toBe(CallStatus.missed);
    expect(state.session.endReason).toBe(CallEndReason.missed);
    // Et ce que la méthode REND doit dire la même chose que ce qu'elle a écrit :
    // les deux appelants diffusent `call:ended` depuis ce retour.
    expect(rendu?.status).toBe(CallStatus.missed);
    expect(rendu?.endReason).toBe(CallEndReason.missed);
  });

  it('garde la paire d’un refus DÉCLARÉ : `rejected` / `rejected`', async () => {
    const { prisma, state } = fakePrismaForForceEnd(null);

    await serviceOver(prisma).forceEndOrphanedCallSession('call-23570', CallEndReason.rejected);

    expect(state.session.status).toBe(CallStatus.rejected);
    expect(state.session.endReason).toBe(CallEndReason.rejected);
  });

  it('laisse intacte la raison d’un appel DÉCROCHÉ — la loi ne gouverne que le pré-réponse', async () => {
    const { prisma, state } = fakePrismaForForceEnd(new Date(Date.now() - 30_000));

    await serviceOver(prisma).forceEndOrphanedCallSession('call-23570', CallEndReason.connectionLost);

    expect(state.session.status).toBe(CallStatus.ended);
    expect(state.session.endReason).toBe(CallEndReason.connectionLost);
    expect(state.session.duration).toBeGreaterThan(0);
  });

  it('normalise toujours la raison par DÉFAUT en `missed` — comportement d’avant, non régressé', async () => {
    const { prisma, state } = fakePrismaForForceEnd(null);

    await serviceOver(prisma).forceEndOrphanedCallSession('call-23570', CallEndReason.completed);

    expect(state.session.status).toBe(CallStatus.missed);
    expect(state.session.endReason).toBe(CallEndReason.missed);
  });

  /**
   * LA BORNE : toutes les raisons, pas celles auxquelles on a pensé. C'est ce
   * témoin qui attrapera le prochain écrivain, ou la prochaine raison ajoutée à
   * l'énumération.
   */
  it('grave une paire COHÉRENTE pour CHAQUE raison de l’énumération, pré-réponse', async () => {
    for (const raison of Object.values(CallEndReason)) {
      const { prisma, state } = fakePrismaForForceEnd(null);

      await serviceOver(prisma).forceEndOrphanedCallSession('call-23570', raison);

      expect(paireEstCoherente(state.session.status, state.session.endReason!))
        .toBe(true);
    }
  });
});

describe('l’invariant vaut sur les TROIS écrivains, par la loi qu’ils partagent (#23570)', () => {
  /**
   * Les trois écrivains dérivent leur paire de `preAnswerEndOutcome`. Ce témoin
   * interroge la loi DIRECTEMENT sur tout son domaine : si elle peut rendre une
   * combinaison incohérente, alors un écrivain finira par la graver.
   */
  it('aucune entrée de la loi ne produit une paire incohérente', () => {
    const statutDe = (outcome: { isMissed: boolean }, raison: CallEndReason): CallStatus =>
      !outcome.isMissed
        ? CallStatus.ended
        : raison === CallEndReason.rejected
          ? CallStatus.rejected
          : CallStatus.missed;

    for (const wasPreAnswered of [true, false]) {
      for (const effectiveReason of Object.values(CallEndReason)) {
        for (const reporterHoldsLiveRow of [true, false]) {
          for (const reporterIsInitiator of [true, false]) {
            for (const isDirectCall of [true, false]) {
              const outcome = preAnswerEndOutcome({
                wasPreAnswered,
                effectiveReason,
                pickup: { reporterHoldsLiveRow, reporterIsInitiator, isDirectCall }
              });
              const statut = statutDe(outcome, effectiveReason);
              expect(paireEstCoherente(statut, outcome.endReason)).toBe(true);
            }
          }
        }
      }
    }
  });
});
