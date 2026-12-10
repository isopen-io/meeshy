/**
 * LE MANIFESTE D'UNE VERSION DE PACK DE STICKERS (#23141, #23143) — ce que
 * publie un pack à chaque version IMMUABLE, et ce que lit chaque client pour
 * afficher un sticker cité par référence (`(pack, rev, key)`).
 *
 * Un pack est un ensemble d'items d'un éditeur. Un item a une clé, un titre en
 * sept langues, un emoji de repli (`alt`), un sens (humeur, mots-clés,
 * moment), ses VARIANTES et ses capacités, cumulables :
 * - **animé** : lu dans l'actif, jamais déclaré ;
 * - **à zones de texte** : 0 à 3 zones que l'expéditeur remplit ;
 * - **combinable** : la table des combinaisons du pack.
 *
 * Une variante est un actif pour une langue, ou pour toutes (`*`), dans l'un
 * des deux formats (`.lottie`, `.webp`), adressé par son empreinte. Son poids
 * se juge au plafond de son format, le même pour Meeshy et pour un tiers.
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
  fitStickerText,
  longestStickerText,
  type StickerTextBox,
  type StickerTextZone,
} from './sticker-pack.js';
import { STICKER_REF_LIMITS, STICKER_VARIANT_ANY_LANGUAGE } from './sticker-ref.js';

export const STICKER_ASSET_FORMATS = ['lottie', 'webp'] as const;
export type StickerAssetFormat = (typeof STICKER_ASSET_FORMATS)[number];

export { STICKER_VARIANT_ANY_LANGUAGE };
export type StickerVariantLanguage = PackLanguage | typeof STICKER_VARIANT_ANY_LANGUAGE;

/**
 * Les plafonds du manifeste. Toute longueur de texte se compte en unités UTF-16. Ce qu'une référence
 * nomme (la version, la clé d'un item, le nom d'une zone) a la borne de `STICKER_REF_LIMITS` : une
 * version publiée se référence toujours.
 */
export const STICKER_PACK_REVISION_LIMITS = {
  maxRev: STICKER_REF_LIMITS.maxRev,
  maxKeyLength: STICKER_REF_LIMITS.maxKeyLength,
  maxTitleLength: 80,
  /** Un emoji de seize points de code, la borne d'une clé d'emoji. */
  maxAltLength: 32,
  maxKeywords: 24,
  maxKeywordLength: 64,
  /** Une variante par langue, et une pour toutes. */
  maxVariants: PACK_LANGUAGES.length + 1,
  /** Le nom de boutique d'un éditeur (`PartnerProfile.displayName`). */
  maxPublisherNameLength: 60,
  maxZoneLabelLength: 24,
  maxSlotLength: STICKER_REF_LIMITS.maxSlotNameLength,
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

/** Ce qu'aucun texte ne porte : contrôles C0 et C1, séparateurs de ligne et de paragraphe, formatage bidirectionnel, demi-paires de substitution. */
export const STICKER_PACK_TEXT_FORBIDDEN: readonly CodePointRange[] = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x061c, 0x061c],
  [0x200e, 0x200f],
  [0x2028, 0x202e],
  [0x2066, 0x2069],
  [0xd800, 0xdfff],
];

export type StickerPackVariant = {
  readonly lang: StickerVariantLanguage;
  readonly format: StickerAssetFormat;
  /** L'empreinte SHA-256 de l'actif, en hexadécimal minuscule. */
  readonly sha256: string;
  readonly bytes: number;
};

export type StickerPackLanguageMap<T> = { readonly [L in PackLanguage]?: T };

export type StickerPackItemMeaning = {
  readonly mood?: StickerMood;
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
};

export type StickerPackRevision = {
  readonly pack: string;
  readonly rev: number;
  readonly publisher: PackPublisherRef;
  /** Toujours en français, et dans les autres langues que l'éditeur sert. */
  readonly names: PackNames;
  /** En Meeshes ; absent quand le pack est gratuit. */
  readonly price?: number;
  readonly items: readonly StickerPackItem[];
  readonly combinations: readonly StickerCombination[];
};

