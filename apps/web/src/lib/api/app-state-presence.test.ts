import { describe, expect, test } from 'bun:test';

import { bindAppStatePresence, WAKE_AFTER_HIDDEN_MS, WAKE_PROOF_MS, type VisibilitySource } from './app-state-presence';
import type { SocketClient, SocketHandler } from '@/lib/net/socket';

type Emitted = { readonly event: string; readonly payload: unknown };

function fakeSocket(connected: boolean) {
  const handlers = new Map<string, Set<SocketHandler>>();
  const emitted: Emitted[] = [];
  let connects = 0;
  let disconnects = 0;
  const socket: SocketClient = {
    connected,
    connect: () => {
      connects += 1;
    },
    disconnect: () => {
      disconnects += 1;
    },
    on: (event, handler) => {
      const set = handlers.get(event) ?? new Set<SocketHandler>();
      set.add(handler as SocketHandler);
      handlers.set(event, set);
    },
    off: (event, handler) => {
      handlers.get(event)?.delete(handler as SocketHandler);
    },
    emit: (event, payload) => {
      emitted.push({ event, payload });
    },
  };
  const fire = (event: string): void => {
    for (const handler of handlers.get(event) ?? []) handler(undefined);
  };
  const listeners = (event: string): number => handlers.get(event)?.size ?? 0;
  return { socket, emitted, fire, listeners, connects: () => connects, disconnects: () => disconnects };
}

function fakeClock(start = 1_000_000) {
  let at = start;
  return { now: () => at, advance: (ms: number) => void (at += ms) };
}

