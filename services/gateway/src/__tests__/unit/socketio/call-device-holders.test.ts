/**
 * #25742 — quel appareil d'un compte TIENT l'appel, lu sans le gestionnaire :
 * la fenêtre de 30 s, la lecture en échec, l'initiateur non arbitré, et la
 * place rendue quand l'appel se termine pour tous.
 */

import { jest, describe, it, expect } from '@jest/globals';

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import {
  createCallDeviceHolders,
  participantUserIds,
  ABSENT_HOLD_KEPT_MS,
  LOSING_DEVICE_WINDOW_MS,
  mirrorAnsweredElsewhere,
} from '../../../socketio/call-device-holders';
import { RedisCacheStore } from '../../../services/CacheStore';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { withLocalRooms } from '../../helpers/call-room-io';

const CALL_ID = 'call-1';
const USER_ID = 'callee-1';
const CALLER_ID = 'caller-1';

type FetchSockets = () => Promise<ReadonlyArray<{ readonly id: string }>>;

const ioListing = (fetchSockets: FetchSockets) => withLocalRooms({ in: () => ({ fetchSockets }) }) as never;
const present = (...ids: string[]): FetchSockets => async () => ids.map((id) => ({ id }));

const claim = (socketId: string, overrides: Partial<{ io: never; onRing: boolean; userId: string; takesOver: boolean }> = {}) => ({
  io: overrides.io ?? ioListing(present('socket-A', 'socket-B')),
  callId: CALL_ID,
  userId: overrides.userId ?? USER_ID,
  initiatorId: CALLER_ID,
  socketId,
  onRing: overrides.onRing,
  takesOver: overrides.takesOver,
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

    expect(await holders.refusesSignal(candidate('socket-A'))).toBe(false);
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
  const state = { down: false, writesDown: false };
  const guard = () => { if (state.down) throw new Error('redis down'); };
  const writeGuard = () => { guard(); if (state.writesDown) throw new Error('redis read-only'); };
  const store = {
    getStrict: async (key: string) => { guard(); return values.get(key) ?? null; },
    setnxStrict: async (key: string, value: string) => { writeGuard(); if (values.has(key)) return false; values.set(key, value); return true; },
    advanceStrict: async (key: string, from: string, to: string) => { writeGuard(); if (values.get(key) !== from) return false; values.set(key, to); return true; },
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

const candidate = (socketId: string) => ({ ...claim(socketId), candidate: true });
const holderIn = (values: Map<string, string>) => JSON.parse(values.get(`call:device-holder:${CALL_ID}:${USER_ID}`)!).holder;

describe('createCallDeviceHolders — un compte sans tenue ne relit pas le magasin à chaque candidat (#26191)', () => {
  const watched = () => {
    const shared = flakyStore();
    const time = clock(0);
    const getStrict = jest.spyOn(shared.store, 'getStrict');
    const node = () => createCallDeviceHolders({ store: shared.store, now: time.now });
    return { shared, time, getStrict, node };
  };

  it('N candidats à la suite ⇒ une lecture', async () => {
    const { node, getStrict } = watched();
    const holders = node();

    for (let i = 0; i < 5; i += 1) expect(await holders.refusesSignal(candidate('socket-B'))).toBe(false);

    expect(getStrict).toHaveBeenCalledTimes(1);
  });

  it('une rafale de candidats arrivés ensemble ⇒ une lecture', async () => {
    const { node, getStrict } = watched();
    const holders = node();

    await Promise.all(Array.from({ length: 5 }, () => holders.refusesSignal(candidate('socket-B'))));

    expect(getStrict).toHaveBeenCalledTimes(1);
  });

  it("la première réponse du compte sur ce nœud l'invalide : le perdant est refusé aussitôt", async () => {
    const { node } = watched();
    const holders = node();
    await holders.refusesSignal(candidate('socket-B'));

    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });

    expect(await holders.refusesSignal(candidate('socket-B'))).toBe(true);
  });

  it("une réponse prise par un AUTRE nœud se voit une fois l'absence périmée", async () => {
    const { node, time } = watched();
    const holders = node();
    await holders.refusesSignal(candidate('socket-B'));
    await node().refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });

    expect(await holders.refusesSignal(candidate('socket-B'))).toBe(false);
    time.advance(ABSENT_HOLD_KEPT_MS);
    expect(await holders.refusesSignal(candidate('socket-B'))).toBe(true);
  });

  it("une absence lue pendant que ce nœud désignait n'efface pas la désignation : le perdant reste refusé", async () => {
    const { shared, node } = watched();
    const holders = node();
    const read = jest.spyOn(shared.store, 'getStrict');
    const gate: { open?: () => void } = {};
    read.mockImplementationOnce(() => new Promise((resolve) => { gate.open = () => resolve(null); }));
    const inFlight = holders.refusesSignal(candidate('socket-B'));

    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    gate.open!();
    await inFlight;

    expect(await holders.refusesSignal(candidate('socket-B'))).toBe(true);
    expect(await holders.refusesJoin(claim('socket-B'))).toBe(true);
  });

  it("une offre ne se fie pas à l'absence retenue : elle relit", async () => {
    const { node } = watched();
    const holders = node();
    await holders.refusesSignal(candidate('socket-B'));
    await node().refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });

    expect(await holders.refusesSignal(claim('socket-B'))).toBe(true);
  });
});

