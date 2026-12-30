import { describe, expect, test } from 'bun:test';

import type { MyProfile } from '@/lib/api/profile';

import { draftIssues, draftOf, draftPatch } from './profile-draft';

/**
 * LE BROUILLON DE L'IDENTITÉ (#6289) — ce que l'écran d'édition porte, et le
 * corps PARTIEL qu'il en tire. Miroir `ProfileView.changedOrNil`
 * (`ProfileView.swift:816-818`) : un champ non touché ne part pas (il
 * écraserait un changement concurrent), un champ vidé part vide seulement là
 * où la passerelle l'accepte (la bio).
 */

const profileOf = (overrides: Partial<MyProfile> = {}): MyProfile => ({
  id: 'u-ada',
  username: 'ada',
  displayName: 'Ada L.',
  firstName: 'Ada',
  lastName: null,
  bio: 'Pionnière',
  avatar: null,
  banner: null,
  systemLanguage: 'fr',
  regionalLanguage: null,
  customDestinationLanguage: null,
  email: null,
  phone: null,
  createdAt: null,
  ...overrides,
});

describe('le brouillon', () => {
  test('part des valeurs servies, un champ absent devient une saisie vide', () => {
    expect(draftOf(profileOf())).toEqual({ firstName: 'Ada', lastName: '', displayName: 'Ada L.', bio: 'Pionnière' });
  });
});

describe('le corps tiré du brouillon', () => {
  test('rien de touché, rien à envoyer', () => {
    expect(draftPatch(profileOf(), draftOf(profileOf()))).toEqual({});
  });

  test('seuls les champs CHANGÉS partent, rognés', () => {
    expect(draftPatch(profileOf(), { firstName: 'Ada', lastName: ' Lovelace ', displayName: 'Ada Lovelace ', bio: 'Pionnière' })).toEqual({
      lastName: 'Lovelace',
      displayName: 'Ada Lovelace',
    });
  });

  test('une bio vidée part VIDE — un nom vidé ne part pas', () => {
    expect(draftPatch(profileOf(), { firstName: '', lastName: '', displayName: '  ', bio: '' })).toEqual({ bio: '' });
  });

  test('une espace ajoutée autour d’un nom inchangé ne fait rien partir', () => {
    expect(draftPatch(profileOf(), { firstName: ' Ada ', lastName: '', displayName: 'Ada L.', bio: 'Pionnière' })).toEqual({});
  });
});

/**
 * LE PLANCHER DES NOMS (#13825, directive porteur 2026-10-30) — un prénom, un
 * nom ou un nom affiché ÉDITÉ garde au moins deux caractères une fois rogné ;
 * « A » est refusé AVANT l'envoi, « Al » passe. Un champ vidé reste un champ
 * non envoyé (la règle d'avant) et n'est pas un refus de longueur.
 */
describe('les refus du brouillon', () => {
  const draft = (overrides: Partial<ReturnType<typeof draftOf>> = {}) => ({ ...draftOf(profileOf()), ...overrides });

  test('un brouillon intact n\'a aucun refus', () => {
    expect(draftIssues(profileOf(), draftOf(profileOf()))).toEqual({});
  });

  for (const key of ['firstName', 'lastName', 'displayName'] as const) {
    test(`« A » dans ${key} est refusé, « Al » passe`, () => {
      expect(draftIssues(profileOf(), draft({ [key]: 'A' }))).toEqual({ [key]: 'too-short' });
      expect(draftIssues(profileOf(), draft({ [key]: 'Al' }))).toEqual({});
    });
  }

  test('les espaces ne comptent pas', () => {
    expect(draftIssues(profileOf(), draft({ lastName: '  B  ' }))).toEqual({ lastName: 'too-short' });
    expect(draftIssues(profileOf(), draft({ lastName: '  Li  ' }))).toEqual({});
  });

  test('un champ vidé n\'est pas un refus de longueur (il ne part simplement pas)', () => {
    expect(draftIssues(profileOf(), draft({ firstName: '   ' }))).toEqual({});
  });

  test('plusieurs champs trop courts sont tous nommés', () => {
    expect(draftIssues(profileOf(), draft({ firstName: 'A', displayName: 'B' }))).toEqual({ firstName: 'too-short', displayName: 'too-short' });
  });

  test('un prénom ou un nom changé qui porte un emoji est refusé, le nom affiché le garde (#6331)', () => {
    expect(draftIssues(profileOf(), draft({ firstName: 'Awa 🌍' }))).toEqual({ firstName: 'emoji' });
    expect(draftIssues(profileOf(), draft({ lastName: 'Diallo ❤️' }))).toEqual({ lastName: 'emoji' });
    expect(draftIssues(profileOf(), draft({ displayName: 'Awa 🌍' }))).toEqual({});
  });

  test('un prénom DÉJÀ servi avec un emoji, laissé tel quel, ne bloque pas la bio', () => {
    const served = profileOf({ firstName: 'Awa 🌍' });
    expect(draftIssues(served, { ...draftOf(served), bio: 'Nouvelle bio' })).toEqual({});
  });

  test('un nom DÉJÀ servi d\'un seul caractère, laissé tel quel, ne bloque pas l\'enregistrement de la bio', () => {
    const served = profileOf({ firstName: 'A' });
    expect(draftIssues(served, { ...draftOf(served), bio: 'Nouvelle bio' })).toEqual({});
  });
});
