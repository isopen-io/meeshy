import { describe, expect, test } from 'bun:test';

import { MIN_SENDABLE_DURATION_MS } from '@/lib/view/use-recorder';
import { LONG_PRESS_MS } from '@/lib/view/long-press';
import { REDUCE_SWIPE_COMMIT, reduceCommits, reduceProgress, reduceSwipeStarts } from '@/lib/view/reduce-swipe';

import {
  VOICE_CANCEL_DISTANCE_PX,
  VOICE_HOLD_MS,
  VOICE_STILL_PROFILE,
  mirroredLevels,
  photoDoor,
  plusCancels,
  sendsWhileRecording,
  voiceLevels,
  voiceMark,
  voiceRelease,
  voiceSlideCancels,
} from './composer-voice-band';

/**
 * LE VOCAL DANS LA BANDE (#24424, § I) ET LE GLISSÉ QUI RÉDUIT LA BARRE (§ D) — lois pures, jumelles de
 * `ComposerVoiceBandLaw` et `ComposerReduceSwipeModifier` (iOS).
 */

describe('maintenir, toucher, glisser (I1, I2, I11)', () => {
  test('le seuil du maintien est celui de l’appui long de l’application', () => {
    expect(VOICE_HOLD_MS).toBe(LONG_PRESS_MS);
  });

  test('un toucher passe en mains libres ; un maintien envoie en relâchant', () => {
    expect(voiceRelease({ heldMs: 120, durationMs: 120, movedPx: 0 })).toBe('handsFree');
    expect(voiceRelease({ heldMs: 2000, durationMs: 2000, movedPx: 10 })).toBe('send');
  });

  test('sous la durée minimale, rien ne part', () => {
    expect(voiceRelease({ heldMs: VOICE_HOLD_MS, durationMs: MIN_SENDABLE_DURATION_MS - 1, movedPx: 0 })).toBe('cancel');
  });

  test('glisser hors du micro annule', () => {
    expect(voiceSlideCancels(VOICE_CANCEL_DISTANCE_PX + 1)).toBe(true);
    expect(voiceSlideCancels(VOICE_CANCEL_DISTANCE_PX)).toBe(false);
    expect(voiceRelease({ heldMs: 3000, durationMs: 3000, movedPx: VOICE_CANCEL_DISTANCE_PX + 1 })).toBe('cancel');
  });

  test('le compteur porte un point tant que le doigt tient, ■ ensuite', () => {
    expect(voiceMark(true)).toBe('dot');
    expect(voiceMark(false)).toBe('stop');
  });
});

describe('la ligne reste vivante pendant la prise (I3, I5, I6)', () => {
  test('(+) devient × et annule', () => {
    expect(plusCancels(true)).toBe(true);
    expect(plusCancels(false)).toBe(false);
  });

  test('Envoyer paraît dès qu’il y a du texte ou une image, jamais pour la prise seule', () => {
    expect(sendsWhileRecording({ hasText: false, pieces: 0 })).toBe(false);
    expect(sendsWhileRecording({ hasText: true, pieces: 0 })).toBe(true);
    expect(sendsWhileRecording({ hasText: false, pieces: 1 })).toBe(true);
  });

  test('la photo vient de la photothèque pendant la prise', () => {
    expect(photoDoor(true)).toBe('library');
    expect(photoDoor(false)).toBe('camera');
  });
});

describe('l’onde (I1, I11)', () => {
  test('fixe sous « Réduire les animations » ou avant le premier niveau', () => {
    expect(voiceLevels([0.9, 0.1], true)).toBe(VOICE_STILL_PROFILE);
    expect(voiceLevels([], false)).toBe(VOICE_STILL_PROFILE);
    expect(voiceLevels([0.9, 0.1], false)).toEqual([0.9, 0.1]);
  });

  test('en miroir : le plus récent touche le compteur des deux côtés', () => {
    expect(mirroredLevels([0.1, 0.5, 0.9])).toEqual({ leading: [0.1, 0.5, 0.9], trailing: [0.9, 0.5, 0.1] });
  });
});

describe('le glissé qui réduit la barre (D2)', () => {
  test('il suit le doigt et ne réduit qu’au-delà de 75 % de sa course', () => {
    expect(REDUCE_SWIPE_COMMIT).toBeGreaterThanOrEqual(0.75);
    expect(REDUCE_SWIPE_COMMIT).toBeLessThanOrEqual(0.9);
    expect(reduceProgress(-20)).toBe(0);
    expect(reduceProgress(10_000)).toBe(1);
    expect(reduceCommits(reduceProgress(1000))).toBe(true);
    expect(reduceCommits(0.5)).toBe(false);
  });

  test('un toucher reste un toucher', () => {
    expect(reduceSwipeStarts(2, 3)).toBe(false);
    expect(reduceSwipeStarts(0, 12)).toBe(true);
  });

  test('seul un geste MAJORITAIREMENT vers le bas devient un glissé : un doigt qui dérive de côté ou vers le haut reste un toucher', () => {
    expect(reduceSwipeStarts(8, 0)).toBe(false);
    expect(reduceSwipeStarts(-12, 3)).toBe(false);
    expect(reduceSwipeStarts(0, -8)).toBe(false);
    expect(reduceSwipeStarts(12, 9)).toBe(false);
    expect(reduceSwipeStarts(5, 9)).toBe(true);
  });
});
