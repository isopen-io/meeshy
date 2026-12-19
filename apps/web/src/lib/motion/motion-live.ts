import type { QueryClient } from '@tanstack/react-query';

import type { MotionState } from '@meeshy/shared/types/motion';
import { MOTION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/motion-event-names';

import type { ApiResult } from '@/lib/api/http';
import { decodeMotionCleared, decodeMotionUpdated } from '@/lib/api/motion';
import type { SocketClient } from '@/lib/net/socket';

import { clearMotionState, receiveMotionState, reconcileMotionSnapshot } from './motion-states';

/**
 * **LE MODE DE DÉPLACEMENT DE MES SANGS, REÇU SUR CET ONGLET** (#18742, TEL-06) — même forme que le sommeil
 * (`sleep-live.ts`, #18740), SANS annonce : changer de mode n'est pas un événement (ni pastille, ni notification).
 *
 * - `motion:updated` REMPLACE l'état gardé ; un mode inconnu de ce client le RETIRE (rien de périmé à l'écran) ;
 * - `motion:cleared` l'efface ;
 * - à chaque socket accrochée, `GET /relations/motion` rattrape : il fait foi pour ce qui n'a pas bougé depuis la
 *   demande ; ce qui a reçu un événement APRÈS le départ de la demande n'est ni écrasé, ni effacé, ni ressuscité.
 *
 * Mon propre état ne se range jamais ici.
 */
export function bindMotionLive({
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
  readonly snapshot: () => Promise<ApiResult<readonly MotionState[]>>;
  readonly now?: () => number;
}): () => void {
  let live = true;
  const touched = new Set<string>();
  const notMine = (userId: string): boolean => userId !== viewerId();
  const onUpdated = (payload: unknown): void => {
    const data = decodeMotionUpdated(payload);
    if (data === null || !notMine(data.userId)) return;
    touched.add(data.userId);
    if (data.state === null) return clearMotionState(client, data.userId);
    receiveMotionState(client, data.state, now());
  };
  const onCleared = (payload: unknown): void => {
    const data = decodeMotionCleared(payload);
    if (data === null || !notMine(data.userId)) return;
    touched.add(data.userId);
    clearMotionState(client, data.userId);
  };
  socket.on(MOTION_SERVER_EVENTS.MOTION_UPDATED, onUpdated);
  socket.on(MOTION_SERVER_EVENTS.MOTION_CLEARED, onCleared);
  snapshot().then(
    (result) => {
      if (!live || !result.ok) return;
      reconcileMotionSnapshot(client, result.data.filter((item) => notMine(item.userId)), (userId) => !touched.has(userId), now());
    },
    () => undefined,
  );
  return () => {
    live = false;
    socket.off(MOTION_SERVER_EVENTS.MOTION_UPDATED, onUpdated);
    socket.off(MOTION_SERVER_EVENTS.MOTION_CLEARED, onCleared);
  };
}
