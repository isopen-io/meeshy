import { createStore, type StoreApi } from 'zustand/vanilla';

import { PEEKING_CLIENT_EVENTS, PEEKING_SERVER_EVENTS, PEEKING_TIMING } from '@meeshy/shared/types/socketio-events/peeking-event-names';
import type { PeekingActionData } from '@meeshy/shared/types/socketio-events/presence';
import { SESSION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/session-event-names';

import type { SocketClient } from '@/lib/net/socket';

import type { VisibilitySource } from './app-state-presence';
import { isHereIn, type ViewingStoreApi } from './conversation-viewing';

/**
 * L'ÉPIAGE D'UNE CONVERSATION (#26258) — miroir de la passerelle
 * (`ConversationPeekingHandler.ts`), frère de `conversation-viewing.ts` et
 * jamais son repli : regarder n'est pas être dans la conversation.
 *
 * L'ÉMISSION : l'aperçu ouvert (appui long, bannière tirée) TIENT sa
 * conversation ; elle est annoncée et renouvelée tant que l'aperçu est
 * regardé — lien authentifié, onglet au premier plan, aucun appel en grand
 * par-dessus. Un seul calcul (`sync`) confronte ce qui est tenu à ce qui bat :
 * reconnexion, retour au premier plan et fin d'appel ré-annoncent par lui.
 *
 * LA RÉCEPTION : les épieurs par conversation. Chacun s'oublie après
 * `clientExpiryMs` sans renouvellement, une coupure vide tout, et un compte que
 * `viewingStore` dit ICI n'épie pas, quel que soit l'ordre d'arrivée.
 */

export type PeekingState = {
  readonly byConversation: Readonly<Record<string, readonly string[]>>;
  replace(conversationId: string, userIds: readonly string[]): void;
  clear(): void;
};

export type PeekingStoreApi = StoreApi<PeekingState>;

const NOBODY: readonly string[] = [];

export const peekersIn = (state: Pick<PeekingState, 'byConversation'>, conversationId: string): readonly string[] =>
  state.byConversation[conversationId] ?? NOBODY;

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, index) => id === b[index]);

export function createPeekingStore(): PeekingStoreApi {
  return createStore<PeekingState>((set) => ({
    byConversation: {},
    replace: (conversationId, userIds) =>
      set((state) => {
        const next = [...new Set(userIds)];
        if (sameList(peekersIn(state, conversationId), next)) return state;
        const { [conversationId]: _previous, ...others } = state.byConversation;
        return { byConversation: next.length === 0 ? others : { ...others, [conversationId]: next } };
      }),
    clear: () => set((state) => (Object.keys(state.byConversation).length === 0 ? state : { byConversation: {} })),
  }));
}

export const peekingStore: PeekingStoreApi = createPeekingStore();

let holders: ReadonlyMap<string, number> = new Map();
let suspensions = 0;
let syncTransport: (() => void) | null = null;

const once = (run: () => void): (() => void) => {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    run();
  };
};

const hold = (conversationId: string, delta: 1 | -1): void => {
  const next = new Map(holders);
  const count = (holders.get(conversationId) ?? 0) + delta;
  if (count <= 0) next.delete(conversationId);
  else next.set(conversationId, count);
  holders = next;
  syncTransport?.();
};

/** Tenir l'aperçu de cette conversation tant qu'il est affiché ; rend la main-levée, idempotente. */
export function acquireConversationPeeking(conversationId: string): () => void {
  hold(conversationId, 1);
  return once(() => hold(conversationId, -1));
}

/** L'écran d'appel en grand recouvre l'aperçu : plus personne n'épie ; rend la levée, idempotente. */
export function suspendConversationPeeking(): () => void {
  suspensions += 1;
  syncTransport?.();
  return once(() => {
    suspensions -= 1;
    syncTransport?.();
  });
}

type Schedule = (ms: number, run: () => void) => () => void;

const afterDelay: Schedule = (ms, run) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};
const repeatEvery: Schedule = (ms, run) => {
  const timer = setInterval(run, ms);
  return () => clearInterval(timer);
};

const fieldsOf = (payload: unknown): Readonly<Record<string, unknown>> =>
  typeof payload === 'object' && payload !== null ? (payload as Readonly<Record<string, unknown>>) : {};

function peekOf(payload: unknown): { readonly conversationId: string; readonly userId: string } | null {
  const { conversationId, userId } = fieldsOf(payload);
  return typeof conversationId === 'string' && typeof userId === 'string' ? { conversationId, userId } : null;
}

function snapshotOf(payload: unknown): { readonly conversationId: string; readonly userIds: readonly string[] } | null {
  const { conversationId, userIds } = fieldsOf(payload);
  if (typeof conversationId !== 'string' || !Array.isArray(userIds)) return null;
  const names = userIds.filter((id): id is string => typeof id === 'string');
  return names.length === userIds.length ? { conversationId, userIds: names } : null;
}

