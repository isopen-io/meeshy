import { describe, expect, test } from 'bun:test';

import { PEOPLE_SEARCH_MIN_QUERY, isPeopleSearch, peopleSearchNeedle, personMatchesSearch, type SearchedPerson } from './people-search';

/**
 * LA RECHERCHE D'UNE PERSONNE (#22742, M2) — le nom, le @pseudo, le nom personnel ; accents et casse repliés.
 */

const elodie: SearchedPerson = { username: 'elo.d', displayName: 'Élodie Durand', contactName: 'Ma Sœur' };

describe('la requête prête à comparer', () => {
  test('deux caractères au moins, sans les blancs autour', () => {
    expect(PEOPLE_SEARCH_MIN_QUERY).toBe(2);
    expect(peopleSearchNeedle(' a ')).toBeNull();
    expect(peopleSearchNeedle('')).toBeNull();
    expect(peopleSearchNeedle(' él ')).toBe('el');
    expect(isPeopleSearch('  e ')).toBe(false);
    expect(isPeopleSearch('el')).toBe(true);
  });

  test('le « @ » de tête ne compte pas', () => {
    expect(peopleSearchNeedle('@l')).toBeNull();
    expect(peopleSearchNeedle('@Lea')).toBe('lea');
    expect(peopleSearchNeedle('a@b')).toBe('a@b');
  });

  test('accents, casse et largeur repliés', () => {
    expect(peopleSearchNeedle('ÉLODIE')).toBe('elodie');
    expect(peopleSearchNeedle('Ｌéa')).toBe('lea');
  });
});

describe('qui répond à la recherche', () => {
  test('sous deux caractères, tout le monde', () => {
    expect(personMatchesSearch(elodie, 'z')).toBe(true);
    expect(personMatchesSearch(null, '')).toBe(true);
  });

  test('sur le nom de profil, accents et casse repliés', () => {
    expect(personMatchesSearch(elodie, 'elod')).toBe(true);
    expect(personMatchesSearch(elodie, 'DURAND')).toBe(true);
    expect(personMatchesSearch({ username: 'x', displayName: 'Elodie' }, 'élo')).toBe(true);
  });

  test('sur le @pseudo, avec ou sans « @ »', () => {
    expect(personMatchesSearch(elodie, 'elo.d')).toBe(true);
    expect(personMatchesSearch(elodie, '@elo')).toBe(true);
  });

  test('sur le nom personnel que le lecteur lui donne', () => {
    expect(personMatchesSearch(elodie, 'sœur')).toBe(true);
    expect(personMatchesSearch(elodie, 'ma s')).toBe(true);
    expect(personMatchesSearch({ ...elodie, contactName: null }, 'sœur')).toBe(false);
    expect(personMatchesSearch({ username: 'elo.d', displayName: 'Élodie Durand' }, 'sœur')).toBe(false);
  });

  test('ce qui ne répond pas, et une personne absente', () => {
    expect(personMatchesSearch(elodie, 'martin')).toBe(false);
    expect(personMatchesSearch(null, 'elo')).toBe(false);
    expect(personMatchesSearch({ username: '', displayName: null }, 'elo')).toBe(false);
  });
});
