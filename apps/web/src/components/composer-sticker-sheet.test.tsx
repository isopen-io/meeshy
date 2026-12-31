import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { StickerDefinition } from '@meeshy/shared/types/sticker-definition';
import type { StickerPackDetail } from '@meeshy/shared/types/sticker-pack';

import type { GifSource } from '@/lib/api/gif-source';
import { appQueryClient } from '@/lib/api/query-client';
import { INSTALLED_PACKS_QUERY_KEY, resetFixturePacksForTests } from '@/lib/api/sticker-packs';
import { STICKERS_QUERY_KEY, resetFixtureStickersForTests } from '@/lib/api/stickers';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadStickerPacksCatalog } from '@/lib/i18n-sticker-packs-catalog';
import { resetStickerCatalogueForTests } from '@/lib/stickers/catalogue';
import { STICKER_FAVORITES_KEY } from '@/lib/stickers/favorites';
import { createActMounter } from '@/test-support/act-mount';
import { stubPrototype } from '@/test-support/prototype-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { catalogueFetch } from '@/test-support/sticker-catalogue-files';

import { ComposerStickerSheet } from './composer-sticker-sheet';
import type { PickedSticker } from './composer-sticker-sheet';

/**
 * **« MES STICKERS » (#7938)** — chaque témoin compte un EFFET (loi 4) : un
 * sticker qui ENTRE dans la bibliothèque, un choix qui REMET son image à
 * l'hôte. Jamais la seule présence d'un bouton.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const realFetch = globalThis.fetch;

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
  appQueryClient.clear();
  resetFixtureStickersForTests();
  resetFixturePacksForTests();
  globalThis.localStorage.removeItem(STICKER_FAVORITES_KEY);
  resetStickerCatalogueForTests();
  globalThis.fetch = realFetch;
});

const sticker = (id: string): StickerDefinition => ({
  id,
  name: null,
  origin: 'paste',
  mimeType: 'image/png',
  fileUrl: `stickers/u1/${id}.png`,
  width: 512,
  height: 512,
  sizeBytes: 4,
  animated: false,
  createdAt: '2026-09-25T10:00:00.000Z',
  lastUsedAt: '2026-09-25T10:00:00.000Z',
});

type Picked = PickedSticker;

/** Un pack d'un tiers : un sticker fixe et un Instant à une zone. */
const chatsDeParis = (): StickerPackDetail => ({
  slug: 'chats-de-paris',
  name: 'Chats de Paris',
  description: 'Des chats',
  author: 'Studio Minou',
  builtin: false,
  status: 'approved',
  itemCount: 2,
  kinds: ['static', 'instant'],
  coverUrl: null,
  installed: true,
  installCount: 4,
  items: [
    { key: 'dodo', title: 'Dodo', emoji: '😴', kind: 'static', mimeType: 'image/png', fileUrl: 'sticker-packs/x/dodo.png', width: 512, height: 512, zones: [] },
    {
      key: 'bravo',
      title: 'Bravo',
      emoji: '👏',
      kind: 'instant',
      mimeType: 'image/png',
      fileUrl: 'sticker-packs/x/bravo.png',
      width: 512,
      height: 512,
      zones: [
        {
          slot: 'texte',
          label: 'Prénom',
          box: { x: 40, y: 392, width: 432, height: 96 },
          defaultText: 'Bravo',
          maxLength: 12,
          maxLines: 1,
          minFontSize: 14,
          maxFontSize: 64,
          color: '#1c1941',
          weight: 'black',
          align: 'center',
        },
      ],
    },
  ],
});

const fileDeps = {
  fetchText: async () => '<svg viewBox="0 0 10 10"></svg>',
  rasterize: async () => new Blob([new Uint8Array(4)], { type: 'image/png' }),
};

