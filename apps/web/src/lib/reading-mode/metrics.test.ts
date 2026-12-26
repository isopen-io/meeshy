import { describe, expect, test } from 'bun:test';

import { FOCAL_METRICS } from '@meeshy/shared/utils/focal-metrics';
import { rowRhythm, type RowDensity, type RowRhythm } from '@meeshy/shared/utils/row-rhythm';

import { loadSharedVectors, sharedVectorTestName } from '@/test-support/shared-vectors';

import {
  FOCUS_CARD_HORIZONTAL_INSET,
  FOCUS_CARD_MARGIN_VERTICAL,
  FOCUS_CARD_RADIUS,
  FOCUS_LOUPE_GAIN,
  SCENE_FLATTEN_DURATION_MS,
  FOCUS_CARD_INNER_MARGIN,
  FOCUS_IDENTITY_GAP,
  IDENTITY_CHIP_HEIGHT,
  OWN_ROW_RAIL_SEAM,
  OWN_ROW_RAIL_WIDTH,
  ROW_PADDING_HORIZONTAL,
  ROW_PADDING_VERTICAL,
  TEXT_INDENT,
  flagLineBlockStartOf,
  ownRowRailInsetsOf,
  rowBlockPaddingOf,
  rowRhythmOf,
  sceneStyleVars,
} from './metrics';

/**
 * `sceneStyleVars()` — la SEULE porte par laquelle une cote de la scène du
 * fil atteint le CSS (§5.4/§4.4 de la spécification #5648).
 *
 * L'ensemble RENDU dépasse volontairement les douze clés énumérées au §4.4
 * de la spécification : `--focus-chip-fill-dark`/`-light` s'y ajoutent,
 * parce que `.focus-chip` (§5.6) doit rester réactif au basculement
 * clair/sombre par la MÊME mécanique CSS-only que `.focus-card` (`:root.light
 * …`) sans qu'un composant relise `currentScheme()` — et le §4.4, silencieux
 * sur ces deux clés, ne peut pas prescrire de les omettre : « son SILENCE
 * n'est pas une prescription » (`CLAUDE.md` § MeeshyComposer, même principe
 * ici pour la table de vues). Documenté dans le rapport de livraison.
 */
describe('sceneStyleVars', () => {
  test('rend les cotes attendues, calculées depuis les constantes dérivées', () => {
    expect(sceneStyleVars()).toEqual({
      '--focus-chip-fill-dark': '0.18',
      '--focus-chip-fill-light': '0.14',
      '--focus-card-radius': '18px',
      '--focus-card-inset-x': '10px',
      '--focus-card-margin': '10px',
      '--scene-flatten-ms': '450ms',
      '--reveal-fade-ms': '280ms',
      '--focus-chip-h': '24px',
      '--focus-chip-minw': '32px',
      '--focus-chip-inset': '4px',
      '--focus-chip-pad-x': '7px',
      '--focus-text-indent': '41px',
      '--focus-identity-h': '34px',
      '--focus-identity-gap': '4px',
    });
  });

  test('les formules restent des calculs, jamais des littéraux recopiés', () => {
    const vars = sceneStyleVars() as Record<string, string>;
    // #8506 — l'identité et la bande vivent DANS le cadre : plus de débord,
    // une marge intérieure et la hauteur de la pastille d'identité.
    expect(vars['--focus-card-margin']).toBe(`${FOCUS_CARD_INNER_MARGIN}px`);
    expect(vars['--focus-identity-h']).toBe(`${IDENTITY_CHIP_HEIGHT}px`);
    expect(vars['--focus-identity-gap']).toBe(`${FOCUS_IDENTITY_GAP}px`);
    expect(vars['--focus-identity-overhang']).toBeUndefined();
    expect(vars['--focus-strip-overhang']).toBeUndefined();
    expect(vars['--focus-card-inset-x']).toBe(`${ROW_PADDING_HORIZONTAL - FOCUS_CARD_HORIZONTAL_INSET}px`);
    // Le retrait qui ramène les superpositions sur le CORPS de la rangée
    // (gouttière d'avatar comprise) est la cote de la rangée elle-même, pas
    // un nombre à part — correction de revue #5648.
    expect(vars['--focus-text-indent']).toBe(`${TEXT_INDENT}px`);
  });
});

