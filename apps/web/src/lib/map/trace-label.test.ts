import { describe, expect, test } from 'bun:test';

import { traceLabelPoint } from './trace-label';

const safe = { left: 100, top: 100, right: 300, bottom: 500 };

describe('où se pose l’étiquette du trait (#24047)', () => {
  test('un trait tout entier dans la zone libre : en son milieu', () => {
    expect(traceLabelPoint({ from: { x: 120, y: 200 }, to: { x: 280, y: 400 }, safe })).toEqual({ x: 200, y: 300 });
  });

  test('un trait qui sort par la droite, sous les boutons : son milieu est ramené au bord de la zone libre', () => {
    const point = traceLabelPoint({ from: { x: 200, y: 300 }, to: { x: 600, y: 300 }, safe });
    expect(point).toEqual({ x: 300, y: 300 });
  });

  test('un trait qui traverse la zone de part en part, son milieu dedans : en son milieu', () => {
    expect(traceLabelPoint({ from: { x: 0, y: 300 }, to: { x: 400, y: 300 }, safe })).toEqual({ x: 200, y: 300 });
  });

  test('un trait qui ne passe jamais dans la zone libre : aucune étiquette', () => {
    expect(traceLabelPoint({ from: { x: 320, y: 0 }, to: { x: 380, y: 600 }, safe })).toBeNull();
  });

  test('un trait réduit à un point : aucune étiquette', () => {
    expect(traceLabelPoint({ from: { x: 200, y: 300 }, to: { x: 200, y: 300 }, safe })).toBeNull();
  });
});
