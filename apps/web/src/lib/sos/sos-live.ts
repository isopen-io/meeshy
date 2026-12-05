import type { QueryClient } from '@tanstack/react-query';

import type { SosAckKind, SosState } from '@meeshy/shared/types/sos';
import { SOS_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/sos-event-names';

import type { ApiResult } from '@/lib/api/http';
import { HORS_DISQUE_PREFIXE } from '@/lib/api/souverain';
import { decodeSosEnded, decodeSosStarted } from '@/lib/api/sos';
import type { SocketClient } from '@/lib/net/socket';

/**
 * **LE SOS DE MES SANGS, SUR CET ONGLET** (#14148, SEC-01 ; accusé #21115, VIE-02) — même forme que la chute détectée
 * (`fall-live.ts`, #18748).
 *
 * UNE source : le cache de requêtes, sous {@link SOS_STATES_QUERY_KEY}, HORS DISQUE (#16984) : l'état porte la
 * POSITION que la personne a donnée, il vit en mémoire seulement et le rattrapage de la connexion le reconstitue. Un
 * état dont `expiresAt` est passé ne s'affiche plus : chaque lecture filtre, chaque écriture élague.
 *
 * - `sos:started` et `sos:updated` REMPLACENT l'état gardé d'une personne ; un SOS plus ANCIEN que celui gardé
 *   n'écrase rien ;
 * - `sos:ended` l'efface (la personne a terminé, le SOS a expiré, ou il ne m'est plus servi) ;
 * - à chaque socket accrochée, `GET /relations/sos` rattrape, avec la même garde de course que la chute ;
 * - l'accusé est OPTIMISTE ({@link ackSosOptimistically}) : il compte au geste, et revient en arrière sur un refus
 *   sans écraser ce que le serveur a servi entre-temps.
 *
 * L'annonce est remise à `announce` (la pastille) : « a lancé un SOS » à `sos:started`, « a terminé son SOS » à la
 * clôture `ended` — jamais au fil d'une conversation, jamais rangée. Mon propre SOS ne s'affiche jamais ici.
 */
export const SOS_STATES_QUERY_KEY = [HORS_DISQUE_PREFIXE, 'relations', 'sos'] as const;

export type SosPillKind = 'started' | 'ended';

export type SosEntry = SosState & { readonly receivedAt: number };

export type SosStates = Readonly<Record<string, SosEntry>>;

const alive = (state: SosState, now: number): boolean => Date.parse(state.expiresAt) > now;

const keptOf = (client: QueryClient): SosStates => client.getQueryData<SosStates>(SOS_STATES_QUERY_KEY) ?? {};

const aliveOnly = (states: SosStates, now: number): SosStates => Object.fromEntries(Object.entries(states).filter(([, entry]) => alive(entry, now)));

export function sosStatesOf(client: QueryClient, now: number): SosStates {
  return aliveOnly(keptOf(client), now);
}

export function sosStateOf(client: QueryClient, userId: string, now: number): SosEntry | null {
  const entry = keptOf(client)[userId];
  return entry !== undefined && alive(entry, now) ? entry : null;
}

/** Les SOS servis et vivants, le plus récent d'abord — pour un sélecteur de `useQuery`. */
export const servedSosEntries = (states: SosStates | undefined, now: number): readonly SosEntry[] =>
  Object.values(aliveOnly(states ?? {}, now)).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));

const write = (client: QueryClient, next: SosStates): void => {
  client.setQueryData<SosStates>(SOS_STATES_QUERY_KEY, next);
};

const withoutUser = (states: SosStates, userId: string): SosStates => Object.fromEntries(Object.entries(states).filter(([id]) => id !== userId));

export function receiveSosState(client: QueryClient, state: SosState, now: number): void {
  const kept = aliveOnly(keptOf(client), now);
  const previous = kept[state.userId];
  if (previous !== undefined && Date.parse(state.startedAt) < Date.parse(previous.startedAt)) return;
  const others = withoutUser(kept, state.userId);
  write(client, alive(state, now) ? { ...others, [state.userId]: { ...state, receivedAt: now } } : others);
}

export function clearSosState(client: QueryClient, userId: string): void {
  const kept = keptOf(client);
  if (!(userId in kept)) return;
  write(client, withoutUser(kept, userId));
}

const ACK_RANK: Readonly<Record<SosAckKind, number>> = { seen: 0, coming: 1 };

const acknowledged = (entry: SosEntry, kind: SosAckKind): SosEntry => ({
  ...entry,
  myAck: kind,
  seenCount: entry.myAck === null ? entry.seenCount + 1 : entry.seenCount,
  comingCount: kind === 'coming' ? entry.comingCount + 1 : entry.comingCount,
});