function fakeVisibility(initial: 'visible' | 'hidden') {
  let state: 'visible' | 'hidden' = initial;
  const handlers = new Set<() => void>();
  const source: VisibilitySource = {
    visibilityState: () => state,
    onChange: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
  const set = (next: 'visible' | 'hidden'): void => {
    state = next;
    for (const handler of handlers) handler();
  };
  return { source, set, count: () => handlers.size };
}

const appStates = (emitted: readonly Emitted[]) => emitted.filter((entry) => entry.event === 'presence:app-state').map((entry) => entry.payload);

describe('presence:app-state — la passerelle sait si l’onglet est au premier plan', () => {
  test('à l’authentification du socket, l’état courant de l’onglet part', () => {
    const { socket, emitted, fire } = fakeSocket(false);
    const visibility = fakeVisibility('visible');
    bindAppStatePresence({ socket, visibility: visibility.source });
    expect(appStates(emitted)).toEqual([]);
    fire('authenticated');
    expect(appStates(emitted)).toEqual([{ foreground: true }]);
  });

  test('un onglet caché à la connexion se déclare en arrière-plan', () => {
    const { socket, emitted, fire } = fakeSocket(false);
    const visibility = fakeVisibility('hidden');
    bindAppStatePresence({ socket, visibility: visibility.source });
    fire('authenticated');
    expect(appStates(emitted)).toEqual([{ foreground: false }]);
  });

  test('un socket déjà connecté au branchement reçoit l’état tout de suite', () => {
    const { socket, emitted } = fakeSocket(true);
    bindAppStatePresence({ socket, visibility: fakeVisibility('visible').source });
    expect(appStates(emitted)).toEqual([{ foreground: true }]);
  });

  test('chaque changement de visibilité part, sans doublon', () => {
    const { socket, emitted, fire } = fakeSocket(false);
    const visibility = fakeVisibility('visible');
    bindAppStatePresence({ socket, visibility: visibility.source });
    fire('authenticated');
    visibility.set('hidden');
    visibility.set('hidden');
    visibility.set('visible');
    expect(appStates(emitted)).toEqual([{ foreground: true }, { foreground: false }, { foreground: true }]);
  });

  test('un changement de visibilité hors connexion ne part pas', () => {
    const { socket, emitted } = fakeSocket(false);
    const visibility = fakeVisibility('visible');
    bindAppStatePresence({ socket, visibility: visibility.source });
    visibility.set('hidden');
    expect(appStates(emitted)).toEqual([]);
  });

  test('le débranchement retire les deux écouteurs', () => {
    const { socket, listeners } = fakeSocket(false);
    const visibility = fakeVisibility('visible');
    const unbind = bindAppStatePresence({ socket, visibility: visibility.source });
    expect(listeners('authenticated')).toBe(1);
    expect(visibility.count()).toBe(1);
    unbind();
    expect(listeners('authenticated')).toBe(0);
    expect(visibility.count()).toBe(0);
  });
});

describe('le retour au premier plan rebranche le temps réel (#8839)', () => {
  test('la page redevenue visible avec un socket coupé relance la connexion', () => {
    const { socket, connects } = fakeSocket(false);
    const visibility = fakeVisibility('visible');
    bindAppStatePresence({ socket, visibility: visibility.source });
    visibility.set('hidden');
    expect(connects()).toBe(0);
    visibility.set('visible');
    expect(connects()).toBe(1);
  });

  test('un socket resté connecté n’est pas touché après une absence brève', () => {
    const { socket, connects } = fakeSocket(true);
    const visibility = fakeVisibility('visible');
    bindAppStatePresence({ socket, visibility: visibility.source });
    visibility.set('hidden');
    visibility.set('visible');
    expect(connects()).toBe(0);
  });
});

/**
 * #10573 — l'onglet ENDORMI. Un navigateur gèle les minuteurs d'un onglet
 * caché ; au réveil, `socket.connected` dit encore vrai pendant que la
 * connexion est morte (jusqu'à ~45 s avant que le battement ne le découvre),
 * et tout ce qui est parti pendant le sommeil était perdu. Une absence d'au
 * moins `WAKE_AFTER_HIDDEN_MS` force une connexion neuve quand rien ne prouve
 * que l'ancienne vit — son `authenticated` rejoue le rattrapage de `socket.ts` —
 * et arme le rattrapage qui relit la liste si elle ne revient pas
 * (`live-coverage.test.ts`, #26647).
 */
describe('le retour d’un onglet endormi rattrape ce qu’il a manqué (#10573)', () => {
  const sleep = (hiddenMs: number, connected: boolean) => {
    const fake = fakeSocket(connected);
    const visibility = fakeVisibility('visible');
    const clock = fakeClock();
    let wakes = 0;
    const returns = { returning: () => void (wakes += 1), proven: () => undefined };
    bindAppStatePresence({ socket: fake.socket, visibility: visibility.source, now: clock.now, returns });
    visibility.set('hidden');
    clock.advance(hiddenMs);
    visibility.set('visible');
    return { ...fake, wakes: () => wakes };
  };

  test('un socket qui se dit connecté après un long sommeil est rouvert', () => {
    const { connects, disconnects } = sleep(WAKE_AFTER_HIDDEN_MS, true);
    expect([disconnects(), connects()]).toEqual([1, 1]);
  });

  test('un long sommeil attend le rattrapage de la liste', () => {
    expect(sleep(WAKE_AFTER_HIDDEN_MS, true).wakes()).toBe(1);
  });

  test('un socket coupé est seulement rouvert, jamais coupé une seconde fois', () => {
    const { connects, disconnects, wakes } = sleep(60_000, false);
    expect([disconnects(), connects(), wakes()]).toEqual([0, 1, 1]);
  });

  test('une absence brève ne coûte ni reconnexion ni relecture', () => {
    const { connects, disconnects, wakes } = sleep(WAKE_AFTER_HIDDEN_MS - 1, true);
    expect([disconnects(), connects(), wakes()]).toEqual([0, 0, 0]);
  });

  test('le sommeil se compte depuis le PREMIER passage en arrière-plan', () => {
    const fake = fakeSocket(true);
    const visibility = fakeVisibility('visible');
    const clock = fakeClock();
    bindAppStatePresence({ socket: fake.socket, visibility: visibility.source, now: clock.now });
    visibility.set('hidden');
    clock.advance(WAKE_AFTER_HIDDEN_MS / 2);
    visibility.set('hidden');
    clock.advance(WAKE_AFTER_HIDDEN_MS / 2);
    visibility.set('visible');
    expect(fake.disconnects()).toBe(1);
  });

  test('un onglet branché caché, puis montré longtemps après, se réveille', () => {
    const fake = fakeSocket(true);
    const visibility = fakeVisibility('hidden');
    const clock = fakeClock();
    bindAppStatePresence({ socket: fake.socket, visibility: visibility.source, now: clock.now });
    clock.advance(WAKE_AFTER_HIDDEN_MS);
    visibility.set('visible');
    expect(fake.disconnects()).toBe(1);
  });

  test('un second retour au premier plan sans nouveau sommeil ne rouvre rien', () => {
    const fake = fakeSocket(true);
    const visibility = fakeVisibility('visible');
    const clock = fakeClock();
    bindAppStatePresence({ socket: fake.socket, visibility: visibility.source, now: clock.now });
    visibility.set('hidden');
    clock.advance(WAKE_AFTER_HIDDEN_MS);
    visibility.set('visible');
    clock.advance(WAKE_AFTER_HIDDEN_MS);
    visibility.set('visible');
    expect(fake.disconnects()).toBe(1);
  });
});

/**
 * #26647 — revenir sur l'onglet après trente secondes rouvrait une connexion
 * qui n'avait jamais été coupée, et la réauthentification relisait dix-sept
 * familles. La connexion PROUVE désormais qu'elle vit : `presence:app-state`
 * part avec accusé (contrat C6), et seule l'absence de réponse la fait rouvrir.
 */
describe('un socket vivant n’est pas recyclé au réveil (#26647)', () => {
  type Proof = { readonly event: string; readonly payload: unknown; readonly timeoutMs: number; readonly resolve: (answer: unknown) => void; readonly reject: (error: Error) => void };

  const wake = () => {
    const fake = fakeSocket(true);
    const asked: Proof[] = [];
    const socket: SocketClient = {
      ...fake.socket,
      connected: true,
      emitWithAck: (event, payload, timeoutMs) => new Promise((resolve, reject) => void asked.push({ event, payload, timeoutMs, resolve, reject })),
    };
    const visibility = fakeVisibility('visible');
    const clock = fakeClock();
    const told: string[] = [];
    bindAppStatePresence({
      socket,
      visibility: visibility.source,
      now: clock.now,
      returns: { returning: () => void told.push('returning'), proven: () => void told.push('proven') },
    });
    visibility.set('hidden');
    clock.advance(WAKE_AFTER_HIDDEN_MS);
    visibility.set('visible');
    return { ...fake, asked, told };
  };

  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

  test('accusé reçu : ni coupure, ni reconnexion, et le premier plan est dit une seule fois', async () => {
    const { asked, told, emitted, connects, disconnects } = wake();
    expect(asked.map(({ event, payload, timeoutMs }) => ({ event, payload, timeoutMs }))).toEqual([
      { event: 'presence:app-state', payload: { foreground: true }, timeoutMs: WAKE_PROOF_MS },
    ]);
    expect(appStates(emitted)).toEqual([{ foreground: true }, { foreground: false }]);

    asked[0]?.resolve({ success: true });
    await settled();
    expect([disconnects(), connects()]).toEqual([0, 0]);
    expect(told).toEqual(['returning', 'proven']);
  });

  test('sans accusé dans le délai — connexion morte, passerelle d’avant —, elle est rouverte', async () => {
    const { asked, told, connects, disconnects } = wake();
    asked[0]?.reject(new Error('operation has timed out'));
    await settled();
    expect([disconnects(), connects()]).toEqual([1, 1]);
    expect(told).toEqual(['returning']);
  });

  test('un refus ne prouve rien : la connexion est rouverte', async () => {
    const { asked, connects, disconnects } = wake();
    asked[0]?.resolve({ success: false });
    await settled();
    expect([disconnects(), connects()]).toEqual([1, 1]);
  });

  test('une coupure survenue pendant l’attente périme la preuve : la connexion neuve n’est pas recoupée', async () => {
    const { asked, told, fire, disconnects } = wake();
    fire('disconnect');
    fire('authenticated');
    asked[0]?.reject(new Error('socket has been disconnected'));
    await settled();
    expect(disconnects()).toBe(0);
    expect(told).toEqual(['returning']);
  });
});
