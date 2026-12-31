import type { QueryClient } from '@tanstack/react-query';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { createRealtimeConnection, type RealtimeConnection, type RealtimeDeps } from '@/lib/api/socket';
import { createTypingStore } from '@/lib/api/typing-store';
import { conversationStore } from '@/lib/conversation-store';
import type { SocketClient, SocketHandler } from '@/lib/net/socket';
import { createOutboxStore } from '@/lib/send/outbox-store';

/**
 * **LA CONNEXION TEMPS RÉEL DE L'APPLICATION, SUR UN SOCKET EN MAIN** — la vraie
 * `createRealtimeConnection`, donc ses vraies familles rattrapées ; seul le
 * transport est faux. Elle s'authentifie, se coupe et revient quand le témoin le
 * dit. Ses minuteries n'expirent que si le témoin les prend.
 */
export type HeldConnection = {
  readonly connection: RealtimeConnection;
  /** La passerelle accepte la connexion : la première fois, ou à son retour. */
  readonly authenticate: () => void;
  readonly drop: () => void;
};

export function openHeldConnection(queryClient: QueryClient, deps: Partial<RealtimeDeps> = {}): HeldConnection {
  const handlers = new Map<string, Set<SocketHandler>>();
  const state = { connected: false };
  const socket: SocketClient = {
    get connected() {
      return state.connected;
    },
    connect: () => undefined,
    disconnect: () => undefined,
    on: (event, handler) => void handlers.set(event, (handlers.get(event) ?? new Set()).add(handler as SocketHandler)),
    off: (event, handler) => void handlers.get(event)?.delete(handler as SocketHandler),
    emit: () => undefined,
  };
  const fire = (event: string): void => [...(handlers.get(event) ?? [])].forEach((handler) => handler(undefined));
  const connection = createRealtimeConnection(
    { token: 't', sessionToken: 's' },
    {
      base: '',
      socketFactory: () => socket,
      queryClient,
      typing: createTypingStore(),
      conversationStore,
      outbox: createOutboxStore(),
      viewerId: () => 'u-viewer',
      onClearSession: () => undefined,
      scheduleTimeout: () => 0,
      clearTimeoutFn: () => undefined,
      windowTarget: { addEventListener: () => undefined, removeEventListener: () => undefined },
      ...deps,
    },
  );
  return {
    connection,
    authenticate: () => {
      state.connected = true;
      fire(SERVER_EVENTS.AUTHENTICATED);
    },
    drop: () => {
      state.connected = false;
      fire('disconnect');
    },
  };
}
