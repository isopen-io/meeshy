import { describe, expect, test } from 'bun:test';

import type { ActiveCall, CallMember, CallQuality } from './call-store';
import { reducedFrameOf } from './call-reduced-frame';
import { CALL_STATE_ICON_KEY } from './call-state-icon';

/**
 * **#24128 — CE QUE MONTRE L'APPEL RÉDUIT, ET RIEN D'AUTRE** (directive porteur du 2026-12-16) :
 * l'image de l'autre (la bulle s'en charge), MA caméra en incrustation quand elle est allumée,
 * l'icône de mon partage d'écran, et le micro coupé de l'autre — ni le lien, ni mon micro (#24334).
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
    expect(reducedFrameOf(call({ localStream: audioOnly })).self).toBeNull();
  });

  test('caméra allumée : mon flux, en miroir quand c’est la caméra frontale', () => {
    expect(reducedFrameOf(call({ cameraOn: true, localStream: liveVideo })).self).toEqual({ stream: liveVideo, mirrored: true });
    expect(reducedFrameOf(call({ cameraOn: true, localStream: liveVideo, facing: 'environment' })).self).toEqual({ stream: liveVideo, mirrored: false });
  });

  test('allumée mais sans image encore (la piste n’est pas là) : rien plutôt qu’un cadre noir', () => {
    expect(reducedFrameOf(call({ cameraOn: true, localStream: audioOnly })).self).toBeNull();
  });

  test('pendant mon partage, c’est l’aperçu de ma caméra, jamais l’écran que j’envoie (S2.8)', () => {
    const preview = { getVideoTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream;
    expect(reducedFrameOf(call({ cameraOn: false, screenSharing: true, cameraPreview: preview, localStream: liveVideo })).self).toEqual({ stream: preview, mirrored: true });
    expect(reducedFrameOf(call({ cameraOn: false, screenSharing: true, localStream: liveVideo })).self).toBeNull();
  });
});

describe('mon partage d’écran se signale', () => {
  test('je partage : l’icône du partage ; sinon rien', () => {
    expect(reducedFrameOf(call({ screenSharing: true })).sharing).toBe(true);
    expect(reducedFrameOf(call()).sharing).toBe(false);
  });

  test('le partage d’un AUTRE n’est pas le mien', () => {
    expect(reducedFrameOf(call({ members: { 'u-a': peer({ screenSharing: true }) } })).sharing).toBe(false);
  });
});

describe('UNE seule icône d’état : le micro coupé de l’autre (#24334, iOS #24308)', () => {
  test('tout va bien : aucune icône', () => {
    expect(reducedFrameOf(call()).abnormal).toBeNull();
  });

  test('l’autre a coupé son micro : son icône, avec le nom accessible de toujours', () => {
    expect(reducedFrameOf(call({ members: { 'u-a': peer({ micMuted: true }) } })).abnormal).toBe('peer-muted');
    expect(CALL_STATE_ICON_KEY['peer-muted']).toBe('call.peer.muted');
  });

  test('reconnexion, réseau faible (le mien ou le sien), mon micro coupé : aucune icône — le réseau se lit en plein écran et sur la pastille', () => {
    expect(reducedFrameOf(call({ phase: { kind: 'reconnecting' } })).abnormal).toBeNull();
    expect(reducedFrameOf(call({ quality: poor })).abnormal).toBeNull();
    expect(reducedFrameOf(call({ members: { 'u-a': peer({ weakNetwork: true }) } })).abnormal).toBeNull();
    expect(reducedFrameOf(call({ micMuted: true })).abnormal).toBeNull();
    expect(reducedFrameOf(call({ phase: { kind: 'reconnecting' }, quality: poor, micMuted: true, members: { 'u-a': peer({ micMuted: true, weakNetwork: true }) } })).abnormal).toBe('peer-muted');
  });

  test('la vignette ne LIT aucune donnée de qualité', () => {
    const unreadable = call();
    Object.defineProperty(unreadable, 'quality', { get: () => { throw new Error('la vignette a lu la qualité'); } });
    expect(() => reducedFrameOf(unreadable)).not.toThrow();
  });

  test('dans un groupe, le micro d’UN participant n’est pas un état de l’appel', () => {
    expect(reducedFrameOf(call({ isGroup: true, members: { 'u-a': peer({ micMuted: true }), 'u-b': peer({ userId: 'u-b' }) } })).abnormal).toBeNull();
  });
});
