import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import type { CameraEffectsPort } from '@/lib/calls/camera-effects';
import { flush, harness, ME, PEER, stream, track, type FakeLink, type FakeTrack } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';
import { INCOMING_RING_SAFETY_MS } from './engine-ring';

/**
 * LA SALLE REJOINTE ET L'OFFRE REÇUE PENDANT LA SONNERIE (#24457) — l'appelé
 * rejoint la salle à la sonnerie (marqueur `onRing`), garde l'offre sans
 * répondre, n'ouvre le média que s'il est DÉJÀ accordé, et répond aussitôt au
 * décroché.
 */

afterEach(() => resetCallTransportForTests());

const INITIATED = (type: 'audio' | 'video' = 'audio', extra: Record<string, unknown> = {}) => ({
  callId: 'call-9',
  conversationId: 'c-1',
  mode: 'p2p',
  type,
  initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null },
  participants: [],
  iceServers: [{ urls: 'turn:turn.example' }],
  ...extra,
});

const OFFER = { callId: 'call-9', signal: { type: 'offer', from: PEER, to: ME, sdp: 'v=0', negotiationId: 1 } };
const CANDIDATE = { callId: 'call-9', signal: { type: 'ice-candidate', from: PEER, to: ME, candidate: 'candidate:1', negotiationId: 1 } };

const joins = (h: ReturnType<typeof harness>) => h.requested.filter(([event]) => event === CLIENT_EVENTS.CALL_JOIN).map(([, payload]) => payload as Record<string, unknown>);
const warm = (options: Parameters<typeof harness>[0] = {}) => harness({ ringWarmup: true, ...options });
const granted = { mediaGranted: async () => true };

describe('à la sonnerie : la salle est rejointe', () => {
  test('call:join part tout de suite avec le marqueur onRing, sans attendre aucun média', async () => {
    const h = warm();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED('video'));
    await flush();
    expect(joins(h)).toEqual([{ callId: 'call-9', onRing: true, settings: { audioEnabled: true, videoEnabled: true } }]);
    expect(h.call()?.phase.kind).toBe('incoming');
  });

  test('l’appelé qui n’a pas la sonnerie chaude (ringWarmup coupé) garde le chemin d’avant', async () => {
    const h = harness();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    expect(joins(h)).toEqual([]);
    expect(h.links).toHaveLength(0);
  });

  test('le refus de la passerelle (ancienne version) ne coupe pas la sonnerie : le décroché rejoint comme avant', async () => {
    const h = warm({ acks: { [CLIENT_EVENTS.CALL_JOIN]: { success: false, error: { code: 'VALIDATION_ERROR', message: 'no' } } } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    await flush();
    expect(h.call()?.phase.kind).toBe('incoming');
    await h.engine.accept();
    expect(joins(h)).toHaveLength(2);
    expect(joins(h)[1]).toEqual({ callId: 'call-9', settings: { audioEnabled: true, videoEnabled: false } });
  });
});

describe('à la sonnerie : l’offre est gardée, jamais répondue', () => {
  test('l’offre de l’appelant ouvre un lien RETENU, avec les serveurs de call:initiated', async () => {
    const h = warm();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, CANDIDATE);
    await flush();
    const link = h.links[0] as FakeLink;
    expect(h.links).toHaveLength(1);
    expect(link.deps.holdAnswer).toBe(true);
    expect(link.deps.iceServers).toEqual([{ urls: 'turn:turn.example' }]);
    expect(link.received).toEqual(['offer', 'candidate']);
    expect(link.received).not.toContain('answer-released');
    expect(h.call()?.phase.kind).toBe('incoming');
  });

  test('un accusé de salle SANS serveurs ne vide pas ceux du lien retenu (#24464)', async () => {
    const h = warm();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    expect((h.links[0] as FakeLink).iceServers).toEqual([]);
  });

  test('un signal d’un autre que l’appelant est jeté', async () => {
    const h = warm();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, { callId: 'call-9', signal: { type: 'offer', from: 'u-stranger', to: ME, sdp: 'v=0', negotiationId: 1 } });
    await flush();
    expect(h.links).toHaveLength(0);
  });

  test('le flux distant ne paraît pas pendant la sonnerie, puis paraît au décroché', async () => {
    const h = warm();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    const link = h.links[0] as FakeLink;
    link.deps.onRemoteStream(stream([track('audio')]));
    expect(h.call()?.remoteStreams).toEqual({});
    await h.engine.accept();
    expect(Object.keys(h.call()?.remoteStreams ?? {})).toEqual([PEER]);
  });

  test('un état de lien pendant la sonnerie ne fait pas sortir l’écran de sa phase', async () => {
    const h = warm();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    expect(h.call()?.phase.kind).toBe('incoming');
    expect(h.names(h.emitted)).not.toContain(CLIENT_EVENTS.CALL_SIGNAL);
  });
});

