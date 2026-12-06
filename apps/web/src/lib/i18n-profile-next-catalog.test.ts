import { describe, expect, test } from 'bun:test';

import { fillProfileNext, loadProfileNextCatalog, type ProfileNextCatalog } from './i18n-profile-next-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, ProfileNextCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadProfileNextCatalog(language)] as const));

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('le catalogue « Pour aller plus loin »', () => {
  test('chaque langue porte les clés du français, traduites et non vides', async () => {
    const french = await loadProfileNextCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: sorted(Object.keys(catalog)) }).toEqual({ language, keys: sorted(Object.keys(french)) });
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim().length === 0 }).toEqual({ language, key, empty: false });
        if (language !== 'fr') expect({ language, key, copied: value === french[key as keyof ProfileNextCatalog] }).toEqual({ language, key, copied: false });
      }
    }
  });

  test('chaque langue garde les emplacements du français', async () => {
    const french = await loadProfileNextCatalog('fr');
    const slots = (text: string) => sorted(text.match(/\{[a-z]+\}/g) ?? []);
    for (const [language, catalog] of await loadAll()) {
      for (const key of Object.keys(french) as (keyof ProfileNextCatalog)[]) {
        expect({ language, key, slots: slots(catalog[key]) }).toEqual({ language, key, slots: slots(french[key]) });
      }
    }
  });

  test('remplit le nom de la personne', async () => {
    const catalog = await loadProfileNextCatalog('fr');
    expect(fillProfileNext(catalog, 'profileNext.FRIEND.how', { name: 'Kwame' })).toContain('Kwame');
  });
});