const mount = (onPick: (picked: Picked) => void = () => {}, draft = '') =>
  mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <ComposerStickerSheet draft={draft} onPick={onPick} onClose={() => {}} fileDeps={fileDeps} />
    </QueryClientProvider>,
  );

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('ComposerStickerSheet', () => {
  test('choisir un sticker REMET son image et son identifiant, et le remonte en tête', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, [sticker('a'), sticker('b')]);
    globalThis.fetch = (async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })) as unknown as typeof fetch;
    const picked: Picked[] = [];
    const host = await mount((p) => picked.push(p));

    await mounter.click(host.querySelector('[data-sticker="b"]'));
    await act(settle);

    expect(picked.map((p) => p.sticker.stickerId)).toEqual(['b']);
    expect(picked[0]?.file.type).toBe('image/png');
    const order = appQueryClient.getQueryData<readonly StickerDefinition[]>(STICKERS_QUERY_KEY)?.map((s) => s.id);
    expect(order).toEqual(['b', 'a']);
  });

  test('une image qui ne se relit pas est DITE, et rien ne part', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, [sticker('a')]);
    globalThis.fetch = (async () => new Response(null, { status: 404 })) as unknown as typeof fetch;
    const picked: Picked[] = [];
    const host = await mount((p) => picked.push(p));

    await mounter.click(host.querySelector('[data-sticker="a"]'));
    await act(settle);

    expect(picked).toEqual([]);
    expect(host.textContent).toContain('n’a pas pu être relu');
  });

  test('« Coller » fait ENTRER l’image du presse-papier dans la bibliothèque', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    const png = new Blob([new Uint8Array(8)], { type: 'image/png' });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { read: async () => [{ types: ['image/png'], getType: async () => png }] },
    });
    const host = await mount();
    expect(host.querySelector('[data-sticker-empty]')).not.toBe(null);
    expect(host.querySelector('[data-sticker-empty]')?.textContent).toBe('Aucun sticker');

    await mounter.click(host.querySelector('[data-sticker-paste]'));
    await act(async () => {
      await settle();
      await settle();
    });

    const library = appQueryClient.getQueryData<readonly StickerDefinition[]>(STICKERS_QUERY_KEY) ?? [];
    expect(library.map((s) => s.origin)).toEqual(['paste']);
    expect(host.querySelectorAll('[data-sticker]').length).toBe(1);
  });

  test('un presse-papier sans image le DIT au lieu de ne rien faire', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { read: async () => [] } });
    const host = await mount();

    await mounter.click(host.querySelector('[data-sticker-paste]'));
    await act(settle);

    expect(host.textContent).toContain('Aucune image dans le presse-papier');
  });

  const settleLazy = (module: Promise<unknown>) =>
    act(async () => {
      await module;
      await settle();
      await settle();
    });

  test('UN onglet par pack installé — Mee, Meo, Mee & Meo — entre « Favoris » (puis le catalogue « Meeshy », #22809) et « Personnalisés », puis « Boutique »', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    const host = await mount();
    await act(settle);
    const tabs = Array.from(host.querySelectorAll('[role="tab"]')).map((tab) => [tab.getAttribute('data-sticker-tab'), tab.textContent]);
    expect(tabs).toEqual([
      ['favorites', 'Favoris'],
      ['meeshy:catalogue', 'Meeshy'],
      ['mee', 'Mee'],
      ['meo', 'Meo'],
      ['mee-et-meo', 'Mee & Meo'],
      ['mine', 'Personnalisés'],
      ['shop', 'Boutique'],
    ]);
    expect(host.querySelector('[data-sticker-tab="mine"]')?.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('[data-sticker-library]')).not.toBe(null);
    expect(host.querySelector('[data-mee-sticker]')).toBe(null);

    await mounter.click(host.querySelector('[data-sticker-tab="mee"]'));
    await settleLazy(import('./composer-mee-stickers'));
    expect(host.querySelector('[data-sticker-library]')).toBe(null);
    expect(host.querySelector('[data-mee-sticker="mee-coucou"]')).not.toBe(null);
    expect(host.querySelector('[data-mee-instants] [data-mee-sticker="instant-plage"]')).not.toBe(null);
    expect(host.querySelector('[data-mee-sticker="meo-salut"]')).toBe(null);

    await mounter.click(host.querySelector('[data-sticker-tab="mee-et-meo"]'));
    await act(settle);
    expect(host.querySelector('[data-mee-sticker="duo-mee-bisou"]')).not.toBe(null);
    expect(host.querySelector('[data-mee-sticker="mee-coucou"]')).toBe(null);
  });

  /** Attend qu'une condition tienne — le chunk de la boutique et sa requête arrivent à leur rythme, jamais en deux tours fixes. */
  const until = async (ready: () => boolean) => {
    for (let i = 0; i < 50 && !ready(); i += 1) await act(settle);
    expect(ready()).toBe(true);
  };

  test('l’onglet Boutique montre UNE seule boutique, celle de Meeshy, sans renvoi vers une seconde (#26352)', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    const host = await mount();
    await mounter.click(host.querySelector('[data-sticker-tab="shop"]'));
    await until(() => host.querySelectorAll('[data-shop-pack]').length === 3);
    expect(host.querySelectorAll('[data-pack-shop]')).toHaveLength(1);
    expect(host.querySelector('[data-pack-shop]')?.getAttribute('data-pack-shop')).toBe('sticker');
    expect(host.querySelector('[data-sticker-shop-more]')).toBe(null);
    expect(Array.from(host.querySelectorAll('[data-sticker-scroll] a')).filter((link) => link.getAttribute('href')?.includes('volet=packs'))).toEqual([]);
  });

  test('dans la Boutique, les packs intégrés sont dits « Inclus » : aucun geste ne propose de les retirer, leurs onglets restent', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    const host = await mount();
    await mounter.click(host.querySelector('[data-sticker-tab="shop"]'));
    await until(() => host.querySelectorAll('[data-shop-pack]').length === 3);

    const rows = Array.from(host.querySelectorAll('[data-shop-pack]')).map((row) => row.getAttribute('data-shop-pack'));
    expect(rows).toEqual(['mee', 'meo', 'mee-et-meo']);
    expect(Array.from(host.querySelectorAll('[data-shop-included]')).map((row) => row.textContent)).toEqual(['Inclus', 'Inclus', 'Inclus']);
    expect(host.querySelector('[data-shop-toggle]')).toBe(null);
    expect(host.querySelector('[data-sticker-tab="meo"]')).not.toBe(null);
  });

  test('un pack d’un tiers a son onglet ; un Instant s’ouvre, écrit ce qu’on saisit et part avec ses valeurs', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    appQueryClient.setQueryData(INSTALLED_PACKS_QUERY_KEY, [chatsDeParis()]);
    globalThis.fetch = (async () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200 })) as unknown as typeof fetch;
    const picked: Picked[] = [];
    const host = await mount((p) => picked.push(p));
    expect(host.querySelector('[data-sticker-tab="chats-de-paris"]')?.textContent).toBe('Chats de Paris');
    expect(host.querySelector('[data-sticker-tab="mee"]')).toBe(null);

    await mounter.click(host.querySelector('[data-sticker-tab="chats-de-paris"]'));
    await until(() => host.querySelector('[data-pack-sticker="dodo"]') !== null);
    await mounter.click(host.querySelector('[data-pack-sticker="dodo"]'));
    await until(() => picked.length === 1);
    expect(picked.map((p) => p.sticker)).toEqual([{ templateId: 'pack.chats-de-paris.dodo', emoji: '😴' }]);
    expect(picked[0]?.file.type).toBe('image/png');

    await mounter.click(host.querySelector('[data-pack-sticker="bravo"]'));
    const field = host.querySelector<HTMLInputElement>('[data-pack-field="texte"]');
    expect(field?.maxLength).toBe(12);
    await act(async () => {
      if (field === null) return;
      field.value = 'Léa';
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('[data-pack-instant="bravo"]')?.innerHTML).toContain('Léa');
  });

  /**
   * LES FAVORIS (#9070) — la question du porteur : « comment mettre un sticker
   * en favoris ? ». Le geste d'iOS : un appui long — ici l'évènement
   * `contextmenu`, que le navigateur lève au clic droit, à l'appui long tactile
   * et à la touche Menu (ou Maj+F10) du clavier.
   */
  const openTab = async (host: HTMLElement, tab: string) => {
    await mounter.click(host.querySelector(`[data-sticker-tab="${tab}"]`));
    await act(async () => {
      await import('./composer-mee-stickers');
      await settle();
      await settle();
    });
  };
  const longPress = async (target: Element | null) => {
    await act(async () => {
      target?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
  };

  test('Favoris vide dit comment l’alimenter', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, [sticker('s1')]);
    const host = await mount();
    await openTab(host, 'favorites');
    expect(host.querySelector('[data-sticker-favorites-empty]')?.textContent).toContain('clic droit');
  });

  test('un appui long épingle un sticker de « Mes stickers » ; Favoris le montre ; un second appui long le retire', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, [sticker('s1'), sticker('s2')]);
    const host = await mount();
    await act(settle);
    const cell = host.querySelector('[data-sticker-library] [data-sticker="s2"]');
    await longPress(cell);
    expect(host.querySelector('[data-sticker-library] [data-sticker="s2"]')?.getAttribute('data-favorite')).toBe('true');
    expect(host.textContent).toContain('Épinglé aux favoris');

    await openTab(host, 'favorites');
    const pinned = Array.from(host.querySelectorAll('[data-sticker-favorites] [data-sticker]')).map((b) => b.getAttribute('data-sticker'));
    expect(pinned).toEqual(['s2']);

    await longPress(host.querySelector('[data-sticker-favorites] [data-sticker="s2"]'));
    expect(host.querySelector('[data-sticker-favorites] [data-sticker="s2"]')).toBe(null);
    expect(host.querySelector('[data-sticker-favorites-empty]')).not.toBe(null);
  });

  test('un appui long épingle un Mee ; Favoris le rejoue, dessiné', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    const picked: Picked[] = [];
    const host = await mount((p) => picked.push(p));
    await openTab(host, 'mee');
    await longPress(host.querySelector('[data-mee-sticker="mee-coucou"]'));
    expect(host.querySelector('[data-mee-sticker="mee-coucou"]')?.getAttribute('data-favorite')).toBe('true');

    await openTab(host, 'favorites');
    const mee = host.querySelector('[data-sticker-favorites] [data-mee-sticker="mee-coucou"]');
    expect(mee).not.toBe(null);
    expect(mee?.querySelector('svg')).not.toBe(null);
  });

  /**
   * TOUT STICKER S'ÉPINGLE (#22968) — un sticker du catalogue ou d'un pack
   * s'épingle par le même geste, porte la même étoile, et « Favoris » le
   * rejoue comme son propre onglet : toucher l'envoie avec son gabarit.
   */
  const storedFavorites = (): unknown => JSON.parse(globalThis.localStorage.getItem(STICKER_FAVORITES_KEY) ?? '[]');

  test('un appui long épingle un sticker du catalogue ; Favoris le montre étoilé et le rejoue avec son gabarit', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    globalThis.fetch = catalogueFetch;
    const picked: Picked[] = [];
    const host = await mount((p) => picked.push(p), 'jpp');
    const suggested = '[data-catalogue-suggested] [data-catalogue-sticker="fait-main.jeune-jpp"]';
    await until(() => host.querySelector(suggested) !== null);
    await longPress(host.querySelector(suggested));
    expect(host.querySelector(suggested)?.getAttribute('data-favorite')).toBe('true');
    expect(host.querySelector(suggested)?.parentElement?.querySelector('[data-favorite-star]')).not.toBe(null);
    expect(host.textContent).toContain('Épinglé aux favoris');
    expect(storedFavorites()).toEqual([{ kind: 'template', value: 'cat.fait-main.jeune-jpp' }]);

    await openTab(host, 'favorites');
    const pinned = '[data-sticker-favorites] [data-catalogue-sticker="fait-main.jeune-jpp"]';
    await until(() => host.querySelector(pinned) !== null);
    expect(host.querySelector('[data-sticker-favorites-empty]')).toBe(null);
    await mounter.click(host.querySelector(pinned));
    await until(() => picked.length === 1);
    expect(picked[0]?.sticker.templateId).toBe('cat.fait-main.jeune-jpp');
    expect(picked[0]?.file.type).toBe('image/png');
  });

  test('un Mee épinglé depuis le catalogue est le MÊME favori que depuis son onglet', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    globalThis.fetch = catalogueFetch;
    const host = await mount(() => {}, 'coucou');
    const cell = '[data-catalogue-sticker="mee.mee-coucou"]';
    await until(() => host.querySelector(cell) !== null);
    await longPress(host.querySelector(cell));
    expect(storedFavorites()).toEqual([{ kind: 'mee', value: 'mee-coucou' }]);

    await openTab(host, 'mee');
    expect(host.querySelector('[data-mee-sticker="mee-coucou"]')?.getAttribute('data-favorite')).toBe('true');
  });

  test('un appui long épingle un sticker de pack ; Favoris le rejoue avec son gabarit', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    appQueryClient.setQueryData(INSTALLED_PACKS_QUERY_KEY, [chatsDeParis()]);
    globalThis.fetch = (async () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200 })) as unknown as typeof fetch;
    const picked: Picked[] = [];
    const host = await mount((p) => picked.push(p));
    await mounter.click(host.querySelector('[data-sticker-tab="chats-de-paris"]'));
    await until(() => host.querySelector('[data-pack-sticker="dodo"]') !== null);
    await longPress(host.querySelector('[data-pack-sticker="dodo"]'));
    expect(host.querySelector('[data-pack-sticker="dodo"]')?.getAttribute('data-favorite')).toBe('true');
    expect(storedFavorites()).toEqual([{ kind: 'template', value: 'pack.chats-de-paris.dodo' }]);

    await openTab(host, 'favorites');
    await until(() => host.querySelector('[data-sticker-favorites] [data-pack-sticker="dodo"]') !== null);
    expect(host.querySelector('[data-sticker-favorites] [data-pack-sticker="bravo"]')).toBe(null);
    await mounter.click(host.querySelector('[data-sticker-favorites] [data-pack-sticker="dodo"]'));
    await until(() => picked.length === 1);
    expect(picked.map((p) => p.sticker)).toEqual([{ templateId: 'pack.chats-de-paris.dodo', emoji: '😴' }]);

    await longPress(host.querySelector('[data-sticker-favorites] [data-pack-sticker="dodo"]'));
    expect(host.querySelector('[data-sticker-favorites] [data-pack-sticker="dodo"]')).toBe(null);
    expect(host.querySelector('[data-sticker-favorites-empty]')).not.toBe(null);
  });

  test('le favori d’un pack retiré n’est ni montré ni purgé : Favoris dit comment s’alimenter', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    globalThis.localStorage.setItem(STICKER_FAVORITES_KEY, JSON.stringify([{ kind: 'template', value: 'pack.chats-de-paris.dodo' }]));
    const host = await mount();
    await openTab(host, 'favorites');
    expect(host.querySelector('[data-sticker-favorites-empty]')).not.toBe(null);
    expect(storedFavorites()).toEqual([{ kind: 'template', value: 'pack.chats-de-paris.dodo' }]);
  });

  test('« Comment créer un sticker ? » : la consigne vit derrière un (i) lu par le lecteur d’écran, le statut reste visible', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    const host = await mount();

    const question = host.querySelector('button[aria-label="Comment créer un sticker ?"]');
    expect(question).not.toBe(null);
    const note = host.querySelector(`#${question?.getAttribute('aria-controls')}`);
    expect(note?.textContent).toBe('Collez ou déposez une image ici pour en faire un sticker');
    expect(note?.className).toContain('sr-only');
    expect(host.querySelector('[role="status"]')?.textContent).toBe('');

    await mounter.click((question as HTMLElement | null) ?? null);
    expect(note?.className).not.toContain('sr-only');
  });
});

