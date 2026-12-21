/**
 * @jest-environment node
 *
 * L'IMAGE D'APERÇU DESSINE LE CADRE ILLUSTRÉ DE L'AUTEUR (#22637).
 *
 * #22628 posait l'anneau fixe d'un contour ; un cadre illustré (`decor.back` derrière
 * l'avatar, `decor.front` au-dessus) ou une couche animée (`lottie`) se dessinent
 * désormais à leur PREMIÈRE image, lue au magasin des packs par leur référence
 * vérifiée. Comme sur les clients, l'anneau fixe ne se dessine plus SOUS un film qui
 * s'affiche, et le reste l'image de repli : un film que le magasin ne rend pas, ou qui
 * ne se lit pas, laisse l'anneau, à l'octet près.
 *
 * Les témoins décodent le PNG produit (pixels bruts).
 */

import { describe, it, expect, jest } from '@jest/globals';
import sharp from 'sharp';
import { parseAvatarRingDesign, type AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';
import type { PackAssetRef } from '@meeshy/shared/types/content-pack';
import { composeOgImage, type OgPackAssetLoader } from '../../../../../services/linkUnfurl/ogImage/compose';
import { OG_FRAMES, ogAuthorGeometry, ogRingDecorPlacement, type OgCard } from '../../../../../services/linkUnfurl/ogImage/faces';
import { ogAuthorRingOf } from '../../../../../services/linkUnfurl/ogImage/authorRing';
import { OG_IMAGE_RECIPE } from '../../../../../services/linkUnfurl/ogImage/cache';

jest.setTimeout(30_000);

const SEED = '66f0c0ffee0000000000c0de';
const AVATAR_KEY = '2026/10/66f0c0ffee0000000000aaaa/avatar.jpg';
const FRONT: PackAssetRef = { src: 'aaaaaaaaaaaaaaaa.json', bytes: 10, sha256: 'a'.repeat(64) };
const BACK: PackAssetRef = { src: 'bbbbbbbbbbbbbbbb.json', bytes: 10, sha256: 'b'.repeat(64) };
const ANIM: PackAssetRef = { src: 'cccccccccccccccc.json', bytes: 10, sha256: 'c'.repeat(64) };

const contour = (extra: Record<string, unknown>): AvatarRingDesign =>
  parseAvatarRingDesign({ key: 'cadre', stroke: { style: 'solid', width: 0.06, colors: ['#F59E0B'] }, ...extra }) as AvatarRingDesign;

const fixe = (k: unknown) => ({ a: 0, k });
const TR = { ty: 'tr', p: fixe([0, 0]), a: fixe([0, 0]), s: fixe([100, 100]), r: fixe(0), o: fixe(100) };
const aplat = (rgb: readonly number[], x: number, y: number, w: number, h: number) => ({
  ty: 'gr',
  it: [
    { ty: 'sh', ks: fixe({ c: true, v: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] }) },
    { ty: 'fl', c: fixe([...rgb, 1]), o: fixe(100), r: 1 },
    TR
  ]
});
const film = (shapes: readonly unknown[]): Buffer =>
  Buffer.from(JSON.stringify({ v: '5.7.0', fr: 30, ip: 0, op: 60, w: 100, h: 100, layers: [{ ty: 4, ks: { o: fixe(100), r: fixe(0), p: fixe([0, 0, 0]), a: fixe([0, 0, 0]), s: fixe([100, 100, 100]) }, ip: 0, op: 60, shapes }] }));

/** Le bandeau ROUGE du haut du film de devant ; le fond VERT plein du film de derrière. */
const BANDEAU = film([aplat([1, 0, 0], 0, 0, 100, 20)]);
const FOND = film([aplat([0, 1, 0], 0, 0, 100, 100)]);

const magasin = (files: Readonly<Record<string, Buffer>>): OgPackAssetLoader => async (ref) => files[ref.src] ?? null;

const carte = (o: Partial<OgCard> = {}): OgCard => ({
  seedId: SEED,
  authorName: 'Amani Diallo',
  authorAvatar: null,
  authorMood: null,
  authorRing: null,
  kindLabel: 'Publication',
  face: { kind: 'text', text: 'Bonjour' },
  ...o
});

