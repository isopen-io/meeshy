import { describe, expect, test } from 'bun:test';

import { VOICE_RIGHTS } from './api/voice-rights';
import { loadVoiceRightsCatalog, type VoiceRightsCatalog } from './i18n-voice-rights-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

/**
 * LES DROITS DE SA VOIX (#16419) — le français est la source des clés
 * `voiceRights.*` ; chaque langue en porte exactement les mêmes, aucune valeur
 * vide ni recopiée du français, et chaque droit a son libellé et sa légende.
 */

const loadAll = async (): Promise<ReadonlyArray<readonly [InterfaceLanguage, VoiceRightsCatalog]>> =>
  Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(async (language) => [language, await loadVoiceRightsCatalog(language)] as const));

describe('le catalogue « Voix »', () => {
  test('mêmes clés dans les sept langues', async () => {
    const french = Object.keys(await loadVoiceRightsCatalog('fr')).sort();
    for (const [language, catalog] of await loadAll()) {
      expect({ language, keys: Object.keys(catalog).sort() }).toEqual({ language, keys: french });
    }
  });

  test('aucune valeur vide, et les textes affichés sont traduits', async () => {
    const french = await loadVoiceRightsCatalog('fr');
    for (const [language, catalog] of await loadAll()) {
      for (const [key, value] of Object.entries(catalog)) {
        expect({ language, key, empty: value.trim() === '' || value === key }).toEqual({ language, key, empty: false });
      }
      if (language === 'fr') continue;
      for (const key of ['voiceRights.title', 'voiceRights.notice.message', 'voiceRights.ageRequired'] as const) {
        expect({ language, key, copied: catalog[key] === french[key] }).toEqual({ language, key, copied: false });
      }
    }
  });

  test('le réglage ne parle pas d’âge, dans aucune langue (#26323)', async () => {
    for (const [language, catalog] of await loadAll()) {
      expect({ language, caption: catalog['voiceRights.caption.voice-cloning'] }).not.toEqual({ language, caption: expect.stringMatching(/18/) });
    }
  });

  test('chaque droit a son libellé et sa légende', async () => {
    const french = (await loadVoiceRightsCatalog('fr')) as Readonly<Record<string, string>>;
    for (const { key } of VOICE_RIGHTS) {
      expect({ key, label: french[`voiceRights.right.${key}`] !== undefined, caption: french[`voiceRights.caption.${key}`] !== undefined }).toEqual({
        key,
        label: true,
        caption: true,
      });
    }
  });
});
