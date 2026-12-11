import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

export type JoinAckOutcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

export type JoinSettlement = { readonly kind: 'current' | 'abandoned'; readonly depart: string | null };

type Flight = { readonly ticket: number; readonly callId: string; readonly abandoned: boolean };

type Due = { readonly callId: string; readonly owed: string; readonly admitted: boolean; readonly rejoined: boolean };

export type JoinFlights = {
  readonly begin: (callId: string) => number;
  readonly abandon: (event: string) => boolean;
  readonly clear: () => void;
  readonly settle: (ticket: number, ack: JoinAckOutcome, liveCallId: string | null) => JoinSettlement;
};

const lost = (ack: JoinAckOutcome): boolean => !ack.ok && ack.code === 'NO_ACK';
const admitted = (ack: JoinAckOutcome): boolean => ack.ok || lost(ack);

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

  const clear = (): void => {
    current = null;
  };

  const record = (flight: Flight, isCurrent: boolean, ack: JoinAckOutcome): Due | null => {
    const due = dueOf(flight.callId);
    if (isCurrent && lost(ack)) return { callId: flight.callId, owed: due?.owed ?? CLIENT_EVENTS.CALL_END, admitted: true, rejoined: false };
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

  return { begin, abandon, clear, settle };
};
