import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, PEER, stream, track, type FakeTrack } from '@/test-support/call-engine-harness';

import type { CameraEffectsPort } from './camera-effects';
import { resetCallTransportForTests } from './call-transport';

/**
 * LES COURSES DU RACCROCHÉ AVANT L'ACCUSÉ (#3575), vues par la QA : le
 * `call:end` tardif ne vise QUE la session que l'accusé de l'appel abandonné
 * nomme — jamais l'appel lancé ensuite, jamais l'appel d'autrui qu'un refus
 * `CALL_ALREADY_ACTIVE` désigne — et la caméra d'un appel abandonné est rendue
 * jusqu'à son traitement d'effets.
 */

afterEach(() => resetCallTransportForTests());

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
};

/* Un accusé par requête, dans l'ordre des requêtes : chaque `await` du transport consomme le suivant. */
const ackQueue = (count: number) => {
  const pending = Array.from({ length: count }, () => deferred<unknown>());
  const queue = [...pending];
  const thenable = { then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => void queue.shift()?.promise.then(resolve, reject) };
  return { thenable, pending };
};

const initiated = (callId: string) => ({ success: true, data: { callId, mode: 'p2p', iceServers: [] } });

const ends = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END);

describe('un accusé tardif face à l’appel suivant', () => {
  test('l’accusé de l’ancien appel arrivé APRÈS celui du nouveau ne ferme que l’ancienne session et laisse le nouvel appel sonner', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_INITIATE]: acks.thenable } });
    const first = h.engine.start(DIRECT);
    await flush();
    h.engine.hangup();
    const second = h.engine.start(DIRECT);
    await flush();
    expect(h.names(h.requested)).toEqual([CLIENT_EVENTS.CALL_INITIATE, CLIENT_EVENTS.CALL_INITIATE]);

    acks.pending[1]?.resolve(initiated('call-2'));
    await second;
    expect(h.call()).toMatchObject({ callId: 'call-2', phase: { kind: 'outgoing' } });
    const tonesBefore = h.tones.length;

    acks.pending[0]?.resolve(initiated('call-1'));
    await first;

    expect(ends(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-1' }]]);
    expect(h.call()).toMatchObject({ callId: 'call-2', phase: { kind: 'outgoing' } });
    expect(h.tones.slice(tonesBefore)).toEqual([]);
  });

  test('l’accusé de l’ancien appel arrivé AVANT celui du nouveau ne ferme que l’ancienne session', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_INITIATE]: acks.thenable } });
    const first = h.engine.start(DIRECT);
    await flush();
    h.engine.hangup();
    const second = h.engine.start(DIRECT);
    await flush();

    acks.pending[0]?.resolve(initiated('call-1'));
    await first;
    expect(ends(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-1' }]]);
    expect(h.call()).toMatchObject({ callId: null, phase: { kind: 'outgoing' } });

    acks.pending[1]?.resolve(initiated('call-2'));
    await second;
    expect(h.call()).toMatchObject({ callId: 'call-2', phase: { kind: 'outgoing' } });
    expect(h.tones).toContain('start:ringback');
    expect(ends(h.requested)).toHaveLength(1);
  });
});

describe('un refus tardif ne ferme jamais l’appel d’autrui', () => {
  test('CALL_ALREADY_ACTIVE après le raccroché : ni call:end ni call:join vers l’appel actif désigné', async () => {
    const acks = ackQueue(1);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_INITIATE]: acks.thenable } });
    const started = h.engine.start(DIRECT);
    await flush();
    h.engine.hangup();
    acks.pending[0]?.resolve({ success: false, error: { code: 'CALL_ALREADY_ACTIVE', activeCallId: 'call-other' } });
    await started;

    expect(h.names(h.requested)).toEqual([CLIENT_EVENTS.CALL_INITIATE]);
    expect(h.call()?.phase).toMatchObject({ kind: 'ended', reason: 'local' });
  });
});

