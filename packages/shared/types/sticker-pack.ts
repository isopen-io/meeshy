/**
 * LES PACKS DE STICKERS (#9141) — le format qu'un TIERS remplit pour proposer
 * des stickers à Meeshy, et que chaque utilisateur installe ou retire.
 *
 * Trois GENRES de sticker, et ce qui les distingue :
 * - `static` : une image fixe ;
 * - `cinematic` : une image ANIMÉE (GIF ou WebP animé) — le genre se vérifie
 *   dans les octets, jamais dans la déclaration ;
 * - `instant` : une image (fixe ou animée) portant une ou plusieurs ZONES DE
 *   TEXTE que l'expéditeur remplit au moment d'envoyer (un prénom, un lieu,
 *   un mot). Le texte ne DÉBORDE JAMAIS de sa zone, et c'est une garantie,
 *   pas une intention : `layoutStickerText` est l'unique mise en page des trois
 *   sites (validation, éditeur, rendu) ; la validation d'un pack PROUVE que le
 *   texte par défaut ET le plus long texte admis tiennent à la taille
 *   minimale ; au rendu, un texte que la métrique n'a pas su prévoir est
 *   tronqué avec « … », et la zone est en plus découpée.
 *
 * La métrique ne connaît pas la police du lecteur : elle compte une chasse par
 * classe de caractère. Elle ne majore pas encore celle des polices qui
 * dessinent (un emoji compte 0,64 em, Apple Color Emoji en dessine 1,44) : un
 * texte qu'elle déclare tenir peut être découpé au rendu (#23214).
 *
 * Mee, Meo et « Mee & Meo » sont les trois premiers packs : des packs
 * INTÉGRÉS, dessinés par le client (`BUILTIN_STICKER_PACKS`), qui s'installent
 * et se retirent exactement comme ceux des tiers.
 *
 * @see schema.prisma — `StickerPack`, `StickerPackItem`, `UserStickerPack`
 */
import * as z from 'zod/mini';
import {
  PACK_LIMITS,
  PACK_SLUG_PATTERN,
  PACK_STATUSES,
  isPackInstalled,
  isReservedPackSlug,
  type PackAssetRef,
  type PackLanguage,
  type PackNames,
  type PackRegistries,
  type PackStatus,
  type PackSummaryBase,
} from './content-pack.js';
import type { StickerPackFilm } from './sticker-pack-asset.js';
import { STICKER_ZONE_FONTS, type StickerZoneFont } from './sticker-zone-fonts.js';
import type { StickerZoneSplit } from './sticker-zone-split.js';
import { stickerCombinationTable, type StickerCombination, type StickerCombinationRefusal } from '../utils/sticker-combinations.js';

export const STICKER_KINDS = ['static', 'cinematic', 'instant'] as const;
export type StickerKind = (typeof STICKER_KINDS)[number];

/** Les statuts d'une proposition — ceux du moteur des packs (`content-pack.ts`), sous leur nom historique. */
export const STICKER_PACK_STATUSES = PACK_STATUSES;
export type StickerPackStatus = PackStatus;

export const STICKER_TEXT_WEIGHTS = ['regular', 'bold', 'black'] as const;
export type StickerTextWeight = (typeof STICKER_TEXT_WEIGHTS)[number];

export const STICKER_TEXT_ALIGNS = ['start', 'center', 'end'] as const;
export type StickerTextAlign = (typeof STICKER_TEXT_ALIGNS)[number];

export const STICKER_PACK_LIMITS = {
  /** Le carré de référence des zones de texte, en pixels — celui du sticker gardé. */
  canvas: 512,
  minItems: 3,
  /** Le même plafond pour les packs de Meeshy et pour ceux des tiers (#23144) : le dossier « fait main » en compte 985. */
  maxItems: 1000,
  maxSlugLength: PACK_LIMITS.maxSlugLength,
  maxNameLength: PACK_LIMITS.maxNameLength,
  maxDescriptionLength: PACK_LIMITS.maxDescriptionLength,
  maxAuthorLength: PACK_LIMITS.maxAuthorLength,
  maxKeyLength: 32,
  maxTitleLength: 40,
  maxZones: 3,
  /** Chaque combinaison affiche une fusion, et une fusion est un sticker du pack. */
  maxCombinations: 40,
  maxLines: 3,
  /** Plus petit qu'un 14 px sur 512, le texte ne se lit plus dans une bulle. */
  minFontSize: 14,
  maxFontSize: 96,
  maxTextLength: 60,
  /** Une zone trop étroite ne loge pas même un mot court. */
  minZoneEdge: 32,
  /**
   * L'inclinaison d'une zone au plus, en degrés de part et d'autre (#23796) : celle d'une ligne penchée du
   * dessin (un Instant du catalogue écrit souvent de 2 à 6° de travers). Au-delà, la boîte sort du dessin.
   */
  maxZoneRotation: 45,
  /** Les propositions en attente d'un même auteur. */
  maxPendingPerAuthor: PACK_LIMITS.maxPendingPerAuthor,
  maxReviewNoteLength: PACK_LIMITS.maxReviewNoteLength,
} as const;

/** Le slug devient l'adresse du pack et le préfixe de ses gabarits : `pack.<slug>.<clé>`. */
export const STICKER_PACK_SLUG_PATTERN = PACK_SLUG_PATTERN;
export const STICKER_ITEM_KEY_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
/** Les clés de zone deviennent les clés de `MessageSticker.slots` — même forme que la passerelle admet. */
export const STICKER_SLOT_PATTERN = /^[a-z][a-zA-Z0-9]*$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
/** L'identifiant d'une police de zone (`STICKER_ZONE_FONTS`) : la lecture en admet un inconnu et l'écrit dans la police système. */
export const STICKER_ZONE_FONT_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const STICKER_ZONE_FONT_MAX_LENGTH = 40;
/** Les polices qu'un pack peut déclarer : la liste fermée que les clients savent servir (#23530). */
export const STICKER_ZONE_FONT_IDS = Object.keys(STICKER_ZONE_FONTS);

export type StickerTextBox = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

