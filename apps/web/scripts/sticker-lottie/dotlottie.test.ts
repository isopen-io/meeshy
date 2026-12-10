import { describe, expect, test } from 'bun:test';
import { strFromU8, unzipSync } from 'fflate';

import { STICKER_ASSET_ANIMATION_ID, packDotLottie, packStickerAsset } from './dotlottie';

const animation = { v: '5.12.0', fr: 30, ip: 0, op: 60, w: 216, h: 216, layers: [] };

describe('packDotLottie — un fichier .lottie que lottie-ios ouvre', () => {
  test('le paquet porte le manifeste et l’animation sous animations/<id>.json', () => {
    const files = unzipSync(packDotLottie({ id: 'mee-coucou', animation }));
    const manifest = JSON.parse(strFromU8(files['manifest.json'] as Uint8Array));
    expect(manifest.animations).toEqual([{ id: 'mee-coucou' }]);
    expect(JSON.parse(strFromU8(files['animations/mee-coucou.json'] as Uint8Array))).toEqual(animation);
  });

  test('le paquet ne dépend pas du fuseau du poste : à l’ouest comme à l’est de Greenwich, mêmes octets, datés du 1er janvier 1980 à minuit', () => {
    const zone = process.env['TZ'];
    const packedIn = (tz: string): Uint8Array => {
      process.env['TZ'] = tz;
      return packDotLottie({ id: 'a', animation });
    };
    try {
      const [utc, west, east] = ['UTC', 'America/Los_Angeles', 'Asia/Tokyo'].map(packedIn);
      expect(Buffer.from(west as Uint8Array).equals(Buffer.from(utc as Uint8Array))).toBe(true);
      expect(Buffer.from(east as Uint8Array).equals(Buffer.from(utc as Uint8Array))).toBe(true);
      const header = new DataView((utc as Uint8Array).buffer, (utc as Uint8Array).byteOffset);
      expect([header.getUint16(10, true), header.getUint16(12, true)]).toEqual([0x0000, 0x0021]);
    } finally {
      if (zone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = zone;
    }
  });

  test('deux paquets du même contenu sont identiques octet pour octet : regénérer ne change aucun fichier', () => {
    const first = packDotLottie({ id: 'a', animation });
    const second = packDotLottie({ id: 'a', animation });
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
  });
});

describe('packStickerAsset — l’actif d’un sticker publié, adressé par son contenu (#23144)', () => {
  const film = {
    v: '5.12.0',
    fr: 30,
    ip: 0,
    op: 60,
    w: 512,
    h: 512,
    nm: 'moqueurs/ar.a-la-poubelle-givre',
    ddd: 0,
    assets: [],
    layers: [{ ddd: 0, ind: 1, ty: 4, nm: 'cut', sr: 1, ip: 0, op: 60, st: 0, bm: 0, ks: {}, shapes: [], ef: [{ ty: 25, nm: 'Drop Shadow', ef: [{ ty: 0, nm: 'Distance', ix: 4, v: { a: 0, k: 4.4 } }] }] }],
  };
  const entries = (bytes: Uint8Array): Readonly<Record<string, Uint8Array>> => unzipSync(bytes);
  const animationOf = (bytes: Uint8Array): Record<string, unknown> => JSON.parse(strFromU8(entries(bytes)[`animations/${STICKER_ASSET_ANIMATION_ID}.json`] as Uint8Array)) as Record<string, unknown>;

  test('le paquet porte deux entrées, le manifeste puis le film, sous un identifiant fixe que lottie-ios lit en premier', () => {
    const files = entries(packStickerAsset(film));
    expect(Object.keys(files)).toEqual(['manifest.json', `animations/${STICKER_ASSET_ANIMATION_ID}.json`]);
    expect(JSON.parse(strFromU8(files['manifest.json'] as Uint8Array))).toEqual({ version: '1', generator: 'meeshy/sticker-lottie', animations: [{ id: STICKER_ASSET_ANIMATION_ID }] });
  });

  test('un actif ne nomme personne : la composition perd son nom, et le même dessin sous deux noms donne les mêmes octets', () => {
    expect(animationOf(packStickerAsset(film))['nm']).toBe('');
    const other = packStickerAsset({ ...film, nm: 'cat.moqueurs.a-la-poubelle-givre' });
    expect(Buffer.from(other).equals(Buffer.from(packStickerAsset(film)))).toBe(true);
  });

  test('les noms des calques et des réglages d’effet restent : lottie-ios et lottie-android lisent l’ombre par le nom de ses réglages', () => {
    const kept = animationOf(packStickerAsset(film));
    expect(kept['layers']).toEqual(film.layers);
  });

  test('rejouer donne les mêmes octets, et la date de chaque entrée est fixe', () => {
    const first = packStickerAsset(film);
    expect(Buffer.from(packStickerAsset(JSON.parse(JSON.stringify(film)) as unknown)).equals(Buffer.from(first))).toBe(true);
    expect(new DataView(first.buffer, first.byteOffset).getUint16(12, true)).toBe(0x0021);
  });

  test('un film qui n’est pas un objet n’est pas un actif', () => {
    expect(() => packStickerAsset([])).toThrow();
    expect(() => packStickerAsset(null)).toThrow();
  });
});