describe('le média de la sonnerie ne pose jamais la question', () => {
  test('permission non accordée : rien ne s’ouvre à la sonnerie, le décroché ouvre le média', async () => {
    let opened = 0;
    const h = warm({ mediaGranted: async () => false, acquireMedia: async () => (opened++, stream([track('audio')])) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    await flush();
    expect(opened).toBe(0);
    await h.engine.accept();
    expect(opened).toBe(1);
  });

  test('sans dépendance de permission : rien ne s’ouvre non plus', async () => {
    let opened = 0;
    const h = warm({ acquireMedia: async () => (opened++, stream([track('audio')])) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    await flush();
    expect(opened).toBe(0);
  });

  test('permission déjà accordée : le média s’ouvre à la sonnerie et le décroché le REPREND, sans second accès', async () => {
    const opened: FakeTrack[] = [];
    const h = warm({ ...granted, acquireMedia: async () => { const mic = track('audio'); opened.push(mic); return stream([mic]); } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    await flush();
    expect(opened).toHaveLength(1);
    expect(h.call()?.localStream).toBeNull();
    await h.engine.accept();
    expect(opened).toHaveLength(1);
    expect(h.call()?.localStream).not.toBeNull();
    expect(opened[0]?.readyState).toBe('live');
  });

  test('un échec du média à la sonnerie est muet : la sonnerie continue, le décroché réessaie', async () => {
    let attempts = 0;
    const h = warm({ ...granted, acquireMedia: async () => { attempts += 1; if (attempts === 1) throw new Error('busy'); return stream([track('audio')]); } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    await flush();
    expect(h.call()?.phase.kind).toBe('incoming');
    await h.engine.accept();
    expect(attempts).toBe(2);
    expect(h.call()?.phase.kind).toBe('connecting');
  });
});

describe('le média de la sonnerie appartient à SA sonnerie', () => {
  test('« Répondre sans vidéo » rend la caméra TRAITÉE aux effets : la caméra brute ne reste pas allumée', async () => {
    const released: MediaStreamTrack[] = [];
    const processed = track('video');
    const effects: CameraEffectsPort = {
      wrap: async () => processed as unknown as MediaStreamTrack,
      refresh: async (sent) => sent,
      release: (sent) => void released.push(sent),
      used: () => [],
      onFailure: () => undefined,
    };
    const h = warm({ ...granted, cameraEffects: effects, acquireMedia: async () => stream([track('audio'), track('video')]) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED('video'));
    await flush();
    await h.engine.accept({ audioOnly: true });
    expect(released).toEqual([processed as unknown as MediaStreamTrack]);
    expect(h.call()?.cameraOn).toBe(false);
  });

  test('la caméra qui n’a pas pu s’ouvrir à la sonnerie se retente au décroché, et son échec se DIT', async () => {
    let attempts = 0;
    const h = warm({
      ...granted,
      acquireMedia: async (options) => {
        attempts += 1;
        options.onCameraFailed?.('unavailable');
        return stream([track('audio')]);
      },
    });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED('video'));
    await flush();
    expect(h.notices.getState().notice).toBeNull();
    await h.engine.accept();
    expect(attempts).toBe(2);
    expect(h.notices.getState().notice).toEqual({ kind: 'camera-failed', failure: 'unavailable' });
  });

  test('le média d’une sonnerie refusée ne sert jamais au décroché d’un appel suivant', async () => {
    const first = track('audio');
    const second = track('audio');
    let attempts = 0;
    const h = warm({ ...granted, acquireMedia: async () => stream([++attempts === 1 ? first : second]) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    await flush();
    h.engine.decline();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED('audio', { callId: 'call-10', isGroup: true, conversationTitle: 'Équipe' }));
    await flush();
    await h.engine.accept();
    expect(first.readyState).toBe('ended');
    expect(h.call()?.localStream?.getAudioTracks()).toEqual([second as unknown as MediaStreamTrack]);
  });
});

describe('au décroché : réponse immédiate', () => {
  test('les pistes passent au lien retenu, sa réponse part, et call:join part SANS marqueur', async () => {
    const mic = track('audio');
    const h = warm({ ...granted, acquireMedia: async () => stream([mic]) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    const link = h.links[0] as FakeLink;
    await h.engine.accept();
    await flush();
    expect(link.deps.localStream.getAudioTracks()).toEqual([mic as unknown as MediaStreamTrack]);
    expect(link.received).toContain('answer-released');
    expect(joins(h)).toHaveLength(2);
    expect('onRing' in (joins(h)[1] ?? {})).toBe(false);
    expect(h.call()?.phase.kind).toBe('connecting');
    expect(h.links).toHaveLength(1);
  });

  test('le décroché sans média accordé ouvre le micro puis répond sur le même lien', async () => {
    const h = warm({ mediaGranted: async () => false });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    await h.engine.accept();
    await flush();
    const link = h.links[0] as FakeLink;
    expect(h.links).toHaveLength(1);
    expect(link.deps.localStream.getAudioTracks()).toHaveLength(1);
    expect(link.received).toContain('answer-released');
  });

  test('« Répondre sans vidéo » : la caméra ouverte à la sonnerie est arrêtée et ne part jamais', async () => {
    const camera = track('video');
    const mic = track('audio');
    const h = warm({ ...granted, acquireMedia: async () => stream([mic, camera]) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED('video'));
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    await h.engine.accept({ audioOnly: true });
    await flush();
    const link = h.links[0] as FakeLink;
    expect(camera.readyState).toBe('ended');
    expect(link.deps.localStream.getVideoTracks()).toEqual([]);
    expect(h.call()?.cameraOn).toBe(false);
    expect(h.emitted).toContainEqual([CLIENT_EVENTS.CALL_TOGGLE_VIDEO, { callId: 'call-9', enabled: false }]);
  });

  test('micro coupé avant de décrocher : la piste née à la sonnerie est coupée et la ligne annoncée à la sonnerie est corrigée', async () => {
    const mic = track('audio');
    const h = warm({ ...granted, acquireMedia: async () => stream([mic]) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    await flush();
    await h.engine.accept({ micMuted: true });
    expect(mic.enabled).toBe(false);
    expect(h.emitted).toContainEqual([CLIENT_EVENTS.CALL_TOGGLE_AUDIO, { callId: 'call-9', enabled: false }]);
  });

  test('sans ligne annoncée à la sonnerie (jointure refusée), aucune correction ne part', async () => {
    const h = warm({ acks: { [CLIENT_EVENTS.CALL_JOIN]: { success: false, error: { code: 'VALIDATION_ERROR', message: 'no' } } } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    await flush();
    await h.engine.accept({ micMuted: true });
    expect(h.names(h.emitted)).not.toContain(CLIENT_EVENTS.CALL_TOGGLE_AUDIO);
  });

  test('masqué sans relais (#25358) : l’échec se dit au décroché, et le décroché ne rejoint pas la salle qu’il vient de quitter', async () => {
    const h = warm();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    const link = h.links[0] as FakeLink;
    Object.assign(link, { answer: async () => link.deps.onRelayMissing?.() });
    expect(h.call()?.phase.kind).toBe('incoming');
    await h.engine.accept();
    await flush();
    expect(h.call()?.phase).toMatchObject({ kind: 'ended', reason: 'failed', detail: 'RELAY_REQUIRED' });
    expect(h.names(h.requested).filter((event) => event === CLIENT_EVENTS.CALL_END)).toHaveLength(1);
    expect(joins(h)).toEqual([{ callId: 'call-9', onRing: true, settings: { audioEnabled: true, videoEnabled: false } }]);
  });

  test('décrocher avant l’accusé du join de sonnerie : une seule réponse, aucun départ', async () => {
    let release: (value: unknown) => void = () => undefined;
    const slow = new Promise((resolve) => (release = resolve));
    const h = warm({ acks: { [CLIENT_EVENTS.CALL_JOIN]: slow } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    const accepted = h.engine.accept();
    await flush();
    release({ success: true, data: { callSession: { participants: [] }, iceServers: [] } });
    await accepted;
    await flush();
    expect(h.requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END)).toEqual([]);
    expect((h.links[0] as FakeLink).received.filter((entry) => entry === 'answer-released')).toHaveLength(1);
  });
});

describe('la sonnerie s’arrête : lien fermé, caméra relâchée', () => {
  const ringing = async (type: 'audio' | 'video' = 'video') => {
    const mic = track('audio');
    const camera = track('video');
    const h = warm({ ...granted, acquireMedia: async () => stream([mic, camera]) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED(type));
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    return { h, mic, camera, link: h.links[0] as FakeLink };
  };

  test('refus : rejected part, le lien est fermé, micro et caméra rendus', async () => {
    const { h, mic, camera, link } = await ringing();
    h.engine.decline();
    expect(h.requested).toContainEqual([CLIENT_EVENTS.CALL_END, { callId: 'call-9', reason: 'rejected' }]);
    expect(link.closed).toBe(true);
    expect(mic.readyState).toBe('ended');
    expect(camera.readyState).toBe('ended');
    expect(h.call()).toBeNull();
  });

  test('expiration de la sonnerie : lien fermé, caméra relâchée', async () => {
    const { h, camera, link } = await ringing();
    h.advance(INCOMING_RING_SAFETY_MS + 1);
    expect(link.closed).toBe(true);
    expect(camera.readyState).toBe('ended');
    expect(h.call()).toBeNull();
  });

  test('l’appelant raccroche (call:ended) : lien fermé, caméra relâchée', async () => {
    const { h, camera, link } = await ringing();
    h.engine.handle(SERVER_EVENTS.CALL_ENDED, { callId: 'call-9', reason: 'missed', endedBy: PEER, duration: 0 });
    expect(link.closed).toBe(true);
    expect(camera.readyState).toBe('ended');
  });

  test('décroché ailleurs (deux onglets du même compte) : ce lien se ferme SANS rien dire à la passerelle', async () => {
    const { h, link, camera } = await ringing();
    const before = h.requested.length + h.emitted.length;
    h.engine.handle(SERVER_EVENTS.CALL_ALREADY_ANSWERED, { callId: 'call-9' });
    expect(link.closed).toBe(true);
    expect(camera.readyState).toBe('ended');
    expect(h.requested.length + h.emitted.length).toBe(before);
  });

  test('le média qui arrive APRÈS la fin de la sonnerie est rendu aussitôt', async () => {
    let resolveMedia: (value: MediaStream) => void = () => undefined;
    const late = new Promise<MediaStream>((resolve) => (resolveMedia = resolve));
    const camera = track('video');
    const h = warm({ ...granted, acquireMedia: () => late });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED('video'));
    await flush();
    h.engine.decline();
    resolveMedia(stream([track('audio'), camera]));
    await flush();
    expect(camera.readyState).toBe('ended');
  });
});

describe('le lien d’aperçu reste distinct', () => {
  test('l’aperçu passe par call:preview-signal pendant que le lien de l’appel garde l’offre', async () => {
    const h = warm();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INITIATED('video'));
    h.engine.handle(SERVER_EVENTS.CALL_PREVIEW_SIGNAL, OFFER);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    expect(h.links).toHaveLength(2);
    expect((h.links[0] as FakeLink).deps.receiveOnly).toBe(true);
    expect((h.links[1] as FakeLink).deps.holdAnswer).toBe(true);
  });
});

const GROUP = () => INITIATED('audio', { isGroup: true, conversationTitle: 'Équipe' });
const B = 'u-b';
const offerFrom = (from: string) => ({ callId: 'call-9', signal: { type: 'offer', from, to: ME, sdp: 'v=0', negotiationId: 1 } });
const joinedPayload = (userId: string) => ({ callId: 'call-9', participant: { id: `p-${userId}`, userId, username: userId, displayName: userId, isAudioEnabled: true, isVideoEnabled: false } });

describe('un appel de groupe sonne comme un appel direct (#25357)', () => {
  test('call:join part à la sonnerie avec onRing, sans attendre aucun média', async () => {
    const h = warm();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, GROUP());
    await flush();
    expect(joins(h)).toEqual([{ callId: 'call-9', onRing: true, settings: { audioEnabled: true, videoEnabled: false } }]);
    expect(h.call()?.phase.kind).toBe('incoming');
  });

  test('deux membres présents : chaque offre est retenue, sans réponse ni candidat, puis le décroché répond à chacune', async () => {
    const h = warm({ ...granted, acquireMedia: async () => stream([track('audio')]) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, GROUP());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, offerFrom(B));
    await flush();
    expect(h.links).toHaveLength(2);
    for (const link of h.links) expect(link.deps.holdAnswer).toBe(true);
    expect(h.links.map((link) => link.received)).toEqual([['offer'], ['offer']]);
    expect(h.names(h.emitted)).not.toContain(CLIENT_EVENTS.CALL_SIGNAL);
    await h.engine.accept();
    await flush();
    expect(h.links.map((link) => link.received.filter((entry) => entry === 'answer-released').length)).toEqual([1, 1]);
    expect(joins(h)).toHaveLength(2);
    expect('onRing' in (joins(h)[1] ?? {})).toBe(false);
    expect(h.links).toHaveLength(2);
  });

  test('un membre qui part pendant la sonnerie : son lien est fermé, son flux oublié, le décroché ne répond qu’aux autres', async () => {
    const h = warm({ ...granted, acquireMedia: async () => stream([track('audio')]) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, GROUP());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, offerFrom(B));
    await flush();
    const [first, second] = h.links as [FakeLink, FakeLink];
    second.deps.onRemoteStream(stream([track('audio')]));
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_LEFT, { callId: 'call-9', userId: B, participantId: 'p-b' });
    expect(second.closed).toBe(true);
    expect(h.call()?.phase.kind).toBe('incoming');
    await h.engine.accept();
    await flush();
    expect(first.received).toContain('answer-released');
    expect(second.received).not.toContain('answer-released');
    expect(Object.keys(h.call()?.remoteStreams ?? {})).not.toContain(B);
  });

  test('décrocher avant l’accusé du join de sonnerie : une seule réponse par lien, aucun départ', async () => {
    let release: (value: unknown) => void = () => undefined;
    const slow = new Promise((resolve) => (release = resolve));
    const h = warm({ acks: { [CLIENT_EVENTS.CALL_JOIN]: slow } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, GROUP());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, offerFrom(B));
    await flush();
    const accepted = h.engine.accept();
    await flush();
    release({ success: true, data: { callSession: { participants: [] }, iceServers: [] } });
    await accepted;
    await flush();
    expect(h.requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END)).toEqual([]);
    expect(h.links.map((link) => link.received.filter((entry) => entry === 'answer-released').length)).toEqual([1, 1]);
  });

  test('la jointure de sonnerie refusée ne finit pas l’appel : le décroché rejoint comme avant', async () => {
    const h = warm({ acks: { [CLIENT_EVENTS.CALL_JOIN]: { success: false, error: { code: 'VALIDATION_ERROR', message: 'no' } } } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, GROUP());
    await flush();
    expect(h.call()?.phase.kind).toBe('incoming');
    await h.engine.accept();
    expect(joins(h)).toHaveLength(2);
    expect('onRing' in (joins(h)[1] ?? {})).toBe(false);
  });

  test('un membre qui rejoint pendant la sonnerie reçoit l’offre du décroché, pas avant', async () => {
    const h = warm({ ...granted, acquireMedia: async () => stream([track('audio')]) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, GROUP());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, joinedPayload(B));
    expect(h.links).toHaveLength(1);
    await h.engine.accept();
    await flush();
    expect(h.links).toHaveLength(2);
    expect((h.links[1] as FakeLink).offers).toBe(1);
    expect((h.links[1] as FakeLink).deps.holdAnswer).toBeUndefined();
  });

  test('un membre qui rejoint pendant que le décroché ouvre le micro reçoit l’offre une fois le micro là', async () => {
    let grant: (value: MediaStream) => void = () => undefined;
    const microphone = stream([track('audio')]);
    const h = warm({ acquireMedia: () => new Promise<MediaStream>((resolve) => (grant = resolve)) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, GROUP());
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    await flush();
    const accepted = h.engine.accept();
    await flush();
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, joinedPayload(B));
    grant(microphone);
    await accepted;
    await flush();
    const arrived = h.links.find((link) => link.deps.remoteUserId === B);
    expect(arrived?.offers).toBe(1);
    expect(arrived?.deps.localStream).toBe(microphone);
  });

  test('décroché aussitôt, micro pas encore accordé : les offres arrivées pendant son ouverture sont gardées puis répondues', async () => {
    let grant: (value: MediaStream) => void = () => undefined;
    const microphone = stream([track('audio')]);
    const h = warm({ acquireMedia: () => new Promise<MediaStream>((resolve) => (grant = resolve)) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, GROUP());
    const accepted = h.engine.accept();
    await flush();
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, OFFER);
    h.engine.handle(SERVER_EVENTS.CALL_SIGNAL, offerFrom(B));
    await flush();
    expect(h.names(h.emitted)).not.toContain(CLIENT_EVENTS.CALL_SIGNAL);
    grant(microphone);
    await accepted;
    await flush();
    expect(h.links.map((link) => link.received.filter((entry) => entry === 'answer-released').length)).toEqual([1, 1]);
    for (const link of h.links) expect(link.deps.localStream.getTracks()).toEqual(microphone.getTracks());
  });

  test('le membre arrivé pendant la sonnerie puis parti n’est jamais appelé', async () => {
    const h = warm({ ...granted, acquireMedia: async () => stream([track('audio')]) });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, GROUP());
    await flush();
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, joinedPayload(B));
    h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_LEFT, { callId: 'call-9', userId: B });
    await h.engine.accept();
    await flush();
    expect(h.links).toHaveLength(0);
  });
});
