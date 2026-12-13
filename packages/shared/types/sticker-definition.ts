/**
 * La DÉFINITION d'un sticker de bibliothèque — « Mes stickers » (#7938).
 *
 * Deux choses portent le mot « sticker » dans le dépôt, et elles ne se
 * confondent pas :
 * - `MessageSticker` (`message-sticker.ts`) est la RECETTE d'une décoration
 *   posée dans un message : gabarit iOS + textes, ou un emoji ;
 * - `StickerDefinition` (ici) est un OBJET que l'utilisateur POSSÈDE : une
 *   image qu'il a créée depuis un fichier, un collage, un détourage ou un
 *   sticker reçu, rangée dans sa bibliothèque et réutilisable d'un appareil à
 *   l'autre. Un message qui l'envoie porte une `UserStickerRef` qui le nomme
 *   par son identifiant OPAQUE (`publicId`) ; l'ancien format portait
 *   `MessageSticker.stickerId`, l'identifiant de la ligne.
 *
 * Les bornes vivent ICI, une fois, parce que trois sites les appliquent : le
 * client qui normalise avant d'envoyer, la passerelle qui refuse ce qui
 * dépasse, et iOS qui mirera la même table. Un sticker est une image
 * TRANSPARENTE de petite taille : le JPEG n'en est pas un (pas de canal alpha),
 * la vidéo non plus.
 *
 * @see schema.prisma — `UserSticker`
 */
import type { StickerSemantics } from './sticker-copy.js';

export const STICKER_MIME_TYPES = ['image/png', 'image/webp', 'image/gif'] as const;
export type StickerMimeType = (typeof STICKER_MIME_TYPES)[number];

/**
 * Ce qu'on ACCEPTE pour créer un sticker est plus large que ce qu'on GARDE :
 * une photo JPEG collée d'ailleurs devient un sticker — l'utilisateur n'a pas
 * à savoir qu'un JPEG n'a pas de transparence (dimension 12). Elle est
 * convertie en WebP à la normalisation (`stickerStoredMime`).
 */
export type StickerSourceMimeType = StickerMimeType | 'image/jpeg';

/** D'où vient le sticker — l'origine ne change pas le rendu, elle dit à
 * l'utilisateur (et à l'analyse d'usage) quel geste l'a créé. */
export const STICKER_ORIGINS = ['upload', 'paste', 'lift', 'received'] as const;
export type StickerOrigin = (typeof STICKER_ORIGINS)[number];

export const STICKER_LIMITS = {
  /** Côté le plus long, en pixels — la taille d'un sticker WhatsApp/Telegram. */
  maxEdge: 512,
  /** Poids du sticker GARDÉ, après normalisation : un GIF animé pèse plus qu'un PNG fixe. */
  maxBytes: 2 * 1024 * 1024,
  /** Poids de l'image SOURCE admise avant normalisation (une capture d'écran pleine taille). */
  maxSourceBytes: 12 * 1024 * 1024,
  /** Par personne : une bibliothèque, pas un second album photo. */
  maxCount: 200,
  maxNameLength: 40,
} as const;

/**
 * L'IDENTITÉ D'UNE SOURCE (#23143, décision #23141 § 5) : ce qui dit « ce
 * sticker, je l'ai déjà » d'un appareil à l'autre du même compte. Elle se
 * calcule sur le CLIENT, AVANT toute conversion — deux conversions WebP du même
 * Genmoji ne donnent pas les mêmes octets :
 * - `genmoji:<contentIdentifier>` pour un Genmoji, l'identifiant stable d'Apple ;
 * - `sha256:<64 hexadécimaux minuscules>` pour tout le reste, l'empreinte des
 *   octets REÇUS (presse-papier, clavier, fichier) avant que rien ne les change.
 *
 * Elle vit par COMPTE : la passerelle ne la compare jamais d'un compte à l'autre.
 */
export const STICKER_SOURCE_KEY_LIMITS = {
  /** Un identifiant de contenu : de l'ASCII visible, sans espace. */
  maxGenmojiIdLength: 200,
} as const;

const GENMOJI_SOURCE = new RegExp(`^genmoji:[\\x21-\\x7e]{1,${STICKER_SOURCE_KEY_LIMITS.maxGenmojiIdLength}}$`);
const BYTES_SOURCE = /^sha256:([0-9a-f]{64})$/;

/** La clé de source reçue, telle quelle, ou `null` si elle n'a aucune des deux formes. */
export function readStickerSourceKey(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  return GENMOJI_SOURCE.test(input) || BYTES_SOURCE.test(input) ? input : null;
}

/** L'empreinte des octets d'une source `sha256:…` ; `null` pour un Genmoji. */
export function stickerSourceKeyDigest(sourceKey: string): string | null {
  return BYTES_SOURCE.exec(sourceKey)?.[1] ?? null;
}

/**
 * L'identifiant OPAQUE d'un sticker de bibliothèque (#23143) : 32 hexadécimaux
 * minuscules, tirés au hasard — ni le compte, ni la source n'en dérivent. C'est
 * celui que porte une `UserStickerRef` (`STICKER_REF_LIMITS.userIdLength`, que le
 * témoin confronte à cette longueur) : un sticker transféré ne révèle pas son
 * auteur. Écrit ici plutôt qu'importé, pour que ce module reste sans dépendance
 * à l'exécution : le web le charge dans sa préparation d'image.
 */
export const STICKER_PUBLIC_ID_LENGTH = 32;

const PUBLIC_ID = new RegExp(`^[0-9a-f]{${STICKER_PUBLIC_ID_LENGTH}}$`);

