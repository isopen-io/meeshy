/**
 * `bun run generate:sticker-packs [--baseline <réf git>]` (#23144, lot C2b) — les packs de stickers de
 * l'éditeur Meeshy, publiés en versions IMMUABLES (décision #23141) : Mee, Meo, Mee & Meo et les dix-sept
 * dossiers du catalogue, dans l'ordre de `STICKER_CATALOGUE_PACKS`.
 *
 *   apps/web/public/stickers/catalogue/core.json, <langue>.json, combinations.json   (le sens, les titres)
 *   apps/web/scripts/sticker-rescale/legacy-films.json                                (C2a : les films 512)
 *   apps/web/scripts/sticker-webp/catalogue-webp.json                                 (C1 : les WebP 512)
 *   packages/MeeshySDK/Sources/MeeshyUI/Story/MeeInstantCatalog+Index.swift            (les Instants mesurés)
 *   apps/web/public/stickers/catalogue/instants.json                                  (les lignes que l'Instant écrit)
 *   packages/shared/design/sticker-packs/covers.json                                  (compose:sticker-pack-covers)
 *     ├─ services/gateway/assets/packs/<sha16>.json            le manifeste de chaque version
 *     ├─ packages/shared/design/sticker-packs/packs.json       la version courante de chaque pack
 *     ├─ packages/shared/design/sticker-packs/retained.json    « <slug>@<rev> » → le manifeste d'une version quittée
 *     └─ services/gateway/src/services/stickers/legacy-sticker-identities.json   (passerelle seulement)
 *
 * Un item garde la clé de son ANCIEN nom (le nom après le dossier : `mee.meo-salut` → `meo-salut`),
 * jamais un rang : la table des anciennes identités (`mee.<nom>`, `cat.<dossier>.<nom>`) en dépend, et la
 * migration des messages la lit. Chaque item porte ses titres dans les sept langues, un emoji de repli
 * (`e`, sinon celui de son humeur), son humeur, sa catégorie, ses mots-clés dans les sept langues et son
 * moment. Ses variantes sont les actifs que C2a et C1 ont rangés au magasin : une pour toutes les langues
 * (`*`), et pour un pack ÉCRIT (Moqueurs, Calendrier) une par langue, sa variante `*` reprenant le dessin
 * de sa langue d'écriture. Les Instants de Mee portent leurs zones (`meeInstantZones`), ceux du catalogue
 * les leurs, tirées du relevé de leurs lignes que l'iOS réécrit déjà (`zonedCatalogueInstants`, #23796) ;
 * leur variante est alors leur film SANS donnée, que la toile de 512 convertit à la place. Seuls les items
 * marqués `u` se combinent (#23160 : Mee & Meo est un pack normal).
 *
 * L'étape d'un dossier (`stage`) dit sa place : tout pack est installé par défaut ; Mee, Meo et Mee & Meo
 * sont EMBARQUÉS (`builtin`, jamais retirés), les dossiers TÉLÉCHARGÉS (`official`, retirables) ; l'archive
 * (`archive`) est masquée de la boutique, un aperçu (`apercu`) y reste comme aujourd'hui.
 *
 * La version porte sur le MANIFESTE : il nomme chaque actif par son empreinte, donc deux versions égales
 * aux manifestes égaux servent les mêmes octets. Elle monte de un quand le manifeste change, ne descend
 * jamais, et passe toujours au-dessus de ce que `retained.json` tient ; le manifeste de la version quittée
 * y entre, servi tant qu'un message peut le citer. `--baseline origin/<branche cible>` repart de l'entrée
 * de la BASE, comme `generate:glory-frames` : c'est la réparation que le cliquet
 * (`sticker-packs:check-versions`) demande quand deux branches ont monté la même version.
 *
 * Les sources du catalogue quittent `apps/web` avec #23145 : les manifestes deviennent alors la source,
 * et ce générateur, avec son témoin de fraîcheur, se retire avec elles.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACK_LANGUAGES, type PackAssetRef, type PackLanguage, type PackNames } from '../types/content-pack.js';
import { parsePackIndex } from '../types/content-pack-index.js';
import { MEESHY_PUBLISHER } from '../types/pack-publisher.js';
import { STICKER_CATALOGUE_PACKS, stickerCatalogueKeyOf, type StickerCatalogueEntry, type StickerCatalogueLanguageDoc, type StickerMood } from '../types/sticker-catalogue.js';
import { BUILTIN_STICKER_PACKS, type StickerTextZone } from '../types/sticker-pack.js';
import { readStickerPackRevision, type StickerAssetFormat } from '../types/sticker-pack-revision.js';
import { meeInstantZones, parseMeeInstantIndex, type MeeInstant } from './sticker-pack-instant-zones.js';
import { parseCatalogueInstantIndex, zonedCatalogueGauges, zonedCatalogueInstants, type CatalogueInstantIndexReading } from '../utils/sticker-catalogue-instants.js';
import type { StickerGauge } from '../types/sticker-gauge.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '../../..');
export const STICKER_PACKS_DIR = join(REPO_ROOT, 'packages/shared/design/sticker-packs');
export const REGISTRY_FILE = join(STICKER_PACKS_DIR, 'packs.json');
export const RETAINED_FILE = join(STICKER_PACKS_DIR, 'retained.json');
export const COVERS_FILE = join(STICKER_PACKS_DIR, 'covers.json');
export const PACK_ASSETS_DIR = join(REPO_ROOT, 'services/gateway/assets/packs');
export const LEGACY_IDENTITIES_FILE = join(REPO_ROOT, 'services/gateway/src/services/stickers/legacy-sticker-identities.json');
/** Les fichiers que le magasin sert encore sans qu'aucun registre courant les nomme (`<domaine>/<slug>@<version>` → fichiers). */
export const PACK_RETAINED_FILES_FILE = join(REPO_ROOT, 'packages/shared/design/packs/retained.json');
export const STICKER_PACK_REGISTRY_PATH = 'packages/shared/design/sticker-packs/packs.json';
export const STICKER_PACK_RETAINED_PATH = 'packages/shared/design/sticker-packs/retained.json';
const CATALOGUE_DIR = join(REPO_ROOT, 'apps/web/public/stickers/catalogue');
const FILM_INDEX_FILE = join(REPO_ROOT, 'apps/web/scripts/sticker-rescale/legacy-films.json');
const WEBP_INDEX_FILE = join(REPO_ROOT, 'apps/web/scripts/sticker-webp/catalogue-webp.json');
/** Le relevé des lignes de donnée des Instants du catalogue (#23589), et les deux index de films qu'il départage. */
export const CATALOGUE_INSTANT_LINES_FILE = join(CATALOGUE_DIR, 'instants-lignes.json');
const CATALOGUE_FILMS_FILE = join(CATALOGUE_DIR, 'films.json');
const CATALOGUE_BLANK_FILMS_FILE = join(CATALOGUE_DIR, 'films-instants.json');
export const MEE_INSTANT_INDEX_FILE = join(REPO_ROOT, 'packages/MeeshySDK/Sources/MeeshyUI/Story/MeeInstantCatalog+Index.swift');

