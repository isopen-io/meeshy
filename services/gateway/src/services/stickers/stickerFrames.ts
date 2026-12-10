/**
 * Le nombre d'images d'une animation, compté dans la STRUCTURE de son conteneur, sans rien décoder (#23144).
 *
 * Lire l'en-tête d'un WebP animé coûte au décodeur le CARRÉ de son nombre d'images (mesuré : 22 ms pour
 * 5 000, 1,4 s pour 40 000), et ré-encoder une animation coûte à chaque image : 12 Mo en portent des
 * centaines de milliers d'un pixel. La porte compte donc les images d'une source avant de la confier au
 * décodeur, en une passe sur ses octets :
 *
 * - un WebP : ses blocs `ANMF`, dans les bornes que déclare son RIFF, comme le décodeur les parcourt ;
 * - un GIF : ses descripteurs d'image, extensions et sous-blocs sautés, jusqu'à son octet de fin ou au
 *   premier octet qui n'ouvre aucun bloc — le décodeur n'en lit aucune image au-delà (mesuré : il les
 *   refuse) ;
 * - tout autre type : une image, la seule que la porte en décode.
 *
 * Le compte majore ce que le décodeur lira : une image tronquée compte, même quand il l'écarte.
 */
import type { StickerSourceMimeType } from '@meeshy/shared/types/sticker-definition';

const GIF_SCREEN_DESCRIPTOR_END = 13;
const GIF_EXTENSION = 0x21;
const GIF_IMAGE = 0x2c;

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

/** Les descripteurs d'image d'un GIF, jusqu'à son octet de fin, au premier octet qui n'ouvre aucun bloc, ou à la fin des octets. */
function gifFrames(bytes: Uint8Array): number {
  let frames = 0;
  let at = GIF_SCREEN_DESCRIPTOR_END + colorTableBytes(bytes[10] ?? 0);
  while (at < bytes.length) {
    const introducer = bytes[at];
    if (introducer === GIF_EXTENSION) {
      at = afterSubBlocks(bytes, at + 2);
    } else if (introducer === GIF_IMAGE) {
      frames += 1;
      at = afterSubBlocks(bytes, at + 10 + colorTableBytes(bytes[at + 9] ?? 0) + 1);
    } else {
      return frames;
    }
  }
  return frames;
}

const fourccAt = (bytes: Uint8Array, at: number): string => String.fromCharCode(bytes[at] ?? 0, bytes[at + 1] ?? 0, bytes[at + 2] ?? 0, bytes[at + 3] ?? 0);
const u32At = (bytes: Uint8Array, at: number): number => ((bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16)) + (bytes[at + 3] ?? 0) * 0x1000000;

/** Les blocs `ANMF` d'un WebP, de bloc en bloc comme les lit le décodeur, sans passer la fin que déclare le RIFF. */
function webpFrames(bytes: Uint8Array): number {
  const end = Math.min(bytes.length, 8 + u32At(bytes, 4));
  let frames = 0;
  let at = 12;
  while (at + 8 <= end) {
    if (fourccAt(bytes, at) === 'ANMF') frames += 1;
    const size = u32At(bytes, at + 4);
    at += 8 + size + (size % 2);
  }
  return Math.max(1, frames);
}

/** Les images que le décodeur lirait au plus dans ces octets, comptées sans lui. */
export function stickerFrameCount(source: Uint8Array, mime: StickerSourceMimeType): number {
  if (mime === 'image/gif') return gifFrames(source);
  if (mime === 'image/webp') return webpFrames(source);
  return 1;
}
