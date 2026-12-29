import { describe, expect, test } from 'bun:test';

import { PAGE_PRIVACY } from './privacy';
import { pageText } from './text';

/**
 * L'ACTIVITÉ PHYSIQUE ET LA SANTÉ PARTAGÉES AUX SANGS SONT ANNONCÉES (#21329). Google Play et l'App Store
 * comparent ce que les apps lisent (compteur de pas, mode de déplacement) à la politique publiée.
 */
describe("l'activité physique et la santé dans la politique de confidentialité", () => {
  const privacy = pageText(PAGE_PRIVACY);

  test('elle nomme les pas, la distance et le mode de déplacement, et qui les voit', () => {
    expect(privacy).toMatch(/pas et votre distance du jour[^.]*vos Sangs/);
    expect(privacy).toMatch(/mode de déplacement[^.]*seuls Sangs que vous choisissez/);
  });

  test("elle nomme le malaise déclaré et la chute, sans historique", () => {
    expect(privacy).toMatch(/Je ne me sens pas bien[^.]*chute détectée[^.]*sans historique/);
  });

  test("elle dit que rien n'est partagé sans accord, et que l'accord se retire", () => {
    expect(privacy).toMatch(/n’est partagé sans votre accord[^.]*retirer à tout moment/);
  });
});
