import type { QueryClient } from '@tanstack/react-query';

import type { UnwellState } from '@meeshy/shared/types/unwell';
import { UNWELL_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/unwell-event-names';

import type { ApiResult } from '@/lib/api/http';
import { HORS_DISQUE_PREFIXE } from '@/lib/api/souverain';
import { decodeUnwellCleared, decodeUnwellDeclared } from '@/lib/api/unwell';
import type { SocketClient } from '@/lib/net/socket';

/**
 * **« JE NE ME SENS PAS BIEN » DE MES SANGS, SUR CET ONGLET** (#18749, SAN-02) — même forme que le sommeil
 * (`sleep-live.ts`, #18740). UNE source : le cache de requêtes, sous {@link UNWELL_STATES_QUERY_KEY}, HORS DISQUE
 * (#16984) : c'est une donnée de santé par nature (art. 9), elle vit en mémoire et le rattrapage la reconstitue.
 *
 * - `unwell:declared` REMPLACE l'état gardé, annonce ou non ; un état ILLISIBLE retire celui qui est tenu (on ne garde
 *   pas un état que le serveur vient de contredire) ;
 * - `unwell:cleared` l'efface, quelle que soit la raison (connue, inconnue ou absente) ;
 * - un état dont `expiresAt` est passé ne s'affiche plus, même sans `cleared` : chaque lecture filtre, chaque écriture
 *   élague ;
 * - à chaque socket accrochée, `GET /relations/unwell` rattrape : il fait foi pour ce qui n'a pas bougé depuis la
 *   demande ; ce qui a reçu un événement APRÈS son départ n'est ni écrasé, ni effacé, ni ressuscité.
 *
 * L'annonce est remise à `announce` (la pastille) : jamais au fil d'une conversation, jamais rangée. Mon propre état
 * ne se range jamais ici : il vit sous {@link UNWELL_MINE_QUERY_KEY}, que seul mon geste écrit.
 */
export const UNWELL_STATES_QUERY_KEY = [HORS_DISQUE_PREFIXE, 'relations', 'unwell'] as const;

/** Mon état déclaré, tel que l'accusé de `POST /me/health/unwell` l'a servi ; hors disque lui aussi. */
export const UNWELL_MINE_QUERY_KEY = [HORS_DISQUE_PREFIXE, 'me', 'unwell'] as const;

export type UnwellStates = Readonly<Record<string, UnwellState>>;

const alive = (state: Pick<UnwellState, 'expiresAt'>, now: number): boolean => Date.parse(state.expiresAt) > now;

const keptOf = (client: QueryClient): UnwellStates => client.getQueryData<UnwellStates>(UNWELL_STATES_QUERY_KEY) ?? {};

const aliveOnly = (states: UnwellStates, now: number): UnwellStates => Object.fromEntries(Object.entries(states).filter(([, state]) => alive(state, now)));

export function unwellStatesOf(client: QueryClient, now: number): UnwellStates {
  return aliveOnly(keptOf(client), now);
}

/** Le même filtre, pour un sélecteur de `useQuery`. */
export const servedUnwellState = (states: UnwellStates | undefined, userId: string | undefined, now: number): UnwellState | null => {
  const state = userId === undefined ? undefined : states?.[userId];
  return state !== undefined && alive(state, now) ? state : null;
};

export function unwellStateOf(client: QueryClient, userId: string, now: number): UnwellState | null {
  return servedUnwellState(keptOf(client), userId, now);
}

const write = (client: QueryClient, next: UnwellStates): void => {
  client.setQueryData<UnwellStates>(UNWELL_STATES_QUERY_KEY, next);
};

export function receiveUnwellState(client: QueryClient, state: UnwellState, now: number): void {
  const others = Object.fromEntries(Object.entries(aliveOnly(keptOf(client), now)).filter(([id]) => id !== state.userId));
  write(client, alive(state, now) ? { ...others, [state.userId]: state } : others);
}

export function clearUnwellState(client: QueryClient, userId: string): void {
  const kept = keptOf(client);
  if (!(userId in kept)) return;
  write(client, Object.fromEntries(Object.entries(kept).filter(([id]) => id !== userId)));
}

/** Le rattrapage : `untouched` dit qui n'a reçu aucun événement depuis le départ de la demande. */
export function reconcileUnwellSnapshot(client: QueryClient, items: readonly UnwellState[], untouched: (userId: string) => boolean, now: number): void {
  const served = new Set(items.map((item) => item.userId));
  Object.keys(keptOf(client))
    .filter((userId) => !served.has(userId) && untouched(userId))
    .forEach((userId) => clearUnwellState(client, userId));
  items.filter((item) => untouched(item.userId)).forEach((item) => receiveUnwellState(client, item, now));
}

/** La personne nommée par une charge, même quand l'état qu'elle porte est illisible. */
const namedIn = (payload: unknown): string | null => {
  const userId = typeof payload === 'object' && payload !== null ? (payload as { readonly userId?: unknown }).userId : undefined;
  return typeof userId === 'string' && userId.trim() !== '' ? userId.trim() : null;
};

export function bindUnwellLive({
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
  readonly snapshot: () => Promise<ApiResult<readonly UnwellState[]>>;
  readonly now?: () => number;
  /** L'annonce servie pour la pastille ; le nom se résout chez l'hôte. */
  readonly announce: (userId: string) => void;
}): () => void {
  let live = true;
  const touched = new Set<string>();
  const notMine = (userId: string): boolean => userId !== viewerId();
  const forget = (userId: string): void => {
    touched.add(userId);
    clearUnwellState(client, userId);
  };
  const onDeclared = (payload: unknown): void => {
    const data = decodeUnwellDeclared(payload);
    if (data === null) {
      const named = namedIn(payload);
      if (named !== null && notMine(named)) forget(named);
      return;
    }
    if (!notMine(data.userId)) return;
    touched.add(data.userId);
    receiveUnwellState(client, data.state, now());
    if (data.announcement !== undefined) announce(data.userId);
  };
  const onCleared = (payload: unknown): void => {
    const data = decodeUnwellCleared(payload);
    if (data === null || !notMine(data.userId)) return;
    forget(data.userId);
  };
  socket.on(UNWELL_SERVER_EVENTS.UNWELL_DECLARED, onDeclared);
  socket.on(UNWELL_SERVER_EVENTS.UNWELL_CLEARED, onCleared);
  snapshot().then(
    (result) => {
      if (!live || !result.ok) return;
      reconcileUnwellSnapshot(client, result.data.filter((item) => notMine(item.userId)), (userId) => !touched.has(userId), now());
    },
    () => undefined,
  );
  return () => {
    live = false;
    socket.off(UNWELL_SERVER_EVENTS.UNWELL_DECLARED, onDeclared);
    socket.off(UNWELL_SERVER_EVENTS.UNWELL_CLEARED, onCleared);
  };
}