describe('les cotes du Focal dérivées de Swift égalent la loi partagée (#8147)', () => {
  test('rayon, débords, marge et gain de loupe, aplatissement', () => {
    expect(FOCAL_METRICS.glassRadius).toBe(FOCUS_CARD_RADIUS);
    expect(FOCAL_METRICS.glassHorizontalInset).toBe(FOCUS_CARD_HORIZONTAL_INSET);
    expect(FOCAL_METRICS.glassVerticalInset).toBe(ROW_PADDING_VERTICAL);
    expect(FOCAL_METRICS.loupeMarginVertical).toBe(FOCUS_CARD_MARGIN_VERTICAL);
    expect(FOCAL_METRICS.loupeMarginHorizontal).toBe(ROW_PADDING_HORIZONTAL);
    expect(FOCAL_METRICS.loupeGain).toBe(FOCUS_LOUPE_GAIN);
    expect(FOCAL_METRICS.flattenDurationMs).toBe(SCENE_FLATTEN_DURATION_MS);
  });
});

/**
 * LE RYTHME VERTICAL DE LA RANGÉE PLATE (#25144, décision porteur du
 * 2026-12-20 : « Script = lecture dense, Focal = lecture aérée »).
 *
 * `rowRhythmOf` est la colonne WEB de la loi `packages/shared/utils/
 * row-rhythm.ts` (les deux autres : iOS `FocalMetrics`, Android `FocalRowRhythm`).
 * Les cotes y sont des littéraux gardés par `scripts/check-curve.mjs` contre le
 * Swift ; ce témoin les confronte à la LOI et à ses vecteurs, qu'iOS et Android
 * rejouent aussi. Une cote qui dérive d'un côté seul rougit ici.
 */
describe('rowRhythmOf — Script dense, Focal aéré (#25144)', () => {
  const vectors = loadSharedVectors<{ readonly density: RowDensity }, RowRhythm>('row-rhythm');

  test('le fichier de vecteurs porte les deux densités (jamais un vert sur zéro cas)', () => {
    expect(vectors.map((vector) => vector.input.density).sort()).toEqual(['focal', 'script']);
  });

  vectors.forEach((vector, index) => {
    test(sharedVectorTestName(index, vector), () => {
      expect(rowRhythmOf(vector.input.density)).toEqual(vector.expected);
    });
  });

  test('le miroir web et la loi partagée disent la même chose, densité par densité', () => {
    for (const density of ['script', 'focal'] as const) {
      expect(rowRhythmOf(density)).toEqual(rowRhythm(density));
    }
  });

  test('Script garde les cotes du fil resserré (#24725), que `check-curve` compare au Swift', () => {
    expect(rowRhythmOf('script').paddingVertical).toBe(ROW_PADDING_VERTICAL);
  });

  test('Focal est plus aéré que Script sur chacune des trois cotes', () => {
    const dense = rowRhythmOf('script');
    const aired = rowRhythmOf('focal');
    expect(aired.paddingVertical).toBeGreaterThan(dense.paddingVertical);
    expect(aired.groupTopPadding).toBeGreaterThan(dense.groupTopPadding);
    expect(aired.flagLineTuck).toBeGreaterThan(dense.flagLineTuck);
  });

  test('la cible de la ligne de drapeaux ne déborde jamais au-delà de la marge de la rangée', () => {
    for (const density of ['script', 'focal'] as const) {
      const { flagLineTuck, paddingVertical } = rowRhythmOf(density);
      expect(flagLineTuck).toBeLessThanOrEqual(paddingVertical);
    }
  });

  test('la marge verticale que la scène recule pour son verre reste sous la marge de Script, donc sous les deux', () => {
    expect(FOCAL_METRICS.glassVerticalInset).toBeLessThanOrEqual(rowRhythmOf('script').paddingVertical);
  });
});

