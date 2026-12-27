/**
 * Vecteurs inter-plateformes de la grille de médias d'une bulle (#25144,
 * décision porteur 2026-12-20 : « les grilles de médias suivent les ratios de
 * leurs pièces »).
 *
 * Fixtures : `packages/shared/fixtures/reading-modes/media-grid.vectors.json`,
 * écrites par un oracle Python indépendant — aucun `expected` n'est calculé par
 * la loi. Rejoués par iOS (`MediaGridLayoutVectorTests`), Android
 * (`MediaGridLayoutVectorsTest`, `:core:model`) et le web (`media-grid-layout`),
 * par chemin relatif.
 */
import { describe, expect, it } from 'vitest';
import {
  MEDIA_GRID_FALLBACK_RATIO,
  mediaGridLayout,
  mediaGridRatio,
  type MediaGridLayout,
} from '../../utils/media-grid.js';
import { runVectors } from './harness.js';

type MediaGridVectorInput = {
  readonly width: number;
  readonly spacing?: number;
  readonly ratios: readonly (number | null)[];
};

const run = ({ width, spacing, ratios }: MediaGridVectorInput): MediaGridLayout | null =>
  mediaGridLayout({ width, ratios, ...(spacing === undefined ? {} : { spacing }) });

runVectors<MediaGridVectorInput, MediaGridLayout | null>('media-grid', run);

/**
 * Ce que JSON ne sait pas écrire : `NaN` et `±Infinity` n'existent pas dans un
 * fichier de vecteurs, et une dimension illisible (un média dont la largeur ou la
 * hauteur est mal décodée) donne l'un ou l'autre. La loi doit y lire un rapport
 * INCONNU (4/3), jamais un rapport borné à 0,6 ou à 1,8 ni une case de largeur `NaN`.
 */
describe('media-grid — les valeurs que JSON ne peut pas porter', () => {
  it.each([
    ['NaN', Number.NaN],
    ['+Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['zéro', 0],
    ['négatif', -1],
    ['null', null],
    ['absent', undefined],
  ])('un rapport %s vaut le rapport d’un média inconnu (4/3)', (_name, ratio) => {
    expect(mediaGridRatio(ratio)).toBe(MEDIA_GRID_FALLBACK_RATIO);
  });

  it.each([
    ['NaN', Number.NaN],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['zéro', 0],
    ['négative', -10],
  ])('une largeur %s n’est pas une grille', (_name, width) => {
    expect(mediaGridLayout({ width, ratios: [1.5, 1.5] })).toBeNull();
  });

  it('des rapports illisibles donnent la grille de deux médias inconnus, pas une grille de NaN', () => {
    const unknown = mediaGridLayout({ width: 300, ratios: [null, null] });
    expect(mediaGridLayout({ width: 300, ratios: [Number.NaN, Number.POSITIVE_INFINITY] })).toEqual(unknown);
  });
});
