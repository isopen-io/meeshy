import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

import { sessionStore } from '@/lib/api/session';
import type { SocketClient } from '@/lib/net/socket';

import { bindCallAppState } from './call-app-state';
import { callStore } from './call-store';

/** Les réels : la visibilité du document, le magasin d'appel, la socket et le compte connecté. */
export function attachCallAppState(socket: Pick<SocketClient, 'connected' | 'emit' | 'on' | 'off'>): () => void {
  if (typeof document === 'undefined') return () => undefined;
  /* Le document de l'attache, jamais le global relu plus tard : la page déchargée, il manque. */
  const page = document;
  return bindCallAppState({
    store: callStore,
    visible: () => page.visibilityState === 'visible',
    onVisibilityChange: (listener) => {
      page.addEventListener('visibilitychange', listener);
      return () => page.removeEventListener('visibilitychange', listener);
    },
    emit: (event, payload) => socket.emit(event, payload),
    connected: () => socket.connected,
    onConnect: (listener) => {
      socket.on(SERVER_EVENTS.AUTHENTICATED, listener);
      return () => socket.off(SERVER_EVENTS.AUTHENTICATED, listener);
    },
    participantId: () => {
      const { session } = sessionStore.getState();
      return session.status === 'authenticated' ? session.user.id : null;
    },
  });
}
