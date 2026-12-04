import type { QueryClient } from '@tanstack/react-query';
import { POLL_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/poll-event-names';

import { applyPollEvent } from '@/lib/api/polls';
import type { SocketClient } from '@/lib/net/socket';

/**
 * LE SONDAGE EN DIRECT (#12639) — `poll:voted` (un vote posé, changé ou
 * retiré) et `poll:closed` (échéance ou fermeture par l'auteur) arrivent sur
 * la room de la conversation (#12638) et remplacent les décomptes du sondage
 * en cache, le choix du lecteur gardé (`applyPollEvent`). Branché par la bulle
 * d'un sondage le temps qu'elle est montée (`watchRealtime`), jamais par le
 * socle : `socket.ts` est sur le chemin du démarrage.
 */
export function bindPollLive(params: { readonly socket: SocketClient; readonly queryClient: QueryClient }): () => void {
  const { socket, queryClient } = params;
  const apply = (payload: unknown): void => applyPollEvent(queryClient, payload);
  socket.on(POLL_SERVER_EVENTS.POLL_VOTED, apply);
  socket.on(POLL_SERVER_EVENTS.POLL_CLOSED, apply);
  return () => {
    socket.off(POLL_SERVER_EVENTS.POLL_VOTED, apply);
    socket.off(POLL_SERVER_EVENTS.POLL_CLOSED, apply);
  };
}
