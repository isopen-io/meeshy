import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, PEER, stream, track } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * LES BORDS DU RACCROCHÉ AVANT L'ACCUSÉ DE `call:join` (#22196), relevés en QA :
 * une fin servie par la passerelle pendant l'attente, un appel en attente
 * décroché pendant l'attente, une rejointe du même appel par un autre chemin
 * que celui abandonné, et le moteur démonté pendant l'attente.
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
const RINGING_AGAIN = { callId: 'call-7', conversationId: 'c-1', mode: 'p2p', type: 'audio', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] };
const WAITING = { callId: 'call-9', conversationId: 'c-2', mode: 'p2p', type: 'audio', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] };

const departures = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END || event === CLIENT_EVENTS.CALL_LEAVE);
const joins = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_JOIN);

describe('raccroché avant l’accusé de call:join — les bords', () => {
  /**
   * **CE TÉMOIN ATTENDAIT « aucun départ », ET LA PRÉMISSE ÉTAIT FAUSSE** (#23443,
   * audit adversarial). Elle disait : la passerelle a terminé l'appel, donc elle a déjà
   * fermé la participation. Or **un accusé POSITIF signifie que la jointure a été
   * ADMISE** — la passerelle a créé la ligne et rejoint la room — et elle ne pouvait pas
   * fermer une participation qui n'existait pas encore.
   *
   * Ce cas n'est pas contradictoire : `call:ended` est diffusé en chemin RAPIDE, avant
   * l'écriture terminale, et la transaction de jointure est gardée par la `version` que
   * tout rédacteur terminal incrémente. Un accusé positif prouve donc que la session
   * n'était PAS encore terminale à cet instant. La participation existe, et elle se
   * quitte — une fois, après l'accusé.
   *
   * Le cas où la passerelle a VRAIMENT fini garde son « aucun départ » : il se reconnaît
   * à l'accusé `CALL_ENDED`, et c'est le témoin suivant.
   */
  test('la passerelle finit l’appel pendant l’attente, mais l’accusé est POSITIF : la participation admise est quittée, sans rallumer battement ni session', async () => {
    const ack = deferred<unknown>();
    const microphone = track('audio');
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack.promise }, acquireMedia: async () => stream([microphone]) });
    const joined = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();

    h.engine.handle(SERVER_EVENTS.CALL_ENDED, { callId: 'call-7', duration: 0, endedBy: PEER, reason: 'completed' });
    expect(h.call()?.phase).toMatchObject({ kind: 'ended' });
    ack.resolve(JOINED);
    await joined;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
    expect(h.heartbeats()).toBe(0);
    expect(microphone.readyState).toBe('ended');
    expect(h.call()?.phase).toMatchObject({ kind: 'ended' });
    expect(Object.keys(h.call()?.members ?? {})).toEqual([]);
  });

  test('la passerelle finit l’appel pendant l’attente ET le PROUVE par son accusé : aucun départ', async () => {
    const ack = deferred<unknown>();
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack.promise } });
    const joined = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();

    h.engine.handle(SERVER_EVENTS.CALL_ENDED, { callId: 'call-7', duration: 0, endedBy: PEER, reason: 'completed' });
    ack.resolve({ success: false, error: { code: 'CALL_ENDED', endReason: 'completed' } });
    await joined;

    expect(departures(h.requested)).toHaveLength(0);
    expect(h.heartbeats()).toBe(0);
  });

  test('décrocher l’appel en attente pendant l’attente : la jointure abandonnée part une fois après son accusé, le nouvel appel reste intact', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, WAITING);
    expect(h.store.getState().waiting?.callId).toBe('call-9');

    const second = h.engine.answerWaiting();
    await flush();
    h.advance(500);
    await flush();
    expect(departures(h.requested)).toHaveLength(0);
    expect(joins(h.requested).map(([, payload]) => (payload as { callId: string }).callId)).toEqual(['call-7', 'call-9']);

    acks.pending[0]?.resolve(JOINED);
    await first;
    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
    expect(h.call()).toMatchObject({ callId: 'call-9', phase: { kind: 'connecting' } });

    acks.pending[1]?.resolve(JOINED);
    await second;
    expect(departures(h.requested)).toHaveLength(1);
    expect(h.call()).toMatchObject({ callId: 'call-9' });
    expect(h.heartbeats()).toBe(1);
  });

  test('rejoindre le même appel par « Appeler » (joinLive) pendant l’attente : l’accusé abandonné ne quitte pas la nouvelle jointure', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable }, activeCallId: 'call-7' });
    const first = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    h.engine.hangup();
    h.engine.dismiss();
    const second = h.engine.start(DIRECT);
    await flush();
    expect(joins(h.requested)).toHaveLength(2);

    acks.pending[0]?.resolve(JOINED);
    await first;
    expect(departures(h.requested)).toHaveLength(0);

    acks.pending[1]?.resolve(JOINED);
    await second;
    expect(departures(h.requested)).toHaveLength(0);
    expect(h.call()).toMatchObject({ callId: 'call-7', phase: { kind: 'connecting' } });
    expect(h.heartbeats()).toBe(1);
  });

  test('décrocher une nouvelle sonnerie du même appel pendant que le micro s’ouvre : l’accusé abandonné ne ferme pas l’appel qu’on rejoint', async () => {
    const acks = ackQueue(2);
    const microphone = deferred<MediaStream>();
    let acquisitions = 0;
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable }, acquireMedia: async () => (++acquisitions === 1 ? stream([track('audio')]) : microphone.promise) });
    const first = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    h.engine.hangup();
    h.engine.dismiss();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, RINGING_AGAIN);
    const accepted = h.engine.accept();
    await flush();

    acks.pending[0]?.resolve(JOINED);
    await first;
    expect(departures(h.requested)).toHaveLength(0);

    microphone.resolve(stream([track('audio')]));
    await flush();
    acks.pending[1]?.resolve(JOINED);
    await accepted;
    expect(departures(h.requested)).toHaveLength(0);
    expect(joins(h.requested)).toHaveLength(2);
    expect(h.call()).toMatchObject({ callId: 'call-7', phase: { kind: 'connecting' } });
    expect(h.heartbeats()).toBe(1);
  });

  test('le moteur démonté pendant l’attente : l’accusé tardif ne rallume aucun battement', async () => {
    const ack = deferred<unknown>();
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack.promise } });
    const joined = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();

    h.engine.dispose();
    ack.resolve(JOINED);
    await joined;

    expect(h.heartbeats()).toBe(0);
    expect(h.call()).toBeNull();
  });
});
