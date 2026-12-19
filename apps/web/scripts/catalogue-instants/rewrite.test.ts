/**
 * Une ligne que le relevé ne relit pas est réécrite dans une police servie
 * (#23596). Ce que la réécriture promet : le relevé la relit, dans sa police
 * et avec son texte ; elle tient dans la boîte de l'original ; une ligne sur
 * deux rangées devient deux tracés ; rejouée, elle ne change plus rien.
 */
import { describe, expect, test } from 'bun:test';

import { pathDigest } from './blank';
import { readableCatalogueFonts } from './fonts';
import { openReadableFont, pathContours, readTextPath } from './glyph-reader';
import { decimalsOf, rewriteSvg, splitRows, typesetLine } from './rewrite';

const fonts = readableCatalogueFonts();
const tables = fonts.map(openReadableFont);
const fontOf = (id: string) => {
  const font = fonts.find((f) => f.id === id);
  if (font === undefined) throw new Error(id);
  return font;
};
const read = (d: string) => readTextPath(d, tables);
/** Un interlettrage large rend l'espace entre deux mots ambigu : comme l'outil, on compare sans les espaces. */
const squeezed = (d: string): string | undefined => read(d)?.text.replace(/\s+/g, '');
const inkBox = (d: string) => {
  const boxes = pathContours(d).map((contour) => contour.box);
  return [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
};
const svgOf = (d: string): string => `<svg viewBox="0 0 256 256"><path fill="#123" class="ink" d="${d}"/></svg>`;
const pathsOf = (svg: string): readonly string[] => [...svg.matchAll(/<path\b[^>]*?\sd="([^"]*)"[^>]*\/>/g)].map((m) => m[0]);

describe('une ligne réécrite se relit dans sa police', () => {
  const lines: readonly (readonly [font: string, text: string])[] = [
    ['caveat-700', 'Bienvenue'],
    ['permanent-marker', 'GRAND SOLEIL'],
    ['space-mono-700', 'CDG → DKR'],
    ['rock-salt', 'Novembre'],
  ];
  for (const [font, text] of lines) {
    test(`${font} : « ${text} »`, () => {
      const reading = read(typesetLine(fontOf(font), text, [40, 100, 216, 140]).d);
      expect(reading?.text).toBe(text);
      expect(reading?.font).toBe(font);
    });
  }

  test('sans alternative contextuelle : le « n » de Caveat devant un « f » reste un « n »', () => {
    expect(read(typesetLine(fontOf('caveat-700'), 'info', [60, 100, 196, 140]).d)?.text).toBe('info');
  });

  test('elle tient dans la boîte de l’original : à sa hauteur, centrée dans sa largeur', () => {
    const [left, top, right, bottom] = inkBox(typesetLine(fontOf('baloo2-800'), '10 min', [60, 100, 196, 140]).d) as [number, number, number, number];
    expect(top).toBeCloseTo(100, 0);
    expect(bottom).toBeCloseTo(140, 0);
    expect(left).toBeGreaterThanOrEqual(59);
    expect(right).toBeLessThanOrEqual(197);
    expect((left + right) / 2).toBeCloseTo(128, 0);
  });

  test('elle garde les décimales qu’on lui donne', () => {
    expect(decimalsOf(typesetLine(fontOf('anton'), 'J-3', [60, 100, 196, 140], 1).d)).toBe(1);
    expect(decimalsOf('M10 20L10 20Q11.25 3 4.5 6Z')).toBe(2);
    expect(decimalsOf('M10 20L10 20Q11 3 4 6Z')).toBe(0);
  });
});

describe('une ligne sur deux rangées devient deux tracés', () => {
  const twoRows = (): string =>
    typesetLine(fontOf('baloo2-800'), 'dans', [80, 60, 176, 100]).d + typesetLine(fontOf('baloo2-800'), '10 min', [60, 120, 196, 160]).d;

  test('la coupure passe entre les rangées', () => {
    const rows = splitRows(twoRows(), 2);
    expect(rows.map((row) => squeezed(row.d))).toEqual(['dans', '10min']);
    expect(rows[0]?.box[3]).toBeLessThan(rows[1]?.box[1] as number);
  });

  test('le SVG réécrit porte un élément par rangée, aux attributs de l’original', () => {
    const before = twoRows();
    const after = rewriteSvg(svgOf(before), [{ digest: pathDigest(before), rows: ['Pluie', 'à 18 h'], font: 'quicksand-700' }], fontOf);
    const paths = pathsOf(after);
    expect(paths).toHaveLength(2);
    expect(paths.every((path) => path.startsWith('<path fill="#123" class="ink" d="'))).toBe(true);
    expect(paths.map((path) => squeezed((/\sd="([^"]*)"/.exec(path) as RegExpExecArray)[1] as string))).toEqual(['Pluie', 'à18h']);
  });
});

describe('la réécriture se rejoue sans effet', () => {
  test('un tracé déjà réécrit n’a plus l’empreinte désignée : le SVG ne change plus', () => {
    const original = typesetLine(fontOf('anton'), 'LYON', [60, 100, 196, 140]).d;
    const rewrites = [{ digest: pathDigest(original), rows: ['LYON'], font: 'bebas-neue' }];
    const once = rewriteSvg(svgOf(original), rewrites, fontOf);
    expect(once).not.toBe(svgOf(original));
    expect(rewriteSvg(once, rewrites, fontOf)).toBe(once);
  });

  test('un dessin sans le tracé désigné reste tel quel', () => {
    const svg = svgOf('M10 10L50 10L50 12L10 12Z');
    expect(rewriteSvg(svg, [{ digest: 'ffffffff', rows: ['X'], font: 'anton' }], fontOf)).toBe(svg);
  });
});
