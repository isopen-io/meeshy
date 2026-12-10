/**
 * Des animations de N images d'un pixel, écrites octet par octet (#23144) : en faire encoder 40 000 coûterait
 * plus que le témoin qui les compte. Leurs images alternent deux couleurs, sans quoi un encodeur les fusionne.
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

type RiffChunk = { readonly fourcc: string; readonly bytes: Buffer };

const riffChunks = (webp: Buffer, from = 12): readonly RiffChunk[] => {
  if (from + 8 > webp.length) return [];
  const size = webp.readUInt32LE(from + 4);
  const end = from + 8 + size + (size % 2);
  return [{ fourcc: webp.toString('ascii', from, from + 4), bytes: webp.subarray(from, end) }, ...riffChunks(webp, end)];
};

/** Un WebP animé : l'en-tête et les deux images qu'encode sharp, puis leurs blocs `ANMF` répétés jusqu'à `frames`. */
export async function webpOfFrames(frames: number): Promise<Buffer> {
  const seed = await sharp(gifOfFrames(2), { animated: true }).webp({ lossless: true, effort: 0 }).toBuffer();
  const chunks = riffChunks(seed);
  const head = chunks.filter((chunk) => chunk.fourcc === 'VP8X' || chunk.fourcc === 'ANIM').map((chunk) => chunk.bytes);
  const images = chunks.filter((chunk) => chunk.fourcc === 'ANMF').map((chunk) => chunk.bytes);
  const payload = Buffer.concat([Buffer.from('WEBP'), ...head, ...Array.from({ length: frames }, (_, i) => images[i % images.length] as Buffer)]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(payload.length, 4);
  return Buffer.concat([riff, payload]);
}
