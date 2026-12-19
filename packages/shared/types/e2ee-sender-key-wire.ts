/**
 * LA FORME D'UN CORPS SENDER KEY LIBSIGNAL, lue sur son base64 sans le décoder (#24660).
 *
 * Deux corps du partage de position chiffré sont des messages Sender Key de
 * libsignal : le point scellé (`SenderKeyMessage`, relayé par la passerelle) et
 * la clé d'une époque (`SenderKeyDistributionMessage`, rangée par paire dans le
 * signal `live-location-key`). Les deux commencent par l'octet de version 3 dans
 * les deux quartets. Ce module ne juge que la FORME (base64 standard, taille
 * décodée, octet de tête) : la validité, la signature et la chaîne restent à
 * libsignal, qui seule les lit. Isomorphe : ni `Buffer` ni `atob`.
 */

/** L'octet de tête d'un message Sender Key libsignal (version 3 dans les deux quartets). */
export const LIBSIGNAL_SENDER_KEY_VERSION_BYTE = 0x33;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const isWellFormedBase64 = (body: string): boolean => body.length % 4 === 0 && BASE64.test(body);

const paddingOf = (body: string): number => (body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0);

/** La longueur décodée d'un base64 bien formé, sans le décoder. */
const decodedByteLength = (body: string): number => (body.length / 4) * 3 - paddingOf(body);

/** Le premier octet décodé, lu sur les deux premiers caractères. */
const firstDecodedByte = (body: string): number =>
  (BASE64_ALPHABET.indexOf(body.charAt(0)) << 2) | (BASE64_ALPHABET.indexOf(body.charAt(1)) >> 4);

/** Vrai d'un base64 standard bien formé dont les octets décodés tiennent dans `bytes` et commencent par 0x33. */
export function isSenderKeyWireBase64(body: string, bytes: { readonly min: number; readonly max: number }): boolean {
  if (!isWellFormedBase64(body)) return false;
  const length = decodedByteLength(body);
  return length >= bytes.min && length <= bytes.max && firstDecodedByte(body) === LIBSIGNAL_SENDER_KEY_VERSION_BYTE;
}

/**
 * Vrai d'un base64 standard CANONIQUE : bien formé, et le dernier caractère utile
 * ne porte aucun bit de remplissage. `…cY=` et `…cZ=` se décodent en les mêmes
 * octets ; seule la première chaîne est la forme qu'écrivent les trois clients.
 */
export function isCanonicalBase64(body: string): boolean {
  if (!isWellFormedBase64(body)) return false;
  const padding = paddingOf(body);
  if (padding === 0) return true;
  const last = BASE64_ALPHABET.indexOf(body.charAt(body.length - 1 - padding));
  return (last & (padding === 1 ? 0b11 : 0b1111)) === 0;
}
