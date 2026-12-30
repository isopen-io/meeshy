import { describe, expect, test } from 'bun:test';

import { audioProgress, audioTimerText, spectrumBands, type CardAudioMedia } from './message-card-media';

const voice: CardAudioMedia = { kind: 'audio', durationMs: 67_000, name: 'note.m4a', peaks: [6, 12, 22, 9, 15] };

describe('les lois pures du vocal imagé (#8997)', () => {
  test('audioTimerText : allumé par défaut, écoulé / durée de l’extrait en animé, durée totale en fixe, null masqué', () => {
    expect(audioTimerText(voice, true, 12_000, { startMs: 0, durationMs: 45_000 })).toBe('0:12 / 0:45');
    expect(audioTimerText(voice, true, undefined, undefined)).toBe('1:07');
    expect(audioTimerText(voice, false, 12_000, { startMs: 0, durationMs: 45_000 })).toBeNull();
  });

  test('spectrumBands tire vingt-quatre bandes des pics, et un spectre plat sans pic', () => {
    expect(spectrumBands([6, 12, 22, 9, 15])).toHaveLength(24);
    expect(Math.max(...spectrumBands([6, 12, 22, 9, 15]))).toBe(1);
    expect(spectrumBands([])).toEqual(Array.from({ length: 24 }, () => 0.3));
    expect(spectrumBands([0, 0])).toEqual(Array.from({ length: 24 }, () => 0.3));
  });

  test('audioProgress borne l’avancement et rend null en image fixe', () => {
    expect(audioProgress(5000, { startMs: 0, durationMs: 10_000 })).toBe(0.5);
    expect(audioProgress(15_000, { startMs: 0, durationMs: 10_000 })).toBe(1);
    expect(audioProgress(-1_000, { startMs: 0, durationMs: 10_000 })).toBe(0);
    expect(audioProgress(undefined, undefined)).toBeNull();
    expect(audioProgress(5000, undefined)).toBeNull();
    expect(audioProgress(5000, { startMs: 0, durationMs: 0 })).toBeNull();
  });
});
