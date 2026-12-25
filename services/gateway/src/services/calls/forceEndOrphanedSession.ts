import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { CallEndReason, CallStatus } from '@meeshy/shared/prisma/client';
import { ACTIVE_STATUSES, TERMINAL_STATUSES } from './callStatuses';
import { callStateConflict, isTransientWriteConflict } from './endCallRetry';
import { preAnswerEndOutcome } from './preAnswerPickup';

/**
 * LA FIN FORCÉE d'un appel qu'aucun `endCall`/`leaveCall` ne peut terminer :
 * la ligne de l'émetteur ne se résout plus, ou l'écriture autoritative a
 * échoué après que la salle a entendu `call:ended`.
 *
 * Même protocole terminal que ses voisins : l'écriture ne vise qu'un appel
 * encore ouvert (`ACTIVE_STATUSES`) et avance `version`. Un autre rédacteur
 * terminal a gagné ⇒ `null`, rien n'est réécrit.
 *
 * Un conflit d'écriture (P2034) ne dit PAS qu'un autre rédacteur terminal a
 * gagné : un battement sur une ligne `CallParticipant` suffit à le lever. On
 * relit donc, et l'on retente tant que l'appel est ouvert. Le verdict se
 * recalcule à chaque essai : un appel décroché entre-temps n'est plus manqué.
 */

export type ForcedCallEnd = {
  readonly duration: number;
  readonly conversationId: string;
  readonly status: CallStatus;
  readonly endReason: CallEndReason;
};

type ForceEndInput = { readonly callId: string; readonly endReason: CallEndReason };
type OpenSession = { readonly conversationId: string; readonly answeredAt: Date | null };

const MAX_ATTEMPTS = 8;
const RETRY_DELAY_MS = 25;

const NEVER_ANSWERED = { OR: [{ answeredAt: null }, { answeredAt: { isSet: false } }] } as const satisfies Prisma.CallSessionWhereInput;
const STILL_IN_CALL = { OR: [{ leftAt: null }, { leftAt: { isSet: false } }] } as const satisfies Prisma.CallParticipantWhereInput;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Jamais décroché ⇒ « manqué », et la paire statut/raison ne se scinde pas
 * (#23570). Aucun émetteur à interroger ici : la session est orpheline, donc
 * aucune ligne ne prouve un décroché. La durée est le temps de PAROLE, ancré
 * sur `answeredAt`.
 */
function forcedEndOf(session: OpenSession, endReason: CallEndReason, now: Date): ForcedCallEnd {
  const { conversationId, answeredAt } = session;
  const outcome = preAnswerEndOutcome({
    wasPreAnswered: !answeredAt,
    effectiveReason: endReason,
    pickup: { reporterHoldsLiveRow: false, reporterIsInitiator: false, isDirectCall: false }
  });
  const missedStatus = endReason === CallEndReason.rejected ? CallStatus.rejected : CallStatus.missed;
  return {
    conversationId,
    status: outcome.isMissed ? missedStatus : CallStatus.ended,
    endReason: outcome.endReason,
    duration: answeredAt ? Math.max(0, Math.floor((now.getTime() - answeredAt.getTime()) / 1000)) : 0
  };
}

const SESSION_MOVED = Symbol('sessionMoved');

/**
 * `false` : rien n'est écrit — l'appel n'est plus ouvert, il a été décroché
 * depuis la lecture, ou la base a annulé la transaction.
 *
 * Les lignes d'abord, comme `endCall` : ce sont elles que les battements
 * réécrivent, et la transaction ne reste ainsi exposée à eux que le temps de
 * les prendre.
 */
const writeForcedEnd = (prisma: PrismaClient, callId: string, session: OpenSession, forced: ForcedCallEnd, now: Date): Promise<boolean> =>
  prisma.$transaction(async (tx) => {
    await tx.callParticipant.updateMany({ where: { callSessionId: callId, ...STILL_IN_CALL }, data: { leftAt: now } });
    const updated = await tx.callSession.updateMany({
      where: { id: callId, status: { in: ACTIVE_STATUSES }, ...(session.answeredAt ? {} : NEVER_ANSWERED) },
      data: { status: forced.status, endedAt: now, duration: forced.duration, endReason: forced.endReason, version: { increment: 1 } }
    });
    if (updated.count === 0) throw SESSION_MOVED;
  }).then(
    () => true,
    (error: unknown) => {
      if (error === SESSION_MOVED || isTransientWriteConflict(error)) return false;
      throw error;
    }
  );

export async function forceEndOrphanedSession(prisma: PrismaClient, { callId, endReason }: ForceEndInput): Promise<ForcedCallEnd | null> {
  const attempt = async (index: number): Promise<ForcedCallEnd | null> => {
    const session = await prisma.callSession.findUnique({
      where: { id: callId },
      select: { conversationId: true, answeredAt: true, status: true }
    });
    if (!session || TERMINAL_STATUSES.includes(session.status)) return null;
    if (index >= MAX_ATTEMPTS) throw callStateConflict();

    const now = new Date();
    const forced = forcedEndOf(session, endReason, now);
    if (await writeForcedEnd(prisma, callId, session, forced, now)) return forced;
    await pause(RETRY_DELAY_MS);
    return attempt(index + 1);
  };
  return attempt(0);
}
