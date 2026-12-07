/**
 * @jest-environment node
 *
 * L'IMAGE D'APERÇU MONTRE L'AUTEUR, PAS LA DATE (#22628, décision porteur du 2026-12-06).
 *
 * La zone auteur de l'image composée porte l'AVATAR réel de l'auteur (découpé en rond,
 * lu par le chargeur du stockage, jamais à une adresse), sa DÉCORATION d'avatar quand il
 * en porte une, la PASTILLE de son humeur quand elle est posée, et son NOM. Sans avatar,
 * les initiales. Aucun compteur, aucune date, et aucun bouton d'action.
 *
 * Les témoins décodent le PNG produit (pixels bruts) : jamais une chaîne qu'on croirait.
 */

import { describe, it, expect, jest } from '@jest/globals';
import sharp from 'sharp';
import { parseAvatarRingDesign, type AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';
import { composeOgImage, type OgImageLoader } from '../../../../../services/linkUnfurl/ogImage/compose';
import { OG_FRAMES, ogAuthorGeometry, ogBodyMaxHeight, ogTextRuns, type OgCard, type OgTextRole } from '../../../../../services/linkUnfurl/ogImage/faces';

jest.setTimeout(30_000);

const SEED = '66f0c0ffee0000000000c0de';
const AVATAR_KEY = '2026/10/66f0c0ffee0000000000aaaa/avatar.jpg';

const FILET = parseAvatarRingDesign({ key: 'filet', stroke: { style: 'solid', width: 0.06, colors: ['#F59E0B'] } }) as AvatarRingDesign;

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

describe('L’auteur se voit d’abord : « il faut SURTOUT montrer son avatar » (porteur)', () => {
  it.each(['wide', 'square'] as const)('%s : un avatar d’environ 120 px, une pastille à 40 % de son diamètre, une décoration à l’échelle', (format) => {
    const g = ogAuthorGeometry(OG_FRAMES[format]);
    expect(g.disc).toBeGreaterThanOrEqual(115);
    expect(g.disc).toBeLessThanOrEqual(125);
    expect(g.mood / g.disc).toBeCloseTo(0.4, 1);
    expect(g.ringBox).toBe(Math.round((g.disc * 50) / 42));
    expect(g.nameSize).toBeGreaterThanOrEqual(42);
    expect(g.ringLeft).toBeGreaterThanOrEqual(0);
    expect(g.ringTop).toBeGreaterThanOrEqual(0);
  });

  it.each(['wide', 'square'] as const)('%s : la zone auteur ne déborde pas sur le texte central', (format) => {
    const frame = OG_FRAMES[format];
    const g = ogAuthorGeometry(frame);
    const bodyTop = frame.height / 2 - ogBodyMaxHeight(frame) / 2;
    expect(bodyTop).toBeGreaterThan(g.bottom);
    expect(g.bottom).toBeGreaterThanOrEqual(g.ringTop + g.ringBox);
    expect(g.bottom).toBeGreaterThanOrEqual(g.moodCenterY + g.mood / 2);
  });

  it('le nom, grand et gras, est centré sur l’avatar', async () => {
    const g = ogAuthorGeometry(OG_FRAMES.wide);
    const png = await composeOgImage({ card: carte({ authorName: 'WWWWWWWW' }), format: 'wide', loadImage: async () => null });
    const vide = await composeOgImage({ card: carte({ authorName: '.' }), format: 'wide', loadImage: async () => null });
    const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const ref = await sharp(vide).removeAlpha().raw().toBuffer();
    const rows = Array.from({ length: info.height }, (_, y) => y).filter((y) =>
      Array.from({ length: 400 }, (_, i) => g.nameLeft + i).some((x) => {
        const o = (y * info.width + x) * 3;
        return Math.abs(data[o] - ref[o]) + Math.abs(data[o + 1] - ref[o + 1]) + Math.abs(data[o + 2] - ref[o + 2]) > 60;
      })
    );
    const hauteur = rows[rows.length - 1] - rows[0];
    expect(hauteur).toBeGreaterThanOrEqual(28);
    expect(Math.abs((rows[0] + rows[rows.length - 1]) / 2 - (g.discTop + g.disc / 2))).toBeLessThanOrEqual(6);
  });
});

describe('L’avatar réel de l’auteur', () => {
  it.each(['wide', 'square'] as const)('%s : se lit par sa CLÉ au chargeur du stockage et se peint au centre de la pastille', async (format) => {
    const loader = jest.fn<OgImageLoader>(async (ref) => (ref.key === AVATAR_KEY ? uni('#10B981') : null));
    const card = carte({ authorAvatar: { key: AVATAR_KEY, width: null, height: null } });
    const png = await composeOgImage({ card, format, loadImage: loader });
    expect(loader).toHaveBeenCalledWith({ key: AVATAR_KEY, width: null, height: null });
    const g = ogAuthorGeometry(OG_FRAMES[format]);
    proche(await pixel(png, g.discLeft + g.disc / 2, g.discTop + g.disc / 2), hex('#10B981'), 14);
  });

  it('est découpé en ROND : le coin de son carré n’est pas l’avatar', async () => {
    const card = carte({ authorAvatar: { key: AVATAR_KEY, width: null, height: null } });
    const png = await composeOgImage({ card, format: 'wide', loadImage: async () => uni('#10B981') });
    const g = ogAuthorGeometry(OG_FRAMES.wide);
    loin(await pixel(png, g.discLeft + 1, g.discTop + 1), hex('#10B981'), 40);
  });

  it('sans avatar, ou un avatar que le stockage ne rend pas : les initiales, la même image', async () => {
    const sans = await composeOgImage({ card: carte(), format: 'wide', loadImage: async () => null });
    const muet = await composeOgImage({
      card: carte({ authorAvatar: { key: AVATAR_KEY, width: null, height: null } }),
      format: 'wide',
      loadImage: async () => null
    });
    const illisible = await composeOgImage({
      card: carte({ authorAvatar: { key: AVATAR_KEY, width: null, height: null } }),
      format: 'wide',
      loadImage: async () => Buffer.from('pas une image')
    });
    expect(sans.equals(muet)).toBe(true);
    expect(sans.equals(illisible)).toBe(true);
  });
});

describe('La décoration d’avatar', () => {
  it('se dessine AUTOUR de l’avatar, à la couleur de son trait', async () => {
    const g = ogAuthorGeometry(OG_FRAMES.wide);
    const avec = await composeOgImage({ card: carte({ authorRing: FILET }), format: 'wide', loadImage: async () => null });
    const traitRayon = (g.ringBox / 2) * (1 - 0.06);
    const x = g.discLeft + g.disc / 2;
    const y = g.discTop + g.disc / 2 - traitRayon;
    proche(await pixel(avec, x, y), hex('#F59E0B'), 30);
    const sans = await composeOgImage({ card: carte(), format: 'wide', loadImage: async () => null });
    loin(await pixel(sans, x, y), hex('#F59E0B'), 30);
  });
});

describe('La pastille d’humeur', () => {
  it('se pose en bas à droite de l’avatar quand l’humeur est posée', async () => {
    const g = ogAuthorGeometry(OG_FRAMES.wide);
    const avec = await composeOgImage({ card: carte({ authorMood: '😴' }), format: 'wide', loadImage: async () => null });
    const sans = await composeOgImage({ card: carte(), format: 'wide', loadImage: async () => null });
    expect(avec.equals(sans)).toBe(false);
    expect(g.moodCenterX).toBeGreaterThan(g.discLeft + g.disc / 2);
    expect(g.moodCenterY).toBeGreaterThan(g.discTop + g.disc / 2);
    const bord = await pixel(avec, g.moodCenterX, g.moodCenterY - g.mood / 2 + 2);
    proche(bord, [255, 255, 255], 30);
  });

  it('s’écrit dans la liste fermée des textes, sous son propre rôle', () => {
    expect(ogTextRuns(carte({ authorMood: '😴' })).filter((run) => run.role === 'mood')).toEqual([{ role: 'mood', text: '😴' }]);
    expect(ogTextRuns(carte()).map((run) => run.role)).not.toContain('mood');
  });
});

describe('Ni compteur, ni date, ni bouton d’action', () => {
  const ROLES: readonly OgTextRole[] = ['initials', 'author', 'mood', 'kind', 'mark', 'body', 'duration', 'position'];

  it('les seuls rôles écrits sont ceux de la liste fermée', () => {
    const cartes: readonly OgCard[] = [
      carte({ authorMood: '🎉' }),
      carte({ face: { kind: 'video', poster: null, durationMs: 42_000 } }),
      carte({ face: { kind: 'audio', durationMs: 12_000 } }),
      carte({ face: { kind: 'image', image: { key: 'a.webp', width: 1200, height: 630 }, count: 3 } })
    ];
    cartes.flatMap(ogTextRuns).forEach((run) => expect(ROLES).toContain(run.role));
  });

  it('aucun texte écrit ne porte une date, un compteur ou un libellé d’action', () => {
    const texts = [
      carte({ authorMood: '🎉' }),
      carte({ face: { kind: 'video', poster: null, durationMs: 42_000 } }),
      carte({ face: { kind: 'image', image: { key: 'a.webp', width: 1200, height: 630 }, count: 3 } })
    ]
      .flatMap(ogTextRuns)
      .filter((run) => run.role !== 'body' && run.role !== 'duration' && run.role !== 'position')
      .map((run) => run.text)
      .join(' | ');
    expect(texts).not.toMatch(/\d{4}-\d{2}-\d{2}|\b20\d{2}\b|il y a|ago|vues?|views?|j’aime|likes?|partages?|shares?|favoris|bookmarks?|❤|♥|👁/i);
  });

  it('la carte n’a aucun champ pour un compteur ni pour une date', () => {
    expect(Object.keys(carte()).sort()).toEqual(['authorAvatar', 'authorMood', 'authorName', 'authorRing', 'face', 'kindLabel', 'seedId']);
  });
});
