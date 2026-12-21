import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { STICKER_PACK_LIMITS } from '@meeshy/shared/types/sticker-pack';
import type { StickerPackDetail } from '@meeshy/shared/types/sticker-pack';

import { resetFixturePacksForTests } from '@/lib/api/sticker-packs';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadStickerPacksCatalog } from '@/lib/i18n-sticker-packs-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { sampleStickerFilm, stickerFilmFile } from '@/test-support/sticker-film-sample';

import { ProblemList } from './sticker-pack-editor-kit';
import { PackSubmitEditor } from './sticker-pack-submit';

/**
 * PROPOSER UN PACK (#9141) — le chemin nominal tient en un nom, une
 * signature et des images ; ce que la passerelle refuserait, l'éditeur le dit
 * AVANT d'envoyer, sur le sticker en cause.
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

const type = async (host: HTMLElement, selector: string, value: string) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
    if (input === null) throw new Error(selector);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

const drop = async (host: HTMLElement, files: readonly File[]) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>('[data-pack-files]');
    if (input === null) throw new Error('files');
    Object.defineProperty(input, 'files', { configurable: true, value: files });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    await settle();
  });

const attachFilm = async (host: HTMLElement, key: string, film: File) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>(`[data-draft-item="${key}"] [data-draft-film-file]`);
    if (input === null) throw new Error('film');
    Object.defineProperty(input, 'files', { configurable: true, value: [film] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    await settle();
  });

const threeStickers = async (host: HTMLElement) => {
  await type(host, '[data-pack-name]', 'Pack');
  await type(host, '[data-pack-description]', 'D');
  await type(host, '[data-pack-author]', 'A');
  await drop(host, [png('a.png'), png('b.png'), png('c.png')]);
};

describe('PackSubmitEditor', () => {
  test('un nom, une signature et trois images suffisent : le pack part, en attente de relecture', async () => {
    const submitted: StickerPackDetail[] = [];
    const host = await mounter.mount(<PackSubmitEditor language="fr" onClose={() => {}} onSubmitted={(pack) => submitted.push(pack)} />);
    const send = () => host.querySelector<HTMLButtonElement>('[data-pack-submit-send]');
    expect(send()?.disabled).toBe(true);

    await type(host, '[data-pack-name]', 'Chats de Paris');
    await type(host, '[data-pack-description]', 'Des chats sur les quais');
    await type(host, '[data-pack-author]', 'Studio Minou');
    await drop(host, [png('dodo.png'), png('miaou.png'), png('ronron.png')]);

    expect(Array.from(host.querySelectorAll('[data-draft-item]')).map((row) => row.getAttribute('data-draft-item'))).toEqual(['dodo', 'miaou', 'ronron']);
    expect(host.querySelector('[data-pack-problems]')).toBe(null);
    expect(send()?.disabled).toBe(false);

    await mounter.click(send());
    await act(settle);
    expect(submitted.map((pack) => [pack.slug, pack.status, pack.itemCount])).toEqual([['chats-de-paris', 'pending', 3]]);
  });

  test('un Instant dont le texte le plus long déborderait est signalé sur SON sticker, et rien ne part', async () => {
    const host = await mounter.mount(<PackSubmitEditor language="fr" onClose={() => {}} onSubmitted={() => {}} />);
    await type(host, '[data-pack-name]', 'Pack');
    await type(host, '[data-pack-description]', 'D');
    await type(host, '[data-pack-author]', 'A');
    await drop(host, [png('a.png'), png('b.png'), png('c.png')]);

    const row = host.querySelectorAll('[data-draft-item]')[2];
    await mounter.click(row?.querySelector('[data-draft-instant]') ?? null);
    expect(row?.querySelector('[data-zone-canvas]')).not.toBe(null);
    expect(host.querySelector<HTMLButtonElement>('[data-pack-submit-send]')?.disabled).toBe(false);

    await type(host, '[data-draft-item="c"] [data-zone-length]', '60');
    expect(host.querySelector('[data-draft-item="c"] [data-pack-problems]')?.textContent).toContain('déborderait');
    expect(host.querySelector<HTMLButtonElement>('[data-pack-submit-send]')?.disabled).toBe(true);
  });

  test('ouvert hors d’une conversation, « Envoyer » n’est pas écrit en blanc sur du vide : l’accent retombe sur la couleur de marque', async () => {
    const host = await mounter.mount(<PackSubmitEditor language="fr" onClose={() => {}} onSubmitted={() => {}} />);
    expect(host.querySelector<HTMLElement>('[data-pack-submit-send]')?.style.backgroundColor).toBe('var(--accent, var(--color-ios-brand))');
  });

  test('un pack de moins de trois stickers le dit, avec les bornes mêmes que la loi applique', async () => {
    const host = await mounter.mount(<PackSubmitEditor language="fr" onClose={() => {}} onSubmitted={() => {}} />);
    await type(host, '[data-pack-name]', 'Pack');
    await type(host, '[data-pack-description]', 'D');
    await type(host, '[data-pack-author]', 'A');
    await drop(host, [png('a.png')]);
    const french = new Intl.NumberFormat('fr');
    expect(host.querySelector('[data-pack-problems]')?.textContent).toContain(
      `entre ${french.format(STICKER_PACK_LIMITS.minItems)} et ${french.format(STICKER_PACK_LIMITS.maxItems)}`,
    );
  });
});

/**
 * LE REFUS DU NOMBRE DE STICKERS (#23144) — il annonce les bornes de `STICKER_PACK_LIMITS`, celles que
 * la passerelle applique, écrites dans la langue de l'interface. Aucune langue ne recopie un nombre : une
 * borne recopiée a déjà dit « 120 » quand la loi en admettait 1 000.
 */