/** La version du format de manifeste qu'un client doit savoir lire (`contractSchema`). */
const MANIFEST_SCHEMA = 1;
const ANY_LANGUAGE = '*';
const FRENCH: PackLanguage = 'fr';

export type MeeshyStickerPack = {
  readonly slug: string;
  readonly dir: string;
  /** `builtin` : embarqué dans l'app (le cache pré-rempli) ; `official` : téléchargé. */
  readonly origin: 'builtin' | 'official';
  readonly stage: 'stable' | 'apercu' | 'archive';
  /** Les langues d'un pack ÉCRIT, sa langue d'écriture en tête ; `null` pour un pack dessiné sans texte. */
  readonly drawnIn: readonly PackLanguage[] | null;
  /** La clé de l'item dont la couverture vient (#23999), quand le premier n'a rien à montrer à son image 0. */
  readonly cover: string | null;
};

export const MEESHY_STICKER_PACKS: readonly MeeshyStickerPack[] = STICKER_CATALOGUE_PACKS.map((pack) => ({
  slug: pack.slug,
  dir: pack.dir,
  origin: pack.render === 'mee' ? 'builtin' : 'official',
  stage: pack.stage,
  drawnIn: 'drawnIn' in pack ? pack.drawnIn : null,
  cover: 'cover' in pack ? pack.cover : null,
}));

/** Un actif du magasin, tel que les index de C2a et C1 le rangent. */
export type StickerAssetRecord = { readonly src: string; readonly sha256: string; readonly bytes: number; readonly format: StickerAssetFormat };

export type StickerPackCover = { readonly key: string; readonly source: string; readonly cover: PackAssetRef };

type LegacyCombination = { readonly key: string; readonly a: string; readonly b: string; readonly fusion: string };

/** L'entrée d'un pack au registre, telle que `packs.json` la porte. */
export type StickerRegistryEntry = Readonly<Record<string, unknown>> & {
  readonly slug: string;
  readonly version?: number;
  readonly contract?: PackAssetRef;
};

