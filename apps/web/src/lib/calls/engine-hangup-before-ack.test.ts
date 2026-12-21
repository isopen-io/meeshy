import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, stream, track, type FakeTrack } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';
import { OUTGOING_RING_TIMEOUT_MS } from './engine';

/**
 * UN RACCROCHÉ AVANT L'ACCUSÉ DE `call:initiate` (#3575). L'appelant ne
 * connaît le `callId` qu'à l'accusé : s'il raccroche avant, la passerelle a
 * déjà ouvert une session et fait sonner l'appelé. Le moteur doit alors
 * fermer CETTE session dès que l'accusé la nomme — un seul `call:end`, aucune
 * sonnerie de retour, aucun battement — sinon l'appelé sonne dans le vide.
 */

afterEach(() => resetCallTransportForTests());

const INITIATED = { success: true, data: { callId: 'call-1', mode: 'p2p', iceServers: [] } };

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
};

const ends = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END);

describe('raccroché pendant l’attente de l’accusé de call:initiate', () => {
  test('l’accusé arrivé après le raccroché ferme la session nommée par UN seul call:end', async () => {
    const ack = deferred<unknown>();
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_INITIATE]: ack.promise } });
    const started = h.engine.start(DIRECT);
    await flush();
    expect(h.names(h.requested)).toEqual([CLIENT_EVENTS.CALL_INITIATE]);

    h.engine.hangup();
    expect(ends(h.requested)).toHaveLength(0);
    ack.resolve(INITIATED);
    await started;

    expect(ends(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-1' }]]);
    expect(h.call()?.phase).toMatchObject({ kind: 'ended', reason: 'local' });
    expect(h.tones).not.toContain('start:ringback');

    h.advance(OUTGOING_RING_TIMEOUT_MS);
    expect(ends(h.requested)).toHaveLength(1);
  });

  test('même quand l’écran de fin a déjà disparu, l’appel n’est pas rallumé et part en UN call:end', async () => {
    const ack = deferred<unknown>();
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_INITIATE]: ack.promise } });
    const started = h.engine.start(DIRECT);
    await flush();

    h.engine.hangup();
    h.advance(60_000);
    expect(h.call()).toBeNull();
    ack.resolve(INITIATED);
    await started;

    expect(ends(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-1' }]]);
    expect(h.call()).toBeNull();
    expect(h.tones).not.toContain('start:ringback');
    h.advance(OUTGOING_RING_TIMEOUT_MS);
    expect(ends(h.requested)).toHaveLength(1);
  });

  test('un accusé de refus après le raccroché n’émet aucun call:end (aucune session à fermer)', async () => {
    const ack = deferred<unknown>();
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_INITIATE]: ack.promise } });
    const started = h.engine.start(DIRECT);
    await flush();

    h.engine.hangup();
    ack.resolve({ success: false, error: { code: 'NOT_A_PARTICIPANT' } });
    await started;

    expect(ends(h.requested)).toHaveLength(0);
    expect(h.call()?.phase).toMatchObject({ kind: 'ended', reason: 'local' });
  });

  test('un raccroché sans attente d’accusé garde son unique call:end (non-régression)', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.hangup();
    expect(ends(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-1' }]]);
  });
});

describe('raccroché pendant l’ouverture du micro, avant tout call:initiate', () => {
  test('aucun call:initiate ne part et le micro obtenu après coup est rendu', async () => {
    const microphone = track('audio');
    const media = deferred<MediaStream>();
    const h = harness({ acquireMedia: () => media.promise });
    const started = h.engine.start(DIRECT);
    await flush();

    h.engine.hangup();
    media.resolve(stream([microphone]));
    await started;

    expect(h.requested).toHaveLength(0);
    expect(h.names(h.emitted)).not.toContain(CLIENT_EVENTS.CALL_FORCE_LEAVE);
    expect((microphone as FakeTrack).readyState).toBe('ended');
  });
});
