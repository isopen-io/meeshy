import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { StickerPackDetail } from '@meeshy/shared/types/sticker-pack';

import { resetFixturePacksForTests } from '@/lib/api/sticker-packs';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadStickerPacksCatalog } from '@/lib/i18n-sticker-packs-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { PackSubmitEditor } from './sticker-pack-submit';

/**
 * **LES STICKERS À DEUX D'UN PACK, DANS L'ÉDITEUR** (#22861) — un créateur dit quels stickers de son pack se
 * complètent, et lequel est leur résultat. Trois choix parmi ses propres stickers ; ce que la passerelle
 * refuserait se lit sur la combinaison en cause, avant tout envoi.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadStickerPacksCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  resetFixturePacksForTests();
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const png = (name: string) => new File([PNG], name, { type: 'image/png' });
const OPEN = { films: false, combinations: true } as const;

const type = async (host: HTMLElement, selector: string, value: string) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
    if (input === null) throw new Error(selector);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

const choose = async (host: HTMLElement, role: 'a' | 'b' | 'fusion', value: string, duo = 'duo-1') =>
  act(async () => {
    const select = host.querySelector<HTMLSelectElement>(`[data-duo="${duo}"] [data-duo-role="${role}"]`);
    if (select === null) throw new Error(role);
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });

const editorWith = async (names: readonly string[], rules: { readonly films: boolean; readonly combinations: boolean } = OPEN) => {
  const submitted: StickerPackDetail[] = [];
  const host = await mounter.mount(<PackSubmitEditor language="fr" rules={rules} onClose={() => {}} onSubmitted={(pack) => submitted.push(pack)} />);
  await type(host, '[data-pack-name]', 'Pack');
  await type(host, '[data-pack-description]', 'D');
  await type(host, '[data-pack-author]', 'A');
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>('[data-pack-files]');
    if (input === null) throw new Error('files');
    Object.defineProperty(input, 'files', { configurable: true, value: names.map(png) });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    await settle();
  });
  return { host, submitted, send: () => host.querySelector<HTMLButtonElement>('[data-pack-submit-send]') };
};

const duo = (host: HTMLElement, id = 'duo-1') => host.querySelector<HTMLElement>(`[data-duo="${id}"]`);

describe('PackSubmitEditor — les stickers à deux', () => {
  test('deux stickers du pack et leur résultat : trois choix, et le pack part', async () => {
    const { host, submitted, send } = await editorWith(['a.png', 'b.png', 'c.png']);
    await mounter.click(host.querySelector('[data-duo-add]'));

    expect(duo(host)?.querySelector('[data-pack-problems]')?.textContent).toContain('Choisissez les deux moitiés et leur résultat');
    expect(send()?.disabled).toBe(true);

    await choose(host, 'a', 'a');
    await choose(host, 'b', 'b');
    await choose(host, 'fusion', 'c');

    expect(duo(host)?.querySelector('[data-pack-problems]')).toBe(null);
    expect(Array.from(duo(host)?.querySelectorAll<HTMLSelectElement>('[data-duo-role]') ?? []).map((select) => select.value)).toEqual(['a', 'b', 'c']);
    expect(send()?.disabled).toBe(false);

    await mounter.click(send());
    await act(settle);
    expect(submitted.map((pack) => pack.itemCount)).toEqual([3]);
  });

  test('chaque rôle se choisit parmi les stickers du pack, par leur titre', async () => {
    const { host } = await editorWith(['dodo.png', 'miaou.png', 'ronron.png']);
    await mounter.click(host.querySelector('[data-duo-add]'));
    const options = Array.from(duo(host)?.querySelectorAll<HTMLOptionElement>('[data-duo-role="a"] option') ?? []).map((option) => [option.value, option.textContent]);
    expect(options).toEqual([
      ['', 'Choisir…'],
      ['dodo', 'Dodo'],
      ['miaou', 'Miaou'],
      ['ronron', 'Ronron'],
    ]);
  });

  test('un résultat qui est l’une des deux moitiés est dit sur SA combinaison, une seule fois, et rien ne part', async () => {
    const { host, send } = await editorWith(['a.png', 'b.png', 'c.png']);
    await mounter.click(host.querySelector('[data-duo-add]'));
    await choose(host, 'a', 'a');
    await choose(host, 'b', 'b');
    await choose(host, 'fusion', 'a');

    expect(duo(host)?.querySelector('[data-pack-problems]')?.textContent).toContain('un autre sticker que ses deux moitiés');
    expect(host.querySelectorAll('[data-pack-problems]').length).toBe(1);
    expect(send()?.disabled).toBe(true);
  });

  test('retirer une combinaison la fait disparaître, et le pack repart', async () => {
    const { host, send } = await editorWith(['a.png', 'b.png', 'c.png']);
    await mounter.click(host.querySelector('[data-duo-add]'));
    expect(send()?.disabled).toBe(true);

    await mounter.click(duo(host)?.querySelector('[data-duo-remove]') ?? null);
    expect(duo(host)).toBe(null);
    expect(send()?.disabled).toBe(false);
  });

  test('retirer un sticker qu’une combinaison nommait la laisse incomplète : elle le dit, son choix se vide, et rien ne part', async () => {
    const { host, send } = await editorWith(['a.png', 'b.png', 'c.png', 'd.png']);
    await mounter.click(host.querySelector('[data-duo-add]'));
    await choose(host, 'a', 'a');
    await choose(host, 'b', 'b');
    await choose(host, 'fusion', 'c');
    expect(send()?.disabled).toBe(false);

    await mounter.click(host.querySelectorAll<HTMLElement>('[data-draft-remove]')[1] ?? null);

    expect(duo(host)).not.toBe(null);
    expect(Array.from(duo(host)?.querySelectorAll<HTMLSelectElement>('[data-duo-role]') ?? []).map((select) => select.value)).toEqual(['a', '', 'c']);
    expect(duo(host)?.querySelector('[data-pack-problems]')).not.toBe(null);
    expect(send()?.disabled).toBe(true);
  });

  test('deux combinaisons portent chacune leur clé, et la seconde ne reprend pas la paire de la première', async () => {
    const { host } = await editorWith(['a.png', 'b.png', 'c.png']);
    await mounter.click(host.querySelector('[data-duo-add]'));
    await mounter.click(host.querySelector('[data-duo-add]'));
    expect(Array.from(host.querySelectorAll('[data-duo]')).map((row) => row.getAttribute('data-duo'))).toEqual(['duo-1', 'duo-2']);

    await choose(host, 'a', 'a');
    await choose(host, 'b', 'b');
    await choose(host, 'fusion', 'c');
    await choose(host, 'a', 'b', 'duo-2');
    await choose(host, 'b', 'a', 'duo-2');
    await choose(host, 'fusion', 'c', 'duo-2');

    expect(duo(host, 'duo-1')?.querySelector('[data-pack-problems]')).toBe(null);
    expect(duo(host, 'duo-2')?.querySelector('[data-pack-problems]')?.textContent).toContain('déjà réunis');
  });

  test('là où le dépôt de combinaisons est fermé, rien ne propose d’en déclarer', async () => {
    const { host, send } = await editorWith(['a.png', 'b.png', 'c.png'], { films: true, combinations: false });
    expect(host.querySelector('[data-duos]')).toBe(null);
    expect(send()?.disabled).toBe(false);
  });

  test('un seul sticker ne se réunit avec rien : la section attend le deuxième', async () => {
    const { host } = await editorWith(['a.png']);
    expect(host.querySelector('[data-duos]')).toBe(null);
  });
});
