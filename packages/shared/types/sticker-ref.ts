/**
 * LA RÉFÉRENCE D'UN STICKER (#23141) — ce qu'un message, une scène ou une
 * réaction transporte d'un sticker : jamais l'image, l'ADRESSE d'un item.
 *
 * Quatre genres :
 * - `pack` : un item d'une VERSION publiée d'un pack (Meeshy ou tiers). La
 *   paire `(pack, rev)` est immuable et son manifeste donne l'empreinte de
 *   chaque variante : la référence n'en porte aucune.
 * - `user` : un sticker de la bibliothèque d'un compte, par son identifiant opaque.
 * - `emoji` : un emoji dessiné par le système, par ses points de code.
 * - `provider` : un média d'un fournisseur qui garde ses fichiers (KLIPY).
 *
 * Ne figurent JAMAIS dans une référence : une empreinte, une URL, un fichier,
 * un `customer_id`, un mouvement de décoration. La lecture COPIE champ par
 * champ, et toute autre clé reste dehors.
 *
 * Une référence de pack se LIT ensuite contre son item (`stickerRefMatchesItem`) :
 * chaque texte remplit une zone de l'item, dans sa longueur. À l'envoi, elle doit
 * aussi y LOGER (`stickerRefFitsItem`) : la mise en page partagée pose chaque
 * texte entier dans SA zone, selon une métrique qui ne majore pas encore les
 * polices qui dessinent (#23214). Ce qui ne se voit pas voyage encore (#23207).
 * Un panneau construit la référence d'un média de fournisseur par
 * `providerMediaRef`, qui normalise ce que sert le fournisseur au lieu de le perdre.
 *
 * Miroirs : `packages/MeeshySDK` et `apps/android` rejouent les vecteurs écrits
 * à la main de `fixtures/sticker-ref/sticker-ref.vectors.json`.
 *
 * @see packages/shared/decisions/2026-12-10-un-sticker-est-une-reference-a-un-item-de-pack-en-deux-formats-23141.md
 */
import * as z from 'zod/mini';

import { normalizeLanguageForDedup } from '../utils/language-normalize.js';
import { PACK_LANGUAGES, PACK_LIMITS, PACK_SLUG_PATTERN, STICKER_REFERENCE_PACK_SLUGS } from './content-pack.js';
import { STICKER_PACK_LIMITS, STICKER_SLOT_PATTERN, fitStickerText, type StickerTextZone } from './sticker-pack.js';

type ReferenceNamespace = (typeof STICKER_REFERENCE_PACK_SLUGS)[number];

export const STICKER_REF_KINDS = ['pack', 'user', 'emoji', 'provider'] as const;
export type StickerRefKind = (typeof STICKER_REF_KINDS)[number];

/** Les fournisseurs dont un média voyage par référence. Chacun est un slug réservé : son nom ouvre un espace d'identité qu'aucun pack ne prend. */
export const STICKER_PROVIDERS = ['klipy'] as const satisfies readonly ReferenceNamespace[];
export type StickerProvider = (typeof STICKER_PROVIDERS)[number];

export const STICKER_PROVIDER_MEDIA = ['gif', 'sticker'] as const;
export type StickerProviderMedia = (typeof STICKER_PROVIDER_MEDIA)[number];

/** Les bornes d'une référence. Toute longueur de texte se compte en unités UTF-16. */
export const STICKER_REF_LIMITS = {
  maxRev: 2_147_483_647,
  maxPackSlugLength: PACK_LIMITS.maxSlugLength,
  maxKeyLength: 64,
  maxAltLength: 100,
  maxSlots: STICKER_PACK_LIMITS.maxZones,
  /** La borne d'un nom de zone dans un manifeste. */
  maxSlotNameLength: 32,
  maxSlotTextLength: STICKER_PACK_LIMITS.maxTextLength,
  userIdLength: 32,
  maxEmojiCodePoints: 16,
  /** La borne des slugs que servent le relais et le SDK : un slug ne se raccourcit pas. */
  maxProviderSlugLength: 200,
  maxProviderTitleLength: 140,
  maxProviderEdge: 4096,
  /** Une dimension servie par un fournisseur, avant sa mise à la borne : un entier sur 32 bits, que tout miroir décode tel quel. */
  maxProviderSourceEdge: 2_147_483_647,
} as const;

/** Un item d'une version publiée d'un pack. `lang` : la variante que l'expéditeur a vue ; `slots` : les textes de ses zones. */
export type PackStickerRef = {
  readonly kind: 'pack';
  readonly pack: string;
  readonly rev: number;
  readonly key: string;
  readonly alt: string;
  readonly lang?: string;
  readonly slots?: Readonly<Record<string, string>>;
};

