import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { meeshyColorDotEquals, meeshyColorDotFillStyle, meeshyColorDotsRecipe, meeshyColorDotsGlyphInk, meeshyColorDotsHairline, meeshyColorDotsRing, meeshyColorDotsWords } from './meeshy-color-dots-recipe';

const vectors = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../docs/product/kit/K07-MeeshyColorDots.vectors.json', import.meta.url)), 'utf8')) as {
  readonly layout: readonly { readonly count: number; readonly available: number; readonly cell: number; readonly size: 's28' | 's32'; readonly layout: 'wrap' | 'row'; readonly rows: readonly number[]; readonly scrolls: boolean; readonly width: number; readonly height: number }[];
  readonly ringStates: readonly { readonly selected: boolean; readonly pressed: boolean; readonly opacity: number; readonly scale: number }[];
  readonly hairline: readonly { readonly hovered: boolean; readonly increasedContrast: boolean; readonly opacity: number }[];
  readonly names: readonly { readonly name: string | null; readonly index: number; readonly total: number; readonly locale: string; readonly said: string }[];
  readonly opacity: { readonly disabled: number; readonly pressedRing: number; readonly hairline: number; readonly hairlineEmphasis: number };
  readonly ring: { readonly gap: number; readonly width: number; readonly enterScale: number; readonly animationMs: number };
  readonly ink: readonly { readonly tone: 'plain' | 'deep' | 'onLight' | 'theme'; readonly ink: 'onMedia' | 'themeInk' }[];
  readonly fadeStart: number;
  readonly sizes: readonly { readonly size: 's28' | 's32'; readonly diameter: number }[];
  readonly tapTarget: { readonly web: number };
};

const sizeOf = (size: 's28' | 's32'): 28 | 32 => (size === 's28' ? 28 : 32);