export type StickerTextZone = {
  /** La clé de la valeur dans `MessageSticker.slots`. */
  readonly slot: string;
  /** Ce que l'expéditeur lit au-dessus du champ (« Prénom », « Lieu »). */
  readonly label: string;
  readonly box: StickerTextBox;
  readonly defaultText: string;
  readonly maxLength: number;
  readonly maxLines: number;
  readonly minFontSize: number;
  readonly maxFontSize: number;
  readonly color: string;
  readonly weight: StickerTextWeight;
  readonly align: StickerTextAlign;
  /**
   * L'inclinaison de la zone, en degrés dans le sens des aiguilles, autour du centre de sa boîte (#23796).
   * Absente ⇒ droite. Un lecteur qui ne la connaît pas écrit le texte droit, dans la même boîte.
   */
  readonly rotation?: number;
  /**
   * La police de la zone, un identifiant de `STICKER_ZONE_FONTS` (#23530) : la mise en page mesure avec ses
   * chasses, et le rendu écrit dans son fichier, à sa graisse. Absente, ou inconnue du lecteur ⇒ la police
   * système à la graisse `weight`, mesurée par la loi de classe.
   */
  readonly font?: string;
  /**
   * Les MORCEAUX de la zone (#23531), quand sa valeur s'écrit en plusieurs endroits du dessin (deux lignes,
   * deux volets, une heure dans une phrase) : `sticker-zone-split.ts`. Absents ⇒ la valeur s'écrit entière
   * dans `box`, et c'est aussi ce qu'écrit un lecteur qui ne les connaît pas.
   */
  readonly split?: StickerZoneSplit;
};

export type StickerPackItemManifest = {
  readonly key: string;
  readonly title: string;
  /** Le repli d'un lecteur qui n'affiche aucune image. */
  readonly emoji: string;
  readonly kind: StickerKind;
  /** Le nom du fichier joint à la proposition. */
  readonly asset: string;
  readonly zones?: readonly StickerTextZone[];
  /**
   * Le nom du fichier joint qui porte le FILM de ce sticker (#22860) : le JSON de son animation,
   * jugé par `judgeStickerFilm`. Réservé au genre « cinematic » ; l'image reste son affiche.
   */
  readonly film?: string;
};

/**
 * Une combinaison déclarée par un pack (#22861) : deux moitiés et le sticker entier que leur réunion
 * affiche, tous trois des stickers DU PACK, nommés par leur clé. `key` est son nom dans le pack ; elle
 * est publiée sous `<slug>.<key>`, donc aucun créateur ne prend la clé d'un autre.
 */
export type StickerPackCombinationManifest = {
  readonly key: string;
  readonly a: string;
  readonly b: string;
  readonly fusion: string;
};

export type StickerPackManifest = {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly author: string;
  readonly items: readonly StickerPackItemManifest[];
  readonly combinations?: readonly StickerPackCombinationManifest[];
};

const L = STICKER_PACK_LIMITS;
const text = (max: number) => z.string().check(z.trim(), z.minLength(1), z.maxLength(max));
const int = (min: number, max: number) => z.int().check(z.minimum(min), z.maximum(max));
const pattern = (regex: RegExp, max: number) => z.string().check(z.regex(regex), z.maxLength(max));

const zoneSchema = z.object({
  slot: pattern(STICKER_SLOT_PATTERN, 32),
  label: text(24),
  box: z.object({
    x: int(0, L.canvas),
    y: int(0, L.canvas),
    width: int(L.minZoneEdge, L.canvas),
    height: int(L.minZoneEdge, L.canvas),
  }),
  defaultText: text(L.maxTextLength),
  maxLength: int(1, L.maxTextLength),
  maxLines: z._default(int(1, L.maxLines), 1),
  minFontSize: z._default(int(L.minFontSize, L.maxFontSize), L.minFontSize),
  maxFontSize: z._default(int(L.minFontSize, L.maxFontSize), 48),
  color: z._default(z.string().check(z.regex(COLOR_PATTERN)), '#1c1941'),
  weight: z._default(z.enum(STICKER_TEXT_WEIGHTS), 'black'),
  align: z._default(z.enum(STICKER_TEXT_ALIGNS), 'center'),
  rotation: z.optional(z.number().check(z.gte(-L.maxZoneRotation), z.lte(L.maxZoneRotation))),
  font: z.optional(z.string().check(z.refine((id) => isStickerZoneFont(id)))),
});

const itemSchema = z.object({
  key: pattern(STICKER_ITEM_KEY_PATTERN, L.maxKeyLength),
  title: text(L.maxTitleLength),
  emoji: text(16),
  kind: z.enum(STICKER_KINDS),
  asset: text(120),
  zones: z.optional(z.array(zoneSchema).check(z.maxLength(L.maxZones))),
  film: z.optional(text(120)),
});

const itemKey = pattern(STICKER_ITEM_KEY_PATTERN, L.maxKeyLength);
const combinationSchema = z.object({ key: itemKey, a: itemKey, b: itemKey, fusion: itemKey });
const combinationsSchema = z.array(combinationSchema).check(z.maxLength(L.maxCombinations));

const manifestSchema = z.object({
  slug: pattern(STICKER_PACK_SLUG_PATTERN, L.maxSlugLength),
  name: text(L.maxNameLength),
  description: text(L.maxDescriptionLength),
  author: text(L.maxAuthorLength),
  items: z.array(itemSchema).check(z.minLength(L.minItems), z.maxLength(L.maxItems)),
  combinations: z.optional(combinationsSchema),
});

/**
 * Ce qu'une proposition a de travers, nommé pour que l'éditeur le DISE à
 * l'endroit fautif. `path` suit le manifeste (`items.3.zones.0.box`).
 */
/**
 * Ce que le dépôt d'un pack admet AUJOURD'HUI (#22860) : le dépôt de films et
 * celui de combinaisons s'ouvrent chacun par son drapeau. L'outil de dépôt le
 * lit avant d'offrir de joindre un film ou de déclarer une combinaison ; une
 * réponse absente ou illisible (ancienne passerelle, réseau) vaut « fermé ».
 */
export type StickerPackSubmissionRules = { readonly films: boolean; readonly combinations: boolean };

export const CLOSED_STICKER_PACK_SUBMISSION_RULES: StickerPackSubmissionRules = { films: false, combinations: false };

export type StickerPackProblemCode =
  | 'invalid'
  | 'reserved-slug'
  | 'duplicate-key'
  | 'duplicate-asset'
  | 'duplicate-slot'
  | 'zones-required'
  | 'zones-forbidden'
  | 'zone-outside'
  | 'zones-overlap'
  | 'font-range'
  | 'default-too-long'
  | 'default-overflows'
  | 'longest-overflows'
  | 'film-forbidden'
  | 'combination-unknown-sticker'
  | 'combination-fusion-instant'
  | 'combination-fusion-is-a-half'
  | 'duplicate-combination-key'
  | 'combination-pair-taken';

export type StickerPackProblem = { readonly path: string; readonly code: StickerPackProblemCode };

export type StickerPackValidation =
  | { readonly ok: true; readonly manifest: StickerPackManifest }
  | { readonly ok: false; readonly problems: readonly StickerPackProblem[] };

const overlaps = (a: StickerTextBox, b: StickerTextBox): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const duplicates = <T,>(values: readonly T[]): readonly number[] =>
  values.flatMap((value, index) => (values.indexOf(value) < index ? [index] : []));