describe("createCallDeviceHolders — la fin d'un appel efface ses tenues quel que soit le nœud (#26191)", () => {
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  it("un nœud qui n'a rien servi efface la tenue des participants", async () => {
    const shared = flakyStore();
    await createCallDeviceHolders({ store: shared.store }).refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    const elsewhere = createCallDeviceHolders({ store: shared.store, participantsOf: async () => [CALLER_ID, USER_ID] });

    elsewhere.forgetCall(CALL_ID);
    await settle();

    expect([...shared.values.keys()]).toEqual([]);
  });

  it('participants illisibles : ce que ce nœud connaît est effacé, le reste expire', async () => {
    const shared = flakyStore();
    const holders = createCallDeviceHolders({ store: shared.store, participantsOf: async () => { throw new Error('mongo down'); } });
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });

    holders.forgetCall(CALL_ID);
    await settle();

    expect([...shared.values.keys()]).toEqual([]);
  });

  it("lit l'identifiant de compte de chaque ligne, ou celui du participant anonyme", async () => {
    const findMany = jest.fn<(query: unknown) => Promise<unknown>>().mockResolvedValue([
      { participantId: 'p-1', participant: { userId: USER_ID } },
      { participantId: 'p-2', participant: { userId: null } },
    ]);

    expect(await participantUserIds({ callParticipant: { findMany } } as never, CALL_ID)).toEqual([USER_ID, 'p-2']);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { callSessionId: CALL_ID } }));
  });
});

describe("createCallDeviceHolders — une tenue déplacée en mémoire après un échec d'écriture est recopiée (#26191)", () => {
  const answeredOnA = async () => {
    const shared = flakyStore();
    const time = clock(0);
    const node = () => createCallDeviceHolders({ store: shared.store, now: time.now });
    const nodeA = node();
    await nodeA.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    time.advance(LOSING_DEVICE_WINDOW_MS + 1);
    return { shared, node, nodeA };
  };

  it("le déplacement refusé par le magasin lui est recopié à son retour", async () => {
    const { shared, nodeA } = await answeredOnA();
    shared.state.writesDown = true;
    expect(await nodeA.refusesJoin(claim('socket-B', { takesOver: true }))).toBe(false);
    shared.state.writesDown = false;

    await nodeA.beat({ callId: CALL_ID, userId: USER_ID, socketId: 'socket-B' });

    expect(holderIn(shared.values)).toBe('socket-B');
  });

  it('le déplacement pris pendant une coupure complète est recopié aussi', async () => {
    const { shared, nodeA } = await answeredOnA();
    shared.state.down = true;
    expect(await nodeA.refusesJoin(claim('socket-B', { takesOver: true }))).toBe(false);
    shared.state.down = false;

    await nodeA.beat({ callId: CALL_ID, userId: USER_ID, socketId: 'socket-B' });

    expect(holderIn(shared.values)).toBe('socket-B');
  });

  it('la liste des perdantes refusée par le magasin à la désignation lui est recopiée', async () => {
    const shared = flakyStore();
    const holders = createCallDeviceHolders({ store: shared.store });
    const advance = jest.spyOn(shared.store, 'advanceStrict').mockRejectedValueOnce(new Error('redis timeout'));
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });

    await holders.beat({ callId: CALL_ID, userId: USER_ID, socketId: 'socket-A' });

    expect(advance).toHaveBeenCalledTimes(2);
    expect(JSON.parse(shared.values.get(`call:device-holder:${CALL_ID}:${USER_ID}`)!).losers).toEqual(['socket-B']);
  });

  it('une recopie qui échoue reste à faire', async () => {
    const { shared, nodeA } = await answeredOnA();
    shared.state.writesDown = true;
    await nodeA.refusesJoin(claim('socket-B', { takesOver: true }));
    await nodeA.refusesSignal(claim('socket-B'));
    shared.state.writesDown = false;

    await nodeA.beat({ callId: CALL_ID, userId: USER_ID, socketId: 'socket-B' });

    expect(holderIn(shared.values)).toBe('socket-B');
  });

  it("un autre nœud a écrit depuis : sa désignation fait foi", async () => {
    const { shared, node, nodeA } = await answeredOnA();
    shared.state.writesDown = true;
    await nodeA.refusesJoin(claim('socket-B', { takesOver: true }));
    shared.state.writesDown = false;
    await node().refusesJoin(claim('socket-C', { io: ioListing(present('socket-A', 'socket-C')), takesOver: true }));

    await nodeA.beat({ callId: CALL_ID, userId: USER_ID, socketId: 'socket-B' });

    expect(holderIn(shared.values)).toBe('socket-C');
  });
});

