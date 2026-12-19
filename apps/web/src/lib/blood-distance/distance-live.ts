import type { QueryClient } from '@tanstack/react-query';

import type { BloodDistanceState } from '@meeshy/shared/types/blood-distance';
import { BLOOD_DISTANCE_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/blood-distance-event-names';

import { decodeBloodDistanceCleared, decodeBloodDistanceUpdated } from '@/lib/api/blood-distance';
import type { ApiResult } from '@/lib/api/http';
import type { SocketClient } from '@/lib/net/socket';

import { clearBloodDistance, receiveBloodDistance, reconcileBloodDistanceSnapshot } from './distance-states';

/**
 * **LA DISTANCE DE MES SANGS, REÇUE SUR CET ONGLET** (#18752, PRX-01) — même forme que le mode de déplacement
 * (`motion-live.ts`, #18742), SANS annonce : une distance n'est pas un événement (ni pastille, ni notification, ni
 * push ; l'alerte « tout près » est `location:blood-proximity`, une autre feature).
 *
 * - `blood-distance:updated` REMPLACE l'état gardé ; un état illisible d'ici le RETIRE (rien de périmé à l'écran) ;
 * - `blood-distance:cleared` l'efface ;
 * - à chaque socket accrochée, `GET /relations/distances` rattrape : il fait foi pour ce qui n'a pas bougé depuis la
 *   demande ; ce qui a reçu un événement APRÈS le départ de la demande n'est ni écrasé, ni effacé, ni ressuscité.
 *
 * Mon propre état ne se range jamais ici.
 */
export function bindBloodDistanceLive({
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
  readonly snapshot: () => Promise<ApiResult<readonly BloodDistanceState[]>>;
  readonly now?: () => number;
}): () => void {
  let live = true;
  const touched = new Set<string>();
  const notMine = (userId: string): boolean => userId !== viewerId();
  const onUpdated = (payload: unknown): void => {
    const data = decodeBloodDistanceUpdated(payload);
    if (data === null || !notMine(data.userId)) return;
    touched.add(data.userId);
    if (data.state === null) return clearBloodDistance(client, data.userId);
    receiveBloodDistance(client, data.state, now());
  };
  const onCleared = (payload: unknown): void => {
    const data = decodeBloodDistanceCleared(payload);
    if (data === null || !notMine(data.userId)) return;
    touched.add(data.userId);
    clearBloodDistance(client, data.userId);
  };
  socket.on(BLOOD_DISTANCE_SERVER_EVENTS.BLOOD_DISTANCE_UPDATED, onUpdated);
  socket.on(BLOOD_DISTANCE_SERVER_EVENTS.BLOOD_DISTANCE_CLEARED, onCleared);
  snapshot().then(
    (result) => {
      if (!live || !result.ok) return;
      reconcileBloodDistanceSnapshot(client, result.data.filter((item) => notMine(item.userId)), (userId) => !touched.has(userId), now());
    },
    () => undefined,
  );
  return () => {
    live = false;
    socket.off(BLOOD_DISTANCE_SERVER_EVENTS.BLOOD_DISTANCE_UPDATED, onUpdated);
    socket.off(BLOOD_DISTANCE_SERVER_EVENTS.BLOOD_DISTANCE_CLEARED, onCleared);
  };
}