/** Le texte le plus large qu'une zone peut recevoir : sa longueur maximale en « M », la lettre latine la plus large. */
export const longestStickerText = (zone: Pick<StickerTextZone, 'maxLength'>): string => 'M'.repeat(zone.maxLength);

function zoneProblems(zone: StickerTextZone, path: string): readonly StickerPackProblem[] {
  const { box } = zone;
  const problems: StickerPackProblem[] = [];
  if (box.x + box.width > L.canvas || box.y + box.height > L.canvas) problems.push({ path: `${path}.box`, code: 'zone-outside' });
  if (zone.minFontSize > zone.maxFontSize) problems.push({ path: `${path}.minFontSize`, code: 'font-range' });
  if (zone.defaultText.length > zone.maxLength) problems.push({ path: `${path}.defaultText`, code: 'default-too-long' });
  if (problems.length > 0) return problems;
  if (fitStickerText(zone.defaultText, zone) === null) problems.push({ path: `${path}.defaultText`, code: 'default-overflows' });
  if (fitStickerText(longestStickerText(zone), zone) === null) problems.push({ path: `${path}.maxLength`, code: 'longest-overflows' });
  return problems;
}

/** Un film fait bouger un « cinématique » ; un fixe ne bouge pas, et un Instant écrit son texte sur une image. */
const filmProblems = (item: StickerPackItemManifest, path: string): readonly StickerPackProblem[] =>
  item.film !== undefined && item.kind !== 'cinematic' ? [{ path: `${path}.film`, code: 'film-forbidden' }] : [];

/** Chaque fichier joint d'une proposition, image ou film, avec l'endroit du manifeste qui le nomme. */
const attachedFiles = (items: readonly StickerPackItemManifest[]): readonly { readonly name: string; readonly path: string }[] =>
  items.flatMap((item, i) => [
    { name: item.asset, path: `items.${i}.asset` },
    ...(item.film === undefined ? [] : [{ name: item.film, path: `items.${i}.film` }]),
  ]);

function zoneAndTextProblems(item: StickerPackItemManifest, path: string): readonly StickerPackProblem[] {
  const zones = item.zones ?? [];
  if (item.kind !== 'instant') return zones.length > 0 ? [{ path: `${path}.zones`, code: 'zones-forbidden' }] : [];
  if (zones.length === 0) return [{ path: `${path}.zones`, code: 'zones-required' }];
  const slots = duplicates(zones.map((zone) => zone.slot)).map((i) => ({ path: `${path}.zones.${i}.slot`, code: 'duplicate-slot' as const }));
  const crossing = zones.flatMap((zone, i) =>
    zones.slice(0, i).some((other) => overlaps(zone.box, other.box)) ? [{ path: `${path}.zones.${i}.box`, code: 'zones-overlap' as const }] : [],
  );
  return [...slots, ...crossing, ...zones.flatMap((zone, i) => zoneProblems(zone, `${path}.zones.${i}`))];
}

const itemProblems = (item: StickerPackItemManifest, path: string): readonly StickerPackProblem[] => [
  ...zoneAndTextProblems(item, path),
  ...filmProblems(item, path),
];

const COMBINATION_ROLES = ['a', 'b', 'fusion'] as const;

/** Où le manifeste porte chaque refus de la table des combinaisons, et sous quel nom l'éditeur le dit. */
const COMBINATION_REFUSALS: Readonly<Record<StickerCombinationRefusal, { readonly at: string; readonly code: StickerPackProblemCode }>> = {
  malformed: { at: '', code: 'invalid' },
  'fusion-is-a-half': { at: '.fusion', code: 'combination-fusion-is-a-half' },
  'key-taken': { at: '.key', code: 'duplicate-combination-key' },
  'pair-taken': { at: '', code: 'combination-pair-taken' },
};

/**
 * Ce qu'un pack déclare de travers dans ses combinaisons (#22861). Un rôle qui ne nomme aucun sticker du
 * pack est dit d'abord ; le reste est jugé par la table partagée (`stickerCombinationTable`), la même
 * que lisent les clients, sur la forme PUBLIÉE des combinaisons.
 */
function combinationProblems(manifest: StickerPackManifest): readonly StickerPackProblem[] {
  const declared = manifest.combinations ?? [];
  const kinds = new Map(manifest.items.map((item) => [item.key, item.kind]));
  const unknown = declared.flatMap((combination, i) =>
    COMBINATION_ROLES.filter((role) => !kinds.has(combination[role])).map((role) => ({ path: `combinations.${i}.${role}`, code: 'combination-unknown-sticker' as const })),
  );
  if (unknown.length > 0) return unknown;
  const instant = declared.flatMap((combination, i) =>
    kinds.get(combination.fusion) === 'instant' ? [{ path: `combinations.${i}.fusion`, code: 'combination-fusion-instant' as const }] : [],
  );
  const published = publishedStickerPackCombinations(manifest.slug, declared);
  const refused = stickerCombinationTable(published).refused.map(({ combination, reason }) => {
    const { at, code } = COMBINATION_REFUSALS[reason];
    return { path: `combinations.${published.indexOf(combination)}${at}`, code };
  });
  return [...instant, ...refused];
}

/**
 * Valide un manifeste de pack — la MÊME fonction dans l'éditeur web (le tiers
 * voit ses erreurs avant d'envoyer) et dans la passerelle (qui ne se fie à
 * rien de ce que le client a vérifié).
 */
export function validateStickerPackManifest(input: unknown): StickerPackValidation {
  const parsed = manifestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, problems: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), code: 'invalid' as const })) };
  }
  const { combinations, ...rest } = parsed.data;
  const manifest: StickerPackManifest = combinations === undefined ? rest : { ...rest, combinations };
  const files = attachedFiles(manifest.items);
  const problems: readonly StickerPackProblem[] = [
    ...(isReservedStickerPackSlug(manifest.slug) ? [{ path: 'slug', code: 'reserved-slug' as const }] : []),
    ...duplicates(manifest.items.map((item) => item.key)).map((i) => ({ path: `items.${i}.key`, code: 'duplicate-key' as const })),
    ...duplicates(files.map((file) => file.name)).map((i) => ({ path: (files[i] as (typeof files)[number]).path, code: 'duplicate-asset' as const })),
    ...manifest.items.flatMap((item, i) => itemProblems(item, `items.${i}`)),
    ...combinationProblems(manifest),
  ];
  return problems.length > 0 ? { ok: false, problems } : { ok: true, manifest };
}

// ── La mise en page du texte d'un Instant ───────────────────────────────
//
// Les miroirs Swift et Kotlin la rejouent à l'identique sur les vecteurs de
// `fixtures/sticker-text-layout/`, dont le README écrit la définition. Quatre
// choix la rendent déterministe partout : un glyphe est un POINT DE CODE, une
// grappe se lit dans la catégorie M et dans des tables fixes, jamais dans la
// segmentation des plateformes, les espaces sont le `\s` de JavaScript, et une
// largeur se calcule en trois opérations dans un ordre fixe.

