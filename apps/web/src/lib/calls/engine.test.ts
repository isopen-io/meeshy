import { afterEach, describe, expect, test } from 'bun:test';
import { CALL_REJOIN_GRACE_MS } from '@meeshy/shared/types/call-rules';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, ME, PEER, stream, track, type FakeLink, type FakeTrack } from '@/test-support/call-engine-harness';

import type { CameraEffectsPort } from './camera-effects';
import { lazyCallReports } from './call-analytics-lazy';
import { analyticsPayload, qualityReport } from './call-analytics-report';
import { callLayout } from './call-view';
import { resetCallTransportForTests } from './call-transport';
import type { QualityTick } from './call-quality-loop';
import { OUTGOING_RING_TIMEOUT_MS, type StartCallRequest } from './engine';

/**
 * LE MOTEUR D'APPEL, DE BOUT EN BOUT SANS NAVIGATEUR (#6382, #8044) — la
 * passerelle, les liens WebRTC, les médias et l'horloge sont des doublures :
 * ces témoins prouvent le PROTOCOLE (qui émet quoi, dans quel ordre) et les
 * ÉTATS que l'écran lit, miroirs de `CallManager.swift`. Le banc d'essai est
 * `test-support/call-engine-harness.ts`.
 */

afterEach(() => resetCallTransportForTests());

describe('appel sortant', () => {
  test('force-leave, puis initiate ; sonnerie de retour et callId reçu', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    expect(h.names(h.emitted)).toContain(CLIENT_EVENTS.CALL_FORCE_LEAVE);
    expect(h.names(h.requested)).toEqual([CLIENT_EVENTS.CALL_INITIATE]);
    expect(h.requested[0]?.[1]).toMatchObject({ conversationId: 'c-1', type: 'audio' });
    expect(h.call()?.callId).toBe('call-1');
    expect(h.call()?.phase.kind).toBe('outgoing');
    expect(h.tones).toContain('start:ringback');
  });

  test('le pair qui rejoint reçoit L’OFFRE de celui qui est déjà là, et la connexion passe l’appel en « connecté »', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina', isAudioEnabled: true, isVideoEnabled: false } });
    expect(h.links).toHaveLength(1);
    expect(h.links[0]?.offers).toBe(1);
    expect(h.call()?.phase.kind).toBe('outgoing');
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, { callId: 'call-1', signal: { type: 'answer', from: PEER, to: ME, sdp: 'v=0', negotiationId: 1 } });
    expect(h.call()?.phase.kind).toBe('connecting');
    h.linkState(h.links[0] as FakeLink, 'connected');
    expect(h.call()?.phase.kind).toBe('connected');
    expect(h.call()?.connectedAt).not.toBeNull();
    expect(h.tones).toContain('cue:connected');
  });

  test('les signaux sortants portent from/to et le callId', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina' } });
    const delivery = await h.links[0]?.deps.send({ type: 'offer', sdp: 'v=0', negotiationId: 1 });
    const signal = h.requested.find(([event]) => event === CLIENT_EVENTS.CALL_SIGNAL);
    expect(signal?.[1]).toEqual({ callId: 'call-1', signal: { type: 'offer', sdp: 'v=0', negotiationId: 1, from: ME, to: PEER } });
    expect(delivery).toBe('acked');
    expect(h.emitted.some(([event]) => event === CLIENT_EVENTS.CALL_SIGNAL)).toBe(false);
  });

  test('une offre refusée net par la passerelle (pair sans socket) est rendue perdue : le lien la renverra', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_SIGNAL]: { success: false, error: { code: 'TARGET_NOT_FOUND' } } } });
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina' } });
    expect(await h.links[0]?.deps.send({ type: 'offer', sdp: 'v=0', negotiationId: 1 })).toBe('lost');
  });

  test('un candidat part par emit sans accusé', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina' } });
    expect(h.links[0]?.deps.send({ type: 'ice-candidate', candidate: 'c', negotiationId: 1 })).toBeUndefined();
    expect(h.emitted.filter(([event]) => event === CLIENT_EVENTS.CALL_SIGNAL)).toHaveLength(1);
  });

  test('sans réponse en 45 s, l’appel se termine « sans réponse » et le serveur l’apprend', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.advance(OUTGOING_RING_TIMEOUT_MS);
    expect(h.call()?.phase).toEqual({ kind: 'ended', reason: 'missed', detail: null });
    expect(h.names(h.requested)).toContain(CLIENT_EVENTS.CALL_END);
  });

  test('un micro refusé termine l’appel sur « permission » sans rien émettre', async () => {
    const h = harness({ mediaError: Object.assign(new Error('denied'), { name: 'NotAllowedError' }) });
    await h.engine.start(DIRECT);
    expect(h.call()?.phase).toMatchObject({ kind: 'ended', reason: 'permission' });
    expect(h.requested).toHaveLength(0);
  });

  test('un appel en cours dans la conversation est REJOINT, sans initiate (#9111)', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_INITIATE]: { success: false, error: { code: 'CALL_ALREADY_ACTIVE' } } }, activeCallId: 'call-live' });
    await h.engine.start(DIRECT);
    expect(h.names(h.requested)).toEqual([CLIENT_EVENTS.CALL_JOIN]);
    expect(h.requested[0]?.[1]).toMatchObject({ callId: 'call-live' });
    expect(h.call()?.callId).toBe('call-live');
  });

  test('un deuxième appel pendant un appel vivant est refusé par un avis', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    await h.engine.start({ ...DIRECT, conversationId: 'c-2' });
    expect(h.store.getState().notice).toBe('already-in-call');
    expect(h.call()?.conversationId).toBe('c-1');
  });
});

describe('appel entrant', () => {
  const initiated = { callId: 'call-9', conversationId: 'c-1', mode: 'p2p', type: 'video', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] };

  test('sonne, puis « Accepter » rejoint avec la caméra', async () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    expect(h.call()?.phase.kind).toBe('incoming');
    expect(h.call()?.title).toBe('Amina');
    expect(h.tones).toContain('start:ring');
    await h.engine.accept();
    expect(h.requested[0]).toEqual([CLIENT_EVENTS.CALL_JOIN, { callId: 'call-9', settings: { audioEnabled: true, videoEnabled: true } }]);
    expect(h.call()?.phase.kind).toBe('connecting');
  });

  test('un appel VIDÉO entrant montre la caméra de l’appelant dès le décroché (#8295)', async () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    expect(h.call()?.members[PEER]?.cameraOn).toBe(true);
    await h.engine.accept();
    expect(h.call()?.members[PEER]?.cameraOn).toBe(true);
  });

  test('un appel AUDIO entrant garde la caméra de l’appelant éteinte (#8295)', () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { ...initiated, type: 'audio' });
    expect(h.call()?.members[PEER]?.cameraOn).toBe(false);
  });

  test('la session rendue par call:join porte l’état caméra et micro de ses membres (#8295)', async () => {
    const callSession = { participants: [{ id: 'p-9', userId: PEER, leftAt: null, isAudioEnabled: false, isVideoEnabled: true, user: { username: 'amina', displayName: 'Amina' } }] };
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: { success: true, data: { callSession, iceServers: [] } } } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { ...initiated, type: 'audio' });
    await h.engine.accept();
    expect(h.call()?.members[PEER]).toMatchObject({ cameraOn: true, micMuted: true });
  });

  test('« Répondre sans vidéo » rejoint un appel vidéo micro seul', async () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    await h.engine.accept({ audioOnly: true });
    expect(h.requested[0]?.[1]).toMatchObject({ settings: { videoEnabled: false } });
    expect(h.call()?.cameraOn).toBe(false);
  });

  test('un micro coupé avant de décrocher (P17) rejoint micro coupé : la passerelle et mon écran le savent', async () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    await h.engine.accept({ micMuted: true });
    expect(h.requested[0]?.[1]).toMatchObject({ settings: { audioEnabled: false, videoEnabled: true } });
    expect(h.call()?.micMuted).toBe(true);
  });

  test('« Refuser » dit rejected au serveur et libère l’écran', () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    h.engine.decline();
    expect(h.requested[0]).toEqual([CLIENT_EVENTS.CALL_END, { callId: 'call-9', reason: 'rejected' }]);
    expect(h.call()).toBeNull();
  });

  test('l’appel annulé par l’appelant avant la réponse disparaît sans écran de fin', () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    h.engine.handle(SERVER_EVENTS.CALL_ENDED, { callId: 'call-9', duration: 0, endedBy: PEER, reason: 'cancelled' });
    expect(h.call()).toBeNull();
  });

  test('répondu sur un autre appareil : la sonnerie s’arrête', () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, { callId: 'call-9' });
    expect(h.call()).toBeNull();
  });

  test('mon propre appel relayé sur mes autres onglets ne sonne pas', () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { ...initiated, initiator: { userId: ME, username: 'me' } });
    expect(h.call()).toBeNull();
  });

  test('un appel reçu pendant un appel vivant devient un appel EN ATTENTE', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { ...initiated, callId: 'call-2', conversationId: 'c-2' });
    expect(h.store.getState().waiting).toMatchObject({ callId: 'call-2', callerName: 'Amina' });
    h.engine.declineWaiting();
    expect(h.store.getState().waiting).toBeNull();
    expect(h.requested.at(-1)).toEqual([CLIENT_EVENTS.CALL_END, { callId: 'call-2', reason: 'rejected' }]);
  });

  test('un signal arrivé AVANT l’acceptation est ignoré (pas de lien créé)', () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, { callId: 'call-9', signal: { type: 'offer', from: PEER, to: ME, sdp: 'v=0' } });
    expect(h.links).toHaveLength(0);
  });
});

