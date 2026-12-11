/**
 * LES DESSINS DU CATALOGUE SANS FILM, ET LEUR IDENTITÉ HÉRITÉE (#23144, #23145).
 *
 * Un sticker du catalogue dont le film n'a pas passé la parité est rangé dans
 * `films-sans.json` (`../sticker-lottie/film-index.ts`), par dossier puis par
 * nom. Le dossier est celui du pack (`fait-main`) ou, pour un pack ÉCRIT, celui
 * d'une de ses langues (`moqueurs/ar`) : l'original vit à la racine, dans la
 * langue d'écriture (`drawnIn[0]` de `STICKER_CATALOGUE_PACKS`).
 *
 * Chaque dessin devient une VARIANTE d'item (décision #23141, § 2) : son
 * identité héritée est celle que portaient les messages (`cat.<dossier>.<nom>`,
 * `stickerCatalogueTemplateId`), sa langue est celle où il est dessiné, ou `*`
 * quand le pack ne l'est que dans une seule. Rien n'est deviné : un dossier que
 * le catalogue ne déclare pas, une langue où le pack n'est pas dessiné ou un nom
 * hors de l'alphabet des identifiants sont des REFUS, rendus à part.
 *
 * Le compte est un témoin (#23145) : 407 dessins mesurés le 2026-12-10. Un écart
 * se dit dossier par dossier, jamais en silence.
 */
import type { PackLanguage } from '@meeshy/shared/types/content-pack';
import { STICKER_CATALOGUE_PACKS, stickerCatalogueIdOf, stickerCatalogueTemplateId } from '@meeshy/shared/types/sticker-catalogue';
import type { StickerVariantLanguage } from '@meeshy/shared/types/sticker-pack-revision';
import { STICKER_VARIANT_ANY_LANGUAGE } from '@meeshy/shared/types/sticker-ref';

export type CatalogueWebpSource = {
  /** L'identité héritée, celle des messages : `cat.<dossier du pack>.<nom>`. */
  readonly id: string;
  /** La langue où le dessin est fait, ou `*` pour un pack dessiné dans une seule. */
  readonly lang: StickerVariantLanguage;
  /** La clé de `films-sans.json` : `<dossier>` ou `<dossier>/<langue>`. */
  readonly folder: string;
  readonly name: string;
  /** Le chemin du SVG, relatif au dossier du catalogue. */
  readonly svg: string;
};

export type CatalogueWebpRefusalReason = 'unknown-folder' | 'not-drawn-as-svg' | 'language-not-drawn' | 'invalid-name';

export type CatalogueWebpRefusal = { readonly folder: string; readonly name: string; readonly reason: CatalogueWebpRefusalReason };

export type CatalogueWebpSourceReading = { readonly ok: true; readonly source: CatalogueWebpSource } | { readonly ok: false; readonly refusal: CatalogueWebpRefusal };

/** Une étagère de `films-sans.json` : par dossier, par nom, `[empreinte du SVG jugé, cause]`. */
export type MissingFilmShelf = Readonly<Record<string, Readonly<Record<string, readonly [string, string]>>>>;

export type CatalogueWebpExpectation = { readonly total: number; readonly byFolder: Readonly<Record<string, number>> };

/** Le compte mesuré le 2026-12-10 sur `films-sans.json` : 407 dessins, dans neuf dossiers. */
export const CATALOGUE_WEBP_EXPECTED: CatalogueWebpExpectation = {
  total: 407,
  byFolder: {
    'fait-main': 166,
    instants: 28,
    moqueurs: 31,
    'moqueurs/ar': 29,
    'moqueurs/de': 31,
    'moqueurs/en': 32,
    'moqueurs/es': 30,
    'moqueurs/it': 30,
    'moqueurs/pt': 30,
  },
};

const refuse = (folder: string, name: string, reason: CatalogueWebpRefusalReason): CatalogueWebpSourceReading => ({ ok: false, refusal: { folder, name, reason } });