/** Un sticker de la bibliothèque d'un compte (fait main, clavier, autre app). */
export type UserStickerRef = { readonly kind: 'user'; readonly id: string; readonly alt: string };

/** Un emoji, dessiné par le système. */
export type EmojiStickerRef = { readonly kind: 'emoji'; readonly key: string };

/** Un média d'un fournisseur qui garde ses fichiers : chaque destinataire le résout lui-même. */
export type ProviderMediaRef = {
  readonly kind: 'provider';
  readonly provider: StickerProvider;
  readonly media: StickerProviderMedia;
  readonly slug: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
};

export type StickerRef = PackStickerRef | UserStickerRef | EmojiStickerRef | ProviderMediaRef;

const L = STICKER_REF_LIMITS;

// ── Les textes ─────────────────────────────────────────────────────────

type CodePointRange = readonly [number, number];

const inRanges = (ranges: readonly CodePointRange[], point: number): boolean =>
  ranges.some(([from, to]) => point >= from && point <= to);

/** Les points de code d'un texte ; une demi-paire de substitution isolée y reste telle quelle. */
const codePointsOf = (text: string): readonly number[] => Array.from(text, (char) => char.codePointAt(0) ?? 0);

/** Ce qu'aucun texte d'une référence ne porte : contrôles C0 et C1, séparateurs de ligne et de paragraphe, formatage bidirectionnel, demi-paires de substitution. */
const TEXT_FORBIDDEN: readonly CodePointRange[] = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x061c, 0x061c],
  [0x200e, 0x200f],
  [0x2028, 0x202e],
  [0x2066, 0x2069],
  [0xd800, 0xdfff],
];

/**
 * Ce qui ne montre rien : les espaces d'Unicode, les caractères ignorables par
 * défaut (sans chasse, liants, sélecteurs, balises, remplisseurs hangûl) et le
 * blanc braille. Un texte peut en porter ; un texte fait seulement d'eux est blanc.
 */
const TEXT_BLANK: readonly CodePointRange[] = [
  [0x0020, 0x0020],
  [0x00a0, 0x00a0],
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x115f, 0x1160],
  [0x1680, 0x1680],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x2000, 0x200d],
  [0x202f, 0x202f],
  [0x205f, 0x2065],
  [0x206a, 0x206f],
  [0x2800, 0x2800],
  [0x3000, 0x3000],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfff8],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe0fff],
];

const FLAG_BASE = 0x1f3f4;
const FLAG_TAGS: readonly CodePointRange[] = [[0xe0020, 0xe007e]];
const CANCEL_TAG = 0xe007f;
/** Une balise est un caractère ASCII décalé de U+E0000. */
const TAG_OFFSET = 0xe0000;

/**
 * Les drapeaux de subdivision que les plateformes dessinent (séquences RGI) :
 * Angleterre, Écosse, pays de Galles, par la suite ASCII de leurs balises.
 * Toute autre suite s'affiche en drapeau noir et porte un texte que personne ne voit.
 */
const SUBDIVISION_FLAGS: readonly string[] = ['gbeng', 'gbsct', 'gbwls'];

type TagScan = { readonly state: 'text' | 'flag' | 'tags' | 'stray'; readonly spec: string };

const SCAN_TEXT: TagScan = { state: 'text', spec: '' };
const SCAN_STRAY: TagScan = { state: 'stray', spec: '' };
const SCAN_FLAG: TagScan = { state: 'flag', spec: '' };

const scanTag = (scan: TagScan, point: number): TagScan => {
  if (scan.state === 'stray') return SCAN_STRAY;
  if (inRanges(FLAG_TAGS, point)) {
    return scan.state === 'flag' || scan.state === 'tags' ? { state: 'tags', spec: scan.spec + String.fromCharCode(point - TAG_OFFSET) } : SCAN_STRAY;
  }
  if (point === CANCEL_TAG) return scan.state === 'tags' && SUBDIVISION_FLAGS.includes(scan.spec) ? SCAN_TEXT : SCAN_STRAY;
  if (scan.state === 'tags') return SCAN_STRAY;
  return point === FLAG_BASE ? SCAN_FLAG : SCAN_TEXT;
};

/**
 * Une balise ne sert qu'à un drapeau de subdivision dessiné : U+1F3F4, les
 * balises d'un des `SUBDIVISION_FLAGS`, puis U+E007F. Ailleurs, ou en une autre
 * suite, elle cacherait du texte que personne ne voit.
 */
