import { describe, expect, test } from 'bun:test';

import { catalogPlaceholders } from './i18n-catalog';
import {
  isGroupChallengeCatalogLoaded,
  loadGroupChallengeCatalog,
  translateGroupChallenge,
  type GroupChallengeCatalog,
} from './i18n-group-challenge-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LE CATALOGUE DU DÉFI DE GROUPE (#21069) — même discipline que `i18n-conversation-stats-catalog.test.ts` :
 * le français est la source des clés `groupChallenge.*`, chaque autre langue en porte EXACTEMENT les mêmes,
 * avec les mêmes paramètres, et aucune phrase n'est laissée en français.
 */

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, GroupChallengeCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadGroupChallengeCatalog(language)] as const));

const sorted = (values: Iterable<string>): readonly string[] => [...values].sort();

describe('chaque langue porte toutes les clés groupChallenge.* du français, et rien d’autre', () => {
  test('mêmes clés', async () => {
    const french = sorted(Object.keys(await loadGroupChallengeCatalog('fr')));
    for (const [language, catalog] of await loadAll()) {
      const keys = sorted(Object.keys(catalog));
      expect({ language, missing: french.filter((key) => !keys.includes(key)) }).toEqual({ language, missing: [] });
      expect({ language, extra: keys.filter((key) => !french.includes(key)) }).toEqual({ language, extra: [] });
    }
  });

  test('chaque valeur est un texte, jamais vide, jamais sa propre clé, avec les paramètres du français', async () => {
    const french = await loadGroupChallengeCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim().length === 0 || value === key }).toEqual({ language, key, empty: false });
        const expected = sorted(catalogPlaceholders(french[key as keyof GroupChallengeCatalog]));
        expect({ language, key, params: sorted(catalogPlaceholders(value)) }).toEqual({ language, key, params: expected });
      }
    }
  });

  test('les phrases sont traduites, pas recopiées du français', async () => {
    const french = await loadGroupChallengeCatalog('fr');
    const phrases = [
      'groupChallenge.section',
      'groupChallenge.intro',
      'groupChallenge.chosen',
      'groupChallenge.targets',
      'groupChallenge.offline',
      'groupChallenge.refusal.already-chosen',
      'groupChallenge.refusal.generic',
    ] as const;
    for (const [language, catalog] of await loadAll()) {
      if (language === 'fr') continue;
      for (const key of phrases) {
        expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false });
      }
    }
  });
});

describe('translateGroupChallenge', () => {
  test('remplit les paramètres dans la langue demandée', async () => {
    await Promise.all([loadGroupChallengeCatalog('de'), loadGroupChallengeCatalog('fr')]);
    expect(isGroupChallengeCatalogLoaded('de')).toBe(true);
    expect(translateGroupChallenge('de', 'groupChallenge.template.group-voice')).toBe('Sprachnachrichten');
    expect(translateGroupChallenge('fr', 'groupChallenge.targets', { part: '20', common: '60' })).toBe('Ta part : 20 · Ensemble : 60');
  });

  test('chaque défi que la loi partagée connaît a son nom', async () => {
    const { GROUP_CHALLENGE_TEMPLATES } = await import('@meeshy/shared/utils/game/group-challenge');
    const french = await loadGroupChallengeCatalog('fr');
    const missing = GROUP_CHALLENGE_TEMPLATES.map((t) => `groupChallenge.template.${t.key}`).filter((key) => !(key in french));
    expect(missing).toEqual([]);
  });
});
