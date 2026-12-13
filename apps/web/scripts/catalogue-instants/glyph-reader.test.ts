/**
 * Le relevé relit un texte vectorisé (#23589) : on vectorise un texte connu
 * avec une police du catalogue, comme l'a fait le convertisseur, et le relevé
 * doit rendre ce texte, sa police, sa taille, sa place et son interlettrage.
 */
import { describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';

import { readableCatalogueFonts } from './fonts';
import { isCapsOnly, isTextPath, openReadableFont, readTextPath } from './glyph-reader';
import { typesetLine } from './rewrite';

type Run = { readonly glyphs: readonly { readonly path: { scale(x: number, y: number): { translate(x: number, y: number): { toSVG(): string } } } }[]; readonly positions: readonly { readonly xAdvance: number }[] };
type Font = { readonly unitsPerEm: number; getVariation(s: Record<string, number>): Font; layout(text: string): Run };
const fontkit = createRequire(import.meta.url)('fontkit') as { openSync(path: string): Font };

const fonts = readableCatalogueFonts();
const tables = fonts.map(openReadableFont);

const vectorize = (options: { readonly font: string; readonly text: string; readonly size: number; readonly x: number; readonly y: number; readonly spacing?: number }): string => {
  const font = fonts.find((f) => f.id === options.font);
  if (font === undefined) throw new Error(options.font);
  const opened = fontkit.openSync(font.file);
  const instance = font.weight === null ? opened : opened.getVariation({ wght: font.weight });
  const run = instance.layout(options.text);
  const scale = options.size / instance.unitsPerEm;
  return run.glyphs
    .reduce<{ readonly x: number; readonly d: string }>(
      (acc, glyph, i) => ({
        x: acc.x + (run.positions[i]?.xAdvance ?? 0) * scale + (options.spacing ?? 0),
        d: acc.d + glyph.path.scale(scale, -scale).translate(acc.x, options.y).toSVG(),
      }),
      { x: options.x, d: '' },
    )
    .d;
};

describe('le relevé relit un texte vectorisé', () => {
  test('il rend le texte, la police, la taille et la place', () => {
    const read = readTextPath(vectorize({ font: 'anton', text: 'J-3', size: 62, x: 80, y: 154 }), tables);
    expect(read?.text).toBe('J-3');
    expect(read?.font).toBe('anton');
    expect(read?.size).toBeCloseTo(62, 0);
    expect(read?.start).toBeCloseTo(80, 0);
    expect(read?.baseline).toBeCloseTo(154, 0);
  });

  test('il distingue les glyphes en miroir : « debout » n’est pas « bebout »', () => {
    expect(readTextPath(vectorize({ font: 'quicksand-700', text: 'debout', size: 17, x: 60, y: 190 }), tables)?.text).toBe('debout');
  });

  test('une capitale accentuée reste accentuée : « DÉCEMBRE »', () => {
    expect(readTextPath(vectorize({ font: 'quicksand-700', text: 'DÉCEMBRE', size: 16, x: 70, y: 68 }), tables)?.text).toBe('DÉCEMBRE');
  });

  test('un texte espacé a un interlettrage, pas des espaces', () => {
    const read = readTextPath(vectorize({ font: 'bebas-neue', text: 'TOKYO', size: 17, x: 70, y: 100, spacing: 4 }), tables);
    expect(read?.text).toBe('TOKYO');
    expect(read?.letterSpacing).toBeCloseTo(4, 0);
  });

  test('un texte espacé garde UNE espace entre ses mots', () => {
    const read = readTextPath(vectorize({ font: 'bebas-neue', text: 'GARE DE LYON', size: 17, x: 40, y: 100, spacing: 3 }), tables);
    expect(read?.text).toBe('GARE DE LYON');
  });

  test('les mots gardent leurs espaces', () => {
    expect(readTextPath(vectorize({ font: 'baloo2-800', text: 'Dans 5 min', size: 26, x: 40, y: 120 }), tables)?.text).toBe('Dans 5 min');
  });

  test('un « n » de Caveat n’est pas un « z » : leurs boîtes coïncident, leurs points non', () => {
    const caveat = fonts.find((f) => f.id === 'caveat-700') as (typeof fonts)[number];
    expect(readTextPath(typesetLine(caveat, 'bonjour', [60, 100, 180, 130]).d, tables)?.text).toBe('bonjour');
  });

  test('les guillemets et flèches d’un trajet se relisent : « Paris › Lyon »', () => {
    expect(readTextPath(vectorize({ font: 'baloo2-800', text: 'Paris › Lyon', size: 24, x: 30, y: 120 }), tables)?.text).toBe('Paris › Lyon');
  });

  test('un glyphe dont le convertisseur a retiré un point aligné se relit encore', () => {
    const quicksand = fonts.find((f) => f.id === 'quicksand-700') as (typeof fonts)[number];
    const segments = typesetLine(quicksand, 'DÉCEMBRE', [40, 100, 216, 130]).d.split(/(?=[MLQCZ])/);
    const lighter = [...segments.slice(0, 3), ...segments.slice(4)].join('');
    expect(readTextPath(lighter, tables)?.text).toBe('DÉCEMBRE');
  });

  test('une forme qui n’est pas un texte ne se relit pas', () => {
    expect(readTextPath('M10 10L50 10L50 12L10 12Z', tables)).toBeNull();
  });

  test('un tracé de texte se reconnaît à son segment nul, un dessin non', () => {
    expect(isTextPath('M94.8 155.1L94.8 155.1Q91.1 155.1 88.2 153.7Z')).toBe(true);
    expect(isTextPath('M25 39Q25 37 27 37L33 37Q35 37 35 39Z')).toBe(false);
  });

  test('une police sans minuscules propres se reconnaît : Bangers écrit « LYON », jamais « LYOn »', () => {
    const table = (id: string) => tables.find((t) => t.font.id === id) as (typeof tables)[number];
    expect(isCapsOnly(table('bangers'))).toBe(true);
    expect(isCapsOnly(table('luckiest-guy'))).toBe(true);
    expect(isCapsOnly(table('quicksand-700'))).toBe(false);
    expect(isCapsOnly(table('caveat-700'))).toBe(false);
  });
});
