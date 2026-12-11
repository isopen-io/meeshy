import { createHash } from 'node:crypto';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { unnamedStickerFilm } from '../utils/sticker-film-format';
import {
  STICKER_ASSET_FILM_ID,
  STICKER_FILM_PACKAGE_GENERATOR,
  keptStickerFilmJson,
  packPublishedStickerFilm,
  packStickerFilm,
} from '../utils/sticker-film-package';

type Json = Readonly<Record<string, unknown>>;

const fixed = (k: number | readonly number[]): Json => ({ a: 0, k });
const still: Json = { ty: 'tr', a: fixed([0, 0]), p: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100), sk: fixed(0), sa: fixed(0) };
const disc: Json = { ty: 'gr', it: [{ ty: 'el', p: fixed([256, 256]), s: fixed([180, 180]) }, { ty: 'fl', c: fixed([1, 0.4, 0.2, 1]), o: fixed(100), r: 1 }, still] };
const dashed: Json = {
  ty: 'gr',
  it: [
    { ty: 'el', p: fixed([256, 256]), s: fixed([300, 300]) },
    { ty: 'st', c: fixed([0, 0, 0, 1]), o: fixed(100), w: fixed(8), lc: 2, lj: 2, ml: 4, d: [{ ty: 'dash', n: 'd', nm: 'dash', v: fixed(12) }, { ty: 'dash', n: 'g', nm: 'gap', v: fixed(6) }] },
    still,
  ],
};
const transform: Json = { o: fixed(100), r: fixed(0), p: fixed([0, 0, 0]), a: fixed([0, 0, 0]), s: fixed([100, 100, 100]) };
const layer = (over: Json = {}): Json => ({ ddd: 0, ind: 1, ty: 4, nm: 'art', sr: 1, ip: 0, op: 60, st: 0, bm: 0, ks: transform, shapes: [disc, dashed], ...over });
/** Les six réglages de l'ombre de la découpe, nommés à la demande : ceux de l'exporteur, ou ceux d'un tiers. */
const shadow = (names: readonly string[]): Json => ({
  ty: 25,
  nm: 'Drop Shadow',
  np: 8,
  ix: 1,
  en: 1,
  ef: [
    { ty: 2, nm: names[0], ix: 1, v: fixed([0.11, 0.098, 0.255, 1]) },
    { ty: 0, nm: names[1], ix: 2, v: fixed(71.4) },
    { ty: 0, nm: names[2], ix: 3, v: fixed(180) },
    { ty: 0, nm: names[3], ix: 4, v: fixed(5.04) },
    { ty: 0, nm: names[4], ix: 5, v: fixed(20.17) },
    { ty: 7, nm: names[5], ix: 6, v: fixed(0) },
  ],
});
/** Les noms d'After Effects des six réglages, à leur rang : ceux que lottie-ios et lottie-android cherchent (#23238). */
const SHADOW_CONTROL_NAMES: readonly string[] = ['Shadow Color', 'Opacity', 'Direction', 'Distance', 'Softness', 'Shadow Only'];
const film = (o: { readonly nm?: string; readonly art?: string; readonly cut?: string; readonly controls?: readonly string[] } = {}): Json => ({
  v: '5.12.0',
  fr: 30,
  ip: 0,
  op: 60,
  w: 512,
  h: 512,
  nm: o.nm ?? 'cat.moqueurs.a-la-poubelle',
  ddd: 0,
  assets: [],
  layers: [layer({ nm: o.art ?? 'art' }), layer({ ind: 2, nm: o.cut ?? 'cut', shapes: [disc], ef: [shadow(o.controls ?? SHADOW_CONTROL_NAMES)] })],
});

const entriesOf = (bytes: Uint8Array): Readonly<Record<string, Uint8Array>> => unzipSync(bytes);
const textOf = (bytes: Uint8Array, name: string): string => strFromU8(entriesOf(bytes)[name] ?? new Uint8Array());
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));
/** La date (octets 12 et 13) et l'heure (octets 10 et 11) de l'en-tête local de la première entrée. */
const stampOf = (bytes: Uint8Array): readonly [number, number] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [view.getUint16(12, true), view.getUint16(10, true)];
};

