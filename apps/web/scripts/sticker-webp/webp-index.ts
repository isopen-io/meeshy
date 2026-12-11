/**
 * L'INDEX DES WEBP DU CATALOGUE (#23144, #23145) — ce que le lot des
 * manifestes de packs (C2b) lit pour publier les stickers du catalogue encore
 * sans film : chaque identité héritée (`cat.<dossier>.<nom>`), dans chaque
 * langue où elle est dessinée (`*` pour toutes), vers l'empreinte SHA-256 et
 * le poids de son WebP. Le fichier vit au magasin adressé par contenu de la
 * passerelle, `services/gateway/assets/packs/<sha16>.webp`
 * (`catalogueWebpAsset`, la même adresse que `stickerAssetFile`) ; l'entrée
 * l'écrit en `src`, comme l'index des films (`legacy-films.json`) : c'est ce
 * `src` qu'engage la garde des orphelins du magasin partagé
 * (`packages/shared/__tests__/glory-frames-generated.test.ts`), et il n'est
 * jamais autre chose que l'adresse de l'empreinte.
 *
 * L'index porte aussi ce qui permet de le JUGER : le nombre d'images de chaque
 * fichier, l'empreinte du SVG dont il sort (un dessin changé sans nouveau rendu
 * se voit), et l'outillage qui l'a rendu — système, Chromium, sharp, libwebp :
 * un rejeu ailleurs dit pourquoi ses octets diffèrent. Rien d'autre : ni URL,
 * ni chemin, ni cause.
 *
 * Une entrée par ligne, triées par identité puis par langue : un nouveau rendu
 * se relit en diff, ligne à ligne. `parseCatalogueWebpIndex` est le seul
 * lecteur (zod/mini, champ par champ, aucun champ inconnu).
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import * as z from 'zod/mini';

import { PACK_LANGUAGES } from '@meeshy/shared/types/content-pack';
import { stickerCatalogueDrawnLanguage, stickerCatalogueIdOf } from '@meeshy/shared/types/sticker-catalogue';
import { stickerAssetFile } from '@meeshy/shared/types/sticker-pack-revision';
import { STICKER_VARIANT_ANY_LANGUAGE } from '@meeshy/shared/types/sticker-ref';
import { STICKER_WEBP_BOUNDS } from '@meeshy/shared/utils/sticker-webp-format';

export const CATALOGUE_WEBP_INDEX_FILE = fileURLToPath(new URL('./catalogue-webp.json', import.meta.url));

/** La toile de chaque WebP : le côté que la décision fixe (§ 3). */
export const CATALOGUE_WEBP_SIZE = 512;

const SHA256 = /^[0-9a-f]{64}$/;
const LEGACY_ID = /^cat\.[a-z0-9-]+\.[a-z0-9-]+$/;

/** Le nom du fichier au magasin adressé par contenu de la passerelle. */
export const catalogueWebpAsset = (entry: { readonly sha256: string }): string => stickerAssetFile({ sha256: entry.sha256, format: 'webp' });

const entrySchema = z
  .strictObject({
    id: z.string().check(z.regex(LEGACY_ID)),
    lang: z.enum([...PACK_LANGUAGES, STICKER_VARIANT_ANY_LANGUAGE]),
    src: z.string(),
    sha256: z.string().check(z.regex(SHA256)),
    bytes: z.int().check(z.minimum(1), z.maximum(STICKER_WEBP_BOUNDS.maxAnimatedBytes)),
    frames: z.int().check(z.minimum(1)),
    svg: z.string().check(z.regex(SHA256)),
  })
  .check(z.refine((entry) => entry.src === catalogueWebpAsset(entry), { path: ['src'] }));

const indexSchema = z.strictObject({
  version: z.literal(1),
  size: z.literal(CATALOGUE_WEBP_SIZE),
  toolchain: z.strictObject({ platform: z.string(), chromium: z.string(), sharp: z.string(), libwebp: z.string() }),
  count: z.int().check(z.minimum(0)),
  stickers: z.array(entrySchema),
});

export type CatalogueWebpEntry = z.infer<typeof entrySchema>;
export type CatalogueWebpIndex = Omit<z.infer<typeof indexSchema>, 'stickers'> & { readonly stickers: readonly CatalogueWebpEntry[] };

export type CatalogueWebpIndexReading = { readonly ok: true; readonly index: CatalogueWebpIndex } | { readonly ok: false; readonly problems: readonly string[] };

const keyOf = (entry: Pick<CatalogueWebpEntry, 'id' | 'lang'>): string => `${entry.id} ${entry.lang}`;

const byKey = (a: CatalogueWebpEntry, b: CatalogueWebpEntry): number => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0);

/** Les chemins fautifs, chacun une fois, dans l'ordre où ils se lisent. */
const pathsOf = (issues: readonly { readonly path: readonly PropertyKey[] }[]): readonly string[] => [...new Set(issues.map((issue) => issue.path.map(String).join('.')))];

