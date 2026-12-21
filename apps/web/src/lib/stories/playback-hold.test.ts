import { describe, expect, test } from 'bun:test';

import { resolveStoryPlaybackHold } from './playback-hold';

/* Décision du porteur, 2026-10-09 (#9821) : la story ne se FIGE que sur la
   pause demandée (appui long, double tap, espace) ou une cause qui la retire
   de l'écran ; commentaires, options, langues, feuilles et composition la
   font JOUER EN BOUCLE. */
describe('resolveStoryPlaybackHold', () => {
  test('rien ne la retient : elle avance', () => {
    expect(resolveStoryPlaybackHold({ paused: false, engaged: false, fullscreen: false })).toBeNull();
  });

  test('la pause demandée fige la story', () => {
    expect(resolveStoryPlaybackHold({ paused: true, engaged: false, fullscreen: false })).toBe('pause');
  });

  test('commentaires, options ou composition : elle boucle', () => {
    expect(resolveStoryPlaybackHold({ paused: false, engaged: true, fullscreen: false })).toBe('loop');
  });

  test('une pause l’emporte sur la boucle', () => {
    expect(resolveStoryPlaybackHold({ paused: true, engaged: true, fullscreen: false })).toBe('pause');
  });

  /* Directive porteur du 2026-12-05 (#21966) : glisser vers le haut ouvre une
     session plein écran, et la story y BOUCLE au lieu d'avancer seule. */
  test('la session plein écran fait boucler la story, sans aucune surface ouverte', () => {
    expect(resolveStoryPlaybackHold({ paused: false, engaged: false, fullscreen: true })).toBe('loop');
  });

  test('un appui long en plein écran fige : la pause l’emporte sur la boucle', () => {
    expect(resolveStoryPlaybackHold({ paused: true, engaged: false, fullscreen: true })).toBe('pause');
  });
});
