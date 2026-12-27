/**
 * Vecteurs inter-plateformes du rythme de la rangée plate (#25144, décision
 * porteur 2026-12-20 : « Script = lecture dense, Focal = lecture aérée »).
 *
 * Fixtures : `packages/shared/fixtures/reading-modes/row-rhythm.vectors.json`.
 * Rejoués par iOS (`FocalRowRhythmVectorTests`), Android
 * (`FocalRowRhythmVectorsTest`, `:core:model`) et le web
 * (`reading-mode/metrics.test.ts`), par chemin relatif.
 */
import { rowRhythm, type RowDensity, type RowRhythm } from '../../utils/row-rhythm.js';
import { runVectors } from './harness.js';

type RowRhythmVectorInput = { readonly density: RowDensity };

runVectors<RowRhythmVectorInput, RowRhythm>('row-rhythm', ({ density }) => rowRhythm(density));
