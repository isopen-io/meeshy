/**
 * Le nombre d'images d'une animation, MAJORÉ sans rien décoder (#23144).
 *
 * Lire l'en-tête d'un WebP animé coûte au décodeur le CARRÉ de son nombre d'images (mesuré : 22 ms pour
 * 5 000, 1,4 s pour 40 000), et ré-encoder une animation coûte à chaque image : 12 Mo en portent des
 * centaines de milliers d'un pixel. La porte compte donc les images d'une source avant de la confier au
 * décodeur, en une passe sur ses octets. Le compte majore ce que le DÉCODEUR lit, quelle que soit la
 * disposition des octets, pas ce que la spécification du format décrit :
 *
 * - un WebP : chaque suite « ANMF » entre la fin de son en-tête et la fin que déclare son RIFF, où qu'elle
 *   tombe. Le démultiplexeur de libwebp ne saute pas la charge qu'un bloc `ANMF` déclare : il reprend son
 *   parcours à la fin de l'image du bloc, et lit comme autant d'images les blocs logés après elle. Chacune
 *   de ses images commence par ces quatre octets, à une position à elle : leur compte le majore, quel que
 *   soit son parcours ;
 * - un GIF : ses descripteurs d'image, au pas de libnsgif, que libvips vend. Il saute une extension avec son
 *   étiquette et son PREMIER sous-bloc, quelle que soit la taille de celui-ci (sauf pour un commentaire),
 *   puis ses sous-blocs jusqu'à celui de taille zéro. Le parcours s'arrête à l'octet de fin ou au premier
 *   octet qui n'ouvre aucun bloc, où libnsgif cesse aussi de lire ;
 * - tout autre type : une image, la seule que la porte en décode.
 *
 * Une image tronquée compte, même quand le décodeur l'écarte. La porte ne s'en remet pas à ce seul compte :
 * elle refuse aussi sur celui que le décodeur annonce, avant de rien ré-encoder (`stickerImage.ts`).
 */
import type { StickerSourceMimeType } from '@meeshy/shared/types/sticker-definition';

const GIF_SCREEN_DESCRIPTOR_END = 13;
const GIF_EXTENSION = 0x21;
const GIF_COMMENT = 0xfe;
const GIF_IMAGE = 0x2c;
const WEBP_HEADER_END = 12;

/** Les octets d'une table de couleurs qu'un champ « packed » annonce : 3 × 2^(n+1), ou aucun. */
const colorTableBytes = (packed: number): number => ((packed & 0x80) === 0 ? 0 : 3 * 2 ** ((packed & 0x07) + 1));

/** La position qui suit une suite de sous-blocs, close par un bloc de taille zéro, ou la fin des octets. */
function afterSubBlocks(bytes: Uint8Array, from: number): number {
  let at = from;
  while (at < bytes.length) {
    const size = bytes[at] ?? 0;
    at += 1 + size;
    if (size === 0) return at;
  }
  return at;
}

/**
 * La position qui suit une extension, au pas de libnsgif : l'étiquette, puis le premier sous-bloc sauté quelle
 * que soit sa taille (vide, il ne ferme pas l'extension), sauf pour un commentaire, puis les sous-blocs.
 */
function afterExtension(bytes: Uint8Array, at: number): number {
  const label = at + 1;
  if (bytes[label] === GIF_COMMENT) return afterSubBlocks(bytes, label + 1);
  return afterSubBlocks(bytes, label + 2 + (bytes[label + 1] ?? 0));
}

/** Les descripteurs d'image d'un GIF, jusqu'à son octet de fin, au premier octet qui n'ouvre aucun bloc, ou à la fin des octets. */
function gifFrames(bytes: Uint8Array): number {
  let frames = 0;
  let at = GIF_SCREEN_DESCRIPTOR_END + colorTableBytes(bytes[10] ?? 0);
  while (at < bytes.length) {
    const introducer = bytes[at];
    if (introducer === GIF_EXTENSION) {
      at = afterExtension(bytes, at);
    } else if (introducer === GIF_IMAGE) {
      frames += 1;
      at = afterSubBlocks(bytes, at + 10 + colorTableBytes(bytes[at + 9] ?? 0) + 1);
    } else {
      return frames;
    }
  }
  return frames;
}

const u32At = (bytes: Uint8Array, at: number): number => ((bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16)) + (bytes[at + 3] ?? 0) * 0x1000000;

const isAnmfAt = (bytes: Uint8Array, at: number): boolean =>
  bytes[at] === 0x41 && bytes[at + 1] === 0x4e && bytes[at + 2] === 0x4d && bytes[at + 3] === 0x46;

/**
 * Chaque suite « ANMF » d'un WebP, entre la fin de son en-tête et la fin que déclare son RIFF, au-delà de
 * laquelle le démultiplexeur ne lit rien. Une boucle sur les octets : 12 Mo faits de « ANMF » s'y comptent
 * en une quinzaine de millisecondes, quand une recherche répétée en prend vingt fois plus.
 */
function webpFrames(bytes: Uint8Array): number {
  const end = Math.min(bytes.length, 8 + u32At(bytes, 4));
  let frames = 0;
  for (let at = WEBP_HEADER_END; at + 4 <= end; at += 1) {
    if (isAnmfAt(bytes, at)) frames += 1;
  }
  return Math.max(1, frames);
}

/** Les images que le décodeur lirait au plus dans ces octets, comptées sans lui. */
export function stickerFrameCount(source: Uint8Array, mime: StickerSourceMimeType): number {
  if (mime === 'image/gif') return gifFrames(source);
  if (mime === 'image/webp') return webpFrames(source);
  return 1;
}
