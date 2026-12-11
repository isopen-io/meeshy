export type JoinAckOutcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

export type JoinSettlement = { readonly kind: 'current' } | { readonly kind: 'abandoned'; readonly depart: string | null };

type Flight = { readonly ticket: number; readonly callId: string; readonly owed: string | null };

export type JoinFlights = {
  readonly begin: (callId: string) => number;
  readonly abandon: (event: string) => boolean;
  readonly clear: () => void;
  readonly settle: (ticket: number, ack: JoinAckOutcome, liveCallId: string | null) => JoinSettlement;
};

const admitted = (ack: JoinAckOutcome): boolean => ack.ok || ack.code === 'NO_ACK';

export const createJoinFlights = (): JoinFlights => {
  let next = 0;
  let current: Flight | null = null;
  let abandoned: ReadonlyArray<Flight> = [];

  const begin = (callId: string): number => {
    next += 1;
    abandoned = abandoned.map((flight) => (flight.callId === callId ? { ...flight, owed: null } : flight));
    current = { ticket: next, callId, owed: null };
    return next;
  };

  const abandon = (event: string): boolean => {
    if (current === null) return false;
    abandoned = [...abandoned, { ...current, owed: event }];
    current = null;
    return true;
  };

  const clear = (): void => {
    current = null;
  };

  const settle = (ticket: number, ack: JoinAckOutcome, liveCallId: string | null): JoinSettlement => {
    if (current?.ticket === ticket) {
      current = null;
      return { kind: 'current' };
    }
    const flight = abandoned.find((candidate) => candidate.ticket === ticket) ?? null;
    abandoned = abandoned.filter((candidate) => candidate.ticket !== ticket);
    if (flight === null || flight.owed === null) return { kind: 'abandoned', depart: null };
    const rejoined = current?.callId === flight.callId || liveCallId === flight.callId;
    return { kind: 'abandoned', depart: !rejoined && admitted(ack) ? flight.owed : null };
  };

  return { begin, abandon, clear, settle };
};
