/**
 * Des animations de N images d'un pixel, écrites octet par octet (#23144) : en faire encoder 40 000 coûterait
 * plus que le témoin qui les compte. Leurs images alternent deux couleurs, sans quoi un encodeur les fusionne.
 *
 * Chacune existe dans deux dispositions : la plate, celle qu'écrit un encodeur, et une disposition que les
 * décodeurs lisent autrement que la spécification ne la décrit. Un compte qui ne suit que la première ne
 * majore pas ce que le décodeur lit dans la seconde.
 */
import sharp from 'sharp';

const GIF_HEAD = Buffer.concat([
  Buffer.from('GIF89a'),
  Buffer.from([0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00]),
  Buffer.from([0xff, 0x00, 0x00, 0x00, 0x00, 0xff]),
  Buffer.from([0x21, 0xff, 0x0b]),
  Buffer.from('NETSCAPE2.0'),
  Buffer.from([0x03, 0x01, 0x00, 0x00, 0x00]),
]);

/** Une image : son bloc de contrôle (2 cs), son descripteur 1 × 1, puis le pixel de couleur `index` en LZW. */
const gifFrame = (index: number): Buffer =>
  Buffer.from([0x21, 0xf9, 0x04, 0x00, 0x02, 0x00, 0x00, 0x00, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x00, 0x02, 0x02, index === 0 ? 0x44 : 0x4c, 0x01, 0x00]);

export const gifOfFrames = (frames: number): Buffer =>
  Buffer.concat([GIF_HEAD, ...Array.from({ length: frames }, (_, i) => gifFrame(i % 2)), Buffer.from([0x3b])]);

/**
 * Le même GIF, précédé d'une extension dont le PREMIER sous-bloc est vide et suivi d'un autre : libnsgif saute
 * ce premier sous-bloc quelle que soit sa taille, puis cherche la fin de l'extension plus loin, et lit toutes
 * les images qui suivent. La spécification, elle, y lit la fin de l'extension.
 */
export const gifOfFramesBehindAnEmptySubBlock = (frames: number): Buffer =>
  Buffer.concat([GIF_HEAD, Buffer.from([0x21, 0x99, 0x00, 0x02, 0xaa, 0xbb, 0x00]), gifOfFrames(frames).subarray(GIF_HEAD.length)]);

type RiffChunk = { readonly fourcc: string; readonly bytes: Buffer };

const riffChunks = (webp: Buffer, from = 12): readonly RiffChunk[] => {
  if (from + 8 > webp.length) return [];
  const size = webp.readUInt32LE(from + 4);
  const end = from + 8 + size + (size % 2);
  return [{ fourcc: webp.toString('ascii', from, from + 4), bytes: webp.subarray(from, end) }, ...riffChunks(webp, end)];
};

const riffOf = (payload: Buffer): Buffer => {
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(payload.length, 4);
  return Buffer.concat([riff, payload]);
};

const chunkOf = (fourcc: string, payload: Buffer): Buffer => {
  const head = Buffer.alloc(8);
  head.write(fourcc, 0, 'ascii');
  head.writeUInt32LE(payload.length, 4);
  return Buffer.concat([head, payload, Buffer.alloc(payload.length % 2)]);
};

/** L'en-tête (`VP8X`, `ANIM`) et les deux blocs `ANMF` qu'encode sharp pour deux images d'un pixel. */
async function webpParts(): Promise<{ readonly head: readonly Buffer[]; readonly images: readonly Buffer[] }> {
  const seed = await sharp(gifOfFrames(2), { animated: true }).webp({ lossless: true, effort: 0 }).toBuffer();
  const chunks = riffChunks(seed);
  return {
    head: chunks.filter((chunk) => chunk.fourcc === 'VP8X' || chunk.fourcc === 'ANIM').map((chunk) => chunk.bytes),
    images: chunks.filter((chunk) => chunk.fourcc === 'ANMF').map((chunk) => chunk.bytes),
  };
}

const imageAt = (images: readonly Buffer[], i: number): Buffer => images[i % images.length] as Buffer;

/** Un WebP animé : l'en-tête et les deux images qu'encode sharp, puis leurs blocs `ANMF` répétés jusqu'à `frames`. */
export async function webpOfFrames(frames: number): Promise<Buffer> {
  const { head, images } = await webpParts();
  return riffOf(Buffer.concat([Buffer.from('WEBP'), ...head, ...Array.from({ length: frames }, (_, i) => imageAt(images, i))]));
}

/**
 * Le même WebP, toutes ses images sauf la première logées dans la charge du PREMIER bloc `ANMF`, après son
 * image : le démultiplexeur de libwebp reprend son parcours à la fin de l'image d'un bloc, pas à la fin que
 * le bloc déclare, et lit ces blocs comme autant d'images. Un parcours de bloc en bloc n'en voit qu'une.
 */
export async function webpOfNestedFrames(frames: number): Promise<Buffer> {
  const { head, images } = await webpParts();
  const first = imageAt(images, 0);
  const firstPayload = first.subarray(8, 8 + first.readUInt32LE(4));
  const nested = Array.from({ length: frames - 1 }, (_, i) => imageAt(images, i + 1));
  return riffOf(Buffer.concat([Buffer.from('WEBP'), ...head, chunkOf('ANMF', Buffer.concat([firstPayload, ...nested]))]));
}
