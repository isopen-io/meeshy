import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { decodeAck } from './call-decode';

export type JoinAck = ReturnType<typeof decodeAck>;
export type JoinRefusal = Extract<JoinAck, { readonly ok: false }>;
export type JoinAdmission = Extract<JoinAck, { readonly ok: true }>;

export type JoinFlightDeps = {
  readonly request: (event: string, payload: unknown) => Promise<unknown>;
  readonly settings: (stream: MediaStream) => unknown;
  readonly live: (callId: string) => boolean;
  readonly admitted: (data: JoinAdmission['data']) => void;
  readonly refused: (refusal: JoinRefusal) => void;
};

export type JoinFlights = {
  readonly join: (callId: string, stream: MediaStream) => Promise<JoinAck | null>;
  readonly settle: (ack: JoinAck) => boolean;
  readonly abandon: (event: string) => boolean;
  readonly forget: () => void;
};

type Flight = { readonly callId: string; owed: string | null };

/**
 * LE CYCLE DE VIE D'UNE JOINTURE (#22196) : `call:join` attendu, noté « en vol ». `join` rend `null`
 * quand la jointure a été abandonnée pendant l'attente ; le départ dû part alors UNE fois, après
 * l'accusé, si la passerelle a pu admettre la jointure — jamais avant, où il croiserait la
 * participation qu'elle crée, ni sur une nouvelle jointure du même appel. Plusieurs jointures
 * abandonnées du même appel ne doivent qu'UN départ (#22438) : il attend le dernier de leurs accusés.
 */
export function createJoinFlights(deps: JoinFlightDeps): JoinFlights {
  let current: Flight | null = null;
  const pending = new Set<Flight>();
  const dues = new Map<string, string>();

  const leaveAbandoned = (flight: Flight, ack: JoinAck): void => {
    const { callId } = flight;
    if (flight.owed !== null && (ack.ok || ack.code === 'NO_ACK')) dues.set(callId, flight.owed);
    if ([...pending].some((other) => other.callId === callId)) return;
    const due = dues.get(callId);
    dues.delete(callId);
    if (due !== undefined && !deps.live(callId)) void deps.request(due, { callId });
  };

  const join = async (callId: string, stream: MediaStream): Promise<JoinAck | null> => {
    const flight: Flight = { callId, owed: null };
    current = flight;
    pending.add(flight);
    const ack = decodeAck(await deps.request(CLIENT_EVENTS.CALL_JOIN, { callId, settings: deps.settings(stream) }));
    pending.delete(flight);
    if (current === flight) {
      current = null;
      dues.delete(callId);
      return ack;
    }
    leaveAbandoned(flight, ack);
    return null;
  };

  const settle = (ack: JoinAck): boolean => {
    if (!ack.ok) {
      deps.refused(ack);
      return false;
    }
    deps.admitted(ack.data);
    return true;
  };

  const abandon = (event: string): boolean => {
    if (current === null) return false;
    current.owed = event;
    current = null;
    return true;
  };

  const forget = (): void => {
    current = null;
  };

  return { join, settle, abandon, forget };
}
