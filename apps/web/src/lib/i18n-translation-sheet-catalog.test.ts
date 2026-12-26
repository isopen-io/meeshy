import { describe, expect, test } from 'bun:test';

import { TRANSLATION_FAILURE_CODES, TRANSLATION_STAGE_KINDS } from '@meeshy/shared/types/translation-request';

import { loadTranslationSheetCatalog, type TranslationSheetCatalog } from './i18n-translation-sheet-catalog';
import { loadDeviceTranslationCatalog, translateDeviceTranslation } from './i18n-device-translation-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import { translationSheetWords } from './view/translation-sheet-words';

/** LA FEUILLE DE TRADUCTION PARLE LES SEPT LANGUES (#26313) — mêmes clés, mêmes paramètres, rien laissé en français. */
const parameters = (text: string): readonly string[] => [...text.matchAll(/\{\w+\}/g)].map(([found]) => found).sort();
/** « Original », « Disponibles » s'écrivent de même en espagnol ; un pourcentage aussi. */
const MAY_MATCH_FRENCH = new Set(['translation_sheet.original', 'translation_sheet.available', 'translation_sheet.progress']);

describe('les phrases de la feuille de traduction', () => {
  test('chaque langue porte les clés et les paramètres du français, traduits', async () => {
    const french = await loadTranslationSheetCatalog('fr');
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      const catalog = await loadTranslationSheetCatalog(language);
      expect(Object.keys(catalog).sort()).toEqual(Object.keys(french).sort());
      for (const [key, value] of Object.entries(catalog)) {
        const reference = french[key as keyof TranslationSheetCatalog];
        expect({ language, key, found: parameters(value) }).toEqual({ language, key, found: parameters(reference) });
        expect(value.trim().length).toBeGreaterThan(0);
        if (language !== 'fr' && !MAY_MATCH_FRENCH.has(key)) expect({ language, key, copied: value === reference }).toEqual({ language, key, copied: false });
      }
    }
  });

  test('chaque échec, chaque étape et chaque nom composé a sa phrase', async () => {
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      await loadTranslationSheetCatalog(language);
      const words = translationSheetWords(language);
      for (const code of [null, ...TRANSLATION_FAILURE_CODES]) expect(words.failure(code).length).toBeGreaterThan(5);
      for (const stage of TRANSLATION_STAGE_KINDS) expect(words.stage[stage].length).toBeGreaterThan(3);
      expect(words.translateInto('XYZ')).toContain('XYZ');
      expect(words.progress(42)).not.toContain('{');
    }
  });

  test('la rangée du compte dit la même phrase que l’écran des réglages, dans chaque langue (#26428)', async () => {
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      await Promise.all([loadTranslationSheetCatalog(language), loadDeviceTranslationCatalog(language)]);
      expect(translationSheetWords(language).translateAutomaticallyInto('XYZ')).toBe(translateDeviceTranslation(language, 'settings.auto_translation').replace('{language}', 'XYZ'));
    }
  });

  test('la confidentialité dit la phrase du porteur, sans promettre davantage', async () => {
    await loadTranslationSheetCatalog('fr');
    const { privacy } = translationSheetWords('fr');
    expect(privacy['on-device']).toBe('Traduit sur cet appareil. Rien n’est envoyé.');
    expect(privacy['meeshy-server']).toBe('Traduit par Meeshy, sans service tiers. Le texte est traité sur nos serveurs.');
  });
});
