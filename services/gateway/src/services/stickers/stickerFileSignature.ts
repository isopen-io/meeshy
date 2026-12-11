/**
 * L'ADRESSE SIGNÉE, COURTE, d'un sticker de bibliothèque (#23143, #23150, décision #23141 § 5).
 *
 * Un sticker de « Mes stickers » est un CONTENU UTILISATEUR : jamais adressé par son empreinte, jamais
 * `public, immutable` — un hash public serait un oracle, et un cache d'un an rendrait un retrait de
 * modération impossible. Il se lit donc par une adresse qui lie, sous une clé secrète du serveur
 * (HMAC-SHA-256 tronqué à 128 bits, la clé des pièces jointes, `ATTACHMENT_URL_SIGNING_KEY`) :
 *
 *  - l'identifiant OPAQUE du sticker (`publicId`), jamais la ligne ni le fichier ;
 *  - le LECTEUR à qui l'adresse a été remise — un compte (`u<User.id>`) ou un invité de lien
 *    (`p<Participant.id>`) ;
 *  - une échéance, en secondes.
 *
 *     /api/v1/stickers/file/<publicId>.<lecteur>.<échéance>.<mac>
 *
 * L'échéance est COURTE ({@link STICKER_FILE_URL_LIFETIME_SECONDS}) et stable par pas
 * ({@link STICKER_FILE_URL_STEP_SECONDS}) : deux lectures dans le même pas servent la même adresse, donc
 * le même fichier du cache client. Elle ne remplace pas la garde : la route de fichier rejoue la loi de
 * lecture pour le lecteur signé à chaque requête. Elle borne ce que vaut une adresse qui a fui.
 *
 * Domaine distinct de celui des pièces jointes : un MAC de l'une ne vaut jamais pour l'autre.
 * Sans clé courante, rien n'est signé et la lecture d'un sticker de bibliothèque est REFUSÉE
 * (fail-closed) : il n'existe pas d'adresse nue de repli.
 */
import { createHmac, timingSafeEqual } from 'crypto';
import { apiPath } from '@meeshy/shared/api/prefix';
import { isStickerPublicId } from '@meeshy/shared/types/sticker-definition';
import type { SigningKeys } from '../attachments/readerFileSignature';

/** Ce qu'une adresse vaut AU MOINS : un affichage, pas une archive. */
export const STICKER_FILE_URL_LIFETIME_SECONDS = 10 * 60;
/** Le pas d'arrondi de l'échéance : l'adresse ne change qu'une fois par pas. */
export const STICKER_FILE_URL_STEP_SECONDS = 5 * 60;
const MAX_REMAINING_SECONDS = STICKER_FILE_URL_LIFETIME_SECONDS + STICKER_FILE_URL_STEP_SECONDS;

/** La route qui sert une adresse signée de sticker — relative au préfixe d'API. */
export const STICKER_FILE_ROUTE = '/stickers/file';

const DOMAIN = 'meeshy:user-sticker-file:v1';
const MAC_BYTES = 16;
const MAC = /^[A-Za-z0-9_-]{22}$/;
const READER = /^[up][0-9a-f]{24}$/;
const EXPIRY = /^[1-9][0-9]{0,11}$/;
const OBJECT_ID = /^[0-9a-f]{24}$/;

/** Le lecteur à qui une adresse est remise : un compte inscrit, ou un invité de lien par sa participation. */
export type StickerReader =
  | { readonly kind: 'user'; readonly userId: string }
  | { readonly kind: 'participant'; readonly participantId: string };

export type StickerFileGrant = { readonly publicId: string; readonly reader: StickerReader };

export type SignedStickerFileUrl = { readonly url: string; readonly expiresAt: Date };

const readerTag = (reader: StickerReader): string => (reader.kind === 'user' ? `u${reader.userId}` : `p${reader.participantId}`);

function readerOf(tag: string): StickerReader {
  const id = tag.slice(1);
  return tag.startsWith('u') ? { kind: 'user', userId: id } : { kind: 'participant', participantId: id };
}

function mac(key: Buffer, publicId: string, reader: string, expiresAtSeconds: string): string {
  return createHmac('sha256', key)
    .update([DOMAIN, publicId, reader, expiresAtSeconds].join('\n'))
    .digest()
    .subarray(0, MAC_BYTES)
    .toString('base64url');
}

function expiryFor(now: Date): number {
  const nextStep = (Math.floor(now.getTime() / 1000 / STICKER_FILE_URL_STEP_SECONDS) + 1) * STICKER_FILE_URL_STEP_SECONDS;
  return nextStep + STICKER_FILE_URL_LIFETIME_SECONDS;
}

/** L'adresse signée pour CE lecteur, ou `null` sans clé courante ou sur une identité malformée. */
export function signStickerFileUrl(input: { readonly grant: StickerFileGrant; readonly keys: SigningKeys; readonly now: Date }): SignedStickerFileUrl | null {
  const key = input.keys.current;
  const reader = readerTag(input.grant.reader);
  if (!key || !isStickerPublicId(input.grant.publicId) || !READER.test(reader)) return null;
  const expiresAt = expiryFor(input.now);
  const seconds = String(expiresAt);
  const token = [input.grant.publicId, reader, seconds, mac(key, input.grant.publicId, reader, seconds)].join('.');
  return { url: apiPath(`${STICKER_FILE_ROUTE}/${token}`), expiresAt: new Date(expiresAt * 1000) };
}

export type StickerFileTokenCheck =
  | { readonly kind: 'valid'; readonly publicId: string; readonly reader: StickerReader; readonly remainingSeconds: number }
  | { readonly kind: 'invalid'; readonly reason: 'malformed' | 'no-key' | 'mismatch' | 'expired' | 'beyond-lifetime' };

const sameMac = (expected: string, given: string): boolean => {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Le MAC se compare AVANT l'échéance : une échéance réécrite est une falsification, pas une adresse périmée. */
export function checkStickerFileToken(input: { readonly token: string; readonly keys: SigningKeys; readonly now: Date }): StickerFileTokenCheck {
  const parts = input.token.split('.');
  if (parts.length !== 4) return { kind: 'invalid', reason: 'malformed' };
  const [publicId, reader, expiresAt, signature] = parts as [string, string, string, string];
  if (!isStickerPublicId(publicId) || !READER.test(reader) || !OBJECT_ID.test(reader.slice(1)) || !EXPIRY.test(expiresAt) || !MAC.test(signature)) {
    return { kind: 'invalid', reason: 'malformed' };
  }
  const keys = [input.keys.current, input.keys.previous].filter((key): key is Buffer => key !== null);
  if (keys.length === 0) return { kind: 'invalid', reason: 'no-key' };
  if (!keys.some((key) => sameMac(mac(key, publicId, reader, expiresAt), signature))) return { kind: 'invalid', reason: 'mismatch' };

  const remaining = Number(expiresAt) - Math.floor(input.now.getTime() / 1000);
  if (remaining <= 0) return { kind: 'invalid', reason: 'expired' };
  if (remaining > MAX_REMAINING_SECONDS) return { kind: 'invalid', reason: 'beyond-lifetime' };
  return { kind: 'valid', publicId, reader: readerOf(reader), remainingSeconds: remaining };
}
