import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, PEER } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * UN ACCUSÉ DE `call:join` PERDU SANS RACCROCHÉ (#22437). La passerelle a pu
 * admettre la jointure : l'appel finit en échec, et la participation qu'elle
 * a peut-être créée est quittée UNE fois par `call:end {callId}`, après le
 * dernier accusé de l'appel — comme une jointure abandonnée (#22196, #22438).
 */

afterEach(() => resetCallTransportForTests());

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
};

const ackQueue = (count: number) => {
  const pending = Array.from({ length: count }, () => deferred<unknown>());
  const queue = [...pending];
  const thenable = { then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => void queue.shift()?.promise.then(resolve, reject) };
  return { thenable, pending };
};

const JOINED = { success: true, data: { callSession: { participants: [] }, iceServers: [] } };
const CALL_ENDED = { success: false, error: { code: 'CALL_ENDED', endReason: 'completed' } };
/**
 * **LE CODE EST CELUI DE LA PASSERELLE, PAS SA PARAPHRASE** (#23458). Ce témoin
 * employait `NOT_PARTICIPANT`, que la passerelle ne rend JAMAIS — son code est
 * `NOT_A_PARTICIPANT` (`CALL_ERROR_CODES`, `packages/shared/types/call-error-codes.ts`).
 * Sous la loi de #23458, dont le défaut est « ce refus n'a rien prouvé, donc la ligne
 * peut-être écrite se quitte », la faute de frappe RETOURNE le verdict : un code inconnu
 * doit son départ, un `NOT_A_PARTICIPANT` n'en doit aucun. Le témoin affirmait donc une
 * propriété de la passerelle avec un code qu'elle ne produit pas, et il était vert.
 */
const NOT_A_PARTICIPANT = { success: false, error: { code: 'NOT_A_PARTICIPANT', message: 'x' } };
const RINGING = { callId: 'call-9', conversationId: 'c-1', mode: 'p2p', type: 'audio', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] };

const departures = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END || event === CLIENT_EVENTS.CALL_LEAVE);

type Path = { readonly name: string; readonly callId: string; readonly setup: (ack: unknown) => { readonly h: ReturnType<typeof harness>; readonly run: () => Promise<void> } };

const PATHS: readonly Path[] = [
  {
    name: 'rejoindre un appel en cours (joinExisting)',
    callId: 'call-7',
    setup: (ack) => {
      const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack } });
      return { h, run: () => h.engine.join({ ...DIRECT, callId: 'call-7' }) };
    },
  },
  {
    name: '« Appeler » une conversation dont l’appel est en cours (joinLive)',
    callId: 'call-7',
    setup: (ack) => {
      const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack }, activeCallId: 'call-7' });
      return { h, run: () => h.engine.start(DIRECT) };
    },
  },
  {
    name: 'décrocher un appel entrant (accept)',
    callId: 'call-9',
    setup: (ack) => {
      const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack } });
      h.engine.handle(SERVER_EVENTS.CALL_INITIATED, RINGING);
      return { h, run: () => h.engine.accept() };
    },
  },
];

for (const path of PATHS) describe(`accusé de call:join perdu sans raccroché — ${path.name}`, () => {
  test('UN seul call:end, aucun battement, l’appel finit en échec NO_ACK', async () => {
    const ack = deferred<unknown>();
    const { h, run } = path.setup(ack.promise);
    const running = run();
    await flush();
    expect(departures(h.requested)).toHaveLength(0);

    ack.resolve(null);
    await running;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: path.callId }]]);
    expect(h.heartbeats()).toBe(0);
    expect(h.call()?.phase ?? null).toMatchObject({ kind: 'ended', reason: 'failed', detail: 'NO_ACK' });

    h.advance(120_000);
    expect(departures(h.requested)).toHaveLength(1);
    expect(h.names(h.emitted)).not.toContain(CLIENT_EVENTS.CALL_HEARTBEAT);
  });

  test('un refus (NOT_A_PARTICIPANT) n’émet aucun départ', async () => {
    const ack = deferred<unknown>();
    const { h, run } = path.setup(ack.promise);
    const running = run();
    await flush();
    ack.resolve(NOT_A_PARTICIPANT);
    await running;

    expect(departures(h.requested)).toHaveLength(0);
    expect(h.call()?.phase ?? null).toMatchObject({ kind: 'ended', reason: 'failed', detail: 'NOT_A_PARTICIPANT' });
  });

  test('un refus CALL_ENDED n’émet aucun départ', async () => {
    const ack = deferred<unknown>();
    const { h, run } = path.setup(ack.promise);
    const running = run();
    await flush();
    ack.resolve(CALL_ENDED);
    await running;

    expect(departures(h.requested)).toHaveLength(0);
  });

  test('un accusé positif n’émet aucun départ et arme le battement', async () => {
    const ack = deferred<unknown>();
    const { h, run } = path.setup(ack.promise);
    const running = run();
    await flush();
    ack.resolve(JOINED);
    await running;

    expect(departures(h.requested)).toHaveLength(0);
    expect(h.heartbeats()).toBe(1);
  });

  test('un raccroché puis l’accusé perdu : toujours UN seul call:end', async () => {
    const ack = deferred<unknown>();
    const { h, run } = path.setup(ack.promise);
    const running = run();
    await flush();
    h.engine.hangup();
    ack.resolve(null);
    await running;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: path.callId }]]);
  });
});

describe('accusé perdu d’une rejointe, une jointure abandonnée du même appel encore en vol', () => {
  const abandonThenRejoin = async (h: ReturnType<typeof harness>) => {
    const first = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    h.engine.hangup();
    h.engine.dismiss();
    const second = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    return { first, second };
  };

  test('la rejointe perdue d’abord, l’abandonnée admise ensuite : UN call:end, après le dernier accusé', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const { first, second } = await abandonThenRejoin(h);

    acks.pending[1]?.resolve(null);
    await second;
    expect(departures(h.requested)).toHaveLength(0);
    expect(h.call()?.phase ?? null).toMatchObject({ kind: 'ended', reason: 'failed', detail: 'NO_ACK' });

    acks.pending[0]?.resolve(JOINED);
    await first;
    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
    expect(h.heartbeats()).toBe(0);
  });

  test('la rejointe perdue d’abord, l’abandonnée refusée ensuite : la rejointe peut avoir été admise, UN call:end', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const { first, second } = await abandonThenRejoin(h);

    acks.pending[1]?.resolve(null);
    await second;
    expect(departures(h.requested)).toHaveLength(0);

    acks.pending[0]?.resolve(NOT_A_PARTICIPANT);
    await first;
    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('les deux accusés perdus : UN seul call:end', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const { first, second } = await abandonThenRejoin(h);

    acks.pending[0]?.resolve(null);
    await first;
    acks.pending[1]?.resolve(null);
    await second;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });
});
