import { describe, expect, test } from 'bun:test';

import { CURRENT_TERMS_VERSION } from '@meeshy/shared/types/terms';
import { PAGE_TERMS } from './terms';
import { pageText } from './text';

/**
 * LA DERNIÈRE POSITION D'UN PARTAGE TERMINÉ (#24976, décision porteur du 2026-12-19) : l'appareil
 * d'un ami garde sur sa carte la dernière position reçue, 7 jours, sans que celui qui partageait en
 * soit prévenu au moment de l'usage. Ce sont donc les conditions qui le disent, une fois pour toutes.
 */
describe('la dernière position partagée dans les CGU', () => {
  test('les CGU disent ce que garde la carte d’un ami, où, combien de temps, et quand rien n’est gardé', () => {
    const terms = pageText(PAGE_TERMS);
    expect(terms).toContain('Position partagée avec vos amis');
    expect(terms).toMatch(/garde sur sa carte la dernière position qu'il a reçue de vous/);
    expect(terms).toMatch(/sur son appareil seulement, pendant la durée de son cache local, soit 7 jours/);
    expect(terms).toMatch(/Meeshy ne la garde pas sur ses serveurs/);
    expect(terms).toMatch(/Rien n'est gardé si vous retirez la personne du partage ou passez en mode fantôme/);
  });

  test('la version des CGU avance avec le texte', () => {
    expect(PAGE_TERMS.mention).toBe('Dernière mise à jour : 19 décembre 2026');
    expect(CURRENT_TERMS_VERSION).toBe('2026-12-19');
  });
});
