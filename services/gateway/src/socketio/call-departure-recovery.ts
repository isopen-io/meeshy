/**
 * LA REPRISE D'UN DÉPART QUI A ÉCHOUÉ (#26465).
 *
 * `call:leave`, `call:force-leave` et `call:end` rattrapent une erreur
 * passagère pour ne laisser personne dans un appel fantôme jusqu'au
 * ramasse-miettes. La reprise fait ce que le geste aurait fait, jamais plus :
 * elle relit l'appel et regarde qui a parlé.
 *
 *  - à deux, le départ de l'un termine l'appel ;
 *  - en groupe, la personne part seule, les autres continuent ;
 *  - qui n'a pas de ligne vivante dans cet appel n'y change rien. Une seule
 *    exception, la même que pour `call:end` : l'appelé d'un appel à deux qui
 *    refuse avant d'avoir rejoint.
 */
import { isDuoCall } from '../services/calls/answeredCallRoster';
import { TERMINAL_STATUSES } from '../services/calls/callStatuses';
import type { CallService } from '../services/CallService';
import { logger } from '../utils/logger';

type RecoveredSession = Awaited<ReturnType<CallService['getCallSession']>>;
export type DepartedLine = RecoveredSession['participants'][number];

export type DepartureRecoveryDeps = {
  readonly callService: Pick<CallService, 'getCallSession'>;
  /** Le droit de refuser avant d'avoir rejoint, jugé par la loi de `call:end`. Absent : ce geste ne refuse rien. */
  readonly mayDeclineBeforeJoining?: () => Promise<boolean>;
  readonly endForBoth: () => Promise<void>;
  readonly leaveAlone: (session: RecoveredSession, line: DepartedLine) => Promise<void>;
};

/** Ne rejette jamais : si la relecture échoue aussi, le ramasse-miettes tranche. */
export async function recoverFailedDeparture(
  deps: DepartureRecoveryDeps,
  { callId, userId }: { readonly callId: string; readonly userId: string }
): Promise<void> {
  try {
    const session = await deps.callService.getCallSession(callId);
    if (TERMINAL_STATUSES.includes(session.status)) return;

    const line = session.participants.find((p) => (p.participant?.userId ?? p.participantId) === userId && !p.leftAt);
    if (!isDuoCall({ conversation: session.conversation ?? null, invitedUserIds: session.invitedUserIds ?? null })) {
      if (line) await deps.leaveAlone(session, line);
      return;
    }
    if (line || (await deps.mayDeclineBeforeJoining?.())) await deps.endForBoth();
  } catch (error) {
    logger.error('❌ Départ non repris — le ramasse-miettes tranchera', { callId, userId, error });
  }
}
