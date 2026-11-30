/**
 * @jest-environment node
 *
 * LA CARTE-IMAGE D'APERÇU S'HABILLE DES MODÈLES D'« IMAGER » (#21063).
 *
 * Un contenu sans visuel ne porte plus toujours le même fond indigo : sa carte
 * prend une palette et une typographie de la table partagée
 * (`@meeshy/shared/utils/card-templates`), élues par son identifiant — le même
 * contenu garde son habillage, deux contenus alternent.
 */

import { describe, it, expect } from '@jest/globals';
import { existsSync } from 'fs';
import { CARD_PALETTE_IDS, CARD_STORY_FONTS, CARD_TYPEFACE_IDS } from '@meeshy/shared/utils/card-templates';
import sharp from 'sharp';
import { cardFontDescription, cardFontFile, contentCardTemplate, renderContentCardImage } from '../../../../services/linkUnfurl/contentCardImage';

const idOf = (n: number): string => `66f0c0ffee${(n * 2654435761 % 0xffffffff).toString(16).padStart(8, '0')}${n.toString(16).padStart(6, '0')}`;
const IDS = Array.from({ length: 600 }, (_, n) => idOf(n));

describe('Le modèle d’une carte est élu par l’identifiant du contenu', () => {
  it('le même contenu garde toujours le même habillage', () => {
    expect(contentCardTemplate(IDS[7] as string)).toEqual(contentCardTemplate(IDS[7] as string));
  });

  it('toutes les palettes et toutes les typographies d’Imager sont atteintes', () => {
    const elus = IDS.map(contentCardTemplate);
    expect(new Set(elus.map((t) => t.paletteId))).toEqual(new Set(CARD_PALETTE_IDS));
    expect(new Set(elus.map((t) => t.typefaceId))).toEqual(new Set(CARD_TYPEFACE_IDS));
  });

  it('la palette et la typographie alternent indépendamment : plus de la moitié des couples existent', () => {
    const couples = new Set(IDS.map(contentCardTemplate).map((t) => `${t.paletteId}.${t.typefaceId}`));
    expect(couples.size).toBeGreaterThan((CARD_PALETTE_IDS.length * CARD_TYPEFACE_IDS.length) / 2);
  });

  it('deux contenus publiés l’un après l’autre ne portent pas le même habillage', () => {
    const voisins = ['66f0c0ffee0000000000c0de', '66f0c0ffee0000000000c0df'].map(contentCardTemplate);
    expect(voisins[0]).not.toEqual(voisins[1]);
  });
});

describe('Chaque police embarquée d’Imager a son fichier dans l’image de la passerelle, et c’est bien elle qui est dessinée', () => {
  const dessiner = async (font: string, fontfile?: string): Promise<Buffer> =>
    sharp({ text: { text: 'Coucher de soleil', font, ...(fontfile === undefined ? {} : { fontfile }), rgba: true, dpi: 72 } }).png().toBuffer();

  it.each(Object.values(CARD_STORY_FONTS).map((font) => [font.family as string] as const))('%s', async (family) => {
    const fichier = cardFontFile(family);
    const description = cardFontDescription(family, 60);
    expect(fichier).not.toBeNull();
    expect(description).not.toBeNull();
    expect(existsSync(fichier as string)).toBe(true);
    const [elle, repli] = await Promise.all([
      dessiner(description as string, fichier as string),
      dessiner('Aucune Police De Ce Nom, 60', fichier as string),
    ]);
    expect(elle.equals(repli)).toBe(false);
  });
});

describe('Deux contenus au même texte ne rendent pas la même image', () => {
  const carte = (seed: string) => renderContentCardImage({ title: 'Publication de Amani Diallo', text: 'Coucher de soleil sur la Petite Côte.', dir: 'ltr', seed });

  it('deux identifiants, deux habillages ; un identifiant, une seule image', async () => {
    const [a, encoreA, b] = await Promise.all([carte('66f0c0ffee0000000000c0de'), carte('66f0c0ffee0000000000c0de'), carte('66f0c0ffee0000000000c0df')]);
    expect(a.equals(encoreA)).toBe(true);
    expect(a.equals(b)).toBe(false);
  });
});