describe('la puce « GIF » de la feuille des stickers (#23058)', () => {
  const sourceOf = (offered: boolean): GifSource => ({
    offered: async () => offered,
    page: async () => ({ ok: false, status: 503, error: 'GIF search is not configured', code: 'GIFS_UNAVAILABLE' }),
    reportShare: () => {},
    klipy: async () => null,
    forget: () => {},
  });
  const mountWithGifs = (onPickGif?: () => void, offered = true) =>
    mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <ComposerStickerSheet onPick={() => {}} {...(onPickGif === undefined ? {} : { onPickGif })} gifs={sourceOf(offered)} onClose={() => {}} fileDeps={fileDeps} />
      </QueryClientProvider>,
    );

  test('un hôte qui envoie des GIF gagne la puce, après « Personnalisés » et avant la boutique, et elle montre la recherche', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    const host = await mountWithGifs(() => {});
    await act(settle);
    const tabs = [...host.querySelectorAll('[data-sticker-tab]')].map((tab) => tab.getAttribute('data-sticker-tab'));

    expect(tabs.slice(-3)).toEqual(['mine', 'meeshy:gif', 'shop']);
    expect(host.querySelector('[data-sticker-tab="meeshy:gif"]')?.textContent).toBe('GIF');

    await mounter.click(host.querySelector('[data-sticker-tab="meeshy:gif"]'));
    for (let i = 0; i < 50 && host.querySelector('[data-gif-unavailable]') === null; i += 1) await act(settle);

    expect(host.querySelector('[data-gif-panel]')).not.toBe(null);
    expect(host.querySelector('[data-gif-unavailable]')?.textContent).toBe('La recherche de GIF n’est pas encore disponible.');
    expect(host.querySelector('[data-gif-attribution]')?.textContent).toContain('KLIPY');
  });

  test('un hôte qui n’envoie pas de GIF n’a pas la puce : aucune porte ne mène nulle part', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    const host = await mountWithGifs();
    await act(settle);

    expect(host.querySelector('[data-sticker-tab="meeshy:gif"]')).toBe(null);
  });

  test('KLIPY non servi au web : la puce est absente, jamais grisée (#26642)', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    const host = await mountWithGifs(() => {}, false);
    await act(settle);

    expect(host.querySelector('[data-sticker-tab="shop"]')).not.toBe(null);
    expect(host.querySelector('[data-sticker-tab="meeshy:gif"]')).toBe(null);
  });
});

