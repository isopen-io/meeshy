import { describe, expect, test } from 'bun:test';

import { isPollCatalogLoaded, loadPollCatalog, translatePoll, type PollCatalog } from './i18n-poll-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LE CATALOGUE DU SONDAGE (#12639) — le français est la source des clés,
 * chaque autre langue en porte EXACTEMENT les mêmes, aucune valeur n'est vide,
 * recopiée de sa clé ou laissée en français, et chaque paramètre du français
 * se retrouve dans chaque langue.
 */

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, PollCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadPollCatalog(language)] as const));

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();
const placeholders = (text: string): readonly string[] => sorted(text.match(/\{\w+\}/g) ?? []);

describe('chaque langue porte toutes les clés du sondage, et rien d’autre', () => {
  test('mêmes clés, mêmes paramètres', async () => {
    const french = await loadPollCatalog('fr');
    const keys = sorted(Object.keys(french));
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: sorted(Object.keys(catalog)) }).toEqual({ language, keys });
      for (const key of keys) {
        const name = key as keyof PollCatalog;
        expect({ language, key, params: placeholders(catalog[name]) }).toEqual({ language, key, params: placeholders(french[name]) });
      }
    }
  });

  test('chaque valeur est un texte traduit, jamais vide, jamais sa clé, jamais le français recopié', async () => {
    const french = await loadPollCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim().length === 0 || value === key }).toEqual({ language, key, empty: false });
        if (language === 'fr') continue;
        expect({ language, key, copied: value === french[key as keyof PollCatalog] }).toEqual({ language, key, copied: false });
      }
    }
  });
});

describe('translatePoll', () => {
  test('rend le texte de la langue chargée, paramètres posés', async () => {
    await loadPollCatalog('en');
    expect(isPollCatalogLoaded('en')).toBe(true);
    expect(translatePoll('en', 'poll.card.voters', { count: '3' })).toBe('Voters: 3');
  });
});
