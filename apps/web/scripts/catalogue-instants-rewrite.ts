/**
 * RÉÉCRIT LES LIGNES DE DONNÉE ILLISIBLES DES DESSINS DU CATALOGUE (#23596)
 * dans leur police servie (`catalogue-instants/rewrites.ts`), puis vérifie que
 * le relevé relit chacune : son texte, dans sa police. Une ligne qui ne se
 * relit pas arrête tout, sans rien écrire.
 *
 * Après lui : `bun scripts/catalogue-instants.ts` (l'index des Instants), puis
 * les films des dessins réécrits (`bun scripts/catalogue-films.ts --only <pack> --ids …`) et ceux des
 * Instants (`--instants`).
 *
 * Usage : `bun scripts/catalogue-instants-rewrite.ts [--dry]`
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CATALOGUE_FONTS, CATALOGUE_FONTS_DIR, readableCatalogueFonts } from './catalogue-instants/fonts';
import { isTextPath, openReadableFont, readTextPath } from './catalogue-instants/glyph-reader';
import { rewriteSvg, type TypesetFont } from './catalogue-instants/rewrite';
import { CATALOGUE_REWRITES } from './catalogue-instants/rewrites';

const CATALOGUE = fileURLToPath(new URL('../public/stickers/catalogue', import.meta.url));
const dry = process.argv.includes('--dry');

const fontOf = (id: string): TypesetFont => {
  const font = CATALOGUE_FONTS.find((candidate) => candidate.id === id);
  if (font === undefined) throw new Error(`police inconnue : ${id}`);
  return { file: join(CATALOGUE_FONTS_DIR, font.file), weight: font.weight };
};

const tables = readableCatalogueFonts().map(openReadableFont);
const fileOf = (id: string): string => {
  const [pack, ...name] = id.split('.');
  return join(CATALOGUE, 'svg', pack as string, `${name.join('.')}.svg`);
};
const textPaths = (svg: string): readonly string[] => [...new Set([...svg.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1] as string))].filter(isTextPath);
const same = (a: string, b: string): boolean => a.replace(/\s+/g, '') === b.replace(/\s+/g, '');

const unread = (svg: string, rewrites: (typeof CATALOGUE_REWRITES)[string]): readonly string[] => {
  const readings = textPaths(svg).flatMap((d) => {
    const reading = readTextPath(d, tables);
    return reading === null ? [] : [reading];
  });
  return rewrites.flatMap((rewrite) =>
    rewrite.rows.filter((row) => !readings.some((reading) => same(reading.text, row) && reading.font === rewrite.font)).map((row) => `« ${row} » (${rewrite.font})`),
  );
};

/**
 * Les décimales de l'original d'abord : le dessin garde son poids (un film du catalogue ne dépasse pas
 * 96 Ko). Un arrondi grossier fusionne parfois deux points d'un petit glyphe ; s'il ne se relit plus,
 * le dessin prend une décimale de plus, jusqu'à deux.
 */
const PRECISIONS: readonly (number | undefined)[] = [undefined, 1, 2];
const results = Object.entries(CATALOGUE_REWRITES).map(([id, rewrites]) => {
  const before = readFileSync(fileOf(id), 'utf8');
  const candidates = PRECISIONS.map((decimals) => rewriteSvg(before, rewrites, fontOf, decimals));
  const after = candidates.find((svg) => unread(svg, rewrites).length === 0) ?? (candidates.at(-1) as string);
  return { id, before, after, missing: unread(after, rewrites) };
});

const failures = results.filter((result) => result.missing.length > 0);
for (const failure of failures) console.error(`${failure.id} : ne se relit pas — ${failure.missing.join(', ')}`);
if (failures.length > 0) process.exit(1);

const changed = results.filter((result) => result.after !== result.before);
if (!dry) for (const result of changed) writeFileSync(fileOf(result.id), result.after);
console.log(`${results.length} dessins, ${changed.length} réécrits${dry ? ' (essai, rien d’écrit)' : ''} ; chaque ligne se relit dans sa police.`);