describe("createCallDeviceHolders — une jointure sans preuve d'intention ne reprend pas l'appel (#24484)", () => {
  const answered = async () => {
    const shared = flakyStore();
    const time = clock(0);
    const holders = createCallDeviceHolders({ store: shared.store, now: time.now });
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    return { shared, time, holders };
  };

  it("l'appareil qui ne fait que sonner, né après le décroché, entre sans prendre l'appel au détenteur présent", async () => {
    const { shared, holders } = await answered();
    const ringingLate = claim('socket-late', { io: ioListing(present('socket-A', 'socket-late')) });

    expect(await holders.refusesJoin(ringingLate)).toBe(false);
    expect(holderIn(shared.values)).toBe('socket-A');
    expect(holders.wasTakenFrom({ callId: CALL_ID, userId: USER_ID, socketId: 'socket-A' })).toBe(false);
  });

  it('au-delà de la fenêtre aussi : le temps écoulé ne prouve aucun geste', async () => {
    const { shared, time, holders } = await answered();
    time.advance(LOSING_DEVICE_WINDOW_MS + 1);

    expect(await holders.refusesJoin(claim('socket-B'))).toBe(false);
    expect(holderIn(shared.values)).toBe('socket-A');
  });

  it("une jointure née d'un geste reprend l'appel au détenteur présent", async () => {
    const { shared, time, holders } = await answered();
    time.advance(LOSING_DEVICE_WINDOW_MS + 1);

    expect(await holders.refusesJoin(claim('socket-B', { takesOver: true }))).toBe(false);
    expect(holderIn(shared.values)).toBe('socket-B');
  });

  it('le détenteur parti, la jointure sans preuve prend la tenue vacante : personne ne la perd', async () => {
    const { shared, holders } = await answered();

    expect(await holders.refusesJoin(claim('socket-back', { io: ioListing(present('socket-back')) }))).toBe(false);
    expect(holderIn(shared.values)).toBe('socket-back');
  });

  it("la salle illisible ne dépossède personne : sans preuve, la tenue reste où elle est", async () => {
    const { shared, holders } = await answered();
    const failing = ioListing(async () => { throw new Error('adapter down'); });

    expect(await holders.refusesJoin(claim('socket-B', { io: failing }))).toBe(false);
    expect(holderIn(shared.values)).toBe('socket-A');
  });
});