describe('en appel', () => {
  const connected = async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    return h;
  };

  test('un signal du pair est remis au lien de CE pair', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, { callId: 'call-1', signal: { type: 'answer', from: PEER, to: ME, sdp: 'v=0', negotiationId: 1 } });
    await flush();
    expect(h.links[0]?.received).toEqual(['answer']);
  });

  test('une offre ou un candidat hors gabarit est écarté sans toucher au lien : l’appel tient (#24470)', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, { callId: 'call-1', signal: { type: 'offer', from: PEER, to: ME, sdp: 'm=audio 9', negotiationId: 7 } });
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, { callId: 'call-1', signal: { type: 'ice-candidate', from: PEER, to: ME, candidate: 'c'.repeat(10_001), negotiationId: 7 } });
    await flush();
    expect(h.links).toHaveLength(1);
    expect(h.links[0]?.closed).toBe(false);
    expect(h.links[0]?.received).toEqual([]);
    expect(h.call()?.phase.kind).toBe('connected');
  });

  test('un signal adressé à quelqu’un d’autre est écarté', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, { callId: 'call-1', signal: { type: 'answer', from: PEER, to: 'u-other', sdp: 'v=0' } });
    await flush();
    expect(h.links[0]?.received).toEqual([]);
  });

  test('couper le micro coupe la piste et prévient le serveur', async () => {
    const h = await connected();
    h.engine.toggleMic();
    expect(h.call()?.micMuted).toBe(true);
    expect(h.call()?.localStream?.getAudioTracks()[0]?.enabled).toBe(false);
    expect(h.emitted.at(-1)).toEqual([CLIENT_EVENTS.CALL_TOGGLE_AUDIO, { callId: 'call-1', enabled: false }]);
  });

  test('allumer la caméra dans un appel vocal le passe en vidéo', async () => {
    const h = await connected();
    await h.engine.toggleCamera();
    expect(h.call()?.cameraOn).toBe(true);
    expect(h.call()?.media).toBe('video');
    expect(h.emitted.at(-1)).toEqual([CLIENT_EVENTS.CALL_TOGGLE_VIDEO, { callId: 'call-1', enabled: true }]);
  });

  test('#24130 — mon micro, ma caméra et ceux du pair entrent au journal vivant ; le partage redit ne note rien', async () => {
    const h = await connected();
    h.engine.toggleMic();
    await h.engine.toggleCamera();
    h.engine.handle(SERVER_EVENTS.CALL_MEDIA_TOGGLED, { callId: 'call-1', participantId: 'p-2', mediaType: 'audio', enabled: false });
    h.engine.handle(SERVER_EVENTS.CALL_MEDIA_TOGGLED, { callId: 'call-1', participantId: 'p-2', mediaType: 'screen', enabled: true });
    h.engine.handle(SERVER_EVENTS.CALL_MEDIA_TOGGLED, { callId: 'call-1', participantId: 'p-2', mediaType: 'screen', enabled: true });
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: true, kind: 'recording' });
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: false, kind: 'recording' });
    expect(h.call()?.journalNotes?.map((note) => [note.kind, note.userId, note.mine === true])).toEqual([
      ['audio-off', ME, true],
      ['video-on', ME, true],
      ['audio-off', PEER, false],
      ['screen-share-started', PEER, false],
      ['recording', PEER, false],
      ['recording-stopped', PEER, false],
    ]);
  });

  test('le micro coupé du pair se lit sur son membre', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_MEDIA_TOGGLED, { callId: 'call-1', participantId: 'p-2', mediaType: 'audio', enabled: false });
    expect(h.call()?.members[PEER]?.micMuted).toBe(true);
  });

  test('raccrocher : end au serveur, liens fermés, écran « Appel terminé » avec la durée', async () => {
    const h = await connected();
    h.advance(65_000);
    h.engine.hangup();
    expect(h.names(h.requested)).toContain(CLIENT_EVENTS.CALL_END);
    expect(h.links[0]?.closed).toBe(true);
    expect(h.call()?.phase).toEqual({ kind: 'ended', reason: 'local', detail: null });
    expect(h.call()?.endedDurationSec).toBe(65);
    expect(h.tones).toContain('cue:ended');
  });

  test('#8072 — un appel tiré dans l’échantillon demande sa note ; la note part et la demande se ferme', async () => {
    const h = harness({ random: 0.05 });
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    h.advance(30_000);
    h.engine.hangup();
    expect(h.store.getState().feedback).toEqual({ callId: 'call-1', title: 'Amina', media: 'audio' });
    h.engine.rate(2, ['echo']);
    expect(h.emitted).toContainEqual([CLIENT_EVENTS.CALL_QUALITY_FEEDBACK, { callId: 'call-1', rating: 2, issues: ['echo'] }]);
    expect(h.store.getState().feedback).toBeNull();
  });

  test('#8072 — hors échantillon, un appel sans souci ne demande rien ; une reprise suffit à demander', async () => {
    const calm = await connected();
    calm.advance(30_000);
    calm.engine.hangup();
    expect(calm.store.getState().feedback).toBeNull();
    const shaky = await connected();
    shaky.linkState(shaky.links[0] as FakeLink, 'reconnecting');
    shaky.linkState(shaky.links[0] as FakeLink, 'connected');
    shaky.advance(30_000);
    shaky.engine.hangup();
    expect(shaky.store.getState().feedback?.callId).toBe('call-1');
    shaky.engine.skipRating();
    expect(shaky.store.getState().feedback).toBeNull();
    expect(shaky.names(shaky.emitted)).not.toContain(CLIENT_EVENTS.CALL_QUALITY_FEEDBACK);
  });

  test('le pair raccroche : fin « remote » avec la durée servie par la passerelle', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_ENDED, { callId: 'call-1', duration: 42, endedBy: PEER, reason: 'completed' });
    expect(h.call()?.phase).toMatchObject({ kind: 'ended', reason: 'remote' });
    expect(h.call()?.endedDurationSec).toBe(42);
  });

  test('exclu par un modérateur : fin « retiré de l’appel », et une autre fin forcée reste « remote »', async () => {
    const removed = await connected();
    removed.engine.handle(SERVER_EVENTS.CALL_FORCE_LEAVE, { callId: 'call-1', reason: 'removed' });
    expect(removed.call()?.phase).toMatchObject({ kind: 'ended', reason: 'removed' });
    const cleaned = await connected();
    cleaned.engine.handle(SERVER_EVENTS.CALL_FORCE_LEAVE, { callId: 'call-1', reason: 'membership_ended' });
    expect(cleaned.call()?.phase).toMatchObject({ kind: 'ended', reason: 'remote' });
  });

  test('un lien perdu dans un appel DIRECT passe en « reconnexion » : le pair peut revenir (#9111)', async () => {
    const h = await connected();
    h.linkState(h.links[0] as FakeLink, 'failed');
    expect(h.call()?.phase.kind).toBe('reconnecting');
  });

  test('une reprise ICE passe l’appel en « reconnexion » puis le rend « connecté »', async () => {
    const h = await connected();
    h.linkState(h.links[0] as FakeLink, 'reconnecting');
    expect(h.call()?.phase.kind).toBe('reconnecting');
    expect(h.names(h.emitted)).toContain(CLIENT_EVENTS.CALL_RECONNECTING);
    h.linkState(h.links[0] as FakeLink, 'connected');
    expect(h.call()?.phase.kind).toBe('connected');
    expect(h.names(h.emitted)).toContain(CLIENT_EVENTS.CALL_RECONNECTED);
  });

  test('une coupure de 30 s ne remet pas la durée à zéro : l’appel garde son heure de connexion et reprend sans geste (#24232)', async () => {
    const h = await connected();
    const since = h.call()?.connectedAt;
    h.linkState(h.links[0] as FakeLink, 'reconnecting');
    h.advance(30_000);
    expect(h.call()?.phase.kind).toBe('reconnecting');
    h.linkState(h.links[0] as FakeLink, 'connected');
    expect(h.call()?.phase.kind).toBe('connected');
    expect(h.call()?.connectedAt).toBe(since ?? -1);
  });

  test('la reconnexion du socket re-rejoint l’appel en cours', async () => {
    const h = await connected();
    h.binding.authenticated();
    expect(h.requested.at(-1)?.[0]).toBe(CLIENT_EVENTS.CALL_JOIN);
  });

  test('les sous-titres traduits entrent au journal de l’appel, dans l’ordre de capture (#8048)', async () => {
    const h = await connected();
    for (const n of [3, 1, 2]) {
      h.engine.handle(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, { callId: 'call-1', segment: { id: `s${n}`, speakerId: PEER, text: `line ${n}`, translatedText: `phrase ${n}`, startMs: n, endMs: n + 1, isFinal: true, sourceLanguage: 'en', targetLanguage: 'fr', capturedAtMs: n } });
    }
    expect(h.call()?.captions.map((caption) => caption.translated)).toEqual(['phrase 1', 'phrase 2', 'phrase 3']);
    h.engine.handle(SERVER_EVENTS.CALL_TRANSCRIPTION_ACTIVE, { callId: 'call-1', speakerId: PEER, active: true });
    expect(h.call()?.captionPeers).toEqual([PEER]);
  });

  test('le canal de données d’un lien est remis aux sous-titres ; un « bye » du pair raccroche aussitôt (#8048)', async () => {
    const h = await connected();
    const channel = { readyState: 'open', send: () => undefined, onmessage: null as ((event: { data: string }) => void) | null, onclose: null };
    h.links[0]?.deps.onChannel?.(channel as unknown as RTCDataChannel);
    channel.onmessage?.({ data: '{"type":"bye","reason":"completed"}' });
    expect(h.call()?.phase).toEqual({ kind: 'ended', reason: 'remote', detail: null });
  });

  test('raccrocher prévient le pair en bande avant de fermer les liens (#8048)', async () => {
    const h = await connected();
    const sent: string[] = [];
    h.links[0]?.deps.onChannel?.({ readyState: 'open', send: (raw: string) => void sent.push(raw), onmessage: null, onclose: null } as unknown as RTCDataChannel);
    h.engine.hangup();
    expect(sent.map((raw) => JSON.parse(raw) as unknown)).toContainEqual({ type: 'bye', reason: 'completed' });
  });

  test('éteindre la caméra repasse l’appel en vocal, sans le couper, et le pair l’apprend (D3)', async () => {
    const h = await connected();
    await h.engine.toggleCamera();
    await h.engine.toggleCamera();
    expect(h.call()?.cameraOn).toBe(false);
    expect(h.call()?.localStream?.getVideoTracks()).toEqual([]);
    expect(h.call()?.phase.kind).toBe('connected');
    expect(h.emitted.at(-1)).toEqual([CLIENT_EVENTS.CALL_TOGGLE_VIDEO, { callId: 'call-1', enabled: false }]);
  });

  test('changer de micro remplace la piste sur chaque lien, relâche l’ancienne et garde le micro coupé (D5)', async () => {
    const h = await connected();
    h.engine.toggleMic();
    const old = h.call()?.localStream?.getAudioTracks()[0] as unknown as FakeTrack;
    const next = track('audio');
    await h.engine.replaceInput('microphone', next as unknown as MediaStreamTrack);
    expect(h.call()?.localStream?.getAudioTracks()).toEqual([next] as unknown as MediaStreamTrack[]);
    expect(next.enabled).toBe(false);
    expect(old.readyState).toBe('ended');
    expect(h.links[0]?.sent.at(-1)).toBe(next);
  });

  test('changer de caméra quand elle tourne remplace la piste vidéo ; caméra éteinte, le choix ne l’allume pas (D5)', async () => {
    const h = await connected();
    const idle = track('video');
    await h.engine.replaceInput('camera', idle as unknown as MediaStreamTrack);
    expect(h.call()?.cameraOn).toBe(false);
    expect(idle.readyState).toBe('ended');
    await h.engine.toggleCamera();
    const chosen = track('video');
    await h.engine.replaceInput('camera', chosen as unknown as MediaStreamTrack);
    expect(h.call()?.localStream?.getVideoTracks()).toEqual([chosen] as unknown as MediaStreamTrack[]);
    expect(h.call()?.facing).toBe('user');
    expect(h.links[0]?.sent.at(-1)).toBe(chosen);
  });

  test('un périphérique choisi sans appel vivant est relâché aussitôt', async () => {
    const h = harness();
    const stray = track('audio');
    await h.engine.replaceInput('microphone', stray as unknown as MediaStreamTrack);
    expect(stray.readyState).toBe('ended');
    expect(h.call()).toBeNull();
  });

  test('la bulle est un affichage réduit comme la pastille : l’appel continue', async () => {
    const h = await connected();
    h.engine.setDisplay('bubble');
    expect(h.call()?.display).toBe('bubble');
    expect(h.call()?.phase.kind).toBe('connected');
  });

  test('réduire puis agrandir ne touche pas à l’appel', async () => {
    const h = await connected();
    h.engine.setDisplay('pill');
    expect(h.call()?.display).toBe('pill');
    expect(h.call()?.phase.kind).toBe('connected');
  });
});