export type StickerPackRevisionProblemCode =
  | 'invalid'
  | 'reserved-slug'
  | 'duplicate-key'
  | 'duplicate-variant'
  | 'lone-variant-language'
  | 'variant-too-heavy'
  | 'duplicate-slot'
  | 'zones-overlap'
  | 'zone-outside'
  | 'font-range'
  | 'default-too-long'
  | 'default-overflows'
  | 'longest-overflows'
  | 'combination-unknown-item'
  | 'combination-fusion-is-a-half'
  | 'duplicate-combination-key'
  | 'combination-pair-taken';

/** `path` suit le manifeste (`items.2.variants.1.lang`), vide pour le manifeste entier. */
export type StickerPackRevisionProblem = { readonly path: string; readonly code: StickerPackRevisionProblemCode };

export type StickerPackRevisionReading =
  | { readonly ok: true; readonly revision: StickerPackRevision }
  | { readonly ok: false; readonly problems: readonly StickerPackRevisionProblem[] };

const L = STICKER_PACK_REVISION_LIMITS;
const P = STICKER_PACK_LIMITS;

const inRanges = (ranges: readonly CodePointRange[], point: number): boolean => ranges.some(([from, to]) => point >= from && point <= to);

/** Un texte tel quel : rien ne le retouche, il est admis ou refusé. */
const isText = (max: number) => (value: string): boolean => {
  const points = Array.from(value, (char) => char.codePointAt(0) ?? 0);
  const [first] = points;
  const last = points[points.length - 1];
  if (first === undefined || last === undefined || value.length > max) return false;
  if (inRanges(STICKER_PACK_TEXT_WHITESPACE, first) || inRanges(STICKER_PACK_TEXT_WHITESPACE, last)) return false;
  return points.every((point) => !inRanges(STICKER_PACK_TEXT_FORBIDDEN, point));
};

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
  slug: pattern(PACK_SLUG_PATTERN, PACK_PUBLISHER_LIMITS.maxSlugLength),
  name: text(L.maxPublisherNameLength),
  verified: z.boolean(),
  official: z.boolean(),
});

const nameSchema = z.object({ name: text(PACK_LIMITS.maxNameLength), description: text(PACK_LIMITS.maxDescriptionLength) });

const variantSchema = z.object({
  lang: z.enum([...PACK_LANGUAGES, STICKER_VARIANT_ANY_LANGUAGE]),
  format: z.enum(STICKER_ASSET_FORMATS),
  sha256: z.string().check(z.regex(SHA256_PATTERN)),
  bytes: z.int().check(z.minimum(1)),
});

const zoneSchema = z.object({
  slot: pattern(STICKER_SLOT_PATTERN, L.maxSlotLength),
  label: text(L.maxZoneLabelLength),
  box: z.object({
    x: int(0, P.canvas),
    y: int(0, P.canvas),
    width: int(P.minZoneEdge, P.canvas),
    height: int(P.minZoneEdge, P.canvas),
  }),
  defaultText: text(P.maxTextLength),
  maxLength: int(1, P.maxTextLength),
  maxLines: int(1, P.maxLines),
  minFontSize: int(P.minFontSize, P.maxFontSize),
  maxFontSize: int(P.minFontSize, P.maxFontSize),
  color: z.string().check(z.regex(COLOR_PATTERN)),
  weight: z.enum(STICKER_TEXT_WEIGHTS),
  align: z.enum(STICKER_TEXT_ALIGNS),
});

