import { describe, expect, test } from 'bun:test';

import { catalogPlaceholders } from './i18n-catalog';
import { isMotionCatalogLoaded, loadMotionCatalog, translateMotion, type MotionCatalog } from './i18n-motion-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LE CATALOGUE DU MODE DE DÉPLACEMENT (#18742, ACT-02 #18754) — le français est la source des clés, chaque autre langue
 * en porte EXACTEMENT les mêmes, avec les mêmes paramètres, traduites ; l'avertissement d'appel ne dit jamais que la
 * personne CONDUIT (rien ne distingue le passager) et ne genre personne.
 */

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, MotionCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadMotionCatalog(language)] as const));

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('chaque langue porte toutes les clés du français, et rien d’autre', () => {
  test('mêmes clés, mêmes paramètres, aucune valeur vide', async () => {
    const french = await loadMotionCatalog('fr');
    const frenchKeys = sorted(Object.keys(french));
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: sorted(Object.keys(catalog)) }).toEqual({ language, keys: frenchKeys });
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim().length === 0 }).toEqual({ language, key, empty: false });
        const expected = sorted(catalogPlaceholders(french[key as keyof MotionCatalog]));
        expect({ language, key, params: sorted(catalogPlaceholders(value)) }).toEqual({ language, key, params: expected });
      }
    }
  });

  test('les textes sont traduits, pas recopiés du français', async () => {
    const french = await loadMotionCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      if (language === 'fr') continue;
      for (const key of ['motion.walking.minutes', 'motion.automotive.time', 'motion.stationary.minutes', 'motion.global.title', 'motion.global.what', 'motion.drive.title', 'motion.drive.call'] as const) {
        expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false });
      }
    }
  });

  test('« peut-être au volant », jamais « conduit »', async () => {
    const french = await loadMotionCatalog('fr');
    const english = await loadMotionCatalog('en');
    expect(french['motion.drive.title']).not.toMatch(/condui/i);
    expect(english['motion.drive.title']).not.toMatch(/\bdriv/i);
  });
});

describe('translateMotion', () => {
  test('interpole la durée, l’heure et le nom, dans la langue demandée', async () => {
    await loadMotionCatalog('en');
    expect(isMotionCatalogLoaded('en')).toBe(true);
    expect(translateMotion('en', 'motion.walking.minutes', { count: '10' })).toBe('On foot for 10 min');
    expect(translateMotion('en', 'motion.drive.title', { name: 'Awa' })).toBe('Awa may be behind the wheel');
    expect(translateMotion('en', 'motion.automotive.hours', { hours: '1', minutes: '20' })).toBe('In a car for 1 h 20 min');
  });

  test('le français du brief : « À pied depuis 10 min », « Immobile depuis 14:05 »', async () => {
    await loadMotionCatalog('fr');
    expect(translateMotion('fr', 'motion.walking.minutes', { count: '10' })).toBe('À pied depuis 10 min');
    expect(translateMotion('fr', 'motion.stationary.time', { time: '14:05' })).toBe('Immobile depuis 14:05');
  });
});
