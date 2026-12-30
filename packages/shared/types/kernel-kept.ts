/**
 * LES ÉLÉMENTS GARDÉS DU KERNEL (#26055) — un message gardé est UN élément
 * chiffré sur l'appareil : son corps est dans le manifeste, ses fichiers sont
 * bout à bout dans le contenu, suivis de zéros jusqu'à un palier.
 *
 * Une publication ou une communauté (#26059) n'est PAS une copie : son corps est
 * un lien et une date de garde. Tout autre champ se jette à la lecture.
 *
 * Le serveur ne lit JAMAIS cette forme : il ne voit que le dossier `KEPT`, un
 * manifeste scellé et des parts scellées. Ce module est le contrat des clients
 * (Swift, Kotlin) et la loi des bornes que la passerelle applique.
 *
 * La lecture est à trois issues, jamais une perte muette :
 * - `ok` : le corps, sans champ inconnu ni nul ;
 * - `newer` : écrit par une version plus récente (`v` ou `kind` inconnu) ;
 * - `unreadable` : déchiffré, mais mal formé.
 * `v` et `kind` se lisent AVANT le corps. `role`, `messageType` et `quote.kind`
 * restent des textes bruts : une valeur inconnue ne rend rien illisible.
 *
 * Miroirs : Swift et Kotlin rejouent `fixtures/kernel-kept.vectors.json`, et
 * `fixtures/kernel-kept-links.vectors.json` pour les signets.
 *
 * @see docs/superpowers/specs/2026-12-23-kernel-messages-conversations-design.md § 3
 */
import * as z from 'zod/mini';

import { readStickerRef, type StickerRef } from './sticker-ref.js';

// ── Dossiers ───────────────────────────────────────────────────────────

/** Les quatre catégories de médias. FIGÉE : les clients livrés décodent `categories` en énumération stricte. */
export const KERNEL_CATEGORIES = ['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO'] as const;
export type KernelCategory = (typeof KERNEL_CATEGORIES)[number];

/** Le dossier des éléments gardés. Sans code propre ; servi dans `folders`, jamais dans `categories`. */
export const KERNEL_KEPT_FOLDER = 'KEPT';

/**
 * Les messages, les publications et les communautés rangés À PART (#26896), pour recevoir un code propre. Un tel dossier
 * n'existe qu'au geste de son propriétaire : la passerelle n'apprend la nature d'éléments gardés que s'il les sépare.
 * La marque d'un objet y reste celle de `KEPT` : changer de dossier ne change pas l'objet.
 */
export const KERNEL_SEPARATE_FOLDERS = ['KEPT_MESSAGE', 'KEPT_POST', 'KEPT_COMMUNITY'] as const;
export type KernelSeparateFolder = (typeof KERNEL_SEPARATE_FOLDERS)[number];

/** Tous les dossiers d'éléments gardés. */
export const KERNEL_KEPT_FOLDERS = [KERNEL_KEPT_FOLDER, ...KERNEL_SEPARATE_FOLDERS] as const;
export type KernelKeptFolder = (typeof KERNEL_KEPT_FOLDERS)[number];

export const isKernelSeparateFolder = (value: unknown): value is KernelSeparateFolder =>
  (KERNEL_SEPARATE_FOLDERS as readonly unknown[]).includes(value);

export const isKernelKeptFolder = (value: unknown): value is KernelKeptFolder => (KERNEL_KEPT_FOLDERS as readonly unknown[]).includes(value);

export const KERNEL_FOLDERS = [...KERNEL_CATEGORIES, ...KERNEL_KEPT_FOLDERS] as const;
export type KernelFolder = (typeof KERNEL_FOLDERS)[number];

export const isKernelCategory = (value: unknown): value is KernelCategory =>
  (KERNEL_CATEGORIES as readonly unknown[]).includes(value);

export const isKernelFolder = (value: unknown): value is KernelFolder => (KERNEL_FOLDERS as readonly unknown[]).includes(value);

// ── Bornes et paliers ──────────────────────────────────────────────────

const KIB = 1024;
const MIB = 1024 * KIB;

export const KERNEL_LIMITS = {
  /** Le JSON d'un manifeste, bourrage compris. */
  maxManifestJsonBytes: MIB,
  /** Le même, scellé (nonce 12 + tag 16) en base64url sans bourrage : la chaîne que la passerelle borne, en octets. */
  maxSealedManifestBytes: Math.ceil(((MIB + 28) * 4) / 3),
  /** 512 parts de 7 Mio en clair. */
  maxPlainSize: 512 * 7 * MIB,
  plainPartBytes: 7 * MIB,
} as const;

const TEXT_ONLY_CONTENT_BYTES = 4 * KIB;
const SMALLEST_PIECES_BYTES = 64 * KIB;
const SMALLEST_MANIFEST_BYTES = 8 * KIB;

