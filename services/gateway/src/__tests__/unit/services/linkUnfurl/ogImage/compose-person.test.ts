/**
 * @jest-environment node
 *
 * L'IMAGE COMPOSÉE D'UNE PERSONNE (#19396) — un vrai PNG 1200 × 630, rendu par `sharp`.
 * Les témoins décodent ce qui sort, et lisent ce que la composition a DEMANDÉ au stockage.
 */

import { describe, it, expect, jest } from '@jest/globals';
import sharp from 'sharp';
import { composePersonOgImage, personLanguagesLine } from '../../../../../services/linkUnfurl/ogImage/composePerson';
import type { OgImageLoader } from '../../../../../services/linkUnfurl/ogImage/compose';
import type { PersonOgCard } from '../../../../../services/linkUnfurl/person';

jest.setTimeout(30_000);

const carte = (o: Partial<PersonOgCard> = {}): PersonOgCard => ({
  userId: '66f0c0ffee0000000000aaaa',
  name: 'Amani Diallo',
  username: 'amani',
  bio: 'Je traduis des poèmes wolof.',
  city: 'Dakar',
  accent: '#FF6B6B',
  avatar: null,
  address: 'meeshy.me/@amani',
  profileUrl: 'https://meeshy.me/u/amani',
  languages: ['fr', 'wo', 'en'],
  theme: 'light',
  ...o
});

const sansImage: OgImageLoader = async () => null;

const pixel = async (png: Buffer, x: number, y: number): Promise<readonly number[]> => {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return [data[offset], data[offset + 1], data[offset + 2]];
};

const clarte = (rgb: readonly number[]): number => (rgb[0] + rgb[1] + rgb[2]) / 3;

describe('L’image d’une personne', () => {
  it('sort en PNG 1200 × 630, avec ou sans avatar', async () => {
    const photo = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#336699' } }).jpeg().toBuffer();
    const avecAvatar = await composePersonOgImage({ card: carte({ avatar: { key: '2026/10/a/avatar.jpg', width: 400, height: 300 } }), loadImage: async () => photo });
    const sansAvatar = await composePersonOgImage({ card: carte(), loadImage: sansImage });
    for (const png of [avecAvatar, sansAvatar]) expect(await sharp(png).metadata()).toMatchObject({ format: 'png', width: 1200, height: 630 });
  });

  it('la variante sombre est plus sombre que la claire', async () => {
    const claire = await composePersonOgImage({ card: carte({ theme: 'light' }), loadImage: sansImage });
    const sombre = await composePersonOgImage({ card: carte({ theme: 'dark' }), loadImage: sansImage });
    expect(clarte(await pixel(sombre, 20, 600))).toBeLessThan(clarte(await pixel(claire, 20, 600)) - 60);
  });

  it('les orbes portent la couleur d’accent de la personne', async () => {
    const corail = await composePersonOgImage({ card: carte({ accent: '#FF6B6B' }), loadImage: sansImage });
    const bleu = await composePersonOgImage({ card: carte({ accent: '#3498DB' }), loadImage: sansImage });
    const [r1, , b1] = await pixel(corail, 1100, 60);
    const [r2, , b2] = await pixel(bleu, 1100, 60);
    expect(r1 - b1).toBeGreaterThan(r2 - b2);
  });

  it('ne demande au stockage que l’avatar désigné par sa clé', async () => {
    const loader = jest.fn<OgImageLoader>(async () => null);
    await composePersonOgImage({ card: carte({ avatar: { key: '2026/10/a/avatar.jpg', width: null, height: null } }), loadImage: loader });
    expect(loader.mock.calls.map(([ref]) => ref.key)).toEqual(['2026/10/a/avatar.jpg']);
  });

  it('un avatar illisible laisse les initiales : la composition n’échoue jamais pour un média', async () => {
    const png = await composePersonOgImage({ card: carte({ avatar: { key: '2026/10/a/x.jpg', width: null, height: null } }), loadImage: async () => Buffer.from('pas une image') });
    expect(await sharp(png).metadata()).toMatchObject({ width: 1200, height: 630 });
  });

  it('une bio très longue, un nom très long et un alphabet non latin composent encore', async () => {
    const png = await composePersonOgImage({
      card: carte({ name: 'Ñandú Ibrahim al-Qahtani de la Vega y Montenegro-Smith', bio: 'مرحبا '.repeat(60), city: 'تونس' }),
      loadImage: sansImage
    });
    expect(await sharp(png).metadata()).toMatchObject({ width: 1200, height: 630 });
  });

  it('ses langues se lisent chacune dans sa propre langue, de la planche « Langues »', () => {
    expect(personLanguagesLine(['fr', 'wo', 'en'])).toBe('Français · Wolof · English');
    expect(personLanguagesLine(['ar'])).toBe('العربية');
    expect(personLanguagesLine(['qq'])).toBe('QQ');
    expect(personLanguagesLine([])).toBeNull();
  });

  it('sans langue déclarée, l’image compose encore', async () => {
    const png = await composePersonOgImage({ card: carte({ languages: [] }), loadImage: sansImage });
    expect(await sharp(png).metadata()).toMatchObject({ width: 1200, height: 630 });
  });
});
