import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  dragTargetIndex,
  dropSpan,
  isSingleSegmentRow,
  nextSegmentIndex,
  partitionSegments,
  renderableOptions,
  segmentTravel,
  tapChangesSelection,
  type MeeshySegmentedSpan,
  type MeeshySegmentedTravel,
} from './meeshy-segmented-law';

type Pair = readonly [number, number];

type Vectors = {
  readonly renderable: readonly { readonly count: number; readonly expected: boolean }[];
  readonly changes: readonly { readonly current: number | null; readonly target: number; readonly expected: boolean }[];
  readonly keyboard: readonly { readonly key: string; readonly index: number; readonly count: number; readonly rtl: boolean; readonly expected: number | null }[];
  readonly partition: readonly { readonly widths: readonly number[]; readonly available: number; readonly rows: readonly (readonly number[])[] }[];
  readonly travel: readonly { readonly from: number | null; readonly to: number | null; readonly expected: MeeshySegmentedTravel }[];
  readonly dragTarget: readonly { readonly x: number; readonly spans: readonly Pair[]; readonly expected: number | null }[];
  readonly drop: readonly { readonly from: Pair; readonly to: Pair; readonly progress: number; readonly expected: Pair }[];
};

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const vectors = JSON.parse(readFileSync(join(ROOT, 'docs', 'product', 'kit', 'K03-MeeshySegmented.vectors.json'), 'utf8')) as Vectors;

const span = ([minX, maxX]: Pair): MeeshySegmentedSpan => ({ minX, maxX });
const rounded = (value: number): number => Math.round(value * 100) / 100;

const optionsOf = (count: number) => Array.from({ length: count }, (_, index) => ({ id: index, title: `Option ${index}` }));

describe('MeeshySegmented law (vecteurs partagés K03)', () => {
  vectors.renderable.forEach(({ count, expected }) => {
    test(`rend de deux à quatre options seulement (${count})`, () => {
      expect(renderableOptions(optionsOf(count)).length > 0).toBe(expected);
    });
  });

  vectors.changes.forEach(({ current, target, expected }) => {
    test(`un toucher de ${current} vers ${target} change la sélection seulement hors du courant`, () => {
      expect(tapChangesSelection({ current, target, isEnabled: true })).toBe(expected);
      expect(tapChangesSelection({ current, target, isEnabled: false })).toBe(false);
    });
  });

  vectors.keyboard.forEach(({ key, index, count, rtl, expected }) => {
    test(`${key} depuis ${index} sur ${count} (rtl ${rtl}) vise ${expected}`, () => {
      expect(nextSegmentIndex({ key, index, count, rtl })).toBe(expected);
    });
  });

  vectors.partition.forEach(({ widths, available, rows }) => {
    test(`répartit ${widths.join(',')} dans ${available}`, () => {
      expect(partitionSegments({ widths, available })).toEqual(rows);
    });
  });

  vectors.travel.forEach(({ from, to, expected }) => {
    test(`de ${from} vers ${to}, le contenu va ${expected}`, () => {
      expect(segmentTravel(from, to)).toBe(expected);
    });
  });

  vectors.dragTarget.forEach(({ x, spans, expected }) => {
    test(`le doigt en ${x} vise la face ${expected}`, () => {
      expect(dragTargetIndex({ x, spans: spans.map(span) })).toBe(expected);
    });
  });

  vectors.drop.forEach(({ from, to, progress, expected }) => {
    test(`la goutte de ${from.join('-')} vers ${to.join('-')} à ${progress}`, () => {
      const drawn = dropSpan({ from: span(from), to: span(to), progress });
      expect([rounded(drawn.minX), rounded(drawn.maxX)]).toEqual([...expected]);
    });
  });

  test('le glissé ne vise une face que sur une seule rangée', () => {
    expect(isSingleSegmentRow([4, 4, 4.2])).toBe(true);
    expect(isSingleSegmentRow([4, 44])).toBe(false);
    expect(isSingleSegmentRow([])).toBe(false);
  });
});