describe("createCallDeviceHolders — l'appel repris à un appareil (#26247)", () => {
  const room = ioListing(present('socket-A', 'socket-B'));
  const seat = (socketId: string, userId: string = USER_ID) => ({ io: room, callId: CALL_ID, userId, socketId });

  const takenByB = async () => {
    const time = clock(0);
    const store = new RedisCacheStore('');
    const holding = createCallDeviceHolders({ store, now: time.now });
    const other = createCallDeviceHolders({ store, now: time.now });
    await holding.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    time.advance(LOSING_DEVICE_WINDOW_MS + 1);
    await other.takeOver(seat('socket-B'), ['socket-A']);
    return { holding, other };
  };

  it("un raccroché de l'ancien tenant est refusé, sur le nœud qui a repris comme sur celui qui se croit encore tenant", async () => {
    const { holding, other } = await takenByB();

    expect(await holding.refusesHangup(seat('socket-A'))).toBe(true);
    expect(await other.refusesHangup(seat('socket-A'))).toBe(true);
    expect(await holding.refusesHangup(seat('socket-B'))).toBe(false);
    expect(holding.wasTakenFrom(seat('socket-A'))).toBe(true);
    expect(holding.wasTakenFrom(seat('socket-B'))).toBe(false);
  });

  it("une offre de l'ancien tenant est refusée sur le nœud qui se croit encore tenant : elle relit le magasin", async () => {
    const { holding } = await takenByB();

    expect(await holding.refusesSignal(claim('socket-A', { io: room }))).toBe(true);
    expect(holding.wasTakenFrom(seat('socket-A'))).toBe(true);
    expect(await holding.refusesSignal(claim('socket-B', { io: room }))).toBe(false);
  });

  it("une offre de l'initiateur dépossédé sur un autre nœud est refusée", async () => {
    const store = new RedisCacheStore('');
    const stale = createCallDeviceHolders({ store, now: clock(0).now });
    await createCallDeviceHolders({ store, now: clock(0).now }).takeOver(seat('socket-B', CALLER_ID), ['socket-A']);

    expect(await stale.refusesSignal(claim('socket-A', { userId: CALLER_ID, io: room }))).toBe(true);
    expect(await stale.refusesSignal(claim('socket-B', { userId: CALLER_ID, io: room }))).toBe(false);
  });

  it("une réponse SDP de l'ancien tenant ne lui rend pas l'appel, même sur le nœud qui se croit encore tenant", async () => {
    const { holding, other } = await takenByB();

    expect(await holding.refusesAnswer({ ...claim('socket-A', { io: room }), alreadyAnswered: true })).toBe(true);
    expect(await other.refusesHangup(seat('socket-A'))).toBe(true);
    expect(await other.refusesHangup(seat('socket-B'))).toBe(false);
  });

  it("une réponse SDP de l'initiateur dépossédé est refusée, celle du repreneur passe", async () => {
    const store = new RedisCacheStore('');
    const stale = createCallDeviceHolders({ store, now: clock(0).now });
    await createCallDeviceHolders({ store, now: clock(0).now }).takeOver(seat('socket-B', CALLER_ID), ['socket-A']);

    expect(await stale.refusesAnswer({ ...claim('socket-A', { userId: CALLER_ID, io: room }), alreadyAnswered: true })).toBe(true);
    expect(await stale.refusesAnswer({ ...claim('socket-B', { userId: CALLER_ID, io: room }), alreadyAnswered: true })).toBe(false);
  });

  it("repreneur disparu : l'ancien tenant raccroche de nouveau", async () => {
    const { other } = await takenByB();

    expect(await other.refusesHangup({ ...seat('socket-A'), io: ioListing(present('socket-A')) })).toBe(false);
  });

  it("l'initiateur, sans tenue, n'est dépossédé que par une reprise", async () => {
    const holders = inMemory(clock(0).now);
    expect(await holders.refusesHangup(seat('socket-A', CALLER_ID))).toBe(false);

    await holders.takeOver(seat('socket-B', CALLER_ID), ['socket-A']);

    expect(await holders.refusesHangup(seat('socket-A', CALLER_ID))).toBe(true);
    expect(await holders.refusesSignal(claim('socket-A', { userId: CALLER_ID, io: room }))).toBe(true);
    expect(await holders.refusesSignal(claim('socket-B', { userId: CALLER_ID, io: room }))).toBe(false);
  });

  it('une éviction qui ne retire personne ne désigne rien', async () => {
    const holders = inMemory(clock(0).now);
    await holders.takeOver(seat('socket-B', CALLER_ID), []);

    expect(await holders.refusesHangup(seat('socket-A', CALLER_ID))).toBe(false);
  });

  it('magasin muet : la reprise tient sur ce nœud', async () => {
    const shared = flakyStore();
    const holders = createCallDeviceHolders({ store: shared.store });
    shared.state.down = true;
    await holders.takeOver(seat('socket-B'), ['socket-A']);

    expect(await holders.refusesHangup(seat('socket-A'))).toBe(true);
  });
});

