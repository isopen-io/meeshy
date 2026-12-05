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

describe('Le menu de la visionneuse tient dans la largeur de la fenêtre', () => {
  const width = { viewportWidth: 390 };

  test('un menu qui tient ne bouge pas', () => {
    expect(viewerMenuInlineShift({ ...width, left: 20, right: 212 })).toBe(0);
  });

  test('un bord de début qui sort revient à droite de ce qui dépasse, marge comprise', () => {
    expect(viewerMenuInlineShift({ ...width, left: -30, right: 162 })).toBe(38);
  });

  test('un bord de fin qui sort revient à gauche de ce qui dépasse', () => {
    expect(viewerMenuInlineShift({ ...width, left: 220, right: 412 })).toBe(-30);
  });

  test('un menu plus large que la fenêtre s’aligne sur le bord de début', () => {
    expect(viewerMenuInlineShift({ viewportWidth: 180, left: -40, right: 200 })).toBe(48);
  });
});
