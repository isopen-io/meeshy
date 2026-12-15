/**
 * LE MANIFESTE D'UNE VERSION DE PACK DE STICKERS (#23141, #23143) — ce que
 * publie un pack à chaque version IMMUABLE, et ce que lit chaque client pour
 * afficher un sticker cité par référence (`(pack, rev, key)`).
 *
 * Un pack est un ensemble d'items d'un éditeur, rangés dans les CATÉGORIES
 * qu'il déclare et nomme dans ses langues. Un item a une clé, un titre en
 * sept langues, un emoji de repli (`alt`), un sens (humeur, catégorie,
 * mots-clés, moment), ses VARIANTES et ses capacités, cumulables :
 * - **animé** : lu dans l'actif, jamais déclaré ;
 * - **à zones de texte** : 0 à 3 zones que l'expéditeur remplit ;
 * - **combinable** : la table des combinaisons du pack.
 *
 * Une variante est un actif pour une langue, ou pour toutes (`*`), dans l'un
 * des deux formats (`.lottie`, `.webp`), adressé par son empreinte. Son poids
 * se juge au plafond de son format, le même pour Meeshy et pour un tiers.
 *
 * Une adresse ne désigne qu'UN actif. Elle ne garde que seize caractères de
 * l'empreinte (64 bits), qu'un éditeur fait coïncider pour deux images en
 * quelques milliards d'essais : deux variantes du manifeste à la même adresse
 * ont donc la même empreinte et le même poids. D'un manifeste à l'autre, la
 * passerelle lie chaque adresse à une seule empreinte, et un client ne sert
 * de son cache qu'un actif de même empreinte ENTIÈRE.
 *
 * `readStickerPackRevision` est le SEUL juge du FORMAT : la passerelle avant de
 * publier, et chaque client avant d'afficher. Il rend une COPIE qui ne porte que
 * les champs connus. Les miroirs Swift et Kotlin le rejouent sur les vecteurs de
 * `fixtures/sticker-pack-revision/`, dont le README écrit chaque règle.
 *
 * Il ne décide pas QUI publie : l'éditeur (`official`, `verified`) et la
 * propriété du slug viennent du compte et des registres, que la passerelle
 * pose dans le manifeste avant de le juger. Il ne lit pas non plus les actifs :
 * chacun a son juge (`judgeStickerFilm`, `judgeStickerWebp`), et le manifeste
 * ne porte que leur empreinte et leur poids.
 *
 * @see packages/shared/decisions/2026-12-10-un-sticker-est-une-reference-a-un-item-de-pack-en-deux-formats-23141.md
 */
import * as z from 'zod/mini';

import * as packAssetsEndpoints from '../api/endpoints/pack-assets.js';
import { stickerCombinationTable, type StickerCombination, type StickerCombinationRefusal } from '../utils/sticker-combinations.js';
import { PUBLICATION_STICKER_FILM_BOUNDS } from '../utils/sticker-film-format.js';
import { STICKER_WEBP_BOUNDS } from '../utils/sticker-webp-format.js';
import { PACK_LANGUAGES, PACK_LIMITS, PACK_PRICE_MAX, PACK_SLUG_PATTERN, isReservedPackSlug, type PackLanguage, type PackNames } from './content-pack.js';
import { PACK_PUBLISHER_LIMITS, type PackPublisherRef } from './pack-publisher.js';
import { isStickerMood, type StickerMood } from './sticker-catalogue.js';
import { isStickerMomentFace, type StickerMomentFace } from './sticker-moment.js';
import {
  STICKER_ITEM_KEY_PATTERN,
  STICKER_PACK_LIMITS,
  STICKER_SLOT_PATTERN,
  STICKER_TEXT_ALIGNS,
  STICKER_TEXT_WEIGHTS,
  STICKER_ZONE_FONT_MAX_LENGTH,
  STICKER_ZONE_FONT_PATTERN,
  fitStickerText,
  longestStickerText,
  type StickerTextBox,
  type StickerTextZone,
} from './sticker-pack.js';
import { STICKER_REF_LIMITS, STICKER_VARIANT_ANY_LANGUAGE, isFilledStickerText } from './sticker-ref.js';
import { readStickerGauges, type StickerGauge } from './sticker-gauge.js';
import { readStickerZoneSplit } from './sticker-zone-pieces.js';
import { isStickerSort, type StickerSort } from './sticker-pack-aliases.js';

