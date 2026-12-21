import { describe, expect, test } from 'bun:test';

import { viewerMenuInlineShift, viewerMenuShift } from './viewer-menu-placement';

const frame = { viewportHeight: 360, insetTop: 0, insetBottom: 0 };

describe('Le menu de la visionneuse tient dans la fenêtre', () => {
  test('un menu qui tient ne bouge pas', () => {
    expect(viewerMenuShift({ ...frame, top: 40, bottom: 300 })).toBe(0);
  });

  test('un haut qui sort descend de ce qui dépasse, marge comprise', () => {
    expect(viewerMenuShift({ ...frame, top: -72, bottom: 200 })).toBe(80);
  });

  test('un bas qui sort remonte de ce qui dépasse', () => {
    expect(viewerMenuShift({ ...frame, top: 100, bottom: 372 })).toBe(-20);
  });

  test('les encoches comptent : le haut ne passe pas sous la zone sûre', () => {
    expect(viewerMenuShift({ viewportHeight: 390, insetTop: 24, insetBottom: 21, top: 10, bottom: 250 })).toBe(22);
    expect(viewerMenuShift({ viewportHeight: 390, insetTop: 24, insetBottom: 21, top: 150, bottom: 380 })).toBe(-19);
  });

  test('un menu plus haut que la fenêtre s’aligne en haut : il défile', () => {
    expect(viewerMenuShift({ ...frame, top: -100, bottom: 500 })).toBe(108);
  });
});

describe('Le menu de la visionneuse tient dans la largeur (#21819)', () => {
  test('un panneau qui tient ne bouge pas', () => {
    expect(viewerMenuInlineShift({ left: 20, right: 212, viewportWidth: 390 })).toBe(0);
  });

  test('un début qui sort revient vers l’intérieur, marge comprise', () => {
    expect(viewerMenuInlineShift({ left: -30, right: 162, viewportWidth: 390 })).toBe(38);
  });

  test('une fin qui sort recule de ce qui dépasse', () => {
    expect(viewerMenuInlineShift({ left: 220, right: 412, viewportWidth: 390 })).toBe(-30);
  });

  test('un panneau plus large que la fenêtre s’aligne sur le bord gauche', () => {
    expect(viewerMenuInlineShift({ left: -40, right: 200, viewportWidth: 180 })).toBe(48);
  });
});
