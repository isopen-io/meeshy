import { describe, expect, test } from 'bun:test';

import { STRONG_FLICK, chromeMayCollapse, dismissesKeyboard, velocityTowardOlder } from './keyboard-first';

describe('keyboardFirst — le clavier ne part que sur un LANCÉ FORT vers les anciens (#26167)', () => {
  test('le seuil est celui d iOS et d Android : 2 500 px par seconde', () => {
    expect(STRONG_FLICK).toBe(2_500);
  });

  for (const { name, velocity, closes } of [
    { name: 'lent', velocity: 300, closes: false },
    { name: 'normal', velocity: 1_200, closes: false },
    { name: 'juste sous le seuil', velocity: 2_499, closes: false },
    { name: 'au seuil', velocity: 2_500, closes: true },
    { name: 'fort', velocity: 4_000, closes: true },
  ]) {
    test(`clavier ouvert, lâcher ${name} vers les ANCIENS ⇒ ${closes ? 'le clavier se ferme' : 'le clavier reste'}`, () => {
      expect(dismissesKeyboard({ keyboardOpen: true, velocityTowardOlder: velocity })).toBe(closes);
    });
  }

  for (const velocity of [-300, -1_200, -4_000]) {
    test(`clavier ouvert, lâcher vers les RÉCENTS (${velocity} px/s) ⇒ le clavier reste`, () => {
      expect(dismissesKeyboard({ keyboardOpen: true, velocityTowardOlder: velocity })).toBe(false);
    });
  }

  test('clavier fermé ⇒ rien à fermer, même sur un lancé fort', () => {
    expect(dismissesKeyboard({ keyboardOpen: false, velocityTowardOlder: 4_000 })).toBe(false);
  });

  test('un geste COMMENCÉ clavier ouvert ne replie rien d autre, même une fois le clavier parti', () => {
    expect(chromeMayCollapse({ keyboardOpenAtGestureStart: true, keyboardOpen: true })).toBe(false);
    expect(chromeMayCollapse({ keyboardOpenAtGestureStart: true, keyboardOpen: false })).toBe(false);
  });

  test('un clavier ouvert EN COURS de geste retient aussi le repli', () => {
    expect(chromeMayCollapse({ keyboardOpenAtGestureStart: false, keyboardOpen: true })).toBe(false);
  });

  test('clavier fermé du début à la fin ⇒ le chrome peut se replier', () => {
    expect(chromeMayCollapse({ keyboardOpenAtGestureStart: false, keyboardOpen: false })).toBe(true);
  });
});

describe('velocityTowardOlder — la vitesse du LÂCHER, positive vers les anciens (#26167)', () => {
  test('`scrollTop` qui décroît ⇒ positive, qui croît ⇒ négative', () => {
    expect(velocityTowardOlder([{ at: 0, top: 1_000 }, { at: 50, top: 850 }], 60)).toBe(3_000);
    expect(velocityTowardOlder([{ at: 0, top: 1_000 }, { at: 50, top: 1_150 }], 60)).toBe(-3_000);
  });

  test('seule la fin du geste compte : lancé fort après un long glissé lent, et l inverse', () => {
    const slow = [0, 100, 200, 300].map((at) => ({ at, top: 1_000 - at / 10 }));
    expect(velocityTowardOlder([...slow, { at: 316, top: 900 }, { at: 332, top: 830 }], 340)).toBeGreaterThan(STRONG_FLICK / 2);
    expect(velocityTowardOlder([{ at: 0, top: 1_000 }, { at: 16, top: 800 }, { at: 200, top: 795 }, { at: 260, top: 790 }], 265)).toBeLessThan(200);
  });

  test('le doigt s arrête avant de se lever ⇒ nulle', () => {
    expect(velocityTowardOlder([{ at: 0, top: 1_000 }, { at: 50, top: 700 }], 200)).toBe(0);
  });

  test('un simple toucher, ou deux relevés au même instant ⇒ nulle', () => {
    expect(velocityTowardOlder([], 10)).toBe(0);
    expect(velocityTowardOlder([{ at: 0, top: 1_000 }], 10)).toBe(0);
    expect(velocityTowardOlder([{ at: 5, top: 1_000 }, { at: 5, top: 900 }], 6)).toBe(0);
  });
});
