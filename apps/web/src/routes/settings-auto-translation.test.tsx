import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PreferencesPatch } from '@/lib/api/app-preferences';
import { loadDeviceTranslationCatalog } from '@/lib/i18n-device-translation-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { AutoTranslationRow } from './settings-auto-translation';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map((language) => loadDeviceTranslationCatalog(language)));
});
const mounter = createActMounter();
afterEach(() => mounter.unmountAll());
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

async function mount(display: string | undefined, language: (typeof SUPPORTED_INTERFACE_LANGUAGES)[number] = 'fr') {
  const edits: PreferencesPatch[] = [];
  const host = await mounter.mount(<AutoTranslationRow language={language} display={display} disabled={false} onEdit={(patch) => edits.push(patch)} />);
  return { edits, text: host.textContent ?? '', toggle: host.querySelector<HTMLButtonElement>('[role="switch"]') };
}

describe('« Traduire automatiquement » (#26314)', () => {
  test('éteint tant que la personne n’a rien choisi, ou qu’elle a choisi l’original', async () => {
    expect((await mount(undefined)).toggle?.getAttribute('aria-checked')).toBe('false');
    expect((await mount('original')).toggle?.getAttribute('aria-checked')).toBe('false');
    expect((await mount('translated')).toggle?.getAttribute('aria-checked')).toBe('true');
  });

  test('l’allumer choisit la traduction vers la langue de l’interface ; l’éteindre choisit l’original', async () => {
    const off = await mount(undefined);
    act(() => off.toggle?.click());
    expect(off.edits).toEqual([{ translationDisplay: 'translated', translationLanguage: 'fr' }]);
    const on = await mount('translated');
    act(() => on.toggle?.click());
    expect(on.edits).toEqual([{ translationDisplay: 'original', translationLanguage: 'fr' }]);
  });

  test('la phrase sous le réglage dit la limite et le retour à l’original', async () => {
    const { text } = await mount(undefined);
    expect(text).toContain('Traduire automatiquement en français');
    expect(text).toContain('Les traductions s’améliorent encore et peuvent contenir des erreurs. L’original reste à un geste.');
  });

  test('chaque langue nomme la sienne', async () => {
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) expect((await mount(undefined, language)).text).not.toContain('{language}');
  });
});
