import { describe, expect, test } from 'bun:test';

import { audioPresentationOf, formatAudioRemaining } from './audio-kind-presentation';

describe('chaque type de son a sa forme de lecteur (#21693)', () => {
  test('un talkie se lit en spectre instantané', () => {
    expect(audioPresentationOf({ audioKind: 'talkie', originalName: 'talkie.aac' }).track).toBe('spectrum');
  });

  test('un vocal, une messagerie et un son sans nature gardent la forme d’onde coloriée', () => {
    expect(audioPresentationOf({ audioKind: 'voice' }).track).toBe('waveform');
    expect(audioPresentationOf({ audioKind: 'voicemail' }).track).toBe('waveform');
    expect(audioPresentationOf({ originalName: 'reunion.m4a' }).track).toBe('waveform');
  });

  test('un son envoyé se lit en capsule, et force la vitesse comme sur iOS', () => {
    const file = audioPresentationOf({ audioKind: 'file', originalName: 'cours.mp3' });
    expect(file.track).toBe('progress');
    expect(file.forcesSpeed).toBe(true);
    expect(audioPresentationOf({ audioKind: 'voice' }).forcesSpeed).toBe(false);
    expect(audioPresentationOf({ audioKind: 'talkie' }).forcesSpeed).toBe(false);
  });
});

describe('l’horodateur d’un son envoyé diminue', () => {
  test('il part du temps restant arrondi au-dessus, avec le signe moins typographique', () => {
    expect(formatAudioRemaining({ total: 83, position: 0 })).toBe('−1:23');
    expect(formatAudioRemaining({ total: 83, position: 0.4 })).toBe('−1:23');
    expect(formatAudioRemaining({ total: 83, position: 60 })).toBe('−0:23');
  });

  test('il finit à −0:00 et ne passe jamais en positif', () => {
    expect(formatAudioRemaining({ total: 83, position: 83 })).toBe('−0:00');
    expect(formatAudioRemaining({ total: 83, position: 90 })).toBe('−0:00');
  });

  test('une durée inconnue rend −0:00, jamais NaN', () => {
    expect(formatAudioRemaining({ total: Number.NaN, position: 3 })).toBe('−0:00');
  });

  test('au-delà d’une heure, il compte en heures', () => {
    expect(formatAudioRemaining({ total: 6_728, position: 0 })).toBe('−1:52:08');
  });
});