export type StickerPackSources = {
  /** Les stickers du catalogue, dans l'ordre de `core.json`. */
  readonly core: readonly StickerCatalogueEntry[];
  readonly docs: Readonly<Record<PackLanguage, StickerCatalogueLanguageDoc>>;
  readonly combinations: readonly LegacyCombination[];
  /** Ancienne identité → langue (`*` ou l'une des sept) → actif. */
  readonly assets: ReadonlyMap<string, ReadonlyMap<string, StickerAssetRecord>>;
  /** Les Instants de Mee mesurés, par leur nom. */
  readonly instants: ReadonlyMap<string, MeeInstant>;
  /** Les zones des Instants du catalogue qui écrivent par zones, par l'identifiant du sticker (`<dossier>.<nom>`, #23796). */
  readonly catalogueInstants: ReadonlyMap<string, readonly StickerTextZone[]>;
  /** Les jauges de ces Instants, sur la toile de 512, par l'identifiant du sticker (#23532). */
  readonly catalogueGauges?: ReadonlyMap<string, readonly StickerGauge[]>;
  readonly covers: Readonly<Record<string, StickerPackCover>>;
  /** Le registre COMMITÉ : la version de chaque pack et son manifeste. */
  readonly registry: readonly StickerRegistryEntry[];
  readonly retained: Readonly<Record<string, PackAssetRef>>;
  /** Le registre de la BASE : chaque pack qu'elle connaît repart de SON entrée. Absent ou `null` ⇒ de l'entrée commitée. */
  readonly baseline?: readonly StickerRegistryEntry[] | null;
};

export type LegacyIdentityTarget = { readonly pack: string; readonly key: string };

export type GeneratedStickerPacks = {
  readonly registry: readonly Readonly<Record<string, unknown>>[];
  /** `<sha16>.json` → le texte du manifeste. */
  readonly files: ReadonlyMap<string, string>;
  readonly retained: Readonly<Record<string, PackAssetRef>>;
  /** Ancienne identité → (pack, clé), dans l'ordre des identités. */
  readonly identities: Readonly<Record<string, LegacyIdentityTarget>>;
  /**
   * La couverture de chaque pack qui a quitté le registre (`sticker/<slug>@<version>` → `[<couverture>]`) : un
   * ancien client garde la boutique qu'il a lue, et sa vignette doit s'afficher encore (#23999).
   */
  readonly retainedCovers: Readonly<Record<string, readonly string[]>>;
};

const sha256 = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Un manifeste adressé par son contenu : son nom EST son empreinte. */
export function addressedJson(value: unknown): { readonly ref: PackAssetRef; readonly text: string } {
  const text = JSON.stringify(value);
  const digest = sha256(text);
  return { ref: { src: `${digest.slice(0, 16)}.json`, bytes: Buffer.byteLength(text), sha256: digest }, text };
}

export const jsonText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** Le nom d'un sticker dans son dossier : ce qui suit le dossier (`meo.meo-salut` → `meo-salut`), qui adresse ses dessins. */
export const legacyNameOf = (sticker: Pick<StickerCatalogueEntry, 'id'>): string => sticker.id.slice(sticker.id.indexOf('.') + 1);

/**
 * La clé d'un sticker dans son pack : celle que le découpage thématique lui a donnée (`n`, #23999 :
 * `meo.meo-salut` → `meo-emotions/salut`), son nom de dossier pour un catalogue d'avant le découpage.
 */
export const itemKeyOf = (sticker: Pick<StickerCatalogueEntry, 'id' | 'n'>): string => stickerCatalogueKeyOf(sticker);

/** L'identité qu'un message d'aujourd'hui porte (`templateId`) : `mee.<nom>` pour Mee, Meo et Mee & Meo, `cat.<dossier>.<nom>` sinon. */
export const legacyIdentityOf = (sticker: Pick<StickerCatalogueEntry, 'id' | 'r'>): string =>
  sticker.r === 'mee' ? `mee.${legacyNameOf(sticker)}` : `cat.${sticker.id}`;

/**
 * L'emoji de repli d'un sticker que le catalogue n'a pas doté du sien : celui de son humeur. Une
 * référence montre son `alt` quand l'actif manque ; il dit l'humeur, jamais le dessin.
 */
const MOOD_ALT: Readonly<Record<StickerMood, string>> = {
  joie: '😊',
  rire: '😂',
  fete: '🎉',
  amour: '❤️',
  tendresse: '🥰',
  coquin: '😏',
  cool: '😎',
  fierte: '💪',
  surprise: '😮',
  peur: '😱',
  stress: '😰',
  rage: '😡',
  agacement: '🙄',
  refus: '🙅',
  boude: '😤',
  jalousie: '😒',
  tristesse: '😢',
  'coeur-brise': '💔',
  morose: '😞',
  nostalgie: '🥹',
  fatigue: '😴',
  douleur: '🤕',
  gene: '😳',
  faim: '😋',
  salut: '👋',
  soutien: '🤗',
  defi: '⚔️',
  morbide: '💀',
  quotidien: '🙂',
};

const inLanguages = <T>(of: (language: PackLanguage) => T | undefined): Partial<Record<PackLanguage, T>> =>
  Object.fromEntries(PACK_LANGUAGES.flatMap((language) => {
    const value = of(language);
    return value === undefined ? [] : [[language, value] as const];
  }));

const uniques = (values: readonly string[]): readonly string[] => [...new Set(values)];

