import { afterEach, describe, expect, test } from 'bun:test';

import type { SocketClient } from '@/lib/net/socket';

import { bridgeCallEvents } from './call-socket-bridge';
import { setCallStageWarm } from './call-stage-warm';
import { resetCallTransportForTests } from './call-transport';

/** #25590 — une socket qui peut porter un appel réveille l'étage d'appel de la coquille. */

afterEach(() => {
  setCallStageWarm(null);
  resetCallTransportForTests();
});

const socket: SocketClient = { connected: true, connect: () => undefined, disconnect: () => undefined, on: () => undefined, off: () => undefined, emit: () => undefined };

describe("le pont d'appel réveille l'étage (#25590)", () => {
  test('brancher une socket charge l’étage, une fois par connexion', () => {
    let warmed = 0;
    setCallStageWarm(() => {
      warmed += 1;
      return Promise.resolve();
    });
    const unbridge = bridgeCallEvents(socket);
    expect(warmed).toBe(1);
    unbridge();
  });
});