describe('la caméra d’un appel vidéo raccroché pendant son ouverture', () => {
  test('la piste traitée est rendue aux effets et la caméra brute est arrêtée', async () => {
    const released: MediaStreamTrack[] = [];
    const processed = track('video');
    const effects: CameraEffectsPort = {
      wrap: async () => processed as unknown as MediaStreamTrack,
      refresh: async (sent) => sent,
      release: (sent) => void released.push(sent),
      used: () => [],
      onFailure: () => undefined,
    };
    const microphone = track('audio');
    const camera = track('video');
    const media = deferred<MediaStream>();
    const h = harness({ cameraEffects: effects, acquireMedia: () => media.promise });
    const started = h.engine.start({ ...DIRECT, media: 'video' });
    await flush();
    h.engine.hangup();
    media.resolve(stream([microphone, camera]));
    await started;

    expect(released).toEqual([processed as unknown as MediaStreamTrack]);
    expect((microphone as FakeTrack).readyState).toBe('ended');
    expect(h.requested).toHaveLength(0);
  });
});

describe('le micro de l’appel suivant survit au micro tardif de l’appel abandonné', () => {
  test('l’appel relancé pendant que l’ancien micro s’ouvre encore se connecte au pair avec SON micro', async () => {
    const slow = deferred<MediaStream>();
    const oldMicrophone = track('audio');
    const newMicrophone = track('audio');
    let calls = 0;
    const h = harness({
      acquireMedia: () => {
        calls += 1;
        return calls === 1 ? slow.promise : Promise.resolve(stream([newMicrophone]));
      },
    });
    const first = h.engine.start(DIRECT);
    await flush();
    h.engine.hangup();
    await h.engine.start(DIRECT);
    slow.resolve(stream([oldMicrophone]));
    await first;

    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    await flush();

    expect((oldMicrophone as FakeTrack).readyState).toBe('ended');
    expect((newMicrophone as FakeTrack).readyState).toBe('live');
    expect(h.links).toHaveLength(1);
    expect(h.links[0]?.deps.localStream.getAudioTracks()[0]).toBe(newMicrophone as unknown as MediaStreamTrack);
  });
});

describe('l’échec tardif du micro de l’appel abandonné', () => {
  test('ne termine pas l’appel relancé entre-temps', async () => {
    const slow = deferred<MediaStream>();
    let calls = 0;
    const h = harness({
      acquireMedia: () => {
        calls += 1;
        return calls === 1 ? slow.promise : Promise.resolve(stream([track('audio')]));
      },
    });
    const first = h.engine.start(DIRECT);
    await flush();
    h.engine.hangup();
    await h.engine.start(DIRECT);
    slow.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    await first;

    expect(h.call()?.phase.kind).toBe('outgoing');
    expect(h.call()?.callId).toBe('call-1');
  });
});

describe('le micro tardif d’une jointure ou d’un décroché abandonné est rendu', () => {
  const ringing = { callId: 'call-9', conversationId: 'c-1', mode: 'p2p', type: 'audio', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] };

  test('rejoindre puis raccrocher pendant l’ouverture du micro : le micro obtenu après coup est coupé, aucun call:join', async () => {
    const microphone = track('audio');
    const media = deferred<MediaStream>();
    const h = harness({ acquireMedia: () => media.promise });
    const joined = h.engine.join({ ...DIRECT, callId: 'call-live' });
    await flush();
    h.engine.hangup();
    media.resolve(stream([microphone]));
    await joined;

    expect((microphone as FakeTrack).readyState).toBe('ended');
    expect(h.names(h.requested)).not.toContain(CLIENT_EVENTS.CALL_JOIN);
  });

  test('décrocher puis raccrocher pendant l’ouverture du micro : le micro obtenu après coup est coupé, aucun call:join', async () => {
    const microphone = track('audio');
    const media = deferred<MediaStream>();
    const h = harness({ acquireMedia: () => media.promise });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, ringing);
    const accepted = h.engine.accept();
    await flush();
    h.engine.hangup();
    media.resolve(stream([microphone]));
    await accepted;

    expect((microphone as FakeTrack).readyState).toBe('ended');
    expect(h.names(h.requested)).not.toContain(CLIENT_EVENTS.CALL_JOIN);
  });

  test('décrocher puis raccrocher pendant un micro qui finit par échouer : un seul call:end', async () => {
    const media = deferred<MediaStream>();
    const h = harness({ acquireMedia: () => media.promise });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, ringing);
    const accepted = h.engine.accept();
    await flush();
    h.engine.hangup();
    media.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    await accepted;

    expect(ends(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-9' }]]);
  });
});
