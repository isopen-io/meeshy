/**
 * @jest-environment node
 *
 * LA PASSERELLE COMPOSE L'IMAGE D'APERÇU D'UNE PUBLICATION (#21169) — un vrai
 * PNG, rendu par `sharp` avec les polices embarquées (`assets/og-fonts/`), pour
 * chacune des quatre faces et dans les deux formats. Les témoins décodent ce qui
 * sort (`sharp().metadata()`, pixels bruts) : jamais une chaîne qu'on croirait.
 */

import { describe, it, expect, jest } from '@jest/globals';
import sharp from 'sharp';
import { publicationVisualSeed } from '@meeshy/shared/utils/publication-visual-seed';
import { PUBLICATION_VISUAL_PALETTE_COLORS } from '@meeshy/shared/utils/publication-visual-palettes';
import { composeOgImage, type OgImageLoader } from '../../../../../services/linkUnfurl/ogImage/compose';
import type { OgCard, OgFace } from '../../../../../services/linkUnfurl/ogImage/faces';

jest.setTimeout(30_000);

const TEXT_ID = '66f0c0ffee0000000000c0de';

const carte = (face: OgFace, seedId = TEXT_ID): OgCard => ({
  seedId,
  authorName: 'Amani Diallo',
  authorAvatar: null,
  authorMood: null,
  authorRing: null,
  kindLabel: 'Publication',
  face
});

const sansImage: OgImageLoader = async () => null;

const photo = async (width: number, height: number, color: string): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: color } }).jpeg().toBuffer();

const pixel = async (png: Buffer, x: number, y: number): Promise<readonly number[]> => {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return [data[offset], data[offset + 1], data[offset + 2]];
};

const hex = (value: string): readonly number[] => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));

const proche = (actual: readonly number[], expected: readonly number[], tolerance: number) =>
  actual.forEach((channel, i) => expect(Math.abs(channel - expected[i])).toBeLessThanOrEqual(tolerance));

describe('Chaque face sort en PNG, aux deux formats', () => {
  const faces: ReadonlyArray<[string, OgFace]> = [
    ['texte', { kind: 'text', text: 'On ne traduit pas une langue, on traduit un monde.' }],
    ['son', { kind: 'audio', durationMs: 72_000 }],
    ['vidéo', { kind: 'video', poster: { key: '2026/11/a/poster.jpg', width: 1080, height: 1920 }, durationMs: 42_000 }],
    ['image', { kind: 'image', image: { key: '2026/11/a/plage.webp', width: 1600, height: 840 }, count: 3 }]
  ];

  it.each(faces)('%s : 1200 × 630 et 1200 × 1200', async (_, face) => {
    const loader: OgImageLoader = async () => photo(1600, 900, '#336699');
    const wide = await composeOgImage({ card: carte(face), format: 'wide', loadImage: loader });
    const square = await composeOgImage({ card: carte(face), format: 'square', loadImage: loader });
    expect(await sharp(wide).metadata()).toMatchObject({ format: 'png', width: 1200, height: 630 });
    expect(await sharp(square).metadata()).toMatchObject({ format: 'png', width: 1200, height: 1200 });
  });
});

describe('Le texte se peint sur le fond de SA graine', () => {
  it('le coin bas-gauche porte le dégradé de la palette tirée de l’identifiant', async () => {
    const palette = PUBLICATION_VISUAL_PALETTE_COLORS[publicationVisualSeed({ id: TEXT_ID }).paletteIndex];
    const png = await composeOgImage({ card: carte({ kind: 'text', text: 'Bonjour' }), format: 'square', loadImage: sansImage });
    const [, first] = palette.background[0];
    const left = await pixel(png, 2, 600);
    proche(left, hex(first), 90);
  });

  it('est stable : la même publication rend les mêmes octets', async () => {
    const card = carte({ kind: 'text', text: 'Journée parfaite.' });
    const a = await composeOgImage({ card, format: 'wide', loadImage: sansImage });
    const b = await composeOgImage({ card, format: 'wide', loadImage: sansImage });
    expect(a.equals(b)).toBe(true);
  });

  it('écrit réellement le texte : un corps change l’image', async () => {
    const vide = await composeOgImage({ card: carte({ kind: 'text', text: null }), format: 'wide', loadImage: sansImage });
    const ecrit = await composeOgImage({ card: carte({ kind: 'text', text: 'Bonjour à toutes et à tous' }), format: 'wide', loadImage: sansImage });
    expect(vide.equals(ecrit)).toBe(false);
  });

  it('un texte très long tient dans le cadre', async () => {
    const png = await composeOgImage({ card: carte({ kind: 'text', text: 'mot '.repeat(60).trim() }), format: 'wide', loadImage: sansImage });
    expect(await sharp(png).metadata()).toMatchObject({ width: 1200, height: 630 });
  });
});

describe('Une image du stockage, et seulement elle', () => {
  it('demande la clé de la face au chargeur, et peint l’image au centre du cadre', async () => {
    const loader = jest.fn<OgImageLoader>(async () => photo(1200, 630, '#10B981'));
    const png = await composeOgImage({
      card: carte({ kind: 'image', image: { key: '2026/11/a/plage.webp', width: 1200, height: 630 }, count: 1 }),
      format: 'wide',
      loadImage: loader
    });
    expect(loader).toHaveBeenCalledWith({ key: '2026/11/a/plage.webp', width: 1200, height: 630 });
    proche(await pixel(png, 600, 315), hex('#10B981'), 12);
  });

  it('une image dont le format s’écarte du cadre se pose entière : ses bords latéraux sont son flou', async () => {
    const portrait = await sharp({ create: { width: 600, height: 1200, channels: 3, background: '#E11D48' } }).jpeg().toBuffer();
    const png = await composeOgImage({
      card: carte({ kind: 'image', image: { key: 'p.webp', width: 600, height: 1200 }, count: 1 }),
      format: 'wide',
      loadImage: async () => portrait
    });
    const centre = await pixel(png, 600, 315);
    const bord = await pixel(png, 30, 315);
    proche(centre, hex('#E11D48'), 12);
    expect(bord[0]).toBeLessThan(centre[0]);
  });

  it('un chargeur qui ne rend rien, ou qui tombe, laisse le fond de la graine — jamais une erreur', async () => {
    const card = carte({ kind: 'video', poster: { key: 'v.jpg', width: 1080, height: 1920 }, durationMs: 42_000 });
    const rien = await composeOgImage({ card, format: 'wide', loadImage: sansImage });
    const tombe = await composeOgImage({ card, format: 'wide', loadImage: async () => { throw new Error('seau muet'); } });
    const illisible = await composeOgImage({ card, format: 'wide', loadImage: async () => Buffer.from('pas une image') });
    expect(rien.equals(tombe)).toBe(true);
    expect(rien.equals(illisible)).toBe(true);
  });

  it('un texte et un son ne chargent rien', async () => {
    const loader = jest.fn<OgImageLoader>(async () => null);
    await composeOgImage({ card: carte({ kind: 'text', text: 'x' }), format: 'wide', loadImage: loader });
    await composeOgImage({ card: carte({ kind: 'audio', durationMs: 5_000 }), format: 'wide', loadImage: loader });
    expect(loader).not.toHaveBeenCalled();
  });
});
