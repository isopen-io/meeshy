/**
 * LA RÉFÉRENCE D'UN STICKER (#23141) — ce qu'un message, une scène ou une
 * réaction transporte d'un sticker : jamais l'image, une ADRESSE d'item de pack.
 *
 * Un pack est un ensemble d'items d'un ÉDITEUR (Meeshy, un tiers, l'utilisateur
 * pour son pack personnel). Mee, Meo, Mee & Meo et chaque dossier du catalogue
 * sont des packs Meeshy comme les autres ; « Instant » (zones de texte) et
 * « duo » (combinable) sont des CAPACITÉS d'item, jamais des familles.
 *
 * Un item est dessiné par UN actif, dans l'un de deux formats (`.lottie` ou
 * `.webp`), adressé par son SHA-256 dans le magasin de Meeshy. Deux packs n'ont
 * aucun actif chez Meeshy : `emoji` (le glyphe du système, clé = ses points de
 * code) et `klipy` (le fournisseur garde ses fichiers).
 *
 * `sha256` FIGE l'item : la passerelle le pose à l'admission depuis son index,
 * jamais le client. Une référence relue de la base sans empreinte, alors que
 * son pack a un actif, est refusée.
 *
 * Miroirs : `packages/MeeshySDK` et `apps/android`, qui rejouent
 * `fixtures/sticker-ref/sticker-ref.vectors.json`.
 *
 * @see packages/shared/decisions/2026-12-10-un-sticker-est-une-reference-a-un-item-de-pack-en-deux-formats-23141.md
 */
import { PACK_LIMITS, PACK_SLUG_PATTERN, STICKER_REFERENCE_PACK_SLUGS } from './content-pack.js';
import { STICKER_PACK_LIMITS, STICKER_SLOT_PATTERN } from './sticker-pack.js';

export const STICKER_REF_USER_PACK = STICKER_REFERENCE_PACK_SLUGS[0];
export const STICKER_REF_EMOJI_PACK = STICKER_REFERENCE_PACK_SLUGS[1];
export const STICKER_REF_KLIPY_PACK = STICKER_REFERENCE_PACK_SLUGS[2];

/** Les slugs que la référence s'approprie : aucun tiers ne peut publier un pack sous ces noms. */
export const STICKER_REF_RESERVED_PACKS = STICKER_REFERENCE_PACK_SLUGS;

export const STICKER_REF_LIMITS = {
  maxKeyLength: 64,
  maxKlipyKeyLength: 128,
  maxEmojiCodePoints: 16,
  userKeyLength: 32,
} as const;

export type StickerRef = {
  readonly pack: string;
  readonly key: string;
  readonly sha256?: string;
  readonly slots?: Readonly<Record<string, string>>;
};

export type StickerRefParseOptions = {
  /** `true` pour une référence relue de la base ou servie : son empreinte doit y être. */
  readonly requireDigest: boolean;
};

const SHA256 = /^[0-9a-f]{64}$/i;
const ITEM_KEY = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const KLIPY_KEY = /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?$/;
const USER_KEY = /^[0-9a-f]{32}$/;
const EMOJI_KEY = /^[0-9a-f]{1,6}(?:-[0-9a-f]{1,6})*$/;
const MAX_CODE_POINT = 0x10ffff;

/** Le pack a-t-il un actif dans le magasin adressé de Meeshy — et donc une empreinte obligatoire ? */
export const stickerRefHasStoredAsset = (pack: string): boolean =>
  pack !== STICKER_REF_EMOJI_PACK && pack !== STICKER_REF_KLIPY_PACK;

const packAcceptsSlots = (pack: string): boolean => stickerRefHasStoredAsset(pack);

const codePointsOfEmojiKey = (key: string): readonly number[] | null => {
  if (!EMOJI_KEY.test(key)) return null;
  const points = key.split('-').map((hex) => Number.parseInt(hex, 16));
  if (points.length > STICKER_REF_LIMITS.maxEmojiCodePoints) return null;
  return points.every((point) => point <= MAX_CODE_POINT) ? points : null;
};