/** Interligne, en multiple de la taille de police. */
export const STICKER_LINE_HEIGHT = 1.2;

/** La ligne de base d'une ligne de texte, sous le haut de sa ligne, en multiple de la taille de police. */
export const STICKER_TEXT_BASELINE = 0.92;

const NARROW = new Set([...`il.,:;|!'’ı`]);
const WIDE = new Set([...'MWmw@%&']);
const WEIGHT_FACTOR: Readonly<Record<StickerTextWeight, number>> = { regular: 1, bold: 1.06, black: 1.1 };
const ELLIPSIS = '…';

/**
 * La chasse COMPTÉE d'un caractère, en fraction de la taille de police : à
 * partir de U+2E80 un peu plus d'un carré plein, une capitale A à Z trois
 * quarts. Elle ne majore pas toutes les polices qui dessinent (#23214).
 */
export function stickerGlyphAdvance(char: string, font?: string): number {
  const known = stickerZoneFont(font);
  const glyphClass = known === undefined ? null : stickerZoneGlyphClass(char);
  if (known !== undefined && glyphClass !== null) return known.advances[glyphClass];
  const code = char.codePointAt(0) ?? 0;
  if (char === ' ') return 0.34;
  if (NARROW.has(char)) return 0.36;
  if (WIDE.has(char)) return 0.98;
  if (code >= 0x2e80) return 1.12;
  if (char >= 'A' && char <= 'Z') return 0.78;
  return 0.64;
}

/** Les classes de glyphe qu'une police de zone mesure : le latin de base et le latin-1, où écrivent les langues latines des packs. */
export type StickerZoneGlyphClass = keyof StickerZoneFont['advances'];

const FONT_WIDE = new Set([...WIDE, 'Æ', 'æ', 'ß']);
type CodeSpans = readonly (readonly [number, number])[];
const FONT_CAPITALS: CodeSpans = [[0x41, 0x5a], [0xc0, 0xd6], [0xd8, 0xde]];
const FONT_SMALLS: CodeSpans = [[0x30, 0x39], [0x61, 0x7a], [0xdf, 0xf6], [0xf8, 0xff]];
const FONT_SYMBOLS: CodeSpans = [[0x21, 0x2f], [0x3a, 0x40], [0x5b, 0x60], [0x7b, 0x7e]];
const inSpans = (code: number, spans: CodeSpans): boolean => spans.some(([from, to]) => code >= from && code <= to);

/**
 * La classe d'un glyphe quand la zone déclare une police connue, dans cet ordre : l'espace, les étroits de la
 * loi, ses larges plus « Æ », « æ » et « ß », les capitales de A à Z et du latin-1 (sans « × »), les chiffres et
 * les minuscules du latin de base et du latin-1 (sans « ÷ »), puis la ponctuation et les symboles du latin de
 * base. `null` : la police ne le mesure pas, la loi de classe le compte.
 */
export function stickerZoneGlyphClass(char: string): StickerZoneGlyphClass | null {
  const code = char.codePointAt(0) ?? 0;
  if (char === ' ') return 'space';
  if (NARROW.has(char)) return 'narrow';
  if (FONT_WIDE.has(char)) return 'wide';
  if (inSpans(code, FONT_CAPITALS)) return 'capital';
  if (inSpans(code, FONT_SMALLS)) return 'small';
  return inSpans(code, FONT_SYMBOLS) ? 'symbol' : null;
}

/** La police d'une zone, si le lecteur la connaît : un identifiant inconnu vaut une zone sans police. */
export const stickerZoneFont = (font: string | undefined): StickerZoneFont | undefined =>
  font !== undefined && Object.prototype.hasOwnProperty.call(STICKER_ZONE_FONTS, font) ? STICKER_ZONE_FONTS[font] : undefined;

export const isStickerZoneFont = (font: string): boolean => stickerZoneFont(font) !== undefined;

/** La somme des chasses, de gauche à droite depuis `start` : un autre ordre ferait basculer une largeur posée sur le bord de la zone. */
const sumAdvances = (start: number, advances: readonly number[]): number => advances.reduce((sum, advance) => sum + advance, start);

/** Le facteur du poids : 1 dans une police connue, dont les chasses sont mesurées à sa graisse. */
const widthFactor = (weight: StickerTextWeight, font: string | undefined): number => (stickerZoneFont(font) === undefined ? WEIGHT_FACTOR[weight] : 1);

/** Une somme de chasses multipliée par la taille, PUIS par le facteur du poids. */
const scaledWidth = (advances: number, fontSize: number, factor: number): number => advances * fontSize * factor;

export const stickerTextWidth = (value: string, fontSize: number, weight: StickerTextWeight = 'regular', font?: string): number =>
  scaledWidth(sumAdvances(0, [...value].map((char) => stickerGlyphAdvance(char, font))), fontSize, widthFactor(weight, font));

/** Des plages de points de code, bornes comprises. */
type CodeRanges = readonly (readonly [number, number])[];

const inRanges = (code: number, ranges: CodeRanges): boolean => ranges.some(([from, to]) => code >= from && code <= to);

/**
 * Ce qui prolonge la grappe en cours sans être de catégorie M : U+200C et
 * U+200D, les voyelles et finales des jamos coréens, les modificateurs de teint,
 * les étiquettes d'un drapeau, U+0E33, U+0EB3, U+FF9E et U+FF9F.
 */
const CLUSTER_EXTENDERS: CodeRanges = [
  [0x0e33, 0x0e33],
  [0x0eb3, 0x0eb3],
  [0x1160, 0x11ff],
  [0x200c, 0x200d],
  [0xd7b0, 0xd7ff],
  [0xff9e, 0xff9f],
  [0x1f3fb, 0x1f3ff],
  [0xe0020, 0xe007f],
];

/**
 * Ce qui lie à sa grappe le glyphe qui le suit : U+200D, les viramas des
 * conjointes, les jamos coréens initiaux, et les signes qui se posent devant la
 * grappe suivante (U+0600 à U+0605 devant un nombre, les rephas…).
 */
const CLUSTER_JOINERS: CodeRanges = [
  [0x0600, 0x0605],
  [0x06dd, 0x06dd],
  [0x070f, 0x070f],
  [0x0890, 0x0891],
  [0x08e2, 0x08e2],
  [0x094d, 0x094d],
  [0x09cd, 0x09cd],
  [0x0acd, 0x0acd],
  [0x0b4d, 0x0b4d],
  [0x0c4d, 0x0c4d],
  [0x0d4d, 0x0d4e],
  [0x1100, 0x115f],
  [0x200d, 0x200d],
  [0xa960, 0xa97f],
  [0x110bd, 0x110bd],
  [0x110cd, 0x110cd],
  [0x111c2, 0x111c3],
  [0x113d1, 0x113d1],
  [0x1193f, 0x1193f],
  [0x11941, 0x11941],
  [0x11a3a, 0x11a3a],
  [0x11a84, 0x11a89],
  [0x11d46, 0x11d46],
  [0x11f02, 0x11f02],
];

