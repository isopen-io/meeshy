/**
 * LA TABLE PUBLIÉE DES COMBINAISONS DE STICKERS (#22858) —
 * `public/stickers/catalogue/combinations.json`, que les clients natifs
 * téléchargent pour savoir quels stickers se réunissent, sans charger le
 * catalogue entier. Elle se TIRE de `core.json` (`u: { key, role }`) : le
 * catalogue reste la source, ce fichier n'en est qu'une projection.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { stickerCombinationsOfCatalogue, type StickerCombination } from '@meeshy/shared/utils/sticker-combinations';

export const COMBINATIONS_FILE = 'combinations.json';
export const COMBINATIONS_VERSION = 1;

type CatalogueCore = { readonly stickers: Parameters<typeof stickerCombinationsOfCatalogue>[0] };

export const catalogueCombinations = (catalogue: string): readonly StickerCombination[] =>
  stickerCombinationsOfCatalogue((JSON.parse(readFileSync(join(catalogue, 'core.json'), 'utf8')) as CatalogueCore).stickers);

export const serializeCombinations = (combinations: readonly StickerCombination[]): string =>
  `{\n  "version": ${COMBINATIONS_VERSION},\n  "combinations": [\n${combinations
    .map(({ key, a, b, fusion }) => `    ${JSON.stringify({ key, a, b, fusion })}`)
    .join(',\n')}\n  ]\n}\n`;
