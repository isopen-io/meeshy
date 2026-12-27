import { describe, expect, test } from 'bun:test';

import { PEEKING_SERVER_EVENTS, PEEKING_TIMING } from '@meeshy/shared/types/socketio-events/peeking-event-names';
import { SESSION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/session-event-names';

import type { SocketClient, SocketHandler } from '@/lib/net/socket';

import { bindConversationPeeking, createPeekingStore } from './conversation-peeking';
import { createViewingStore } from './conversation-viewing';
import { PEEK_JOURNAL_CONVERSATIONS, PEEK_JOURNAL_SPELLS, spellsIn } from './peek-journal';

/**
 * LE JOURNAL DES ÉPIAGES (#26295) — il se dérive de l'état déjà montré, à
 * l'horloge du client : paraître ouvre, disparaître ferme, renouveler ne crée
 * rien, et notre coupure ne vaut pas un arrêt.
 */

const BOB = 'user-bob';
const CAROL = 'user-carol';
const CONV = 'conv-a';
const { PEEKING_START, PEEKING_STOP, PEEKING_SNAPSHOT } = PEEKING_SERVER_EVENTS;
const REOPEN = PEEKING_TIMING.clientExpiryMs;

function setup() {
  const clock = { at: 1_000_000 };
  const store = createPeekingStore(() => clock.at);
  const viewing = createViewingStore();
  let tasks: readonly { readonly at: number; readonly run: () => void }[] = [];
  const bind = () => {
    const handlers = new Map<string, Set<SocketHandler>>();
    const socket: SocketClient = {
      connected: true,
      connect: () => undefined,
      disconnect: () => undefined,
      on: (event, handler) => void handlers.set(event, (handlers.get(event) ?? new Set<SocketHandler>()).add(handler as SocketHandler)),
      off: (event, handler) => void handlers.get(event)?.delete(handler as SocketHandler),
      emit: () => undefined,
    };
    const unbind = bindConversationPeeking({
      socket,
      visibility: { visibilityState: () => 'visible', onChange: () => () => undefined },
      store,
      viewing,
      viewerId: () => 'viewer-1',
      after: (ms, run) => {
        const task = { at: clock.at + ms, run };
        tasks = [...tasks, task];
        return () => (tasks = tasks.filter((other) => other !== task));
      },
      every: () => () => undefined,
    });
    return { unbind, fire: (event: string, payload?: unknown) => [...(handlers.get(event) ?? [])].forEach((handler) => handler(payload)) };
  };
  const link = bind();
  return {
    ...link,
    bind,
    store,
    viewing,
    wait: (ms: number) => {
      clock.at += ms;
      for (const task of tasks.filter((due) => due.at <= clock.at)) {
        tasks = tasks.filter((other) => other !== task);
        task.run();
      }
    },
    now: () => clock.at,
    start: (userId = BOB) => link.fire(PEEKING_START, { conversationId: CONV, userId }),
    stop: (userId = BOB) => link.fire(PEEKING_STOP, { conversationId: CONV, userId }),
    spells: (conversationId = CONV) => spellsIn(store.getState(), conversationId).map(({ userId, startedAt, endedAt }) => ({ userId, startedAt, endedAt })),
  };
}

describe('le journal des épiages', () => {
  test('paraître ouvre un épiage, disparaître le ferme ; le plus récent d’abord', () => {
    const { start, stop, wait, now, spells } = setup();
    const first = now();
    start();
    expect(spells()).toEqual([{ userId: BOB, startedAt: first, endedAt: null }]);
    wait(5_000);
    stop();
    wait(1_000);
    start();
    expect(spells()).toEqual([
      { userId: BOB, startedAt: first + 6_000, endedAt: null },
      { userId: BOB, startedAt: first, endedAt: first + 5_000 },
    ]);
  });

  test('un renouvellement et un instantané qui le confirme ne créent rien', () => {
    const { start, fire, wait, store } = setup();
    start();
    const before = store.getState().journal;
    wait(10_000);
    start();
    fire(PEEKING_SNAPSHOT, { conversationId: CONV, userIds: [BOB] });
    expect(store.getState().journal).toBe(before);
  });

  test('45 s de silence ferment l’épiage à cet instant', () => {
    const { start, wait, now, spells } = setup();
    const at = now();
    start();
    wait(REOPEN);
    expect(spells()).toEqual([{ userId: BOB, startedAt: at, endedAt: at + REOPEN }]);
  });

  test('ouvrir vraiment la conversation ferme l’épiage', () => {
    const { start, wait, now, viewing, spells } = setup();
    const at = now();
    start();
    wait(3_000);
    viewing.getState().arrive(CONV, BOB);
    expect(spells()).toEqual([{ userId: BOB, startedAt: at, endedAt: at + 3_000 }]);
  });

  test('moi-même, je n’y suis jamais', () => {
    const { start, spells } = setup();
    start('viewer-1');
    expect(spells()).toEqual([]);
  });

  test('chacun son épiage, dans un groupe', () => {
    const { start, stop, wait, now, spells } = setup();
    const at = now();
    start();
    wait(1_000);
    start(CAROL);
    stop();
    expect(spells()).toEqual([
      { userId: CAROL, startedAt: at + 1_000, endedAt: null },
      { userId: BOB, startedAt: at, endedAt: at + 1_000 },
    ]);
  });
});

describe('la coupure de NOTRE lien', () => {
  test('ferme l’épiage ; réannoncé dans les 45 s, c’est la même ligne', () => {
    const { start, fire, wait, now, spells } = setup();
    const at = now();
    start();
    wait(2_000);
    fire('disconnect');
    expect(spells()).toEqual([{ userId: BOB, startedAt: at, endedAt: at + 2_000 }]);
    wait(REOPEN);
    fire(SESSION_SERVER_EVENTS.AUTHENTICATED);
    fire(PEEKING_SNAPSHOT, { conversationId: CONV, userIds: [BOB] });
    expect(spells()).toEqual([{ userId: BOB, startedAt: at, endedAt: null }]);
  });

  test('au-delà de 45 s, c’est un nouvel épiage', () => {
    const { start, fire, wait, now, spells } = setup();
    const at = now();
    start();
    fire('disconnect');
    wait(REOPEN + 1);
    start();
    expect(spells()).toEqual([
      { userId: BOB, startedAt: at + REOPEN + 1, endedAt: null },
      { userId: BOB, startedAt: at, endedAt: at },
    ]);
  });

  test('un vrai arrêt n’est jamais rouvert, même suivi d’une coupure', () => {
    const { start, stop, fire, wait, spells } = setup();
    start();
    wait(1_000);
    stop();
    fire('disconnect');
    wait(1_000);
    start();
    expect(spells()).toHaveLength(2);
  });

  test('un arrêt après une reprise ferme pour de bon', () => {
    const { start, stop, fire, wait, spells } = setup();
    start();
    fire('disconnect');
    start();
    wait(1_000);
    stop();
    wait(1_000);
    start();
    expect(spells()).toHaveLength(2);
  });

  test('un jeton renouvelé refait la connexion du même compte : le journal reste, l’épiage reprend', () => {
    const { start, unbind, bind, wait, now, spells } = setup();
    const at = now();
    start();
    wait(1_000);
    unbind();
    const next = bind();
    wait(1_000);
    next.fire(PEEKING_START, { conversationId: CONV, userId: BOB });
    expect(spells()).toEqual([{ userId: BOB, startedAt: at, endedAt: null }]);
    next.unbind();
  });
});

describe('la mémoire est bornée, et s’efface', () => {
  test(`${PEEK_JOURNAL_SPELLS} épiages par conversation : les plus anciens partent`, () => {
    const { start, stop, wait, now, spells } = setup();
    const at = now();
    for (let turn = 0; turn < PEEK_JOURNAL_SPELLS + 3; turn += 1) {
      start();
      wait(1_000);
      stop();
    }
    expect(PEEK_JOURNAL_SPELLS).toBe(50);
    expect(spells()).toHaveLength(50);
    expect(spells().at(-1)?.startedAt).toBe(at + 3_000);
  });

  test(`${PEEK_JOURNAL_CONVERSATIONS} conversations : la moins récemment touchée part`, () => {
    const { store } = setup();
    const { replace } = store.getState();
    for (let index = 0; index < 200; index += 1) replace(`c-${index}`, [BOB]);
    replace('c-0', [BOB, CAROL]);
    replace('c-200', [BOB]);
    expect(PEEK_JOURNAL_CONVERSATIONS).toBe(200);
    expect(store.getState().journal.size).toBe(200);
    expect(spellsIn(store.getState(), 'c-0')).toHaveLength(2);
    expect(spellsIn(store.getState(), 'c-1')).toEqual([]);
  });

  test('effacé, il ne reste ni épieur ni épiage', () => {
    const { start, store, spells } = setup();
    start();
    store.getState().clear();
    expect(spells()).toEqual([]);
    expect(store.getState().byConversation).toEqual({});
  });
});
