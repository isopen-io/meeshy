/**
 * L'INDEX DES FILMS HÉRITÉS (#23144) — ce que la toile 512 remet aux
 * manifestes des packs Meeshy (C2b) : pour chaque identité que les messages
 * portent aujourd'hui (`cat.<dossier>.<nom>`, `mee.<id>`), dans chaque langue
 * où elle est dessinée (`*` quand le dessin n'en dépend pas), l'actif publié.
 * Une entrée porte :
 *
 * - `src`, `sha256`, `bytes` : un fichier du magasin adressé par contenu de
 *   la passerelle, `services/gateway/assets/packs/<sha16>.lottie`
 *   (`stickerAssetFile`, l'adresse que les manifestes servent) ;
 * - `source` : l'empreinte (seize caractères) du `.lottie` d'origine, celle
 *   que l'index du catalogue annonce. Un film d'origine changé sans
 *   conversion ne lui correspond plus, et le témoin rougit.
 *
 * `toolchain` dit avec quoi les octets ont été écrits : un rejeu sous un
 * autre fflate peut compresser autrement, et l'index dit pourquoi.
 *
 * La forme suit celle de l'index des WebP du catalogue (`sticker-webp`), que
 * le même lot des manifestes lit : une entrée par ligne, triées par identité
 * puis par langue, et un seul lecteur, champ par champ, sans champ inconnu.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import * as z from 'zod/mini';

import { PACK_LANGUAGES } from '@meeshy/shared/types/content-pack';
import { STICKER_ASSET_MAX_BYTES, stickerAssetFile } from '@meeshy/shared/types/sticker-pack-revision';
import { STICKER_VARIANT_ANY_LANGUAGE } from '@meeshy/shared/types/sticker-ref';

import type { FilmConversion } from './convert';
import { PUBLICATION_CANVAS } from './rescale';

export const LEGACY_FILMS_FILE = fileURLToPath(new URL('./legacy-films.json', import.meta.url));

const SHA256 = /^[0-9a-f]{64}$/;
const SOURCE = /^[0-9a-f]{16}$/;
const LEGACY_ID = /^(?:cat\.[a-z0-9-]+|mee)\.[a-z0-9-]+$/;

/** L'adresse d'un film au magasin des packs : celle que sert un manifeste. */
export const legacyFilmAsset = (entry: { readonly sha256: string }): string => stickerAssetFile({ sha256: entry.sha256, format: 'lottie' });

const entrySchema = z
  .strictObject({
    id: z.string().check(z.regex(LEGACY_ID)),
    lang: z.enum([...PACK_LANGUAGES, STICKER_VARIANT_ANY_LANGUAGE]),
    src: z.string(),
    sha256: z.string().check(z.regex(SHA256)),
    bytes: z.int().check(z.minimum(1), z.maximum(STICKER_ASSET_MAX_BYTES.lottie)),
    source: z.string().check(z.regex(SOURCE)),
  })
  .check(z.refine((entry) => entry.src === legacyFilmAsset(entry), { path: ['src'] }));

const indexSchema = z.strictObject({
  version: z.literal(1),
  size: z.literal(PUBLICATION_CANVAS),
  toolchain: z.strictObject({ fflate: z.string() }),
  count: z.int().check(z.minimum(0)),
  films: z.array(entrySchema),
});

export type LegacyFilmEntry = z.infer<typeof entrySchema>;
export type LegacyFilmIndex = z.infer<typeof indexSchema>;
export type LegacyFilmToolchain = LegacyFilmIndex['toolchain'];

export type LegacyFilmIndexReading = { readonly ok: true; readonly index: LegacyFilmIndex } | { readonly ok: false; readonly problems: readonly string[] };

type Keyed = { readonly id: string; readonly lang: string };

const keyOf = (entry: Keyed): string => `${entry.id} ${entry.lang}`;

const byKey = (a: Keyed, b: Keyed): number => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0);

/** L'index des films convertis ; un film refusé n'y entre pas — il est dans le rapport. */
export function buildLegacyFilmIndex(conversions: readonly FilmConversion[], toolchain: LegacyFilmToolchain): LegacyFilmIndex {
  const films = conversions
    .flatMap((conversion) => (conversion.ok ? [conversion] : []))
    .map(({ film, asset, source }) => ({ id: film.identity, lang: film.lang, src: asset.src, sha256: asset.sha256, bytes: asset.bytes, source }))
    .sort(byKey);
  const reading = parseLegacyFilmIndex({ version: 1, size: PUBLICATION_CANVAS, toolchain, count: films.length, films });
  if (!reading.ok) throw new Error(`index des films hérités hors de sa forme : ${reading.problems.join(', ')}`);
  return reading.index;
}

/** Les chemins fautifs, chacun une fois, dans l'ordre où ils se lisent. */
const pathsOf = (issues: readonly { readonly path: readonly PropertyKey[] }[]): readonly string[] => [...new Set(issues.map((issue) => issue.path.map(String).join('.')))];

/** Relit l'index écrit : une entrée hors de la forme d'un actif publié, une identité deux fois dans une langue ou un compte faux sont nommés. */
export function parseLegacyFilmIndex(raw: unknown): LegacyFilmIndexReading {
  const parsed = indexSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: pathsOf(parsed.error.issues) };
  const seen = new Set<string>();
  const duplicates = parsed.data.films.flatMap((entry, at) => {
    const key = keyOf(entry);
    if (seen.has(key)) return [`films.${at}`];
    seen.add(key);
    return [];
  });
  const problems = [...duplicates, ...(parsed.data.count === parsed.data.films.length ? [] : ['count'])];
  return problems.length === 0 ? { ok: true, index: parsed.data } : { ok: false, problems };
}

/** L'index du dépôt, ou `null` s'il n'a pas encore été écrit. Un index illisible lève : il ne se répare pas en silence. */
export function readLegacyFilmIndex(path: string = LEGACY_FILMS_FILE): LegacyFilmIndex | null {
  if (!existsSync(path)) return null;
  const reading = parseLegacyFilmIndex(JSON.parse(readFileSync(path, 'utf8')) as unknown);
  if (!reading.ok) throw new Error(`index des films hérités illisible (${path}) : ${reading.problems.join(', ')}`);
  return reading.index;
}

/**
 * Les identités que l'index précédent portait et que le nouveau n'a plus :
 * des messages déjà envoyés les citent, et C2b ne les résoudrait plus. Un
 * film sorti des sources n'en sort pas sans qu'on le décide.
 */
export function lostIdentities(o: { readonly previous: LegacyFilmIndex | null; readonly next: LegacyFilmIndex }): readonly string[] {
  const kept = new Set(o.next.films.map(keyOf));
  return [...(o.previous?.films ?? [])]
    .filter((entry) => !kept.has(keyOf(entry)))
    .sort(byKey)
    .map((entry) => `${entry.id} [${entry.lang}]`);
}

export function serializeLegacyFilmIndex(index: LegacyFilmIndex): string {
  const lines = [...index.films]
    .sort(byKey)
    .map((entry) => JSON.stringify({ id: entry.id, lang: entry.lang, src: entry.src, sha256: entry.sha256, bytes: entry.bytes, source: entry.source }));
  const films = lines.length === 0 ? '[]' : `[\n    ${lines.join(',\n    ')}\n  ]`;
  return `{\n  "version": ${index.version},\n  "size": ${index.size},\n  "toolchain": ${JSON.stringify({ fflate: index.toolchain.fflate })},\n  "count": ${index.count},\n  "films": ${films}\n}\n`;
}
