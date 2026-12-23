import { describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';

import { callRescueName } from './call-rescue-name';

/**
 * LE SECOURS DE L'APPEL A TOUJOURS UN NOM, DANS LA LANGUE DE L'INTERFACE (#25902) — il se peint quand un chunk ne vient
 * pas, donc souvent avant le catalogue d'interface. Son nom ne s'invente pas pour autant : c'est le mot du catalogue,
 * mot pour mot, dans chacune des sept langues. Une traduction qui change au catalogue rougit ici.
 */
describe('le nom du secours suit le catalogue, langue par langue', () => {
  for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
    test(`${language} : « refuser » et « raccrocher » sont les mots du catalogue`, async () => {
      await loadInterfaceCatalog(language);
      expect(callRescueName(language, 'decline')).toBe(translate(language, 'call.decline'));
      expect(callRescueName(language, 'hangup')).toBe(translate(language, 'call.hangup'));
    });
  }
});