const drawnInOf = (pack: (typeof STICKER_CATALOGUE_PACKS)[number]): readonly PackLanguage[] | null => ('drawnIn' in pack ? pack.drawnIn : null);

/** La langue d'un dessin : celle de son sous-dossier, sinon la langue d'écriture du pack, sinon `*`. */
function languageOf(drawnIn: readonly PackLanguage[] | null, subfolder: string | undefined): StickerVariantLanguage | null {
  if (subfolder === undefined) return drawnIn?.[0] ?? STICKER_VARIANT_ANY_LANGUAGE;
  const language = drawnIn?.find((candidate) => candidate === subfolder);
  return language === undefined || language === drawnIn?.[0] ? null : language;
}

export function catalogueWebpSource(folder: string, name: string): CatalogueWebpSourceReading {
  const [dir = '', subfolder, ...deeper] = folder.split('/');
  const pack = STICKER_CATALOGUE_PACKS.find((candidate) => candidate.dir === dir);
  if (pack === undefined || deeper.length > 0) return refuse(folder, name, 'unknown-folder');
  if (pack.render !== 'svg') return refuse(folder, name, 'not-drawn-as-svg');
  const lang = languageOf(drawnInOf(pack), subfolder);
  if (lang === null) return refuse(folder, name, 'language-not-drawn');
  const catalogueId = `${dir}.${name}`;
  if (stickerCatalogueIdOf(stickerCatalogueTemplateId(catalogueId)) !== catalogueId) return refuse(folder, name, 'invalid-name');
  return { ok: true, source: { id: stickerCatalogueTemplateId(catalogueId), lang, folder, name, svg: `svg/${folder}/${name}.svg` } };
}

const byIdentity = (a: CatalogueWebpSource, b: CatalogueWebpSource): number => (a.id === b.id ? (a.lang < b.lang ? -1 : a.lang > b.lang ? 1 : 0) : a.id < b.id ? -1 : 1);

export function catalogueWebpSources(sans: MissingFilmShelf): { readonly sources: readonly CatalogueWebpSource[]; readonly refused: readonly CatalogueWebpRefusal[] } {
  const readings = Object.entries(sans).flatMap(([folder, names]) => Object.keys(names).map((name) => catalogueWebpSource(folder, name)));
  return {
    sources: readings.flatMap((reading) => (reading.ok ? [reading.source] : [])).sort(byIdentity),
    refused: readings.flatMap((reading) => (reading.ok ? [] : [reading.refusal])),
  };
}

export type CatalogueWebpGap = { readonly folder: string; readonly expected: number; readonly found: number };

export type CatalogueWebpCount = { readonly total: number; readonly expected: number; readonly gaps: readonly CatalogueWebpGap[] };

/** Le compte des dessins à rendre, et chaque dossier dont le compte n'est pas l'attendu. */
export function catalogueWebpCount(sources: readonly CatalogueWebpSource[], expected: CatalogueWebpExpectation = CATALOGUE_WEBP_EXPECTED): CatalogueWebpCount {
  const found = sources.reduce((counts, source) => counts.set(source.folder, (counts.get(source.folder) ?? 0) + 1), new Map<string, number>());
  const folders = [...new Set([...Object.keys(expected.byFolder), ...found.keys()])].sort();
  const gaps = folders
    .map((folder) => ({ folder, expected: expected.byFolder[folder] ?? 0, found: found.get(folder) ?? 0 }))
    .filter((gap) => gap.expected !== gap.found);
  return { total: sources.length, expected: expected.total, gaps };
}

export function formatCatalogueWebpCount(count: CatalogueWebpCount): string {
  const head = `${count.total} dessins sans film, ${count.expected} attendus`;
  if (count.gaps.length === 0) return head;
  return `${head} — ${count.gaps.map((gap) => `${gap.folder} : ${gap.found} au lieu de ${gap.expected}`).join(' ; ')}`;
}