const uni = async (color: string): Promise<Buffer> => sharp({ create: { width: 400, height: 400, channels: 3, background: color } }).jpeg().toBuffer();

const pixel = async (png: Buffer, x: number, y: number): Promise<readonly number[]> => {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const offset = (Math.round(y) * info.width + Math.round(x)) * info.channels;
  return [data[offset], data[offset + 1], data[offset + 2]];
};

const hex = (value: string): readonly number[] => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
const proche = (actual: readonly number[], expected: readonly number[], tolerance: number) =>
  actual.forEach((channel, i) => expect(Math.abs(channel - expected[i])).toBeLessThanOrEqual(tolerance));
const loin = (actual: readonly number[], expected: readonly number[], tolerance: number) =>
  expect(actual.some((channel, i) => Math.abs(channel - expected[i]) > tolerance)).toBe(true);

const g = ogAuthorGeometry(OG_FRAMES.wide);
const cx = g.discLeft + g.disc / 2;
const cy = g.discTop + g.disc / 2;
/** Le bas du trait de l'anneau fixe : loin du bandeau du haut. */
const traitBas = cy + (g.ringBox / 2) * (1 - 0.06);

describe('La place du film : celle des clients, sans couvrir le nom ni sortir de l’image', () => {
  it.each(['wide', 'square'] as const)('%s : le film reste dans l’image, à gauche du nom, centré sur l’avatar', (format) => {
    const frame = OG_FRAMES[format];
    const geo = ogAuthorGeometry(frame);
    const place = ogRingDecorPlacement(frame, 1.4);
    expect(place.left).toBeGreaterThanOrEqual(0);
    expect(place.top).toBeGreaterThanOrEqual(0);
    expect(place.left + place.side).toBeLessThanOrEqual(geo.nameLeft);
    expect(place.left + place.side / 2).toBeCloseTo(geo.discLeft + geo.disc / 2, 0);
    expect(place.top + place.side / 2).toBeCloseTo(geo.discTop + geo.disc / 2, 0);
  });

  it('un film qui demande plus que la place libre réduit l’avatar avec lui', () => {
    expect(ogRingDecorPlacement(OG_FRAMES.wide, 1).scale).toBe(1);
    expect(ogRingDecorPlacement(OG_FRAMES.wide, 1.5).scale).toBeLessThan(1);
  });
});

describe('Le cadre illustré se dessine à sa première image', () => {
  it('le film de DEVANT se pose sur l’avatar, et l’anneau fixe ne se dessine plus sous lui', async () => {
    const ring = contour({ decor: { reach: 1.2, front: FRONT } });
    const place = ogRingDecorPlacement(OG_FRAMES.wide, 1.2);
    const loadPackAsset = jest.fn(magasin({ [FRONT.src]: BANDEAU }));
    const png = await composeOgImage({ card: carte({ authorRing: ring }), format: 'wide', loadImage: async () => null, loadPackAsset });
    expect(loadPackAsset).toHaveBeenCalledWith(FRONT);
    proche(await pixel(png, cx, place.top + place.side * 0.1), [255, 0, 0], 12);
    loin(await pixel(png, cx, traitBas), hex('#F59E0B'), 30);
  });

  it('le film de DERRIÈRE se pose sous l’avatar : le fond autour, l’avatar au centre', async () => {
    const ring = contour({ decor: { reach: 1.2, back: BACK } });
    const place = ogRingDecorPlacement(OG_FRAMES.wide, 1.2);
    const png = await composeOgImage({
      card: carte({ authorRing: ring, authorAvatar: { key: AVATAR_KEY, width: null, height: null } }),
      format: 'wide',
      loadImage: async () => uni('#2563EB'),
      loadPackAsset: magasin({ [BACK.src]: FOND })
    });
    proche(await pixel(png, cx, cy), hex('#2563EB'), 14);
    proche(await pixel(png, place.left + 3, place.top + 3), [0, 255, 0], 12);
  });

  it('un film qui demande plus de place réduit l’avatar : son bord d’origine n’est plus l’avatar', async () => {
    const ring = contour({ decor: { reach: 1.5, back: BACK } });
    const place = ogRingDecorPlacement(OG_FRAMES.wide, 1.5);
    const png = await composeOgImage({
      card: carte({ authorRing: ring, authorAvatar: { key: AVATAR_KEY, width: null, height: null } }),
      format: 'wide',
      loadImage: async () => uni('#2563EB'),
      loadPackAsset: magasin({ [BACK.src]: FOND })
    });
    const bordReduit = (g.disc / 2) * place.scale;
    proche(await pixel(png, cx, cy), hex('#2563EB'), 14);
    loin(await pixel(png, cx, cy - (bordReduit + (g.disc / 2 - bordReduit) / 2)), hex('#2563EB'), 40);
  });
});