/** La clé d'un emoji : ses points de code en hexadécimal minuscule, séparés par « - ». `null` si rien ne peut en faire une clé. */
export function emojiStickerKey(glyph: string): string | null {
  const points = Array.from(glyph).map((char) => char.codePointAt(0) ?? 0);
  if (points.length === 0 || points.length > STICKER_REF_LIMITS.maxEmojiCodePoints) return null;
  return points.map((point) => point.toString(16)).join('-');
}

/** Le glyphe qu'une clé d'emoji désigne, ou `null` si la clé n'en est pas une. */
export function emojiGlyphFromStickerKey(key: string): string | null {
  const points = codePointsOfEmojiKey(key);
  return points === null ? null : String.fromCodePoint(...points);
}

const isPackSlug = (value: string): boolean => value.length <= PACK_LIMITS.maxSlugLength && PACK_SLUG_PATTERN.test(value);

const isItemKey = (pack: string, key: string): boolean => {
  if (pack === STICKER_REF_EMOJI_PACK) return codePointsOfEmojiKey(key) !== null;
  if (pack === STICKER_REF_USER_PACK) return USER_KEY.test(key);
  if (pack === STICKER_REF_KLIPY_PACK) return key.length <= STICKER_REF_LIMITS.maxKlipyKeyLength && KLIPY_KEY.test(key);
  return key.length <= STICKER_REF_LIMITS.maxKeyLength && ITEM_KEY.test(key) && !key.includes('..');
};

type Parsed<T> = { readonly ok: true; readonly value?: T } | { readonly ok: false };

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function parseDigest(value: unknown): Parsed<string> {
  if (value === undefined) return { ok: true };
  if (typeof value !== 'string' || !SHA256.test(value)) return { ok: false };
  return { ok: true, value: value.toLowerCase() };
}

/**
 * Les textes des zones. Une clé hors forme, une valeur qui n'est pas une
 * chaîne, plus de zones ou un texte plus long que le format d'un pack ne
 * l'admet refusent le sticker : les zones sont nommées par l'item, une clé
 * inconnue ne peut être que forgée. Un texte vide après `trim` est omis.
 */
function parseSlots(value: unknown): Parsed<Readonly<Record<string, string>>> {
  if (value === undefined) return { ok: true };
  if (!isPlainObject(value)) return { ok: false };
  const entries = Object.entries(value);
  if (entries.length > STICKER_PACK_LIMITS.maxZones) return { ok: false };
  const wellFormed = entries.every(
    ([slot, text]) => STICKER_SLOT_PATTERN.test(slot) && typeof text === 'string' && text.trim().length <= STICKER_PACK_LIMITS.maxTextLength,
  );
  if (!wellFormed) return { ok: false };
  const kept = entries.flatMap(([slot, text]) => {
    const trimmed = String(text).trim();
    return trimmed.length > 0 ? [[slot, trimmed] as const] : [];
  });
  return kept.length === 0 ? { ok: true } : { ok: true, value: Object.fromEntries(kept) };
}

/**
 * Lit une référence de sticker venue du fil ou de la base. Rend `null` dès
 * qu'une borne est franchie ; ne garde que `pack`, `key`, `sha256` et `slots`,
 * copiés champ par champ — rien de ce qui voyage « à côté » ne passe.
 */
export function parseStickerRef(input: unknown, options: StickerRefParseOptions): StickerRef | null {
  if (!isPlainObject(input)) return null;
  const { pack, key } = input;
  if (typeof pack !== 'string' || typeof key !== 'string') return null;
  if (!isPackSlug(pack) || !isItemKey(pack, key)) return null;

  const hasAsset = stickerRefHasStoredAsset(pack);
  const digest = parseDigest(input['sha256']);
  const slots = parseSlots(input['slots']);
  if (!digest.ok || !slots.ok) return null;
  if (slots.value !== undefined && !packAcceptsSlots(pack)) return null;

  const sha256 = hasAsset ? digest.value : undefined;
  if (hasAsset && options.requireDigest && sha256 === undefined) return null;
  if (pack === STICKER_REF_USER_PACK && sha256 !== undefined && !sha256.startsWith(key)) return null;

  return {
    pack,
    key,
    ...(sha256 !== undefined ? { sha256 } : {}),
    ...(slots.value !== undefined ? { slots: slots.value } : {}),
  };
}
