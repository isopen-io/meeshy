import type { QueryClient } from '@tanstack/react-query';

import type { ActivityState } from '@meeshy/shared/types/activity';
import { ACTIVITY_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/activity-event-names';

import type { ApiResult } from '@/lib/api/http';
import { HORS_DISQUE_PREFIXE } from '@/lib/api/souverain';
import { decodeStepsCleared, decodeStepsUpdated } from '@/lib/api/steps';
import type { SocketClient } from '@/lib/net/socket';

/**
 * **LES PAS DU JOUR DE MES SANGS, SUR CET ONGLET** (#18750, SAN-04) — même forme que « je ne me sens pas bien »
 * (`unwell-live.ts`), SANS annonce : ni pastille, ni notification. UNE source : le cache de requêtes, sous
 * {@link STEPS_STATES_QUERY_KEY}, HORS DISQUE (#16984) : des pas servis chaque jour aux mêmes lecteurs sont une donnée
 * de santé par inférence (art. 9), ils vivent en mémoire et le rattrapage les reconstitue.
 *
 * - `activity:updated` REMPLACE l'état gardé ; un état ILLISIBLE retire celui qui est tenu ;
 * - `activity:cleared` l'efface ;
 * - un état dont `expiresAt` est passé ne s'affiche plus, même sans `cleared` : chaque lecture filtre, chaque écriture
 *   élague ;
 * - à chaque socket accrochée, `GET /relations/activity` rattrape : il fait foi pour ce qui n'a pas bougé depuis la
 *   demande ; ce qui a reçu un événement APRÈS son départ n'est ni écrasé, ni effacé, ni ressuscité.
 *
 * Mon propre état ne se range jamais ici : ce client ne compte pas mes pas, il ne les affiche pas comme ceux d'un autre.
 */
export const STEPS_STATES_QUERY_KEY = [HORS_DISQUE_PREFIXE, 'relations', 'activity'] as const;

export type StepsStates = Readonly<Record<string, ActivityState>>;

const alive = (state: Pick<ActivityState, 'expiresAt'>, now: number): boolean => Date.parse(state.expiresAt) > now;

const keptOf = (client: QueryClient): StepsStates => client.getQueryData<StepsStates>(STEPS_STATES_QUERY_KEY) ?? {};

const aliveOnly = (states: StepsStates, now: number): StepsStates => Object.fromEntries(Object.entries(states).filter(([, state]) => alive(state, now)));

export function stepsStatesOf(client: QueryClient, now: number): StepsStates {
  return aliveOnly(keptOf(client), now);
}

/** Le même filtre, pour un sélecteur de `useQuery`. */
export const servedStepsState = (states: StepsStates | undefined, userId: string | undefined, now: number): ActivityState | null => {
  const state = userId === undefined ? undefined : states?.[userId];
  return state !== undefined && alive(state, now) ? state : null;
};

export function stepsStateOf(client: QueryClient, userId: string, now: number): ActivityState | null {
  return servedStepsState(keptOf(client), userId, now);
}

const write = (client: QueryClient, next: StepsStates): void => {
  client.setQueryData<StepsStates>(STEPS_STATES_QUERY_KEY, next);
};

export function receiveStepsState(client: QueryClient, state: ActivityState, now: number): void {
  const others = Object.fromEntries(Object.entries(aliveOnly(keptOf(client), now)).filter(([id]) => id !== state.userId));
  write(client, alive(state, now) ? { ...others, [state.userId]: state } : others);
}

export function clearStepsState(client: QueryClient, userId: string): void {
  const kept = keptOf(client);
  if (!(userId in kept)) return;
  write(client, Object.fromEntries(Object.entries(kept).filter(([id]) => id !== userId)));
}

/** Le rattrapage : `untouched` dit qui n'a reçu aucun événement depuis le départ de la demande. */
export function reconcileStepsSnapshot(client: QueryClient, items: readonly ActivityState[], untouched: (userId: string) => boolean, now: number): void {
  const served = new Set(items.map((item) => item.userId));
  Object.keys(keptOf(client))
    .filter((userId) => !served.has(userId) && untouched(userId))
    .forEach((userId) => clearStepsState(client, userId));
  items.filter((item) => untouched(item.userId)).forEach((item) => receiveStepsState(client, item, now));
}

/** La personne nommée par une charge, même quand l'état qu'elle porte est illisible. */
const namedIn = (payload: unknown): string | null => {
  const userId = typeof payload === 'object' && payload !== null ? (payload as { readonly userId?: unknown }).userId : undefined;
  return typeof userId === 'string' && userId.trim() !== '' ? userId.trim() : null;
};

export function bindStepsLive({
  socket,
  client,
  viewerId,
  snapshot,
  now = Date.now,
}: {
  readonly socket: SocketClient;
  readonly client: QueryClient;
  /** Le compte de cet onglet : son propre état ne se range jamais comme celui d'un autre. */
  readonly viewerId: () => string | null;
  readonly snapshot: () => Promise<ApiResult<readonly ActivityState[]>>;
  readonly now?: () => number;
}): () => void {
  let live = true;
  const touched = new Set<string>();
  const notMine = (userId: string): boolean => userId !== viewerId();
  const forget = (userId: string): void => {
    touched.add(userId);
    clearStepsState(client, userId);
  };
  const onUpdated = (payload: unknown): void => {
    const data = decodeStepsUpdated(payload);
    if (data === null) {
      const named = namedIn(payload);
      if (named !== null && notMine(named)) forget(named);
      return;
    }
    if (!notMine(data.userId)) return;
    touched.add(data.userId);
    receiveStepsState(client, data.state, now());
  };
  const onCleared = (payload: unknown): void => {
    const data = decodeStepsCleared(payload);
    if (data === null || !notMine(data.userId)) return;
    forget(data.userId);
  };
  socket.on(ACTIVITY_SERVER_EVENTS.ACTIVITY_UPDATED, onUpdated);
  socket.on(ACTIVITY_SERVER_EVENTS.ACTIVITY_CLEARED, onCleared);
  snapshot().then(
    (result) => {
      if (!live || !result.ok) return;
      reconcileStepsSnapshot(client, result.data.filter((item) => notMine(item.userId)), (userId) => !touched.has(userId), now());
    },
    () => undefined,
  );
  return () => {
    live = false;
    socket.off(ACTIVITY_SERVER_EVENTS.ACTIVITY_UPDATED, onUpdated);
    socket.off(ACTIVITY_SERVER_EVENTS.ACTIVITY_CLEARED, onCleared);
  };
}