const tagsOnlyInFlags = (points: readonly number[]): boolean => {
  const { state } = points.reduce(scanTag, SCAN_TEXT);
  return state === 'text' || state === 'flag';
};

const isBlank = (text: string): boolean => codePointsOf(text).every((point) => inRanges(TEXT_BLANK, point));

/**
 * La loi d'un texte de sticker (repli, texte de zone, titre) : au plus
 * `maxLength` unités UTF-16, aucun caractère interdit, une balise seulement dans
 * un drapeau de subdivision dessiné. Un manifeste de pack la reprend pour ne
 * publier aucun texte qu'une référence refuserait.
 */
export function isStickerText(text: string, maxLength: number): boolean {
  if (text.length > maxLength) return false;
  const points = codePointsOf(text);
  return points.every((point) => !inRanges(TEXT_FORBIDDEN, point)) && tagsOnlyInFlags(points);
}

/** La même loi, pour un texte qui doit montrer quelque chose : un repli, un texte de zone. */
export function isFilledStickerText(text: string, maxLength: number): boolean {
  return isStickerText(text, maxLength) && !isBlank(text);
}

// ── La clé d'un emoji ──────────────────────────────────────────────────

/** Ce qui peut ouvrir ou composer une clé d'emoji. */
const EMOJI_SCALARS: readonly CodePointRange[] = [
  [0x00a9, 0x00a9],
  [0x00ae, 0x00ae],
  [0x203c, 0x203c],
  [0x2049, 0x2049],
  [0x2122, 0x2122],
  [0x2139, 0x2139],
  [0x2194, 0x2199],
  [0x21a9, 0x21aa],
  [0x231a, 0x231b],
  [0x2328, 0x2328],
  [0x23cf, 0x23cf],
  [0x23e9, 0x23f3],
  [0x23f8, 0x23fa],
  [0x24c2, 0x24c2],
  [0x25aa, 0x25ab],
  [0x25b6, 0x25b6],
  [0x25c0, 0x25c0],
  [0x25fb, 0x25fe],
  [0x2600, 0x27bf],
  [0x2934, 0x2935],
  [0x2b05, 0x2b07],
  [0x2b1b, 0x2b1c],
  [0x2b50, 0x2b50],
  [0x2b55, 0x2b55],
  [0x3030, 0x3030],
  [0x303d, 0x303d],
  [0x3297, 0x3297],
  [0x3299, 0x3299],
  [0x1f000, 0x1fffd],
];

/** Ce qui compose une clé sans l'ouvrir : liant (ZWJ), touche, sélecteurs de présentation. */
const EMOJI_COMPONENTS: readonly CodePointRange[] = [
  [0x200d, 0x200d],
  [0x20e3, 0x20e3],
  [0xfe0e, 0xfe0f],
];

/** Ce que l'identité d'un emoji ignore : avec ou sans sélecteur, c'est le même emoji. */
const PRESENTATION_SELECTORS: readonly CodePointRange[] = [[0xfe0e, 0xfe0f]];

/** Un chiffre, « # » ou « * » : ils n'entrent dans une clé que fermés par la touche. */
const KEYCAP_BASES: readonly CodePointRange[] = [
  [0x0023, 0x0023],
  [0x002a, 0x002a],
  [0x0030, 0x0039],
];

const ZERO_WIDTH_JOINER = 0x200d;
const EMOJI_PRESENTATION = 0xfe0f;
const COMBINING_KEYCAP = 0x20e3;

const HEX_CODE_POINT = '[1-9a-f][0-9a-f]{0,5}';
const EMOJI_KEY_PATTERN = new RegExp(`^${HEX_CODE_POINT}(?:-${HEX_CODE_POINT}){0,${L.maxEmojiCodePoints - 1}}$`);

const closesKeycap = (points: readonly number[], index: number): boolean =>
  points[index + 1] === COMBINING_KEYCAP || (points[index + 1] === EMOJI_PRESENTATION && points[index + 2] === COMBINING_KEYCAP);

const isEmojiSequence = (points: readonly number[]): boolean =>
  points.length > 0 &&
  points.length <= L.maxEmojiCodePoints &&
  points[points.length - 1] !== ZERO_WIDTH_JOINER &&
  tagsOnlyInFlags(points) &&
  points.every(
    (point, index) =>
      inRanges(EMOJI_SCALARS, point) ||
      (inRanges(KEYCAP_BASES, point) && closesKeycap(points, index)) ||
      (index > 0 && inRanges(EMOJI_COMPONENTS, point)) ||
      inRanges(FLAG_TAGS, point) ||
      point === CANCEL_TAG,
  );

