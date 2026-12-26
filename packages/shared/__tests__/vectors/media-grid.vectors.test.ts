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
import { mediaGridLayout, type MediaGridLayout } from '../../utils/media-grid.js';
import { runVectors } from './harness.js';

type MediaGridVectorInput = {
  readonly width: number;
  readonly spacing?: number;
  readonly ratios: readonly (number | null)[];
};

const run = ({ width, spacing, ratios }: MediaGridVectorInput): MediaGridLayout | null =>
  mediaGridLayout({ width, ratios, ...(spacing === undefined ? {} : { spacing }) });

runVectors<MediaGridVectorInput, MediaGridLayout | null>('media-grid', run);
