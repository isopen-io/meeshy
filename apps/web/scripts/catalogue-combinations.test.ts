/**
 * LE TÉMOIN DE LA TABLE PUBLIÉE DES COMBINAISONS (#22858) — iOS lit
 * `combinations.json` pour réunir deux moitiés de sticker ; le web lit les
 * mêmes combinaisons dans `core.json`. Ce témoin rougit quand le fichier
 * publié ne dit plus ce que le catalogue déclare, ou qu'une fusion n'a pas de
 * film à montrer.
 *
 * Le remède : `bun scripts/catalogue-combinations.ts`.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { stickerCombinationTable } from '@meeshy/shared/utils/sticker-combinations';

import { COMBINATIONS_FILE, catalogueCombinations, serializeCombinations } from './sticker-lottie/combination-index';
import { readFilmIndex } from './sticker-lottie/film-index';

const CATALOGUE = fileURLToPath(new URL('../public/stickers/catalogue', import.meta.url));
const declared = catalogueCombinations(CATALOGUE);
const films = readFilmIndex(CATALOGUE).films;
const hasFilm = (templateId: string): boolean => {
  const [prefix = '', dir = '', name = ''] = templateId.split('.');
  return prefix === 'cat' && films[dir]?.[name] !== undefined;
};

describe('la table publiée des combinaisons de stickers', () => {
  test('le fichier publié est exactement ce que le catalogue déclare', () => {
    expect(readFileSync(join(CATALOGUE, COMBINATIONS_FILE), 'utf8')).toBe(serializeCombinations(declared));
  });

  test('le catalogue déclare au moins une combinaison, et la table les admet toutes', () => {
    const table = stickerCombinationTable(declared);
    expect(declared.length).toBeGreaterThan(0);
    expect(table.refused).toEqual([]);
    expect(table.combinations).toEqual([...declared]);
  });

  test('chaque fusion et chaque moitié a un film : le client natif a de quoi les montrer', () => {
    const missing = declared.flatMap(({ a, b, fusion }) => [a, b, fusion]).filter((templateId) => !hasFilm(templateId));
    expect(missing).toEqual([]);
  });
});