describe('appel de groupe', () => {
  test('chaque arrivant reçoit son propre lien ; un départ n’arrête pas l’appel', async () => {
    const h = harness();
    await h.engine.start({ ...DIRECT, isGroup: true, title: 'Équipe' });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: 'u-a', username: 'a' } });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-3', userId: 'u-b', username: 'b' } });
    expect(h.links.map((link) => link.deps.remoteUserId)).toEqual(['u-a', 'u-b']);
    for (const link of h.links) h.linkState(link, 'connected');
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_LEFT, { callId: 'call-1', participantId: 'p-2', userId: 'u-a' });
    expect(Object.keys(h.call()?.members ?? {})).toEqual(['u-b']);
    expect(h.call()?.phase.kind).toBe('connected');
  });

  test('un lien perdu dans un groupe retire le membre, pas l’appel', async () => {
    const h = harness();
    await h.engine.start({ ...DIRECT, isGroup: true });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: 'u-a', username: 'a' } });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-3', userId: 'u-b', username: 'b' } });
    for (const link of h.links) h.linkState(link, 'connected');
    h.linkState(h.links[0] as FakeLink, 'failed');
    expect(h.call()?.members['u-a']).toBeUndefined();
    expect(h.call()?.phase.kind).toBe('connected');
  });

  test('un « bye » en bande dans un groupe retire son seul émetteur, l’appel continue (#9085)', async () => {
    const h = harness();
    await h.engine.start({ ...DIRECT, isGroup: true });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: 'u-a', username: 'a' } });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-3', userId: 'u-b', username: 'b' } });
    for (const link of h.links) h.linkState(link, 'connected');
    const channel = { readyState: 'open', send: () => undefined, onmessage: null as ((event: { data: string }) => void) | null, onclose: null };
    h.links[0]?.deps.onChannel?.(channel as unknown as RTCDataChannel);
    channel.onmessage?.({ data: '{"type":"bye","reason":"completed"}' });
    expect(h.call()?.phase.kind).toBe('connected');
    expect(Object.keys(h.call()?.members ?? {})).toEqual(['u-b']);
  });
});