const itemSchema = z.object({
  key: itemKey,
  titles: frenchFirst(text(L.maxTitleLength)),
  alt: text(L.maxAltLength),
  meaning: z.object({
    mood: z.optional(z.unknown()),
    keywords: z.optional(languageMap(z.array(text(L.maxKeywordLength)).check(z.maxLength(L.maxKeywords)))),
    moment: z.optional(z.unknown()),
  }),
  variants: z.array(variantSchema).check(z.minLength(1), z.maxLength(L.maxVariants)),
  zones: z.optional(z.array(zoneSchema).check(z.maxLength(P.maxZones))),
});

const combinationKey = pattern(STICKER_ITEM_KEY_PATTERN, P.maxKeyLength);
const combinationSchema = z.object({ key: combinationKey, a: itemKey, b: itemKey, fusion: itemKey });

const revisionSchema = z.object({
  pack: pattern(PACK_SLUG_PATTERN, PACK_LIMITS.maxSlugLength),
  rev: int(1, L.maxRev),
  publisher: publisherSchema,
  names: frenchFirst(nameSchema),
  price: z.optional(z.nullable(int(1, PACK_PRICE_MAX))),
  items: z.array(itemSchema).check(z.minLength(P.minItems), z.maxLength(P.maxItems)),
  combinations: z.optional(z.array(combinationSchema).check(z.maxLength(P.maxCombinations))),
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
 * Une variante en double, une variante seule qui porte une langue, une variante trop lourde. Une variante
 * seule sert tous les lecteurs : sa langue est `*`, sans quoi une référence qui ne la nomme pas ne trouve rien.
 */
const variantProblems = (variants: readonly StickerPackVariant[], path: string): readonly StickerPackRevisionProblem[] => {
  const twice = new Set(repeated(variants.map((variant) => variant.lang)));
  const alone = variants.length === 1;
  return variants.flatMap((variant, j) => [
    ...(twice.has(j) ? [problem(`${path}.variants.${j}.lang`, 'duplicate-variant')] : []),
    ...(alone && variant.lang !== STICKER_VARIANT_ANY_LANGUAGE ? [problem(`${path}.variants.${j}.lang`, 'lone-variant-language')] : []),
    ...(variant.bytes > STICKER_ASSET_MAX_BYTES[variant.format] ? [problem(`${path}.variants.${j}.bytes`, 'variant-too-heavy')] : []),
  ]);
};

/** Une zone mal formée d'abord ; une zone bien formée doit loger son texte par défaut et le plus long texte admis. */
const singleZoneProblems = (zone: StickerTextZone, path: string): readonly StickerPackRevisionProblem[] => {
  const misshapen = [
    ...(zone.box.x + zone.box.width > P.canvas || zone.box.y + zone.box.height > P.canvas ? [problem(`${path}.box`, 'zone-outside')] : []),
    ...(zone.minFontSize > zone.maxFontSize ? [problem(`${path}.minFontSize`, 'font-range')] : []),
    ...(zone.defaultText.length > zone.maxLength ? [problem(`${path}.defaultText`, 'default-too-long')] : []),
  ];
  if (misshapen.length > 0) return misshapen;
  return [
    ...(fitStickerText(zone.defaultText, zone) === null ? [problem(`${path}.defaultText`, 'default-overflows')] : []),
    ...(fitStickerText(longestStickerText(zone), zone) === null ? [problem(`${path}.maxLength`, 'longest-overflows')] : []),
  ];
};

const zoneProblems = (zones: readonly StickerTextZone[], path: string): readonly StickerPackRevisionProblem[] => [
  ...repeated(zones.map((zone) => zone.slot)).map((i) => problem(`${path}.zones.${i}.slot`, 'duplicate-slot')),
  ...zones.flatMap((zone, i) => (zones.slice(0, i).some((other) => overlaps(zone.box, other.box)) ? [problem(`${path}.zones.${i}.box`, 'zones-overlap')] : [])),
  ...zones.flatMap((zone, i) => singleZoneProblems(zone, `${path}.zones.${i}`)),
];

const itemProblems = (item: ParsedItem, path: string): readonly StickerPackRevisionProblem[] => [
  ...variantProblems(item.variants, path),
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

/** Un rôle qui ne nomme aucun item du manifeste est dit d'abord ; sinon, la table que lisent les clients juge le reste. */
const combinationProblems = (items: readonly ParsedItem[], combinations: readonly StickerCombination[]): readonly StickerPackRevisionProblem[] => {
  const keys = new Set(items.map((item) => item.key));
  const unknown = combinations.flatMap((combination, k) =>
    COMBINATION_ROLES.filter((role) => !keys.has(combination[role])).map((role) => problem(`combinations.${k}.${role}`, 'combination-unknown-item')),
  );
  if (unknown.length > 0) return unknown;
  return stickerCombinationTable(combinations).refused.map(({ combination, reason }) => {
    const { at, code } = COMBINATION_REFUSALS[reason];
    return problem(`combinations.${combinations.indexOf(combination)}${at}`, code);
  });
};

const revisionProblems = (parsed: ParsedRevision): readonly StickerPackRevisionProblem[] => [
  ...(isReservedPackSlug('sticker', parsed.pack, {}) ? [problem('pack', 'reserved-slug')] : []),
  ...repeated(parsed.items.map((item) => item.key)).map((i) => problem(`items.${i}.key`, 'duplicate-key')),
  ...parsed.items.flatMap((item, i) => itemProblems(item, `items.${i}`)),
  ...combinationProblems(parsed.items, parsed.combinations ?? []),
];

const meaningOf = ({ mood, keywords, moment }: ParsedItem['meaning']): StickerPackItemMeaning => ({
  keywords: keywords ?? {},
  ...(isStickerMood(mood) ? { mood } : {}),
  ...(isStickerMomentFace(moment) ? { moment: { ...moment } } : {}),
});

const itemOf = (item: ParsedItem): StickerPackItem => ({
  key: item.key,
  titles: item.titles,
  alt: item.alt,
  meaning: meaningOf(item.meaning),
  variants: item.variants,
  zones: item.zones ?? [],
});

const revisionOf = (parsed: ParsedRevision): StickerPackRevision => ({
  pack: parsed.pack,
  rev: parsed.rev,
  publisher: parsed.publisher,
  names: parsed.names,
  ...(parsed.price === undefined || parsed.price === null ? {} : { price: parsed.price }),
  items: parsed.items.map(itemOf),
  combinations: parsed.combinations ?? [],
});

const pathOf = (path: readonly PropertyKey[]): string => path.map(String).join('.');

const tooManyItems = (input: unknown): boolean =>
  typeof input === 'object' && input !== null && 'items' in input && Array.isArray(input.items) && input.items.length > P.maxItems;

/**
 * Lit le manifeste d'une version de pack. Rend sa copie, qui ne porte que les
 * champs connus, ou ses problèmes : `invalid` quand la forme refuse un champ
 * (et rien d'autre), sinon chaque invariant violé, dans un ordre fixe. Un
 * manifeste de plus de `STICKER_PACK_LIMITS.maxItems` items est refusé sans
 * être parcouru.
 */
export function readStickerPackRevision(input: unknown): StickerPackRevisionReading {
  if (tooManyItems(input)) return { ok: false, problems: [problem('items', 'invalid')] };
  const parsed = revisionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((issue) => problem(pathOf(issue.path), 'invalid')) };
  const problems = revisionProblems(parsed.data);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, revision: revisionOf(parsed.data) };
}

/** Le nom de fichier d'un actif : les seize premiers caractères de son empreinte, puis son format. */
export const stickerAssetFile = (variant: Pick<StickerPackVariant, 'sha256' | 'format'>): string => `${variant.sha256.slice(0, 16)}.${variant.format}`;

/** L'adresse d'un actif, servie sans expiration : `/api/v1/pack-assets/<sha16>.<ext>`. */
export const stickerAssetPath = (variant: Pick<StickerPackVariant, 'sha256' | 'format'>): string => packAssetsEndpoints.byFile(stickerAssetFile(variant));