function namesOf(pack: MeeshyStickerPack, sources: StickerPackSources): PackNames {
  const builtin = BUILTIN_STICKER_PACKS.find((candidate) => candidate.slug === pack.slug);
  if (builtin !== undefined) return builtin.names;
  const names = inLanguages((language) => sources.docs[language].packs[pack.slug]);
  if (names.fr === undefined) throw new Error(`le pack ${pack.slug} n'a pas de nom français`);
  return { ...names, fr: names.fr };
}

function keywordsOf(sticker: StickerCatalogueEntry, sources: StickerPackSources): Partial<Record<PackLanguage, readonly string[]>> {
  const french = sticker.k ?? [];
  return inLanguages((language) => {
    const words = language === FRENCH ? french : uniques(french.flatMap((keyword) => sources.docs[language].keywords[keyword] ?? []));
    return words.length === 0 ? undefined : words;
  });
}

function titlesOf(sticker: StickerCatalogueEntry, sources: StickerPackSources): Partial<Record<PackLanguage, string>> {
  return inLanguages((language) => (language === FRENCH ? sticker.t : sources.docs[language].titles[sticker.id]));
}

const variantOf = (lang: string, asset: StickerAssetRecord) => ({ lang, format: asset.format, sha256: asset.sha256, bytes: asset.bytes });

/** Une variante `*`, et pour un pack écrit une par langue, la `*` reprenant le dessin de sa langue d'écriture. */
function variantsOf(sticker: StickerCatalogueEntry, pack: MeeshyStickerPack, sources: StickerPackSources) {
  const identity = legacyIdentityOf(sticker);
  const assets = sources.assets.get(identity);
  const assetIn = (lang: string): StickerAssetRecord => {
    const asset = assets?.get(lang);
    if (asset === undefined) throw new Error(`${identity} : aucun actif en « ${lang} »`);
    return asset;
  };
  if (pack.drawnIn === null) return [variantOf(ANY_LANGUAGE, assetIn(ANY_LANGUAGE))];
  const written = pack.drawnIn[0] ?? FRENCH;
  return [...PACK_LANGUAGES.map((lang) => variantOf(lang, assetIn(lang))), variantOf(ANY_LANGUAGE, assetIn(written))];
}

function itemOf(sticker: StickerCatalogueEntry, pack: MeeshyStickerPack, sources: StickerPackSources) {
  const key = itemKeyOf(sticker);
  const legacyName = legacyNameOf(sticker);
  const instant = sticker.r === 'mee' && sticker.d !== undefined ? sources.instants.get(legacyName) : undefined;
  if (sticker.r === 'mee' && sticker.d !== undefined && instant === undefined) throw new Error(`l'Instant ${legacyName} n'est pas dans l'index mesuré`);
  const zones = instant !== undefined ? meeInstantZones(instant) : sticker.r === 'mee' ? [] : (sources.catalogueInstants.get(sticker.id) ?? []);
  const gauges = zones.length === 0 || sticker.r === 'mee' ? [] : (sources.catalogueGauges?.get(sticker.id) ?? []);
  return {
    key,
    titles: titlesOf(sticker, sources),
    alt: sticker.e ?? MOOD_ALT[sticker.m],
    meaning: {
      mood: sticker.m,
      category: sticker.c,
      keywords: keywordsOf(sticker, sources),
      ...(sticker.q === undefined ? {} : { moment: sticker.q }),
    },
    variants: variantsOf(sticker, pack, sources),
    ...(zones.length === 0 ? {} : { zones }),
    ...(gauges.length === 0 ? {} : { gauges }),
    ...(sticker.o === undefined ? {} : { sort: sticker.o }),
  };
}

function categoriesOf(stickers: readonly StickerCatalogueEntry[], sources: StickerPackSources) {
  return uniques(stickers.map((sticker) => sticker.c)).map((key) => ({ key, labels: inLanguages((language) => sources.docs[language].categories[key]) }));
}

/** Les combinaisons dont les trois rôles sont des stickers de ce pack, chacun marqué `u` de ce rôle et de cette clé. */
function combinationsOf(pack: MeeshyStickerPack, stickers: readonly StickerCatalogueEntry[], sources: StickerPackSources) {
  const byIdentity = new Map(stickers.map((sticker) => [legacyIdentityOf(sticker), sticker] as const));
  const mine = sources.combinations.filter((combination) => byIdentity.has(combination.a));
  const marked = stickers.filter((sticker) => sticker.u !== undefined).length;
  const roles = mine.flatMap((combination) =>
    (['a', 'b', 'fusion'] as const).map((role) => {
      const sticker = byIdentity.get(combination[role]);
      if (sticker?.u?.key !== combination.key || sticker.u.role !== role) throw new Error(`${pack.slug} : ${combination[role]} n'est pas la moitié « ${role} » marquée de ${combination.key}`);
      return [role, itemKeyOf(sticker)] as const;
    }),
  );
  if (roles.length !== marked) throw new Error(`${pack.slug} : ${marked} stickers marqués \`u\`, ${roles.length} rôles de combinaison`);
  return mine.map((combination) => ({
    key: combination.key,
    a: itemKeyOf(byIdentity.get(combination.a) as StickerCatalogueEntry),
    b: itemKeyOf(byIdentity.get(combination.b) as StickerCatalogueEntry),
    fusion: itemKeyOf(byIdentity.get(combination.fusion) as StickerCatalogueEntry),
  }));
}

