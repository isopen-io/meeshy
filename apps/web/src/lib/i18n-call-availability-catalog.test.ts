import { describe, expect, test } from 'bun:test';

import { catalogPlaceholders } from './i18n-catalog';
import { isCallAvailabilityCatalogLoaded, loadCallAvailabilityCatalog, translateCallAvailability, type CallAvailabilityCatalog } from './i18n-call-availability-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LE CATALOGUE DE « DISPO POUR UN APPEL » (#18743) — le français est la source des clés, chaque autre langue en porte
 * EXACTEMENT les mêmes, avec les mêmes paramètres, traduites.
 */

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, CallAvailabilityCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadCallAvailabilityCatalog(language)] as const));

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('chaque langue porte toutes les clés du français, et rien d’autre', () => {
  test('mêmes clés, mêmes paramètres, aucune valeur vide', async () => {
    const french = await loadCallAvailabilityCatalog('fr');
    const frenchKeys = sorted(Object.keys(french));
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: sorted(Object.keys(catalog)) }).toEqual({ language, keys: frenchKeys });
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim().length === 0 }).toEqual({ language, key, empty: false });
        const expected = sorted(catalogPlaceholders(french[key as keyof CallAvailabilityCatalog]));
        expect({ language, key, params: sorted(catalogPlaceholders(value)) }).toEqual({ language, key, params: expected });
      }
    }
  });

  test('les textes sont traduits, pas recopiés du français', async () => {
    const french = await loadCallAvailabilityCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      if (language === 'fr') continue;
      for (const key of ['callAvailability.title', 'callAvailability.explain', 'callAvailability.until', 'callAvailability.announce', 'callAvailability.share.title', 'callAvailability.stop'] as const) {
        expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false });
      }
    }
  });
});

describe('translateCallAvailability', () => {
  test('interpole l’heure et le nom, dans la langue demandée', async () => {
    await loadCallAvailabilityCatalog('en');
    expect(isCallAvailabilityCatalogLoaded('en')).toBe(true);
    expect(translateCallAvailability('en', 'callAvailability.until', { time: '6:30 PM' })).toBe('Free for a call until 6:30 PM');
    expect(translateCallAvailability('en', 'callAvailability.announce', { name: 'Awa' })).toBe('Awa is free for a call');
  });
});