describe('partage d’écran (#8063)', () => {
  const connected = async (request: StartCallRequest = DIRECT) => {
    const h = harness();
    await h.engine.start(request);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    return h;
  };

  test('la boucle de qualité sait que j’envoie mon écran, pour en garder la résolution (#19777)', async () => {
    const h = await connected();
    h.advance(2_000);
    expect(h.qualityDeps()?.sharingScreen?.()).toBe(false);
    await h.engine.toggleScreen();
    expect(h.qualityDeps()?.sharingScreen?.()).toBe(true);
  });

  test('dans un appel vocal, partager envoie l’écran sur chaque lien et l’annonce', async () => {
    const h = await connected();
    await h.engine.toggleScreen();
    const display = h.displays[0];
    expect(display).toBeDefined();
    expect(h.links[0]?.sent.at(-1)).toBe(display);
    expect(h.call()?.screenSharing).toBe(true);
    expect(h.call()?.display).toBe('pill');
    expect(h.call()?.cameraOn).toBe(false);
    expect(h.call()?.localStream?.getVideoTracks()).toEqual([display] as unknown as MediaStreamTrack[]);
    expect(h.emitted.at(-1)).toEqual([CLIENT_EVENTS.CALL_TOGGLE_SCREEN, { callId: 'call-1', enabled: true }]);
  });

  test('arrêter un partage d’appel vocal retire la piste vidéo et repasse en audio', async () => {
    const h = await connected();
    await h.engine.toggleScreen();
    const display = h.displays[0] as FakeTrack;
    await h.engine.toggleScreen();
    expect(display.readyState).toBe('ended');
    expect(h.links[0]?.sent.at(-1)).toBeNull();
    expect(h.call()?.screenSharing).toBe(false);
    expect(h.call()?.cameraOn).toBe(false);
    expect(h.call()?.localStream?.getVideoTracks()).toEqual([]);
    expect(h.emitted.at(-1)).toEqual([CLIENT_EVENTS.CALL_TOGGLE_SCREEN, { callId: 'call-1', enabled: false }]);
  });

  test('la caméra qui tournait avant le partage reste en aperçu local, sans être émise, puis revient à l’arrêt (S2.8)', async () => {
    const h = await connected({ ...DIRECT, media: 'video' });
    const before = h.call()?.localStream?.getVideoTracks()[0] as unknown as FakeTrack;
    const camerasBefore = h.cameras.length;
    await h.engine.toggleScreen();
    const display = h.displays[0];
    expect(before.readyState).toBe('live');
    expect(h.call()?.cameraOn).toBe(false);
    expect(h.links[0]?.sent.at(-1)).toBe(display);
    expect(h.call()?.localStream?.getVideoTracks()).toEqual([display] as unknown as MediaStreamTrack[]);
    expect(h.call()?.cameraPreview?.getVideoTracks()).toEqual([before] as unknown as MediaStreamTrack[]);
    await h.engine.toggleScreen();
    expect(h.cameras).toHaveLength(camerasBefore);
    expect(before.readyState).toBe('live');
    expect(h.links[0]?.sent.at(-1)).toBe(before);
    expect(h.call()?.cameraOn).toBe(true);
    expect(h.call()?.cameraPreview ?? null).toBeNull();
    expect(h.call()?.screenSharing).toBe(false);
  });

  test('sans caméra avant le partage, aucun aperçu n’est gardé', async () => {
    const h = await connected();
    await h.engine.toggleScreen();
    expect(h.call()?.cameraPreview ?? null).toBeNull();
  });

  test('raccrocher pendant le partage arrête l’aperçu de la caméra : aucune piste orpheline', async () => {
    const h = await connected({ ...DIRECT, media: 'video' });
    const before = h.call()?.localStream?.getVideoTracks()[0] as unknown as FakeTrack;
    await h.engine.toggleScreen();
    h.engine.hangup();
    expect(before.readyState).toBe('ended');
    expect(h.call()?.cameraPreview ?? null).toBeNull();
  });

  test('une caméra morte pendant le partage est rouverte à l’arrêt, l’aperçu mort est relâché', async () => {
    const h = await connected({ ...DIRECT, media: 'video' });
    const before = h.call()?.localStream?.getVideoTracks()[0] as unknown as FakeTrack;
    await h.engine.toggleScreen();
    before.readyState = 'ended';
    await h.engine.toggleScreen();
    const camera = h.cameras.at(-1);
    expect(camera).not.toBe(before);
    expect(h.links[0]?.sent.at(-1)).toBe(camera);
    expect(h.call()?.cameraOn).toBe(true);
  });

  test('« Arrêter le partage » du navigateur (fin de la piste) arrête le partage comme le bouton', async () => {
    const h = await connected();
    await h.engine.toggleScreen();
    const display = h.displays[0] as FakeTrack;
    display.readyState = 'ended';
    display.onended?.();
    await flush();
    expect(h.call()?.screenSharing).toBe(false);
    expect(h.emitted.at(-1)).toEqual([CLIENT_EVENTS.CALL_TOGGLE_SCREEN, { callId: 'call-1', enabled: false }]);
  });

  test('un choix d’écran annulé ne change rien et n’annonce rien', async () => {
    const h = harness({ displayError: Object.assign(new Error('cancel'), { name: 'NotAllowedError' }) });
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    const before = h.emitted.length;
    await h.engine.toggleScreen();
    expect(h.call()?.screenSharing).toBe(false);
    expect(h.call()?.phase.kind).toBe('connected');
    expect(h.emitted.length).toBe(before);
  });

  test('avant la connexion, le partage n’est pas offert', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    await h.engine.toggleScreen();
    expect(h.displays).toHaveLength(0);
    expect(h.call()?.screenSharing).toBe(false);
  });

  test('la caméra ne se rallume pas par-dessus un partage', async () => {
    const h = await connected();
    await h.engine.toggleScreen();
    await h.engine.toggleCamera();
    expect(h.call()?.screenSharing).toBe(true);
    expect(h.call()?.cameraOn).toBe(false);
    expect(h.call()?.localStream?.getVideoTracks()).toEqual([h.displays[0]] as unknown as MediaStreamTrack[]);
  });

  test('raccrocher pendant un partage relâche la piste de l’écran', async () => {
    const h = await connected();
    await h.engine.toggleScreen();
    h.engine.hangup();
    expect((h.displays[0] as FakeTrack).readyState).toBe('ended');
  });

  test('le partage du pair se lit sur son membre, et sa fin rend l’état de sa caméra', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_MEDIA_TOGGLED, { callId: 'call-1', participantId: 'p-2', mediaType: 'screen', enabled: true });
    expect(h.call()?.members[PEER]?.screenSharing).toBe(true);
    expect(h.call()?.members[PEER]?.cameraOn).toBe(false);
    h.engine.handle(SERVER_EVENTS.CALL_MEDIA_TOGGLED, { callId: 'call-1', participantId: 'p-2', mediaType: 'screen', enabled: false });
    expect(h.call()?.members[PEER]?.screenSharing).toBe(false);
  });

  test('deux touchers pendant que le sélecteur est ouvert n’ouvrent qu’un sélecteur', async () => {
    const h = await connected();
    await Promise.all([h.engine.toggleScreen(), h.engine.toggleScreen()]);
    expect(h.displays).toHaveLength(1);
    expect(h.call()?.screenSharing).toBe(true);
  });

  test('un pair qui arrive pendant le partage apprend qu’il regarde un écran', async () => {
    const h = await connected({ ...DIRECT, isGroup: true });
    await h.engine.toggleScreen();
    const announced = () => h.emitted.filter(([event]) => event === CLIENT_EVENTS.CALL_TOGGLE_SCREEN);
    expect(announced()).toHaveLength(1);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-3', userId: 'u-late', username: 'late' } });
    expect(announced()).toEqual([
      [CLIENT_EVENTS.CALL_TOGGLE_SCREEN, { callId: 'call-1', enabled: true }],
      [CLIENT_EVENTS.CALL_TOGGLE_SCREEN, { callId: 'call-1', enabled: true }],
    ]);
  });

  test('en appel vocal, pair sans caméra : l’écran reçu s’affiche dès que screen arrive, dans un ordre comme dans l’autre', async () => {
    const h = await connected();
    const link = h.links[0] as FakeLink;
    h.engine.handle(SERVER_EVENTS.CALL_MEDIA_TOGGLED, { callId: 'call-1', participantId: 'p-2', mediaType: 'screen', enabled: true });
    expect(callLayout(h.call() as NonNullable<ReturnType<typeof h.call>>)).toBe('portrait');
    link.deps.onRemoteStream(stream([track('audio'), track('video')]));
    expect(h.call()?.members[PEER]?.cameraOn).toBe(false);
    expect(callLayout(h.call() as NonNullable<ReturnType<typeof h.call>>)).toBe('screen');
  });
});

