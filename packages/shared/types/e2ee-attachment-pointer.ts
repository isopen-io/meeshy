/**
 * LE POINTEUR D'UNE PIÈCE JOINTE CHIFFRÉE DE BOUT EN BOUT (#10789).
 *
 * L'appareil chiffre la pièce au format `client-v1`
 * (`utils/e2ee-attachment-cipher.ts`), téléverse le blob opaque, et met dans le
 * contenu libsignal ce qui le désigne et le rouvre : clé, condensat, type réel,
 * nom, taille exacte, dimensions, durée, transcription. Le serveur n'en lit
 * rien ; à côté du chiffré ne voyage que l'identifiant du blob.
 *
 * Le contenu reste en VERSION 1 (#13048) : un appareil déjà publié acquitte puis
 * perd une version qu'il ne lit pas. Les pièces se lisent donc hors schéma,
 * tolérantes, comme un sticker ; le `text` qu'un lecteur antérieur affiche DIT
 * qu'il y a des pièces, et `caption` porte le texte écrit par l'auteur pour ceux
 * qui les lisent (`e2eeDisplayText`, `types/e2ee-content.ts`).
 *
 * Miroir : `packages/MeeshySDK/Sources/MeeshySDK/Models/E2EE/E2EEAttachmentPointer.swift`.
 * Vecteurs : `packages/shared/fixtures/e2ee-content/attachments.vectors.json`.
 */
import { z } from 'zod';

import { e2eeAttachmentProtectionSchema, type E2EEAttachmentProtection } from './e2ee-attachment-protection.js';

/** Le seul format de blob que cette version sait rouvrir. */
export const E2EE_ATTACHMENT_SCHEME_CLIENT_V1 = 'client-v1' as const;

/** Le plafond de téléversement du produit (4 Gio) : une taille annoncée au-delà rend la pièce illisible. */
export const E2EE_ATTACHMENT_MAX_SIZE = 4 * 1024 * 1024 * 1024;

export const E2EE_ATTACHMENT_KINDS = ['image', 'video', 'audio', 'file'] as const;

export type E2EEAttachmentKind = (typeof E2EE_ATTACHMENT_KINDS)[number];

const isKnownKind = (kind: string): kind is E2EEAttachmentKind => (E2EE_ATTACHMENT_KINDS as readonly string[]).includes(kind);

/** Base64 standard (RFC 4648 § 4), avec remplissage : la forme de `Data` sous `JSONEncoder`. */
const base64 = z.string().regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/);

/** Une clé à `null` se lit absente (`decodeIfPresent`), à tout niveau du pointeur. */
const optionally = <Schema extends z.ZodTypeAny>(schema: Schema) =>
  schema.nullish().transform((value): z.output<Schema> | undefined => value ?? undefined);

export const e2eeAttachmentThumbnailSchema = z.object({
  id: z.string(),
  key: base64,
  digest: base64,
  size: z.number().int(),
  contentType: z.string(),
});

export const e2eeAttachmentPointerSchema = z.object({
  /** L'identifiant serveur du blob (`MessageAttachment.id`). */
  id: z.string(),
  scheme: z.string(),
  /** 64 octets : 32 pour AES-256-CBC, 32 pour HMAC-SHA256. */
  key: base64,
  /** SHA-256 du blob entier, vérifié avant tout déchiffrement. */
  digest: base64,
  /** La taille EXACTE du clair, en octets ; le serveur n'en voit que l'arrondi. */
  size: z.number().int(),
  contentType: z.string(),
  fileName: optionally(z.string()),
  /** Une nature d'une version ultérieure se lit `file`, jamais « illisible ». */
  kind: z.string().transform((kind): E2EEAttachmentKind => (isKnownKind(kind) ? kind : 'file')),
  width: optionally(z.number().int()),
  height: optionally(z.number().int()),
  durationMs: optionally(z.number().int()),
  thumbHash: optionally(z.string()),
  /** La transcription faite sur l'appareil émetteur, jamais par le serveur. */
  transcript: optionally(z.object({ text: z.string(), language: optionally(z.string()) })),
  /** L'affiche d'une vidéo ou la vignette d'une photo : un autre blob, sous sa propre clé. */
  thumbnail: optionally(e2eeAttachmentThumbnailSchema),
  /**
   * Ce que l'auteur impose à la pièce (#26446). Absente ou hors contrat, elle est
   * INCONNUE et ne fait jamais tomber la pièce (#9223).
   */
  protection: z.unknown().optional().transform((value): E2EEAttachmentProtection | undefined => {
    const protection = e2eeAttachmentProtectionSchema.safeParse(value);
    return protection.success ? protection.data : undefined;
  }),
});

export type E2EEAttachmentPointer = Readonly<z.output<typeof e2eeAttachmentPointerSchema>>;

const SERVER_ID = /^[0-9a-f]{24}$/;

const isPlausible = (size: number): boolean => size >= 0 && size <= E2EE_ATTACHMENT_MAX_SIZE;

/**
 * Un appareil de cette version sait-il rouvrir ce blob ? Un `scheme` connu, une
 * taille plausible, des identifiants qui ont la forme d'un identifiant serveur :
 * un `id` venu d'un pair ne compose jamais autre chose qu'un segment d'adresse.
 */
export const isReadableE2EEAttachmentPointer = (pointer: E2EEAttachmentPointer): boolean =>
  pointer.scheme === E2EE_ATTACHMENT_SCHEME_CLIENT_V1 &&
  SERVER_ID.test(pointer.id) &&
  isPlausible(pointer.size) &&
  (pointer.thumbnail === undefined || (SERVER_ID.test(pointer.thumbnail.id) && isPlausible(pointer.thumbnail.size)));

/** Les blobs que le message rattache sur le serveur : la pièce, puis son affiche. */
export const e2eeAttachmentBlobIds = (pointer: E2EEAttachmentPointer): readonly string[] =>
  pointer.thumbnail === undefined ? [pointer.id] : [pointer.id, pointer.thumbnail.id];

export type SealedAttachmentFields = {
  /** Les pièces chiffrées sur l'appareil ; absent d'un contenu sans pièce, jamais un tableau vide. */
  readonly attachments?: readonly E2EEAttachmentPointer[];
};

/** La lecture tolérante : des pointeurs hors contrat tombent ensemble, et le message se lit par son texte de repli. */
export const sealedAttachmentsOf = (value: unknown): SealedAttachmentFields => {
  const pointers = z.array(e2eeAttachmentPointerSchema).min(1).safeParse(value);
  return pointers.success ? { attachments: pointers.data } : {};
};
