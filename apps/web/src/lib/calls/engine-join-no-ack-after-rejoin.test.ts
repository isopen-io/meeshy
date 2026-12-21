import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * UN ACCUSÉ PERDU DANS UNE SUITE DE JOINTURES DU MÊME APPEL (#22437). Une
 * rejointe admise puis raccrochée a déjà quitté l'appel : l'accusé perdu de la
 * jointure abandonnée avant elle ne le requitte pas. Une jointure suivante
 * perdue, elle, a pu être admise de nouveau : elle doit son propre départ.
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

const departures = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END || event === CLIENT_EVENTS.CALL_LEAVE);

const abandonThenRejoinAndHangUp = async (h: ReturnType<typeof harness>, acks: ReturnType<typeof ackQueue>) => {
  const first = h.engine.join({ ...DIRECT, callId: 'call-7' });
  await flush();
  h.engine.hangup();
  h.engine.dismiss();
  const second = h.engine.join({ ...DIRECT, callId: 'call-7' });
  await flush();
  acks.pending[1]?.resolve(JOINED);
  await second;
  h.engine.hangup();
  return { first };
};

describe('accusé perdu après une rejointe admise puis raccrochée', () => {
  test('l’accusé perdu de la jointure abandonnée ne requitte pas : UN seul call:end', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const { first } = await abandonThenRejoinAndHangUp(h, acks);
    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);

    acks.pending[0]?.resolve(null);
    await first;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
    expect(h.heartbeats()).toBe(0);
  });

  test('une troisième jointure perdue doit son propre départ, après le dernier accusé', async () => {
    const acks = ackQueue(3);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const { first } = await abandonThenRejoinAndHangUp(h, acks);
    h.engine.dismiss();
    const third = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();

    acks.pending[2]?.resolve(null);
    await third;
    expect(h.call()?.phase ?? null).toMatchObject({ kind: 'ended', reason: 'failed', detail: 'NO_ACK' });
    expect(departures(h.requested)).toHaveLength(1);

    acks.pending[0]?.resolve(JOINED);
    await first;

    expect(departures(h.requested)).toEqual([
      [CLIENT_EVENTS.CALL_END, { callId: 'call-7' }],
      [CLIENT_EVENTS.CALL_END, { callId: 'call-7' }],
    ]);
    expect(h.heartbeats()).toBe(0);
  });
});
