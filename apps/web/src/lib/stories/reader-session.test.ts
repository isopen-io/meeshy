import { describe, expect, test } from 'bun:test';

import { storyChromeHeld, storyReaderPresentation } from './reader-session';

/* Directive porteur du 2026-12-05 (#21966,
   `docs/product/meeshy-reader-modele.md` § « Les deux gestes du lecteur de
   stories ») : chrome visible ⇔ ni plein écran, ni pause d'appui long. */
describe('storyChromeHeld — le chrome du lecteur', () => {
  test('au repos, le chrome est visible', () => {
    expect(storyChromeHeld({ fullscreen: false, holdPaused: false })).toBe(false);
  });

  test('l’appui long le masque', () => {
    expect(storyChromeHeld({ fullscreen: false, holdPaused: true })).toBe(true);
  });

  test('le plein écran le masque', () => {
    expect(storyChromeHeld({ fullscreen: true, holdPaused: false })).toBe(true);
  });

  test('un appui long EN plein écran ne le révèle pas', () => {
    expect(storyChromeHeld({ fullscreen: true, holdPaused: true })).toBe(true);
  });
});

describe('storyReaderPresentation — la scène', () => {
  test('cardée seulement quand le chrome est là', () => {
    expect(storyReaderPresentation({ fullscreen: false, holdPaused: false })).toBe('carded');
  });

  test('plein viewport dès que le chrome cède, et jamais recardée par un appui long en plein écran', () => {
    expect(storyReaderPresentation({ fullscreen: false, holdPaused: true })).toBe('free');
    expect(storyReaderPresentation({ fullscreen: true, holdPaused: false })).toBe('free');
    expect(storyReaderPresentation({ fullscreen: true, holdPaused: true })).toBe('free');
  });
});
