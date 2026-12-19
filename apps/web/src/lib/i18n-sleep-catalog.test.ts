import { describe, expect, test } from 'bun:test';

import { catalogPlaceholders } from './i18n-catalog';
import { isSleepCatalogLoaded, loadSleepCatalog, translateSleep, type SleepCatalog } from './i18n-sleep-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LE CATALOGUE DU SOMMEIL DÉDUIT (#18740) — le français est la source des clés, chaque autre langue en porte EXACTEMENT
 * les mêmes, avec les mêmes paramètres, traduites ; l'annonce du réveil ne genre personne.
 */

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, SleepCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadSleepCatalog(language)] as const));

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('chaque langue porte toutes les clés du français, et rien d’autre', () => {
  test('les sept langues de l’application', () => {
    expect(SUPPORTED_INTERFACE_LANGUAGES).toHaveLength(7);
  });

  test('mêmes clés, mêmes paramètres, aucune valeur vide', async () => {
    const french = await loadSleepCatalog('fr');
    const frenchKeys = sorted(Object.keys(french));
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: sorted(Object.keys(catalog)) }).toEqual({ language, keys: frenchKeys });
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim().length === 0 }).toEqual({ language, key, empty: false });
        const expected = sorted(catalogPlaceholders(french[key as keyof SleepCatalog]));
        expect({ language, key, params: sorted(catalogPlaceholders(value)) }).toEqual({ language, key, params: expected });
      }
    }
  });

  test('les textes sont traduits, pas recopiés du français', async () => {
    const french = await loadSleepCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      if (language === 'fr') continue;
      for (const key of ['sleep.detail.asleep', 'sleep.detail.awake', 'sleep.announce.woke', 'sleep.global.title', 'sleep.global.what', 'sleep.manual.asleep'] as const) {
        expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false });
      }
    }
  });
});

describe('translateSleep', () => {
  test('interpole l’heure et le nom, dans la langue demandée', async () => {
    await loadSleepCatalog('en');
    expect(isSleepCatalogLoaded('en')).toBe(true);
    expect(translateSleep('en', 'sleep.detail.asleep', { time: '11:40 PM' })).toBe('Asleep since 11:40 PM');
    expect(translateSleep('en', 'sleep.announce.woke', { name: 'Awa', time: '7:05 AM' })).toBe('Awa woke up at 7:05 AM');
  });

  test('l’annonce française du réveil est neutre : « Awa : réveil à 07:05 »', async () => {
    await loadSleepCatalog('fr');
    expect(translateSleep('fr', 'sleep.announce.woke', { name: 'Awa', time: '07:05' })).toBe('Awa : réveil à 07:05');
  });
});