/**
 * **ON DÉFILE DANS LA VUE DES STICKERS, ET LA PUCE CHOISIE RESTE EN VUE** (#25387, demande porteur du 2026-12-21).
 * La feuille plein écran rend un corps `div` sans défilement (`Sheet`, `bodyAs="div"`) : c'est à la feuille des
 * stickers de désigner SON conteneur de défilement, sous la rangée des puces qui, elle, ne défile pas avec.
 */
describe('la vue des stickers se parcourt (#25387)', () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const recordReveals = (): { readonly element: Element; readonly options: unknown }[] => {
    const calls: { element: Element; options: unknown }[] = [];
    restore = stubPrototype(Element.prototype, 'scrollIntoView', function scrollIntoViewSpy(this: Element, options?: boolean | ScrollIntoViewOptions) {
      calls.push({ element: this, options });
    });
    return calls;
  };

  test('le contenu vit dans un conteneur qui défile, et la rangée des puces reste hors de lui', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, [sticker('a')]);
    const host = await mount();
    const scroller = host.querySelector('[data-sticker-scroll]');

    expect(scroller).not.toBe(null);
    expect(scroller?.className).toContain('overflow-y-auto');
    expect(scroller?.className).toContain('min-h-0');
    expect(scroller?.className).toContain('flex-1');
    expect(scroller?.querySelector('[data-sticker-library]')).not.toBe(null);
    expect(scroller?.contains(host.querySelector('[role="tablist"]'))).toBe(false);
  });

  test('toucher une puce la fait entrer en vue dans sa rangée, et le contenu repart en haut de la catégorie choisie', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    const reveals = recordReveals();
    const host = await mount();
    const scroller = host.querySelector<HTMLElement>('[data-sticker-scroll]');
    if (scroller !== null) scroller.scrollTop = 480;

    const shop = host.querySelector<HTMLElement>('[data-sticker-tab="shop"]');
    await mounter.click(shop);
    await act(settle);

    expect(reveals.some(({ element }) => element === shop)).toBe(true);
    expect(reveals.find(({ element }) => element === shop)?.options).toMatchObject({ inline: 'nearest', block: 'nearest' });
    expect(host.querySelector('[data-sticker-tab="shop"]')?.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector<HTMLElement>('[data-sticker-scroll]')?.scrollTop).toBe(0);
  });

  test('à l’ouverture, la puce de la catégorie montrée est déjà en vue, même au bout de la rangée', async () => {
    appQueryClient.setQueryData(STICKERS_QUERY_KEY, []);
    const reveals = recordReveals();
    const host = await mount();
    await act(settle);

    expect(reveals.some(({ element }) => element === host.querySelector('[data-sticker-tab="mine"]'))).toBe(true);
  });
});
