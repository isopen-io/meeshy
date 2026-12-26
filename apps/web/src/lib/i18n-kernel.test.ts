import { describe, expect, test } from 'bun:test';

import { kernelTextOf, loadKernelCatalog, type KernelKey } from './i18n-kernel';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from './interface-language';

const slots = (text: string): readonly string[] => [...(text.match(/\{\d+\}/g) ?? [])].sort();

describe('les phrases du Kernel, dans les sept langues', () => {
  test('mêmes clés et mêmes valeurs à remplir que le français, jamais vides', async () => {
    const french = await loadKernelCatalog('fr');
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      const catalog = await loadKernelCatalog(language);
      for (const key of Object.keys(french) as KernelKey[]) {
        const text = catalog[key] ?? '';
        expect({ language, key, empty: text.trim() === '' }).toEqual({ language, key, empty: false });
        if (!/\.(one|two|zero)$/.test(key)) expect({ language, key, slots: slots(text) }).toEqual({ language, key, slots: slots(french[key]) });
      }
    }
  });

  test('aucune ne parle du téléphone : ici, le coffre s’ouvre dans un navigateur', async () => {
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      const texts = Object.values(await loadKernelCatalog(language)).join('\n');
      expect(texts).not.toMatch(/\bphone|téléphone|teléfono|telefone|Telefon|telefono|هاتف/);
    }
  });

  test('le compte s’accorde, l’arabe compris', async () => {
    await Promise.all([loadKernelCatalog('fr'), loadKernelCatalog('ar')]);
    expect(kernelTextOf('fr').count('kernel.selection.count', 1)).toBe('1 sélectionné');
    expect(kernelTextOf('fr').count('kernel.selection.count', 3)).toBe('3 sélectionnés');
    const arabic = await loadKernelCatalog('ar');
    expect(kernelTextOf('ar').count('kernel.selection.count', 2)).toBe(arabic['kernel.selection.count.two'] ?? '');
  });

  test('ce qui reste avant une pause ou la destruction s’accorde, sans « (s) » nulle part', async () => {
    const said: Readonly<Record<InterfaceLanguage, readonly [string, string, string]>> = {
      fr: ['Encore 1 essai avant', 'Encore 2 essais avant', '1 fichier à'],
      en: ['1 more attempt before', '2 more attempts before', '1 file to'],
      de: ['Noch 1 Versuch,', 'Noch 2 Versuche,', '1 Datei wird'],
      es: ['1 intento más antes', '2 intentos más antes', '1 archivo por'],
      it: ['Ancora 1 tentativo prima', 'Ancora 2 tentativi prima', '1 file da'],
      pt: ['Mais 1 tentativa antes', 'Mais 2 tentativas antes', '1 arquivo para'],
      ar: ['تبقّت محاولة واحدة قبل', 'تبقّت محاولتان قبل', 'ملف واحد'],
    };
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      const catalog = await loadKernelCatalog(language);
      const text = kernelTextOf(language);
      const [one, two, file] = said[language];
      expect(text.count('kernel.unlock.beforeDestroy', 1).startsWith(one)).toBe(true);
      expect(text.count('kernel.unlock.beforeDestroy', 2).startsWith(two)).toBe(true);
      expect(text.count('kernel.unlock.beforePause', 1, 'PAUSE').startsWith(one)).toBe(true);
      expect(text.count('kernel.unlock.beforePause', 2, 'PAUSE').startsWith(two)).toBe(true);
      expect(text.count('kernel.unlock.beforePause', 2, 'PAUSE')).toContain('PAUSE');
      expect(text.count('kernel.web.waitingLocked', 1).startsWith(file)).toBe(true);
      expect(Object.values(catalog).filter((phrase) => /\p{L}(\(\p{L}{1,2}\)|\/i )/u.test(phrase))).toEqual([]);
    }
  });
});
