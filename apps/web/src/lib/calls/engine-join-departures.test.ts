import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, PEER } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * LE DÉPART DÛ PAR UNE JOINTURE (#22438, #22437) : deux jointures abandonnées
 * du même appel ne quittent la passerelle qu'une fois, et un accusé de
 * `call:join` perdu sans raccroché ferme la participation qu'il a pu créer.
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

const JOINED = { success: true, data: { callSession: { participants: [{ userId: PEER, participantId: 'p-peer', username: 'amina', displayName: 'Amina' }] }, iceServers: [] } };
const REFUSED = { success: false, error: { code: 'CALL_FULL' } };

const departures = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END || event === CLIENT_EVENTS.CALL_LEAVE);

const twoAbandonedJoins = async (first: unknown, second: unknown, order: 'in-order' | 'reversed') => {
  const acks = ackQueue(2);
  const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
  const joinedFirst = h.engine.join({ ...DIRECT, callId: 'call-7' });
  await flush();
  h.engine.hangup();
  h.engine.dismiss();
  const joinedSecond = h.engine.join({ ...DIRECT, callId: 'call-7' });
  await flush();
  h.engine.hangup();
  const [early, late] = order === 'in-order' ? [0, 1] : [1, 0];
  acks.pending[early]?.resolve(early === 0 ? first : second);
  await flush();
  acks.pending[late]?.resolve(late === 0 ? first : second);
  await Promise.all([joinedFirst, joinedSecond]);
  await flush();
  return h;
};

describe('deux jointures abandonnées du même appel (#22438)', () => {
  test('raccroché, fermé, rejoint puis raccroché avant les deux accusés : un seul call:end', async () => {
    const h = await twoAbandonedJoins(JOINED, JOINED, 'in-order');
    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
    expect(h.heartbeats()).toBe(0);
  });

  test('les accusés reviennent dans l’ordre inverse : un seul call:end', async () => {
    const h = await twoAbandonedJoins(JOINED, JOINED, 'reversed');
    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('la seconde jointure refusée après une première admise : le départ dû part quand même, une fois', async () => {
    const h = await twoAbandonedJoins(JOINED, REFUSED, 'in-order');
    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('les deux jointures refusées : aucun départ', async () => {
    const h = await twoAbandonedJoins(REFUSED, REFUSED, 'in-order');
    expect(departures(h.requested)).toHaveLength(0);
  });
});
