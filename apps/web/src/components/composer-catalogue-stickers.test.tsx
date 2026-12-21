import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadStickerPacksCatalog } from '@/lib/i18n-sticker-packs-catalog';
import type { StickerSearchIndex } from '@meeshy/shared/utils/sticker-search';

import { completeStickerCatalogue, loadStickerCatalogue } from '@/lib/stickers/catalogue';
import { createActMounter } from '@/test-support/act-mount';
import { stubPrototype } from '@/test-support/prototype-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { catalogueFileFetch } from '@/test-support/sticker-catalogue-files';

import { CatalogueStickerPanel } from './composer-catalogue-stickers';
import type { CataloguePicked } from './composer-catalogue-stickers';

/**
 * L'ONGLET « MEESHY » (#22809) — le message en cours appelle ses stickers, le
 * champ cherche par le sens, les puces rangent, et un choix remet à l'hôte
 * l'image fixe et le gabarit `cat.<id>`.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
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
const loadIndex = (language: string) => loadStickerCatalogue(language, catalogueFileFetch);
const fileDeps = {
  fetchText: async () => '<svg viewBox="0 0 10 10"></svg>',
  rasterize: async () => new Blob([new Uint8Array(4)], { type: 'image/png' }),
};

type Load = (language: string, onComplete?: (index: StickerSearchIndex) => void) => Promise<StickerSearchIndex>;

const open = async (props: { readonly draft?: string; readonly onPick?: (picked: CataloguePicked) => void; readonly load?: Load } = {}) => {
  const host = await mounter.mount(
    <CatalogueStickerPanel language="fr" draft={props.draft ?? ''} onPick={props.onPick ?? (() => {})} loadIndex={props.load ?? loadIndex} fileDeps={fileDeps} />,
  );
  for (let i = 0; i < 6 && host.querySelector('[data-catalogue-panel]') === null; i += 1) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
  return host;
};

const ids = (root: Element | null): readonly string[] => Array.from(root?.querySelectorAll('[data-catalogue-sticker]') ?? []).map((cell) => cell.getAttribute('data-catalogue-sticker') ?? '');

describe('CatalogueStickerPanel', () => {
  test('le message en cours propose ses stickers ; sans message, aucune proposition', async () => {
    const host = await open({ draft: 'je suis crevé, j’en peux plus' });
    expect(ids(host.querySelector('[data-catalogue-suggested]'))).toContain('fait-main.jeune-jpp');
    const quiet = await open();
    expect(quiet.querySelector('[data-catalogue-suggested]')).toBeNull();
  });

  test('le champ cherche par le sens, dans une autre langue que celle de l’interface', async () => {
    const host = await open();
    const field = host.querySelector<HTMLInputElement>('[data-catalogue-search]');
    if (field === null) throw new Error('champ absent');
    await act(async () => {
      field.value = 'tired';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    const found = host.querySelectorAll('[data-catalogue-sticker]');
    expect(found.length).toBeGreaterThan(0);
    expect(Array.from(found).some((cell) => cell.getAttribute('data-mood') === 'fatigue')).toBe(true);
  });

  test('une puce d’humeur ne laisse que cette humeur, et « Voir plus » rallonge la grille', async () => {
    const host = await open();
    await mounter.click(host.querySelector('[data-catalogue-pack="all"]'));
    const before = host.querySelectorAll('[data-catalogue-sticker]').length;
    await mounter.click(host.querySelector('[data-catalogue-more]'));
    expect(host.querySelectorAll('[data-catalogue-sticker]').length).toBeGreaterThan(before);
    await mounter.click(host.querySelector('[data-catalogue-mood="rage"]'));
    const moods = Array.from(host.querySelectorAll('[data-catalogue-sticker]')).map((cell) => cell.getAttribute('data-mood'));
    expect(moods.length).toBeGreaterThan(0);
    expect(new Set(moods)).toEqual(new Set(['rage']));
  });

  test('une puce touchée entre en vue dans sa rangée, même au bout de la rangée (#25387)', async () => {
    const revealed: string[] = [];
    const rendre = stubPrototype(Element.prototype, 'scrollIntoView', function scrollIntoViewSpy(this: Element, options?: boolean | ScrollIntoViewOptions) {
      if (typeof options === 'object' && options.inline === 'nearest') revealed.push(this.getAttribute('data-catalogue-mood') ?? this.getAttribute('data-catalogue-pack') ?? '?');
    });
    try {
      const host = await open();
      await mounter.click(host.querySelector('[data-catalogue-mood="rage"]'));
      await mounter.click(host.querySelector('[data-catalogue-pack="all"]'));
      expect(revealed).toEqual(['rage', 'all']);
    } finally {
      rendre();
    }
  });

  test('choisir un sticker remet son image fixe et son gabarit `cat.<id>`', async () => {
    const picked: CataloguePicked[] = [];
    const host = await open({ draft: 'jpp', onPick: (p) => picked.push(p) });
    await mounter.click(host.querySelector('[data-catalogue-suggested] [data-catalogue-sticker="fait-main.jeune-jpp"]'));
    await act(settle);
    expect(picked).toHaveLength(1);
    expect(picked[0]?.sticker.templateId).toBe('cat.fait-main.jeune-jpp');
    expect(picked[0]?.file.type).toBe('image/png');
  });

  test('les sept langues arrivent APRÈS la première vague : un mot allemand, introuvable d’abord, trouve ensuite ses stickers', async () => {
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const load: Load = (language, onComplete) => {
      const first = loadStickerCatalogue(language, catalogueFileFetch);
      if (onComplete !== undefined) {
        void released
          .then(() => first)
          .then((index) => completeStickerCatalogue(index, { fetcher: catalogueFileFetch, idle: (run) => run() }))
          .then(onComplete);
      }
      return first;
    };
    const host = await open({ load });
    const field = host.querySelector<HTMLInputElement>('[data-catalogue-search]');
    if (field === null) throw new Error('champ absent');
    await act(async () => {
      field.value = 'traurig';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    expect(host.querySelector('[data-catalogue-empty]')).not.toBeNull();

    await act(async () => {
      release();
      for (let i = 0; i < 20 && host.querySelector('[data-catalogue-empty]') !== null; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 20));
    });
    const moods = Array.from(host.querySelectorAll('[data-catalogue-sticker]')).map((cell) => cell.getAttribute('data-mood'));
    expect(moods).toContain('tristesse');
  });

  test('un sticker écrit se montre et part dans la langue de l’expéditeur (#22995)', async () => {
    const asked: string[] = [];
    const picked: CataloguePicked[] = [];
    const deps = { ...fileDeps, fetchText: async (path: string) => (asked.push(path), '<svg viewBox="0 0 10 10"></svg>') };
    const host = await mounter.mount(<CatalogueStickerPanel language="de" draft="mdr" onPick={(p) => picked.push(p)} loadIndex={loadIndex} fileDeps={deps} />);
    for (let i = 0; i < 6 && host.querySelector('[data-catalogue-panel]') === null; i += 1) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    const cell = host.querySelector<HTMLElement>('[data-catalogue-suggested] [data-catalogue-sticker^="moqueurs.mdr-"]');
    const name = cell?.getAttribute('data-catalogue-sticker')?.split('.')[1];
    expect(cell?.querySelector('img')?.getAttribute('src')).toBe(`/stickers/catalogue/svg/moqueurs/de/${name}.svg`);
    await mounter.click(cell);
    await act(settle);
    expect(picked[0]?.sticker.templateId).toBe(`cat.moqueurs.${name}`);
    expect(asked).toEqual([`/stickers/catalogue/svg/moqueurs/de/${name}.svg`]);
  });
});