/** La clé d'un emoji : ses points de code en hexadécimal minuscule, sans zéro de tête, joints par « - ». `null` si le texte n'est pas un emoji. */
export function emojiStickerKey(glyph: string): string | null {
  if (glyph.length > L.maxEmojiCodePoints * 2) return null;
  const points = codePointsOf(glyph);
  return isEmojiSequence(points) ? points.map((point) => point.toString(16)).join('-') : null;
}

/** Le glyphe d'une clé d'emoji, ou `null` si la clé n'en désigne aucun. */
export function emojiGlyphFromStickerKey(key: string): string | null {
  if (!EMOJI_KEY_PATTERN.test(key)) return null;
  const points = key.split('-').map((hex) => Number.parseInt(hex, 16));
  return isEmojiSequence(points) ? String.fromCodePoint(...points) : null;
}

// ── La lecture ─────────────────────────────────────────────────────────

/** Une clé d'item : lettres, chiffres, « . », « _ » et « - », bornée par une lettre ou un chiffre, sans « .. ». Jamais un chemin. */
const ITEM_KEY_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const LANGUAGE_PATTERN = /^[a-z]{2,3}$/;
const USER_ID_PATTERN = new RegExp(`^[0-9a-f]{${L.userIdLength}}$`);
/**
 * Un slug de fournisseur : les caractères NON RÉSERVÉS d'une adresse (RFC 3986), jamais seulement des points. Il
 * s'écrit tel quel dans le chemin `share/{slug}` et dans la liste `items?slugs=`, que « / », « , », « ? », « & »,
 * « % », « + » ou une espace changeraient, et où « . » et « .. » sortiraient du chemin.
 */
const PROVIDER_SLUG_PATTERN = /^[A-Za-z0-9._~-]+$/;
const ONLY_DOTS = /^\.+$/;

const isReferenceNamespace = (slug: string): boolean => (STICKER_REFERENCE_PACK_SLUGS as readonly string[]).includes(slug);

const isPackSlug = (slug: string): boolean =>
  slug.length <= L.maxPackSlugLength && PACK_SLUG_PATTERN.test(slug) && !isReferenceNamespace(slug);

const isItemKey = (key: string): boolean => key.length <= L.maxKeyLength && ITEM_KEY_PATTERN.test(key) && !key.includes('..');

const isSlotName = (name: string): boolean => name.length <= L.maxSlotNameLength && STICKER_SLOT_PATTERN.test(name);

const isProviderSlug = (slug: string): boolean =>
  slug.length <= L.maxProviderSlugLength && PROVIDER_SLUG_PATTERN.test(slug) && !ONLY_DOTS.test(slug);

const string = (predicate: (value: string) => boolean) => z.string().check(z.refine(predicate));
const int = (min: number, max: number) => z.int().check(z.minimum(min), z.maximum(max));

const packRefSchema = z.object({
  kind: z.literal('pack'),
  pack: string(isPackSlug),
  rev: int(1, L.maxRev),
  key: string(isItemKey),
  alt: string((alt) => isFilledStickerText(alt, L.maxAltLength)),
  lang: z.optional(z.nullable(string((lang) => LANGUAGE_PATTERN.test(lang)))),
  slots: z.optional(z.unknown()),
});

const stickerRefSchema = z.discriminatedUnion('kind', [
  packRefSchema,
  z.object({ kind: z.literal('user'), id: string((id) => USER_ID_PATTERN.test(id)), alt: string((alt) => isFilledStickerText(alt, L.maxAltLength)) }),
  z.object({ kind: z.literal('emoji'), key: string((key) => emojiGlyphFromStickerKey(key) !== null) }),
  z.object({
    kind: z.literal('provider'),
    provider: z.enum(STICKER_PROVIDERS),
    media: z.enum(STICKER_PROVIDER_MEDIA),
    slug: string(isProviderSlug),
    title: string((title) => isStickerText(title, L.maxProviderTitleLength)),
    width: int(1, L.maxProviderEdge),
    height: int(1, L.maxProviderEdge),
  }),
]);

type ParsedStickerRef = z.infer<typeof stickerRefSchema>;

/** Un objet nu : ni tableau, ni instance de classe, ni prototype emprunté. */
const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

type SlotsReading = { readonly valid: true; readonly slots?: Readonly<Record<string, string>> } | { readonly valid: false };

const isSlotEntry = (entry: [string, unknown]): entry is [string, string] =>
  isSlotName(entry[0]) && typeof entry[1] === 'string' && isFilledStickerText(entry[1], L.maxSlotTextLength);

