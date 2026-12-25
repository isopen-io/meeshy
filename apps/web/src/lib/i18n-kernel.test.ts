import { describe, expect, test } from 'bun:test';

import { kernelTextOf, loadKernelCatalog, type KernelKey } from './i18n-kernel';
import { SUPPORTED_INTERFACE_LANGUAGES } from './inline-interface-language-bootstrap.js';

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
});