describe('la recette de K07 face aux vecteurs de la fiche', () => {
  test('la disposition rejoue les lignes et les dimensions de la planche, cellule de 44', () => {
    for (const vector of vectors.layout.filter((entry) => entry.count > 0)) {
      const recipe = meeshyColorDotsRecipe({ count: vector.count, available: vector.available, size: sizeOf(vector.size), layout: vector.layout, tone: 'deep' });
      expect(recipe.cell).toBe(vector.cell);
      expect(recipe.rows).toEqual(vector.rows);
      expect(recipe.scrolls).toBe(vector.scrolls);
      expect(recipe.size).toEqual({ width: vector.width, height: vector.height });
    }
  });

  test('une liste vide n’a ni ligne ni taille', () => {
    expect(meeshyColorDotsRecipe({ count: 0, available: 342, size: 28, layout: 'wrap', tone: 'deep' })).toMatchObject({ rows: [], size: { width: 0, height: 0 }, scrolls: false });
  });

  test('le cercle de la courante : vide de 2, trait de 2, entrée à 0,8', () => {
    expect(meeshyColorDotsRing({ isSelected: true, isPressed: false })).toEqual({ opacity: 1, scale: 1 });
    expect(meeshyColorDotsRing({ isSelected: false, isPressed: true })).toEqual({ opacity: vectors.opacity.pressedRing, scale: 1 });
    expect(meeshyColorDotsRing({ isSelected: false, isPressed: false })).toEqual({ opacity: 0, scale: vectors.ring.enterScale });
    expect(meeshyColorDotsRecipe({ count: 1, available: 100, size: 28, layout: 'wrap', tone: 'deep' }).ringDiameter).toBe(28 + 2 * (vectors.ring.gap + vectors.ring.width));
  });

  test('le filet : 25 % au repos, 60 % au survol ou en contraste accru', () => {
    for (const row of vectors.hairline) {
      expect(meeshyColorDotsHairline({ isHovered: row.hovered, increasedContrast: row.increasedContrast })).toBe(row.opacity);
    }
    expect(meeshyColorDotsRing({ isSelected: false, isPressed: false }).opacity).toBe(0);
    expect(vectors.opacity.disabled).toBe(0.4);
  });

  test('l’encre suit les quatre tons de K01 : celle du thème sur « theme », celle du média ailleurs', () => {
    for (const row of vectors.ink) {
      expect(meeshyColorDotsRecipe({ count: 1, available: 100, size: 28, layout: 'wrap', tone: row.tone }).ink).toBe(row.ink === 'themeInk' ? 'theme' : 'media');
    }
  });

  test('cible de 44 pour les deux tailles ; les valeurs du cercle, du filet et de l’estompe viennent des vecteurs', () => {
    for (const entry of vectors.sizes) {
      const recipe = meeshyColorDotsRecipe({ count: 3, available: 300, size: entry.diameter as 28 | 32, layout: 'wrap', tone: 'deep' });
      expect(recipe.cell).toBe(vectors.tapTarget.web);
      expect(recipe.diameter).toBe(entry.diameter);
      expect(recipe.motion).toEqual({
        ringEnterScale: vectors.ring.enterScale,
        ringAnimationMs: vectors.ring.animationMs,
        pressedRing: vectors.opacity.pressedRing,
        hairline: vectors.opacity.hairline,
        hairlineEmphasis: vectors.opacity.hairlineEmphasis,
        disabled: vectors.opacity.disabled,
        fadeStart: vectors.fadeStart,
      });
    }
  });

  test('deux pastilles égales en valeurs sont égales, même portées par deux objets', () => {
    const glyph = 'A';
    expect(meeshyColorDotEquals({ id: 'a', fill: { solid: 'var(--ios-error)' }, name: 'Rouge' }, { id: 'a', fill: { solid: 'var(--ios-error)' }, name: 'Rouge' })).toBe(true);
    expect(meeshyColorDotEquals({ id: 'a', fill: { gradient: ['x', 'y'] }, glyph }, { id: 'a', fill: { gradient: ['x', 'y'] }, glyph })).toBe(true);
    expect(meeshyColorDotEquals({ id: 'a', fill: 'hollow', data: { 'data-k': '1' } }, { id: 'a', fill: 'hollow', data: { 'data-k': '1' } })).toBe(true);
    expect(meeshyColorDotEquals({ id: 'a', fill: { solid: 'x' } }, { id: 'a', fill: { solid: 'y' } })).toBe(false);
    expect(meeshyColorDotEquals({ id: 'a', fill: { gradient: ['x', 'y'] } }, { id: 'a', fill: { gradient: ['x'] } })).toBe(false);
    expect(meeshyColorDotEquals({ id: 'a', fill: 'hollow', name: 'Aucun' }, { id: 'a', fill: 'hollow', name: 'Rien' })).toBe(false);
    expect(meeshyColorDotEquals({ id: 'a', fill: 'hollow', data: { 'data-k': '1' } }, { id: 'a', fill: 'hollow', data: { 'data-k': '2' } })).toBe(false);
  });

  test('le glyphe prend l’encre la plus contrastée, au moins 4,0 : blanc sur sombre, indigo sur clair', () => {
    expect(meeshyColorDotsGlyphInk({ solid: '#0b0b12' })).toBe('on-media');
    expect(meeshyColorDotsGlyphInk({ solid: '#ffd319' })).toBe('indigo');
    expect(meeshyColorDotsGlyphInk({ gradient: ['#ffd319', '#0b0b12'] })).toBe('on-media');
    expect(meeshyColorDotsGlyphInk('hollow')).toBe('group');
  });

  test('un dégradé se peint du bord gauche au bord droit, sans se refléter en RTL', () => {
    expect(meeshyColorDotFillStyle({ gradient: ['a', 'b'] })).toEqual({ background: 'linear-gradient(90deg, a, b)' });
    expect(meeshyColorDotFillStyle('hollow')).toEqual({ background: 'transparent' });
  });

  test('le nom dit suit les vecteurs : le nom de l’hôte, sinon la position en chiffres', () => {
    for (const row of vectors.names) {
      const said = meeshyColorDotsWords({ name: row.name, index: row.index, total: row.total, locale: row.locale, words: { position: (position, total) => `${row.locale === 'en' ? 'Color' : 'Couleur'} ${position} ${row.locale === 'en' ? 'of' : 'sur'} ${total}` } });
      expect(said).toBe(row.said);
    }
  });
});
