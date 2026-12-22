import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadInterfaceCatalog } from '../i18n-catalog';
import type { InterfaceLanguage } from '../interface-language';

/**
 * #25693 — la pastille « Joindre » d'un appel en cours dit, sur le web, le mot d'iOS
 * (`call.list.enter`, #24305) dans les sept langues. L'attendu est LU dans
 * `apps/ios/Meeshy/Localizable.xcstrings`, jamais écrit en dur ici. Le portugais servi est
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

describe('la pastille d’un appel en cours porte le mot d’iOS, dans les sept langues (#25693)', () => {
  for (const language of LANGUAGES) {
    test(language.web, async () => {
      const catalog = await loadInterfaceCatalog(language.web);
      const expected = ios.strings['call.list.enter']?.localizations[language.ios]?.stringUnit.value ?? '';
      expect(expected).not.toBe('');
      expect(catalog['callJoin.action']).toBe(expected);
    });
  }
});
