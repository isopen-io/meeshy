import { describe, it, expect } from 'vitest';
import {
  VOICE_RECORDING_MAX_MS,
  CAPTURED_VIDEO_MAX_MS,
  CAPTURE_COUNTDOWN_MS,
  CAPTURE_LIMIT_TOLERANCE_MS,
  captureLimitFor,
  isOverCaptureLimit,
} from '../types/capture-limits.js';

describe('plafonds d’enregistrement (#21184)', () => {
  it('fixe 75 s pour une voix, 5 min pour une vidéo capturée, 10 s de compte à rebours, 1 s de marge', () => {
    expect(VOICE_RECORDING_MAX_MS).toBe(75_000);
    expect(CAPTURED_VIDEO_MAX_MS).toBe(300_000);
    expect(CAPTURE_COUNTDOWN_MS).toBe(10_000);
    expect(CAPTURE_LIMIT_TOLERANCE_MS).toBe(1_000);
  });

  it('plafonne la voix, le talkie et la messagerie à 75 s', () => {
    expect(captureLimitFor({ attachmentType: 'audio', audioKind: 'voice', origin: 'captured' })).toBe(75_000);
    expect(captureLimitFor({ attachmentType: 'audio', audioKind: 'talkie', origin: null })).toBe(75_000);
    expect(captureLimitFor({ attachmentType: 'audio', audioKind: 'voicemail', origin: 'captured' })).toBe(75_000);
  });

  it('plafonne la vidéo capturée à 5 min', () => {
    expect(captureLimitFor({ attachmentType: 'video', audioKind: null, origin: 'captured' })).toBe(300_000);
  });

  it('ne plafonne ni un fichier audio, ni une vidéo importée ou collée, ni une nature absente', () => {
    expect(captureLimitFor({ attachmentType: 'audio', audioKind: 'file', origin: 'imported' })).toBeNull();
    expect(captureLimitFor({ attachmentType: 'audio', audioKind: null, origin: 'captured' })).toBeNull();
    expect(captureLimitFor({ attachmentType: 'video', audioKind: null, origin: 'imported' })).toBeNull();
    expect(captureLimitFor({ attachmentType: 'video', audioKind: null, origin: 'pasted' })).toBeNull();
    expect(captureLimitFor({ attachmentType: 'video', audioKind: null, origin: null })).toBeNull();
    expect(captureLimitFor({ attachmentType: 'image', audioKind: null, origin: 'captured' })).toBeNull();
  });

  it('juge un dépassement au-delà de la marge d’encodage seulement', () => {
    expect(isOverCaptureLimit(76_000, 75_000)).toBe(false);
    expect(isOverCaptureLimit(76_001, 75_000)).toBe(true);
    expect(isOverCaptureLimit(80_000, 75_000)).toBe(true);
    expect(isOverCaptureLimit(7_200_000, null)).toBe(false);
  });
});