export const STICKER_ASSET_FORMATS = ['lottie', 'webp'] as const;
export type StickerAssetFormat = (typeof STICKER_ASSET_FORMATS)[number];

export { STICKER_VARIANT_ANY_LANGUAGE };
export type StickerVariantLanguage = PackLanguage | typeof STICKER_VARIANT_ANY_LANGUAGE;

/**
 * TOUS les plafonds du manifeste, ceux qu'il emprunte compris : les vecteurs les portent un par un, et
 * chaque miroir compare les siens à ceux-ci. Toute longueur de texte se compte en unités UTF-16. Ce
 * qu'une référence nomme (la version, la clé d'un item, le nom d'une zone) a la borne de
 * `STICKER_REF_LIMITS` : une version publiée se référence toujours. Un pack publié porte autant d'items
 * qu'un pack proposé.
 */
export const STICKER_PACK_REVISION_LIMITS = {
  maxRev: STICKER_REF_LIMITS.maxRev,
  maxPackSlugLength: PACK_LIMITS.maxSlugLength,
  maxPublisherSlugLength: PACK_PUBLISHER_LIMITS.maxSlugLength,
  /** Le nom de boutique d'un éditeur (`PartnerProfile.displayName`). */
  maxPublisherNameLength: 60,
  maxNameLength: PACK_LIMITS.maxNameLength,
  maxDescriptionLength: PACK_LIMITS.maxDescriptionLength,
  maxPrice: PACK_PRICE_MAX,
  /** Le dossier « fait main » du catalogue en range 57. */
  maxCategories: 100,
  /** Une catégorie se nomme comme une combinaison : une clé que le pack se donne. */
  maxCategoryKeyLength: STICKER_PACK_LIMITS.maxKeyLength,
  /** Le plus long des 130 libellés du catalogue en fait 28, en arabe. */
  maxCategoryLabelLength: 40,
  minItems: STICKER_PACK_LIMITS.minItems,
  maxItems: STICKER_PACK_LIMITS.maxItems,
  maxKeyLength: STICKER_REF_LIMITS.maxKeyLength,
  maxTitleLength: 80,
  /** Un emoji de seize points de code, la borne d'une clé d'emoji. */
  maxAltLength: 32,
  maxKeywords: 24,
  maxKeywordLength: 64,
  /** Une variante par langue, et une pour toutes. */
  maxVariants: PACK_LANGUAGES.length + 1,
  /** Un entier sur 32 bits, que tout miroir décode tel quel. */
  maxVariantBytes: 2_147_483_647,
  maxZones: STICKER_PACK_LIMITS.maxZones,
  canvas: STICKER_PACK_LIMITS.canvas,
  minZoneEdge: STICKER_PACK_LIMITS.minZoneEdge,
  maxZoneRotation: STICKER_PACK_LIMITS.maxZoneRotation,
  /** L'identifiant d'une police de zone ; un identifiant inconnu du lecteur se lit, la police système l'écrit. */
  maxZoneFontLength: STICKER_ZONE_FONT_MAX_LENGTH,
  maxZoneLabelLength: 24,
  maxSlotLength: STICKER_REF_LIMITS.maxSlotNameLength,
  maxZoneTextLength: STICKER_PACK_LIMITS.maxTextLength,
  maxZoneLines: STICKER_PACK_LIMITS.maxLines,
  minFontSize: STICKER_PACK_LIMITS.minFontSize,
  maxFontSize: STICKER_PACK_LIMITS.maxFontSize,
  maxCombinations: STICKER_PACK_LIMITS.maxCombinations,
  maxCombinationKeyLength: STICKER_PACK_LIMITS.maxKeyLength,
} as const;

