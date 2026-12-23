/**
 * #25742 — quel appareil d'un compte TIENT l'appel, lu sans le gestionnaire :
 * la fenêtre de 30 s, la lecture en échec, l'initiateur non arbitré, et la
 * place rendue quand l'appel se termine pour tous.
 */

import { jest, describe, it, expect } from '@jest/globals';

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { createCallDeviceHolders, LOSING_DEVICE_WINDOW_MS, mirrorAnsweredElsewhere } from '../../../socketio/call-device-holders';
import { RedisCacheStore } from '../../../services/CacheStore';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';

const CALL_ID = 'call-1';
const USER_ID = 'callee-1';
const CALLER_ID = 'caller-1';

type FetchSockets = () => Promise<ReadonlyArray<{ readonly id: string }>>;

const ioListing = (fetchSockets: FetchSockets) => ({ in: () => ({ fetchSockets }) }) as never;
const present = (...ids: string[]): FetchSockets => async () => ids.map((id) => ({ id }));

const claim = (socketId: string, overrides: Partial<{ io: never; onRing: boolean; userId: string }> = {}) => ({
  io: overrides.io ?? ioListing(present('socket-A', 'socket-B')),
  callId: CALL_ID,
  userId: overrides.userId ?? USER_ID,
  initiatorId: CALLER_ID,
  socketId,
  onRing: overrides.onRing,
});

const clock = (start: number) => {
  const state = { at: start };
  return { now: () => state.at, advance: (ms: number) => { state.at += ms; } };
};

const inMemory = (now?: () => number) => createCallDeviceHolders({ store: new RedisCacheStore(''), now });

describe('createCallDeviceHolders (#25742)', () => {
  it("refuse la jointure de l'appareil perdant tant que la fenêtre court", async () => {
    const holders = inMemory(clock(0).now);
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });

    expect(await holders.refusesJoin(claim('socket-B'))).toBe(true);
  });

  it('au-delà de la fenêtre, un autre appareil du compte reprend l\'appel en le rejoignant', async () => {
    const time = clock(0);
    const holders = inMemory(time.now);
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    time.advance(LOSING_DEVICE_WINDOW_MS + 1);

    expect(await holders.refusesJoin(claim('socket-B'))).toBe(false);
  });

  it("une jointure de SONNERIE est refusée même au-delà de la fenêtre : cet appareil n'a pas décroché", async () => {
    const time = clock(0);
    const holders = inMemory(time.now);
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    time.advance(LOSING_DEVICE_WINDOW_MS + 1);

    expect(await holders.refusesJoin(claim('socket-reveillee', { onRing: true }))).toBe(true);
  });

  it("une lecture de la salle en échec ne refuse jamais : un appel ne se perd pas sur un doute", async () => {
    const holders = inMemory(clock(0).now);
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    const failing = ioListing(async () => { throw new Error('adapter down'); });

    expect(await holders.refusesJoin(claim('socket-B', { io: failing }))).toBe(false);
  });

  it("l'initiateur n'est jamais arbitré", async () => {
    const holders = inMemory(clock(0).now);
    await holders.refusesAnswer({ ...claim('caller-socket', { userId: CALLER_ID }), alreadyAnswered: false });

    expect(await holders.refusesAnswer({ ...claim('caller-socket-2', { userId: CALLER_ID }), alreadyAnswered: false })).toBe(false);
  });

  it("une réponse déjà datée (redémarrage du processus) n'élit personne : elle se relaie", async () => {
    const holders = inMemory(clock(0).now);
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: true });

    expect(await holders.refusesJoin(claim('socket-B'))).toBe(false);
  });

  it("les signaux de l'appareil qui tient l'appel ne relisent pas le magasin : un candidat ICE n'attend jamais Redis", async () => {
    const store = new RedisCacheStore('');
    const holders = createCallDeviceHolders({ store, now: clock(0).now });
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    const getStrict = jest.spyOn(store, 'getStrict');

    expect(await holders.refusesSignal(claim('socket-A'))).toBe(false);
    expect(getStrict).not.toHaveBeenCalled();
    expect(await holders.refusesSignal(claim('socket-B'))).toBe(true);
  });

  it("l'appel terminé pour tous rend la place : rien ne reste retenu", async () => {
    const holders = inMemory(clock(0).now);
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    holders.forgetCall(CALL_ID);

    expect(await holders.refusesJoin(claim('socket-B'))).toBe(false);
  });
});

/** Un magasin partagé qu'on coupe et rallume : rallumé, il ne connaît rien de ce qui s'est décidé pendant la coupure. */
const flakyStore = () => {
  const values = new Map<string, string>();
  const state = { down: false };
  const guard = () => { if (state.down) throw new Error('redis down'); };
  const store = {
    getStrict: async (key: string) => { guard(); return values.get(key) ?? null; },
    setnxStrict: async (key: string, value: string) => { guard(); if (values.has(key)) return false; values.set(key, value); return true; },
    advanceStrict: async (key: string, from: string, to: string) => { guard(); if (values.get(key) !== from) return false; values.set(key, to); return true; },
    expire: async () => true,
    del: async (key: string) => { values.delete(key); },
  };
  return { store, values, state };
};

describe('createCallDeviceHolders — retour du magasin après une coupure (#26106)', () => {
  it("la désignation prise en mémoire pendant la coupure survit au retour du magasin : l'appareil perdant reste dehors, sur ce nœud comme sur un autre", async () => {
    const shared = flakyStore();
    const nodeA = createCallDeviceHolders({ store: shared.store });
    const nodeB = createCallDeviceHolders({ store: shared.store });
    shared.state.down = true;
    expect(await nodeA.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false })).toBe(false);

    shared.state.down = false;

    expect(await nodeA.refusesJoin(claim('socket-B'))).toBe(true);
    expect(await nodeA.refusesAnswer({ ...claim('socket-B'), alreadyAnswered: true })).toBe(true);
    expect(await nodeB.refusesAnswer({ ...claim('socket-B'), alreadyAnswered: true })).toBe(true);
  });

  it("au retour du magasin, une désignation déjà écrite par un autre nœud l'emporte sur celle de la mémoire", async () => {
    const shared = flakyStore();
    const nodeA = createCallDeviceHolders({ store: shared.store });
    shared.state.down = true;
    await nodeA.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    shared.state.down = false;
    const nodeB = createCallDeviceHolders({ store: shared.store });
    await nodeB.refusesAnswer({ ...claim('socket-B'), alreadyAnswered: false });

    expect(await nodeA.refusesJoin(claim('socket-A'))).toBe(true);
    expect(await nodeA.refusesJoin(claim('socket-B'))).toBe(false);
  });
});

describe('mirrorAnsweredElsewhere (#25742)', () => {
  it("dit « décroché ailleurs » aux autres sockets du compte et pousse le silencieux, sans échouer sur la push", async () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const sendToUser = jest.fn<(push: unknown) => Promise<unknown>>().mockRejectedValue(new Error('apns down'));

    mirrorAnsweredElsewhere({ socket: { to } as never, pushService: { sendToUser }, callId: CALL_ID, userId: USER_ID });
    await Promise.resolve();

    expect(to).toHaveBeenCalledWith(ROOMS.user(USER_ID));
    expect(emit).toHaveBeenCalledWith(SERVER_EVENTS.CALL_ALREADY_ANSWERED, { callId: CALL_ID });
    expect(sendToUser).toHaveBeenCalledWith(expect.objectContaining({ userId: USER_ID }));
  });
});