describe('rowBlockPaddingOf — ce que l’œil mesure entre deux rangées (#25144)', () => {
  const GAP_IN_RUN = { script: 4, focal: 6 } as const;
  const GAP_BETWEEN_RUNS = { script: 8, focal: 14 } as const;

  test('une rangée de continuation porte `paddingVertical` en haut ET en bas', () => {
    expect(rowBlockPaddingOf('script', false)).toEqual({ paddingBlockStart: 2, paddingBlockEnd: 2 });
    expect(rowBlockPaddingOf('focal', false)).toEqual({ paddingBlockStart: 3, paddingBlockEnd: 3 });
  });

  test('une tête de suite : `groupTopPadding` S’AJOUTE à la marge haute, il ne la remplace pas', () => {
    expect(rowBlockPaddingOf('script', true)).toEqual({ paddingBlockStart: 2 + 4, paddingBlockEnd: 2 });
    expect(rowBlockPaddingOf('focal', true)).toEqual({ paddingBlockStart: 3 + 8, paddingBlockEnd: 3 });
  });

  for (const density of ['script', 'focal'] as const) {
    test(`${density} : ${GAP_IN_RUN[density]} pt entre deux rangées d’une suite, ${GAP_BETWEEN_RUNS[density]} pt entre deux suites`, () => {
      const above = rowBlockPaddingOf(density, false);
      const inRun = rowBlockPaddingOf(density, false);
      const head = rowBlockPaddingOf(density, true);
      expect(above.paddingBlockEnd + inRun.paddingBlockStart).toBe(GAP_IN_RUN[density]);
      expect(above.paddingBlockEnd + head.paddingBlockStart).toBe(GAP_BETWEEN_RUNS[density]);
    });
  }
});

describe('flagLineBlockStartOf — l’air au-dessus de la ligne de drapeaux (#25144)', () => {
  test('Script : 4 px, exactement ce que la ligne portait avant la décision', () => {
    expect(flagLineBlockStartOf('script')).toBe(4);
  });

  test('Focal : 6 px — la marge entre deux blocs PLUS ce que la ligne rend à la rangée', () => {
    expect(flagLineBlockStartOf('focal')).toBe(6);
  });

  test('elle se compose depuis la loi, jamais depuis un littéral parallèle', () => {
    for (const density of ['script', 'focal'] as const) {
      const { paddingVertical, flagLineTuck } = rowRhythm(density);
      expect(flagLineBlockStartOf(density)).toBe(paddingVertical + flagLineTuck);
    }
  });
});

describe('ownRowRailInsetsOf — où le filet de mes messages commence et finit (#25144)', () => {
  test('le filet mesure 2,5 px, la cote que iOS (`FocalMetrics.OwnMarker.width`) et Android donnent au leur', () => {
    expect(OWN_ROW_RAIL_WIDTH).toBe(2.5);
  });

  for (const density of ['script', 'focal'] as const) {
    describe(density, () => {
      const { groupTopPadding } = rowRhythm(density);

      test('une TÊTE de suite commence après sa respiration de tête, jamais dedans : c’est elle qui coupe le filet entre deux suites', () => {
        expect(ownRowRailInsetsOf(density, { head: true, tail: true }).insetBlockStart).toBe(groupTopPadding);
        expect(groupTopPadding).toBeGreaterThan(0);
      });

      test('une rangée de CONTINUATION commence au haut de la rangée : le filet traverse l’écart entre deux messages de la suite', () => {
        expect(ownRowRailInsetsOf(density, { head: false, tail: true }).insetBlockStart).toBe(0);
      });

      test('la QUEUE de suite finit au bas de la rangée, marge basse comprise', () => {
        expect(ownRowRailInsetsOf(density, { head: true, tail: true }).insetBlockEnd).toBe(0);
        expect(ownRowRailInsetsOf(density, { head: false, tail: true }).insetBlockEnd).toBe(0);
      });

      test('une rangée qui n’est pas la queue déborde d’un cran sur la suivante : aucune couture entre deux rangées', () => {
        expect(ownRowRailInsetsOf(density, { head: true, tail: false }).insetBlockEnd).toBe(-OWN_ROW_RAIL_SEAM);
        expect(ownRowRailInsetsOf(density, { head: false, tail: false }).insetBlockEnd).toBe(-OWN_ROW_RAIL_SEAM);
      });
    });
  }

  test('le recouvrement reste sous un pixel CSS plein : assez pour couvrir l’arrondi, trop peu pour se voir', () => {
    expect(OWN_ROW_RAIL_SEAM).toBeGreaterThan(0);
    expect(OWN_ROW_RAIL_SEAM).toBeLessThanOrEqual(1);
  });

  test('la respiration de tête lue est celle de la LOI, pas une cote parallèle', () => {
    for (const density of ['script', 'focal'] as const) {
      expect(ownRowRailInsetsOf(density, { head: true, tail: true }).insetBlockStart).toBe(rowRhythm(density).groupTopPadding);
    }
  });
});