/**
 * Les glyphes des écritures qui ne séparent pas leurs mots par des espaces :
 * idéogrammes chinois, kanas, emojis et drapeaux de U+1F1E6 à U+1FAFF. Un mot se
 * coupe librement entre deux grappes qui commencent chacune par l'un d'eux.
 */
const IDEOGRAPHIC: CodeRanges = [
  [0x2e80, 0x2fdf],
  [0x3040, 0x30ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xf900, 0xfaff],
  [0xff66, 0xff9f],
  [0x1f1e6, 0x1faff],
  [0x20000, 0x3ffff],
];

const MARK = /\p{M}/u;
const isRegionalIndicator = (code: number): boolean => code >= 0x1f1e6 && code <= 0x1f1ff;

/**
 * Où commence chaque grappe de `glyphs` : le premier glyphe en commence une, et
 * chaque suivant prolonge la grappe en cours s'il est de catégorie M, s'il est
 * un prolongateur, si celui qui le précède est un liant, ou s'il complète la
 * paire d'indicateurs régionaux d'un drapeau.
 */
function clusterStarts(glyphs: readonly string[]): readonly number[] {
  const starts: number[] = [];
  let regional = 0;
  glyphs.forEach((glyph, i) => {
    const code = glyph.codePointAt(0) ?? 0;
    const previous = glyphs[i - 1]?.codePointAt(0);
    const continues =
      previous !== undefined &&
      (MARK.test(glyph) ||
        inRanges(code, CLUSTER_EXTENDERS) ||
        inRanges(previous, CLUSTER_JOINERS) ||
        (isRegionalIndicator(code) && regional % 2 === 1));
    if (!continues) starts.push(i);
    regional = isRegionalIndicator(code) ? regional + 1 : 0;
  });
  return starts;
}

/** Parmi les débuts de grappes d'un mot, ceux où il se coupe au tour des mots entiers : le premier, et chacun qui sépare deux grappes idéographiques. */
function segmentStarts(glyphs: readonly string[], clusters: readonly number[]): readonly number[] {
  const ideographic = clusters.map((start) => inRanges(glyphs[start]?.codePointAt(0) ?? 0, IDEOGRAPHIC));
  return clusters.filter((_, k) => k === 0 || (ideographic[k - 1] === true && ideographic[k] === true));
}

const piecesAt = (glyphs: readonly string[], starts: readonly number[]): readonly string[] =>
  starts.map((start, k) => glyphs.slice(start, starts[k + 1]).join(''));

/** Les grappes d'un texte, dans l'ordre : la mise en page ne coupe jamais dans une grappe, ni entre deux lignes ni au raccourci. */
export function stickerTextClusters(value: string): readonly string[] {
  const glyphs = [...value];
  return piecesAt(glyphs, clusterStarts(glyphs));
}

/** Les segments d'un mot, ses unités au tour des mots entiers : ses grappes, réunies sauf entre deux grappes idéographiques. */
export function stickerTextSegments(word: string): readonly string[] {
  const glyphs = [...word];
  return piecesAt(glyphs, segmentStarts(glyphs, clusterStarts(glyphs)));
}

export const STICKER_TEXT_DIRECTIONS = ['ltr', 'rtl'] as const;
export type StickerTextDirection = (typeof STICKER_TEXT_DIRECTIONS)[number];

/** Les plages des écritures de droite à gauche (hébreu, arabe, syriaque, thâna, n'ko, adlam…) : une LETTRE qui y tombe va de droite à gauche. */
const RTL_RANGES: CodeRanges = [
  [0x0590, 0x08ff],
  [0xfb1d, 0xfdff],
  [0xfe70, 0xfeff],
  [0x10800, 0x10fff],
  [0x1e800, 0x1efff],
];
const LTR_MARK = 0x200e;
const RTL_MARKS = new Set([0x061c, 0x200f]);
const ISOLATE_OPENERS = new Set([0x2066, 0x2067, 0x2068]);
const ISOLATE_CLOSER = 0x2069;
const LETTER = /\p{L}/u;

const letterDirection = (code: number): StickerTextDirection => (inRanges(code, RTL_RANGES) ? 'rtl' : 'ltr');

/**
 * Le sens d'un texte : le premier caractère qui DÉCIDE, hors d'un isolat, le
 * donne. Décident une lettre, point de code de catégorie générale L (de droite
 * à gauche dans `RTL_RANGES`), et les marques de direction ; chiffres, emojis
 * et ponctuation ne décident pas. Rien ne décide : de gauche à droite.
 *
 * Ce n'est pas la règle P2/P3 d'Unicode, qui lit la classe bidi (un drapeau y
 * décide, « ʹ » non), ni la propriété Alphabetic (« Ⅻ » y est une lettre) :
 * les outils des plateformes qui les lisent ne la rejouent pas (README des
 * vecteurs, règle 9). Résolu ici, il est le même sur les trois rendus, qui ne
 * le redevinent pas chacun.
 */
export function stickerTextDirection(value: string): StickerTextDirection {
  let isolates = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (ISOLATE_OPENERS.has(code)) isolates += 1;
    else if (code === ISOLATE_CLOSER) isolates = Math.max(0, isolates - 1);
    else if (isolates > 0) continue;
    else if (code === LTR_MARK) return 'ltr';
    else if (RTL_MARKS.has(code)) return 'rtl';
    else if (LETTER.test(char)) return letterDirection(code);
  }
  return 'ltr';
}

export type StickerTextLayout = {
  readonly fontSize: number;
  readonly lines: readonly string[];
  /** Vrai quand le texte a dû être raccourci pour tenir. */
  readonly truncated: boolean;
  /** Le sens du texte ENTIER, raccourci ou non. Les lignes restent dans l'ordre logique ; le rendu les pose dans ce sens. */
  readonly direction: StickerTextDirection;
};

type Fit = Pick<StickerTextZone, 'box' | 'maxLines' | 'minFontSize' | 'maxFontSize' | 'weight' | 'font'>;

/** Une taille et les lignes qu'elle pose. */
type Placement = Pick<StickerTextLayout, 'fontSize' | 'lines'>;

/** Des glyphes (points de code), leurs chasses et leur somme depuis zéro, calculées une fois. */
type Run = { readonly glyphs: readonly string[]; readonly advances: readonly number[]; readonly sum: number };

/** Un mot mesuré une fois, et où commencent ses unités : ses segments au tour des mots entiers, ses grappes à celui des mots coupés. */
type Word = Run & { readonly segments: readonly number[]; readonly clusters: readonly number[] };

