import { describe, expect, test } from 'bun:test';

import { rowRhythm } from '@meeshy/shared/utils/row-rhythm';

import { THREAD_ROW_ESTIMATE, threadRowEstimateOf } from './use-older-messages';

/**
 * L'ESTIMATEUR DE VIRTUALISATION LIT LE RYTHME (#25144, décision porteur du
 * 2026-12-20 : « Script = lecture dense, Focal = lecture aérée »).
 *
 * Une rangée aérée est plus haute qu'une rangée dense de ce que son rythme lui
 * ajoute : estimer la même hauteur pour les deux, c'est sous-estimer chaque
 * rangée Focal de 2 à 6 px, donc faire sauter la barre de défilement d'autant à
 * chaque mesure réelle (cinq cents rangées : plusieurs centaines de pixels).
 *
 * Témoin d'ARITHMÉTIQUE : ce qu'il prouve, c'est la dérivation depuis la loi
 * partagée. La hauteur réelle d'une rangée, elle, est mesurée au navigateur par
 * `scripts/check-thread-virtualization.mjs`, qui compare le contenu visible
 * avant et après chaque insertion — aucun gate ne fige l'estimation elle-même.
 */
const verticalExtent = (density: 'script' | 'focal', head: boolean): number => {
  const { paddingVertical, groupTopPadding } = rowRhythm(density);
  return 2 * paddingVertical + (head ? groupTopPadding : 0);
};

describe('threadRowEstimateOf — l’estimation d’une rangée suit sa densité (#25144)', () => {
  test('les bulles et le résumé gardent l’estimation de base : leur disposition n’a pas de rythme plat', () => {
    for (const mode of ['bubbles', 'summary'] as const) {
      for (const head of [true, false]) {
        expect({ mode, head, estimate: threadRowEstimateOf({ mode, head }) }).toEqual({ mode, head, estimate: THREAD_ROW_ESTIMATE });
      }
    }
  });

  test('Script garde l’estimation de base : c’est la lecture dense, celle pour laquelle elle a été posée', () => {
    expect(threadRowEstimateOf({ mode: 'script', head: true })).toBe(THREAD_ROW_ESTIMATE);
    expect(threadRowEstimateOf({ mode: 'script', head: false })).toBe(THREAD_ROW_ESTIMATE);
  });

  test('Focal ajoute 2 px à une continuation et 6 px à une tête de suite', () => {
    expect(threadRowEstimateOf({ mode: 'focal', head: false })).toBe(THREAD_ROW_ESTIMATE + 2);
    expect(threadRowEstimateOf({ mode: 'focal', head: true })).toBe(THREAD_ROW_ESTIMATE + 6);
  });

  test('l’écart de Focal à Script est exactement celui de la loi partagée, tête comme continuation', () => {
    for (const head of [true, false]) {
      const aired = threadRowEstimateOf({ mode: 'focal', head });
      const dense = threadRowEstimateOf({ mode: 'script', head });
      expect({ head, delta: aired - dense }).toEqual({ head, delta: verticalExtent('focal', head) - verticalExtent('script', head) });
    }
  });

  test('en Focal, une tête de suite est estimée plus haute qu’une continuation — sa respiration est plus grande', () => {
    expect(threadRowEstimateOf({ mode: 'focal', head: true })).toBeGreaterThan(threadRowEstimateOf({ mode: 'focal', head: false }));
  });
});
