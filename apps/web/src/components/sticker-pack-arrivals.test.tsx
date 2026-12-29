import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadStickerPacksCatalog } from '@/lib/i18n-sticker-packs-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { PackSubmitEditor } from './sticker-pack-submit';

/**
 * #26812 — LES IMAGES D'UN PACK PARAISSENT AU MOMENT DU CHOIX : une ligne par
 * fichier, son image et son cercle, sans attendre le dernier ; un fichier dont
 * on ne peut rien faire le dit, par son nom.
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
afterEach(() => mounter.unmountAll());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);

/** Un fichier dont la lecture attend `read()`. */
const held = (name: string, bytes: Uint8Array<ArrayBuffer> = PNG) => {
  const file = new File([bytes], name, { type: 'image/png' });
  let read = (): void => undefined;
  const gate = new Promise<void>((resolve) => (read = resolve));
  Object.defineProperty(file, 'slice', { value: () => ({ arrayBuffer: () => gate.then(() => bytes.buffer) }) });
  return { file, read: () => act(async () => (read(), settle())) };
};

const editor = async () => {
  const host = await mounter.mount(<PackSubmitEditor language="fr" onClose={() => undefined} onSubmitted={() => undefined} />);
  const choose = (files: readonly File[]) =>
    act(async () => {
      const input = host.querySelector<HTMLInputElement>('[data-pack-files]');
      if (input === null) throw new Error('files');
      Object.defineProperty(input, 'files', { configurable: true, value: files });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  const arriving = () => [...host.querySelectorAll('[data-draft-arriving]')];
  const items = () => [...host.querySelectorAll('[data-draft-item]')].map((row) => row.getAttribute('data-draft-item'));
  return { host, choose, arriving, items };
};

describe('les images choisies pour un pack', () => {
  test('chacune a sa ligne, son image et son cercle aussitôt, puis devient un sticker sans attendre les autres', async () => {
    const { host, choose, arriving, items } = await editor();
    const [a, b] = [held('dodo.png'), held('miaou.png')];
    await choose([a.file, b.file]);
    expect(arriving().map((row) => row.textContent)).toEqual(['dodo.png', 'miaou.png']);
    expect(arriving().every((row) => row.querySelector('[data-kit-progress-ring]') !== null)).toBe(true);
    const shown = arriving()[0]?.querySelector('img')?.getAttribute('src');
    expect(shown).toMatch(/^blob:/);

    await a.read();
    expect([items(), arriving().length]).toEqual([['dodo'], 1]);
    expect(host.querySelector('[data-draft-item="dodo"] img')?.getAttribute('src')).toBe(shown ?? '');
    await b.read();
    expect([items(), arriving().length]).toEqual([['dodo', 'miaou'], 0]);
  });

  test('deux choix qui se suivent ne se disputent pas une clé', async () => {
    const { choose, items } = await editor();
    const [first, second] = [held('dodo.png'), held('dodo.png')];
    await choose([first.file]);
    await choose([second.file]);
    await second.read();
    await first.read();
    expect(items()).toEqual(['dodo', 'dodo-2']);
  });

  test('un fichier qui n’est pas une image le dit, par son nom, et les autres entrent dans le pack', async () => {
    const { host, choose, items } = await editor();
    const [notes, a] = [held('notes.pdf', new Uint8Array([1, 2, 3, 4])), held('dodo.png')];
    await choose([notes.file, a.file]);
    await notes.read();
    await a.read();
    expect(items()).toEqual(['dodo']);
    expect(host.querySelector('[data-pack-set-aside]')?.textContent).toBe('Aucune image lisible dans : notes.pdf');
    await choose([held('miaou.png').file]);
    expect(host.querySelector('[data-pack-set-aside]')?.textContent).toBe('');
  });
});
