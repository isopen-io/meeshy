import { describe, expect, test } from 'bun:test';

import type { ActiveCall, CallMember, CallQuality } from './call-store';
import { reducedFrameOf } from './call-reduced-frame';
import { CALL_STATE_ICON_KEY, CALL_STATE_ICON_ORDER } from './call-state-icon';

/**
 * **#24128 — CE QUE MONTRE L'APPEL RÉDUIT, ET RIEN D'AUTRE** (directive porteur du 2026-12-16) :
 * l'image de l'autre (la bulle s'en charge), MA caméra en incrustation quand elle est allumée,
 * l'icône de mon partage d'écran, et UNE icône d'état anormal — la plus grave.
 */

const liveVideo = { getVideoTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream;
const audioOnly = { getVideoTracks: () => [] } as unknown as MediaStream;

const peer = (overrides: Partial<CallMember> = {}): CallMember => ({ userId: 'u-a', name: 'Amina', avatar: null, micMuted: false, cameraOn: false, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected', ...overrides });

const poor: CallQuality = { level: 'poor', packetLoss: 12, rtt: 600, jitter: 80, audioKbps: 20, videoKbps: 0, survival: 'sending' };

const call = (overrides: Partial<ActiveCall> = {}): ActiveCall =>
  ({
    isGroup: false,
    phase: { kind: 'connected' },
    micMuted: false,
    cameraOn: false,
    facing: 'user',
    screenSharing: false,
    members: { 'u-a': peer() },
    localStream: null,
    cameraPreview: null,
    remoteStreams: {},
    quality: null,
    ...overrides,
  }) as ActiveCall;

describe('ma caméra en incrustation, seulement quand elle tourne', () => {
  test('caméra coupée : aucune incrustation', () => {
    expect(reducedFrameOf(call({ localStream: audioOnly }), true).self).toBeNull();
  });

  test('caméra allumée : mon flux, en miroir quand c’est la caméra frontale', () => {
    expect(reducedFrameOf(call({ cameraOn: true, localStream: liveVideo }), true).self).toEqual({ stream: liveVideo, mirrored: true });
    expect(reducedFrameOf(call({ cameraOn: true, localStream: liveVideo, facing: 'environment' }), true).self).toEqual({ stream: liveVideo, mirrored: false });
  });

  test('allumée mais sans image encore (la piste n’est pas là) : rien plutôt qu’un cadre noir', () => {
    expect(reducedFrameOf(call({ cameraOn: true, localStream: audioOnly }), true).self).toBeNull();
  });

  test('pendant mon partage, c’est l’aperçu de ma caméra, jamais l’écran que j’envoie (S2.8)', () => {
    const preview = { getVideoTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream;
    expect(reducedFrameOf(call({ cameraOn: false, screenSharing: true, cameraPreview: preview, localStream: liveVideo }), true).self).toEqual({ stream: preview, mirrored: true });
    expect(reducedFrameOf(call({ cameraOn: false, screenSharing: true, localStream: liveVideo }), true).self).toBeNull();
  });
});

describe('mon partage d’écran se signale', () => {
  test('je partage : l’icône du partage ; sinon rien', () => {
    expect(reducedFrameOf(call({ screenSharing: true }), true).sharing).toBe(true);
    expect(reducedFrameOf(call(), true).sharing).toBe(false);
  });

  test('le partage d’un AUTRE n’est pas le mien', () => {
    expect(reducedFrameOf(call({ members: { 'u-a': peer({ screenSharing: true }) } }), true).sharing).toBe(false);
  });
});

describe('UNE icône d’état anormal, la plus grave d’abord', () => {
  test('tout va bien : aucune icône', () => {
    expect(reducedFrameOf(call(), true).abnormal).toBeNull();
  });

  test('l’ordre : reconnexion, hors ligne, connexion instable, micro de l’autre, mon micro', () => {
    const everything = call({ phase: { kind: 'reconnecting' }, quality: poor, micMuted: true, members: { 'u-a': peer({ micMuted: true, weakNetwork: true }) } });
    expect(reducedFrameOf(everything, false).abnormal).toBe('reconnecting');
    expect(reducedFrameOf({ ...everything, phase: { kind: 'connected' } }, false).abnormal).toBe('offline');
    expect(reducedFrameOf({ ...everything, phase: { kind: 'connected' } }, true).abnormal).toBe('weak-network');
    expect(reducedFrameOf(call({ micMuted: true, members: { 'u-a': peer({ micMuted: true }) } }), true).abnormal).toBe('peer-muted');
    expect(reducedFrameOf(call({ micMuted: true }), true).abnormal).toBe('mic-muted');
  });

  test('le lien instable que la passerelle signale pour l’autre compte aussi', () => {
    expect(reducedFrameOf(call({ members: { 'u-a': peer({ weakNetwork: true }) } }), true).abnormal).toBe('weak-network');
  });

  test('dans un groupe, le micro d’UN participant n’est pas un état de l’appel', () => {
    expect(reducedFrameOf(call({ isGroup: true, members: { 'u-a': peer({ micMuted: true }), 'u-b': peer({ userId: 'u-b' }) } }), true).abnormal).toBeNull();
  });

  test('chaque état est une icône d’état de l’appel (#24129, `CallReducedFrame.abnormal: CallStateIcon?` d’iOS) : un seul vocabulaire, un seul nom accessible', () => {
    const states = [
      reducedFrameOf(call({ phase: { kind: 'reconnecting' } }), true).abnormal,
      reducedFrameOf(call(), false).abnormal,
      reducedFrameOf(call({ members: { 'u-a': peer({ weakNetwork: true }) } }), true).abnormal,
      reducedFrameOf(call({ members: { 'u-a': peer({ micMuted: true }) } }), true).abnormal,
      reducedFrameOf(call({ micMuted: true }), true).abnormal,
    ];
    expect(states).toEqual(['reconnecting', 'offline', 'weak-network', 'peer-muted', 'mic-muted']);
    expect(states.every((state) => state !== null && CALL_STATE_ICON_ORDER.includes(state))).toBe(true);
    expect(CALL_STATE_ICON_KEY).toMatchObject({ reconnecting: 'call.reconnecting', offline: 'common.offline', 'weak-network': 'call.quality.poor', 'peer-muted': 'call.peer.muted', 'mic-muted': 'call.mic.muted' });
  });
});
