export type JoinAckOutcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

export type JoinSettlement = { readonly kind: 'current' | 'abandoned'; readonly depart: string | null };

type Flight = { readonly ticket: number; readonly callId: string; readonly abandoned: boolean };

type Due = { readonly callId: string; readonly owed: string; readonly admitted: boolean; readonly rejoined: boolean };

export type JoinFlights = {
  readonly begin: (callId: string) => number;
  readonly abandon: (event: string) => boolean;
  readonly forget: () => void;
  readonly settle: (ticket: number, ack: JoinAckOutcome, liveCallId: string | null) => JoinSettlement;
};

/**
 * **LES SEULS REFUS QUI PROUVENT QU'IL N'Y A PLUS RIEN À QUITTER** (#23429).
 *
 * La passerelle met un code à TOUTE exception de `call:join`
 * (`parseCallHandlerError`, `services/gateway/src/socketio/utils/call-error-parsing.ts`) :
 * `RATE_LIMIT_EXCEEDED`, `INTERNAL`, `VALIDATION_ERROR`, et « Participant not found
 * after joining » — ce dernier levé APRÈS que `joinCall` a créé la participation. Un
 * code n'est donc pas une preuve d'absence : seuls ces trois-là disent que l'appel
 * n'existe plus ou n'est plus actif.
 *
 * D'où le SENS de `admitted` : on renonce au départ dû sur PREUVE, jamais sur la seule
 * présence d'un échec. Un départ de trop ne retire que soi d'un appel qu'on a quitté ;
 * un départ qui manque laisse un fantôme jusqu'au balayage des battements (~120 s), et
 * l'appelant sonne jusqu'au délai.
 */
const REFUS_QUI_PROUVE_LA_FIN: ReadonlySet<string> = new Set(['CALL_ENDED', 'CALL_NOT_FOUND', 'CALL_NOT_ACTIVE']);

const admitted = (ack: JoinAckOutcome): boolean => ack.ok || !REFUS_QUI_PROUVE_LA_FIN.has(ack.code);

export const createJoinFlights = (): JoinFlights => {
  let next = 0;
  let current: Flight | null = null;
  let pending: ReadonlyArray<Flight> = [];
  let dues: ReadonlyArray<Due> = [];

  const dueOf = (callId: string): Due | null => dues.find((due) => due.callId === callId) ?? null;
  const withDue = (due: Due): void => {
    dues = [...dues.filter((other) => other.callId !== due.callId), due];
  };

  const begin = (callId: string): number => {
    next += 1;
    current = { ticket: next, callId, abandoned: false };
    pending = [...pending, current];
    return next;
  };

  const abandon = (event: string): boolean => {
    if (current === null) return false;
    const flight: Flight = { ...current, abandoned: true };
    pending = pending.map((candidate) => (candidate.ticket === flight.ticket ? flight : candidate));
    withDue({ callId: flight.callId, owed: event, admitted: dueOf(flight.callId)?.admitted ?? false, rejoined: false });
    current = null;
    return true;
  };

  /**
   * **OUBLIER LA JOINTURE EN VOL SANS LUI DEVOIR DE DÉPART** — pour la seule fin dont la
   * passerelle a PROUVÉ qu'elle a déjà fermé la participation (`call:ended`,
   * `call:force-leave`), et pour la remise à zéro du moteur. Toute autre fin passe par
   * `abandon`, qui garde la dette : c'est le défaut de #23443, où `finish` oubliait
   * INCONDITIONNELLEMENT.
   */
  const forget = (): void => {
    current = null;
  };

  const record = (flight: Flight, isCurrent: boolean, ack: JoinAckOutcome): Due | null => {
    const due = dueOf(flight.callId);
    if (due === null) return null;
    return { ...due, admitted: due.admitted || (flight.abandoned && admitted(ack)), rejoined: due.rejoined || (isCurrent && ack.ok) };
  };

  const settle = (ticket: number, ack: JoinAckOutcome, liveCallId: string | null): JoinSettlement => {
    const isCurrent = current?.ticket === ticket;
    const kind = isCurrent ? 'current' : 'abandoned';
    if (isCurrent) current = null;
    const flight = pending.find((candidate) => candidate.ticket === ticket) ?? null;
    pending = pending.filter((candidate) => candidate.ticket !== ticket);
    const due = flight === null ? null : record(flight, isCurrent, ack);
    if (due === null) return { kind, depart: null };
    if (pending.some((candidate) => candidate.callId === due.callId)) {
      withDue(due);
      return { kind, depart: null };
    }
    dues = dues.filter((other) => other.callId !== due.callId);
    const rejoined = due.rejoined || (!isCurrent && liveCallId === due.callId);
    return { kind, depart: due.admitted && !rejoined ? due.owed : null };
  };

  return { begin, abandon, forget, settle };
};
