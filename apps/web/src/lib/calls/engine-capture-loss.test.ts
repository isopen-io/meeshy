import { describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { registerCameraSource } from './video-effects';
import type { CameraEffectsPort } from './camera-effects';
import { DIRECT, flush, harness, PEER, track, type FakeLink, type FakeTrack } from '@/test-support/call-engine-harness';

/**
 * **UN MICRO OU UNE CAMÉRA QUI DISPARAÎT EN COURS D'APPEL EST REPRIS OU DIT COUPÉ** (#25568) — un
 * micro débranché, une autorisation retirée, une garde du navigateur qui arrête la capture : la
 * piste locale passe à `ended`, plus rien ne part, et l'appel restait « connecté » avec un bouton
 * micro allumé. Le micro par défaut est repris et posé sur chaque lien sans renégociation (état
 * coupé gardé) ; une reprise impossible coupe le micro, le dit au pair et à l'utilisateur ; une
 * caméra perdue s'éteint pour le pair (l'avatar). Aucun événement nouveau (#9223).
 */
const asTrack = (fake: FakeTrack) => fake as unknown as MediaStreamTrack;

const connected = async (options: Parameters<typeof harness>[0] = {}, peers: readonly string[] = [PEER]) => {
  const h = harness(options);
  await h.engine.start({ ...DIRECT, isGroup: peers.length > 1 });
  peers.forEach((userId, index) => {
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: `p-${index}`, userId, username: userId, displayName: userId } });
    h.linkState(h.links[index] as FakeLink, 'connected');
  });
  await flush();
  return h;
};

const audioOf = (h: Awaited<ReturnType<typeof connected>>) => h.call()?.localStream?.getAudioTracks() ?? [];
const toggles = (h: Awaited<ReturnType<typeof connected>>, event: string) => h.emitted.filter(([name]) => name === event);

