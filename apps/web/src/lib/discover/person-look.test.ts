import { describe, expect, test } from 'bun:test';
import { authorAccentColor } from '@meeshy/shared/utils/conversation-colors';

import { countryMarkOf, languageMarksOf, personAccentOf } from './person-look';

/**
 * CE QU'UNE CARTE DE PERSONNE MONTRE AUTOUR DE SON NOM (#21354) — l'accent, les
 * langues, le pays. Rien ne s'invente : une donnée absente ne peint rien.
 */
describe('l’accent d’une personne', () => {
  test('l’accent SERVI gagne', () => {
    expect(personAccentOf({ id: 'u-1', name: 'Léa', served: '#E91E63' })).toBe('#E91E63');
  });

  test('sans accent servi, celui que le profil calcule pour la même personne (identifiant d’abord)', () => {
    expect(personAccentOf({ id: 'u-1', name: 'Léa', served: null })).toBe(authorAccentColor('u-1', 'Léa'));
    expect(personAccentOf({ id: 'u-1', name: 'Léa' })).toBe(personAccentOf({ id: 'u-1', name: 'Renommée' }));
    expect(personAccentOf({ id: '', name: 'Léa' })).toBe(authorAccentColor('', 'Léa'));
  });
});

describe('les puces de langue', () => {
  test('deux au plus, en capitales, et le reste compté', () => {
    expect(languageMarksOf(['fr', 'pt', 'wo', 'en'])).toEqual({ shown: ['fr', 'pt'], hidden: ['wo', 'en'] });
    expect(languageMarksOf(['fr'])).toEqual({ shown: ['fr'], hidden: [] });
    expect(languageMarksOf([])).toEqual({ shown: [], hidden: [] });
  });

  test('une variante régionale se range sous sa langue, sans doublon', () => {
    expect(languageMarksOf(['pt-BR', 'pt', 'EN_us'])).toEqual({ shown: ['pt', 'en'], hidden: [] });
  });
});

describe('le drapeau du pays', () => {
  test('un pays servi : son drapeau et son nom dans la langue de l’interface', () => {
    expect(countryMarkOf('SN', 'fr')).toEqual({ code: 'SN', flag: '🇸🇳', name: 'Sénégal' });
    expect(countryMarkOf('br', 'en')).toEqual({ code: 'BR', flag: '🇧🇷', name: 'Brazil' });
  });

  test('aucun pays servi (le même que le lecteur, ou inconnu) : rien', () => {
    expect(countryMarkOf(null, 'fr')).toBeNull();
    expect(countryMarkOf('Sénégal', 'fr')).toBeNull();
  });
});
