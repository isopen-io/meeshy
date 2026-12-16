import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadInterfaceCatalog, type InterfaceCatalogKey } from '../i18n-catalog';
import type { InterfaceLanguage } from '../interface-language';

/**
 * **LA SECTION DES SCÈNES DE MEE ET DE MEO S'APPELLE « MOMENTS » SUR LE WEB ET
 * DANS LE CATALOGUE DU SDK iOS** (#24042) — le mot des packs « Moments de Mee »
 * et « Moments de Meo » (#24015), jamais celui de la SORTE instant (#23999).
 *
 * Le catalogue du SDK (`packages/MeeshySDK/.../Localizable.xcstrings`) est aussi
 * la source des chaînes Android (`xcstrings_to_android.py`) : ce témoin garde
 * donc les deux miroirs natifs d'un coup, clé à clé et langue à langue, et la
 * section entière (titre, consigne, rubriques) — pas seulement le titre.
 *
 * Les clés de la SORTE instant (`sticker.flat.chip.instant`,
 * `sticker.instants.tabs.label`, `sticker.instant.*`) ne sont pas ici : elles
 * gardent leur mot.
 */

const IOS_CATALOG = join(dirname(fileURLToPath(import.meta.url)), '../../../../../packages/MeeshySDK/Sources/MeeshyUI/Resources/Localizable.xcstrings');

const SECTION: readonly { readonly web: InterfaceCatalogKey; readonly ios: string }[] = [
  { web: 'composer.sticker.tab.instants', ios: 'sticker.sheet.instants.title' },
  { web: 'composer.sticker.instants.hint', ios: 'sticker.sheet.instants.hint' },
  { web: 'composer.sticker.instants.message', ios: 'sticker.sheet.instants.message' },
  { web: 'composer.sticker.instants.moment', ios: 'sticker.sheet.instants.moment' },
  { web: 'composer.sticker.instants.lieu', ios: 'sticker.sheet.instants.lieu' },
  { web: 'composer.sticker.instants.meteo', ios: 'sticker.sheet.instants.meteo' },
];

const MOMENTS: readonly { readonly web: InterfaceLanguage; readonly ios: string; readonly word: string }[] = [
  { web: 'fr', ios: 'fr', word: 'Moments' },
  { web: 'en', ios: 'en', word: 'Moments' },
  { web: 'es', ios: 'es', word: 'Momentos' },
  { web: 'pt', ios: 'pt-BR', word: 'Momentos' },
  { web: 'it', ios: 'it', word: 'Momenti' },
  { web: 'de', ios: 'de', word: 'Momente' },
  { web: 'ar', ios: 'ar', word: 'لحظات' },
];

type IosCatalog = { readonly strings: Readonly<Record<string, { readonly localizations: Readonly<Record<string, { readonly stringUnit: { readonly value: string } }>> }>> };

const ios = JSON.parse(readFileSync(IOS_CATALOG, 'utf8')) as IosCatalog;
const iosValue = (key: string, language: string) => ios.strings[key]?.localizations[language]?.stringUnit.value;

describe('la section des scènes de Mee et de Meo s’appelle « Moments » (#24042)', () => {
  test('dans le catalogue du SDK iOS, dans les sept langues, sans rubrique qui répète son titre', () => {
    expect(MOMENTS.map(({ ios: language }) => iosValue('sticker.sheet.instants.title', language))).toEqual(MOMENTS.map(({ word }) => word));
    expect(MOMENTS.filter(({ ios: language, word }) => iosValue('sticker.sheet.instants.moment', language) === word)).toEqual([]);
  });

  for (const language of MOMENTS) {
    test(`le web dit, en ${language.web}, ce que dit le SDK iOS`, async () => {
      const catalog = await loadInterfaceCatalog(language.web);
      expect(SECTION.map(({ web }) => catalog[web])).toEqual(SECTION.map(({ ios: key }) => iosValue(key, language.ios)));
    });
  }
});