const stickersOf = (pack: MeeshyStickerPack, sources: StickerPackSources): readonly StickerCatalogueEntry[] => sources.core.filter((sticker) => sticker.f === pack.slug);

/** Le manifeste d'une version, sans sa version : `rev` s'y pose à la fin. */
function manifestBody(pack: MeeshyStickerPack, sources: StickerPackSources) {
  const stickers = stickersOf(pack, sources);
  const combinations = combinationsOf(pack, stickers, sources);
  return {
    publisher: { slug: MEESHY_PUBLISHER.slug, name: MEESHY_PUBLISHER.name, verified: MEESHY_PUBLISHER.verified, official: MEESHY_PUBLISHER.official },
    names: namesOf(pack, sources),
    categories: categoriesOf(stickers, sources),
    items: stickers.map((sticker) => itemOf(sticker, pack, sources)),
    ...(combinations.length === 0 ? {} : { combinations }),
  };
}

type Body = ReturnType<typeof manifestBody>;

const manifestAt = (pack: MeeshyStickerPack, body: Body, rev: number) => addressedJson({ pack: pack.slug, rev, ...body });

const RETAINED_KEY = /^([^@]+)@([1-9][0-9]*)$/;

/** La plus haute version qu'un pack a déjà QUITTÉE ; 0 si aucune. */
const highestRetained = (retained: Readonly<Record<string, PackAssetRef>>, slug: string): number =>
  Object.keys(retained).reduce((highest, key) => {
    const match = RETAINED_KEY.exec(key);
    return match !== null && match[1] === slug ? Math.max(highest, Number(match[2])) : highest;
  }, 0);

/**
 * La version d'un pack : celle de son entrée de référence (la base, sinon le registre commité) tant que
 * le manifeste qu'on en tire est le sien ; un cran au-dessus sinon, et toujours au-dessus des versions
 * quittées. Le manifeste de la version quittée entre dans `retained`, sans jamais en remplacer un autre.
 */
function versionOf(pack: MeeshyStickerPack, body: Body, sources: StickerPackSources, retained: Record<string, PackAssetRef>): number {
  const reference = sources.baseline?.find((entry) => entry.slug === pack.slug) ?? sources.registry.find((entry) => entry.slug === pack.slug);
  const previous = reference?.version ?? 1;
  const kept = reference?.contract;
  const changed = kept !== undefined && manifestAt(pack, body, previous).ref.sha256 !== kept.sha256;
  const version = Math.max(changed ? previous + 1 : previous, highestRetained(retained, pack.slug) + 1);
  const quitted = `${pack.slug}@${previous}`;
  if (version !== previous && kept !== undefined && retained[quitted] === undefined) retained[quitted] = kept;
  return version;
}

const assetFileOf = (variant: { readonly sha256: string; readonly format: string }): string => `${variant.sha256.slice(0, 16)}.${variant.format}`;

/** Tout ce que le pack télécharge, chaque fichier une fois : le manifeste, la couverture, chaque actif. */
function downloadBytesOf(manifest: PackAssetRef, cover: PackAssetRef, body: Body): number {
  const files = new Map<string, number>([[manifest.src, manifest.bytes], [cover.src, cover.bytes]]);
  body.items.forEach((item) => item.variants.forEach((variant) => files.set(assetFileOf(variant), variant.bytes)));
  return [...files.values()].reduce((sum, bytes) => sum + bytes, 0);
}

/** L'actif d'où se compose la couverture d'un pack : celui que son premier item sert à toutes les langues. */
/**
 * L'item dont la couverture d'un pack vient : son premier item qui n'écrit pas par zones (#23796), sinon son
 * premier. Un Instant du catalogue à zones n'a plus que son film SANS donnée : une vignette y montrerait un
 * dessin à qui manque son texte.
 */
export function coverSourceOf(pack: MeeshyStickerPack, sources: StickerPackSources): { readonly key: string; readonly asset: StickerAssetRecord } {
  const stickers = stickersOf(pack, sources);
  const chosen = pack.cover === null ? undefined : stickers.find((sticker) => itemKeyOf(sticker) === pack.cover);
  const first = chosen ?? stickers.find((sticker) => !sources.catalogueInstants.has(sticker.id)) ?? stickers[0];
  if (first === undefined) throw new Error(`le pack ${pack.slug} n'a aucun sticker`);
  const lang = pack.drawnIn === null ? ANY_LANGUAGE : (pack.drawnIn[0] ?? FRENCH);
  const asset = sources.assets.get(legacyIdentityOf(first))?.get(lang);
  if (asset === undefined) throw new Error(`${legacyIdentityOf(first)} : aucun actif en « ${lang} »`);
  return { key: itemKeyOf(first), asset };
}