describe('PackSubmitEditor — le refus du nombre de stickers', () => {
  test('dit, dans chaque langue, les bornes que la loi applique, écrites dans cette langue', async () => {
    const said: { readonly language: string; readonly min: boolean; readonly max: boolean }[] = [];
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      await loadStickerPacksCatalog(language);
      const host = await mounter.mount(<ProblemList keys={['stickerPacks.problem.count']} language={language} />);
      const text = host.querySelector('[data-pack-problems]')?.textContent ?? '';
      const number = new Intl.NumberFormat(language);
      said.push({ language, min: text.includes(number.format(STICKER_PACK_LIMITS.minItems)), max: text.includes(number.format(STICKER_PACK_LIMITS.maxItems)) });
    }
    expect(said).toEqual(SUPPORTED_INTERFACE_LANGUAGES.map((language) => ({ language, min: true, max: true })));
  });
});

/**
 * LE FILM D'UN STICKER (#22860) — le créateur joint le JSON de son animation à son image, qui en devient
 * l'affiche. L'éditeur le juge par la loi de la passerelle et dit, sur SON sticker, ce qu'elle refuse et où.
 */
describe('PackSubmitEditor — le film d’un sticker', () => {
  const OPEN = { films: true, combinations: true } as const;
  const row = (host: HTMLElement, key: string) => host.querySelector<HTMLElement>(`[data-draft-item="${key}"]`);
  const send = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[data-pack-submit-send]');

  test('un film admis fait de son sticker un animé, dit sa durée, et le pack part avec lui', async () => {
    const submitted: StickerPackDetail[] = [];
    const host = await mounter.mount(<PackSubmitEditor language="fr" rules={OPEN} onClose={() => {}} onSubmitted={(pack) => submitted.push(pack)} />);
    await threeStickers(host);
    expect(row(host, 'a')?.querySelector('[data-draft-kind]')?.textContent).toBe('Fixes');

    await attachFilm(host, 'a', stickerFilmFile(sampleStickerFilm()));

    expect(row(host, 'a')?.querySelector('[data-draft-film]')?.textContent).toContain('Film prêt · 3 s');
    expect(row(host, 'a')?.querySelector('[data-draft-kind]')?.textContent).toBe('Animés');
    expect(row(host, 'b')?.querySelector('[data-draft-kind]')?.textContent).toBe('Fixes');
    expect(row(host, 'a')?.querySelector('[data-draft-film-refusals]')).toBe(null);
    expect(send(host)?.disabled).toBe(false);

    await mounter.click(send(host));
    await act(settle);
    expect(submitted.map((pack) => pack.kinds)).toEqual([['static', 'cinematic']]);
  });

  test('un film que la loi refuse est dit sur SON sticker, avec l’endroit, et rien ne part tant qu’il reste', async () => {
    const host = await mounter.mount(<PackSubmitEditor language="fr" rules={OPEN} onClose={() => {}} onSubmitted={() => {}} />);
    await threeStickers(host);

    await attachFilm(host, 'b', stickerFilmFile(sampleStickerFilm({ fr: 60 })));

    const refusals = row(host, 'b')?.querySelector('[data-draft-film-refusals]');
    expect(refusals?.textContent).toContain('30 images par seconde');
    expect(refusals?.textContent).toContain('Où : fr');
    expect(row(host, 'a')?.querySelector('[data-draft-film-refusals]')).toBe(null);
    expect(send(host)?.disabled).toBe(true);

    await mounter.click(row(host, 'b')?.querySelector('[data-draft-film-remove]') ?? null);
    expect(row(host, 'b')?.querySelector('[data-draft-film-refusals]')).toBe(null);
    expect(row(host, 'b')?.querySelector('[data-draft-kind]')?.textContent).toBe('Fixes');
    expect(send(host)?.disabled).toBe(false);
  });

  test('un fichier qui n’est pas une animation est refusé sans faire tomber l’éditeur', async () => {
    const host = await mounter.mount(<PackSubmitEditor language="fr" rules={OPEN} onClose={() => {}} onSubmitted={() => {}} />);
    await threeStickers(host);

    await attachFilm(host, 'c', new File(['<svg/>'], 'dessin.json', { type: 'application/json' }));

    expect(row(host, 'c')?.querySelector('[data-draft-film-refusals]')?.textContent).toContain('n’est pas une animation Lottie lisible');
    expect(row(host, 'c')?.querySelector('[data-draft-film-refusals]')?.textContent).not.toContain('Où :');
    expect(send(host)?.disabled).toBe(true);
  });

  test('un Instant ne porte pas de film : l’éditeur le dit, ne propose plus d’en joindre, et retirer le film suffit', async () => {
    const host = await mounter.mount(<PackSubmitEditor language="fr" rules={OPEN} onClose={() => {}} onSubmitted={() => {}} />);
    await threeStickers(host);
    await attachFilm(host, 'c', stickerFilmFile(sampleStickerFilm()));

    await mounter.click(row(host, 'c')?.querySelector('[data-draft-instant]') ?? null);
    expect(row(host, 'c')?.querySelector('[data-pack-problems]')?.textContent).toContain('pas un Instant');
    expect(send(host)?.disabled).toBe(true);

    await mounter.click(row(host, 'c')?.querySelector('[data-draft-film-remove]') ?? null);
    expect(row(host, 'c')?.querySelector('[data-pack-problems]')).toBe(null);
    expect(row(host, 'c')?.querySelector('[data-draft-film-add]')).toBe(null);
    expect(row(host, 'b')?.querySelector('[data-draft-film-add]')).not.toBe(null);
    expect(send(host)?.disabled).toBe(false);
  });

  test('là où le dépôt de films est fermé, rien ne propose de joindre un film, et un pack d’images part comme avant', async () => {
    const submitted: StickerPackDetail[] = [];
    const host = await mounter.mount(<PackSubmitEditor language="fr" onClose={() => {}} onSubmitted={(pack) => submitted.push(pack)} />);
    await threeStickers(host);

    expect(host.querySelector('[data-draft-film-add]')).toBe(null);
    expect(host.querySelector('[data-draft-film]')).toBe(null);
    await mounter.click(send(host));
    await act(settle);
    expect(submitted.map((pack) => pack.kinds)).toEqual([['static']]);
  });
});