/**
 * Les zones se lisent clé par clé, hors de `z.record`, qui écarte en silence
 * une clé `__proto__` : la référence serait acceptée ici et refusée par les
 * miroirs Swift et Kotlin.
 */
const readSlots = (value: unknown): SlotsReading => {
  if (value === undefined || value === null) return { valid: true };
  if (!isPlainObject(value)) return { valid: false };
  const entries = Object.entries(value);
  const slots = entries.filter(isSlotEntry);
  if (entries.length > L.maxSlots || slots.length !== entries.length) return { valid: false };
  return slots.length === 0 ? { valid: true } : { valid: true, slots: Object.fromEntries(slots) };
};

const copyStickerRef = (parsed: ParsedStickerRef): StickerRef | null => {
  switch (parsed.kind) {
    case 'pack': {
      const reading = readSlots(parsed.slots);
      if (!reading.valid) return null;
      return {
        kind: 'pack',
        pack: parsed.pack,
        rev: parsed.rev,
        key: parsed.key,
        alt: parsed.alt,
        ...(parsed.lang === null || parsed.lang === undefined ? {} : { lang: parsed.lang }),
        ...(reading.slots === undefined ? {} : { slots: reading.slots }),
      };
    }
    case 'user':
      return { kind: 'user', id: parsed.id, alt: parsed.alt };
    case 'emoji':
      return { kind: 'emoji', key: parsed.key };
    case 'provider':
      return {
        kind: 'provider',
        provider: parsed.provider,
        media: parsed.media,
        slug: parsed.slug,
        title: parsed.title,
        width: parsed.width,
        height: parsed.height,
      };
  }
};

/**
 * Lit une référence reçue (fil, base, charge déchiffrée) et en rend une COPIE
 * champ par champ, ou `null`. `null` et `{}` valent absent pour `lang` et
 * `slots`. Une entrée qui n'est pas un objet nu n'est pas une référence.
 */
export function readStickerRef(input: unknown): StickerRef | null {
  if (!isPlainObject(input)) return null;
  const parsed = stickerRefSchema.safeParse(input);
  return parsed.success ? copyStickerRef(parsed.data) : null;
}

// ── Ce qui part d'un média de fournisseur ──────────────────────────────

/** La part des caractères interdits qui SÉPARE des mots : contrôles C0 et C1, séparateurs de ligne et de paragraphe. */
const TITLE_SEPARATORS: readonly CodePointRange[] = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x2028, 0x2029],
];

const SPACE = 0x0020;
const ELLIPSIS = 0x2026;

const isTagPoint = (point: number): boolean => inRanges(FLAG_TAGS, point) || point === CANCEL_TAG;

const utf16Units = (point: number): number => (point > 0xffff ? 2 : 1);

/** (1) Un séparateur devient une espace ; tout autre caractère interdit s'efface. */
const withoutForbidden = (points: readonly number[]): readonly number[] =>
  points.flatMap((point) => {
    if (inRanges(TITLE_SEPARATORS, point)) return [SPACE];
    return inRanges(TEXT_FORBIDDEN, point) ? [] : [point];
  });

/** (2) Une balise hors d'un drapeau de subdivision dessiné efface TOUTES les balises. */
const withoutStrayTags = (points: readonly number[]): readonly number[] =>
  tagsOnlyInFlags(points) ? points : points.filter((point) => !isTagPoint(point));

/** (3) Chaque suite d'espaces U+0020 se resserre en une, et celle de chaque bord s'efface. Aucune autre espace n'est touchée. */
const tightSpaces = (points: readonly number[]): readonly number[] => {
  const tight = points.filter((point, index) => point !== SPACE || points[index - 1] !== SPACE);
  const start = tight[0] === SPACE ? 1 : 0;
  const end = tight.length > start && tight[tight.length - 1] === SPACE ? tight.length - 1 : tight.length;
  return tight.slice(start, end);
};

const cleanTitle = (points: readonly number[]): readonly number[] => tightSpaces(withoutStrayTags(points));

/** Le plus long début de points de code ENTIERS qui tienne en `max` unités UTF-16 : une paire de substitution ne se coupe pas. */
const headWithin = (points: readonly number[], max: number): readonly number[] => {
  const { count } = points.slice(0, max).reduce(
    (head, point) =>
      head.full || head.units + utf16Units(point) > max
        ? { ...head, full: true }
        : { count: head.count + 1, units: head.units + utf16Units(point), full: false },
    { count: 0, units: 0, full: false },
  );
  return points.slice(0, count);
};

