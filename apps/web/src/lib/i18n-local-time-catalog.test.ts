import { describe, expect, test } from 'bun:test';

import { catalogPlaceholders } from './i18n-catalog';
import { isLocalTimeCatalogLoaded, loadLocalTimeCatalog, translateLocalTime, type LocalTimeCatalog } from './i18n-local-time-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LE CATALOGUE DE L'HEURE LOCALE D'UN AMI (#18739) — le français est la source des clés, chaque autre langue en porte
 * EXACTEMENT les mêmes, avec les mêmes paramètres, traduites.
 */

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, LocalTimeCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadLocalTimeCatalog(language)] as const));

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('chaque langue porte toutes les clés du français, et rien d’autre', () => {
  test('mêmes clés, mêmes paramètres, aucune valeur vide', async () => {
    const french = await loadLocalTimeCatalog('fr');
    const frenchKeys = sorted(Object.keys(french));
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: sorted(Object.keys(catalog)) }).toEqual({ language, keys: frenchKeys });
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim().length === 0 }).toEqual({ language, key, empty: false });
        const expected = sorted(catalogPlaceholders(french[key as keyof LocalTimeCatalog]));
        expect({ language, key, params: sorted(catalogPlaceholders(value)) }).toEqual({ language, key, params: expected });
      }
    }
  });

  test('les textes sont traduits, pas recopiés du français', async () => {
    const french = await loadLocalTimeCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      if (language === 'fr') continue;
      for (const key of ['localTime.headline', 'localTime.detail.title', 'localTime.announce.changed', 'localTime.global.short'] as const) {
        expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false });
      }
    }
  });
});

describe('translateLocalTime', () => {
  test('interpole l’heure et le nom, dans la langue demandée', async () => {
    await loadLocalTimeCatalog('en');
    expect(isLocalTimeCatalogLoaded('en')).toBe(true);
    expect(translateLocalTime('en', 'localTime.headline', { time: '3:10 AM', name: 'Awa' })).toBe('It’s 3:10 AM for Awa');
    expect(translateLocalTime('en', 'localTime.announce.changed', { name: 'Awa', city: 'Tokyo' })).toBe('Awa is now on Tokyo time');
  });
});
