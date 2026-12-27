import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  MEESHY_ANCHORED_SHEET,
  meeshySheetCeiling,
  meeshySheetChrome,
  meeshySheetDetents,
  meeshySheetDismisses,
  meeshySheetDragOffset,
  meeshySheetHandleOpacity,
  meeshySheetHeight,
  meeshySheetIsExpanded,
  meeshySheetPredictedEnd,
  meeshySheetRestingTop,
  meeshySheetSettle,
  type MeeshyAnchoredSheetHeight,
  type MeeshyAnchoredSheetOutside,
} from './meeshy-anchored-sheet-metrics';

type HeightCase = { readonly case: string; readonly height: string; readonly fraction?: number; readonly fractions?: readonly number[]; readonly initial?: number; readonly content: number; readonly available: number; readonly rest: number };
type Vectors = {
  readonly fractions: { readonly compact: number; readonly regular: number; readonly tall: number; readonly reservedAbove: number };
  readonly ceiling: readonly { readonly available: number; readonly maximumFraction: number; readonly ceiling: number }[];
  readonly height: readonly HeightCase[];
  readonly detents: readonly { readonly fractions: readonly number[]; readonly available: number; readonly rests: readonly number[] }[];
  readonly dismisses: readonly { readonly translation: number; readonly predictedEnd: number; readonly height: number; readonly closes: boolean }[];
  readonly dragOffset: readonly { readonly translation: number; readonly upwardRoom: number; readonly offset: number }[];
  readonly settle: readonly { readonly rests: readonly number[]; readonly index: number; readonly translation: number; readonly predictedEnd: number; readonly settles: 'rest' | 'dismiss'; readonly to?: number }[];
  readonly restingTop: readonly Readonly<Record<string, number>>[];
  readonly law13: readonly {
    readonly case: string;
    readonly title: boolean;
    readonly trailing: boolean;
    readonly closeLabel: boolean;
    readonly showsHandle: boolean;
    readonly drag: boolean;
    readonly detents: boolean;
    readonly outside: MeeshyAnchoredSheetOutside;
    readonly scrim: boolean;
    readonly expect: Readonly<Record<string, boolean>>;
  }[];
  readonly motion: { readonly durationMs: number };
  readonly chrome: Readonly<Record<string, unknown>>;
  readonly handleValue: readonly { readonly index: number; readonly count: number; readonly expanded: boolean }[];
};

const vectors = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../docs/product/kit/K15-MeeshyAnchoredSheet.vectors.json', import.meta.url)), 'utf8')) as Vectors;

const heightOf = (entry: HeightCase): MeeshyAnchoredSheetHeight => {
  if (entry.height === 'content') return 'content';
  if (entry.height === 'fraction') return { fraction: entry.fraction ?? 0 };
  if (entry.height === 'detents') return { detents: entry.fractions ?? [], initial: entry.initial ?? 0, handleLabel: 'Hauteur de la feuille' };
  return { fraction: MEESHY_ANCHORED_SHEET[entry.height as 'compact' | 'regular' | 'tall'] };
};

describe('la loi de la feuille ancrée, face aux vecteurs partagés', () => {
  test('les fractions, la réserve et l’habillage', () => {
    const { compact, regular, tall, reservedAbove, handle, shadow, scrimOpacity, radius, bottomMargin, headerMinHeight, durationMs } = MEESHY_ANCHORED_SHEET;
    expect({ compact, regular, tall, reservedAbove }).toEqual(vectors.fractions);
    expect({ handle, shadow, scrimOpacity, radius, bottomMargin, headerMinHeight } as Record<string, unknown>).toEqual(vectors.chrome);
    expect(durationMs).toBe(vectors.motion.durationMs);
    expect([meeshySheetHandleOpacity('dark'), meeshySheetHandleOpacity('theme')]).toEqual([0.35, 0.5]);
  });

  test('le plafond garde 120 au-dessus', () => {
    for (const { available, maximumFraction, ceiling } of vectors.ceiling) expect(meeshySheetCeiling(available, maximumFraction)).toBeCloseTo(ceiling, 5);
  });

  for (const entry of vectors.height) {
    test(`hauteur : ${entry.case}`, () => expect(meeshySheetHeight(heightOf(entry), entry)).toBeCloseTo(entry.rest, 5));
  }

  test('les crans sont ordonnés et plafonnés', () => {
    for (const { fractions, available, rests } of vectors.detents) {
      const measured = meeshySheetDetents(fractions, available);
      expect(measured).toHaveLength(rests.length);
      measured.forEach((rest, index) => expect(rest).toBeCloseTo(rests[index] ?? Number.NaN, 5));
    }
  });

  test('le glissé ferme au quart, ou si sa fin prédite passe la moitié', () => {
    for (const { closes, ...drag } of vectors.dismisses) expect(meeshySheetDismisses(drag)).toBe(closes);
  });

  test('le doigt ne soulève pas la feuille au-delà du cran du dessus', () => {
    for (const { translation, upwardRoom, offset } of vectors.dragOffset) expect(meeshySheetDragOffset(translation, upwardRoom)).toBe(offset);
  });

  test('le relâcher conclut vers un cran ou ferme', () => {
    for (const { settles, to, ...release } of vectors.settle) {
      expect(meeshySheetSettle(release)).toEqual(settles === 'dismiss' ? { kind: 'dismiss' } : { kind: 'rest', index: to ?? -1 });
    }
  });

  test('la place au repos', () => {
    expect(vectors.restingTop.length).toBeGreaterThan(0);
    for (const entry of vectors.restingTop) expect(meeshySheetRestingTop(entry['containerMaxY'] ?? Number.NaN, entry['height'] ?? Number.NaN)).toBe(entry['top'] ?? -1);
  });

  for (const { case: name, expect: chrome, ...input } of vectors.law13) {
    test(`loi 13 : ${name}`, () => expect(meeshySheetChrome(input) as Record<string, boolean>).toEqual(chrome));
  }

  test('la poignée à crans dit « agrandie » sur le cran le plus haut', () => {
    for (const { index, count, expanded } of vectors.handleValue) expect(meeshySheetIsExpanded(index, count)).toBe(expanded);
  });

  test('une vitesse de 1000 px/s porte le doigt 250 px plus loin', () => {
    expect(meeshySheetPredictedEnd(20, 1000)).toBe(270);
  });
});
