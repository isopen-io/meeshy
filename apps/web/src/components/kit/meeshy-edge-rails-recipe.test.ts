import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MEESHY_EDGE_RAILS_RECIPE,
  meeshyEdgeRailsCapacity,
  meeshyEdgeRailsCompactLength,
  meeshyEdgeRailsDimDuration,
  meeshyEdgeRailsIsReadByScreenReader,
  meeshyEdgeRailsLabeledLength,
  meeshyEdgeRailsLabeledWidth,
  meeshyEdgeRailsOpacity,
  meeshyEdgeRailsScrolls,
  meeshyEdgeRailsServesTouch,
  meeshyEdgeRailsSlideDuration,
  meeshyEdgeRailsSlideOffset,
  meeshyEdgeRailsTravel,
  type MeeshyEdgeRailSide,
  type MeeshyEdgeRailWidth,
  type MeeshyEdgeRailsVisibility,
} from './meeshy-edge-rails-recipe';

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));

type Vectors = {
  readonly recipe: Record<string, number | Record<string, number>>;
  readonly compactLength: readonly { readonly count: number; readonly dividers: number; readonly length: number }[];
  readonly labeledLength: readonly { readonly count: number; readonly foot: number; readonly header: boolean; readonly length: number }[];
  readonly labeledWidth: readonly { readonly lane: number; readonly width: number }[];
  readonly slideOffset: readonly { readonly side: MeeshyEdgeRailSide; readonly rtl: boolean; readonly edge: number; readonly safe: number; readonly offset: number }[];
  readonly capacity: readonly { readonly height: number; readonly labeled: boolean; readonly fits: number }[];
  readonly scrolls: readonly { readonly length: number; readonly band: number; readonly scrolls: boolean }[];
  readonly visibility: readonly { readonly visibility: MeeshyEdgeRailsVisibility; readonly opacity: number; readonly readByScreenReader: boolean; readonly servesTouch: boolean }[];
};

const vectors = JSON.parse(readFileSync(join(ROOT, 'docs', 'product', 'kit', 'K12-MeeshyEdgeRails.vectors.json'), 'utf8')) as Vectors;

describe('la recette des rails d’actions — les vecteurs de parité', () => {
  test('chaque mesure de la recette est celle du fichier de vecteurs, la cible tactile du web étant 44', () => {
    const { tapTarget, widths, padding, glyphGap, wordSize, wordLines, ...scalars } = vectors.recipe as Record<string, number> & {
      readonly tapTarget: { readonly web: number };
      readonly widths: Record<MeeshyEdgeRailWidth, number>;
      readonly padding: Record<MeeshyEdgeRailWidth, number>;
      readonly glyphGap: Record<MeeshyEdgeRailWidth, number>;
      readonly wordSize: Record<MeeshyEdgeRailWidth, number>;
      readonly wordLines: Record<MeeshyEdgeRailWidth, number>;
    };
    const recipe = MEESHY_EDGE_RAILS_RECIPE as unknown as Record<string, number>;
    for (const [name, value] of Object.entries(scalars)) expect([name, recipe[name]]).toEqual([name, value]);
    expect(MEESHY_EDGE_RAILS_RECIPE.tapTarget).toBe(tapTarget.web);
    expect(MEESHY_EDGE_RAILS_RECIPE.widths).toEqual(widths);
    expect(MEESHY_EDGE_RAILS_RECIPE.padding).toEqual(padding);
    expect(MEESHY_EDGE_RAILS_RECIPE.glyphGap).toEqual(glyphGap);
    expect(MEESHY_EDGE_RAILS_RECIPE.wordSize).toEqual(wordSize);
    expect(MEESHY_EDGE_RAILS_RECIPE.wordLines).toEqual(wordLines);
  });

  test('la longueur d’un rail court : n × 44 + (n − 1) × 6 + 10, un filet comptant pour un élément', () => {
    for (const row of vectors.compactLength) expect(meeshyEdgeRailsCompactLength(row.count, row.dividers)).toBe(row.length);
  });

  test('la longueur d’un rail libellé : 46 + n × 44 + (n − 1) × 4 + pied', () => {
    for (const row of vectors.labeledLength) expect(meeshyEdgeRailsLabeledLength({ count: row.count, footCount: row.foot, hasHeader: row.header })).toBe(row.length);
  });

  test('la largeur est élue par le couloir libre : 210 dès 250, 150 dès 166, sinon 112', () => {
    for (const row of vectors.labeledWidth) expect([row.lane, MEESHY_EDGE_RAILS_RECIPE.widths[meeshyEdgeRailsLabeledWidth(row.lane)]]).toEqual([row.lane, row.width]);
  });

  test('la translation d’un rail hors de l’écran va vers son bord, retournée en lecture de droite à gauche', () => {
    for (const row of vectors.slideOffset)
      expect(meeshyEdgeRailsSlideOffset({ side: row.side, isRightToLeft: row.rtl, edgeInset: row.edge, safeInset: row.safe })).toBe(row.offset);
  });

  test('sous « réduire les animations » rien ne se déplace : la translation du moment est nulle', () => {
    const base = { side: 'leading', isRightToLeft: false, edgeInset: 10, safeInset: 0 } as const;
    expect(meeshyEdgeRailsTravel({ ...base, isAway: true, reduceMotion: false })).toBe(-64);
    expect(meeshyEdgeRailsTravel({ ...base, isAway: true, reduceMotion: true })).toBe(0);
    expect(meeshyEdgeRailsTravel({ ...base, isAway: false, reduceMotion: false })).toBe(0);
  });

  test('la capacité : combien de boutons tiennent dans la hauteur donnée', () => {
    for (const row of vectors.capacity) expect([row.height, meeshyEdgeRailsCapacity(row.height, row.labeled)]).toEqual([row.height, row.fits]);
    expect(meeshyEdgeRailsCapacity(Number.NaN, false)).toBe(0);
  });

  test('un rail défile seulement s’il dépasse sa bande, d’un demi-point près', () => {
    for (const row of vectors.scrolls) expect([row.length, meeshyEdgeRailsScrolls(row.length, row.band)]).toEqual([row.length, row.scrolls]);
  });

  test('la visibilité : opacité, lecteur d’écran, toucher', () => {
    for (const row of vectors.visibility) {
      expect(meeshyEdgeRailsOpacity(row.visibility)).toBe(row.opacity);
      expect(meeshyEdgeRailsIsReadByScreenReader(row.visibility)).toBe(row.readByScreenReader);
      expect(meeshyEdgeRailsServesTouch(row.visibility)).toBe(row.servesTouch);
    }
  });

  test('les durées : 300 ms de sortie, 180 ms de grisé, un fondu de 150 ms sous « réduire les animations »', () => {
    expect(meeshyEdgeRailsSlideDuration(false)).toBe(300);
    expect(meeshyEdgeRailsSlideDuration(true)).toBe(150);
    expect(meeshyEdgeRailsDimDuration(false)).toBe(180);
    expect(meeshyEdgeRailsDimDuration(true)).toBe(150);
  });
});
