import { describe, expect, test } from 'bun:test';

import { PAGE_TERMS } from './terms';

/**
 * LES VOCAUX ET LA VOIX DANS LES CGU (#26309) : transmettre un audio donne le droit d'en demander la traduction, et
 * accepter le clonage de sa voix couvre la traduction avec elle. Le même texte sur le web, l'iPhone et Android.
 */
describe('Vocaux et voix dans les CGU', () => {
  test('les quatre alinéas, dans leur ordre', () => {
    expect(PAGE_TERMS.sections.find(({ title }) => title === 'Vocaux et voix')?.blocks).toEqual([
      {
        kind: 'paragraphes',
        body: [
          "En transmettant un audio à une personne, vous lui donnez le droit d'en demander la transcription et la traduction. Meeshy ne vous redemande pas votre accord à chaque demande.",
          "Si vous avez accepté le clonage de votre voix, vous acceptez aussi que vos audios soient traduits avec votre voix, à la demande des personnes à qui vous les transmettez. Sans cet accord, votre voix n'est jamais reproduite.",
          "Vous pouvez retirer l'accord de clonage à tout moment dans les réglages de votre voix ; le retrait vaut pour les traductions demandées ensuite.",
          "Dans une conversation chiffrée de bout en bout, Meeshy ne peut pas lire vos audios : ses serveurs ne les transcrivent pas et ne les traduisent pas.",
        ],
      },
    ]);
  });

  test('la section suit My Kernel', () => {
    const titles = PAGE_TERMS.sections.map(({ title }) => title);
    expect(titles[titles.indexOf('Vocaux et voix') - 1]).toBe('My Kernel');
  });
});
