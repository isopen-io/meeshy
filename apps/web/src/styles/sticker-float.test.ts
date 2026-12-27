import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, ' ');

const SHEET = `\n${stripComments(read('./sticker-float.css'))}`;

const blockOf = (selector: string): string => {
  const start = SHEET.indexOf(`\n${selector} {`);
  if (start < 0) return '';
  return SHEET.slice(start, SHEET.indexOf('}', start));
};

const declaration = (block: string, property: string): string | undefined =>
  new RegExp(`(?:^|[;{\\s])${property}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim();

describe('sticker-float.css — un sticker pâle garde sa découpe sur une page claire (#26370)', () => {
  test('le contour est une ombre sans décalage, plus fine qu’un pixel', () => {
    const edge = declaration(blockOf(':root'), '--sticker-cutout-edge') ?? '';
    const [, x, y, blur] = /^drop-shadow\((\S+) (\S+) ([\d.]+)px /.exec(edge) ?? [];
    expect([x, y]).toEqual(['0', '0']);
    expect(Number(blur)).toBeGreaterThan(0);
    expect(Number(blur)).toBeLessThan(1);
  });

  test('en thème clair le contour se pose AVANT l’ombre du flottement, dans un seul filtre', () => {
    expect(declaration(blockOf(':root.light [data-sticker-open]'), 'filter')).toBe('var(--sticker-cutout-edge) var(--sticker-float-shadow)');
  });

  test('hors thème clair le sticker ne porte que l’ombre du flottement', () => {
    expect(declaration(blockOf('[data-sticker-open]'), 'filter')).toBe('var(--sticker-float-shadow)');
    expect(SHEET.match(/--sticker-cutout-edge\)/g)).toHaveLength(1);
  });

  test('la feuille est chargée par le composant qui dessine le sticker lu', () => {
    const host = read('../components/message-body-blocks.tsx');
    expect(host).toContain("import '@/styles/sticker-float.css';");
    expect(host).toContain('data-sticker-open');
  });
});