describe('Un film qu’on ne peut pas lire laisse l’anneau fixe, à l’octet près', () => {
  const anneau = contour({});
  const illustre = contour({ decor: { reach: 1.2, front: FRONT, back: BACK } });

  it.each([
    ['le magasin ne le rend pas', magasin({})],
    ['le magasin tombe', (async () => { throw new Error('disque'); }) as OgPackAssetLoader],
    ['ce n’est pas du JSON', magasin({ [FRONT.src]: Buffer.from('pas du json'), [BACK.src]: Buffer.from('{') })],
    ['ce n’est pas un film de formes', magasin({ [FRONT.src]: Buffer.from(JSON.stringify({ w: 100, h: 100, layers: [{ ty: 2 }] })), [BACK.src]: Buffer.from('null') })]
  ])('%s', async (_, loadPackAsset) => {
    const repli = await composeOgImage({ card: carte({ authorRing: anneau }), format: 'wide', loadImage: async () => null, loadPackAsset: magasin({}) });
    const png = await composeOgImage({ card: carte({ authorRing: illustre }), format: 'wide', loadImage: async () => null, loadPackAsset });
    expect(png.equals(repli)).toBe(true);
    proche(await pixel(png, cx, traitBas), hex('#F59E0B'), 30);
  });

  it('un seul des deux films lisible suffit : l’anneau ne revient pas sous lui', async () => {
    const png = await composeOgImage({ card: carte({ authorRing: illustre }), format: 'wide', loadImage: async () => null, loadPackAsset: magasin({ [FRONT.src]: BANDEAU }) });
    loin(await pixel(png, cx, traitBas), hex('#F59E0B'), 30);
  });
});

describe('La couche animée d’un contour se dessine à sa première image, avec l’anneau', () => {
  it('le film se pose dans la boîte du contour, l’anneau fixe reste', async () => {
    const ring = contour({ lottie: ANIM });
    const png = await composeOgImage({ card: carte({ authorRing: ring }), format: 'wide', loadImage: async () => null, loadPackAsset: magasin({ [ANIM.src]: FOND }) });
    proche(await pixel(png, g.ringLeft + 2, g.ringTop + 2), [0, 255, 0], 12);
    proche(await pixel(png, cx, traitBas), hex('#F59E0B'), 30);
  });

  it('illisible, elle ne laisse que l’anneau', async () => {
    const ring = contour({ lottie: ANIM });
    const repli = await composeOgImage({ card: carte({ authorRing: contour({}) }), format: 'wide', loadImage: async () => null, loadPackAsset: magasin({}) });
    const png = await composeOgImage({ card: carte({ authorRing: ring }), format: 'wide', loadImage: async () => null, loadPackAsset: magasin({}) });
    expect(png.equals(repli)).toBe(true);
  });
});

describe('Les cadres du dépôt, lus au magasin réel des packs', () => {
  it.each(['cadres-illustres/masque-felin', 'cadres-illustres/ailes-ange', 'contours-animes/halo-or'])('%s : le chargeur par défaut lit ses films, et l’image n’est plus celle de l’anneau seul', async (stored) => {
    const ring = ogAuthorRingOf(stored);
    expect(ring).not.toBeNull();
    const card = carte({ authorRing: ring });
    const sansFilm = await composeOgImage({ card, format: 'wide', loadImage: async () => null, loadPackAsset: magasin({}) });
    const avecFilm = await composeOgImage({ card, format: 'wide', loadImage: async () => null });
    expect(avecFilm.equals(sansFilm)).toBe(false);
  });
});

describe('Les images déjà composées se renouvellent', () => {
  it('la recette monte : un auteur à cadre illustré n’est plus servi depuis l’image de l’anneau seul', () => {
    expect(OG_IMAGE_RECIPE).toBeGreaterThanOrEqual(3);
  });
});
