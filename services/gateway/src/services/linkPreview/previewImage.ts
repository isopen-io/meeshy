import sharp from 'sharp';

export type PreviewImage = { readonly data: string; readonly width: number; readonly height: number };

export const MAX_IMAGE_SIDE = 1200;
export const MAX_IMAGE_INPUT_PIXELS = 16_000_000;
export const MAX_ENCODED_IMAGE_BYTES = 256 * 1024;

const JPEG_QUALITIES = [74, 55, 38] as const;
const TRANSCODE_TIMEOUT_SECONDS = 5;
/** Un JPEG progressif courant en compte une dizaine. */
export const MAX_JPEG_SCANS = 64;

const startsWith = (bytes: Buffer, signature: readonly number[]): boolean => signature.every((byte, index) => bytes[index] === byte);

/**
 * Le format se lit sur les OCTETS, avant tout décodeur : le type annoncé vient du
 * site, et `sharp` reconnaîtrait seul un SVG, qui est un document et non une image.
 */
export const isRasterImage = (bytes: Buffer): boolean =>
  startsWith(bytes, [0xff, 0xd8, 0xff]) ||
  startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ||
  startsWith(bytes, [0x47, 0x49, 0x46, 0x38]) ||
  (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && bytes.toString('latin1', 8, 12) === 'WEBP');

/**
 * Un JPEG progressif peut porter des MILLIERS de passes presque vides : libjpeg
 * les lit toutes d'un bloc, sans consulter le délai de `sharp` — 176 Ko tenaient
 * un cœur 14,6 s (audit du 2026-12-23). Chaque passe s'ouvre par `FF DA`, que des
 * données compressées n'écrivent jamais (`FF` y est suivi de `00` ou d'un RST) :
 * le compte se lit sur les octets, avant tout décodage.
 */
export function hasTooManyScans(bytes: Buffer): boolean {
  if (!startsWith(bytes, [0xff, 0xd8, 0xff])) return false;
  const marker = Buffer.from([0xff, 0xda]);
  let count = 0;
  for (let at = bytes.indexOf(marker); at !== -1; at = bytes.indexOf(marker, at + 2)) {
    count += 1;
    if (count > MAX_JPEG_SCANS) return true;
  }
  return false;
}

/** Ré-encodage complet : ni métadonnée, ni octet d'origine ne traverse. `null` si l'image ne se lit pas. */
export async function encodePreviewImage(bytes: Buffer, signal: AbortSignal): Promise<PreviewImage | null> {
  if (!isRasterImage(bytes) || hasTooManyScans(bytes)) return null;
  try {
    const pixels = await sharp(bytes, { limitInputPixels: MAX_IMAGE_INPUT_PIXELS, pages: 1, sequentialRead: true })
      .autoOrient()
      .resize(MAX_IMAGE_SIDE, MAX_IMAGE_SIDE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .timeout({ seconds: TRANSCODE_TIMEOUT_SECONDS })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const { width, height, channels } = pixels.info;
    for (const quality of JPEG_QUALITIES) {
      signal.throwIfAborted();
      const jpeg = await sharp(pixels.data, { raw: { width, height, channels } }).jpeg({ quality }).toBuffer();
      if (jpeg.length <= MAX_ENCODED_IMAGE_BYTES) return { data: jpeg.toString('base64'), width, height };
    }
    return null;
  } catch {
    return null;
  }
}
