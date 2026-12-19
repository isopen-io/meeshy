import { describe, expect, test } from 'bun:test';

import { catalogPlaceholders } from './i18n-catalog';
import { isStepsCatalogLoaded, loadStepsCatalog, translateSteps, type StepsCatalog } from './i18n-steps-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LE CATALOGUE DE MES PAS DU JOUR (#18750) — le français est la source des clés, chaque autre langue en porte EXACTEMENT
 * les mêmes, avec les mêmes paramètres, traduites ; l'accord dit dans chaque langue l'arrondi (100 m), à qui (présents
 * et à venir) et que rien ne survit à la journée.
 */

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, StepsCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadStepsCatalog(language)] as const));

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('chaque langue porte toutes les clés du français, et rien d’autre', () => {
  test('mêmes clés, mêmes paramètres, aucune valeur vide', async () => {
    const french = await loadStepsCatalog('fr');
    const frenchKeys = sorted(Object.keys(french));
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: sorted(Object.keys(catalog)) }).toEqual({ language, keys: frenchKeys });
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim().length === 0 }).toEqual({ language, key, empty: false });
        const expected = sorted(catalogPlaceholders(french[key as keyof StepsCatalog]));
        expect({ language, key, params: sorted(catalogPlaceholders(value)) }).toEqual({ language, key, params: expected });
      }
    }
  });

  test('les textes sont traduits, pas recopiés du français', async () => {
    const french = await loadStepsCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      if (language === 'fr') continue;
      for (const key of ['steps.title', 'steps.today', 'steps.spoken', 'steps.consent.what', 'steps.consent.who', 'steps.consent.duration', 'steps.share.title'] as const) {
        expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false });
      }
    }
  });

  test('l’accord nomme l’arrondi à 100 m dans chaque langue', async () => {
    for (const [language, catalog] of await loadAll()) {
      expect({ language, rounded: catalog['steps.consent.what'].includes('100') }).toEqual({ language, rounded: true });
    }
  });
});

describe('translateSteps', () => {
  test('interpole les nombres et le nom, dans la langue demandée', async () => {
    await loadStepsCatalog('en');
    expect(isStepsCatalogLoaded('en')).toBe(true);
    expect(translateSteps('en', 'steps.todayWithDistance', { steps: '6,400', distance: '4.2 km' })).toBe('6,400 steps · 4.2 km today');
    expect(translateSteps('en', 'steps.share.title', { name: 'Awa' })).toBe('Share my steps of the day with Awa');
  });
});
