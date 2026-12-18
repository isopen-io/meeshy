import { describe, expect, test } from 'bun:test';

import { CURRENT_TERMS_VERSION } from '@meeshy/shared/types/terms';

import { PAGE_PRIVACY } from './privacy';
import { PAGE_TERMS } from './terms';
import { pageText, sectionText } from './text';

/**
 * CE QUE LES ÉCRANS D'INSCRIPTION ET DE CONNEXION NE DISENT PLUS EST DIT UNE FOIS, DANS LE CONTRAT
 * (directive porteur du 2026-12-15, #24003, fille de #23995) : à quoi sert le numéro, la preuve de
 * l'adresse et son délai de grâce (`QUIET_DAYS` 7, `BLOCK_AFTER_DAYS` 28, #8238), le mot de passe
 * facultatif et le compte créé par une adresse saisie à la connexion (#8033), la session gardée
 * tant qu'on s'en sert (#23996), ses plafonds (`MAX_SESSIONS_PER_USER` 10, `KEPT_PRODUCTION_SESSIONS` 7).
 */
describe('l’inscription et la connexion dans les textes légaux', () => {
  const section = PAGE_TERMS.sections.find((candidate) => candidate.title === 'Inscription et connexion');
  const text = section === undefined ? '' : sectionText(section);

  test('les CGU portent la section, juste après « Compte utilisateur »', () => {
    const titles = PAGE_TERMS.sections.map((candidate) => candidate.title);
    expect(titles.indexOf('Inscription et connexion')).toBe(titles.indexOf('Compte utilisateur') + 1);
  });

  test('le numéro : demandé à l’inscription, et pour quoi', () => {
    expect(text).toMatch(/nous vous demandons votre numéro de téléphone : il sert à vous connecter/);
    expect(text).toMatch(/de vous retrouver sur Meeshy, et à récupérer votre compte/);
  });

  test('l’adresse : prouvée par code ou lien, 7 jours sans gêne, le code exigé à 28 jours, jamais avec un numéro', () => {
    expect(text).toMatch(/prouvée par le code ou le lien/);
    expect(text).toMatch(/pendant 7 jours/);
    expect(text).toMatch(/au bout de 28 jours la connexion exige le code/);
    expect(text).toMatch(/Un compte qui porte un numéro de téléphone n'est jamais bloqué/);
  });

  test('le mot de passe est facultatif, une adresse inconnue crée un compte, et créer vaut acceptation', () => {
    expect(text).toMatch(/Le mot de passe est facultatif/);
    expect(text).toMatch(/une adresse e-mail qui n'a pas encore de compte, un compte est créé pour cette adresse/);
    expect(text).toMatch(/Créer un compte, par l'inscription ou de cette façon, vaut acceptation des présentes conditions/);
  });

  test('la session : gardée tant qu’on s’en sert, ses échéances, ses plafonds, et où la fermer', () => {
    expect(text).toMatch(/reste ouverte sur l'appareil tant que vous vous en servez/);
    expect(text).toMatch(/365 jours dans l'application, 30 à 365 jours dans un navigateur/);
    expect(text).toMatch(/voir vos sessions et les fermer dans vos réglages de sécurité/);
    expect(text).toMatch(/au plus 10 sessions à la fois, et un appareil jusqu'à 7 comptes connectés/);
  });

  test('la politique ne dit plus le numéro « optionnel » et donne la durée des sessions', () => {
    const privacy = pageText(PAGE_PRIVACY);
    expect(privacy).not.toMatch(/Numéro de téléphone \(optionnel\)/);
    expect(privacy).toMatch(/Numéro de téléphone \(demandé à l'inscription ; un compte créé par la seule adresse e-mail n'en porte pas\)/);
    expect(privacy).toMatch(/fermées après 30 à 365 jours sans utilisation/);
  });

  test('la date des deux textes et la version des CGU avancent ensemble', () => {
    expect(PAGE_TERMS.mention).toBe('Dernière mise à jour : 15 décembre 2026');
    expect(PAGE_PRIVACY.mention).toBe('Dernière mise à jour : 15 décembre 2026');
    expect(CURRENT_TERMS_VERSION).toBe('2026-12-15');
  });
});