describe('le micro qui disparaît est repris (#25568)', () => {
  test('piste ended : le micro par défaut remplace la piste sur chaque lien, sans rien annoncer', async () => {
    const fresh = track('audio');
    const h = await connected({ acquireMicrophone: async () => asTrack(fresh) }, ['u-a', 'u-b']);
    const lost = audioOf(h)[0] as unknown as FakeTrack;
    lost.end();
    await flush();
    expect(audioOf(h)).toEqual([asTrack(fresh)]);
    expect(h.links.map((link) => link.sent)).toEqual([[asTrack(fresh)], [asTrack(fresh)]]);
    expect(h.call()?.micMuted).toBe(false);
    expect(toggles(h, CLIENT_EVENTS.CALL_TOGGLE_AUDIO)).toEqual([]);
    expect(h.notices.getState().notice).toBeNull();
  });

  test('micro coupé par l’utilisateur : la piste reprise naît coupée, l’état coupé est gardé', async () => {
    const fresh = track('audio');
    const h = await connected({ acquireMicrophone: async () => asTrack(fresh) });
    h.engine.toggleMic();
    (audioOf(h)[0] as unknown as FakeTrack).end();
    await flush();
    expect(fresh.enabled).toBe(false);
    expect(h.call()?.micMuted).toBe(true);
    expect(toggles(h, CLIENT_EVENTS.CALL_TOGGLE_AUDIO)).toEqual([[CLIENT_EVENTS.CALL_TOGGLE_AUDIO, { callId: 'call-1', enabled: false }]]);
  });

  test('reprise impossible : micro affiché coupé, call:toggle-audio enabled false, message court', async () => {
    const h = await connected({
      acquireMicrophone: async () => {
        throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
      },
    });
    (audioOf(h)[0] as unknown as FakeTrack).end();
    await flush();
    expect(h.call()?.micMuted).toBe(true);
    expect(toggles(h, CLIENT_EVENTS.CALL_TOGGLE_AUDIO)).toEqual([[CLIENT_EVENTS.CALL_TOGGLE_AUDIO, { callId: 'call-1', enabled: false }]]);
    expect(h.notices.getState().notice).toEqual({ kind: 'input-lost', input: 'microphone' });
  });

  test('sans moyen de reprise (aucun port) : coupé et annoncé, jamais muet en silence', async () => {
    const h = await connected();
    (audioOf(h)[0] as unknown as FakeTrack).end();
    await flush();
    expect(h.call()?.micMuted).toBe(true);
    expect(h.notices.getState().notice).toEqual({ kind: 'input-lost', input: 'microphone' });
  });

  test('une piste reprise déjà morte compte pour une reprise impossible', async () => {
    const dead = track('audio');
    dead.stop();
    const h = await connected({ acquireMicrophone: async () => asTrack(dead) });
    (audioOf(h)[0] as unknown as FakeTrack).end();
    await flush();
    expect(h.call()?.micMuted).toBe(true);
    expect(h.notices.getState().notice).toEqual({ kind: 'input-lost', input: 'microphone' });
  });

  test('une piste reprise qui meurt pendant qu’on la pose est reprise à son tour, jamais laissée muette', async () => {
    const dying = track('audio');
    Object.defineProperty(dying, 'enabled', { configurable: true, get: () => true, set: () => dying.end() });
    const fresh = track('audio');
    const offered = [dying, fresh];
    const h = await connected({ acquireMicrophone: async () => asTrack(offered.shift() ?? track('audio')) });
    (audioOf(h)[0] as unknown as FakeTrack).end();
    await flush();
    await flush();
    expect(offered).toEqual([]);
    expect(audioOf(h)).toEqual([asTrack(fresh)]);
    expect(h.call()?.micMuted).toBe(false);
  });

  test('rallumer le micro sur une piste morte retente la reprise, puis recoupe en le disant', async () => {
    let attempts = 0;
    const h = await connected({
      acquireMicrophone: async () => {
        attempts += 1;
        throw new Error('busy');
      },
    });
    (audioOf(h)[0] as unknown as FakeTrack).end();
    await flush();
    expect(attempts).toBe(1);
    h.engine.toggleMic();
    await flush();
    expect(attempts).toBe(2);
    expect(h.call()?.micMuted).toBe(true);
    expect(toggles(h, CLIENT_EVENTS.CALL_TOGGLE_AUDIO).map(([, payload]) => payload)).toEqual([{ callId: 'call-1', enabled: false }, { callId: 'call-1', enabled: true }, { callId: 'call-1', enabled: false }]);
  });

  test('la piste remplacée par un choix de l’utilisateur ne déclenche rien quand elle se termine', async () => {
    let attempts = 0;
    const h = await connected({
      acquireMicrophone: async () => {
        attempts += 1;
        return asTrack(track('audio'));
      },
    });
    const old = audioOf(h)[0] as unknown as FakeTrack;
    await h.engine.replaceInput('microphone', asTrack(track('audio')));
    old.end();
    await flush();
    expect(attempts).toBe(0);
    expect(h.call()?.micMuted).toBe(false);
  });

  test('le micro choisi en cours d’appel est surveillé à son tour', async () => {
    const fresh = track('audio');
    const h = await connected({ acquireMicrophone: async () => asTrack(fresh) });
    const chosen = track('audio');
    await h.engine.replaceInput('microphone', asTrack(chosen));
    chosen.end();
    await flush();
    expect(audioOf(h)).toEqual([asTrack(fresh)]);
  });

  test('un appel raccroché pendant la reprise : la piste reprise est rendue', async () => {
    const fresh = track('audio');
    let release: (value: MediaStreamTrack) => void = () => undefined;
    const h = await connected({ acquireMicrophone: () => new Promise<MediaStreamTrack>((resolve) => (release = resolve)) });
    (audioOf(h)[0] as unknown as FakeTrack).end();
    h.engine.hangup();
    release(asTrack(fresh));
    await flush();
    expect(fresh.readyState).toBe('ended');
  });
});