describe("createCallDeviceHolders — qui devient détenteur sort des dépossédés (#26714)", () => {
  const back = ioListing(present('socket-A'));
  const seat = (socketId: string, userId: string = USER_ID) => ({ io: back, callId: CALL_ID, userId, socketId });

  /** socket-B a repris l'appel à socket-A, puis a quitté la salle. */
  const takenThenGone = async (userId: string = USER_ID, shared = flakyStore()) => {
    const time = clock(0);
    const holders = createCallDeviceHolders({ store: shared.store, now: time.now });
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    time.advance(LOSING_DEVICE_WINDOW_MS + 1);
    await holders.takeOver(seat('socket-B', userId), ['socket-A']);
    expect(holders.wasTakenFrom(seat('socket-A', userId))).toBe(true);
    return { holders, shared };
  };

  const expectHolderAgain = async (
    holders: ReturnType<typeof createCallDeviceHolders>,
    shared: ReturnType<typeof flakyStore>,
    userId: string = USER_ID
  ) => {
    const getStrict = jest.spyOn(shared.store, 'getStrict');
    expect(await holders.refusesSignal({ ...claim('socket-A', { io: back, userId }), candidate: true })).toBe(false);
    expect(getStrict).not.toHaveBeenCalled();
    expect(holders.wasTakenFrom(seat('socket-A', userId))).toBe(false);
  };

  it('dépossédée, repreneur parti, elle rejoint : ses candidats sont admis sans lecture, sa sortie n’est plus une reprise', async () => {
    const { holders, shared } = await takenThenGone();

    expect(await holders.refusesJoin(claim('socket-A', { io: back }))).toBe(false);

    await expectHolderAgain(holders, shared);
    expect(holderIn(shared.values)).toBe('socket-A');
    expect(JSON.parse([...shared.values.values()][0]!).dispossessed).toEqual([]);
  });

  it('magasin muet à la rejointe : le repli mémoire la sort aussi de la liste', async () => {
    const { holders, shared } = await takenThenGone();
    shared.state.down = true;

    expect(await holders.refusesJoin(claim('socket-A', { io: back }))).toBe(false);

    await expectHolderAgain(holders, shared);
  });

  it('reprise sans personne à écarter : la tenue lui revient et elle sort de la liste', async () => {
    const { holders, shared } = await takenThenGone(CALLER_ID);

    await holders.takeOver(seat('socket-A', CALLER_ID), []);

    await expectHolderAgain(holders, shared, CALLER_ID);
    expect(await holders.refusesHangup(seat('socket-A', CALLER_ID))).toBe(false);
  });

  it('reprise sans personne à écarter, le repreneur encore connecté ailleurs : la dépossédée reste muette', async () => {
    const shared = flakyStore();
    const time = clock(0);
    const both = ioListing(present('socket-A', 'socket-B'));
    const holders = createCallDeviceHolders({ store: shared.store, now: time.now });
    await holders.takeOver({ io: both, callId: CALL_ID, userId: CALLER_ID, socketId: 'socket-B' }, ['socket-A']);

    await holders.takeOver({ io: both, callId: CALL_ID, userId: CALLER_ID, socketId: 'socket-A' }, []);

    expect(holders.wasTakenFrom({ callId: CALL_ID, userId: CALLER_ID, socketId: 'socket-A' })).toBe(true);
    expect(await holders.refusesSignal(claim('socket-A', { userId: CALLER_ID, io: both }))).toBe(true);
    expect(await holders.refusesHangup({ io: both, callId: CALL_ID, userId: CALLER_ID, socketId: 'socket-A' })).toBe(true);
    expect(await holders.refusesSignal(claim('socket-B', { userId: CALLER_ID, io: both }))).toBe(false);
  });

  it('reprise sans personne à écarter, salle du compte illisible : rien ne se reprend sur un doute', async () => {
    const shared = flakyStore();
    const both = ioListing(present('socket-A', 'socket-B'));
    const failing = ioListing(async () => { throw new Error('adapter down'); });
    const holders = createCallDeviceHolders({ store: shared.store, now: clock(0).now });
    await holders.takeOver({ io: both, callId: CALL_ID, userId: CALLER_ID, socketId: 'socket-B' }, ['socket-A']);

    await holders.takeOver({ io: failing, callId: CALL_ID, userId: CALLER_ID, socketId: 'socket-A' }, []);

    expect(holders.wasTakenFrom({ callId: CALL_ID, userId: CALLER_ID, socketId: 'socket-A' })).toBe(true);
  });

  it('reprise sans personne à écarter par une socket jamais dépossédée : rien ne bouge', async () => {
    const shared = flakyStore();
    const holders = createCallDeviceHolders({ store: shared.store, now: clock(0).now });
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });

    await holders.takeOver(seat('socket-C'), []);

    expect(holderIn(shared.values)).toBe('socket-A');
  });

  it('une tenue écrite par un nœud d’avant ne dit pas le détenteur dépossédé', async () => {
    const shared = flakyStore();
    shared.values.set(
      `call:device-holder:${CALL_ID}:${USER_ID}`,
      JSON.stringify({ holder: 'socket-A', claimedAt: 0, losers: [], dispossessed: ['socket-A'] })
    );
    const holders = createCallDeviceHolders({ store: shared.store, now: clock(LOSING_DEVICE_WINDOW_MS + 1).now });
    await holders.refusesJoin(claim('socket-A', { io: back }));

    await expectHolderAgain(holders, shared);
  });
});

