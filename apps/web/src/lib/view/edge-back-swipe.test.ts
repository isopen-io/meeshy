import { describe, expect, test } from 'bun:test';

import { EDGE_STRIP_PX, edgeSwipeCompletes, readingOffset, startsOnLeadingEdge } from './edge-back-swipe';

/**
 * **LE RETOUR PAR LE BORD DE DÉBUT** (#21339, référence iOS
 * `LeadingEdgeBackSwipe.swift`) — le geste part de la lisière de début, suit
 * le doigt dans le sens de la lecture, reste annulable jusqu'à 75 % de la
 * largeur, et un mouvement vif suffit. En RTL, tout s'inverse.
 */
describe('le retour par le bord de début — où il commence', () => {
  test('en LTR, la lisière gauche', () => {
    expect(startsOnLeadingEdge({ x: 4, width: 390, direction: 'ltr' })).toBe(true);
    expect(startsOnLeadingEdge({ x: EDGE_STRIP_PX + 1, width: 390, direction: 'ltr' })).toBe(false);
    expect(startsOnLeadingEdge({ x: 386, width: 390, direction: 'ltr' })).toBe(false);
  });

  test('en RTL, la lisière droite', () => {
    expect(startsOnLeadingEdge({ x: 386, width: 390, direction: 'rtl' })).toBe(true);
    expect(startsOnLeadingEdge({ x: 4, width: 390, direction: 'rtl' })).toBe(false);
  });
});

describe('le retour par le bord de début — ce que l’écran suit', () => {
  test('le déplacement dans le sens de la lecture, jamais vers l’avant', () => {
    expect(readingOffset({ dx: 120, direction: 'ltr' })).toBe(120);
    expect(readingOffset({ dx: -40, direction: 'ltr' })).toBe(0);
    expect(readingOffset({ dx: -120, direction: 'rtl' })).toBe(120);
    expect(readingOffset({ dx: 40, direction: 'rtl' })).toBe(0);
  });
});

describe('le retour par le bord de début — fermer ou annuler', () => {
  const width = 400;

  test('lâché avant 75 % sans élan : annulé', () => {
    expect(edgeSwipeCompletes({ dx: 290, velocityX: 0, width, direction: 'ltr' })).toBe(false);
  });

  test('lâché au-delà de 75 % : fermé', () => {
    expect(edgeSwipeCompletes({ dx: 310, velocityX: 0, width, direction: 'ltr' })).toBe(true);
  });

  test('un mouvement vif suffit : la fin PRÉVUE compte', () => {
    expect(edgeSwipeCompletes({ dx: 120, velocityX: 1.2, width, direction: 'ltr' })).toBe(true);
  });

  test('revenu en arrière avant de lâcher : annulé, même avec de l’élan dans l’autre sens', () => {
    expect(edgeSwipeCompletes({ dx: 0, velocityX: 3, width, direction: 'ltr' })).toBe(false);
    expect(edgeSwipeCompletes({ dx: 200, velocityX: -2, width, direction: 'ltr' })).toBe(false);
  });

  test('en RTL, le même geste dans l’autre sens', () => {
    expect(edgeSwipeCompletes({ dx: -310, velocityX: 0, width, direction: 'rtl' })).toBe(true);
    expect(edgeSwipeCompletes({ dx: 310, velocityX: 0, width, direction: 'rtl' })).toBe(false);
  });

  test('une largeur nulle ne ferme jamais', () => {
    expect(edgeSwipeCompletes({ dx: 10, velocityX: 0, width: 0, direction: 'ltr' })).toBe(false);
  });
});