export const isStickerPublicId = (id: string): boolean => PUBLIC_ID.test(id);

export type StickerDefinition = {
  readonly id: string;
  /**
   * L'identifiant OPAQUE (`isStickerPublicId`), celui qu'un message cite. `id`
   * reste l'identifiant de la ligne, que seules les routes `/me/stickers`
   * connaissent. Absent d'une ligne d'avant #23143 que le rattrapage n'a pas
   * encore atteinte.
   */
  readonly publicId?: string;
  /** L'identité de sa source (`readStickerSourceKey`), servie au seul propriétaire. */
  readonly sourceKey?: string;
  /** Le SHA-256 du fichier gardé : le client vérifie ce qu'il télécharge. */
  readonly sha256?: string;
  /**
   * La description d'un Genmoji (#23150), publiée comme repli et texte du
   * message, jamais dans le fichier ; elle suit la loi d'un repli
   * (`isFilledStickerText`, 100 unités UTF-16 au plus).
   */
  readonly description?: string;
  readonly name: string | null;
  readonly origin: StickerOrigin;
  readonly mimeType: StickerMimeType;
  /** Chemin servi par `GET /attachments/file/*`, comme une pièce jointe. */
  readonly fileUrl: string;
  readonly width: number;
  readonly height: number;
  readonly sizeBytes: number;
  readonly animated: boolean;
  readonly createdAt: string;
  readonly lastUsedAt: string;
  /**
   * Ce que le sticker VEUT DIRE, gardé quand il a été copié depuis un sticker
   * reçu (#22809) : gabarit, valeurs, humeur, mots-clés par langue. Absent
   * pour un sticker fait d'une image — un ancien client l'ignore sans rien
   * perdre.
   */
  readonly semantics?: StickerSemantics;
};

/** `POST /api/v1/stickers/resolve` : l'identifiant opaque d'une source déjà rangée, ou `null`. */
export type StickerResolution = { readonly id: string | null };

/** `POST /api/v1/stickers` : l'identifiant opaque, et la définition que la grille range. */
export type StickerUpload = { readonly id: string; readonly sticker: StickerDefinition };

const startsWith = (data: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  data.length >= offset + signature.length && signature.every((byte, i) => data[offset + i] === byte);

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const GIF87 = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61] as const;
const GIF89 = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61] as const;
const RIFF = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP = [0x57, 0x45, 0x42, 0x50] as const;
const JPEG = [0xff, 0xd8, 0xff] as const;

/**
 * Le type RÉEL des octets — jamais le type déclaré par le fichier ni par le
 * presse-papier, qui peuvent mentir. `null` ⇒ rien dont on puisse faire un
 * sticker.
 */
export function stickerMimeFromSignature(data: Uint8Array): StickerSourceMimeType | null {
  if (startsWith(data, PNG)) return 'image/png';
  if (startsWith(data, JPEG)) return 'image/jpeg';
  if (startsWith(data, GIF87) || startsWith(data, GIF89)) return 'image/gif';
  if (startsWith(data, RIFF) && startsWith(data, WEBP, 8)) return 'image/webp';
  return null;
}

/**
 * Un GIF est animé s'il porte plus d'un bloc de contrôle graphique
 * (`21 F9 04`). Heuristique volontairement simple : elle ne décode rien, elle
 * compte — un faux positif rend un GIF fixe « animé », ce qui ne change que
 * le badge.
 */
export function isStickerAnimatedGif(data: Uint8Array): boolean {
  if (stickerMimeFromSignature(data) !== 'image/gif') return false;
  let blocks = 0;
  for (let i = 0; i + 2 < data.length; i += 1) {
    if (data[i] === 0x21 && data[i + 1] === 0xf9 && data[i + 2] === 0x04) {
      blocks += 1;
      if (blocks > 1) return true;
    }
  }
  return false;
}

const VP8X = [0x56, 0x50, 0x38, 0x58] as const;
const ANIMATION_FLAG = 0x02;

/**
 * Un WebP est animé si son en-tête étendu (`VP8X`) lève le drapeau
 * d'animation — l'octet 20 du fichier, bit 1. Un WebP simple (`VP8 `/`VP8L`)
 * n'a qu'une image.
 */
export function isStickerAnimatedWebp(data: Uint8Array): boolean {
  if (stickerMimeFromSignature(data) !== 'image/webp' || !startsWith(data, VP8X, 12)) return false;
  return ((data[20] ?? 0) & ANIMATION_FLAG) !== 0;
}

/** Les images qui BOUGENT — le genre « cinématique » d'un pack (#9141) se vérifie ici côté client, puis par le décodeur côté passerelle. */
export const isStickerAnimated = (data: Uint8Array): boolean => isStickerAnimatedGif(data) || isStickerAnimatedWebp(data);

/** Le format sous lequel un sticker est GARDÉ : le JPEG devient WebP, le reste ne change pas. */
export function stickerStoredMime(source: StickerSourceMimeType): StickerMimeType {
  return source === 'image/jpeg' ? 'image/webp' : source;
}

/** Les dimensions d'une image ramenée dans le carré du sticker, ratio gardé. */
export function stickerFitWithin(size: { readonly width: number; readonly height: number }): {
  readonly width: number;
  readonly height: number;
} {
  const longest = Math.max(size.width, size.height);
  if (longest <= STICKER_LIMITS.maxEdge) return { width: size.width, height: size.height };
  const scale = STICKER_LIMITS.maxEdge / longest;
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}
