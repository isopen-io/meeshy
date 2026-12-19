import type { QueryClient } from '@tanstack/react-query';

import type { LocalTimeAnnouncement, LocalTimeState } from '@meeshy/shared/types/local-time';
import { LOCAL_TIME_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/local-time-event-names';

import type { ApiResult } from '@/lib/api/http';
import { decodeLocalTimeCleared, decodeLocalTimeUpdated } from '@/lib/api/local-time';
import type { SocketClient } from '@/lib/net/socket';

/**
 * **L'HEURE LOCALE DE MES AMIS, SUR CET ONGLET** (#18739, TEL-03) — même forme qu'« en appel » (`phone-call-live.ts`,
 * #18753), sans échéance : un fuseau ne périme pas, il est remplacé ou retiré.
 *
 * UNE source : le cache de requêtes, sous {@link LOCAL_TIME_ZONES_QUERY_KEY}, un dictionnaire `userId → fuseau`
 * PERSISTÉ par compte (`query-client.ts`, vidé au changement de compte) : un fuseau n'est pas une position, l'en-tête
 * le peint au démarrage suivant sans attendre le réseau (cache-first).
 *
 * - `local-time:updated` REMPLACE ou AJOUTE l'entrée, annonce ou non (une mise à jour silencieuse : accès gagné) ;
 * - `local-time:cleared` la retire (le fuseau ne m'est plus servi, ou l'Ami a coupé son partage) ;
 * - à chaque socket accrochée, `GET /relations/local-times` rattrape : il fait foi pour ce qui n'a pas bougé depuis
 *   la demande ; ce qui a reçu un événement APRÈS le départ de la demande n'est ni écrasé, ni effacé, ni ressuscité.
 *
 * L'annonce est remise à `announce` (la pastille) : jamais au fil d'une conversation, jamais rangée, jamais un push.
 * Mon propre fuseau ne se range jamais ici : le mien se lit du navigateur (`deviceTimeZone`).
 */
export const LOCAL_TIME_ZONES_QUERY_KEY = ['relations', 'local-times'] as const;

export type LocalTimeZones = Readonly<Record<string, string>>;

export const localTimeZonesOf = (client: QueryClient): LocalTimeZones => client.getQueryData<LocalTimeZones>(LOCAL_TIME_ZONES_QUERY_KEY) ?? {};

/** Le même accès, pour un sélecteur de `useQuery`. */
export const servedLocalTimeZone = (zones: LocalTimeZones | undefined, userId: string | undefined): string | null =>
  (userId === undefined ? undefined : zones?.[userId]) ?? null;

export const localTimeZoneOf = (client: QueryClient, userId: string): string | null => servedLocalTimeZone(localTimeZonesOf(client), userId);

const write = (client: QueryClient, next: LocalTimeZones): void => {
  client.setQueryData<LocalTimeZones>(LOCAL_TIME_ZONES_QUERY_KEY, next);
};

export function receiveLocalTimeZone(client: QueryClient, state: LocalTimeState): void {
  const kept = localTimeZonesOf(client);
  if (kept[state.userId] === state.timeZone) return;
  write(client, { ...kept, [state.userId]: state.timeZone });
}

export function clearLocalTimeZone(client: QueryClient, userId: string): void {
  const kept = localTimeZonesOf(client);
  if (!(userId in kept)) return;
  write(client, Object.fromEntries(Object.entries(kept).filter(([id]) => id !== userId)));
}

/** Le rattrapage : `untouched` dit qui n'a reçu aucun événement depuis le départ de la demande. */
export function reconcileLocalTimeSnapshot(client: QueryClient, items: readonly LocalTimeState[], untouched: (userId: string) => boolean): void {
  const served = new Set(items.map((item) => item.userId));
  Object.keys(localTimeZonesOf(client))
    .filter((userId) => !served.has(userId) && untouched(userId))
    .forEach((userId) => clearLocalTimeZone(client, userId));
  items.filter((item) => untouched(item.userId)).forEach((item) => receiveLocalTimeZone(client, item));
}

export function bindLocalTimeLive({
  socket,
  client,
  viewerId,
  snapshot,
  announce,
}: {
  readonly socket: SocketClient;
  readonly client: QueryClient;
  /** Le compte de cet onglet : son propre fuseau ne se range jamais ici. */
  readonly viewerId: () => string | null;
  readonly snapshot: () => Promise<ApiResult<readonly LocalTimeState[]>>;
  /** L'annonce servie pour la pastille, avec le fuseau qui l'accompagne ; le nom se résout chez l'hôte. */
  readonly announce: (userId: string, announcement: LocalTimeAnnouncement, state: LocalTimeState) => void;
}): () => void {
  let live = true;
  const touched = new Set<string>();
  const notMine = (userId: string): boolean => userId !== viewerId();
  const onUpdated = (payload: unknown): void => {
    const data = decodeLocalTimeUpdated(payload);
    if (data === null || !notMine(data.userId)) return;
    touched.add(data.userId);
    receiveLocalTimeZone(client, data.state);
    if (data.announcement !== undefined) announce(data.userId, data.announcement, data.state);
  };
  const onCleared = (payload: unknown): void => {
    const data = decodeLocalTimeCleared(payload);
    if (data === null || !notMine(data.userId)) return;
    touched.add(data.userId);
    clearLocalTimeZone(client, data.userId);
  };
  socket.on(LOCAL_TIME_SERVER_EVENTS.LOCAL_TIME_UPDATED, onUpdated);
  socket.on(LOCAL_TIME_SERVER_EVENTS.LOCAL_TIME_CLEARED, onCleared);
  snapshot().then(
    (result) => {
      if (!live || !result.ok) return;
      reconcileLocalTimeSnapshot(client, result.data.filter((item) => notMine(item.userId)), (userId) => !touched.has(userId));
    },
    () => undefined,
  );
  return () => {
    live = false;
    socket.off(LOCAL_TIME_SERVER_EVENTS.LOCAL_TIME_UPDATED, onUpdated);
    socket.off(LOCAL_TIME_SERVER_EVENTS.LOCAL_TIME_CLEARED, onCleared);
  };
}
