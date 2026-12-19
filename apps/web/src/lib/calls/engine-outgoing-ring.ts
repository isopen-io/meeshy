import { meshPhase, type ActiveCall } from './call-store';
import type { CallEngineDeps } from './engine';
import type { Session } from './engine-session';

/**
 * **LA SONNERIE SORTANTE, DANS LE MOTEUR** (#24240) — sortie de `engine.ts`
 * pour le garder sous son budget de lignes. Iso iOS : `CallRingTimeouts`
 * (45 s sans réponse, armé pendant `.offering`) et `CallView.sdpOfferSlow`
 * (six secondes sans que l'autre appareil se manifeste, « Appel… » devient
 * « En attente du correspondant… »).
 *
 * L'appelé rejoint la salle dès SA sonnerie (#24457) : `participant-joined`
 * dit « ça sonne », jamais « il a décroché ». Seule une description SDP du
 * pair fait passer l'appelant de la sonnerie à « Connexion… »
 * (`handleRemoteAnswer`, iOS).
 */

export const OUTGOING_RING_TIMEOUT_MS = 45_000;
export const OUTGOING_WAIT_LONG_MS = 6_000;

export type OutgoingRingDeps = {
  readonly deps: Pick<CallEngineDeps, 'schedule'>;
  readonly session: () => Session;
  readonly read: () => ActiveCall | null;
  readonly update: (fn: (call: ActiveCall) => ActiveCall) => void;
  /** Personne n'a décroché dans les 45 s : l'appel finit en manqué. */
  readonly unanswered: () => void;
};

/** À l'accusé de `call:initiate` : le seuil des six secondes et le plafond des 45. */
export function armOutgoingRing(ctx: OutgoingRingDeps, callId: string): void {
  const session = ctx.session();
  session.waitTimer = ctx.deps.schedule(() => {
    ctx.session().waitTimer = null;
    ctx.update((call) => (call.callId === callId && call.phase.kind === 'outgoing' ? { ...call, waitedLong: true } : call));
  }, OUTGOING_WAIT_LONG_MS);
  session.ringTimer = ctx.deps.schedule(() => {
    ctx.session().ringTimer = null;
    const call = ctx.read();
    if (call?.callId === callId && (call.phase.kind === 'outgoing' || call.phase.kind === 'connecting') && meshPhase(call.members) !== 'connected') ctx.unanswered();
  }, OUTGOING_RING_TIMEOUT_MS);
}

/** Le maillage négocie ET un pair a répondu : la sonnerie sortante cède à « Connexion… ». */
export const outgoingAnswered = (session: Session, call: ActiveCall): boolean => call.phase.kind === 'outgoing' && session.answeredBy.size > 0;