/** Une ligne et la somme de ses chasses : la rallonger d'un mot n'additionne que les chasses de ce mot. */
type Line = { readonly text: string; readonly sum: number };

/** La chasse d'un glyphe dans la police d'une zone. */
type Advance = (char: string) => number;

const runOf = (glyphs: readonly string[], advance: Advance): Run => {
  const advances = glyphs.map(advance);
  return { glyphs, advances, sum: sumAdvances(0, advances) };
};

const wordOf = (word: string, advance: Advance): Word => {
  const glyphs = [...word];
  const clusters = clusterStarts(glyphs);
  return { ...runOf(glyphs, advance), segments: segmentStarts(glyphs, clusters), clusters };
};

/** Une tranche d'un mot déjà mesuré : ses chasses se reprennent, elles ne se remesurent pas. */
const sliceRun = (run: Run, start: number, end: number | undefined): Run => {
  const advances = run.advances.slice(start, end);
  return { glyphs: run.glyphs.slice(start, end), advances, sum: sumAdvances(0, advances) };
};

/**
 * Coupe un mot trop long pour la ligne entre deux de ses unités, qui commencent
 * aux indices `units` : chaque morceau est la plus longue suite d'unités qui
 * tienne seule, une unité trop large reste seule. La somme d'un morceau se
 * prolonge glyphe par glyphe, de gauche à droite.
 */
function splitRun(word: Run, units: readonly number[], fits: (sum: number) => boolean): readonly Run[] {
  const starts: number[] = [];
  let sum = 0;
  units.forEach((start, k) => {
    const advances = word.advances.slice(start, units[k + 1]);
    const longer = sumAdvances(sum, advances);
    if (starts.length > 0 && fits(longer)) {
      sum = longer;
      return;
    }
    starts.push(start);
    sum = sumAdvances(0, advances);
  });
  return starts.map((start, k) => sliceRun(word, start, starts[k + 1]));
}

const joinLine = (last: Line | undefined, piece: Run, fits: (sum: number) => boolean, space: number): Line | null => {
  if (last === undefined) return null;
  const sum = sumAdvances(last.sum + space, piece.advances);
  return fits(sum) ? { text: `${last.text} ${piece.glyphs.join('')}`, sum } : null;
};

/**
 * Les lignes d'un texte à une taille donnée : un mot qui ne tient pas seul sur
 * une ligne se coupe entre ses unités (`units`), et chaque mot ou morceau
 * rejoint la ligne en cours s'il y tient. `null` s'il faut plus de `room`
 * lignes ou qu'une ligne déborde ; le compte s'arrête dès la ligne de trop.
 */
function wrapRuns(words: readonly Word[], units: Units, fits: (sum: number) => boolean, room: number, space: number): readonly string[] | null {
  const lines: Line[] = [];
  for (const word of words) {
    for (const piece of fits(word.sum) ? [word] : splitRun(word, units(word), fits)) {
      const joined = joinLine(lines[lines.length - 1], piece, fits, space);
      if (joined === null) lines.push({ text: piece.glyphs.join(''), sum: piece.sum });
      else lines[lines.length - 1] = joined;
      if (lines.length > room) return null;
    }
  }
  return lines.length <= room && lines.every((line) => fits(line.sum)) ? lines.map((line) => line.text) : null;
}

/** Où commencent les unités d'un mot, à un tour donné. */
type Units = (word: Word) => readonly number[];

/** Le tour des mots entiers, où un mot ne se coupe qu'entre ses segments, puis celui des mots coupés, entre ses grappes. */
const ROUNDS: readonly Units[] = [(word) => word.segments, (word) => word.clusters];

const linesFor = (zone: Fit, fontSize: number): number =>
  Math.min(zone.maxLines, Math.floor(zone.box.height / (fontSize * STICKER_LINE_HEIGHT)));

/**
 * La marge relative d'une borne : elle couvre de très loin les arrondis d'une
 * somme de chasses, pour qu'une taille où le texte tient ne soit jamais écartée.
 */
const ROUNDING_SLACK = 1e-6;

/**
 * La plus GRANDE taille à laquelle le texte tient, et ses lignes, en deux
 * tours : les mots entiers d'abord, à toutes les tailles, puis les mots coupés
 * entre leurs grappes, tour sauté quand leurs unités sont celles du premier. La
 * validation d'un pack la rejoue jusqu'à six mille fois (1 000 items, trois
 * zones, deux textes par zone) : chaque mot est donc mesuré une fois, une ligne
 * rallongée n'additionne que les chasses du mot ajouté, dans l'ordre même de
 * `stickerTextWidth`, et deux bornes écartent sans mise en page, aux deux
 * tours, une taille où le texte ne peut pas tenir — son plus large glyphe ne
 * tient pas seul, ou ses glyphes mis bout à bout dépassent toutes ses lignes
 * réunies. Les bornes ne valent qu'à une taille positive, où la largeur croît
 * avec le texte.
 */
function place(value: string, zone: Fit): Placement | null {
  const advance: Advance = (char) => stickerGlyphAdvance(char, zone.font);
  const space = advance(' ');
  const factor = widthFactor(zone.weight, zone.font);
  const words = value.trim().split(/\s+/).filter((word) => word !== '').map((word) => wordOf(word, advance));
  const widest = words.reduce((max, word) => word.advances.reduce((wider, glyph) => Math.max(wider, glyph), max), 0);
  const total = words.reduce((sum, word) => sum + word.sum, 0);
  const sizes = Array.from({ length: zone.maxFontSize - zone.minFontSize + 1 }, (_, i) => zone.maxFontSize - i);
  const tries = sizes.flatMap((fontSize) => {
    const room = linesFor(zone, fontSize);
    const fits = (sum: number): boolean => scaledWidth(sum, fontSize, factor) <= zone.box.width;
    const tooLong = scaledWidth(total, fontSize, factor) > room * zone.box.width * (1 + ROUNDING_SLACK);
    const hopeless = room < 1 || (words.length > 0 && fontSize >= 0 && (!fits(widest) || tooLong));
    return hopeless ? [] : [{ fontSize, room, fits }];
  });
  const rounds = words.every((word) => word.segments.length === word.clusters.length) ? ROUNDS.slice(0, 1) : ROUNDS;
  for (const units of rounds) {
    for (const { fontSize, room, fits } of tries) {
      const lines = wrapRuns(words, units, fits, room, space);
      if (lines !== null) return { fontSize, lines };
    }
  }
  return null;
}

/**
 * La plus GRANDE taille à laquelle le texte tient dans la zone — sur ses
 * lignes autorisées, en largeur et en hauteur —, en mots entiers s'il le peut
 * à une taille ou une autre : un mot n'est coupé ailleurs qu'entre deux
 * idéogrammes que si aucune taille ne pose le texte en mots entiers, et jamais
 * dans une grappe. `null` : il ne tient pas même à la taille minimale.
 */
