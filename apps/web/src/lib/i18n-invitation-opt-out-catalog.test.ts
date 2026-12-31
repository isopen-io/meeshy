import { describe, expect, test } from 'bun:test';

import { catalogPlaceholders } from './i18n-catalog';
import { loadInvitationOptOutCatalog, translateInvitationOptOut, type InvitationOptOutCatalog } from './i18n-invitation-opt-out-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LE CATALOGUE DU LIEN « NE PLUS RECEVOIR D'INVITATION » (/invitations/opt-out, #19321) —
 * même discipline que le catalogue du lien « ce n'était pas moi » : le français est la
 * source des clés, chaque autre langue en porte EXACTEMENT les mêmes, avec les mêmes
 * paramètres, traduites.
 */

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, InvitationOptOutCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadInvitationOptOutCatalog(language)] as const));

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('chaque langue porte toutes les clés du français, et rien d’autre', () => {
  test('les sept langues du produit', () => {
    expect(sorted(SUPPORTED_INTERFACE_LANGUAGES)).toEqual(sorted(['fr', 'en', 'es', 'pt', 'de', 'it', 'ar']));
  });

  test('mêmes clés, mêmes paramètres, aucune valeur vide', async () => {
    const french = await loadInvitationOptOutCatalog('fr');
    const frenchKeys = sorted(Object.keys(french));
    expect(frenchKeys).toEqual(
      sorted([
        'invitationOptOut.title',
        'invitationOptOut.body',
        'invitationOptOut.action',
        'invitationOptOut.working',
        'invitationOptOut.done.title',
        'invitationOptOut.done.body',
        'invitationOptOut.invalid',
      ]),
    );
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: sorted(Object.keys(catalog)) }).toEqual({ language, keys: frenchKeys });
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim().length === 0 }).toEqual({ language, key, empty: false });
        const expected = sorted(catalogPlaceholders(french[key as keyof InvitationOptOutCatalog]));
        expect({ language, key, params: sorted(catalogPlaceholders(value)) }).toEqual({ language, key, params: expected });
      }
    }
  });

  test('les textes sont traduits, pas recopiés du français', async () => {
    const french = await loadInvitationOptOutCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      if (language === 'fr') continue;
      for (const key of ['invitationOptOut.title', 'invitationOptOut.body', 'invitationOptOut.action', 'invitationOptOut.done.title'] as const) {
        expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false });
      }
    }
  });
});

describe('translateInvitationOptOut', () => {
  test('lit le texte dans la langue demandée une fois chargé', async () => {
    await loadInvitationOptOutCatalog('en');
    await loadInvitationOptOutCatalog('fr');
    const english = translateInvitationOptOut('en', 'invitationOptOut.action');
    expect(english.trim().length).toBeGreaterThan(0);
    expect(english).not.toBe(translateInvitationOptOut('fr', 'invitationOptOut.action'));
    expect(english).not.toBe('invitationOptOut.action');
  });
});
