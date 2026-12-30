import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { RELATION_LEVELS, type RelationLevel } from '@meeshy/shared/types/relation';

import { AvatarCircleBadge } from '@/components/avatar-circle-badge';

import { relationLevelIcon, relationLevelInk, relationLevelTint } from './level-labels';

/**
 * LE SANG EST ROUGE SANG, LA FLAMME DU PROCHE VA DU JAUNE AU ROUGE, ET L'INDIGO N'Y REVIENT PAS (#20532, iso
 * `CircleLevelPaint` iOS et `circleBadgeStyle` Android). Une seule source : `level-labels.ts`, et la feuille de la pastille.
 */

const PAINTED = ['BLOOD', 'CLOSE'] as const;
const BRAND = /brand|indigo|primary|white/i;
const TOKENS = new URL('../../../../../packages/design-tokens/', import.meta.url).pathname;
const SRC = new URL('../../', import.meta.url).pathname;

const tokenIn = (sheets: readonly string[], name: string): string => {
  const declared = sheets.map((sheet) => readFileSync(join(TOKENS, sheet), 'utf8').match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]?.trim()).find((value) => value !== undefined);
  if (declared === undefined) throw new Error(`jeton introuvable : ${name}`);
  const next = declared.match(/^var\((--[\w-]+)\)$/)?.[1];
  return next === undefined ? declared : tokenIn(sheets, next);
};

const channel = (hex: string, at: number): number => {
  const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string): number => 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
const contrast = (first: string, second: string): number => {
  const [low = 0, high = 0] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
};
const resolved = (color: string, sheets: readonly string[]): string => (color.startsWith('var(') ? tokenIn(sheets, color.slice(4, -1).replace('--color-error', '--color-danger')) : color);

const css = readFileSync(join(SRC, 'styles/circle-badge.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** Le disque que la feuille pose sous la pastille d'un niveau ; `undefined` : la marque. */
const plateOf = (level: RelationLevel): string | undefined =>
  [...css.matchAll(/([^{}]+)\{\s*--circle-plate:\s*([^;]+);/g)].find(([, selector = '']) => selector.includes(`[data-avatar-circle='${level}']`))?.[2]?.trim();

const badge = (level: RelationLevel): string => renderToStaticMarkup(<AvatarCircleBadge circle={{ level, icon: relationLevelIcon(level), spoken: level }} size={44} />);

describe('la couleur propre du Sang et du Proche', () => {
  test('le Sang est rouge sang, le Proche est de la couleur du feu ; aucun autre niveau n’a la sienne', () => {
    expect(relationLevelTint('BLOOD')).toBe('var(--ios-error-strong)');
    expect(relationLevelTint('CLOSE')).toBe('var(--ios-state-ephemeral)');
    expect(RELATION_LEVELS.filter((level) => plateOf(level) !== undefined).toSorted()).toEqual([...PAINTED].toSorted());
  });

  test('ni leur disque, ni leur teinte, ni leur encre ne reprennent l’indigo, la marque ou le blanc', () => {
    for (const level of PAINTED) {
      expect([plateOf(level), relationLevelTint(level), relationLevelInk(level)].filter((color) => color === undefined || BRAND.test(color))).toEqual([]);
    }
  });

  test('sur l’avatar, le glyphe repose sur un disque sombre où sa couleur ressort ; les autres niveaux gardent la marque', () => {
    for (const level of PAINTED) {
      expect(badge(level)).toContain(`data-avatar-circle="${level}"`);
      expect(badge(level)).toContain('background-color:var(--circle-plate, var(--color-ios-brand))');
      expect(badge(level)).toContain(`data-drawn-glyph="${relationLevelIcon(level)}"`);
      expect(contrast(resolved(relationLevelTint(level), ['ios.css']), plateOf(level) ?? '#ffffff')).toBeGreaterThanOrEqual(3);
    }
    expect(plateOf('FRIEND')).toBeUndefined();
  });

  test('l’encre d’un niveau tient 4,5:1 sur la surface, en clair comme en sombre', () => {
    for (const [scheme, surface] of [['light.css', '#ffffff'], ['dark.css', '#09090b']] as const) {
      for (const level of PAINTED) expect(contrast(resolved(relationLevelInk(level), [scheme, 'ios.css']), surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('la flamme vacille, et elle seule ; « Réduire les animations » la laisse immobile', () => {
    const still = css.slice(css.indexOf('prefers-reduced-motion: no-preference'));
    expect(css.indexOf('prefers-reduced-motion: no-preference')).toBeGreaterThan(-1);
    expect(css.slice(0, css.indexOf('@media'))).not.toContain('animation');
    expect(still).toContain('animation:');
    expect([...still.matchAll(/([^{}]+)\{[^{}]*animation:/g)].map(([, selector = '']) => selector.trim())).toEqual(["[data-avatar-circle='CLOSE']::before"]);
    expect(still).not.toContain('infinite');
  });
});

describe('une seule source', () => {
  const sources = (directory: string): readonly string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return sources(path);
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
    });

  test('un seul fichier range une couleur sous BLOOD ou CLOSE', () => {
    const local = /\b(?:BLOOD|CLOSE)\b['"]?\s*:\s*[`'"](?:var\(|#|rgb|color-mix)/;
    const offenders = sources(SRC).filter((path) => local.test(readFileSync(path, 'utf8'))).map((path) => path.slice(SRC.length));
    expect(offenders).toEqual(['lib/relations/level-labels.ts']);
    expect(local.test("CLOSE: 'var(--color-ios-brand)'")).toBe(true);
  });
});