describe('la qualité d’un appel se mesure, s’adapte et se voit (#8047)', () => {
  const total = (overrides: Partial<QualityTick['total']> = {}): QualityTick['total'] => ({ level: 'good', ladder: 'good', packetLoss: 1, rtt: 120, jitter: 8, audioKbps: 32, videoKbps: 480, bytesSent: 10_000, bytesReceived: 20_000, ...overrides });
  const connected = async (ticks: ReadonlyArray<QualityTick | null> = []) => {
    let index = 0;
    const h = harness({ quality: () => ticks[Math.min(index++, ticks.length - 1)] ?? null });
    await h.engine.start(DIRECT);
    h.advance(3_000);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, { callId: 'call-1', signal: { type: 'answer', from: PEER, to: ME, sdp: 'v=0', negotiationId: 1 } });
    await flush();
    h.advance(1_500);
    h.linkState(h.links[0] as FakeLink, 'connected');
    return h;
  };

  test('chaque relevé publie le niveau, le détail et le stade de survie ; le rapport part vers la passerelle, au plus toutes les 5 s', async () => {
    const h = await connected([{ total: total({ level: 'poor', packetLoss: 9, rtt: 480 }), stage: 'frozen', codec: 'VP8', profile: 'wifi', audioBitrate: 32_000, path: 'direct' }]);
    await h.sampleQuality();
    expect(h.call()?.quality).toEqual({ level: 'poor', packetLoss: 9, rtt: 480, jitter: 8, audioKbps: 32, videoKbps: 480, survival: 'frozen', profile: 'wifi', audioBitrate: 32_000 });
    const reports = () => h.emitted.filter(([event]) => event === CLIENT_EVENTS.CALL_QUALITY_REPORT);
    expect(reports()[0]?.[1]).toMatchObject({ callId: 'call-1', stats: { level: 'poor', packetLoss: 9, rtt: 480, bitrate: { audio: 32, video: 480 }, bytesSent: 10_000 } });
    expect(typeof (reports()[0]?.[1] as { stats: { timestamp: unknown } }).stats.timestamp).toBe('string');
    h.advance(2_000);
    await h.sampleQuality();
    expect(reports()).toHaveLength(1);
    h.advance(3_000);
    await h.sampleQuality();
    expect(reports()).toHaveLength(2);
  });

  test('un module de rapports qui ne charge pas n’ôte rien au relevé : la qualité se voit, l’appel reste connecté, aucun rapport ne part (#19894)', async () => {
    const h = harness({ reports: lazyCallReports(() => Promise.reject(new Error('chunk introuvable'))), quality: () => ({ total: total({ level: 'poor', packetLoss: 9, rtt: 480 }), stage: 'frozen', codec: 'VP8', profile: 'wifi', audioBitrate: 32_000, path: 'direct' }) });
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    await h.sampleQuality();
    await flush();
    expect(h.call()?.quality).toEqual({ level: 'poor', packetLoss: 9, rtt: 480, jitter: 8, audioKbps: 32, videoKbps: 480, survival: 'frozen', profile: 'wifi', audioBitrate: 32_000 });
    expect(h.call()?.phase.kind).toBe('connected');
    expect(h.names(h.emitted)).not.toContain(CLIENT_EVENTS.CALL_QUALITY_REPORT);
  });

  test('un relevé mauvais, même hors fenêtre de rapport, fait demander la note d’après-appel (#8072)', async () => {
    const good = { total: total({ level: 'good' }), stage: 'sending', codec: 'VP8', profile: 'wifi', audioBitrate: 32_000, path: 'direct' } as const;
    const h = await connected([good, { total: total({ level: 'poor', packetLoss: 9 }), stage: 'sending', codec: 'VP8', profile: 'wifi', audioBitrate: 32_000, path: 'direct' }, good]);
    await h.sampleQuality();
    h.advance(2_000);
    await h.sampleQuality();
    h.advance(2_000);
    await h.sampleQuality();
    h.advance(30_000);
    h.engine.hangup();
    expect(h.store.getState().feedback?.callId).toBe('call-1');
  });

  test('la boucle s’arrête avec l’appel : plus aucun relevé après le raccroché', async () => {
    const h = await connected([{ total: total(), stage: 'sending', codec: 'opus', profile: 'wifi', audioBitrate: 32_000, path: 'direct' }]);
    h.engine.hangup();
    const before = h.emitted.length;
    await h.sampleQuality();
    expect(h.emitted.length).toBe(before);
  });

  test('`call:quality-alert` allume l’alerte du pair, qui s’éteint seule après 15 s sans nouvel avis', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_QUALITY_ALERT, { callId: 'call-1', participantId: 'p-2', metric: 'packetLoss', value: 8, threshold: 5 });
    expect(h.call()?.members[PEER]?.weakNetwork).toBe(true);
    h.advance(10_000);
    h.engine.handle(SERVER_EVENTS.CALL_QUALITY_ALERT, { callId: 'call-1', userId: PEER, metric: 'rtt', value: 400, threshold: 300 });
    h.advance(10_000);
    expect(h.call()?.members[PEER]?.weakNetwork).toBe(true);
    h.advance(5_000);
    expect(h.call()?.members[PEER]?.weakNetwork).toBe(false);
  });

  /* `participantId` de la passerelle : `CallParticipant.participantId`, jamais la ligne `p-2` que `call:participant-joined` a annoncée (#25359). */
  const reconnecting = { callId: 'call-1', participantId: 'participant-amina', userId: PEER, attempt: 1 };
  const reconnected = { callId: 'call-1', participantId: 'participant-amina', userId: PEER };

  test('#25359 — `call:peer-reconnecting` marque le pair, `call:peer-reconnected` le lève, un événement absent ne change rien', async () => {
    const h = await connected();
    expect(h.call()?.members[PEER]?.peerReconnecting === true).toBe(false);
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, { ...reconnecting, callId: 'autre' });
    expect(h.call()?.members[PEER]?.peerReconnecting === true).toBe(false);
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(true);
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTED, reconnected);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(false);
  });

  test('#25359 — une charge sans `userId` ne marque personne, même si son `participantId` égale une ligne connue', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, { callId: 'call-1', participantId: 'p-2', attempt: 1 });
    expect(h.call()?.members[PEER]?.peerReconnecting === true).toBe(false);
  });

  test('#25359 — la marque se lève au bout de la grâce, même pendant un enregistrement d’écran du pair', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: true, kind: 'recording' });
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting);
    h.advance(CALL_REJOIN_GRACE_MS - 1);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(true);
    h.advance(1);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(false);
    expect(h.call()?.members[PEER]?.capturing).toBe(true);
  });

  test('#25359 — le lien dégradé du pair s’éteint aussi pendant qu’il enregistre l’écran', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: true, kind: 'recording' });
    h.engine.handle(SERVER_EVENTS.CALL_QUALITY_ALERT, { callId: 'call-1', userId: PEER, metric: 'rtt' });
    expect(h.call()?.members[PEER]?.weakNetwork).toBe(true);
    h.advance(15_000);
    expect(h.call()?.members[PEER]?.weakNetwork).toBe(false);
    expect(h.call()?.members[PEER]?.capturing).toBe(true);
  });

  test('#25359 — une nouvelle reconnexion après un retour repart pour une grâce entière', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting);
    h.advance(10_000);
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTED, reconnected);
    h.advance(10_000);
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, { ...reconnecting, attempt: 2 });
    h.advance(CALL_REJOIN_GRACE_MS - 1);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(true);
    h.advance(1);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(false);
  });

  test('#25359 — la marque se lève quand le pair revient dans l’appel', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    expect(h.call()?.members[PEER]?.peerReconnecting === true).toBe(false);
  });

  test('#25359 — la marque part avec le pair qui quitte l’appel de groupe', async () => {
    const h = harness();
    await h.engine.start({ ...DIRECT, isGroup: true });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-3', userId: 'u-b', username: 'bruno', displayName: 'Bruno' } });
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting);
    expect(h.call()?.members[PEER]?.peerReconnecting).toBe(true);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_LEFT, { callId: 'call-1', participantId: 'p-2', userId: PEER });
    expect(h.call()?.phase.kind).not.toBe('ended');
    expect(h.call()?.members[PEER]).toBeUndefined();
    h.advance(CALL_REJOIN_GRACE_MS);
    expect(h.call()?.members[PEER]).toBeUndefined();
  });

  test('#25359 — la marque se lève avec l’appel qui finit, et aucune minuterie ne survit', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_PEER_RECONNECTING, reconnecting);
    h.engine.hangup();
    expect(h.call()?.phase.kind).toBe('ended');
    expect(h.call()?.members[PEER]?.peerReconnecting === true).toBe(false);
    h.advance(CALL_REJOIN_GRACE_MS);
    expect(h.call()?.members[PEER]?.peerReconnecting === true).toBe(false);
  });

  test('`call:screen-capture-alert` : le pair capture l’écran, puis arrête ; l’alerte d’un autre appel est ignorée', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'autre', userId: PEER, isCapturing: true });
    expect(h.call()?.members[PEER]?.capturing).toBe(false);
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', participantId: 'p-2', isCapturing: true });
    expect(h.call()?.members[PEER]?.capturing).toBe(true);
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: false });
    expect(h.call()?.members[PEER]?.capturing).toBe(false);
  });

  test('#16665 — une capture ponctuelle entre au journal, et sa puce s’éteint seule sans éteindre l’alerte de lien', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_QUALITY_ALERT, { callId: 'call-1', userId: PEER, metric: 'rtt', value: 400, threshold: 300 });
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: true, kind: 'screenshot' });
    expect(h.call()?.members[PEER]?.capturing).toBe(true);
    expect(h.call()?.journalNotes?.map((note) => [note.kind, note.userId])).toEqual([['screenshot', PEER]]);
    h.advance(5_000);
    expect(h.call()?.members[PEER]?.capturing).toBe(false);
    expect(h.call()?.members[PEER]?.weakNetwork).toBe(true);
  });

  test('#16665 — une capture ponctuelle pendant un enregistrement d’écran n’éteint pas la puce', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: true, kind: 'recording' });
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: true, kind: 'screenshot' });
    h.advance(5_000);
    expect(h.call()?.members[PEER]?.capturing).toBe(true);
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: false, kind: 'screenshot' });
    expect(h.call()?.members[PEER]?.capturing).toBe(true);
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: false, kind: 'recording' });
    expect(h.call()?.members[PEER]?.capturing).toBe(false);
  });

  test('#16665 — un enregistrement qui commence après une capture ponctuelle annule l’extinction de la puce', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: true, kind: 'screenshot' });
    h.advance(2_000);
    h.engine.handle(SERVER_EVENTS.CALL_SCREEN_CAPTURE_ALERT, { callId: 'call-1', userId: PEER, isCapturing: true, kind: 'recording' });
    h.advance(5_000);
    expect(h.call()?.members[PEER]?.capturing).toBe(true);
  });

  test('#16665 — l’enregistrement consenti note son début et sa fin au journal', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_RECORDING_STARTED, { callId: 'call-1', recordingId: 'r1', recorderId: PEER, startedAt: 'x', kind: 'audio' });
    h.engine.handle(SERVER_EVENTS.CALL_RECORDING_STOPPED, { callId: 'call-1', recordingId: 'r1', reason: 'stopped', byUserId: PEER, wasRecording: true });
    h.engine.handle(SERVER_EVENTS.CALL_RECORDING_STARTED, { callId: 'autre', recordingId: 'r2', recorderId: PEER });
    expect(h.call()?.journalNotes?.map((note) => note.kind)).toEqual(['call-recording-started', 'call-recording-stopped']);
  });

  test('au raccroché, `call:analytics` part UNE fois, avec le codec lu, les reprises, les transitions réseau et la qualité', async () => {
    const h = await connected([{ total: total({ level: 'excellent', rtt: 60, packetLoss: 0 }), stage: 'sending', codec: 'VP8', profile: 'wifi', audioBitrate: 32_000, path: 'direct' }, { total: total({ level: 'poor', rtt: 500, packetLoss: 10 }), stage: 'sending', codec: 'VP8', profile: 'wifi', audioBitrate: 32_000, path: 'direct' }]);
    await h.sampleQuality();
    h.advance(2_000);
    await h.sampleQuality();
    h.linkState(h.links[0] as FakeLink, 'reconnecting');
    h.linkState(h.links[0] as FakeLink, 'connected');
    h.networkChanged();
    h.advance(60_000);
    h.engine.hangup();
    const analytics = h.emitted.filter(([event]) => event === CLIENT_EVENTS.CALL_ANALYTICS);
    expect(analytics).toHaveLength(1);
    expect(analytics[0]?.[1]).toMatchObject({
      callId: 'call-1',
      setupTimeMs: 4_500,
      negotiationTimeMs: 1_500,
      durationSeconds: 62,
      reconnectionCount: 1,
      networkTransitions: 1,
      averageRtt: 280,
      averagePacketLoss: 5,
      maxPacketLoss: 10,
      codec: 'VP8',
      transcriptionUsed: false,
      qualityDistribution: { excellent: 0.5, good: 0, fair: 0, poor: 0.5 },
      platform: 'web',
      deviceModel: 'Chrome · Linux',
      isVideo: false,
      endReason: 'local',
    });
  });

  test('au raccroché, la qualité médiatique part du DERNIER relevé, sans relire `getStats` sur des liens fermés (#19876)', async () => {
    const peer = { freezeCount: 2, totalFreezesDuration: 0.9, jitterBufferDelay: 4.8, jitterBufferEmittedCount: 96, concealedSamples: 480, nackCount: 12, pliCount: 3, qualityLimitationReason: 'bandwidth', candidateType: 'relay', relayProtocol: 'udp' };
    const h = await connected([{ total: total({ rtt: 200, packetLoss: 2, jitter: 20 }), stage: 'sending', codec: 'VP8', profile: 'wifi', audioBitrate: 32_000, path: 'relay', media: { [PEER]: peer } }]);
    await h.sampleQuality();
    h.engine.hangup();
    expect(h.emitted.find(([event]) => event === CLIENT_EVENTS.CALL_ANALYTICS)?.[1]).toMatchObject({ freezeCount: 2, totalFreezesDuration: 0.9, jitterBufferDelay: 50, concealedSamples: 480, nackCount: 12, pliCount: 3, qualityLimitationReason: 'bandwidth', mos: 3.76, candidateType: 'relay', relayProtocol: 'udp' });
  });

  test('des sous-titres AFFICHÉS comptent dans le rapport ; reçus mais masqués, non', async () => {
    const segment = { callId: 'call-1', segment: { id: 's1', speakerId: PEER, text: 'hello', translatedText: 'bonjour', startMs: 0, endMs: 1, isFinal: true, sourceLanguage: 'en', targetLanguage: 'fr' } };
    const hidden = await connected();
    hidden.engine.handle(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, segment);
    hidden.engine.hangup();
    expect(hidden.emitted.find(([event]) => event === CLIENT_EVENTS.CALL_ANALYTICS)?.[1]).toMatchObject({ transcriptionUsed: false });
    const shown = await connected();
    shown.engine.handle(SERVER_EVENTS.CALL_TRANSLATED_SEGMENT, segment);
    shown.engine.toggleCaptions();
    shown.engine.hangup();
    expect(shown.emitted.find(([event]) => event === CLIENT_EVENTS.CALL_ANALYTICS)?.[1]).toMatchObject({ transcriptionUsed: true });
  });

  test('un appel sans réponse rapporte un établissement à -1', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.advance(OUTGOING_RING_TIMEOUT_MS);
    expect(h.emitted.find(([event]) => event === CLIENT_EVENTS.CALL_ANALYTICS)?.[1]).toMatchObject({ setupTimeMs: -1, negotiationTimeMs: -1, durationSeconds: 0, endReason: 'missed' });
  });
});