describe("createCallDeviceHolders — une jointure sans preuve à côté du détenteur ne s'annonce pas (#26717)", () => {
  const beside = (socketId: string, inRoom: FetchSockets = present('socket-A', socketId)) =>
    ({ io: ioListing(inRoom), callId: CALL_ID, userId: USER_ID, socketId });
  const answeredOn = async (holders: ReturnType<typeof createCallDeviceHolders>) => {
    await holders.refusesAnswer({ ...claim('socket-A'), alreadyAnswered: false });
    return holders;
  };

  it('le détenteur est dans la salle et la fenêtre court : la jointure se tait', async () => {
    const holders = await answeredOn(inMemory(clock(0).now));

    expect(await holders.joinsBesideHolder(beside('socket-iphone'))).toBe(true);
  });

  it("le détenteur lui-même, personne n'ayant décroché, le détenteur sorti de la salle : l'arrivée s'annonce", async () => {
    const holders = await answeredOn(inMemory(clock(0).now));

    expect(await holders.joinsBesideHolder(beside('socket-A'))).toBe(false);
    expect(await inMemory(clock(0).now).joinsBesideHolder(beside('socket-iphone'))).toBe(false);
    expect(await holders.joinsBesideHolder(beside('socket-iphone', present('socket-iphone')))).toBe(false);
  });

  it("passé la fenêtre, la jointure est un geste : elle s'annonce", async () => {
    const time = clock(0);
    const holders = await answeredOn(inMemory(time.now));
    time.advance(LOSING_DEVICE_WINDOW_MS + 1);

    expect(await holders.joinsBesideHolder(beside('socket-iphone'))).toBe(false);
  });

  it("une salle illisible ne prouve pas la présence : l'arrivée s'annonce, comme avant #26717", async () => {
    const holders = await answeredOn(inMemory(clock(0).now));
    const failing: FetchSockets = async () => { throw new Error('adapter down'); };

    expect(await holders.joinsBesideHolder(beside('socket-iphone', failing))).toBe(false);
  });

  it('magasin muet : ce que ce nœud sait de la tenue fait foi', async () => {
    const shared = flakyStore();
    const holders = await answeredOn(createCallDeviceHolders({ store: shared.store, now: clock(0).now }));
    shared.state.down = true;

    expect(await holders.joinsBesideHolder(beside('socket-iphone'))).toBe(true);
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

describe('#26712 — le retour d’un autre appareil après une reprise par geste', () => {
  const hands = (userAgent: string, issued: number) => ({ issued, headers: { 'user-agent': userAgent } });
  const laptop = hands('laptop', 10);
  const phone = hands('phone', 0);
  const socketsOf = (...entries: ReadonlyArray<readonly [string, ReturnType<typeof hands>]>): FetchSockets =>
    async () => entries.map(([id, handshake]) => ({ id, handshake }));
  const seat = (socketId: string, handshake: ReturnType<typeof hands>, fetchSockets: FetchSockets) =>
    ({ io: ioListing(fetchSockets), callId: CALL_ID, userId: USER_ID, socketId, handshake });
  const both = socketsOf(['socket-phone', phone], ['socket-back', laptop]);
  /** Au moment du geste, l'ordinateur coupé n'est pas revenu : seul le téléphone est là. */
  const phoneAlone = socketsOf(['socket-phone', phone]);
  /** L'ordinateur tenait l'appel, sa socket a coupé, puis le téléphone l'a pris par un geste. */
  const cutThenChosen = async (holders = inMemory(clock(5).now)) => {
    await holders.refusesAnswer({ ...claim('socket-laptop'), alreadyAnswered: false });
    await holders.noteCut(seat('socket-laptop', hands('laptop', 0), both));
    await holders.choose(seat('socket-phone', phone, phoneAlone));
    return holders;
  };
  /** Le téléphone a pris l'appel par un geste à un ordinateur encore connecté : aucune coupure. */
  const chosenOverConnected = async (holders = inMemory(clock(5).now)) => {
    await holders.refusesAnswer({ ...claim('socket-laptop'), alreadyAnswered: false });
    await holders.choose(seat('socket-phone', phone, socketsOf(['socket-phone', phone], ['socket-laptop', hands('laptop', 0)])));
    return holders;
  };

  it('refuse le retour de l’appareil coupé, et cette socket ne signale plus rien', async () => {
    const holders = await cutThenChosen();

    expect(await holders.refusesReturn(seat('socket-back', laptop, both))).toBe(true);
    expect(holders.wasTakenFrom({ callId: CALL_ID, userId: USER_ID, socketId: 'socket-back' })).toBe(true);
    expect(await holders.refusesSignal(claim('socket-back', { io: ioListing(both) }))).toBe(true);
  });

  it('#9223 — le revenant RECONNU n’est écarté qu’une fois par socket : sa jointure sans marque suivante est un geste (iOS « Rejoindre »), comme avant', async () => {
    const holders = await cutThenChosen();
    expect(await holders.refusesReturn(seat('socket-back', laptop, both))).toBe(true);

    expect(await holders.refusesReturn(seat('socket-back', laptop, both))).toBe(false);
    expect(holders.wasTakenFrom({ callId: CALL_ID, userId: USER_ID, socketId: 'socket-back' })).toBe(false);
  });

  it('un retour DÉCLARÉ reste écarté à chaque jointure de la socket : seul le retour de socket le déclare', async () => {
    const holders = await cutThenChosen();
    expect(await holders.refusesReturn({ ...seat('socket-back', laptop, both), mediaConnectionKept: true })).toBe(true);

    expect(await holders.refusesReturn({ ...seat('socket-back', laptop, both), mediaConnectionKept: true })).toBe(true);
  });

  it('une socket NEUVE du revenant reconnu est de nouveau écartée : une seconde coupure ne reprend pas l’appel', async () => {
    const holders = await cutThenChosen();
    expect(await holders.refusesReturn(seat('socket-back', laptop, both))).toBe(true);

    expect(await holders.refusesReturn(seat('socket-back-2', laptop, socketsOf(['socket-phone', phone], ['socket-back-2', laptop])))).toBe(true);
  });

  it('refuse un retour DÉCLARÉ (média gardé) même sans coupure vue', async () => {
    const holders = await chosenOverConnected();

    expect(await holders.refusesReturn({ ...seat('socket-back', laptop, both), mediaConnectionKept: true })).toBe(true);
  });

  it('#9223 — sans coupure vue, une jointure sans marque garde le comportement d’avant : c’est peut-être un geste d’un client qui ne marque pas les siens', async () => {
    const holders = await chosenOverConnected();

    expect(await holders.refusesReturn(seat('socket-back', laptop, both))).toBe(false);
  });

  it.each([
    ['une socket ouverte avant la reprise (un geste d’un client d’avant)', hands('laptop', 1), both],
    ['l’appareil choisi lui-même, reconnecté', hands('phone', 10), both],
    ['un autre appareil que celui qui a coupé', hands('tablet', 10), socketsOf(['socket-phone', phone], ['socket-back', hands('tablet', 10)])],
    ['l’appareil choisi absent de la salle', laptop, socketsOf(['socket-back', laptop])],
    ['une salle illisible', laptop, async () => { throw new Error('adapter down'); }],
  ])('n’écarte pas %s', async (_label, handshake, fetchSockets) => {
    const holders = await cutThenChosen();

    expect(await holders.refusesReturn(seat('socket-back', handshake, fetchSockets))).toBe(false);
  });

  it('la coupure d’une socket qui ne tenait pas l’appel ne désigne personne', async () => {
    const holders = inMemory(clock(5).now);
    await holders.refusesAnswer({ ...claim('socket-laptop'), alreadyAnswered: false });
    await holders.noteCut(seat('socket-laptop-2', hands('laptop', 0), both));
    await holders.choose(seat('socket-phone', phone, phoneAlone));

    expect(await holders.refusesReturn(seat('socket-back', laptop, both))).toBe(false);
  });

  it('#9223 — l’appareil coupé revenu AVANT le geste en a été écarté connecté : il n’est pas retenu', async () => {
    const holders = inMemory(clock(5).now);
    await holders.refusesAnswer({ ...claim('socket-laptop'), alreadyAnswered: false });
    await holders.noteCut(seat('socket-laptop', hands('laptop', 0), both));
    await holders.choose(seat('socket-phone', phone, socketsOf(['socket-phone', phone], ['socket-laptop-back', hands('laptop', 3)])));

    expect(await holders.refusesReturn(seat('socket-back', laptop, both))).toBe(false);
  });

  it('un compte illisible au moment du geste ne retient personne', async () => {
    const holders = inMemory(clock(5).now);
    await holders.refusesAnswer({ ...claim('socket-laptop'), alreadyAnswered: false });
    await holders.noteCut(seat('socket-laptop', hands('laptop', 0), both));
    await holders.choose(seat('socket-phone', phone, async () => { throw new Error('adapter down'); }));

    expect(await holders.refusesReturn(seat('socket-back', laptop, both))).toBe(false);
  });

  it('l’appareil coupé reste un revenant quand un autre a pris l’appel entre la coupure et le geste', async () => {
    const holders = inMemory(clock(5).now);
    await holders.refusesAnswer({ ...claim('socket-laptop'), alreadyAnswered: false });
    await holders.noteCut(seat('socket-laptop', hands('laptop', 0), both));
    await holders.takeOver({ io: ioListing(both), callId: CALL_ID, userId: USER_ID, socketId: 'socket-tablet' }, ['socket-other']);
    await holders.choose(seat('socket-phone', phone, phoneAlone));

    expect(await holders.refusesReturn(seat('socket-back', laptop, both))).toBe(true);
  });

  it('un second geste, l’appareil coupé toujours absent, le retient encore', async () => {
    const holders = await cutThenChosen();
    const tablet = hands('tablet', 0);
    await holders.choose(seat('socket-tablet', tablet, socketsOf(['socket-phone', phone], ['socket-tablet', tablet])));

    expect(await holders.refusesReturn(seat('socket-back', laptop, socketsOf(['socket-tablet', tablet], ['socket-back', laptop])))).toBe(true);
  });

  it('sans geste, personne n’est tenu pour un revenant', async () => {
    const holders = inMemory(clock(5).now);
    await holders.refusesAnswer({ ...claim('socket-laptop'), alreadyAnswered: false });
    await holders.noteCut(seat('socket-laptop', hands('laptop', 0), both));

    expect(await holders.refusesReturn(seat('socket-back', laptop, both))).toBe(false);
  });

  it('le choix survit à une nouvelle prise de l’appel sans geste', async () => {
    const holders = await cutThenChosen();
    await holders.takeOver({ io: ioListing(both), callId: CALL_ID, userId: USER_ID, socketId: 'socket-phone-2' }, ['socket-phone']);

    expect(await holders.refusesReturn(seat('socket-back', laptop, socketsOf(['socket-phone-2', phone], ['socket-back', laptop])))).toBe(true);
  });

  it('la coupure, le choix et le retour se lisent chacun sur un autre nœud, par le magasin partagé', async () => {
    const shared = flakyStore();
    const node = () => createCallDeviceHolders({ store: shared.store, now: clock(5).now });
    const [cutHere, chosenThere, backElsewhere] = [node(), node(), node()];
    await cutHere.refusesAnswer({ ...claim('socket-laptop'), alreadyAnswered: false });
    await cutHere.noteCut(seat('socket-laptop', hands('laptop', 0), both));
    await chosenThere.choose(seat('socket-phone', phone, phoneAlone));

    expect(await backElsewhere.refusesReturn(seat('socket-back', laptop, both))).toBe(true);
  });
});
