import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  stickerGaugeFraction,
  stickerGaugeSchema,
  stickerGaugeShapes,
  stickerGaugeValue,
  type StickerGaugeReading,
  type StickerGaugeShape,
} from '../types/sticker-gauge';

type Labeled<T> = T & { readonly _label: string };
type Vectors = {
  readonly $format: { readonly tolerance: number };
  readonly values: readonly Labeled<{ readonly reading: StickerGaugeReading; readonly text: string; readonly expected: number | null }>[];
  readonly fractions: readonly Labeled<{ readonly gauge: unknown; readonly text: string; readonly expected: number | null }>[];
  readonly shapes: readonly Labeled<{ readonly gauge: unknown; readonly fraction: number; readonly expected: readonly StickerGaugeShape[] }>[];
};

const vectors = JSON.parse(readFileSync(new URL('../fixtures/sticker-gauge/sticker-gauge.vectors.json', import.meta.url), 'utf8')) as Vectors;
const tolerance = vectors.$format.tolerance;

const gaugeOf = (value: unknown) => {
  const parsed = stickerGaugeSchema.safeParse(value);
  if (!parsed.success) throw new Error(`jauge des vecteurs illisible : ${parsed.error.message}`);
  return parsed.data;
};

const close = (actual: unknown, expected: unknown): void => {
  if (typeof expected === 'number') {
    expect(typeof actual).toBe('number');
    expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(tolerance);
    return;
  }
  if (expected !== null && typeof expected === 'object') {
    expect(Object.keys(actual as object).sort()).toEqual(Object.keys(expected).sort());
    Object.entries(expected).forEach(([key, value]) => close((actual as Record<string, unknown>)[key], value));
    return;
  }
  expect(actual).toEqual(expected);
};

describe('les jauges d’un Instant suivent leurs vecteurs (#23532)', () => {
  it.each(vectors.values)('la valeur : $_label', ({ reading, text, expected }) => {
    close(stickerGaugeValue(reading, text), expected);
  });

  it.each(vectors.fractions)('la fraction : $_label', ({ gauge, text, expected }) => {
    close(stickerGaugeFraction(gaugeOf(gauge), text), expected);
  });

  it.each(vectors.shapes)('les pièces posées : $_label', ({ gauge, fraction, expected }) => {
    close(stickerGaugeShapes(gaugeOf(gauge), fraction), expected);
  });
});