describe('le micro coupé reste coupé, quel que soit le moment où on le coupe (#8434)', () => {
  const PEER_JOINED = { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } };
  const audioOf = (h: ReturnType<typeof harness>) => (h.call()?.localStream?.getAudioTracks() ?? []).map((t) => t.enabled);
  const settingsOf = (h: ReturnType<typeof harness>, event: string) => (h.requested.find(([name]) => name === event)?.[1] as { settings: { audioEnabled: boolean } } | undefined)?.settings;

  test('coupé AVANT que le micro soit prêt (appel sortant) : la piste naît coupée et le serveur l’apprend', async () => {
    const h = harness();
    const starting = h.engine.start(DIRECT);
    h.engine.toggleMic();
    await starting;
    expect(h.call()?.micMuted).toBe(true);
    expect(audioOf(h)).toEqual([false]);
    expect(settingsOf(h, CLIENT_EVENTS.CALL_INITIATE)?.audioEnabled).toBe(false);
  });

  test('coupé pendant le décroché (appel entrant) : la piste naît coupée et call:join le dit', async () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { callId: 'call-9', conversationId: 'c-1', mode: 'p2p', type: 'audio', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] });
    const accepting = h.engine.accept();
    h.engine.toggleMic();
    await accepting;
    expect(audioOf(h)).toEqual([false]);
    expect(settingsOf(h, CLIENT_EVENTS.CALL_JOIN)?.audioEnabled).toBe(false);
  });

  test('coupé pendant qu’on rejoint un appel en cours : même chose', async () => {
    const h = harness();
    const joining = h.engine.join({ ...DIRECT, callId: 'call-1' });
    h.engine.toggleMic();
    await joining;
    expect(audioOf(h)).toEqual([false]);
    expect(settingsOf(h, CLIENT_EVENTS.CALL_JOIN)?.audioEnabled).toBe(false);
  });

  const mutedInCall = async (request: StartCallRequest = DIRECT) => {
    const h = harness();
    await h.engine.start(request);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, PEER_JOINED);
    h.linkState(h.links[0] as FakeLink, 'connected');
    h.engine.toggleMic();
    return h;
  };

  test('partager l’écran puis l’arrêter ne rouvre pas le micro', async () => {
    const h = await mutedInCall({ ...DIRECT, media: 'video' });
    await h.engine.toggleScreen();
    expect(audioOf(h)).toEqual([false]);
    await h.engine.toggleScreen();
    expect(audioOf(h)).toEqual([false]);
    expect(h.call()?.micMuted).toBe(true);
  });

  test('allumer, retourner ou changer la caméra ne rouvre pas le micro', async () => {
    const h = await mutedInCall();
    await h.engine.toggleCamera();
    await h.engine.switchCamera();
    await h.engine.replaceInput('camera', track('video') as unknown as MediaStreamTrack);
    expect(audioOf(h)).toEqual([false]);
  });

  test('la reconnexion du socket re-rejoint micro coupé', async () => {
    const h = await mutedInCall();
    h.binding.authenticated();
    expect((h.requested.at(-1)?.[1] as { settings: { audioEnabled: boolean } }).settings.audioEnabled).toBe(false);
    expect(audioOf(h)).toEqual([false]);
  });

  test('une reprise ICE (renégociation) ne touche pas au micro', async () => {
    const h = await mutedInCall();
    h.linkState(h.links[0] as FakeLink, 'reconnecting');
    h.linkState(h.links[0] as FakeLink, 'connected');
    expect(audioOf(h)).toEqual([false]);
    expect(h.call()?.micMuted).toBe(true);
  });
});


