import type { QueryClient } from '@tanstack/react-query';

import type { SleepAnnouncement, SleepState } from '@meeshy/shared/types/sleep';
import { SLEEP_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/sleep-event-names';

import type { ApiResult } from '@/lib/api/http';
import { decodeSleepCleared, decodeSleepUpdated } from '@/lib/api/sleep';
import { HORS_DISQUE_PREFIXE } from '@/lib/api/souverain';
import type { SocketClient } from '@/lib/net/socket';

/**
 * **LE SOMMEIL DE MES PROCHES, SUR CET ONGLET** (#18740, TEL-04) — même forme qu'« en appel » (`phone-call-live.ts`,
 * #18753), à une différence près : la clé est HORS DISQUE (#16984), comme la chute et l'inactivité. Le rythme du
 * sommeil peut révéler une donnée de santé (art. 9 par inférence) : il ne se range jamais sur le disque du navigateur,
 * il se reconstitue à chaque session par le rattrapage.
 *
 * - `sleep:updated` REMPLACE l'état gardé, annonce ou non (une mise à jour silencieuse : rattrapage, accès gagné) ;
 * - `sleep:cleared` l'efface (l'état ne m'est plus servi, ou la personne a retiré son accord) ;
 * - un état dont `expiresAt` est passé ne s'affiche plus, même sans `cleared` : chaque lecture filtre, chaque écriture
 *   élague ;
 * - à chaque socket accrochée, `GET /relations/sleep` rattrape : il fait foi pour ce qui n'a pas bougé depuis la
 *   demande ; ce qui a reçu un événement APRÈS le départ de la demande n'est ni écrasé, ni effacé, ni ressuscité.
 *
 * L'annonce du réveil est remise à `announce` (la pastille) : jamais au fil d'une conversation, jamais rangée, jamais
 * une notification. Mon propre état ne se range jamais ici.
 */
export const SLEEP_STATES_QUERY_KEY = [HORS_DISQUE_PREFIXE, 'relations', 'sleep'] as const;

export type SleepStates = Readonly<Record<string, SleepState>>;

const alive = (state: SleepState, now: number): boolean => Date.parse(state.expiresAt) > now;

const keptOf = (client: QueryClient): SleepStates => client.getQueryData<SleepStates>(SLEEP_STATES_QUERY_KEY) ?? {};

const aliveOnly = (states: SleepStates, now: number): SleepStates => Object.fromEntries(Object.entries(states).filter(([, state]) => alive(state, now)));

export function sleepStatesOf(client: QueryClient, now: number): SleepStates {
  return aliveOnly(keptOf(client), now);
}

/** Le même filtre, pour un sélecteur de `useQuery`. */
export const servedSleepState = (states: SleepStates | undefined, userId: string | undefined, now: number): SleepState | null => {
  const state = userId === undefined ? undefined : states?.[userId];
  return state !== undefined && alive(state, now) ? state : null;
};

export function sleepStateOf(client: QueryClient, userId: string, now: number): SleepState | null {
  return servedSleepState(keptOf(client), userId, now);
}

const write = (client: QueryClient, next: SleepStates): void => {
  client.setQueryData<SleepStates>(SLEEP_STATES_QUERY_KEY, next);
};

export function receiveSleepState(client: QueryClient, state: SleepState, now: number): void {
  const others = Object.fromEntries(Object.entries(aliveOnly(keptOf(client), now)).filter(([id]) => id !== state.userId));
  write(client, alive(state, now) ? { ...others, [state.userId]: state } : others);
}

export function clearSleepState(client: QueryClient, userId: string): void {
  const kept = keptOf(client);
  if (!(userId in kept)) return;
  write(client, Object.fromEntries(Object.entries(kept).filter(([id]) => id !== userId)));
}

/** Le rattrapage : `untouched` dit qui n'a reçu aucun événement depuis le départ de la demande. */
export function reconcileSleepSnapshot(client: QueryClient, items: readonly SleepState[], untouched: (userId: string) => boolean, now: number): void {
  const served = new Set(items.map((item) => item.userId));
  Object.keys(keptOf(client))
    .filter((userId) => !served.has(userId) && untouched(userId))
    .forEach((userId) => clearSleepState(client, userId));
  items.filter((item) => untouched(item.userId)).forEach((item) => receiveSleepState(client, item, now));
}

export function bindSleepLive({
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
  readonly snapshot: () => Promise<ApiResult<readonly SleepState[]>>;
  readonly now?: () => number;
  /** L'annonce servie pour la pastille, avec l'état qui l'accompagne ; le nom se résout chez l'hôte. */
  readonly announce: (userId: string, announcement: SleepAnnouncement, state: SleepState) => void;
}): () => void {
  let live = true;
  const touched = new Set<string>();
  const notMine = (userId: string): boolean => userId !== viewerId();
  const onUpdated = (payload: unknown): void => {
    const data = decodeSleepUpdated(payload);
    if (data === null || !notMine(data.userId)) return;
    touched.add(data.userId);
    receiveSleepState(client, data.state, now());
    if (data.announcement !== undefined) announce(data.userId, data.announcement, data.state);
  };
  const onCleared = (payload: unknown): void => {
    const data = decodeSleepCleared(payload);
    if (data === null || !notMine(data.userId)) return;
    touched.add(data.userId);
    clearSleepState(client, data.userId);
  };
  socket.on(SLEEP_SERVER_EVENTS.SLEEP_UPDATED, onUpdated);
  socket.on(SLEEP_SERVER_EVENTS.SLEEP_CLEARED, onCleared);
  snapshot().then(
    (result) => {
      if (!live || !result.ok) return;
      reconcileSleepSnapshot(client, result.data.filter((item) => notMine(item.userId)), (userId) => !touched.has(userId), now());
    },
    () => undefined,
  );
  return () => {
    live = false;
    socket.off(SLEEP_SERVER_EVENTS.SLEEP_UPDATED, onUpdated);
    socket.off(SLEEP_SERVER_EVENTS.SLEEP_CLEARED, onCleared);
  };
}