/** La couverture d'un pack : le WebP fixe composé depuis l'actif `*` de l'item que `coverSourceOf` désigne. Périmée ⇒ on recompose. */
function coverOf(pack: MeeshyStickerPack, sources: StickerPackSources): PackAssetRef {
  const { key, asset } = coverSourceOf(pack, sources);
  const cover = sources.covers[pack.slug];
  if (cover === undefined || cover.key !== key || cover.source !== asset.sha256) {
    throw new Error(`la couverture de ${pack.slug} est absente ou périmée : bun run compose:sticker-pack-covers`);
  }
  return cover.cover;
}

/**
 * Ce que la boutique et la feuille lisent d'un pack, selon sa livraison et son étape. Seuls les embarqués sont
 * installés d'office : un pack officiel ne se télécharge qu'au geste de l'utilisateur (directive du 2026-12-13, #23735).
 */
const placementOf = (pack: MeeshyStickerPack) => ({
  installedByDefault: pack.origin === 'builtin',
  removable: pack.origin !== 'builtin',
  hidden: pack.stage === 'archive',
});

/**
 * Un pack qui quitte le catalogue garde ses versions publiées : la version de son entrée de référence (la
 * base, puis le registre commité) entre dans `retained`, où la passerelle la sert encore aux messages qui
 * la citent.
 */
function retainDeparted(sources: StickerPackSources, retained: Record<string, PackAssetRef>, covers: Record<string, readonly string[]>): void {
  const generated = new Set(MEESHY_STICKER_PACKS.map((pack) => pack.slug));
  [...(sources.baseline ?? []), ...sources.registry]
    .filter((entry) => !generated.has(entry.slug))
    .forEach(({ slug, version, contract, cover }) => {
      if (version !== undefined && contract !== undefined && retained[`${slug}@${version}`] === undefined) retained[`${slug}@${version}`] = contract;
      const src = isAssetRef(cover) ? cover.src : null;
      if (version !== undefined && src !== null) covers[`sticker/${slug}@${version}`] = [src];
    });
}

/**
 * Une couverture qui CHANGE (son dessin recadré, #24022) laisse l'ancienne servie sous la version que le
 * registre publiait : un client qui garde ce registre en cache la demande encore. Elle entre dans
 * `design/packs/retained.json`, comme celle d'un pack parti.
 */
function retainReplacedCover(slug: string, cover: PackAssetRef, sources: StickerPackSources, covers: Record<string, readonly string[]>): void {
  const published = (sources.baseline ?? sources.registry).find((entry) => entry.slug === slug);
  const src = isAssetRef(published?.cover) ? published.cover.src : null;
  if (published?.version !== undefined && src !== null && src !== cover.src) covers[`sticker/${slug}@${published.version}`] = [src];
}

const isAssetRef = (value: unknown): value is PackAssetRef =>
  typeof value === 'object' && value !== null && typeof (value as { src?: unknown }).src === 'string';

/** Régénère, en mémoire, les manifestes, le registre, les versions retenues et la table des anciennes identités. */
export function buildStickerPacks(sources: StickerPackSources): GeneratedStickerPacks {
  const files = new Map<string, string>();
  const retained: Record<string, PackAssetRef> = { ...sources.retained };
  const retainedCovers: Record<string, readonly string[]> = {};
  retainDeparted(sources, retained, retainedCovers);
  const registry = MEESHY_STICKER_PACKS.map((pack, order) => {
    const body = manifestBody(pack, sources);
    const version = versionOf(pack, body, sources, retained);
    const manifest = manifestAt(pack, body, version);
    const cover = coverOf(pack, sources);
    retainReplacedCover(pack.slug, cover, sources, retainedCovers);
    files.set(manifest.ref.src, manifest.text);
    return {
      slug: pack.slug,
      domain: 'sticker',
      origin: pack.origin,
      version,
      order,
      ...placementOf(pack),
      contractSchema: MANIFEST_SCHEMA,
      cover,
      preview: null,
      contract: manifest.ref,
      strings: {},
      downloadBytes: { story: downloadBytesOf(manifest.ref, cover, body), square: null },
      names: body.names,
    };
  });
  const identities = Object.fromEntries(
    sources.core.map((sticker) => [legacyIdentityOf(sticker), { pack: sticker.f, key: itemKeyOf(sticker) }] as const).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  );
  return { registry, files, retained: Object.fromEntries(Object.entries(retained).sort(([left], [right]) => (left < right ? -1 : 1))), identities, retainedCovers };
}

