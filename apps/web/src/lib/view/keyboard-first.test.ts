import { describe, expect, test } from 'bun:test';

import { STRONG_FLICK, chromeMayCollapse, dismissesKeyboard, velocityTowardOlder, withFingerSample, type FingerSample } from './keyboard-first';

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

describe('velocityTowardOlder — la vitesse du doigt au LÂCHER, positive vers les anciens (#26167)', () => {
  const trace = (...points: ReadonlyArray<readonly [at: number, y: number]>): readonly FingerSample[] =>
    points.reduce<readonly FingerSample[]>((samples, [at, y]) => withFingerSample(samples, { at, y }), []);

  test('le doigt descend ⇒ positive, il monte ⇒ négative', () => {
    expect(velocityTowardOlder(trace([0, 200], [60, 380]))).toBe(3_000);
    expect(velocityTowardOlder(trace([0, 380], [60, 200]))).toBe(-3_000);
  });

  test('seule la fin du geste compte : un lancé après un long glissé lent, et l inverse', () => {
    const slowThenFast = trace([0, 200], [100, 210], [200, 220], [216, 270], [232, 330], [248, 390], [264, 450]);
    expect(velocityTowardOlder(slowThenFast)).toBeGreaterThan(STRONG_FLICK);
    const fastThenSlow = trace([0, 200], [16, 264], [32, 328], [100, 335], [160, 341], [170, 342]);
    expect(velocityTowardOlder(fastThenSlow)).toBeLessThan(200);
  });

  test('le doigt s arrête avant de se lever ⇒ nulle', () => {
    expect(velocityTowardOlder(trace([0, 200], [50, 500], [200, 500]))).toBe(0);
  });

  test('des `touchmove` espacés ne ratent pas un vrai lancé : relevé d un processeur ralenti 8 fois', () => {
    expect(velocityTowardOlder(trace([0, 200], [16, 264], [34, 328], [113, 648], [113, 648]))).toBeGreaterThan(STRONG_FLICK);
  });

  test('un geste sans aucun `touchmove` se juge sur la pose et la levée', () => {
    expect(velocityTowardOlder(trace([0, 200], [100, 600]))).toBe(4_000);
  });

  test('un simple toucher, ou deux relevés au même instant ⇒ nulle', () => {
    expect(velocityTowardOlder([])).toBe(0);
    expect(velocityTowardOlder(trace([0, 200]))).toBe(0);
    expect(velocityTowardOlder(trace([5, 200], [5, 300]))).toBe(0);
  });
});