const powerOfTwoFrom = (smallest: number, bytes: number): number => {
  const doublings = Math.max(0, Math.ceil(Math.log2(bytes / smallest)));
  return smallest * 2 ** doublings;
};

/**
 * La taille bourrée d'un contenu : 4 Kio sans pièce, sinon le plus petit
 * 2^n × (4, 5, 6 ou 7) / 4 à partir de 64 Kio. `null` au-delà du plafond.
 */
export function paddedKeptContentSize(contentBytes: number): number | null {
  if (contentBytes <= 0) return TEXT_ONLY_CONTENT_BYTES;
  const top = powerOfTwoFrom(SMALLEST_PIECES_BYTES, contentBytes);
  const steps = top === SMALLEST_PIECES_BYTES ? [top] : [5, 6, 7, 8].map((eighths) => (top * eighths) / 8);
  const size = steps.find((step) => step >= contentBytes) ?? top;
  return size <= KERNEL_LIMITS.maxPlainSize ? size : null;
}

/**
 * La taille bourrée du JSON d'un manifeste, dont `jsonBytes` compte déjà
 * `"pad":""` : autant d'espaces dans `pad` que l'écart. `null` au-delà de la
 * borne : la garde se refuse avant tout envoi, un texte ne se tronque jamais.
 */
export function paddedKeptManifestSize(jsonBytes: number): number | null {
  const size = powerOfTwoFrom(SMALLEST_MANIFEST_BYTES, Math.max(1, jsonBytes));
  return size <= KERNEL_LIMITS.maxManifestJsonBytes ? size : null;
}

/** Le nombre de parts d'un contenu en clair (une au moins). */
export const kernelPartCount = (plainSize: number): number => Math.max(1, Math.ceil(plainSize / KERNEL_LIMITS.plainPartBytes));

// ── Corps d'un message ─────────────────────────────────────────────────

export const KERNEL_KEPT_VERSION = 1;
export const KERNEL_KEPT_NAME = 'kept';
export const KERNEL_KEPT_MIME_TYPE = 'application/vnd.meeshy.kept';

const ISO_MILLISECONDS = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z$/;
const BASE64_STANDARD = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const text = z.optional(z.string());
const count = z.int().check(z.minimum(0));
const instant = z.string().check(z.regex(ISO_MILLISECONDS));
const image = z.string().check(z.refine((value) => BASE64_STANDARD.test(value)));

const translationSchema = z.object({ language: z.string(), text: z.string() });
const translatedTextSchema = z.object({ text: z.string(), language: text, translations: z.optional(z.array(translationSchema)) });

const pieceSchema = z.object({
  /** `original`, `translatedAudio`, ou une valeur d'une version plus récente (la pièce se montre comme un fichier). */
  role: z.string(),
  offset: z.int(),
  size: z.int(),
  /** Rang, dans `pieces`, du vocal que cette piste traduit. */
  of: z.optional(z.int()),
  mimeType: z.string(),
  name: text,
  language: text,
  width: z.optional(count),
  height: z.optional(count),
  durationMs: z.optional(count),
  preview: z.optional(image),
  title: text,
  alt: z.optional(translatedTextSchema),
  caption: z.optional(translatedTextSchema),
  transcript: z.optional(translatedTextSchema),
});

const messageBodySchema = z.object({
  keptAt: instant,
  sentAt: instant,
  editedAt: z.optional(instant),
  messageType: z.string(),
  text: z.optional(z.object({ content: z.string(), language: z.string(), translations: z.array(translationSchema) })),
  author: z.object({ displayName: z.string(), userId: text, username: text, isGuest: z.optional(z.boolean()), avatar: z.optional(image) }),
  pieces: z.array(pieceSchema),
  sticker: z.optional(z.object({ ref: z.optional(z.unknown()), emoji: text, alt: text })),
  place: z.optional(z.object({ latitude: z.number(), longitude: z.number(), name: text, address: text, category: text })),
  poll: z.optional(z.object({
    question: z.string(),
    options: z.array(z.object({ text: z.string(), votes: z.optional(count), mine: z.boolean() })),
    closedAt: z.optional(instant),
  })),
  /** `message`, `story`, `mood`, ou une valeur inconnue (« message cité non gardé »). */
  quote: z.optional(z.object({
    kind: z.string(), author: text, sentAt: z.optional(instant), text: text, withheld: z.optional(z.boolean()), emoji: text,
  })),
  forward: z.optional(z.object({ author: text })),
  ref: z.object({ conversationId: z.string(), messageId: z.string(), conversationTitle: text, conversationType: text, wasE2EE: z.boolean() }),
});

const identifier = z.string().check(z.minLength(1));

/** `type` se lit brut : un genre de publication futur ne rend pas le lien illisible. */
const postLinkSchema = z.object({ keptAt: instant, ref: z.object({ postId: identifier, type: identifier }) });
const communityLinkSchema = z.object({ keptAt: instant, ref: z.object({ communityId: identifier }) });

