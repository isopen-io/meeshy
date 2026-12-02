import { useSyncExternalStore } from 'react';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { LiveSocketWatcher } from '@/lib/api/live-socket-watchers';
import { watchRealtime, type WatchRealtime } from '@/lib/api/watch-realtime';

/**
 * L'AVIS « HORS PLAGE » DE « POUR TOI » (#21268) — l'instant du dernier geste qui aurait fait avancer la mission
 * personnelle mais est arrivé hors de sa plage (`game:missions-updated` `personalOutsideWindow`). La carte le lit ; il
 * s'oublie de lui-même passé le délai, même quand l'horloge de la carte s'est arrêtée.
 *
 * L'écoute ne pèse RIEN sur le premier rendu (`first_paint.kb` est à son plafond) : elle s'accroche à la socket
 * vivante (`watchRealtime`) au premier lecteur de l'avis — la fiche du Rêve — et y reste pour la session : un geste
 * fait ensuite dans une conversation est retenu, et la carte le dit quand on y revient dans la minute.
 */

/** Combien de temps la carte garde l'avis « hors plage » après le geste. */
export const OUTSIDE_WINDOW_NOTICE_MS = 60_000;

let lastAt: number | null = null;
let forget: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

const publish = (at: number | null): void => {
  lastAt = at;
  listeners.forEach((listener) => listener());
};

/** La passerelle a dit qu'un geste est arrivé hors de la plage de « Pour toi » : retenu, puis oublié passé le délai. */
export function notePersonalOutsideWindow(at: number = Date.now(), keepMs: number = OUTSIDE_WINDOW_NOTICE_MS): void {
  if (forget !== undefined) clearTimeout(forget);
  publish(at);
  forget = setTimeout(() => {
    forget = undefined;
    publish(null);
  }, keepMs);
}

/** L'instant du dernier geste hors plage, ou `null`. */
export function personalOutsideWindowAt(): number | null {
  return lastAt;
}

const subscribe = (listener: () => void): (() => void) => {
  watchPersonalOutsideWindow();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function usePersonalOutsideWindowAt(): number | null {
  return useSyncExternalStore(subscribe, personalOutsideWindowAt, personalOutsideWindowAt);
}

/** La charge de `game:missions-updated` dit-elle qu'un geste est arrivé hors de la plage ? Un serveur d'avant, non. */
export const isOutsideWindowPayload = (payload: unknown): boolean =>
  typeof payload === 'object' && payload !== null && Reflect.get(payload, 'personalOutsideWindow') === true;

/** L'écoute elle-même : une socket vivante, l'avis retenu quand la charge le dit ; rend de quoi s'en détacher. */
export const outsideWindowWatcher: LiveSocketWatcher = (socket) => {
  const onMissions = (payload: unknown): void => {
    if (isOutsideWindowPayload(payload)) notePersonalOutsideWindow();
  };
  socket.on(SERVER_EVENTS.GAME_MISSIONS_UPDATED, onMissions);
  return () => socket.off(SERVER_EVENTS.GAME_MISSIONS_UPDATED, onMissions);
};

let watching = false;

/** Accroche l'écoute de l'avis à la socket vivante, une fois pour la session. */
function watchPersonalOutsideWindow(watch: WatchRealtime = watchRealtime): void {
  if (watching) return;
  watching = true;
  watch(outsideWindowWatcher);
}