describe('les effets de ma vidéo partent sur la piste ENVOYÉE (#8442)', () => {
  const PEER_JOINED = { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } };

  /* Un port d'effets doublé : chaque caméra devient une piste « traitée » ; `refresh` en bâtit une neuve. */
  function effectsPort() {
    const released: FakeTrack[] = [];
    const wrapped: FakeTrack[] = [];
    let used: readonly string[] = [];
    let failureHandler: ((camera: MediaStreamTrack) => void) | null = null;
    const port: CameraEffectsPort = {
      wrap: async (camera) => {
        wrapped.push(camera as unknown as FakeTrack);
        return track('video') as unknown as MediaStreamTrack;
      },
      refresh: async () => track('video') as unknown as MediaStreamTrack,
      release: (sent) => void released.push(sent as unknown as FakeTrack),
      used: () => used,
      onFailure: (handler) => void (failureHandler = handler),
    };
    return { port, released, wrapped, use: (names: readonly string[]) => void (used = names), fail: (camera: MediaStreamTrack) => failureHandler?.(camera) };
  }

  const inVideoCall = async (fx: ReturnType<typeof effectsPort>) => {
    const h = harness({ cameraEffects: fx.port });
    await h.engine.start({ ...DIRECT, media: 'video' });
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, PEER_JOINED);
    h.linkState(h.links[0] as FakeLink, 'connected');
    return h;
  };

  test('la caméra acquise au départ passe par les effets : c’est la piste traitée qui part', async () => {
    const fx = effectsPort();
    const h = await inVideoCall(fx);
    expect(fx.wrapped).toHaveLength(1);
    const sent = h.call()?.localStream?.getVideoTracks()[0];
    expect(sent).not.toBe(fx.wrapped[0] as unknown as MediaStreamTrack);
    expect(h.links[0]?.deps.localStream.getVideoTracks()[0]).toBe(sent as MediaStreamTrack);
  });

  test('changer d’effet remplace la piste sur chaque lien, sans relâcher la caméra', async () => {
    const fx = effectsPort();
    const h = await inVideoCall(fx);
    const before = h.call()?.localStream?.getVideoTracks()[0];
    await h.engine.refreshEffects();
    const after = h.call()?.localStream?.getVideoTracks()[0];
    expect(after).not.toBe(before as MediaStreamTrack);
    expect(h.links[0]?.sent.at(-1)).toBe(after);
    expect(fx.released).toEqual([]);
  });

  test('un traitement d’effets qui meurt remplace la piste sur chaque lien, sans renégociation (#9187)', async () => {
    const fx = effectsPort();
    const h = await inVideoCall(fx);
    const before = h.call()?.localStream?.getVideoTracks()[0];
    const raw = track('video') as unknown as MediaStreamTrack;
    fx.fail(raw);
    await flush();
    const after = h.call()?.localStream?.getVideoTracks()[0];
    expect(after).toBe(raw);
    expect(after).not.toBe(before as MediaStreamTrack);
    expect(h.links[0]?.sent.at(-1)).toBe(raw);
  });

  test('éteindre la caméra relâche la piste traitée par les effets', async () => {
    const fx = effectsPort();
    const h = await inVideoCall(fx);
    const sent = h.call()?.localStream?.getVideoTracks()[0];
    await h.engine.toggleCamera();
    expect(fx.released).toEqual([sent as unknown as FakeTrack]);
  });

  test('un écran partagé ne passe pas par les effets, et les effets ne s’y appliquent pas', async () => {
    const fx = effectsPort();
    const h = await inVideoCall(fx);
    await h.engine.toggleScreen();
    const display = h.displays[0];
    expect(fx.wrapped).toHaveLength(1);
    await h.engine.refreshEffects();
    expect(h.call()?.localStream?.getVideoTracks()).toEqual([display] as unknown as MediaStreamTrack[]);
  });

  test('raccrocher relâche la piste traitée (caméra comprise)', async () => {
    const fx = effectsPort();
    const h = await inVideoCall(fx);
    const sent = h.call()?.localStream?.getVideoTracks()[0];
    h.engine.hangup();
    expect(fx.released).toContain(sent as unknown as FakeTrack);
  });

  test('le micro coupé reste coupé quand on pose un effet (#8434)', async () => {
    const fx = effectsPort();
    const h = await inVideoCall(fx);
    h.engine.toggleMic();
    await h.engine.refreshEffects();
    expect(h.call()?.localStream?.getAudioTracks().map((t) => t.enabled)).toEqual([false]);
  });

  test('call:analytics nomme les effets posés pendant l’appel — effectsUsed et filtersUsed', async () => {
    const fx = effectsPort();
    const h = await inVideoCall(fx);
    fx.use(['filter:warm', 'background-blur']);
    await h.engine.refreshEffects();
    fx.use([]);
    await h.engine.refreshEffects();
    h.engine.hangup();
    expect(h.emitted.find(([event]) => event === CLIENT_EVENTS.CALL_ANALYTICS)?.[1]).toMatchObject({ effectsUsed: ['filter:warm', 'background-blur'], filtersUsed: true });
  });

  test('un rapport de fin dont le module ne charge pas ne retient pas le raccroché : l’appel se termine, sans `call:analytics` (#19894)', async () => {
    const h = harness({ reports: lazyCallReports(() => Promise.reject(new Error('chunk introuvable'))) });
    await h.engine.start(DIRECT);
    h.engine.hangup();
    await flush();
    expect(h.call()?.phase).toEqual({ kind: 'ended', reason: 'local', detail: null });
    expect(h.names(h.requested)).toContain(CLIENT_EVENTS.CALL_END);
    expect(h.names(h.emitted)).not.toContain(CLIENT_EVENTS.CALL_ANALYTICS);
  });

  test('un rapport de fin dont le module arrive après le raccroché part à son arrivée (#19894)', async () => {
    const h = harness({ reports: lazyCallReports(() => new Promise((resolve) => setTimeout(() => resolve({ analyticsPayload: (telemetry, context) => analyticsPayload(telemetry, { ...context, deviceModel: 'Chrome · Linux' }), qualityReport }), 0))) });
    await h.engine.start(DIRECT);
    h.engine.hangup();
    expect(h.names(h.emitted)).not.toContain(CLIENT_EVENTS.CALL_ANALYTICS);
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(h.emitted.find(([event]) => event === CLIENT_EVENTS.CALL_ANALYTICS)?.[1]).toMatchObject({ callId: 'call-1', endReason: 'local' });
  });

  test('sans effet, l’analytique le dit', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.hangup();
    expect(h.emitted.find(([event]) => event === CLIENT_EVENTS.CALL_ANALYTICS)?.[1]).toMatchObject({ effectsUsed: [], filtersUsed: false });
  });
});

