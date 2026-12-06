import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, PEER, stream, track, type FakeTrack } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * UN RACCROCHÉ AVANT L'ACCUSÉ DE `call:join` (#22196). La passerelle crée ou
 * réactive la participation en traitant `call:join` : un départ émis AVANT
 * son accusé peut être traité avant elle et ne rien trouver à quitter, et un
 * départ jamais émis laisse le participant présent jusqu'au ramasse-miettes
 * du battement. Le départ part donc UNE fois, quand l'accusé dit que la
 * jointure a pu être admise, par l'événement du raccroché ordinaire
 * (`call:end {callId}` : la passerelle n'y retire que soi d'un appel de
 * groupe qui continue). Même motif que `call:initiate` (#3575).
 */

afterEach(() => resetCallTransportForTests());

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
};

/* Un accusé par requête, dans l'ordre des requêtes : chaque `await` du transport consomme le suivant. */
const ackQueue = (count: number) => {
  const pending = Array.from({ length: count }, () => deferred<unknown>());
  const queue = [...pending];
  const thenable = { then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => void queue.shift()?.promise.then(resolve, reject) };
  return { thenable, pending };
};

const JOINED = { success: true, data: { callSession: { participants: [] }, iceServers: [] } };
const RINGING = { callId: 'call-9', conversationId: 'c-1', mode: 'p2p', type: 'video', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] };

const departures = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END || event === CLIENT_EVENTS.CALL_LEAVE);

const media = () => {
  const microphone = track('audio');
  const camera = track('video');
  return { microphone, camera, acquireMedia: async () => stream([microphone, camera]) };
};

type Path = { readonly name: string; readonly callId: string; readonly setup: (ack: unknown, acquireMedia: () => Promise<MediaStream>) => { readonly h: ReturnType<typeof harness>; readonly run: () => Promise<void> } };

const PATHS: readonly Path[] = [
  {
    name: 'rejoindre un appel en cours (joinExisting)',
    callId: 'call-7',
    setup: (ack, acquireMedia) => {
      const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack }, acquireMedia });
      return { h, run: () => h.engine.join({ ...DIRECT, media: 'video', callId: 'call-7' }) };
    },
  },
  {
    name: '« Appeler » une conversation dont l’appel est en cours (joinLive)',
    callId: 'call-7',
    setup: (ack, acquireMedia) => {
      const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack }, acquireMedia, activeCallId: 'call-7' });
      return { h, run: () => h.engine.start({ ...DIRECT, media: 'video' }) };
    },
  },
  {
    name: 'décrocher un appel entrant (accept)',
    callId: 'call-9',
    setup: (ack, acquireMedia) => {
      const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack }, acquireMedia });
      h.engine.handle(SERVER_EVENTS.CALL_INITIATED, RINGING);
      return { h, run: () => h.engine.accept() };
    },
  },
];

for (const path of PATHS) describe(`raccroché pendant l’attente de l’accusé de call:join — ${path.name}`, () => {
  test('aucun départ avant l’accusé, UN seul départ après, micro et caméra rendus, aucun battement', async () => {
    const ack = deferred<unknown>();
    const { microphone, camera, acquireMedia } = media();
    const { h, run } = path.setup(ack.promise, acquireMedia);
    const running = run();
    await flush();
    expect(h.names(h.requested)).toEqual([CLIENT_EVENTS.CALL_JOIN]);

    h.engine.hangup();
    expect(departures(h.requested)).toHaveLength(0);
    ack.resolve(JOINED);
    await running;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: path.callId }]]);
    expect(microphone.readyState).toBe('ended');
    expect((camera as FakeTrack).readyState).toBe('ended');
    expect(h.heartbeats()).toBe(0);
    expect(h.call()?.phase ?? null).toMatchObject({ kind: 'ended', reason: 'local' });

    h.advance(120_000);
    expect(departures(h.requested)).toHaveLength(1);
    expect(h.heartbeats()).toBe(0);
    expect(h.names(h.emitted)).not.toContain(CLIENT_EVENTS.CALL_HEARTBEAT);
  });

  test('un accusé de refus après le raccroché n’émet aucun départ (aucune participation à quitter)', async () => {
    const ack = deferred<unknown>();
    const { h, run } = path.setup(ack.promise, media().acquireMedia);
    const running = run();
    await flush();

    h.engine.hangup();
    ack.resolve({ success: false, error: { code: 'CALL_ENDED', endReason: 'completed' } });
    await running;

    expect(departures(h.requested)).toHaveLength(0);
    expect(h.heartbeats()).toBe(0);
  });

  test('un accusé perdu (NO_ACK) après le raccroché émet quand même UN départ : la jointure a pu être admise', async () => {
    const ack = deferred<unknown>();
    const { h, run } = path.setup(ack.promise, media().acquireMedia);
    const running = run();
    await flush();

    h.engine.hangup();
    ack.resolve(null);
    await running;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: path.callId }]]);
  });
});

describe('l’accusé tardif face à l’appel suivant', () => {
  test('un appel lancé entre-temps n’est ni fermé ni rallumé par l’accusé de la jointure abandonnée', async () => {
    const ack = deferred<unknown>();
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack.promise } });
    const joined = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    h.engine.hangup();

    await h.engine.start(DIRECT);
    expect(h.call()).toMatchObject({ callId: 'call-1', phase: { kind: 'outgoing' } });
    const tonesBefore = h.tones.length;
    expect(h.heartbeats()).toBe(1);

    ack.resolve(JOINED);
    await joined;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
    expect(h.call()).toMatchObject({ callId: 'call-1', phase: { kind: 'outgoing' } });
    expect(h.tones.slice(tonesBefore)).toEqual([]);
    expect(h.heartbeats()).toBe(1);
  });

  test('rejoindre le MÊME appel avant l’accusé de la jointure abandonnée : aucun départ ne quitte la nouvelle participation', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    h.engine.hangup();
    h.engine.dismiss();
    const second = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    expect(h.names(h.requested)).toEqual([CLIENT_EVENTS.CALL_JOIN, CLIENT_EVENTS.CALL_JOIN]);

    acks.pending[0]?.resolve(JOINED);
    await first;
    expect(departures(h.requested)).toHaveLength(0);

    acks.pending[1]?.resolve(JOINED);
    await second;
    expect(departures(h.requested)).toHaveLength(0);
    expect(h.call()).toMatchObject({ callId: 'call-7', phase: { kind: 'connecting' } });
    expect(h.heartbeats()).toBe(1);
  });

  test('un raccroché après l’accusé garde son unique départ immédiat (non-régression)', async () => {
    const h = harness();
    await h.engine.join({ ...DIRECT, callId: 'call-7' });
    h.engine.hangup();
    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });
});
