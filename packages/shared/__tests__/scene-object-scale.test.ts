import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SCENE_BACKGROUND_SCALE_RANGE,
  SCENE_OBJECT_MIN_RENDERED_SIDE,
  enteredSceneObjectScale,
  sanitizedSceneObjectScale,
  sceneObjectScaleFloor,
  settledSceneBackgroundScale,
  settledSceneObjectScale,
} from '../utils/scene-object-scale';

type Written = number | 'NaN' | 'Infinity' | '-Infinity';

type Vector<I> = { readonly _label: string; readonly input: I; readonly expected: number };

type Vectors = {
  readonly constants: {
    readonly minimumRenderedSide: number;
    readonly backgroundRange: { readonly lowerBound: number; readonly upperBound: number };
  };
  readonly floor: readonly Vector<{ readonly unitSide: Written }>[];
  readonly settled: readonly Vector<{ readonly base: Written; readonly gestureScale: Written; readonly unitSide: Written }>[];
  readonly entered: readonly Vector<{ readonly requested: Written; readonly current: Written; readonly unitSide: Written }>[];
  readonly settledBackground: readonly Vector<{ readonly base: Written; readonly gestureScale: Written }>[];
  readonly sanitized: readonly Vector<{ readonly scale: Written }>[];
};

const VECTORS = JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'scene-object-scale', 'scene-object-scale.vectors.json'), 'utf8'),
) as Vectors;

const read = (value: Written): number => (typeof value === 'number' ? value : Number(value));

const cases = <I>(vectors: readonly Vector<I>[]) => vectors.map((vector) => [vector._label, vector] as const);

const expectSameScale = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 12);

