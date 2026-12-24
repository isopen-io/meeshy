import { afterEach, describe, expect, test } from 'bun:test';

import { actAdvance } from '@meeshy/shared/utils/game/act-advance';

import {
  ACT_ADVANCE_FLAG,
  actAdvanceArmed,
  fixtureGameBlock,
  gameBlockAfterSends,
  missionsAfterSends,
  resetActAdvanceSendsForTests,
  sendsCounted,
  stepActAdvanceOnSend,
} from './game-fixture-act-advance';
import { gameBlockWithExtrasFixture, gameFactsFixture } from './game-fixture';

const storageWith = (entries: Readonly<Record<string, string>>) => ({ getItem: (key: string) => entries[key] ?? null });

afterEach(() => resetActAdvanceSendsForTests());

describe("l'acte qui avance en démonstration (#19761)", () => {
  test('le drapeau du gate arme la simulation, et lui seul', () => {
    expect(actAdvanceArmed(storageWith({ [ACT_ADVANCE_FLAG]: '1' }))).toBe(true);
    expect(actAdvanceArmed(storageWith({}))).toBe(false);
    expect(actAdvanceArmed(undefined)).toBe(false);
    expect(
      actAdvanceArmed({
        getItem: () => {
          throw new Error('stockage refusé');
        },
      }),
    ).toBe(false);
  });

  test('sans drapeau, un envoi ne compte pas : la démonstration ordinaire ne bouge pas', () => {
    stepActAdvanceOnSend(false);
    expect(sendsCounted()).toBe(0);
    expect(fixtureGameBlock(false)).toEqual(gameBlockWithExtrasFixture());
  });

  test('drapeau posé, chaque envoi compte une fois et le bloc servi le porte', () => {
    stepActAdvanceOnSend(true);
    stepActAdvanceOnSend(true);
    expect(sendsCounted()).toBe(2);
    expect(fixtureGameBlock(true)).toEqual(gameBlockAfterSends(2));
  });

  test("le bloc se bâtit quand l'envoi est COMPTÉ, comme la passerelle : la relecture le lit sans le rebâtir", () => {
    stepActAdvanceOnSend(true);
    const read = fixtureGameBlock(true);
    expect(fixtureGameBlock(true)).toBe(read);
    expect(read).toEqual(gameBlockAfterSends(1));
    stepActAdvanceOnSend(true);
    expect(fixtureGameBlock(true)).toEqual(gameBlockAfterSends(2));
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
