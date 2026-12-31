import { describe, expect, test } from 'bun:test';

import { fullscreenDoor, meeshyAudioPlayRingPhaseOf, percentIsInteractive } from './meeshy-audio-play-ring-recipe';

/**
 * LES LOIS PURES DU CONTRÔLE AUDIO (#25404, jumelles iOS
 * `AudioProgressRingRule` / `MediaPlayControlFace`) — le pourcentage ne
 * s'ouvre qu'hors plein écran, une seule porte visible vers le plein écran,
 * et un seul visage monté à la fois.
 */
describe('percentIsInteractive — le pourcentage n’ouvre que hors plein écran', () => {
  test('hors plein écran, le pourcentage est interactif', () => {
    expect(percentIsInteractive({ inFullscreen: false })).toBe(true);
  });

  test('en plein écran, le pourcentage est une valeur affichée', () => {
    expect(percentIsInteractive({ inFullscreen: true })).toBe(false);
  });
});

describe('fullscreenDoor — une seule porte visible vers le plein écran', () => {
  test('le pourcentage écrit porte, même sans titre ouvrable', () => {
    expect(fullscreenDoor({ titleCanOpen: false, percentIsWritten: true, hasFullscreen: true, inFullscreen: false })).toBe('percent');
    expect(fullscreenDoor({ titleCanOpen: true, percentIsWritten: true, hasFullscreen: true, inFullscreen: false })).toBe('percent');
  });

  test('au repos, sans pourcentage écrit, le titre porte quand il ouvre', () => {
    expect(fullscreenDoor({ titleCanOpen: true, percentIsWritten: false, hasFullscreen: true, inFullscreen: false })).toBe('title');
  });

  test('ni pourcentage écrit ni titre ouvrable : aucune porte', () => {
    expect(fullscreenDoor({ titleCanOpen: false, percentIsWritten: false, hasFullscreen: true, inFullscreen: false })).toBe('absent');
  });

  test('sans hôte plein écran, aucune porte, pourcentage écrit ou non', () => {
    expect(fullscreenDoor({ titleCanOpen: true, percentIsWritten: true, hasFullscreen: false, inFullscreen: false })).toBe('absent');
    expect(fullscreenDoor({ titleCanOpen: true, percentIsWritten: false, hasFullscreen: false, inFullscreen: false })).toBe('absent');
  });

  test('en plein écran, aucune porte : on y est déjà', () => {
    expect(fullscreenDoor({ titleCanOpen: true, percentIsWritten: true, hasFullscreen: true, inFullscreen: true })).toBe('absent');
    expect(fullscreenDoor({ titleCanOpen: true, percentIsWritten: false, hasFullscreen: true, inFullscreen: true })).toBe('absent');
  });
});

describe('meeshyAudioPlayRingPhaseOf — un seul contrôle monté à la fois (règle 9 de #21517)', () => {
  test('un échec monte « réessayer », avant l’attente et la lecture', () => {
    expect(meeshyAudioPlayRingPhaseOf({ failed: true, waiting: true, isPlaying: true })).toBe('failed');
  });

  test('une lecture demandée qui attend ses données monte l’attente', () => {
    expect(meeshyAudioPlayRingPhaseOf({ failed: false, waiting: true, isPlaying: true })).toBe('buffering');
  });

  test('en pause, une attente du moteur ne se montre pas : le contrôle de lecture reste', () => {
    expect(meeshyAudioPlayRingPhaseOf({ failed: false, waiting: true, isPlaying: false })).toBe('ready');
    expect(meeshyAudioPlayRingPhaseOf({ failed: false, waiting: false, isPlaying: true })).toBe('ready');
  });
});
