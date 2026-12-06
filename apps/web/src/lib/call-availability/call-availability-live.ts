import type { QueryClient } from '@tanstack/react-query';

import type { CallAvailabilityState } from '@meeshy/shared/types/call-availability';
import { CALL_AVAILABILITY_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/call-availability-event-names';

import type { ApiResult } from '@/lib/api/http';
import { decodeCallAvailabilityCleared, decodeCallAvailabilityUpdated } from '@/lib/api/call-availability';
import type { SocketClient } from '@/lib/net/socket';

/**
 * **« DISPO POUR UN APPEL » DE MES AMIS, SUR CET ONGLET** (#18743, TEL-07) — même forme que « je ne me sens pas bien »
 * (`unwell-live.ts`). UNE source : le cache de requêtes, sous {@link CALL_AVAILABILITY_STATES_QUERY_KEY}. Ce n'est pas
 * une donnée de santé : la clé se persiste avec le cache du compte, et l'état tenu s'affiche dès l'ouverture.
 *
 * - `call-availability:updated` REMPLACE l'état gardé, annonce ou non ; un état ILLISIBLE retire celui qui est tenu ;
 * - `call-availability:cleared` l'efface, quelle que soit la raison (connue, inconnue ou absente) ;
 * - l'expiration n'émet rien : un état dont `until` est passé ne s'affiche plus, chaque lecture filtre, chaque écriture
 *   élague ;
 * - à chaque socket accrochée, `GET /relations/call-availability` rattrape : il fait foi pour ce qui n'a pas bougé
 *   depuis la demande ; ce qui a reçu un événement APRÈS son départ n'est ni écrasé, ni effacé, ni ressuscité.
 *
 * L'annonce est remise à `announce` (la pastille) : jamais au fil d'une conversation, jamais rangée. Mon propre état ne
 * se range jamais ici : il vit sous {@link CALL_AVAILABILITY_MINE_QUERY_KEY}, qu'écrivent mon geste et sa relecture.
 */
export const CALL_AVAILABILITY_STATES_QUERY_KEY = ['relations', 'call-availability'] as const;

/** Mon statut, tel que `GET /me/call-availability` ou l'accusé de ma pose l'a servi. */
export const CALL_AVAILABILITY_MINE_QUERY_KEY = ['me', 'call-availability'] as const;

export type CallAvailabilityStates = Readonly<Record<string, CallAvailabilityState>>;

const alive = (state: Pick<CallAvailabilityState, 'until'>, now: number): boolean => Date.parse(state.until) > now;

const keptOf = (client: QueryClient): CallAvailabilityStates => client.getQueryData<CallAvailabilityStates>(CALL_AVAILABILITY_STATES_QUERY_KEY) ?? {};

const aliveOnly = (states: CallAvailabilityStates, now: number): CallAvailabilityStates => Object.fromEntries(Object.entries(states).filter(([, state]) => alive(state, now)));

export function callAvailabilityStatesOf(client: QueryClient, now: number): CallAvailabilityStates {
  return aliveOnly(keptOf(client), now);
}

/** Le même filtre, pour un sélecteur de `useQuery`. */
export const servedCallAvailabilityState = (states: CallAvailabilityStates | undefined, userId: string | undefined, now: number): CallAvailabilityState | null => {
  const state = userId === undefined ? undefined : states?.[userId];
  return state !== undefined && alive(state, now) ? state : null;
};

export function callAvailabilityStateOf(client: QueryClient, userId: string, now: number): CallAvailabilityState | null {
  return servedCallAvailabilityState(keptOf(client), userId, now);
}

const write = (client: QueryClient, next: CallAvailabilityStates): void => {
  client.setQueryData<CallAvailabilityStates>(CALL_AVAILABILITY_STATES_QUERY_KEY, next);
};

export function receiveCallAvailabilityState(client: QueryClient, state: CallAvailabilityState, now: number): void {
  const others = Object.fromEntries(Object.entries(aliveOnly(keptOf(client), now)).filter(([id]) => id !== state.userId));
  write(client, alive(state, now) ? { ...others, [state.userId]: state } : others);
}

export function clearCallAvailabilityState(client: QueryClient, userId: string): void {
  const kept = keptOf(client);
  if (!(userId in kept)) return;
  write(client, Object.fromEntries(Object.entries(kept).filter(([id]) => id !== userId)));
}

/** Le rattrapage : `untouched` dit qui n'a reçu aucun événement depuis le départ de la demande. */
export function reconcileCallAvailabilitySnapshot(client: QueryClient, items: readonly CallAvailabilityState[], untouched: (userId: string) => boolean, now: number): void {
  const served = new Set(items.map((item) => item.userId));
  Object.keys(keptOf(client))
    .filter((userId) => !served.has(userId) && untouched(userId))
    .forEach((userId) => clearCallAvailabilityState(client, userId));
  items.filter((item) => untouched(item.userId)).forEach((item) => receiveCallAvailabilityState(client, item, now));
}

/** La personne nommée par une charge, même quand l'état qu'elle porte est illisible. */
const namedIn = (payload: unknown): string | null => {
  const userId = typeof payload === 'object' && payload !== null ? (payload as { readonly userId?: unknown }).userId : undefined;
  return typeof userId === 'string' && userId.trim() !== '' ? userId.trim() : null;
};

export function bindCallAvailabilityLive({
  socket,
  client,
  viewerId,
  snapshot,
  now = Date.now,
  announce,
}: {
  readonly socket: SocketClient;
  readonly client: QueryClient;
  /** Le compte de cet onglet : son propre état ne se range jamais comme celui d'un autre. */
  readonly viewerId: () => string | null;
  readonly snapshot: () => Promise<ApiResult<readonly CallAvailabilityState[]>>;
  readonly now?: () => number;
  /** L'annonce servie pour la pastille ; le nom se résout chez l'hôte. */
  readonly announce: (userId: string) => void;
}): () => void {
  let live = true;
  const touched = new Set<string>();
  const notMine = (userId: string): boolean => userId !== viewerId();
  const forget = (userId: string): void => {
    touched.add(userId);
    clearCallAvailabilityState(client, userId);
  };
  const onUpdated = (payload: unknown): void => {
    const data = decodeCallAvailabilityUpdated(payload);
    if (data === null) {
      const named = namedIn(payload);
      if (named !== null && notMine(named)) forget(named);
      return;
    }
    if (!notMine(data.userId)) return;
    touched.add(data.userId);
    receiveCallAvailabilityState(client, data.state, now());
    if (data.announcement !== undefined) announce(data.userId);
  };
  const onCleared = (payload: unknown): void => {
    const data = decodeCallAvailabilityCleared(payload);
    if (data === null || !notMine(data.userId)) return;
    forget(data.userId);
  };
  socket.on(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, onUpdated);
  socket.on(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_CLEARED, onCleared);
  snapshot().then(
    (result) => {
      if (!live || !result.ok) return;
      reconcileCallAvailabilitySnapshot(client, result.data.filter((item) => notMine(item.userId)), (userId) => !touched.has(userId), now());
    },
    () => undefined,
  );
  return () => {
    live = false;
    socket.off(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_UPDATED, onUpdated);
    socket.off(CALL_AVAILABILITY_SERVER_EVENTS.CALL_AVAILABILITY_CLEARED, onCleared);
  };
}
