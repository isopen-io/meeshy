import { describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { holdVideoAction } from './engine-hold';
import { DIRECT, flush, harness, PEER, stream, systemTrack, track, type FakeLink, type FakeTrack } from '@/test-support/call-engine-harness';

/**
 * **« EN ATTENTE » QUAND LE SYSTÈME REPREND LE MICRO** (#18397, décision #18227) — un appel GSM, une
 * alarme, l'assistant : le navigateur ne rend plus rien de la capture et le dit par `mute` sur la
 * piste du micro (`unmute` quand il la rend). Le web n'a ni interface téléphonique ni focus audio : la
 * piste muette est son seul signal fiable. L'appel se dit « En attente » (pastille), la vidéo sortante
 * se suspend pour que le pair voie une caméra coupée plutôt qu'une image figée, l'intention vidéo
 * reste intacte, et tout repart au `unmute`. Une piste TERMINÉE n'est pas une attente : c'est le
 * chemin de #25568 (reprise du micro). Aucun événement nouveau (#9223) : `call:toggle-video`.
 */
const asTrack = (fake: FakeTrack) => fake as unknown as MediaStreamTrack;

const connected = async (media: 'audio' | 'video' = 'audio') => {
  const h = harness();
  await h.engine.start({ ...DIRECT, media });
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-0', userId: PEER, username: PEER, displayName: PEER } });
  h.linkState(h.links[0] as FakeLink, 'connected');
  await flush();
  return h;
};

const withSystemMic = async (media: 'audio' | 'video' = 'audio') => {
  const h = await connected(media);
  const mic = systemTrack('audio');
  await h.engine.replaceInput('microphone', asTrack(mic));
  return { h, mic };
};

/** Le micro est déjà repris par le système (appel GSM en cours) quand le flux est acquis ; l'appel n'est pas encore connecté. */
const startedOnTakenMic = async (media: 'audio' | 'video' = 'audio') => {
  const mic = systemTrack('audio');
  mic.silence();
  const camera = track('video');
  const h = harness({ acquireMedia: async () => stream(media === 'video' ? [mic, camera] : [mic]) });
  await h.engine.start({ ...DIRECT, media });
  await flush();
  return { h, mic, camera };
};

const connect = async (h: ReturnType<typeof harness>) => {
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-0', userId: PEER, username: PEER, displayName: PEER } });
  h.linkState(h.links[0] as FakeLink, 'connected');
  await flush();
};

const videoToggles = (h: Awaited<ReturnType<typeof connected>>) => h.emitted.filter(([name]) => name === CLIENT_EVENTS.CALL_TOGGLE_VIDEO).map(([, payload]) => (payload as { enabled: boolean }).enabled);

describe('le micro repris par le système met l’appel en attente (#18397)', () => {
  test('mute sur la piste du micro : « En attente » ; unmute : l’attente tombe seule', async () => {
    const { h, mic } = await withSystemMic();
    expect(h.call()?.onHold ?? false).toBe(false);
    mic.silence();
    expect(h.call()?.onHold).toBe(true);
    mic.resume();
    expect(h.call()?.onHold).toBe(false);
  });

  test('un appel vocal ne dit rien au pair : aucun événement vidéo', async () => {
    const { h, mic } = await withSystemMic();
    mic.silence();
    mic.resume();
    expect(videoToggles(h)).toEqual([]);
  });

  test('la vidéo se suspend pendant l’attente, l’intention reste, et elle repart au unmute', async () => {
    const { h, mic } = await withSystemMic('video');
    const camera = h.call()?.localStream?.getVideoTracks()[0] as unknown as FakeTrack;
    expect(camera.enabled).toBe(true);
    mic.silence();
    expect(camera.enabled).toBe(false);
    expect(h.call()?.cameraOn).toBe(true);
    expect(videoToggles(h)).toEqual([false]);
    mic.resume();
    expect(camera.enabled).toBe(true);
    expect(h.call()?.cameraOn).toBe(true);
    expect(videoToggles(h)).toEqual([false, true]);
  });

  test('une caméra éteinte par l’utilisateur pendant l’attente ne se rallume pas à la reprise', async () => {
    const { h, mic } = await withSystemMic('video');
    mic.silence();
    await h.engine.toggleCamera();
    mic.resume();
    await flush();
    expect(h.call()?.cameraOn).toBe(false);
    expect(videoToggles(h).at(-1)).toBe(false);
  });

  test('rallumer la caméra pendant l’attente est refusé et dit (« Vidéo indisponible », iOS `call.video.hold.blocked`, Android `refusesCameraActivation`)', async () => {
    const { h, mic } = await withSystemMic('video');
    mic.silence();
    await h.engine.toggleCamera();
    expect(h.call()?.cameraOn).toBe(false);
    const announced = videoToggles(h).length;
    await h.engine.toggleCamera();
    await flush();
    expect(h.call()?.cameraOn).toBe(false);
    expect(videoToggles(h).length).toBe(announced);
    expect(h.call()?.localStream?.getVideoTracks()).toEqual([]);
    expect(h.notices.getState().notice).toEqual({ kind: 'video-held' });
  });

  test('l’éteindre pendant l’attente reste permis, et la rallumer après la reprise aussi', async () => {
    const { h, mic } = await withSystemMic('video');
    mic.silence();
    await h.engine.toggleCamera();
    expect(h.call()?.cameraOn).toBe(false);
    expect(h.notices.getState().notice).toBeNull();
    mic.resume();
    await h.engine.toggleCamera();
    await flush();
    expect(h.call()?.cameraOn).toBe(true);
    expect(videoToggles(h).at(-1)).toBe(true);
  });

  test('une caméra changée pendant l’attente reste suspendue : le pair ne la voit pas avant la reprise', async () => {
    const { h, mic } = await withSystemMic('video');
    mic.silence();
    await h.engine.switchCamera();
    await flush();
    const camera = h.call()?.localStream?.getVideoTracks()[0] as unknown as FakeTrack;
    expect(camera.enabled).toBe(false);
    mic.resume();
    expect((h.call()?.localStream?.getVideoTracks()[0] as unknown as FakeTrack).enabled).toBe(true);
  });

  test('un second mute ne rejoue rien : une seule suspension, une seule annonce', async () => {
    const { h, mic } = await withSystemMic('video');
    mic.silence();
    mic.silence();
    mic.resume();
    mic.resume();
    expect(videoToggles(h)).toEqual([false, true]);
  });

  test('un micro déjà muet quand il est posé met l’appel en attente aussitôt', async () => {
    const h = await connected();
    const mic = systemTrack('audio');
    mic.silence();
    await h.engine.replaceInput('microphone', asTrack(mic));
    expect(h.call()?.onHold).toBe(true);
  });

  test('avant la connexion, un mute n’est pas une attente', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    const mic = systemTrack('audio');
    await h.engine.replaceInput('microphone', asTrack(mic));
    mic.silence();
    expect(h.call()?.onHold ?? false).toBe(false);
  });

  test('un micro déjà repris au décroché : l’appel se dit « En attente » dès la connexion (#26039)', async () => {
    const { h, mic } = await startedOnTakenMic();
    expect(h.call()?.onHold ?? false).toBe(false);
    await connect(h);
    expect(h.call()?.phase.kind).toBe('connected');
    expect(h.call()?.onHold).toBe(true);
    mic.resume();
    expect(h.call()?.onHold).toBe(false);
  });

  test('en vidéo, la caméra est suspendue dès la connexion, annoncée une fois, et repart au unmute (#26039)', async () => {
    const { h, mic, camera } = await startedOnTakenMic('video');
    expect(camera.enabled).toBe(true);
    await connect(h);
    expect(camera.enabled).toBe(false);
    expect(h.call()?.cameraOn).toBe(true);
    expect(videoToggles(h)).toEqual([false]);
    mic.resume();
    expect(camera.enabled).toBe(true);
    expect(videoToggles(h)).toEqual([false, true]);
  });

  test('l’appelé qui DÉCROCHE micro déjà repris : « En attente » dès la connexion, la vidéo suspendue (#26039)', async () => {
    const mic = systemTrack('audio');
    mic.silence();
    const camera = track('video');
    const h = harness({ acquireMedia: async () => stream([mic, camera]) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { callId: 'call-9', conversationId: 'c-1', mode: 'p2p', type: 'video', initiator: { userId: PEER, username: PEER, displayName: PEER, avatar: null }, participants: [] });
    await flush();
    await h.engine.accept();
    expect(h.call()?.onHold ?? false).toBe(false);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-9', participant: { id: 'p-0', userId: PEER, username: PEER, displayName: PEER } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    await flush();
    expect(h.call()?.phase.kind).toBe('connected');
    expect(h.call()?.onHold).toBe(true);
    expect(camera.enabled).toBe(false);
    expect(videoToggles(h)).toEqual([false]);
  });

  test('un micro rendu avant la connexion ne met rien en attente (#26039)', async () => {
    const { h, mic } = await startedOnTakenMic('video');
    mic.resume();
    await connect(h);
    expect(h.call()?.onHold ?? false).toBe(false);
    expect(videoToggles(h)).toEqual([]);
  });

  test('la piste TERMINÉE n’est pas une attente : chemin de #25568, et l’attente en cours tombe', async () => {
    const fresh = track('audio');
    const h = harness({ acquireMicrophone: async () => asTrack(fresh) });
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-0', userId: PEER, username: PEER, displayName: PEER } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    await flush();
    const mic = systemTrack('audio');
    await h.engine.replaceInput('microphone', asTrack(mic));
    mic.silence();
    expect(h.call()?.onHold).toBe(true);
    mic.end();
    await flush();
    expect(h.call()?.onHold).toBe(false);
    expect(h.call()?.localStream?.getAudioTracks()).toEqual([asTrack(fresh)]);
  });

  test('un mute sur une piste déjà terminée ne met rien en attente', async () => {
    const { h, mic } = await withSystemMic();
    mic.readyState = 'ended';
    mic.silence();
    expect(h.call()?.onHold ?? false).toBe(false);
  });

  test('la caméra muette n’est pas une attente : seule la piste du micro le dit', async () => {
    const h = await connected('video');
    const camera = systemTrack('video');
    await h.engine.replaceInput('camera', asTrack(camera));
    camera.silence();
    expect(h.call()?.onHold ?? false).toBe(false);
  });
});

describe('la décision de la vidéo pendant l’attente', () => {
  const base = { onHold: true, isVideoCall: true, cameraOn: true, screenSharing: false, videoHeld: false };
  const cases: ReadonlyArray<readonly [Partial<typeof base>, string]> = [
    [{}, 'suspend'],
    [{ videoHeld: true }, 'none'],
    [{ cameraOn: false }, 'none'],
    [{ isVideoCall: false }, 'none'],
    [{ screenSharing: true }, 'none'],
    [{ onHold: false, videoHeld: true }, 'resume'],
    [{ onHold: false, videoHeld: true, cameraOn: false }, 'release'],
    [{ onHold: false }, 'none'],
  ];
  for (const [patch, expected] of cases) {
    test(`${JSON.stringify(patch)} → ${expected}`, () => {
      expect(holdVideoAction({ ...base, ...patch })).toBe(expected as ReturnType<typeof holdVideoAction>);
    });
  }
});
