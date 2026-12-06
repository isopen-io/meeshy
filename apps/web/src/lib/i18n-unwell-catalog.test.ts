import { describe, expect, test } from 'bun:test';

import { catalogPlaceholders } from './i18n-catalog';
import { isUnwellCatalogLoaded, loadUnwellCatalog, translateUnwell, type UnwellCatalog } from './i18n-unwell-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LE CATALOGUE DE « JE NE ME SENS PAS BIEN » (#18749) — le français est la source des clés, chaque autre langue en porte
 * EXACTEMENT les mêmes, avec les mêmes paramètres, traduites ; l'accord dit l'urgence (112) dans chaque langue.
 */

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, UnwellCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadUnwellCatalog(language)] as const));

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('chaque langue porte toutes les clés du français, et rien d’autre', () => {
  test('mêmes clés, mêmes paramètres, aucune valeur vide', async () => {
    const french = await loadUnwellCatalog('fr');
    const frenchKeys = sorted(Object.keys(french));
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: sorted(Object.keys(catalog)) }).toEqual({ language, keys: frenchKeys });
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim().length === 0 }).toEqual({ language, key, empty: false });
        const expected = sorted(catalogPlaceholders(french[key as keyof UnwellCatalog]));
        expect({ language, key, params: sorted(catalogPlaceholders(value)) }).toEqual({ language, key, params: expected });
      }
    }
  });

  test('les textes sont traduits, pas recopiés du français', async () => {
    const french = await loadUnwellCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      if (language === 'fr') continue;
      for (const key of ['unwell.title', 'unwell.declare', 'unwell.better', 'unwell.detail.since', 'unwell.consent.what', 'unwell.consent.who'] as const) {
        expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false });
      }
    }
  });

  test('l’accord nomme l’urgence, le 112, dans chaque langue', async () => {
    for (const [language, catalog] of await loadAll()) {
      expect({ language, emergency: catalog['unwell.consent.emergency'].includes('112') }).toEqual({ language, emergency: true });
    }
  });
});

describe('translateUnwell', () => {
  test('interpole l’heure et le nom, dans la langue demandée', async () => {
    await loadUnwellCatalog('en');
    expect(isUnwellCatalogLoaded('en')).toBe(true);
    expect(translateUnwell('en', 'unwell.detail.since', { time: '2:10 PM' })).toBe('Not feeling well since 2:10 PM');
    expect(translateUnwell('en', 'unwell.announce.declared', { name: 'Awa' })).toBe('Awa isn’t feeling well');
  });

  test('en français, sans genre : « Awa ne se sent pas bien »', async () => {
    await loadUnwellCatalog('fr');
    expect(translateUnwell('fr', 'unwell.announce.declared', { name: 'Awa' })).toBe('Awa ne se sent pas bien');
    expect(translateUnwell('fr', 'unwell.sent', { time: '14:10' })).toBe('Vos Sangs sont prévenus depuis 14:10');
  });
});