/**
 * Le titre d'un média de fournisseur tel qu'il part : il ne fait jamais tomber la référence. (1) Un séparateur
 * devient une espace, tout autre caractère interdit s'efface ; (2) une balise hors d'un drapeau dessiné efface
 * toutes les balises ; (3) les espaces se resserrent et quittent les bords ; (4) au-delà de la borne, le plus
 * long début de points de code entiers qui tienne en une unité de moins, rejoué par (2) et (3), suivi de « … ».
 */
const providerMediaTitle = (title: string | null | undefined): string => {
  const clean = cleanTitle(withoutForbidden(codePointsOf(title ?? '')));
  if (clean.reduce((units, point) => units + utf16Units(point), 0) <= L.maxProviderTitleLength) return String.fromCodePoint(...clean);
  return String.fromCodePoint(...cleanTitle(headWithin(clean, L.maxProviderTitleLength - 1)), ELLIPSIS);
};

const isSourceEdge = (edge: number): boolean => Number.isInteger(edge) && edge >= 1 && edge <= L.maxProviderSourceEdge;

/**
 * Les dimensions d'un média ramenées à `maxProviderEdge` sur leur grand côté, proportions gardées : chaque côté
 * devient max(1, arrondi(côté × borne ÷ grand côté)), calculé en double dans cet ordre, la moitié vers le haut.
 */
const providerMediaEdges = (width: number, height: number): { readonly width: number; readonly height: number } | null => {
  if (!isSourceEdge(width) || !isSourceEdge(height)) return null;
  const longest = Math.max(width, height);
  if (longest <= L.maxProviderEdge) return { width, height };
  const scaled = (edge: number): number => Math.max(1, Math.round((edge * L.maxProviderEdge) / longest));
  return { width: scaled(width), height: scaled(height) };
};

/** Ce que sert un fournisseur d'un média : son adresse chez lui, son titre (absent ⇒ vide) et ses dimensions. */
export type ProviderMediaSource = {
  readonly provider: StickerProvider;
  readonly media: StickerProviderMedia;
  readonly slug: string;
  readonly title?: string | null;
  readonly width: number;
  readonly height: number;
};

/**
 * La référence qu'un panneau envoie pour un média de fournisseur, ou `null` : ce média ne s'envoie pas, et le
 * panneau ne le montre pas. Le slug ne se réécrit jamais, il suit la loi de la lecture ; le titre se normalise
 * et ne fait jamais tomber la référence ; des dimensions plus grandes que la borne s'y ramènent, proportions
 * gardées. Ce qu'il rend, la lecture l'accepte à l'identique, et le reconstruire ne le change pas.
 */
export function providerMediaRef(source: ProviderMediaSource): ProviderMediaRef | null {
  const edges = providerMediaEdges(source.width, source.height);
  if (edges === null) return null;
  const ref = readStickerRef({
    kind: 'provider',
    provider: source.provider,
    media: source.media,
    slug: source.slug,
    title: providerMediaTitle(source.title),
    width: edges.width,
    height: edges.height,
  });
  return ref?.kind === 'provider' ? ref : null;
}

// ── La variante servie à un lecteur ────────────────────────────────────

/** La langue de la variante d'un item dont le dessin ne dépend pas de la langue. */
export const STICKER_VARIANT_ANY_LANGUAGE = '*';

export type StickerVariantQuery<V extends { readonly lang: string }> = {
  readonly variants: readonly V[];
  /** Les langues du lecteur, dans l'ordre de son prisme. */
  readonly prism: readonly string[];
  /** La `lang` de la référence : la variante que l'expéditeur a vue. */
  readonly senderLang?: string | null;
};

const servableLanguage = (code: string | null | undefined): readonly string[] => {
  const language = code ? normalizeLanguageForDedup(code) : '';
  return language === '' || language === STICKER_VARIANT_ANY_LANGUAGE ? [] : [language];
};

/**
 * La variante servie à un lecteur, par la règle du Prisme : la première langue
 * de son prisme que l'item sert, sinon la langue de l'expéditeur, sinon la
 * variante `*`, sinon rien. Jamais « la première variante trouvée ». Les
 * langues se comparent en forme canonique.
 */