/** La table des anciennes identités, une identité par ligne : `JSON.parse` la lit telle quelle. */
export function identitiesText(identities: Readonly<Record<string, LegacyIdentityTarget>>): string {
  const lines = Object.entries(identities).map(([identity, target]) => `    ${JSON.stringify(identity)}: ${JSON.stringify({ pack: target.pack, key: target.key })}`);
  const notice = 'GÉNÉRÉ par `bun run generate:sticker-packs` (#23144) — ne pas éditer. Ancienne identité (`templateId`) → item de pack ; la migration des messages la lit.';
  return `{\n  "generated": ${JSON.stringify(notice)},\n  "identities": {\n${lines.join(',\n')}\n  }\n}\n`;
}

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8')) as unknown;

type IndexedAsset = { readonly id: string; readonly lang: string; readonly src: string; readonly sha256: string; readonly bytes: number };

/** Les deux index d'actifs, réunis par ancienne identité puis par langue ; une même paire deux fois arrête tout. */
export function assetsByIdentity(films: readonly IndexedAsset[], webps: readonly IndexedAsset[]): ReadonlyMap<string, ReadonlyMap<string, StickerAssetRecord>> {
  const assets = new Map<string, Map<string, StickerAssetRecord>>();
  const add = (format: StickerAssetFormat) => (asset: IndexedAsset) => {
    const byLang = assets.get(asset.id) ?? new Map<string, StickerAssetRecord>();
    if (byLang.has(asset.lang)) throw new Error(`${asset.id} [${asset.lang}] : deux actifs`);
    if (asset.src !== assetFileOf({ sha256: asset.sha256, format })) throw new Error(`${asset.id} [${asset.lang}] : ${asset.src} n'est pas l'adresse de son empreinte`);
    byLang.set(asset.lang, { src: asset.src, sha256: asset.sha256, bytes: asset.bytes, format });
    assets.set(asset.id, byLang);
  };
  films.forEach(add('lottie'));
  webps.forEach(add('webp'));
  return assets;
}

type FilmShelves = Readonly<Record<string, Readonly<Record<string, unknown>>>>;
const filmShelves = (path: string): FilmShelves => (readJson(path) as { readonly films: FilmShelves }).films;

const catalogueInstantIndexOf = (): CatalogueInstantIndexReading => parseCatalogueInstantIndex(readJson(CATALOGUE_INSTANT_LINES_FILE));

/** Les zones des Instants du catalogue, d'après le relevé et ses deux index de films (la conversion lit les mêmes). */
export const catalogueInstantZonesOf = (index: CatalogueInstantIndexReading = catalogueInstantIndexOf()): ReadonlyMap<string, readonly StickerTextZone[]> =>
  zonedCatalogueInstants({
    index,
    films: filmShelves(CATALOGUE_FILMS_FILE),
    blank: filmShelves(CATALOGUE_BLANK_FILMS_FILE),
  });

const catalogueInstantsOf = (index: CatalogueInstantIndexReading): Pick<StickerPackSources, 'catalogueInstants' | 'catalogueGauges'> => {
  const zoned = catalogueInstantZonesOf(index);
  return { catalogueInstants: zoned, catalogueGauges: zonedCatalogueGauges(index, zoned) };
};

/** Les sources versionnées du dépôt. */
export function readStickerPackSources(): StickerPackSources {
  const core = (readJson(join(CATALOGUE_DIR, 'core.json')) as { readonly stickers: readonly StickerCatalogueEntry[] }).stickers;
  const docs = Object.fromEntries(PACK_LANGUAGES.map((language) => [language, readJson(join(CATALOGUE_DIR, `${language}.json`)) as StickerCatalogueLanguageDoc])) as Record<PackLanguage, StickerCatalogueLanguageDoc>;
  const combinations = (readJson(join(CATALOGUE_DIR, 'combinations.json')) as { readonly combinations: readonly LegacyCombination[] }).combinations;
  const films = (readJson(FILM_INDEX_FILE) as { readonly films: readonly IndexedAsset[] }).films;
  const webps = (readJson(WEBP_INDEX_FILE) as { readonly stickers: readonly IndexedAsset[] }).stickers;
  const covers = existsSync(COVERS_FILE) ? (readJson(COVERS_FILE) as { readonly covers: Readonly<Record<string, StickerPackCover>> }).covers : {};
  return {
    core,
    docs,
    combinations,
    assets: assetsByIdentity(films, webps),
    instants: new Map(parseMeeInstantIndex(readFileSync(MEE_INSTANT_INDEX_FILE, 'utf8')).map((instant) => [instant.id, instant] as const)),
    ...catalogueInstantsOf(catalogueInstantIndexOf()),
    covers,
    registry: existsSync(REGISTRY_FILE) ? (readJson(REGISTRY_FILE) as readonly StickerRegistryEntry[]) : [],
    retained: existsSync(RETAINED_FILE) ? (readJson(RETAINED_FILE) as Record<string, PackAssetRef>) : {},
  };
}

