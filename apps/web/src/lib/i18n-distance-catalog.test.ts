import { describe, expect, test } from 'bun:test';

import { catalogPlaceholders } from './i18n-catalog';
import { isDistanceCatalogLoaded, loadDistanceCatalog, translateDistance, type DistanceCatalog } from './i18n-distance-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LE CATALOGUE DE LA DISTANCE D'UN SANG (#18752, PRX-01) — le français est la source des clés, chaque autre langue en
 * porte EXACTEMENT les mêmes, avec les mêmes paramètres, traduites.
 */

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, DistanceCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadDistanceCatalog(language)] as const));

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('chaque langue porte toutes les clés du français, et rien d’autre', () => {
  test('mêmes clés, mêmes paramètres, aucune valeur vide', async () => {
    const french = await loadDistanceCatalog('fr');
    const frenchKeys = sorted(Object.keys(french));
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: sorted(Object.keys(catalog)) }).toEqual({ language, keys: frenchKeys });
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim().length === 0 }).toEqual({ language, key, empty: false });
        const expected = sorted(catalogPlaceholders(french[key as keyof DistanceCatalog]));
        expect({ language, key, params: sorted(catalogPlaceholders(value)) }).toEqual({ language, key, params: expected });
      }
    }
  });

  test('les textes sont traduits, pas recopiés du français', async () => {
    const french = await loadDistanceCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      if (language === 'fr') continue;
      for (const key of ['distance.at', 'distance.near', 'distance.spoken', 'distance.spokenNear'] as const) {
        expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false });
      }
    }
  });
});

describe('translateDistance', () => {
  test('interpole la distance et le nom, dans la langue demandée', async () => {
    await loadDistanceCatalog('en');
    expect(isDistanceCatalogLoaded('en')).toBe(true);
    expect(translateDistance('en', 'distance.spoken', { name: 'Awa', distance: '3.2 kilometers' })).toBe('Awa is 3.2 kilometers away');
  });

  test('le français du brief : « à 3,2 km », « tout près »', async () => {
    await loadDistanceCatalog('fr');
    expect(translateDistance('fr', 'distance.at', { distance: '3,2 km' })).toBe('à 3,2 km');
    expect(translateDistance('fr', 'distance.near')).toBe('tout près');
    expect(translateDistance('fr', 'distance.spoken', { name: 'Awa', distance: '3,2 kilomètres' })).toBe('Awa est à 3,2 kilomètres');
  });
});
