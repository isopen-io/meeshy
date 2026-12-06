import { afterEach, describe, expect, test } from 'bun:test';

import { actAdvance } from '@meeshy/shared/utils/game/act-advance';

import {
  ACT_ADVANCE_FLAG,
  actAdvanceArmed,
  gameBlockAfterSends,
  missionsAfterSends,
  resetActAdvanceSendsForTests,
  sendsCounted,
  stepActAdvanceOnSend,
} from './game-fixture-act-advance';
import { gameBlockWithExtrasFixture, gameFactsFixture } from './game-fixture';

const arm = (): void => localStorage.setItem(ACT_ADVANCE_FLAG, '1');

afterEach(() => {
  localStorage.removeItem(ACT_ADVANCE_FLAG);
  resetActAdvanceSendsForTests();
});

describe("l'acte qui avance en démonstration (#19761)", () => {
  test('sans drapeau, un envoi ne fait avancer aucun acte : la démonstration ordinaire ne bouge pas', () => {
    expect(actAdvanceArmed()).toBe(false);
    stepActAdvanceOnSend();
    expect(sendsCounted()).toBe(0);
  });

  test('drapeau posé, chaque envoi compte une fois', () => {
    arm();
    stepActAdvanceOnSend();
    stepActAdvanceOnSend();
    expect(sendsCounted()).toBe(2);
  });

  test("un envoi fait avancer le premier acte inachevé du jour, jamais un acte déjà fait", () => {
    const missions = missionsAfterSends(gameFactsFixture().missions, 1);
    expect(missions.map((m) => [m.id, m.progress])).toEqual([
      ['m-easy', 5],
      ['m-medium', 2],
      ['m-hard', 0],
    ]);
  });

  test("l'avancée s'arrête à la cible de l'acte, puis passe à l'acte suivant", () => {
    const missions = missionsAfterSends(gameFactsFixture().missions, 4);
    expect(missions.map((m) => [m.id, m.progress])).toEqual([
      ['m-easy', 5],
      ['m-medium', 3],
      ['m-hard', 2],
    ]);
  });

  test('le bloc rebâti par la loi partagée se lit comme une avancée de la pastille', () => {
    const before = gameBlockWithExtrasFixture();
    const after = gameBlockAfterSends(1);
    expect(actAdvance(before, after, { hidden: false })).toEqual({ difficulty: 'medium', progress: 2, target: 3 });
  });

  test('aucun envoi : le bloc est celui de la démonstration ordinaire', () => {
    expect(gameBlockAfterSends(0)).toEqual(gameBlockWithExtrasFixture());
  });
});
