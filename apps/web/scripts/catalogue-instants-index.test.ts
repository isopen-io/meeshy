/**
 * LE TÉMOIN DE L'INDEX DES INSTANTS DU CATALOGUE (#23589) — `instants-lignes.json`
 * dit, pour chaque dessin qui écrit sa donnée, quelles lignes il réécrit et
 * dans quel style. Ce témoin le confronte au catalogue et aux polices servies.
 *
 * Le remède est toujours la même commande : `bun scripts/catalogue-instants.ts`.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { StickerCatalogueEntry } from '@meeshy/shared/types/sticker-catalogue';
import { STICKER_INSTANT_MAX_DATA } from '@meeshy/shared/types/sticker-instant-tabs';
import {
  STICKER_CATALOGUE_INSTANTS_VERSION,
  catalogueInstantSlots,
  type CatalogueInstantIndex,
} from '@meeshy/shared/types/sticker-catalogue-instants';

import { blankSvg, pathDigest } from './catalogue-instants/blank';
import { isTextContainer } from './catalogue-instants/texts';
import { judgeOpenedFilm, openPackedFilm } from './sticker-lottie/film-format';
import { INSTANT_FILMS, filmDigest, filmSourceHash, readFilmIndex } from './sticker-lottie/film-index';

const CATALOGUE = fileURLToPath(new URL('../public/stickers/catalogue', import.meta.url));
const index = JSON.parse(readFileSync(join(CATALOGUE, 'instants-lignes.json'), 'utf8')) as CatalogueInstantIndex;
const entries = (JSON.parse(readFileSync(join(CATALOGUE, 'core.json'), 'utf8')) as { readonly stickers: readonly StickerCatalogueEntry[] }).stickers;
const byId = new Map(entries.map((entry) => [entry.id, entry]));
const items = Object.entries(index.items);

describe('l’index des Instants du catalogue', () => {
  test('il est à la version que lisent les clients', () => {
    expect(index.v).toBe(STICKER_CATALOGUE_INSTANTS_VERSION);
    expect(index.box).toBe(240);
  });

  test('chaque Instant est un dessin du catalogue qui déclare une donnée, ou un contenant de « Ton texte » (#23609)', () => {
    const strays = items.filter(([id]) => byId.get(id)?.r !== 'svg' || (byId.get(id)?.d === undefined && !isTextContainer(id))).map(([id]) => id);
    expect(strays).toEqual([]);
  });

  test('chaque Instant a une à trois données, et chaque ligne a sa police servie', () => {
    const wrong = items.filter(([, item]) => {
      const slots = catalogueInstantSlots(item);
      return slots.length === 0 || slots.length > STICKER_INSTANT_MAX_DATA || item.lines.some((line) => index.fonts[line.font] === undefined);
    });
    expect(wrong.map(([id]) => id)).toEqual([]);
    const missing = Object.values(index.fonts).filter((font) => !existsSync(join(CATALOGUE, font.file)));
    expect(missing).toEqual([]);
  });

  test('un texte peint par renvoi (`<use href>`) est relevé à la place et dans l’encre du renvoi, jamais à l’origine et en noir', () => {
    const svgOf = (id: string): string => {
      const [pack, ...name] = id.split('.');
      return readFileSync(join(CATALOGUE, 'svg', pack as string, `${name.join('.')}.svg`), 'utf8');
    };
    const reused = (svg: string): ReadonlySet<string> => {
      const defs = [...svg.matchAll(/<defs>([\s\S]*?)<\/defs>/g)].map((match) => match[1] as string).join('');
      return new Set([...defs.matchAll(/<path id="([^"]+)" d="([^"]+)"/g)].filter((match) => svg.includes(`href="#${match[1]}"`)).map((match) => pathDigest(match[2] as string)));
    };
    const viaUse = items.flatMap(([id, item]) => {
      const digests = reused(svgOf(id));
      return item.lines.filter((line) => digests.has(line.pd)).map((line) => ({ id, line }));
    });
    expect(viaUse.length).toBeGreaterThan(0);
    const unplaced = viaUse.filter(({ line }) => line.m.join(' ') === '1 0 0 1 0 0' && line.layers.every((layer) => layer.fill === '#000000' && layer.stroke === null));
    expect(unplaced.map(({ id }) => id)).toEqual([]);
  });

  test('le texte par défaut d’une ligne est dit par le titre du sticker, au blanc et à l’unité près (« 1 % » est « 1% », « 23° » est « 23°C »)', () => {
    const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase('fr').replace(/[’‘]/g, "'").replace(/\s+/g, '').replace(/°c(?!\p{L})/gu, '°');
    const unsaid = items.flatMap(([id, item]) =>
      catalogueInstantSlots(item)
        .filter((slot) => !fold(byId.get(id)?.t ?? '').includes(fold(slot.text)))
        .map((slot) => `${id} ${slot.slot}=${slot.text}`),
    );
    expect(unsaid).toEqual([]);
  });

  test('la donnée qui vit (l’heure) est relue sur des dessins qui écrivent une heure', () => {
    expect(items.some(([, item]) => item.lines.some((line) => line.datum === 'heure'))).toBe(true);
  });
});

const svgOf = (id: string): string => {
  const [pack, ...name] = id.split('.');
  return readFileSync(join(CATALOGUE, 'svg', pack as string, `${name.join('.')}.svg`), 'utf8');
};
const films = readFilmIndex(CATALOGUE, INSTANT_FILMS);
const shelfEntry = <T,>(shelf: Readonly<Record<string, Readonly<Record<string, T>>>>, id: string): T | undefined => {
  const [pack, ...name] = id.split('.');
  return shelf[pack as string]?.[name.join('.')];
};

describe('les films des Instants, sans leur donnée (#23590)', () => {
  test('chaque Instant a été relevé sur le dessin d’aujourd’hui', () => {
    const stale = items.filter(([id, item]) => filmSourceHash(svgOf(id)) !== item.src).map(([id]) => id);
    expect(stale).toEqual([]);
  });

  test('chaque Instant a son film sans donnée, ou la cause de son absence', () => {
    const untold = items.filter(([id]) => shelfEntry(films.films, id) === undefined && shelfEntry(films.sans, id) === undefined).map(([id]) => id);
    expect(untold).toEqual([]);
  });

  test('chaque film a été tourné sur le dessin sans donnée d’aujourd’hui, et il est intact', () => {
    const wrong = items.flatMap(([id, item]) => {
      const entry = shelfEntry(films.films, id);
      if (entry === undefined) return [];
      const [pack, ...name] = id.split('.');
      const file = join(CATALOGUE, INSTANT_FILMS.dir, pack as string, `${name.join('.')}.lottie`);
      if (!existsSync(file)) return [`${id} : fichier absent`];
      const packed = new Uint8Array(readFileSync(file));
      if (entry[0] !== filmSourceHash(blankSvg(svgOf(id), item))) return [`${id} : dessin changé, film à retourner`];
      if (entry[2] !== filmDigest(packed)) return [`${id} : film altéré`];
      const [refusal] = judgeOpenedFilm(openPackedFilm(packed), packed.length);
      return refusal === undefined ? [] : [`${id} : ${refusal.reason}`];
    });
    expect(wrong).toEqual([]);
  });

  test('aucun film orphelin', () => {
    const indexed = new Set(items.map(([id]) => id.replace('.', '/')));
    const root = join(CATALOGUE, INSTANT_FILMS.dir);
    const orphans = readdirSync(root).flatMap((pack) =>
      readdirSync(join(root, pack))
        .filter((file) => file.endsWith('.lottie'))
        .map((file) => `${pack}/${file.slice(0, -'.lottie'.length)}`)
        .filter((key) => !indexed.has(key)),
    );
    expect(orphans).toEqual([]);
  });
});