/** Lit le registre d'une référence git ; une base illisible est une erreur, jamais un registre vide. */
export function readBaselineRegistry(reference: string, show: (reference: string) => string): readonly StickerRegistryEntry[] {
  const parsed = ((): unknown => {
    try {
      return JSON.parse(show(reference)) as unknown;
    } catch (error) {
      throw new Error(`base ${reference} illisible : ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
  if (!Array.isArray(parsed)) throw new Error(`base ${reference} : ${STICKER_PACK_REGISTRY_PATH} n'est pas un tableau`);
  return parsed as readonly StickerRegistryEntry[];
}

export type GitRunner = (args: readonly string[]) => string;

const runGit: GitRunner = (args) => execFileSync('git', [...args], { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * Un fichier de données tel qu'une référence git le porte. Une référence qui ne se résout pas est une
 * erreur ; une base qui ne porte pas encore le fichier (`main` avant la promotion qui le lui apporte) se
 * lit `absent` — c'est un fait de la base, jamais l'échec d'une lecture.
 */
function designTextAt(reference: string, path: string, absent: string, git: GitRunner): string {
  git(['rev-parse', '--verify', '--quiet', `${reference}^{commit}`]);
  const listed = git(['ls-tree', '--name-only', reference, '--', path]).trim();
  return listed === '' ? absent : git(['show', `${reference}:${path}`]);
}

/** Le registre d'une référence git ; une base sans registre ne publie aucun pack (`[]`). */
export const registryTextAt = (reference: string, git: GitRunner = runGit): string => designTextAt(reference, STICKER_PACK_REGISTRY_PATH, '[]', git);

/** Les versions quittées d'une référence git ; une base sans `retained.json` n'en a quitté aucune (`{}`). */
export const retainedTextAt = (reference: string, git: GitRunner = runGit): string => designTextAt(reference, STICKER_PACK_RETAINED_PATH, '{}', git);

/** `git show <réf>:packages/shared/design/sticker-packs/packs.json`, depuis la racine du dépôt. */
export const gitShowRegistry = (reference: string): string => registryTextAt(reference);

/** `git show <réf>:packages/shared/design/sticker-packs/retained.json`, depuis la racine du dépôt. */
export const gitShowRetained = (reference: string): string => retainedTextAt(reference);

export const argumentAfter = (flag: string, argv: readonly string[] = process.argv): string | undefined => {
  const index = argv.indexOf(flag);
  return index === -1 ? undefined : argv[index + 1];
};

/** Rien ne s'écrit qu'un lecteur refuse : le registre par `parsePackIndex`, chaque manifeste par le lecteur des clients. */
function refusalsOf(generated: GeneratedStickerPacks): readonly string[] {
  const parsed = parsePackIndex(generated.registry);
  const manifests = [...generated.files].flatMap(([src, text]) => {
    const reading = readStickerPackRevision(JSON.parse(text) as unknown);
    return reading.ok ? [] : [`${src} : ${reading.problems.slice(0, 5).map((problem) => `${problem.path} ${problem.code}`).join(', ')}`];
  });
  return [...(parsed.rejected > 0 ? [`${parsed.rejected} entrée(s) du registre refusée(s) par PackIndexEntrySchema`] : []), ...manifests];
}

function main(): void {
  const reference = argumentAfter('--baseline');
  const baseline = reference === undefined ? null : readBaselineRegistry(reference, gitShowRegistry);
  const generated = buildStickerPacks({ ...readStickerPackSources(), baseline });
  const refusals = refusalsOf(generated);
  if (refusals.length > 0) throw new Error(`rien n'est écrit :\n${refusals.join('\n')}`);
  generated.files.forEach((text, src) => writeFileSync(join(PACK_ASSETS_DIR, src), text));
  writeFileSync(REGISTRY_FILE, jsonText(generated.registry));
  writeFileSync(RETAINED_FILE, jsonText(generated.retained));
  writeFileSync(LEGACY_IDENTITIES_FILE, identitiesText(generated.identities));
  const packFiles = existsSync(PACK_RETAINED_FILES_FILE) ? (readJson(PACK_RETAINED_FILES_FILE) as Record<string, readonly string[]>) : {};
  const keptCovers = Object.fromEntries(Object.entries(generated.retainedCovers).filter(([key]) => packFiles[key] === undefined));
  if (Object.keys(keptCovers).length > 0) writeFileSync(PACK_RETAINED_FILES_FILE, jsonText({ ...packFiles, ...keptCovers }));
  for (const entry of parsePackIndex(generated.registry).entries) {
    process.stdout.write(`${entry.slug}@${entry.version} : manifeste ${(entry.contract.bytes / 1024).toFixed(0)} Kio, ${(entry.downloadBytes.story / 1_048_576).toFixed(2)} Mo en tout\n`);
  }
  if (reference !== undefined) process.stdout.write(`régénéré depuis la base ${reference}\n`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