describe('la caméra qui disparaît s’éteint pour le pair (#25568)', () => {
  test('piste vidéo ended : call:toggle-video enabled false, l’écran montre la caméra éteinte et le dit', async () => {
    const h = await connected();
    await h.engine.toggleCamera();
    expect(h.call()?.cameraOn).toBe(true);
    const lost = h.cameras[0] as FakeTrack;
    lost.end();
    await flush();
    expect(h.call()?.cameraOn).toBe(false);
    expect(h.call()?.localStream?.getVideoTracks()).toEqual([]);
    expect(h.links.every((link) => link.sent.at(-1) === null)).toBe(true);
    expect(toggles(h, CLIENT_EVENTS.CALL_TOGGLE_VIDEO).map(([, payload]) => payload)).toEqual([{ callId: 'call-1', enabled: true }, { callId: 'call-1', enabled: false }]);
    expect(h.notices.getState().notice).toEqual({ kind: 'input-lost', input: 'camera' });
  });

  test('une caméra morte pendant qu’on l’allume s’éteint pour le pair, jamais laissée « allumée » (#26344)', async () => {
    const h = await connected();
    const turningOn = h.engine.toggleCamera();
    expect(h.call()?.cameraOn).toBe(true);
    while (h.cameras[0] === undefined) await Promise.resolve();
    (h.cameras[0] as FakeTrack).end();
    await turningOn;
    await flush();
    expect(h.call()?.cameraOn).toBe(false);
    expect(toggles(h, CLIENT_EVENTS.CALL_TOGGLE_VIDEO).at(-1)).toEqual([CLIENT_EVENTS.CALL_TOGGLE_VIDEO, { callId: 'call-1', enabled: false }]);
    expect(h.notices.getState().notice).toEqual({ kind: 'input-lost', input: 'camera' });
  });

  test('vaut pour chaque lien d’un groupe', async () => {
    const h = await connected({}, ['u-a', 'u-b']);
    await h.engine.toggleCamera();
    (h.cameras[0] as FakeTrack).end();
    await flush();
    expect(h.links.map((link) => link.sent.at(-1))).toEqual([null, null]);
  });

  test('la caméra démarrée avec l’appel vidéo est surveillée dès l’acquisition', async () => {
    const h = harness();
    await h.engine.start({ ...DIRECT, media: 'video' });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-1', userId: PEER, username: 'a', displayName: 'a' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    (h.call()?.localStream?.getVideoTracks()[0] as unknown as FakeTrack).end();
    await flush();
    expect(h.call()?.cameraOn).toBe(false);
    expect(toggles(h, CLIENT_EVENTS.CALL_TOGGLE_VIDEO)).toEqual([[CLIENT_EVENTS.CALL_TOGGLE_VIDEO, { callId: 'call-1', enabled: false }]]);
  });

  test('une caméra remplacée dont l’ancienne piste se termine ne coupe pas la nouvelle', async () => {
    const h = await connected();
    await h.engine.toggleCamera();
    const first = h.cameras[0] as FakeTrack;
    await h.engine.switchCamera();
    first.end();
    await flush();
    expect(h.call()?.cameraOn).toBe(true);
    expect(toggles(h, CLIENT_EVENTS.CALL_TOGGLE_VIDEO)).toHaveLength(1);
  });

  test('sous effets, la caméra BRUTE qui se termine éteint la vidéo envoyée et le dit au pair', async () => {
    const effects: CameraEffectsPort = {
      wrap: async (camera) => {
        const sent = track('video') as unknown as MediaStreamTrack;
        registerCameraSource(sent, camera);
        return sent;
      },
      refresh: async (sent) => sent,
      release: (sent) => sent.stop(),
      used: () => ['color'],
      onFailure: () => undefined,
    };
    const h = await connected({ cameraEffects: effects });
    await h.engine.toggleCamera();
    const sent = h.call()?.localStream?.getVideoTracks()[0];
    expect(sent).not.toBe(asTrack(h.cameras[0] as FakeTrack));
    (h.cameras[0] as FakeTrack).end();
    await flush();
    expect(h.call()?.cameraOn).toBe(false);
    expect(toggles(h, CLIENT_EVENTS.CALL_TOGGLE_VIDEO).at(-1)).toEqual([CLIENT_EVENTS.CALL_TOGGLE_VIDEO, { callId: 'call-1', enabled: false }]);
    expect(h.notices.getState().notice).toEqual({ kind: 'input-lost', input: 'camera' });
  });

  test('l’écran partagé qui se termine n’est pas une caméra perdue : la caméra revient, sans « caméra perdue »', async () => {
    const h = await connected();
    await h.engine.toggleCamera();
    await h.engine.toggleScreen();
    expect(h.call()?.screenSharing).toBe(true);
    h.engine.toggleMic();
    h.engine.toggleMic();
    (h.cameras[0] as FakeTrack).end();
    await flush();
    (h.displays[0] as FakeTrack).end();
    await flush();
    expect(h.call()?.screenSharing).toBe(false);
    expect(h.call()?.cameraOn).toBe(true);
    expect(h.notices.getState().notice).toBeNull();
    expect(toggles(h, CLIENT_EVENTS.CALL_TOGGLE_VIDEO).map(([, payload]) => payload)).toEqual([{ callId: 'call-1', enabled: true }]);
  });
});
