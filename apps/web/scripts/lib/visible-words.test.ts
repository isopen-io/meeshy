import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '../../src/test-support/happy-dom-environment';

import { countedWords, DRAWN_TEXT, PICTOGRAM_TOKEN } from './visible-words.mjs';

/**
 * UN PICTOGRAMME N'EST PAS UN MOT (#25440) — le badge d'humeur posé sur un avatar (#25403) est un émoji décoratif :
 * il comptait comme un mot visible et faisait rougir le cliquet de verbosité de quatre vues qui n'avaient rien dit de plus.
 */
describe('countedWords', () => {
  test('un émoji seul, avec ou sans teinte, drapeau ou séquence, ne compte pas', () => {
    for (const token of ['🎉', '👋🏽', '🇫🇷', '❤️', '👨‍👩‍👧', '⭐']) {
      expect(countedWords(token)).toBe(0);
    }
  });

  test('les mots, les nombres et les signes qui se lisent comptent comme avant', () => {
    expect(countedWords('Inès a publié il y a 2 h')).toBe(8);
    expect(countedWords('0 %')).toBe(2);
    expect(countedWords('#voyage @ines')).toBe(2);
  });

  test('un mot qui porte un émoji reste un mot', () => {
    expect(countedWords('Bravo🎉 Inès 🎉')).toBe(2);
  });

  test('la source du motif se rejoue dans la page, à l’identique', () => {
    const page = new RegExp(PICTOGRAM_TOKEN.source, PICTOGRAM_TOKEN.flags);
    expect(page.test('🎉')).toBe(true);
    expect(page.test('Inès')).toBe(false);
  });
});

/**
 * UN TEXTE DESSINÉ N'EST PAS UN MOT (#25440) — le niveau de batterie que #25403 écrit DANS l'icône posée sur l'avatar
 * est un `<text>` de SVG : une partie du dessin, comme le remplissage de la pile, que le cliquet comptait pour un mot.
 */
describe('DRAWN_TEXT', () => {
  beforeAll(() => ensureHappyDomRegistered());
  afterAll(() => releaseHappyDomIfRegistered());

  test('le chiffre écrit dans une icône est du dessin, le libellé voisin non', () => {
    const host = document.createElement('div');
    host.innerHTML = '<span>Amina</span><svg aria-hidden="true"><text>18</text></svg>';
    const [label, level] = [host.querySelector('span'), host.querySelector('text')];
    expect(label?.closest(DRAWN_TEXT)).toBeNull();
    expect(level?.closest(DRAWN_TEXT)).not.toBeNull();
  });
});