export function bindConversationPeeking(params: {
  readonly socket: SocketClient;
  readonly visibility: VisibilitySource;
  readonly store: PeekingStoreApi;
  readonly viewing: ViewingStoreApi;
  readonly viewerId: () => string;
  readonly after?: Schedule;
  readonly every?: Schedule;
}): () => void {
  const { socket, visibility, store, viewing, viewerId, after = afterDelay, every = repeatEvery } = params;
  const beats = new Map<string, () => void>();
  const forgets = new Map<string, () => void>();
  let authenticated = socket.connected;

  const emit = (event: typeof PEEKING_CLIENT_EVENTS.PEEKING_START | typeof PEEKING_CLIENT_EVENTS.PEEKING_STOP, conversationId: string): void => {
    const body: PeekingActionData = { conversationId };
    socket.emit(event, body);
  };
  const sync = (): void => {
    const watched = authenticated && suspensions === 0 && visibility.visibilityState() === 'visible';
    for (const [conversationId, stopBeat] of [...beats]) {
      if (watched && holders.has(conversationId)) continue;
      stopBeat();
      beats.delete(conversationId);
      if (authenticated) emit(PEEKING_CLIENT_EVENTS.PEEKING_STOP, conversationId);
    }
    if (!watched) return;
    for (const conversationId of holders.keys()) {
      if (beats.has(conversationId)) continue;
      const announce = (): void => emit(PEEKING_CLIENT_EVENTS.PEEKING_START, conversationId);
      beats.set(conversationId, every(PEEKING_TIMING.renewMs, announce));
      announce();
    }
  };

  const keyOf = (conversationId: string, userId: string): string => `${conversationId}\u0000${userId}`;
  const write = (conversationId: string, userIds: readonly string[]): void => {
    const kept = new Set(userIds);
    for (const gone of peekersIn(store.getState(), conversationId).filter((id) => !kept.has(id))) {
      const key = keyOf(conversationId, gone);
      forgets.get(key)?.();
      forgets.delete(key);
    }
    store.getState().replace(conversationId, userIds);
  };
  const leave = (conversationId: string, userId: string): void =>
    write(conversationId, peekersIn(store.getState(), conversationId).filter((id) => id !== userId));
  const renew = (conversationId: string, userId: string): void => {
    const key = keyOf(conversationId, userId);
    forgets.get(key)?.();
    forgets.set(key, after(PEEKING_TIMING.clientExpiryMs, () => leave(conversationId, userId)));
  };
  const showable = (conversationId: string, userId: string): boolean =>
    userId !== viewerId() && !isHereIn(viewing.getState(), conversationId, userId);
  const forgetAll = (): void => {
    for (const cancel of forgets.values()) cancel();
    forgets.clear();
    store.getState().clear();
  };
  const silence = (): void => {
    for (const stopBeat of beats.values()) stopBeat();
    beats.clear();
  };

  const onAuthenticated = (): void => {
    authenticated = true;
    forgetAll();
    silence();
    sync();
  };
  const onDisconnect = (): void => {
    authenticated = false;
    forgetAll();
    silence();
  };
  const onStart = (payload: unknown): void => {
    const peek = peekOf(payload);
    if (peek === null || !showable(peek.conversationId, peek.userId)) return;
    write(peek.conversationId, [...peekersIn(store.getState(), peek.conversationId), peek.userId]);
    renew(peek.conversationId, peek.userId);
  };
  const onStop = (payload: unknown): void => {
    const peek = peekOf(payload);
    if (peek !== null) leave(peek.conversationId, peek.userId);
  };
  const onSnapshot = (payload: unknown): void => {
    const snapshot = snapshotOf(payload);
    if (snapshot === null) return;
    const userIds = snapshot.userIds.filter((id) => showable(snapshot.conversationId, id));
    write(snapshot.conversationId, userIds);
    for (const userId of userIds) renew(snapshot.conversationId, userId);
  };
  const yieldToViewing = (): void => {
    for (const [conversationId, userIds] of Object.entries(store.getState().byConversation)) {
      write(conversationId, userIds.filter((id) => showable(conversationId, id)));
    }
  };

  socket.on(SESSION_SERVER_EVENTS.AUTHENTICATED, onAuthenticated);
  socket.on('disconnect', onDisconnect);
  socket.on(PEEKING_SERVER_EVENTS.PEEKING_START, onStart);
  socket.on(PEEKING_SERVER_EVENTS.PEEKING_STOP, onStop);
  socket.on(PEEKING_SERVER_EVENTS.PEEKING_SNAPSHOT, onSnapshot);
  const unwatch = visibility.onChange(sync);
  const unyield = viewing.subscribe(yieldToViewing);
  syncTransport = sync;
  sync();

  return () => {
    if (syncTransport === sync) syncTransport = null;
    socket.off(SESSION_SERVER_EVENTS.AUTHENTICATED, onAuthenticated);
    socket.off('disconnect', onDisconnect);
    socket.off(PEEKING_SERVER_EVENTS.PEEKING_START, onStart);
    socket.off(PEEKING_SERVER_EVENTS.PEEKING_STOP, onStop);
    socket.off(PEEKING_SERVER_EVENTS.PEEKING_SNAPSHOT, onSnapshot);
    unwatch();
    unyield();
    silence();
    forgetAll();
  };
}
