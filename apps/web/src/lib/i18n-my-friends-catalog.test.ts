import { describe, expect, test } from 'bun:test';

import { loadMyFriendsCatalog, translateMyFriends, type MyFriendsCatalog } from './i18n-my-friends-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * « MES AMIS » (#21589) — le français est la source des clés `myFriends.*` ;
 * chaque langue en porte exactement les mêmes, avec les mêmes paramètres,
 * aucune valeur vide et les phrases traduites.
 */

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, MyFriendsCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadMyFriendsCatalog(language)] as const));

const placeholders = (text: string): readonly string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();

describe('le catalogue « Mes amis »', () => {
  test('les sept langues du produit, mêmes clés et mêmes paramètres', async () => {
    expect([...SUPPORTED_INTERFACE_LANGUAGES].sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'it', 'pt']);
    const french = await loadMyFriendsCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: Object.keys(catalog).sort() }).toEqual({ language, keys: Object.keys(french).sort() });
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, params: placeholders(value) }).toEqual({ language, key, params: placeholders(french[key as keyof MyFriendsCatalog]) });
      }
    }
  });

  test('aucune valeur vide, et les phrases sont traduites', async () => {
    const french = await loadMyFriendsCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim() === '' || value === key }).toEqual({ language, key, empty: false });
      }
      if (language === 'fr') continue;
      for (const key of ['myFriends.title', 'myFriends.index.label', 'myFriends.menu.circle', 'myFriends.empty.title', 'myFriends.empty.message', 'myFriends.search.empty'] as const) {
        expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false });
      }
    }
  });

  test('le paramètre se pose où la langue le veut', async () => {
    await loadMyFriendsCatalog('de');
    expect(translateMyFriends('de', 'myFriends.search.empty', { query: 'li' })).toBe('Kein Freund passt zu „li“');
  });
});
