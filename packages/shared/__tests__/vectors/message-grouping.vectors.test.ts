/**
 * Vecteurs inter-plateformes de la rupture du regroupement (#25144, décision
 * porteur 2026-12-20 : « un silence de 3 minutes rompt le regroupement »).
 *
 * Fixtures : `packages/shared/fixtures/reading-modes/message-grouping.vectors.json`.
 *
 * `input` = `{ dayOffsetMinutes?, turns: [{ senderId, isSystem?, atMs }] }` — les
 * messages d'un fil, du plus ancien au plus récent ; `expected` = `{ heads,
 * tails }`, ce que chaque plateforme doit rendre message par message. Les
 * `expected` sont écrits à la main : aucun n'est calculé par la loi.
 *
 * Rejoués par les miroirs : iOS (`MessageDayGrouping`), Android
 * (`MessageGroupingLaw`, `:core:model`) et le web (`lib/grouping.ts`,
 * `continues`) — par chemin relatif.
 */
import { describe, expect, it } from 'vitest';
import { groupBoundaries, type GroupingTurn } from '../../utils/message-grouping.js';
import { runVectors } from './harness.js';

type MessageGroupingVectorInput = {
  readonly dayOffsetMinutes?: number;
  readonly turns: readonly GroupingTurn[];
};

type MessageGroupingVectorExpected = {
  readonly heads: readonly boolean[];
  readonly tails: readonly boolean[];
};

const run = ({ dayOffsetMinutes, turns }: MessageGroupingVectorInput): MessageGroupingVectorExpected =>
  groupBoundaries(turns, dayOffsetMinutes ?? 0);

runVectors<MessageGroupingVectorInput, MessageGroupingVectorExpected>('message-grouping', run);

/**
 * Le fil VIDE n'a pas de vecteur : les rejeux natifs exigent des `turns` non vides
 * (un cas sans message ne prouverait rien d'autre qu'un jeu amputé). La loi, elle,
 * doit le rendre sans lever : aucune tête, aucune queue.
 */
describe('message-grouping — le fil vide', () => {
  it('ne contient ni tête ni queue', () => {
    expect(groupBoundaries([])).toEqual({ heads: [], tails: [] });
  });
});