export function fitStickerText(value: string, zone: Fit): StickerTextLayout | null {
  const placed = place(value, zone);
  return placed === null ? null : { ...placed, truncated: false, direction: stickerTextDirection(value) };
}

/**
 * La mise en page que le RENDU applique : celle de `fitStickerText`, et si le
 * texte ne tient pas (une écriture que la métrique n'a pas prévue, une valeur
 * forgée), le plus long début qui tienne, grappe par grappe, suivi de « … », à
 * la plus grande taille où il tient. Selon sa métrique, elle tient TOUJOURS
 * dans la zone (#23214), et garde le sens du texte entier.
 */
export function layoutStickerText(value: string, zone: Fit): StickerTextLayout {
  const direction = stickerTextDirection(value);
  const placed = place(value, zone);
  if (placed !== null) return { ...placed, truncated: false, direction };
  const glyphs = [...value.trim()];
  for (const end of clusterStarts(glyphs).slice(1).reverse()) {
    const candidate = place(`${glyphs.slice(0, end).join('').trimEnd()}${ELLIPSIS}`, zone);
    if (candidate !== null) return { ...candidate, truncated: true, direction };
  }
  return { fontSize: zone.minFontSize, lines: [], truncated: true, direction };
}

// ── Ce que sert la passerelle ───────────────────────────────────────────

export type StickerPackItem = {
  readonly key: string;
  readonly title: string;
  readonly emoji: string;
  readonly kind: StickerKind;
  readonly mimeType: string;
  /** Chemin servi par `GET /attachments/file/*` — l'ancien chemin, gardé pour les clients publiés (#9223). */
  readonly fileUrl: string;
  /**
   * Le même fichier dans le magasin adressé, `GET /api/v1/pack-assets/<src>` (#10188, additif) :
   * public, immuable, ETag = empreinte. Absent ⇒ le client lit `fileUrl`.
   */
  readonly asset?: PackAssetRef;
  readonly width: number;
  readonly height: number;
  readonly zones: readonly StickerTextZone[];
  /**
   * Le film de ce sticker (#22860, additif) : un `.lottie` empaqueté par la passerelle depuis l'animation
   * qu'elle a jugée. Absent ⇒ le client affiche l'image, qui reste l'affiche et le repli du film.
   */
  readonly film?: StickerPackItemFilm;
};

/**
 * `fileUrl` sert le film par l'ancien chemin, lisible avant la publication ; `src` l'adresse dans le magasin
 * `GET /api/v1/pack-assets/<src>` et n'est annoncé qu'une fois le pack publié, comme `asset` pour l'image.
 */
export type StickerPackItemFilm = Omit<StickerPackFilm, 'src'> & { readonly fileUrl: string; readonly src?: string };

/**
 * La projection `sticker` du résumé du moteur (`PackSummaryBase`), plus ses
 * genres — identique à l'octet à ce que servent les clients publiés.
 * `builtin` : dessiné par le client (Mee, Meo, Mee & Meo), `coverUrl` alors `null`.
 */
export type StickerPackSummary = PackSummaryBase & {
  readonly kinds: readonly StickerKind[];
  /** Le prix en Meeshes ; `null` ou absent = gratuit (additif, ignoré par les anciens clients). */
  readonly price?: number | null;
  /** Gratuit ⇒ `true` ; payant ⇒ une ligne de possession existe (additif). */
  readonly owned?: boolean;
  /**
   * Le nom et la description par langue de l'interface (#10189, additif) : la
   * vitrine unique les sert pour les intégrés ; un client les lit par
   * `stickerPackText`, qui retombe sur le catalogue partagé puis sur `name`.
   */
  readonly names?: PackNames;
  /** La couverture (le premier sticker) dans le magasin adressé (#10188, additif) ; absente ⇒ `coverUrl`. */
  readonly cover?: PackAssetRef;
};

export type StickerPackDetail = StickerPackSummary & {
  readonly items: readonly StickerPackItem[];
  /**
   * Les combinaisons que ce pack déclare (#22861, additif), sous leur forme publiée : clé `<slug>.<nom>`,
   * stickers nommés par leur gabarit. Absent ⇒ le pack n'en déclare aucune.
   */
  readonly combinations?: readonly StickerCombination[];
  /** Le mot du modérateur, servi au seul auteur. */
  readonly reviewNote?: string | null;
};

// ── Les packs intégrés ──────────────────────────────────────────────────

/** Le nom et la description d'un pack dans UNE langue. */
export type StickerPackText = { readonly name: string; readonly description: string };

/** Les sept langues de l'interface, toutes REQUISES pour un pack intégré : une langue absente ne compile pas (#10189). */
export type BuiltinStickerPackNames = Readonly<Record<PackLanguage, StickerPackText>>;

export type BuiltinStickerPack = {
  readonly slug: string;
  /** La projection FRANÇAISE de `names` — ce que le fil `/sticker-packs` a toujours servi à plat. */
  readonly name: string;
  readonly description: string;
  readonly names: BuiltinStickerPackNames;
  readonly kinds: readonly StickerKind[];
  /** Installé tant que l'utilisateur ne l'a pas retiré. */
  readonly installedByDefault: boolean;
};

/** `name` / `description` dérivent de `names.fr` : une seule table, jamais deux textes français à accorder. */
const builtinPack = (pack: Omit<BuiltinStickerPack, 'name' | 'description'>): BuiltinStickerPack => ({
  ...pack,
  name: pack.names.fr.name,
  description: pack.names.fr.description,
});

