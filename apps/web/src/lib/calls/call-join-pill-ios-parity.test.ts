import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadInterfaceCatalog } from '../i18n-catalog';
import type { InterfaceLanguage } from '../interface-language';

/**
 * #25693 — la pastille d'un appel en cours sur la LIGNE DE LISTE dit le mot d'iOS
 * (`call.list.enter`, #24305, `ConversationPreviewLine.swift`) dans les sept langues, et
 * « Dedans » quand on y est (`call.list.inside`). Ce mot est propre à la liste : l'en-tête
 * du fil garde le sien (`call.header.rejoin`, `ConversationHeaderCallButton.swift`), que le
 * web sert par `callJoin.action`. Les attendus sont LUS dans
 * `apps/ios/Meeshy/Localizable.xcstrings`, jamais écrits en dur ici. Le portugais servi est
 * celui qu'iOS catalogue sous `pt-BR` (`decisions.md` § D-52).
 */

const IOS_CATALOG = join(dirname(fileURLToPath(import.meta.url)), '../../../../ios/Meeshy/Localizable.xcstrings');

const LANGUAGES: readonly { readonly web: InterfaceLanguage; readonly ios: string }[] = [
  { web: 'fr', ios: 'fr' },
  { web: 'en', ios: 'en' },
  { web: 'es', ios: 'es' },
  { web: 'pt', ios: 'pt-BR' },
  { web: 'de', ios: 'de' },
  { web: 'it', ios: 'it' },
  { web: 'ar', ios: 'ar' },
];

type IosCatalog = { readonly strings: Readonly<Record<string, { readonly localizations: Readonly<Record<string, { readonly stringUnit: { readonly value: string } }>> }>> };

const ios = JSON.parse(readFileSync(IOS_CATALOG, 'utf8')) as IosCatalog;

const iosWord = (key: string, language: string): string => ios.strings[key]?.localizations[language]?.stringUnit.value ?? '';

describe('la pastille de liste d’un appel en cours porte les mots d’iOS, dans les sept langues (#25693)', () => {
  for (const language of LANGUAGES) {
    test(language.web, async () => {
      const catalog = await loadInterfaceCatalog(language.web);
      for (const key of ['call.list.enter', 'call.list.inside'] as const) {
        const expected = iosWord(key, language.ios);
        expect(expected).not.toBe('');
        expect(catalog[key]).toBe(expected);
      }
    });
  }
});

describe('l’en-tête du fil garde son propre mot (#25693)', () => {
  test('en français, la pastille de l’en-tête dit le mot d’iOS de l’en-tête, pas celui de la liste', async () => {
    const catalog = await loadInterfaceCatalog('fr');
    expect(catalog['callJoin.action']).toBe(iosWord('call.header.rejoin', 'fr'));
    expect(catalog['callJoin.action']).not.toBe(catalog['call.list.enter']);
  });
});
