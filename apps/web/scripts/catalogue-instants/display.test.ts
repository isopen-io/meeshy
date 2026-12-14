import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { catalogueInstantDisplayLit } from '@meeshy/shared/types/sticker-catalogue-instants';

import type { Disc, Point, Polygon } from './clock';
import { displayOf } from './display';

const SVG = fileURLToPath(new URL('../../public/stickers/catalogue/svg/fait-main', import.meta.url));

/** Les segments et les points d'un afficheur publié, dans le repère du dessin (sa rotation appliquée). */
function shapesOf(name: string): { readonly polygons: readonly Polygon[]; readonly discs: readonly Disc[] } {
  const svg = readFileSync(join(SVG, `${name}.svg`), 'utf8');
  const angle = (Number(/rotate\((-?[\d.]+) 120 120\)/.exec(svg)?.[1] ?? 0) * Math.PI) / 180;
  const turn = ([x, y]: Point): Point => [120 + (x - 120) * Math.cos(angle) - (y - 120) * Math.sin(angle), 120 + (x - 120) * Math.sin(angle) + (y - 120) * Math.cos(angle)];
  const polygons = [...svg.matchAll(/<path d="(M[^"]*Z)" fill="(#[0-9a-f]{6})" stroke/g)].map(([, d = '', fill = '']) => {
    const numbers = (d.match(/-?[\d.]+/g) ?? []).map(Number);
    const points = numbers.flatMap((n, i) => (i % 2 === 0 ? [turn([n, numbers[i + 1] as number])] : []));
    return { d, points, layer: { fill, stroke: fill, sw: 1, opacity: 1 }, animated: ['boil'], spins: false };
  });
  const discs = [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)" fill="(#[0-9a-f]{6})"/g)].map(([, cx, cy, r, fill = '']) => {
    const [x, y] = turn([Number(cx), Number(cy)]);
    return { cx: x, cy: y, r: Number(r), fill };
  });
  return { polygons, discs };
}

const digest = (d: string): string => d.slice(1, 9);
const lit = (shown: { readonly digits: readonly (readonly { readonly pd: string | null }[])[] }): readonly (readonly boolean[])[] =>
  shown.digits.map((digit) => digit.map((segment) => segment.pd !== null));

describe('un afficheur à segments (#23630)', () => {
  test('« 23:59 » : les 21 segments dessinés écrivent l’heure du titre, et les 7 éteints sont reconstitués', () => {
    const { polygons, discs } = shapesOf('heure-segments-4');
    const found = displayOf('Heure · segments · 23:59', polygons, discs, 'ligne.1', digest);
    expect(found?.display.text).toBe('23:59');
    expect(found?.animated).toEqual(['boil']);
    const shown = found?.display ?? { digits: [] };
    expect(lit(shown)).toEqual(catalogueInstantDisplayLit({ slot: 'ligne.1', text: '23:59', layers: [], digits: shown.digits }, undefined));
    expect(lit(shown).flat().filter(Boolean)).toHaveLength(21);
  });

  test('« 12:00 » : le « 1 », sans segment horizontal, prend sa place à un pas de son voisin', () => {
    const { polygons, discs } = shapesOf('heure-segments-5');
    const shown = displayOf('Heure · segments · 12:00', polygons, discs, 'ligne.1', digest)?.display;
    expect(shown === undefined ? null : lit(shown).map((digit) => digit.map(Number).join(''))).toEqual(['0110000', '1101101', '1111110', '1111110']);
  });

  test('une position reconstituée tombe là où le dessin la mettrait : le « a » éteint du « 1 » prolonge la ligne des autres « a »', () => {
    const { polygons, discs } = shapesOf('heure-segments-5');
    const digits = displayOf('Heure · segments · 12:00', polygons, discs, 'ligne.1', digest)?.display.digits ?? [];
    const center = (digit: number): Point => {
      const points = digits[digit]?.[0]?.points ?? [];
      return [points.reduce((sum, [x]) => sum + x, 0) / Math.max(1, points.length), points.reduce((sum, [, y]) => sum + y, 0) / Math.max(1, points.length)];
    };
    const [[x1, y1], [x3, y3], [x0, y0]] = [center(1), center(3), center(0)];
    expect(Math.abs(y1 + ((y3 - y1) * (x0 - x1)) / (x3 - x1) - y0)).toBeLessThan(3);
    expect(x1 - x0).toBeGreaterThan(35);
  });

  test('un titre que les segments n’écrivent pas, ou sans heure, n’est pas un afficheur', () => {
    const { polygons, discs } = shapesOf('heure-segments-4');
    expect(displayOf('Heure · segments · 23:58', polygons, discs, 'ligne.1', digest)).toBeNull();
    expect(displayOf('Heure · segments', polygons, discs, 'ligne.1', digest)).toBeNull();
    expect(displayOf('Heure · segments · 23:59', polygons, [], 'ligne.1', digest)).toBeNull();
  });
});