export function resolveStickerVariant<V extends { readonly lang: string }>({ variants, prism, senderLang }: StickerVariantQuery<V>): V | null {
  const inLanguage = (language: string): V | undefined =>
    variants.find((variant) => variant.lang !== STICKER_VARIANT_ANY_LANGUAGE && normalizeLanguageForDedup(variant.lang) === language);
  const served = [...prism, senderLang]
    .flatMap(servableLanguage)
    .reduce<V | undefined>((found, language) => found ?? inLanguage(language), undefined);
  return served ?? variants.find((variant) => variant.lang === STICKER_VARIANT_ANY_LANGUAGE) ?? null;
}

// ── Le texte recopié dans le message ───────────────────────────────────

/** Les textes des zones se joignent dans l'ordre des zones de l'item. */
export const STICKER_ZONE_TEXT_SEPARATOR = '\n';

/**
 * Ce qu'un item dit d'une zone qu'une référence remplit : sa clé, la longueur qu'elle admet en unités UTF-16, et ce
 * que la mise en page partagée en lit (sa boîte, ses lignes, ses tailles, son poids).
 */
export type StickerSlotZone = Pick<StickerTextZone, 'slot' | 'maxLength' | 'box' | 'maxLines' | 'minFontSize' | 'maxFontSize' | 'weight'>;

/** Ce que la lecture d'une référence lit d'une zone : sa clé, et la longueur qu'elle admet en unités UTF-16. */
type StickerSlotLength = Pick<StickerSlotZone, 'slot' | 'maxLength'>;

/** Un texte de la référence, face à la zone de l'item de même clé (`undefined` : l'item n'en a pas). */
type SlotText<Z extends StickerSlotLength> = { readonly text: string; readonly zone: Z | undefined };

const slotTexts = <Z extends StickerSlotLength>(ref: PackStickerRef, zones: readonly Z[] = []): readonly SlotText<Z>[] =>
  Object.entries(ref.slots ?? {}).map(([slot, text]) => ({ text, zone: zones.find((candidate) => candidate.slot === slot) }));

/**
 * La référence se LIT-elle contre son item ? Chaque texte remplit une zone de l'item, de même clé, et n'excède pas
 * la longueur de CETTE zone, en unités UTF-16 ; sans texte, toute référence se lit. C'est ce que rejuge le client
 * qui lit une référence déchiffrée : sinon, il applique le repli. Il ne rejuge pas la mise en page, dont la métrique
 * changera (#23214) : une référence déjà admise se lit encore, et `layoutStickerText` finit par « … » ce qui ne
 * tient plus.
 */
export function stickerRefMatchesItem(ref: PackStickerRef, item: { readonly zones?: readonly StickerSlotLength[] }): boolean {
  return slotTexts(ref, item.zones).every(({ text, zone }) => zone !== undefined && text.length <= zone.maxLength);
}

/**
 * La référence loge-t-elle dans son item, à l'ENVOI ? Elle s'y lit (`stickerRefMatchesItem`), et la mise en page
 * partagée (`fitStickerText`), que les trois rendus rejouent, pose chaque texte entier dans SA zone, sans « … ». La
 * passerelle refuse une référence qui ne loge pas, et un éditeur juge la saisie par cette fonction.
 *
 * Ce qu'elle ne garantit pas encore :
 * - le dessin réel : la métrique ne majore pas la chasse des polices qui dessinent (un emoji compte 0,64 em, Apple
 *   en dessine 1,44), et le rendu peut découper un texte admis, qui voyage entier (#23214) ;
 * - ce que le dessin ne montre pas (sélecteurs de variante, espaces sans chasse, liants) et les espaces qu'il
 *   resserre : cela voyage aussi (#23207).
 */
export function stickerRefFitsItem(ref: PackStickerRef, item: { readonly zones?: readonly StickerSlotZone[] }): boolean {
  return (
    stickerRefMatchesItem(ref, item) &&
    slotTexts(ref, item.zones).every(({ text, zone }) => zone !== undefined && fitStickerText(text, zone) !== null)
  );
}

/** Ce que le texte d'un message lit de l'item cité : ses zones et ses titres par langue. */
export type StickerTextItem = {
  /** Dans leur ordre : ce que la référence y confronte (`StickerSlotZone`) et le texte que chacune montre quand l'expéditeur ne la remplit pas. */
  readonly zones?: readonly (StickerSlotZone & Pick<StickerTextZone, 'defaultText'>)[];
  readonly titles: Readonly<Record<string, string>>;
};

type StickerTextItemZone = NonNullable<StickerTextItem['zones']>[number];

/** `lang` : la langue du titre servi ; `null` quand le texte vient des zones ou d'une description, dont la langue se détecte. */
export type StickerMessageText = { readonly text: string; readonly lang: string | null };

