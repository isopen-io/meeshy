import { describe, expect, test } from 'bun:test';

import { CURRENT_TERMS_VERSION } from '@meeshy/shared/types/terms';

import { PAGE_PRIVACY } from './privacy';
import { PAGE_TERMS } from './terms';
import { pageText } from './text';

/**
 * CE QU'UN SERVICE TIERS INTÉGRÉ REÇOIT EST DIT UNE FOIS, DANS LES TEXTES LÉGAUX (décision porteur du
 * 2026-12-10, #23190) : un GIF ou un sticker KLIPY cherché, envoyé ou affiché fait que KLIPY voit
 * l'adresse IP de l'appareil, y compris dans une conversation chiffrée de bout en bout. L'application
 * ne le répète plus au moment de l'usage ; les conditions et la politique le portent pour toutes les
 * fonctionnalités de ce genre.
 */
describe('les services tiers intégrés dans les textes légaux', () => {
  test('les CGU disent ce que KLIPY reçoit, y compris en conversation chiffrée, et que l’app ne le répète pas', () => {
    const terms = pageText(PAGE_TERMS);
    expect(PAGE_TERMS.sections.map((section) => section.title)).toContain('Services tiers intégrés');
    expect(terms).toMatch(/KLIPY reçoit votre adresse IP, votre recherche et le média demandé/);
    expect(terms).toMatch(/conversation chiffrée de bout en bout[^.]*le média est chargé chez KLIPY/);
    expect(terms).toMatch(/l'application ne la répète pas au moment de l'usage/);
  });

  test('la politique range KLIPY parmi les services tiers intégrés, pas parmi les sous-traitants', () => {
    const privacy = pageText(PAGE_PRIVACY);
    expect(PAGE_PRIVACY.sections.map((section) => section.title)).toContain('Services tiers intégrés');
    expect(privacy).toMatch(/n'est pas notre sous-traitant/);
    expect(privacy).toMatch(/KLIPY reçoit votre adresse IP/);
    expect(privacy).toContain('GIF et stickers animés de KLIPY');
  });

  test('la date des deux textes et la version des CGU avancent ensemble', () => {
    expect(PAGE_TERMS.mention).toBe('Dernière mise à jour : 10 décembre 2026');
    expect(PAGE_PRIVACY.mention).toBe('Dernière mise à jour : 10 décembre 2026');
    expect(CURRENT_TERMS_VERSION).toBe('2026-12-10');
  });
});