describe('les contrôles d’un appel en cours passent par le moteur (#8433, #8438)', () => {
  const connectedCall = async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
    h.linkState(h.links[0] as FakeLink, 'connected');
    return h;
  };

  test('qui lance l’appel en est l’initiateur ; qui décroche lit l’initiateur de l’appel', async () => {
    const h = await connectedCall();
    expect(h.call()?.initiatorId).toBe(ME);
    const joined = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: { success: true, data: { callSession: { initiatorId: PEER, participants: [] }, iceServers: [] } } } });
    joined.engine.handle(SERVER_EVENTS.CALL_INITIATED, { callId: 'call-9', conversationId: 'c-1', type: 'audio', initiator: { userId: PEER, username: 'amina' }, participants: [] });
    await joined.engine.accept();
    expect(joined.call()?.initiatorId).toBe(PEER);
  });

  test('une invitation sonne « X vous invite à un appel de groupe » : qui invite, et un groupe', () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { callId: 'call-9', conversationId: 'c-1', type: 'audio', conversationType: 'direct', initiator: { userId: PEER, username: 'amina', displayName: 'Amina' }, invitedBy: { userId: 'u-b', username: 'bruno', displayName: 'Bruno' }, isGroup: true, participants: [] });
    expect(h.call()).toMatchObject({ phase: { kind: 'incoming' }, invitedBy: 'Bruno', callerName: 'Bruno', isGroup: true, initiatorId: PEER });
  });

  test('coupé par l’admin : la piste se coupe et les autres l’apprennent par call:toggle-audio', async () => {
    const h = await connectedCall();
    h.engine.handle(SERVER_EVENTS.CALL_MUTED_BY_MODERATOR, { callId: 'call-1', byUserId: PEER });
    expect(h.call()?.micMuted).toBe(true);
    expect(h.call()?.localStream?.getAudioTracks().every((audio) => !audio.enabled)).toBe(true);
    expect(h.emitted.find(([event]) => event === CLIENT_EVENTS.CALL_TOGGLE_AUDIO)?.[1]).toEqual({ callId: 'call-1', enabled: false });
    h.engine.toggleMic();
    expect(h.call()?.micMuted).toBe(false);
  });

  test('l’invité d’un duo sonne chez moi, et le duo devient groupe', async () => {
    const h = await connectedCall();
    await h.engine.invite({ userId: 'u-b', name: 'Bruno', avatar: null });
    expect(h.call()?.members['u-b']?.link).toBe('ringing');
    expect(h.call()?.isGroup).toBe(true);
    expect(h.call()?.phase.kind).toBe('connected');
  });
});