/**
 * L'accusé au geste : « J'arrive » l'emporte sur « Je l'ai vu », un accusé égal ou plus faible ne change rien (même
 * règle que la passerelle, `sosAckStep`). Rend de quoi revenir en arrière, ou nul s'il n'y avait rien à poser. Le
 * retour n'agit que si l'état est encore celui posé au geste : ce que le serveur a servi depuis fait foi.
 */
export function ackSosOptimistically(client: QueryClient, userId: string, kind: SosAckKind, now: number): (() => void) | null {
  const before = sosStateOf(client, userId, now);
  if (before === null || (before.myAck !== null && ACK_RANK[before.myAck] >= ACK_RANK[kind])) return null;
  write(client, { ...keptOf(client), [userId]: acknowledged(before, kind) });
  const posed = keptOf(client)[userId];
  return () => {
    const kept = keptOf(client);
    if (kept[userId] !== posed) return;
    write(client, { ...kept, [userId]: before });
  };
}

/**
 * Le rattrapage : `mark` est l'horloge du DÉPART de la demande ; ce qui est arrivé depuis n'est pas effacé.
 * `movedSince` nomme les personnes qu'un événement a TOUCHÉES depuis ce départ : la réponse, partie avant, ne les
 * connaît pas à jour — elle ne ressuscite donc pas un SOS terminé en vol, ni ne remplace un état plus neuf.
 */
export function reconcileSosSnapshot(
  client: QueryClient,
  items: readonly SosState[],
  mark: number,
  now: number,
  movedSince: ReadonlySet<string> = new Set(),
): void {
  const served = new Set(items.map((item) => item.userId));
  Object.entries(keptOf(client))
    .filter(([userId, entry]) => !served.has(userId) && entry.receivedAt < mark && !movedSince.has(userId))
    .forEach(([userId]) => clearSosState(client, userId));
  items.filter((item) => !movedSince.has(item.userId)).forEach((item) => receiveSosState(client, item, now));
}

export function bindSosLive({
  socket,
  client,
  viewerId,
  snapshot,
  now = Date.now,
  announce,
}: {
  readonly socket: SocketClient;
  readonly client: QueryClient;
  /** Le compte de cet onglet : son propre SOS ne s'affiche jamais à lui-même. */
  readonly viewerId: () => string | null;
  readonly snapshot: () => Promise<ApiResult<readonly SosState[]>>;
  readonly now?: () => number;
  /** L'annonce pour la pastille ; le nom se résout chez l'hôte. */
  readonly announce: (userId: string, kind: SosPillKind) => void;
}): () => void {
  let live = true;
  let tick = 0;
  const touched = new Map<string, number>();
  const touch = (userId: string): void => void touched.set(userId, ++tick);
  const notMine = (userId: string): boolean => userId !== viewerId();
  const onState =
    (announced: boolean) =>
    (payload: unknown): void => {
      const data = decodeSosStarted(payload);
      if (data === null || !notMine(data.userId)) return;
      touch(data.userId);
      receiveSosState(client, data.state, now());
      if (announced) announce(data.userId, 'started');
    };
  const onStarted = onState(true);
  const onUpdated = onState(false);
  const onEnded = (payload: unknown): void => {
    const data = decodeSosEnded(payload);
    if (data === null || !notMine(data.userId)) return;
    const shown = keptOf(client)[data.userId];
    if (data.startedAt !== undefined && shown !== undefined && shown.startedAt !== data.startedAt) return;
    touch(data.userId);
    clearSosState(client, data.userId);
    if (data.reason === 'ended') announce(data.userId, 'ended');
  };
  socket.on(SOS_SERVER_EVENTS.SOS_STARTED, onStarted);
  socket.on(SOS_SERVER_EVENTS.SOS_UPDATED, onUpdated);
  socket.on(SOS_SERVER_EVENTS.SOS_ENDED, onEnded);
  const mark = now();
  const sentAt = tick;
  snapshot().then(
    (result) => {
      if (!live || !result.ok) return;
      const movedSince = new Set([...touched].filter(([, at]) => at > sentAt).map(([userId]) => userId));
      reconcileSosSnapshot(client, result.data.filter((item) => notMine(item.userId)), mark, now(), movedSince);
    },
    () => undefined,
  );
  return () => {
    live = false;
    socket.off(SOS_SERVER_EVENTS.SOS_STARTED, onStarted);
    socket.off(SOS_SERVER_EVENTS.SOS_UPDATED, onUpdated);
    socket.off(SOS_SERVER_EVENTS.SOS_ENDED, onEnded);
  };
}