export type KernelKeptPostLink = z.infer<typeof postLinkSchema>;
export type KernelKeptCommunityLink = z.infer<typeof communityLinkSchema>;

type ParsedBody = z.infer<typeof messageBodySchema>;
export type KernelKeptPiece = z.infer<typeof pieceSchema>;
export type KernelKeptSticker = { readonly ref?: StickerRef; readonly emoji?: string; readonly alt?: string };
export type KernelKeptMessageBody = Omit<ParsedBody, 'sticker'> & { readonly sticker?: KernelKeptSticker };

const headerSchema = z.object({ kept: z.object({ v: z.int().check(z.minimum(1)), kind: z.string() }) });
const envelope = {
  name: z.string(),
  mimeType: z.string(),
  plainSize: z.int().check(z.minimum(1), z.maximum(KERNEL_LIMITS.maxPlainSize)),
  addedAt: z.number(),
};
const messageManifestSchema = z.object({ ...envelope, kept: z.object({ body: messageBodySchema }) });
const postManifestSchema = z.object({ ...envelope, kept: z.object({ body: postLinkSchema }) });
const communityManifestSchema = z.object({ ...envelope, kept: z.object({ body: communityLinkSchema }) });

export type KernelKeptReading =
  | { readonly state: 'ok'; readonly kind: 'message'; readonly plainSize: number; readonly body: KernelKeptMessageBody }
  | { readonly state: 'ok'; readonly kind: 'post'; readonly plainSize: number; readonly body: KernelKeptPostLink }
  | { readonly state: 'ok'; readonly kind: 'community'; readonly plainSize: number; readonly body: KernelKeptCommunityLink }
  | { readonly state: 'newer' }
  | { readonly state: 'unreadable' };

const UNREADABLE: KernelKeptReading = { state: 'unreadable' };

const parseJson = (json: string): unknown => {
  try {
    // Un nul vaut absent, comme pour un optionnel de Swift ou de Kotlin.
    return JSON.parse(json, (_key, value: unknown) => (value === null ? undefined : value));
  } catch {
    return undefined;
  }
};

/** Bout à bout depuis 0, sans vide ni recouvrement, dans `plainSize` ; chaque piste traduite désigne son vocal d'origine. */
const piecesHold = (pieces: readonly KernelKeptPiece[], plainSize: number): boolean =>
  pieces.every((piece, index) => {
    const previous = pieces[index - 1];
    const start = previous === undefined ? 0 : previous.offset + previous.size;
    if (piece.offset !== start || piece.size < 1 || piece.size > plainSize - start) return false;
    return piece.role !== 'translatedAudio' || (piece.of !== undefined && pieces[piece.of]?.role === 'original');
  });

const readSticker = (sticker: NonNullable<ParsedBody['sticker']>): KernelKeptSticker => {
  const { ref: raw, ...rest } = sticker;
  const ref = readStickerRef(raw);
  return ref === null ? rest : { ref, ...rest };
};

const readMessage = (input: unknown, partCount: number): KernelKeptReading => {
  const manifest = messageManifestSchema.safeParse(input);
  if (!manifest.success) return UNREADABLE;
  const { plainSize, kept } = manifest.data;
  if (partCount !== kernelPartCount(plainSize) || !piecesHold(kept.body.pieces, plainSize)) return UNREADABLE;

  const { sticker, ...body } = kept.body;
  return { state: 'ok', kind: 'message', plainSize, body: sticker === undefined ? body : { ...body, sticker: readSticker(sticker) } };
};

const readPostLink = (input: unknown, partCount: number): KernelKeptReading => {
  const manifest = postManifestSchema.safeParse(input);
  if (!manifest.success || partCount !== kernelPartCount(manifest.data.plainSize)) return UNREADABLE;
  return { state: 'ok', kind: 'post', plainSize: manifest.data.plainSize, body: manifest.data.kept.body };
};

const readCommunityLink = (input: unknown, partCount: number): KernelKeptReading => {
  const manifest = communityManifestSchema.safeParse(input);
  if (!manifest.success || partCount !== kernelPartCount(manifest.data.plainSize)) return UNREADABLE;
  return { state: 'ok', kind: 'community', plainSize: manifest.data.plainSize, body: manifest.data.kept.body };
};

/** Lit le JSON d'un manifeste déchiffré. `partCount` : celui que la passerelle sert ; incohérent avec `plainSize`, l'élément est illisible. */
export function readKernelKept(json: string, partCount: number): KernelKeptReading {
  const input = parseJson(json);
  const header = headerSchema.safeParse(input);
  if (!header.success) return UNREADABLE;
  const { v, kind } = header.data.kept;
  if (v > KERNEL_KEPT_VERSION) return { state: 'newer' };
  switch (kind) {
    case 'message': return readMessage(input, partCount);
    case 'post': return readPostLink(input, partCount);
    case 'community': return readCommunityLink(input, partCount);
    default: return { state: 'newer' };
  }
}
