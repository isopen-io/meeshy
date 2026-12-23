import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadInterfaceCatalog, type InterfaceCatalogKey } from '../i18n-catalog';
import type { InterfaceLanguage } from '../interface-language';

/**
 * #25979 — un refus de connexion qui aide dit, sur le web, la phrase d'iOS (`LoginRefusalText`,
 * MeeshyUI), que l'app Android adopte déjà : même mot, même phrase, dans les sept langues
 * (dimension 6). Les attendus sont LUS dans le catalogue de MeeshyUI, jamais écrits en dur ici ;
 * l'instant de reprise, `%@` côté iOS, est `{time}` côté web. Le portugais servi est celui
 * qu'iOS catalogue sous `pt-BR` (`decisions.md` § D-52).
 */

const IOS_CATALOG = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../../packages/MeeshySDK/Sources/MeeshyUI/Resources/Localizable.xcstrings',
);

const LANGUAGES: readonly { readonly web: InterfaceLanguage; readonly ios: string }[] = [
  { web: 'fr', ios: 'fr' },
  { web: 'en', ios: 'en' },
  { web: 'es', ios: 'es' },
  { web: 'pt', ios: 'pt-BR' },
  { web: 'de', ios: 'de' },
  { web: 'it', ios: 'it' },
  { web: 'ar', ios: 'ar' },
];

const PAIRS: readonly { readonly web: InterfaceCatalogKey; readonly ios: string }[] = [
  { web: 'login.error.passwordNotSet', ios: 'auth.login.error.passwordNotSet' },
  { web: 'login.error.locked', ios: 'auth.forgotPassword.error.locked' },
  { web: 'login.error.lockedUntil', ios: 'auth.login.error.lockedUntil' },
];

type IosCatalog = {
  readonly strings: Readonly<Record<string, { readonly localizations: Readonly<Record<string, { readonly stringUnit: { readonly value: string } }>> }>>;
};

const ios = JSON.parse(readFileSync(IOS_CATALOG, 'utf8')) as IosCatalog;

const iosText = (key: string, language: string): string =>
  (ios.strings[key]?.localizations[language]?.stringUnit.value ?? '').replace('%@', '{time}');

describe('un refus de connexion qui aide dit la phrase d’iOS, dans les sept langues (#25979)', () => {
  for (const language of LANGUAGES) {
    test(language.web, async () => {
      const catalog = await loadInterfaceCatalog(language.web);
      for (const pair of PAIRS) {
        const expected = iosText(pair.ios, language.ios);
        expect(expected).not.toBe('');
        expect({ key: pair.web, text: catalog[pair.web] }).toEqual({ key: pair.web, text: expected });
      }
    });
  }
});
