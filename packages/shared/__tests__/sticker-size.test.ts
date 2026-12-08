import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  STICKER_FUSION_RATIO,
  STICKER_GAUGES,
  STICKER_GAUGE_RATIOS,
  STICKER_SIZE_UNIT,
  isStickerGauge,
  stickerDisplaySide,
  type StickerGauge,
} from '../utils/sticker-size';

type SizeVector = {
  readonly _label: string;
  readonly input: {
    readonly gauge: StickerGauge | null;
    readonly fused: boolean;
    readonly conversationWidth: number;
    readonly unit?: number;
  };
  readonly expected: number;
};

const VECTORS = JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'sticker-size', 'sticker-size.vectors.json'), 'utf8'),
) as { readonly cases: readonly SizeVector[] };

describe('les vecteurs partagés (fixtures/sticker-size), que Swift rejoue', () => {
  it('existent, et couvrent chaque gabarit, la fusion et l’écran étroit', () => {
    expect(VECTORS.cases.length).toBeGreaterThanOrEqual(18);
    const gauges = new Set(VECTORS.cases.map((vector) => vector.input.gauge));
    expect(gauges).toEqual(new Set([null, ...STICKER_GAUGES]));
    expect(VECTORS.cases.some((vector) => vector.input.fused)).toBe(true);
    expect(VECTORS.cases.some((vector) => vector.input.conversationWidth < 359)).toBe(true);
  });

  it.each(VECTORS.cases.map((vector) => [vector._label, vector] as const))('taille : %s', (_label, vector) => {
    expect(stickerDisplaySide(vector.input)).toBe(vector.expected);
  });
});

describe('stickerDisplaySide', () => {
  const widths = [1, 120, 240, 320, 358, 359, 375, 390, 430, 768, 1024, 1366];

  it('rend la fusion plus grande que tout autre sticker, à toute largeur', () => {
    widths.forEach((conversationWidth) => {
      const fusion = stickerDisplaySide({ fused: true, conversationWidth });
      STICKER_GAUGES.forEach((gauge) => {
        expect(fusion).toBeGreaterThanOrEqual(stickerDisplaySide({ gauge, fused: false, conversationWidth }));
      });
      if (conversationWidth >= 120) {
        expect(fusion).toBeGreaterThan(stickerDisplaySide({ gauge: 'large', fused: false, conversationWidth }));
      }
    });
  });

  it('range les gabarits du plus petit au plus grand, à toute largeur', () => {
    widths.forEach((conversationWidth) => {
      const sides = STICKER_GAUGES.map((gauge) => stickerDisplaySide({ gauge, fused: false, conversationWidth }));
      expect([...sides].sort((left, right) => left - right)).toEqual(sides);
    });
  });

  it('ne dépasse jamais la part de largeur qui revient à un sticker', () => {
    widths.forEach((conversationWidth) => {
      expect(stickerDisplaySide({ fused: true, conversationWidth })).toBeLessThanOrEqual(Math.round(conversationWidth * 0.78));
    });
  });

  it('ne rend jamais autre chose qu’un entier positif ou nul', () => {
    [Number.NaN, -1, 0, Number.POSITIVE_INFINITY].forEach((conversationWidth) => {
      const side = stickerDisplaySide({ fused: false, conversationWidth });
      expect(Number.isInteger(side) && side >= 0).toBe(true);
    });
    expect(stickerDisplaySide({ fused: false, conversationWidth: 430, unit: Number.NaN })).toBe(0);
    expect(stickerDisplaySide({ fused: true, conversationWidth: 430, unit: Number.POSITIVE_INFINITY })).toBe(0);
  });

  it('déclare ses rapports : une unité de 200, et une fusion au-dessus du plus grand gabarit', () => {
    expect(STICKER_SIZE_UNIT).toBe(200);
    expect(STICKER_GAUGE_RATIOS).toEqual({ small: 0.75, medium: 1, large: 1.2 });
    expect(STICKER_FUSION_RATIO).toBeGreaterThan(Math.max(...Object.values(STICKER_GAUGE_RATIOS)));
  });
});

describe('isStickerGauge', () => {
  it('reconnaît les trois gabarits, et rien d’autre', () => {
    expect(STICKER_GAUGES.every(isStickerGauge)).toBe(true);
    expect(['fusion', 'grand', '', null, undefined, 3].some(isStickerGauge)).toBe(false);
  });
});