describe("packStickerFilm — le seul écrivain d'un paquet .lottie de film de sticker (#23144, #23143)", () => {
  const json = JSON.stringify(film());

  it("porte le manifeste puis le film, sous animations/<id>.json, et rien d'autre", () => {
    const bytes = packStickerFilm({ id: 'chats.dodo', json });
    expect(Object.keys(entriesOf(bytes))).toEqual(['manifest.json', 'animations/chats.dodo.json']);
    expect(JSON.parse(textOf(bytes, 'manifest.json'))).toEqual({ version: '1', generator: STICKER_FILM_PACKAGE_GENERATOR, animations: [{ id: 'chats.dodo' }] });
    expect(textOf(bytes, 'animations/chats.dodo.json')).toBe(json);
  });

  it('écrit les mêmes octets pour le même film', () => {
    expect(same(packStickerFilm({ id: 'chats.dodo', json }), packStickerFilm({ id: 'chats.dodo', json }))).toBe(true);
  });

  it('réduit le poids d’un film répétitif', () => {
    const heavy = JSON.stringify({ ...film(), layers: Array.from({ length: 400 }, (_, ind) => layer({ ind })) });
    expect(packStickerFilm({ id: 'chats.dodo', json: heavy }).length).toBeLessThan(heavy.length / 10);
  });

  it('date chaque entrée du 1er janvier 1980 à minuit, quel que soit le fuseau du poste : à l’ouest comme à l’est de Greenwich, mêmes octets', () => {
    const zone = process.env['TZ'];
    const packedIn = (tz: string): Uint8Array => {
      process.env['TZ'] = tz;
      return packStickerFilm({ id: 'chats.dodo', json });
    };
    try {
      const [utc, west, east] = ['UTC', 'America/Los_Angeles', 'Asia/Tokyo'].map(packedIn) as [Uint8Array, Uint8Array, Uint8Array];
      expect(same(west, utc)).toBe(true);
      expect(same(east, utc)).toBe(true);
      expect(stampOf(utc)).toEqual([0x0021, 0x0000]);
    } finally {
      if (zone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = zone;
    }
  });

  it('écrit, pour ce film, exactement ces octets : le magasin adressé par contenu en dépend, sous Node comme sous Bun', () => {
    const bytes = packStickerFilm({ id: STICKER_ASSET_FILM_ID, json: '{"v":"5.12.0","fr":30,"ip":0,"op":60,"w":512,"h":512,"nm":"sticker","ddd":0,"assets":[],"layers":[]}' });
    expect({ bytes: bytes.length, sha256: sha256(bytes) }).toEqual(PINNED_PACKAGE);
  });

  it.each(['../evil', 'a/b', 'A', '', '.cache', 'x'.repeat(97)])('refuse l’identifiant « %s », qui ne peut pas nommer un fichier du paquet', (id) => {
    expect(() => packStickerFilm({ id, json })).toThrow(/identifiant/);
  });
});

describe("keptStickerFilmJson — le JSON qu'un paquet garde : la forme gardée du film, écrite sans espace", () => {
  it("est la forme gardée de la loi du format, nommée par l'identifiant donné", () => {
    expect(keptStickerFilmJson(film(), 'chats.dodo')).toBe(JSON.stringify(unnamedStickerFilm(film(), 'chats.dodo')));
    expect(JSON.parse(keptStickerFilmJson(film(), 'chats.dodo'))).toMatchObject({ nm: 'chats.dodo', w: 512, op: 60 });
  });
});

describe("packPublishedStickerFilm — l'actif d'un film publié, celui que la passerelle écrit pour Meeshy comme pour un tiers (#23144)", () => {
  const namesOf = (bytes: Uint8Array): readonly string[] =>
    [...textOf(bytes, `animations/${STICKER_ASSET_FILM_ID}.json`).matchAll(/"nm":"([^"]*)"/g)].map((match) => match[1] ?? '');

  it('nomme le film « sticker », dans le paquet comme dans son JSON : un actif ne nomme personne', () => {
    const bytes = packPublishedStickerFilm(film());
    expect(Object.keys(entriesOf(bytes))).toEqual(['manifest.json', `animations/${STICKER_ASSET_FILM_ID}.json`]);
    expect(JSON.parse(textOf(bytes, `animations/${STICKER_ASSET_FILM_ID}.json`))).toMatchObject({ nm: STICKER_ASSET_FILM_ID, w: 512, h: 512 });
  });

  it("ne garde aucun nom libre : seuls les six réglages de l'ombre en portent un, le nom canonique de leur rang", () => {
    const emptied = ['art', 'dash', 'gap', 'cut', 'Drop Shadow'].map(() => '');
    expect(namesOf(packPublishedStickerFilm(film()))).toEqual([STICKER_ASSET_FILM_ID, ...emptied, ...SHADOW_CONTROL_NAMES]);
  });

  it('le même dessin, nommé autrement par son auteur, donne le même actif', () => {
    const official = packPublishedStickerFilm(film());
    const renamed = packPublishedStickerFilm(film({ nm: 'autre', art: 'calque', cut: 'découpe', controls: ['Couleur', 'Opacité', '', 'Softness', 'Distance', 'x'.repeat(80)] }));
    expect(same(renamed, official)).toBe(true);
  });

  it('réempaqueter le film d’un actif publié redonne ses octets : la forme publiée est un point fixe', () => {
    const bytes = packPublishedStickerFilm(film());
    const kept: unknown = JSON.parse(textOf(bytes, `animations/${STICKER_ASSET_FILM_ID}.json`));
    expect(same(packPublishedStickerFilm(kept), bytes)).toBe(true);
  });

  it("refuse ce qui n'est pas un film : un objet JSON", () => {
    expect(() => packPublishedStickerFilm([])).toThrow(/film/);
    expect(() => packPublishedStickerFilm(null)).toThrow(/film/);
    expect(() => packPublishedStickerFilm('{}')).toThrow(/film/);
  });
});

/**
 * Mesuré le 2026-12-11 par un script à part (fflate 0.8.3 appelé directement), sous Node 22 et sous Bun 1.3.14, à Paris, à
 * Los Angeles et à Tokyo : quatre fois ces octets. Un autre fflate qui compresse autrement, ou un paquet écrit autrement, le
 * fait rougir — et chaque actif du magasin des packs changerait d'adresse avec lui.
 */
const PINNED_PACKAGE = { bytes: 403, sha256: '3cd06551740eef11a2f5d49dee4057764f0c2369a14751434dca6659f5114e9a' };