export type StickerMessageTextSource = {
  readonly ref: StickerRef;
  /** L'item de `(pack, rev, key)` dans le manifeste de sa version. */
  readonly item?: StickerTextItem | null;
  /** La description d'un Genmoji, lue dans la bibliothèque. Elle suit la loi d'un repli, sinon rien n'est recopié. */
  readonly description?: string | null;
  readonly senderLang: string;
};

const ownText = (record: Readonly<Record<string, string>> | undefined, key: string): string | undefined =>
  record !== undefined && Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;

const isFilled = (text: string | null | undefined): text is string =>
  text !== null && text !== undefined && !isBlank(text);

/** Une description n'est publiée que comme repli et texte du message : elle en suit la loi (`maxAltLength`). */
const isPublishedDescription = (description: string | null | undefined): description is string =>
  description !== null && description !== undefined && isFilledStickerText(description, L.maxAltLength);

const titleIn = (item: StickerTextItem, language: string): StickerMessageText | null => {
  const title = ownText(item.titles, language);
  return isFilled(title) ? { text: title, lang: language } : null;
};

/** Ce qu'une zone montre, comme le lecteur la dessine : le texte de l'expéditeur, sinon son texte par défaut. */
const shownZoneText = (ref: PackStickerRef) => (zone: StickerTextItemZone): string => ownText(ref.slots, zone.slot) ?? zone.defaultText;

/** Ce que montrent les zones ; à défaut, le titre dans la langue de l'expéditeur, sinon dans les langues d'un pack, dans leur ordre. */
const packMessageText = (ref: PackStickerRef, item: StickerTextItem, senderLang: string): StickerMessageText | null => {
  const zoneTexts = (item.zones ?? []).map(shownZoneText(ref)).filter(isFilled);
  if (zoneTexts.length > 0) return { text: zoneTexts.join(STICKER_ZONE_TEXT_SEPARATOR), lang: null };
  return [normalizeLanguageForDedup(senderLang), ...PACK_LANGUAGES].reduce<StickerMessageText | null>(
    (found, language) => found ?? titleIn(item, language),
    null,
  );
};

/**
 * Le texte qu'un message sticker recopie dans `content` (hors E2EE) : ce que
 * montrent ses zones dans l'ordre des zones (le texte de l'expéditeur, sinon
 * celui de la zone par défaut), sinon la description d'un Genmoji, si elle suit
 * la loi d'un repli, sinon le titre de l'item dans la langue de l'expéditeur (à
 * défaut, dans les langues d'un pack, dans LEUR ordre). Rien pour un emoji
 * ni pour un média de fournisseur, ni pour une référence qui ne loge pas dans
 * son item (`stickerRefFitsItem`). Il sert au Prisme, à la recherche, à la
 * notification, au signalement et au libellé d'accessibilité.
 */
export function stickerMessageText({ ref, item, description, senderLang }: StickerMessageTextSource): StickerMessageText | null {
  switch (ref.kind) {
    case 'pack':
      return item !== null && item !== undefined && stickerRefFitsItem(ref, item) ? packMessageText(ref, item, senderLang) : null;
    case 'user':
      return isPublishedDescription(description) ? { text: description, lang: null } : null;
    case 'emoji':
    case 'provider':
      return null;
  }
}

// ── L'identité d'un item ───────────────────────────────────────────────

const USER_NAMESPACE = 'user' satisfies ReferenceNamespace;
const EMOJI_NAMESPACE = 'emoji' satisfies ReferenceNamespace;

const emojiIdentity = (key: string): string =>
  key
    .split('-')
    .filter((hex) => !inRanges(PRESENTATION_SELECTORS, Number.parseInt(hex, 16)))
    .join('-');

/**
 * L'identité stable d'un ITEM, pour les favoris, les récents et la recherche :
 * `<pack>/<clé>`, `user/<id>`, `emoji/<clé>` ou `<fournisseur>/<média>/<slug>`.
 * La version, la variante, les textes et, pour un emoji, ses sélecteurs de
 * présentation n'en font pas partie. Aucun pack ne
 * prend un slug réservé et aucune clé ne porte « / » : deux items n'ont jamais
 * la même identité.
 */
export function stickerRefIdentity(ref: StickerRef): string {
  switch (ref.kind) {
    case 'pack':
      return `${ref.pack}/${ref.key}`;
    case 'user':
      return `${USER_NAMESPACE}/${ref.id}`;
    case 'emoji':
      return `${EMOJI_NAMESPACE}/${emojiIdentity(ref.key)}`;
    case 'provider':
      return `${ref.provider}/${ref.media}/${ref.slug}`;
  }
}