export function parseCatalogueWebpIndex(raw: unknown): CatalogueWebpIndexReading {
  const parsed = indexSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: pathsOf(parsed.error.issues) };
  const seen = new Set<string>();
  const duplicates = parsed.data.stickers.flatMap((entry, at) => {
    const key = keyOf(entry);
    if (seen.has(key)) return [`stickers.${at}`];
    seen.add(key);
    return [];
  });
  const problems = [...duplicates, ...(parsed.data.count === parsed.data.stickers.length ? [] : ['count'])];
  return problems.length === 0 ? { ok: true, index: parsed.data } : { ok: false, problems };
}

/** L'index du dépôt, ou `null` s'il n'a pas encore été rendu. Un index illisible lève : il ne se répare pas en silence. */
export function readCatalogueWebpIndex(path: string = CATALOGUE_WEBP_INDEX_FILE): CatalogueWebpIndex | null {
  if (!existsSync(path)) return null;
  const reading = parseCatalogueWebpIndex(JSON.parse(readFileSync(path, 'utf8')));
  if (!reading.ok) throw new Error(`index des WebP du catalogue illisible (${path}) : ${reading.problems.join(', ')}`);
  return reading.index;
}

export const serializeCatalogueWebpIndex = (index: CatalogueWebpIndex): string => {
  const lines = [...index.stickers]
    .sort(byKey)
    .map((entry) => JSON.stringify({ id: entry.id, lang: entry.lang, src: entry.src, sha256: entry.sha256, bytes: entry.bytes, frames: entry.frames, svg: entry.svg }));
  const { platform, chromium, sharp, libwebp } = index.toolchain;
  const toolchain = JSON.stringify({ platform, chromium, sharp, libwebp });
  const stickers = lines.length === 0 ? '[]' : `[\n    ${lines.join(',\n    ')}\n  ]`;
  return `{\n  "version": ${index.version},\n  "size": ${index.size},\n  "toolchain": ${toolchain},\n  "count": ${index.count},\n  "stickers": ${stickers}\n}\n`;
};

/** Un rendu partiel (`--only`, `--ids`) remplace les entrées qu'il a rendues et garde les autres. */
export function mergeCatalogueWebpEntries(previous: readonly CatalogueWebpEntry[], rendered: readonly CatalogueWebpEntry[]): readonly CatalogueWebpEntry[] {
  const replaced = new Set(rendered.map(keyOf));
  return [...previous.filter((entry) => !replaced.has(keyOf(entry))), ...rendered].sort(byKey);
}

export type ReplayReport = {
  readonly identical: number;
  readonly changed: readonly { readonly id: string; readonly lang: string; readonly expected: string; readonly found: string }[];
  readonly missing: readonly { readonly id: string; readonly lang: string }[];
  readonly extra: readonly { readonly id: string; readonly lang: string }[];
};

/** Ce qu'un rejeu a rendu, comparé à l'index : mêmes empreintes, ou chaque écart nommé. */
export function compareReplay(expected: readonly CatalogueWebpEntry[], replayed: readonly CatalogueWebpEntry[]): ReplayReport {
  const found = new Map(replayed.map((entry) => [keyOf(entry), entry]));
  const known = new Set(expected.map(keyOf));
  const pairs = expected.map((entry) => [entry, found.get(keyOf(entry))] as const);
  return {
    identical: pairs.filter(([entry, again]) => again?.sha256 === entry.sha256).length,
    changed: pairs.flatMap(([entry, again]) =>
      again === undefined || again.sha256 === entry.sha256 ? [] : [{ id: entry.id, lang: entry.lang, expected: entry.sha256, found: again.sha256 }],
    ),
    missing: pairs.flatMap(([entry, again]) => (again === undefined ? [{ id: entry.id, lang: entry.lang }] : [])),
    extra: replayed.filter((entry) => !known.has(keyOf(entry))).map((entry) => ({ id: entry.id, lang: entry.lang })),
  };
}

/**
 * Ce qu'un lecteur qui aurait vu TOUS ces stickers aurait téléchargé en WebP,
 * dans sa langue : la variante que le catalogue lui sert
 * (`stickerCatalogueDrawnLanguage`, la descente du web), ou `*` pour un pack
 * dessiné dans une seule langue. Une variante absente de l'index est un film :
 * elle pèse ailleurs.
 */
export function catalogueWebpReaderBytes(entries: readonly CatalogueWebpEntry[], readerLanguage: string): number {
  const weights = new Map(entries.map((entry) => [keyOf(entry), entry.bytes]));
  return [...new Set(entries.map((entry) => entry.id))].reduce((total, id) => {
    const lang = stickerCatalogueDrawnLanguage(stickerCatalogueIdOf(id) ?? '', [readerLanguage]) ?? STICKER_VARIANT_ANY_LANGUAGE;
    return total + (weights.get(keyOf({ id, lang })) ?? 0);
  }, 0);
}