const UNIT_SIDES = [2.5, 5, 64, 96, 140, 394.875, 540, 702] as const;
const BASES = [0.001, 0.01, 0.3, 1, 2.5, 4, 40, 1e6] as const;
const GESTURES = [0.0001, 0.05, 0.5, 0.9, 1, 1.1, 2, 10, 1000] as const;
const DEGENERATE = [0, -0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const;
const UNMEASURABLE = [0, -10, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const;

describe('les vecteurs partagés (fixtures/scene-object-scale), que Swift et Kotlin peuvent rejouer', () => {
  it('existent, et couvrent chaque fonction de la loi, chaque valeur illisible et le côté non mesurable', () => {
    expect(VECTORS.floor.length).toBeGreaterThanOrEqual(5);
    expect(VECTORS.settled.length).toBeGreaterThanOrEqual(20);
    expect(VECTORS.entered.length).toBeGreaterThanOrEqual(14);
    expect(VECTORS.settledBackground.length).toBeGreaterThanOrEqual(8);
    expect(VECTORS.sanitized.length).toBeGreaterThanOrEqual(9);
    const written = JSON.stringify(VECTORS);
    ['"NaN"', '"Infinity"', '"-Infinity"'].forEach((illegible) => expect(written).toContain(illegible));
    expect(VECTORS.settled.some((vector) => !(read(vector.input.unitSide) > 0 && Number.isFinite(read(vector.input.unitSide))))).toBe(true);
    expect(VECTORS.entered.some((vector) => !(read(vector.input.unitSide) > 0 && Number.isFinite(read(vector.input.unitSide))))).toBe(true);
  });

  it('déclarent les constantes de la loi', () => {
    expect(SCENE_OBJECT_MIN_RENDERED_SIDE).toBe(VECTORS.constants.minimumRenderedSide);
    expect(SCENE_BACKGROUND_SCALE_RANGE).toEqual(VECTORS.constants.backgroundRange);
  });

  it.each(cases(VECTORS.floor))('plancher : %s', (_label, { input, expected }) => {
    expectSameScale(sceneObjectScaleFloor(read(input.unitSide)), expected);
  });

  it.each(cases(VECTORS.settled))('geste : %s', (_label, { input, expected }) => {
    const actual = settledSceneObjectScale({ base: read(input.base), gestureScale: read(input.gestureScale), unitSide: read(input.unitSide) });
    expectSameScale(actual, expected);
  });

  it.each(cases(VECTORS.entered))('saisie : %s', (_label, { input, expected }) => {
    const actual = enteredSceneObjectScale({ requested: read(input.requested), current: read(input.current), unitSide: read(input.unitSide) });
    expectSameScale(actual, expected);
  });

  it.each(cases(VECTORS.settledBackground))('fond : %s', (_label, { input, expected }) => {
    expectSameScale(settledSceneBackgroundScale({ base: read(input.base), gestureScale: read(input.gestureScale) }), expected);
  });

  it.each(cases(VECTORS.sanitized))('lecture : %s', (_label, { input, expected }) => {
    expectSameScale(sanitizedSceneObjectScale(read(input.scale)), expected);
  });
});

describe('settledSceneObjectScale — le geste', () => {
  it('n’a aucun plafond : agrandir retient le produit, si grand soit-il', () => {
    UNIT_SIDES.forEach((unitSide) =>
      BASES.forEach((base) =>
        GESTURES.filter((gestureScale) => gestureScale >= 1).forEach((gestureScale) => {
          const wanted = base * gestureScale;
          if (wanted < sceneObjectScaleFloor(unitSide)) return;
          expect(settledSceneObjectScale({ base, gestureScale, unitSide })).toBe(wanted);
        }),
      ),
    );
  });

  it('ne rend jamais un plus petit côté de moins de 5 px sur la scène de référence', () => {
    UNIT_SIDES.forEach((unitSide) =>
      BASES.forEach((base) =>
        GESTURES.forEach((gestureScale) => {
          const rendered = settledSceneObjectScale({ base, gestureScale, unitSide }) * unitSide;
          expect(rendered).toBeGreaterThanOrEqual(SCENE_OBJECT_MIN_RENDERED_SIDE - 1e-9);
        }),
      ),
    );
  });

  it('s’arrête EXACTEMENT au plancher quand le geste voudrait descendre plus bas', () => {
    UNIT_SIDES.forEach((unitSide) => {
      expect(settledSceneObjectScale({ base: 1, gestureScale: 1e-9, unitSide })).toBe(SCENE_OBJECT_MIN_RENDERED_SIDE / unitSide);
    });
  });

  it('laisse l’objet où il était sous un geste nul, négatif ou non fini', () => {
    DEGENERATE.forEach((gestureScale) => {
      expect(settledSceneObjectScale({ base: 2.5, gestureScale, unitSide: 140 })).toBe(2.5);
      expect(settledSceneObjectScale({ base: 0.01, gestureScale, unitSide: 140 })).toBe(0.01);
    });
  });

  it('sans côté mesurable, grandit encore et ne réduit plus', () => {
    UNMEASURABLE.forEach((unitSide) => {
      expect(settledSceneObjectScale({ base: 2, gestureScale: 3, unitSide })).toBe(6);
      expect(settledSceneObjectScale({ base: 2, gestureScale: 0.5, unitSide })).toBe(2);
      expect(settledSceneObjectScale({ base: 2, gestureScale: 1e-9, unitSide })).toBe(2);
    });
  });

  it('compose depuis l’échelle LUE : une base illisible compte pour l’identité', () => {
    [0, -4, Number.NaN, Number.POSITIVE_INFINITY].forEach((base) => {
      expect(settledSceneObjectScale({ base, gestureScale: 3, unitSide: 140 })).toBe(3);
    });
  });
});

describe('enteredSceneObjectScale — la saisie', () => {
  it('n’a aucun plafond', () => {
    [4.5, 12, 250, 1e6, 1e300].forEach((requested) => {
      expect(enteredSceneObjectScale({ requested, current: 1, unitSide: 96 })).toBe(requested);
    });
  });

  it('va au plancher pour un « 0 » tapé ou une valeur négative', () => {
    UNIT_SIDES.forEach((unitSide) =>
      [0, -0, -0.02, -5].forEach((requested) => {
        expect(enteredSceneObjectScale({ requested, current: 1, unitSide })).toBe(SCENE_OBJECT_MIN_RENDERED_SIDE / unitSide);
      }),
    );
  });

  it('ne change rien pour une saisie non finie', () => {
    [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY].forEach((requested) => {
      expect(enteredSceneObjectScale({ requested, current: 2, unitSide: 96 })).toBe(2);
    });
  });

  it('sans côté mesurable, grandit encore et ne réduit plus', () => {
    UNMEASURABLE.forEach((unitSide) => {
      expect(enteredSceneObjectScale({ requested: 7, current: 2, unitSide })).toBe(7);
      expect(enteredSceneObjectScale({ requested: 0.5, current: 2, unitSide })).toBe(2);
      expect(enteredSceneObjectScale({ requested: 0, current: 2, unitSide })).toBe(2);
    });
  });
});

describe('settledSceneBackgroundScale — le cadrage du média de FOND', () => {
  it('reste entre 0,3 et 4, quel que soit le geste fini et positif', () => {
    BASES.forEach((base) =>
      GESTURES.forEach((gestureScale) => {
        const scale = settledSceneBackgroundScale({ base, gestureScale });
        expect(scale).toBeGreaterThanOrEqual(SCENE_BACKGROUND_SCALE_RANGE.lowerBound);
        expect(scale).toBeLessThanOrEqual(SCENE_BACKGROUND_SCALE_RANGE.upperBound);
      }),
    );
  });

  it('laisse le fond où il était sous un geste dégénéré', () => {
    DEGENERATE.forEach((gestureScale) => expect(settledSceneBackgroundScale({ base: 2, gestureScale })).toBe(2));
  });
});

describe('sanitizedSceneObjectScale — ce qu’un rendu lit', () => {
  it('ne borne rien : une échelle finie et positive passe telle quelle', () => {
    [1e-9, 0.001, 0.3, 1, 4, 4.0001, 20, 1e6, Number.MAX_VALUE].forEach((scale) => expect(sanitizedSceneObjectScale(scale)).toBe(scale));
  });

  it('ramène zéro, un négatif ou une valeur non finie à l’identité', () => {
    DEGENERATE.forEach((scale) => expect(sanitizedSceneObjectScale(scale)).toBe(1));
  });
});
