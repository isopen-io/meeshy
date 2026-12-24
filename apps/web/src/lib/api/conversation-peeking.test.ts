import { afterEach, describe, expect, test } from 'bun:test';

import { PEEKING_CLIENT_EVENTS, PEEKING_SERVER_EVENTS, PEEKING_TIMING } from '@meeshy/shared/types/socketio-events/peeking-event-names';
import { SESSION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/session-event-names';

import type { SocketClient, SocketHandler } from '@/lib/net/socket';

import type { VisibilitySource } from './app-state-presence';
import {
  acquireConversationPeeking,
  bindConversationPeeking,
  createPeekingStore,
  suspendConversationPeeking,
} from './conversation-peeking';
import { createViewingStore } from './conversation-viewing';

/**
 * L'ÉPIAGE D'UNE CONVERSATION (#26258) — l'aperçu s'annonce tant qu'il dure,
 * et 👀 ne survit ni au silence, ni à une coupure, ni à « est dans la conversation ».
 */

const VIEWER = 'viewer-1';
const BOB = 'user-bob';
const CAROL = 'user-carol';
const CONV = 'conv-a';
const { PEEKING_START, PEEKING_STOP, PEEKING_SNAPSHOT } = PEEKING_SERVER_EVENTS;

type Emitted = { readonly event: string; readonly payload: unknown };

function manualTimers() {
  let nextId = 0;
  let clock = 0;
  let tasks: ReadonlyMap<number, { readonly at: number; readonly every: number | null; readonly run: () => void }> = new Map();
  const schedule = (ms: number, every: number | null, run: () => void): (() => void) => {
    nextId += 1;
    const id = nextId;
    tasks = new Map(tasks).set(id, { at: clock + ms, every, run });
    return () => {
      const left = new Map(tasks);
      left.delete(id);
      tasks = left;
    };
  };
  const advance = (ms: number): void => {
    const until = clock + ms;
    for (;;) {
      const due = [...tasks].filter(([, task]) => task.at <= until).sort(([, a], [, b]) => a.at - b.at)[0];
      if (due === undefined) break;
      const [id, task] = due;
      clock = task.at;
      const left = new Map(tasks);
      if (task.every === null) left.delete(id);
      else left.set(id, { ...task, at: clock + task.every });
      tasks = left;
      task.run();
    }
    clock = until;
  };
  return {
    advance,
    after: (ms: number, run: () => void) => schedule(ms, null, run),
    every: (ms: number, run: () => void) => schedule(ms, ms, run),
    pending: () => tasks.size,
  };
}

let cleanups: readonly (() => void)[] = [];
afterEach(() => {
  for (const cleanup of [...cleanups].reverse()) cleanup();
  cleanups = [];
});

function setup({ connected = true, visible = 'visible' as 'visible' | 'hidden' } = {}) {
  const handlers = new Map<string, Set<SocketHandler>>();
  const emitted: Emitted[] = [];
  let up = connected;
  let visibilityState = visible;
  const watchers = new Set<() => void>();
  const socket: SocketClient = {
    get connected() {
      return up;
    },
    connect: () => undefined,
    disconnect: () => undefined,
    on: (event, handler) => {
      handlers.set(event, (handlers.get(event) ?? new Set<SocketHandler>()).add(handler as SocketHandler));
    },
    off: (event, handler) => {
      handlers.get(event)?.delete(handler as SocketHandler);
    },
    emit: (event, payload) => {
      emitted.push({ event, payload });
    },
  };
  const visibility: VisibilitySource = {
    visibilityState: () => visibilityState,
    onChange: (handler) => {
      watchers.add(handler);
      return () => watchers.delete(handler);
    },
  };
  const timers = manualTimers();
  const store = createPeekingStore();
  const viewing = createViewingStore();
  const unbind = bindConversationPeeking({ socket, visibility, store, viewing, viewerId: () => VIEWER, after: timers.after, every: timers.every });
  cleanups = [...cleanups, unbind];
  const fire = (event: string, payload?: unknown): void => {
    if (event === SESSION_SERVER_EVENTS.AUTHENTICATED) up = true;
    if (event === 'disconnect') up = false;
    for (const handler of [...(handlers.get(event) ?? [])]) handler(payload);
  };
  return {
    emitted,
    fire,
    timers,
    store,
    viewing,
    unbind,
    peekers: () => store.getState().byConversation[CONV] ?? [],
    peek: (userId: string, conversationId = CONV) => fire(PEEKING_START, { userId, conversationId }),
    show: (next: 'visible' | 'hidden') => {
      visibilityState = next;
      for (const watcher of watchers) watcher();
    },
    listeners: () => [...handlers.values()].reduce((n, set) => n + set.size, 0) + watchers.size,
  };
}

function hold(conversationId = CONV): () => void {
  const release = acquireConversationPeeking(conversationId);
  cleanups = [...cleanups, release];
  return release;
}

const started = { event: PEEKING_CLIENT_EVENTS.PEEKING_START, payload: { conversationId: CONV } };
const stopped = { event: PEEKING_CLIENT_EVENTS.PEEKING_STOP, payload: { conversationId: CONV } };

describe('j’épie : l’aperçu s’annonce tant qu’il dure', () => {
  test('début à l’affichage, fin à la fermeture, et jamais « est dans la conversation »', () => {
    const { emitted } = setup();
    const release = hold();
    expect(emitted).toEqual([started]);
    release();
    release();
    expect(emitted).toEqual([started, stopped]);
  });

  test('renouvelé toutes les 10 s tant que l’aperçu est ouvert, plus rien ensuite', () => {
    const { emitted, timers } = setup();
    const release = hold();
    timers.advance(PEEKING_TIMING.renewMs * 2);
    expect(emitted).toEqual([started, started, started]);
    release();
    timers.advance(PEEKING_TIMING.renewMs * 3);
    expect(emitted).toEqual([started, started, started, stopped]);
  });

  test('deux aperçus de la même conversation : la dernière fermeture met fin', () => {
    const { emitted } = setup();
    const first = hold();
    const second = hold();
    first();
    expect(emitted).toEqual([started]);
    second();
    expect(emitted).toEqual([started, stopped]);
  });

  test('avant l’authentification, rien ne part ; elle annonce l’aperçu déjà ouvert', () => {
    const { emitted, fire } = setup({ connected: false });
    hold();
    expect(emitted).toEqual([]);
    fire(SESSION_SERVER_EVENTS.AUTHENTICATED);
    expect(emitted).toEqual([started]);
  });

  test('une coupure tait le renouvellement, la reconnexion ré-annonce', () => {
    const { emitted, fire, timers } = setup();
    hold();
    fire('disconnect');
    timers.advance(PEEKING_TIMING.renewMs * 2);
    expect(emitted).toEqual([started]);
    fire(SESSION_SERVER_EVENTS.AUTHENTICATED);
    expect(emitted).toEqual([started, started]);
  });

  test('onglet masqué : l’épiage finit ; au retour, il reprend si l’aperçu est encore là', () => {
    const { emitted, show, timers } = setup();
    hold();
    show('hidden');
    timers.advance(PEEKING_TIMING.renewMs * 2);
    expect(emitted).toEqual([started, stopped]);
    show('visible');
    expect(emitted).toEqual([started, stopped, started]);
  });

  test('l’appel en grand recouvre l’aperçu : l’épiage finit, puis reprend', () => {
    const { emitted } = setup();
    hold();
    const lift = suspendConversationPeeking();
    expect(emitted).toEqual([started, stopped]);
    lift();
    lift();
    expect(emitted).toEqual([started, stopped, started]);
  });
});

describe('on épie : 👀 vit exactement le temps de l’épiage', () => {
  test('arrive, se renouvelle sans doublon, part', () => {
    const { peek, peekers, fire } = setup();
    peek(BOB);
    const first = peekers();
    peek(BOB);
    expect(first).toEqual([BOB]);
    expect(peekers()).toBe(first);
    peek(CAROL);
    fire(PEEKING_STOP, { userId: BOB, conversationId: CONV });
    expect(peekers()).toEqual([CAROL]);
    fire(PEEKING_STOP, { userId: 'inconnu', conversationId: CONV });
    expect(peekers()).toEqual([CAROL]);
    fire(PEEKING_STOP, { userId: CAROL, conversationId: CONV });
    expect(peekers()).toEqual([]);
  });

  test('sans renouvellement pendant 45 s, il s’oublie ; un renouvellement réarme l’oubli', () => {
    const { peek, peekers, timers } = setup();
    peek(BOB);
    timers.advance(PEEKING_TIMING.clientExpiryMs - 1);
    peek(BOB);
    timers.advance(PEEKING_TIMING.clientExpiryMs - 1);
    expect(peekers()).toEqual([BOB]);
    timers.advance(1);
    expect(peekers()).toEqual([]);
  });

  test('l’instantané remplace la liste connue, réarme l’oubli, et m’ignore', () => {
    const { peek, peekers, fire, timers } = setup();
    peek(BOB);
    fire(PEEKING_SNAPSHOT, { conversationId: CONV, userIds: [CAROL, VIEWER, CAROL] });
    expect(peekers()).toEqual([CAROL]);
    timers.advance(PEEKING_TIMING.clientExpiryMs);
    expect(peekers()).toEqual([]);
    expect(timers.pending()).toBe(0);
  });

  test('mon propre épiage, sur un autre appareil, ne se montre pas à moi', () => {
    const { peek, peekers } = setup();
    peek(VIEWER);
    expect(peekers()).toEqual([]);
  });

  test('une coupure et une reconnexion vident tout', () => {
    const { peek, peekers, fire, timers } = setup();
    peek(BOB);
    fire('disconnect');
    expect(peekers()).toEqual([]);
    expect(timers.pending()).toBe(0);
    fire(SESSION_SERVER_EVENTS.AUTHENTICATED);
    fire(PEEKING_SNAPSHOT, { conversationId: CONV, userIds: [BOB] });
    expect(peekers()).toEqual([BOB]);
  });

  test('« est dans la conversation » l’emporte, quel que soit l’ordre d’arrivée', () => {
    const { peek, peekers, viewing, fire } = setup();
    peek(BOB);
    peek(CAROL);
    viewing.getState().arrive(CONV, BOB);
    expect(peekers()).toEqual([CAROL]);
    peek(BOB);
    fire(PEEKING_SNAPSHOT, { conversationId: CONV, userIds: [BOB, CAROL] });
    expect(peekers()).toEqual([CAROL]);
    viewing.getState().leave(CONV, BOB);
    peek(BOB);
    expect(peekers()).toEqual([CAROL, BOB]);
  });

  test('l’épiage d’une conversation ne touche pas la liste d’une autre', () => {
    const { peek, peekers, store } = setup();
    peek(BOB);
    const before = peekers();
    peek(CAROL, 'conv-b');
    expect(peekers()).toBe(before);
    expect(store.getState().byConversation['conv-b']).toEqual([CAROL]);
  });

  test('une charge malformée est ignorée', () => {
    const { fire, store } = setup();
    for (const payload of [undefined, null, 'x', { userId: 1, conversationId: CONV }, { userId: BOB }]) {
      fire(PEEKING_START, payload);
      fire(PEEKING_STOP, payload);
    }
    fire(PEEKING_SNAPSHOT, { conversationId: CONV, userIds: [1] });
    fire(PEEKING_SNAPSHOT, { conversationId: CONV });
    expect(store.getState().byConversation).toEqual({});
  });

  test('débranché : plus un écouteur, plus une minuterie, plus un 👀', () => {
    const { peek, peekers, unbind, listeners, timers, viewing } = setup();
    hold();
    peek(BOB);
    unbind();
    expect(peekers()).toEqual([]);
    expect(listeners()).toBe(0);
    expect(timers.pending()).toBe(0);
    viewing.getState().arrive(CONV, BOB);
    expect(peekers()).toEqual([]);
  });
});
