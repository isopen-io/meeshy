/**
 * LE NOYAU DE STICKERS EMBARQUÉ, publié (#23101) — `embedded-core.json` nomme
 * les stickers que les applications portent dans leur paquet, et pour chacun
 * les fichiers de chaque forme (image au web, film sur iOS). La loi de
 * sélection est `@meeshy/shared/utils/sticker-embedded-core` ; ce module ne
 * fait que mesurer le disque et écrire le fichier.
 *
 * Un sticker n'entre que s'il a TOUTES ses formes : iOS dessine le film, et
 * sans film n'afficherait que l'emoji ; le web dessine l'image.
 *
 * Un octet se compte COMPRESSÉ pour un texte (SVG, JSON : gzip -9, ce que le
 * réseau et l'archive de l'application transportent) et BRUT pour un film
 * (`.lottie`, déjà une archive).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { STICKER_CATALOGUE_LANGUAGES, type StickerCatalogueEntry } from '@meeshy/shared/types/sticker-catalogue';
import {
  STICKER_EMBEDDED_CORE_BUDGET_BYTES,
  STICKER_EMBEDDED_CORE_VERSION,
  isStickerEmbeddedCoreEligible,
  selectStickerEmbeddedCore,
  stickerEmbeddedCoreAssets,
  type StickerEmbeddedCoreBytes,
} from '@meeshy/shared/utils/sticker-embedded-core';

export type EmbeddedCoreSticker = { readonly id: string; readonly svg: readonly string[]; readonly film: readonly string[] };

export type EmbeddedCore = {
  readonly version: number;
  readonly budget: number;
  readonly bytes: StickerEmbeddedCoreBytes;
  readonly shared: { readonly svg: readonly string[]; readonly film: readonly string[] };
  readonly stickers: readonly EmbeddedCoreSticker[];
};

export const SHARED_DOCS = ['core.json', ...STICKER_CATALOGUE_LANGUAGES.map((lang) => `${lang}.json`)] as const;
export const SHARED_FILM_DOCS = [...SHARED_DOCS, 'films.json'] as const;

export const measuredBytes = (catalogue: string, path: string): number => {
  const bytes = readFileSync(join(catalogue, path));
  return path.endsWith('.lottie') ? bytes.length : gzipSync(bytes, { level: 9 }).length;
};

const sum = (catalogue: string, paths: readonly string[]): number => paths.reduce((total, path) => total + measuredBytes(catalogue, path), 0);

const present = (catalogue: string, paths: readonly string[]): readonly string[] => paths.filter((path) => existsSync(join(catalogue, path)));

const readEntries = (catalogue: string): readonly StickerCatalogueEntry[] =>
  (JSON.parse(readFileSync(join(catalogue, 'core.json'), 'utf8')) as { readonly stickers: readonly StickerCatalogueEntry[] }).stickers;

export function embeddedCore(catalogue: string): EmbeddedCore {
  const stickers = readEntries(catalogue)
    .filter(isStickerEmbeddedCoreEligible)
    .flatMap((entry) => {
      const assets = stickerEmbeddedCoreAssets(entry);
      const svg = present(catalogue, assets.svg);
      const film = present(catalogue, assets.film);
      return svg.length === assets.svg.length && film.length === assets.film.length ? [{ entry, svg, film }] : [];
    });
  const fixed = { svg: sum(catalogue, SHARED_DOCS), film: sum(catalogue, SHARED_FILM_DOCS) };
  const selection = selectStickerEmbeddedCore({
    candidates: stickers.map(({ entry, svg, film }) => ({
      id: entry.id,
      mood: entry.m,
      pack: entry.f,
      bytes: { svg: sum(catalogue, svg), film: sum(catalogue, film) },
    })),
    fixed,
    budget: STICKER_EMBEDDED_CORE_BUDGET_BYTES,
  });
  const byId = new Map(stickers.map((sticker) => [sticker.entry.id, sticker]));
  return {
    version: STICKER_EMBEDDED_CORE_VERSION,
    budget: STICKER_EMBEDDED_CORE_BUDGET_BYTES,
    bytes: selection.bytes,
    shared: { svg: [...SHARED_DOCS], film: [...SHARED_FILM_DOCS] },
    stickers: selection.ids.flatMap((id) => {
      const sticker = byId.get(id);
      return sticker === undefined ? [] : [{ id, svg: sticker.svg, film: sticker.film }];
    }),
  };
}

export const serializeEmbeddedCore = (core: EmbeddedCore): string =>
  `{\n  "version": ${core.version},\n  "budget": ${core.budget},\n  "bytes": ${JSON.stringify(core.bytes)},\n  "shared": ${JSON.stringify(core.shared)},\n  "stickers": [\n${core.stickers
    .map((sticker) => `    ${JSON.stringify(sticker)}`)
    .join(',\n')}\n  ]\n}\n`;

export const embeddedCoreBytesOnDisk = (catalogue: string, core: EmbeddedCore): StickerEmbeddedCoreBytes => ({
  svg: sum(catalogue, core.shared.svg) + sum(catalogue, core.stickers.flatMap((sticker) => sticker.svg)),
  film: sum(catalogue, core.shared.film) + sum(catalogue, core.stickers.flatMap((sticker) => sticker.film)),
});