export const BUILTIN_STICKER_PACKS: readonly BuiltinStickerPack[] = [
  builtinPack({
    slug: 'mee',
    names: {
      fr: { name: 'Mee', description: 'Le colibri de Meeshy : ses humeurs, ses gestes et ses Instants qui écrivent ton message.' },
      en: { name: 'Mee', description: "Meeshy's hummingbird: its moods, gestures and Moments that write your message." },
      es: { name: 'Mee', description: 'El colibrí de Meeshy: sus estados de ánimo, gestos e Instantes que escriben tu mensaje.' },
      pt: { name: 'Mee', description: 'O beija-flor do Meeshy: seus humores, gestos e Instantes que escrevem a sua mensagem.' },
      de: { name: 'Mee', description: 'Der Kolibri von Meeshy: seine Launen, Gesten und Momente, die deine Nachricht schreiben.' },
      it: { name: 'Mee', description: 'Il colibrì di Meeshy: i suoi stati d’animo, i gesti e gli Istanti che scrivono il tuo messaggio.' },
      ar: { name: 'Mee', description: 'طائر الطنان في Meeshy: مزاجاته وإيماءاته ولحظاته التي تكتب رسالتك.' },
    },
    kinds: ['static', 'cinematic', 'instant'],
    installedByDefault: true,
  }),
  builtinPack({
    slug: 'meo',
    names: {
      fr: { name: 'Meo', description: 'Le complice de Mee, crête au vent : les mêmes envies de dire, avec son caractère.' },
      en: { name: 'Meo', description: "Mee's partner in crime, crest in the wind: the same urge to say it, with his own character." },
      es: { name: 'Meo', description: 'El cómplice de Mee, con la cresta al viento: las mismas ganas de decir, con su carácter.' },
      pt: { name: 'Meo', description: 'O cúmplice de Mee, de crista ao vento: a mesma vontade de dizer, com o seu caráter.' },
      de: { name: 'Meo', description: 'Mees Komplize, Kamm im Wind: dieselbe Lust, etwas zu sagen, mit eigenem Charakter.' },
      it: { name: 'Meo', description: 'Il complice di Mee, cresta al vento: la stessa voglia di dire, col suo carattere.' },
      ar: { name: 'Meo', description: 'رفيق Mee بعرفه المتطاير مع الريح: الرغبة نفسها في التعبير، بطابعه الخاص.' },
    },
    kinds: ['static', 'cinematic', 'instant'],
    installedByDefault: true,
  }),
  builtinPack({
    slug: 'mee-et-meo',
    names: {
      fr: { name: 'Mee & Meo', description: 'Les deux ensemble : câlins, chamailleries et fêtes à deux.' },
      en: { name: 'Mee & Meo', description: 'Both together: cuddles, squabbles and parties for two.' },
      es: { name: 'Mee & Meo', description: 'Los dos juntos: abrazos, peleítas y fiestas a dos.' },
      pt: { name: 'Mee & Meo', description: 'Os dois juntos: carinhos, brigas e festas a dois.' },
      de: { name: 'Mee & Meo', description: 'Beide zusammen: Kuscheln, Zankereien und Feste zu zweit.' },
      it: { name: 'Mee & Meo', description: 'Tutti e due insieme: coccole, battibecchi e feste in due.' },
      ar: { name: 'Mee & Meo', description: 'الاثنان معًا: عناق ومشاكسات واحتفالات لشخصين.' },
    },
    kinds: ['static', 'cinematic'],
    installedByDefault: true,
  }),
];

/** Les sept langues d'un pack intégré ; `null` pour tout autre slug. */
export const builtinStickerPackNames = (slug: string): BuiltinStickerPackNames | null =>
  BUILTIN_STICKER_PACKS.find((pack) => pack.slug === slug)?.names ?? null;

/**
 * Le texte d'un pack dans la langue de l'INTERFACE — la loi des clients
 * (#10189) : `names[langue]` servi avec le pack, sinon le catalogue des
 * intégrés (un ancien serveur sert un intégré à plat), sinon `name` /
 * `description` tels que l'auteur les a écrits. Seul un pack `builtin`
 * consulte le catalogue : un tiers ne peut pas prendre un slug intégré, mais
 * la loi ne s'en remet pas à cette réservation.
 */
export const stickerPackText = (
  pack: Pick<StickerPackSummary, 'slug' | 'name' | 'description' | 'builtin'> & { readonly names?: PackNames | undefined },
  language: PackLanguage,
): StickerPackText =>
  pack.names?.[language] ?? (pack.builtin ? builtinStickerPackNames(pack.slug)?.[language] : undefined) ?? { name: pack.name, description: pack.description };

export const STICKER_PACK_AUTHOR_MEESHY = 'Meeshy';

export const isBuiltinStickerPackSlug = (slug: string): boolean => BUILTIN_STICKER_PACKS.some((pack) => pack.slug === slug);

const STICKER_REGISTRIES: PackRegistries = { sticker: BUILTIN_STICKER_PACKS };

/** Un slug qu'un tiers ne peut pas prendre : celui d'un pack intégré ou d'une adresse de l'API — la règle du moteur, domaine `sticker`. */
export const isReservedStickerPackSlug = (slug: string): boolean => isReservedPackSlug('sticker', slug, STICKER_REGISTRIES);

/** Un pack est installé si l'utilisateur l'a installé ; sans choix de sa part, selon le défaut du pack — la règle du moteur, domaine `sticker`. */
export const isStickerPackInstalled = (slug: string, choice: { readonly installed: boolean } | undefined): boolean =>
  isPackInstalled('sticker', slug, choice, STICKER_REGISTRIES);

// ── Le gabarit d'un sticker de pack dans un message ─────────────────────

/** `pack.<slug>.<clé>` — tient dans les 64 caractères qu'admet `MessageSticker.templateId`. */
export const STICKER_PACK_TEMPLATE_PREFIX = 'pack.';

export const stickerPackTemplateId = (slug: string, key: string): string => `${STICKER_PACK_TEMPLATE_PREFIX}${slug}.${key}`;

export function parseStickerPackTemplateId(templateId: string | undefined): { readonly slug: string; readonly key: string } | null {
  if (templateId === undefined || !templateId.startsWith(STICKER_PACK_TEMPLATE_PREFIX)) return null;
  const [slug, key, ...rest] = templateId.slice(STICKER_PACK_TEMPLATE_PREFIX.length).split('.');
  if (slug === undefined || key === undefined || rest.length > 0) return null;
  return STICKER_PACK_SLUG_PATTERN.test(slug) && STICKER_ITEM_KEY_PATTERN.test(key) ? { slug, key } : null;
}

// ── Les combinaisons d'un pack ──────────────────────────────────────────

/** La forme PUBLIÉE des combinaisons d'un pack : la clé préfixée de son slug, chaque sticker nommé par son gabarit. */
export const publishedStickerPackCombinations = (
  slug: string,
  declared: readonly StickerPackCombinationManifest[],
): readonly StickerCombination[] =>
  declared.map(({ key, a, b, fusion }) => ({
    key: `${slug}.${key}`,
    a: stickerPackTemplateId(slug, a),
    b: stickerPackTemplateId(slug, b),
    fusion: stickerPackTemplateId(slug, fusion),
  }));

/** Les combinaisons relues de la base : une colonne absente, nulle ou abîmée n'en déclare aucune. */
export const storedStickerPackCombinations = (value: unknown): readonly StickerPackCombinationManifest[] => {
  const parsed = combinationsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
};

/**
 * La table des combinaisons des packs PUBLIÉS, servie à qui lit une conversation (#22861) : lire une
 * fusion n'exige pas de posséder le pack, donc chaque combinaison vient avec le sticker entier qu'elle
 * affiche.
 */
export type PublishedStickerCombination = StickerCombination & { readonly fusionItem: StickerPackItem };

export type PublishedStickerCombinations = {
  readonly version: 1;
  readonly combinations: readonly PublishedStickerCombination[];
};