/** Le poids d'un actif au plus, par format : celui du profil de publication d'un film, et celui d'une image animée. */
export const STICKER_ASSET_MAX_BYTES: Readonly<Record<StickerAssetFormat, number>> = {
  lottie: PUBLICATION_STICKER_FILM_BOUNDS.maxPackedBytes,
  webp: STICKER_WEBP_BOUNDS.maxAnimatedBytes,
};

type CodePointRange = readonly [number, number];

/** Les espaces et fins de ligne d'ECMAScript, ceux que retire `String.prototype.trim` : aucun texte n'en commence ni n'en finit. */
export const STICKER_PACK_TEXT_WHITESPACE: readonly CodePointRange[] = [
  [0x0009, 0x000d],
  [0x0020, 0x0020],
  [0x00a0, 0x00a0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
  [0xfeff, 0xfeff],
];

export type StickerPackVariant = {
  readonly lang: StickerVariantLanguage;
  readonly format: StickerAssetFormat;
  /** L'empreinte SHA-256 de l'actif, en hexadécimal minuscule. */
  readonly sha256: string;
  readonly bytes: number;
};

export type StickerPackLanguageMap<T> = { readonly [L in PackLanguage]?: T };

/**
 * Une catégorie du pack, celle que lit la loi de recherche (`utils/sticker-search.ts`) : la variété des
 * suggestions et le libellé de la fiche d'un sticker. Elle appartient à son manifeste : son libellé est
 * celui que ce manifeste lui donne, jamais celui d'un autre pack.
 */
export type StickerPackCategory = {
  readonly key: string;
  /** Toujours en français, et dans les autres langues que l'éditeur sert. */
  readonly labels: StickerPackLanguageMap<string>;
};

export type StickerPackItemMeaning = {
  readonly mood?: StickerMood;
  /** La clé d'une catégorie du MÊME manifeste. */
  readonly category?: string;
  readonly keywords: StickerPackLanguageMap<readonly string[]>;
  readonly moment?: StickerMomentFace;
};

export type StickerPackItem = {
  readonly key: string;
  /** Toujours en français, et dans les autres langues que l'éditeur sert. */
  readonly titles: StickerPackLanguageMap<string>;
  readonly alt: string;
  readonly meaning: StickerPackItemMeaning;
  readonly variants: readonly StickerPackVariant[];
  readonly zones: readonly StickerTextZone[];
  /**
   * Les jauges qui montrent la valeur d'une zone (#23532), peintes par le client par-dessus l'actif. Absent
   * sans jauge ; une jauge que ce lecteur ne comprend pas, ou qui lit un emplacement sans zone, se retire.
   */
  readonly gauges?: readonly StickerGauge[];
  /**
   * Sa sorte, DÉCLARÉE (#23999) : fixe, animé, instant (rempli à l'envoi) ou live (mis à jour en direct).
   * Absente d'un manifeste d'avant la norme ; une sorte que ce lecteur ne connaît pas se retire.
   */
  readonly sort?: StickerSort;
};

export type StickerPackRevision = {
  readonly pack: string;
  readonly rev: number;
  readonly publisher: PackPublisherRef;
  /** Toujours en français, et dans les autres langues que l'éditeur sert. */
  readonly names: PackNames;
  /** En Meeshes ; absent quand le pack est gratuit. */
  readonly price?: number;
  /** Dans l'ordre de l'éditeur ; un item en nomme une par sa clé. */
  readonly categories: readonly StickerPackCategory[];
  readonly items: readonly StickerPackItem[];
  readonly combinations: readonly StickerCombination[];
};

export type StickerPackRevisionProblemCode =
  | 'invalid'
  | 'reserved-slug'
  | 'duplicate-category'
  | 'duplicate-key'
  | 'unknown-category'
  | 'missing-any-variant'
  | 'duplicate-variant'
  | 'variant-too-heavy'
  | 'asset-address-collision'
  | 'duplicate-slot'
  | 'zones-overlap'
  | 'zone-outside'
  | 'font-range'
  | 'default-too-long'
  | 'default-overflows'
  | 'longest-overflows'
  | 'combination-unknown-item'
  | 'combination-fusion-has-zones'
  | 'combination-fusion-is-a-half'
  | 'duplicate-combination-key'
  | 'combination-pair-taken';

/** `path` suit le manifeste (`items.2.variants.1.lang`), vide pour le manifeste entier. */
export type StickerPackRevisionProblem = { readonly path: string; readonly code: StickerPackRevisionProblemCode };

export type StickerPackRevisionReading =
  | { readonly ok: true; readonly revision: StickerPackRevision }
  | { readonly ok: false; readonly problems: readonly StickerPackRevisionProblem[] };

const L = STICKER_PACK_REVISION_LIMITS;

const inRanges = (ranges: readonly CodePointRange[], point: number): boolean => ranges.some(([from, to]) => point >= from && point <= to);

/**
 * Un texte tel quel : rien ne le retouche, il est admis ou refusé. Il suit la loi des textes d'une
 * référence (`isFilledStickerText`), pour qu'aucun texte publié ne soit refusé à la lecture, et ne
 * commence ni ne finit par une espace. Les espaces sont toutes du plan de base : un bord se lit sur
 * son unité UTF-16.
 */
const isText = (max: number) => (value: string): boolean =>
  isFilledStickerText(value, max) &&
  [value.charCodeAt(0), value.charCodeAt(value.length - 1)].every((unit) => !inRanges(STICKER_PACK_TEXT_WHITESPACE, unit));

const text = (max: number) => z.string().check(z.refine(isText(max)));
const int = (min: number, max: number) => z.int().check(z.minimum(min), z.maximum(max));
const pattern = (regex: RegExp, max: number) => z.string().check(z.refine((value) => value.length <= max && regex.test(value)));

/** Une clé d'item : chiffres, lettres, « . », « _ » et « - », sans en commencer ni en finir, sans « .. ». */
const ITEM_KEY_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const itemKey = z.string().check(z.refine((key) => key.length <= L.maxKeyLength && ITEM_KEY_PATTERN.test(key) && !key.includes('..')));
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

const hasFrench = (map: object): boolean => Object.prototype.hasOwnProperty.call(map, 'fr');

/** Une valeur par langue des sept ; le français, quand il est exigé, est la langue de repli de tous les clients. */
const languageMap = <T extends z.core.SomeType>(value: T) => z.partialRecord(z.enum(PACK_LANGUAGES), value);
const frenchFirst = <T extends z.core.SomeType>(value: T) => languageMap(value).check(z.refine(hasFrench, { path: ['fr'] }));

const publisherSchema = z.object({
  slug: pattern(PACK_SLUG_PATTERN, L.maxPublisherSlugLength),
  name: text(L.maxPublisherNameLength),
  verified: z.boolean(),
  official: z.boolean(),
});

const nameSchema = z.object({ name: text(L.maxNameLength), description: text(L.maxDescriptionLength) });

/** La clé d'une catégorie : celle d'une combinaison, ni capitale ni point. */
const categoryKey = pattern(STICKER_ITEM_KEY_PATTERN, L.maxCategoryKeyLength);
const categorySchema = z.object({ key: categoryKey, labels: frenchFirst(text(L.maxCategoryLabelLength)) });

const variantSchema = z.object({
  lang: z.enum([...PACK_LANGUAGES, STICKER_VARIANT_ANY_LANGUAGE]),
  format: z.enum(STICKER_ASSET_FORMATS),
  sha256: z.string().check(z.regex(SHA256_PATTERN)),
  bytes: int(1, L.maxVariantBytes),
});

const zoneSchema = z.object({
  slot: pattern(STICKER_SLOT_PATTERN, L.maxSlotLength),
  label: text(L.maxZoneLabelLength),
  box: z.object({
    x: int(0, L.canvas),
    y: int(0, L.canvas),
    width: int(L.minZoneEdge, L.canvas),
    height: int(L.minZoneEdge, L.canvas),
  }),
  defaultText: text(L.maxZoneTextLength),
  maxLength: int(1, L.maxZoneTextLength),
  maxLines: int(1, L.maxZoneLines),
  minFontSize: int(L.minFontSize, L.maxFontSize),
  maxFontSize: int(L.minFontSize, L.maxFontSize),
  color: z.string().check(z.regex(COLOR_PATTERN)),
  weight: z.enum(STICKER_TEXT_WEIGHTS),
  align: z.enum(STICKER_TEXT_ALIGNS),
  rotation: z.optional(z.number().check(z.gte(-L.maxZoneRotation), z.lte(L.maxZoneRotation))),
  font: z.optional(pattern(STICKER_ZONE_FONT_PATTERN, L.maxZoneFontLength)),
  split: z.optional(z.unknown()),
});

const itemSchema = z.object({
  key: itemKey,
  titles: frenchFirst(text(L.maxTitleLength)),
  alt: text(L.maxAltLength),
  meaning: z.object({
    mood: z.optional(z.unknown()),
    category: z.optional(categoryKey),
    keywords: z.optional(languageMap(z.array(text(L.maxKeywordLength)).check(z.maxLength(L.maxKeywords)))),
    moment: z.optional(z.unknown()),
  }),
  variants: z.array(variantSchema).check(z.minLength(1), z.maxLength(L.maxVariants)),
  zones: z.optional(z.array(zoneSchema).check(z.maxLength(L.maxZones))),
  gauges: z.optional(z.unknown()),
  sort: z.optional(z.unknown()),
});

const combinationKey = pattern(STICKER_ITEM_KEY_PATTERN, L.maxCombinationKeyLength);
const combinationSchema = z.object({ key: combinationKey, a: itemKey, b: itemKey, fusion: itemKey });

const revisionSchema = z.object({
  pack: pattern(PACK_SLUG_PATTERN, L.maxPackSlugLength),
  rev: int(1, L.maxRev),
  publisher: publisherSchema,
  names: frenchFirst(nameSchema),
  price: z.optional(z.nullable(int(1, L.maxPrice))),
  categories: z.optional(z.array(categorySchema).check(z.maxLength(L.maxCategories))),
  items: z.array(itemSchema).check(z.minLength(L.minItems), z.maxLength(L.maxItems)),
  combinations: z.optional(z.array(combinationSchema).check(z.maxLength(L.maxCombinations))),
});

type ParsedRevision = z.infer<typeof revisionSchema>;
type ParsedItem = ParsedRevision['items'][number];

/** Les indices qui répètent une valeur déjà vue plus tôt dans la liste. */
const repeated = (values: readonly string[]): readonly number[] => {
  const first = new Map<string, number>();
  values.forEach((value, index) => {
    if (!first.has(value)) first.set(value, index);
  });
  return values.flatMap((value, index) => (first.get(value) === index ? [] : [index]));
};

const overlaps = (a: StickerTextBox, b: StickerTextBox): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const problem = (path: string, code: StickerPackRevisionProblemCode): StickerPackRevisionProblem => ({ path, code });

/**
 * Le nom de fichier d'un actif : les seize premiers caractères de son empreinte, puis son format. Il ne
 * désigne qu'un actif, sans le prouver : ce qu'un client sert de son cache se juge à l'empreinte ENTIÈRE.
 */
export const stickerAssetFile = (variant: Pick<StickerPackVariant, 'sha256' | 'format'>): string => `${variant.sha256.slice(0, 16)}.${variant.format}`;

/** L'adresse d'un actif, servie sans expiration : `/api/v1/pack-assets/<sha16>.<ext>`. */
export const stickerAssetPath = (variant: Pick<StickerPackVariant, 'sha256' | 'format'>): string => packAssetsEndpoints.byFile(stickerAssetFile(variant));

/** Ce que le manifeste entier déclare et que chaque item lit : ses catégories, et l'actif que désigne chaque adresse. */
type ManifestScope = { readonly categories: ReadonlySet<string>; readonly assets: ReadonlyMap<string, StickerPackVariant> };

/** À chaque adresse, la PREMIÈRE variante du manifeste qui la porte, items dans l'ordre puis variantes dans l'ordre : elle lie l'adresse à son actif. */
const firstVariantAtEachAddress = (items: readonly ParsedItem[]): ReadonlyMap<string, StickerPackVariant> => {
  const first = new Map<string, StickerPackVariant>();
  items.forEach((item) => {
    item.variants.forEach((variant) => {
      const address = stickerAssetFile(variant);
      if (!first.has(address)) first.set(address, variant);
    });
  });
  return first;
};

/** Deux variantes à la même adresse désignent le même actif : même empreinte entière, même poids. */
const sameAsset = (a: StickerPackVariant, b: StickerPackVariant): boolean => a.sha256 === b.sha256 && a.bytes === b.bytes;

/**
 * Chaque item a sa variante `*`, celle de tout lecteur dont l'item ne parle pas la langue : seule, elle
 * sert tout le monde ; à côté de variantes de langue, elle peut avoir l'empreinte de l'une d'elles. Sans
 * elle, une référence sans langue ne trouverait rien pour un lecteur hors des langues de l'item. Puis
 * chaque variante en double, trop lourde, ou à une adresse qu'une variante précédente lie à un AUTRE
 * actif : sans cela, un éditeur ferait voir à un destinataire l'image qu'il n'a pas citée.
 */
const variantProblems = (
  variants: readonly StickerPackVariant[],
  path: string,
  assets: ManifestScope['assets'],
): readonly StickerPackRevisionProblem[] => {
  const twice = new Set(repeated(variants.map((variant) => variant.lang)));
  const servesEveryone = variants.some((variant) => variant.lang === STICKER_VARIANT_ANY_LANGUAGE);
  return [
    ...(servesEveryone ? [] : [problem(`${path}.variants`, 'missing-any-variant')]),
    ...variants.flatMap((variant, j) => [
      ...(twice.has(j) ? [problem(`${path}.variants.${j}.lang`, 'duplicate-variant')] : []),
      ...(variant.bytes > STICKER_ASSET_MAX_BYTES[variant.format] ? [problem(`${path}.variants.${j}.bytes`, 'variant-too-heavy')] : []),
      ...(sameAsset(assets.get(stickerAssetFile(variant)) ?? variant, variant) ? [] : [problem(`${path}.variants.${j}`, 'asset-address-collision')]),
    ]),
  ];
};

/** Une zone mal formée d'abord ; une zone bien formée doit loger son texte par défaut et le plus long texte admis. */
const singleZoneProblems = (zone: Omit<StickerTextZone, 'split'>, path: string): readonly StickerPackRevisionProblem[] => {
  const misshapen = [
    ...(zone.box.x + zone.box.width > L.canvas || zone.box.y + zone.box.height > L.canvas ? [problem(`${path}.box`, 'zone-outside')] : []),
    ...(zone.minFontSize > zone.maxFontSize ? [problem(`${path}.minFontSize`, 'font-range')] : []),
    ...(zone.defaultText.length > zone.maxLength ? [problem(`${path}.defaultText`, 'default-too-long')] : []),
  ];
  if (misshapen.length > 0) return misshapen;
  return [
    ...(fitStickerText(zone.defaultText, zone) === null ? [problem(`${path}.defaultText`, 'default-overflows')] : []),
    ...(fitStickerText(longestStickerText(zone), zone) === null ? [problem(`${path}.maxLength`, 'longest-overflows')] : []),
  ];
};

const zoneProblems = (zones: readonly Omit<StickerTextZone, 'split'>[], path: string): readonly StickerPackRevisionProblem[] => [
  ...repeated(zones.map((zone) => zone.slot)).map((i) => problem(`${path}.zones.${i}.slot`, 'duplicate-slot')),
  ...zones.flatMap((zone, i) => (zones.slice(0, i).some((other) => overlaps(zone.box, other.box)) ? [problem(`${path}.zones.${i}.box`, 'zones-overlap')] : [])),
  ...zones.flatMap((zone, i) => singleZoneProblems(zone, `${path}.zones.${i}`)),
];

/** Sa catégorie d'abord (`meaning` précède `variants`), que le manifeste doit déclarer ; puis ses variantes et ses zones. */
const itemProblems = (item: ParsedItem, path: string, scope: ManifestScope): readonly StickerPackRevisionProblem[] => [
  ...(item.meaning.category === undefined || scope.categories.has(item.meaning.category) ? [] : [problem(`${path}.meaning.category`, 'unknown-category')]),
  ...variantProblems(item.variants, path, scope.assets),
  ...zoneProblems(item.zones ?? [], path),
];

const COMBINATION_ROLES = ['a', 'b', 'fusion'] as const;

/** Où le manifeste porte chaque refus de la table des combinaisons, et sous quel code. */
const COMBINATION_REFUSALS: Readonly<Record<StickerCombinationRefusal, { readonly at: string; readonly code: StickerPackRevisionProblemCode }>> = {
  malformed: { at: '', code: 'invalid' },
  'fusion-is-a-half': { at: '.fusion', code: 'combination-fusion-is-a-half' },
  'key-taken': { at: '.key', code: 'duplicate-combination-key' },
  'pair-taken': { at: '', code: 'combination-pair-taken' },
};

/**
 * Un rôle qui ne nomme aucun item du manifeste est dit d'abord, et seul. Sinon, une fusion à zones de texte
 * (elle s'affiche d'elle-même, et personne n'en a écrit les zones), puis ce que la table que lisent les
 * clients refuse. Une clé nomme le PREMIER item qui la porte, celui que `duplicate-key` garde.
 */
const combinationProblems = (items: readonly ParsedItem[], combinations: readonly StickerCombination[]): readonly StickerPackRevisionProblem[] => {
  const keys = new Set(items.map((item) => item.key));
  const unknown = combinations.flatMap((combination, k) =>
    COMBINATION_ROLES.filter((role) => !keys.has(combination[role])).map((role) => problem(`combinations.${k}.${role}`, 'combination-unknown-item')),
  );
  if (unknown.length > 0) return unknown;
  const named = new Map<string, ParsedItem>();
  items.forEach((item) => {
    if (!named.has(item.key)) named.set(item.key, item);
  });
  const fusionsWithZones = combinations.flatMap((combination, k) =>
    (named.get(combination.fusion)?.zones ?? []).length > 0 ? [problem(`combinations.${k}.fusion`, 'combination-fusion-has-zones')] : [],
  );
  const refused = stickerCombinationTable(combinations).refused.map(({ combination, reason }) => {
    const { at, code } = COMBINATION_REFUSALS[reason];
    return problem(`combinations.${combinations.indexOf(combination)}${at}`, code);
  });
  return [...fusionsWithZones, ...refused];
};

/** Dans l'ordre des champs du manifeste : le slug, les catégories, les items un à un, les combinaisons. */
const revisionProblems = (parsed: ParsedRevision): readonly StickerPackRevisionProblem[] => {
  const categoryKeys = (parsed.categories ?? []).map((category) => category.key);
  const scope: ManifestScope = { categories: new Set(categoryKeys), assets: firstVariantAtEachAddress(parsed.items) };
  return [
    ...(isReservedPackSlug('sticker', parsed.pack, {}) ? [problem('pack', 'reserved-slug')] : []),
    ...repeated(categoryKeys).map((i) => problem(`categories.${i}.key`, 'duplicate-category')),
    ...repeated(parsed.items.map((item) => item.key)).map((i) => problem(`items.${i}.key`, 'duplicate-key')),
    ...parsed.items.flatMap((item, i) => itemProblems(item, `items.${i}`, scope)),
    ...combinationProblems(parsed.items, parsed.combinations ?? []),
  ];
};

const meaningOf = ({ mood, category, keywords, moment }: ParsedItem['meaning']): StickerPackItemMeaning => ({
  keywords: keywords ?? {},
  ...(isStickerMood(mood) ? { mood } : {}),
  ...(category === undefined ? {} : { category }),
  ...(isStickerMomentFace(moment) ? { moment: { ...moment } } : {}),
});

type ParsedZone = NonNullable<ParsedItem['zones']>[number];

/** Une zone et ses morceaux (#23531) : une répartition que ce lecteur ne lit pas se retire, la zone reste. */
const zoneOf = ({ split, ...zone }: ParsedZone): StickerTextZone => {
  const pieces = readStickerZoneSplit(split, zone);
  return pieces === undefined ? zone : { ...zone, split: pieces };
};

const itemOf = (item: ParsedItem): StickerPackItem => {
  const zones = (item.zones ?? []).map(zoneOf);
  const gauges = readStickerGauges(item.gauges, zones.map((zone) => zone.slot));
  return {
    key: item.key,
    titles: item.titles,
    alt: item.alt,
    meaning: meaningOf(item.meaning),
    variants: item.variants,
    zones,
    ...(gauges.length === 0 ? {} : { gauges }),
    ...(isStickerSort(item.sort) ? { sort: item.sort } : {}),
  };
};

const revisionOf = (parsed: ParsedRevision): StickerPackRevision => ({
  pack: parsed.pack,
  rev: parsed.rev,
  publisher: parsed.publisher,
  names: parsed.names,
  ...(parsed.price === undefined || parsed.price === null ? {} : { price: parsed.price }),
  categories: parsed.categories ?? [],
  items: parsed.items.map(itemOf),
  combinations: parsed.combinations ?? [],
});

const pathOf = (path: readonly PropertyKey[]): string => path.map(String).join('.');

const tooManyItems = (input: unknown): boolean =>
  typeof input === 'object' && input !== null && 'items' in input && Array.isArray(input.items) && input.items.length > L.maxItems;

const hasOwn = (value: unknown, key: string): boolean => typeof value === 'object' && value !== null && Object.prototype.hasOwnProperty.call(value, key);
const field = (value: unknown, key: string): unknown => (hasOwn(value, key) ? (value as Readonly<Record<string, unknown>>)[key] : undefined);
const entriesOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/**
 * La clé `__proto__` d'une carte de langue. Ce n'est pas une langue, et la forme la tairait au lieu de la
 * refuser : elle est dite ici, comme le dirait un miroir.
 */
const protoKeys = (input: unknown): readonly StickerPackRevisionProblem[] =>
  [
    ['names', field(input, 'names')] as const,
    ...entriesOf(field(input, 'categories')).map((category, i) => [`categories.${i}.labels`, field(category, 'labels')] as const),
    ...entriesOf(field(input, 'items')).flatMap((item, i) => [
      [`items.${i}.titles`, field(item, 'titles')] as const,
      [`items.${i}.meaning.keywords`, field(field(item, 'meaning'), 'keywords')] as const,
    ]),
  ].flatMap(([path, map]) => (hasOwn(map, '__proto__') ? [problem(`${path}.__proto__`, 'invalid')] : []));

/**
 * Lit le manifeste d'une version de pack. Rend sa copie, qui ne porte que les
 * champs connus, ou ses problèmes : `invalid` quand la forme refuse un champ
 * (et rien d'autre), sinon chaque invariant violé, dans un ordre fixe. Un
 * manifeste de plus de `STICKER_PACK_REVISION_LIMITS.maxItems` items est
 * refusé sans être parcouru.
 */
export function readStickerPackRevision(input: unknown): StickerPackRevisionReading {
  if (tooManyItems(input)) return { ok: false, problems: [problem('items', 'invalid')] };
  const parsed = revisionSchema.safeParse(input);
  const strays = protoKeys(input);
  if (!parsed.success) return { ok: false, problems: [...strays, ...parsed.error.issues.map((issue) => problem(pathOf(issue.path), 'invalid'))] };
  if (strays.length > 0) return { ok: false, problems: strays };
  const problems = revisionProblems(parsed.data);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, revision: revisionOf(parsed.data) };
}
