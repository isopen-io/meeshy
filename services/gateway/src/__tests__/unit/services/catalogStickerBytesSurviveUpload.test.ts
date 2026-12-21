/**
 * #23026 — la preuve par empreinte n'a de sens que si les octets d'un élément
 * de pack, renvoyés TELS QUELS par un client, ressortent IDENTIQUES du
 * dépouillement des métadonnées que l'envoi applique (`stripExifFromImageBuffer`).
 * Sinon l'empreinte de la pièce gardée ne serait jamais celle de l'élément, et
 * la voie serait morte pour tous les clients. On le mesure sur la sortie RÉELLE
 * de la normalisation des stickers (`normalizeStickerImage`).
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { createHash } from 'crypto';
import sharp from 'sharp';
import { normalizeStickerImage } from '../../../services/stickers/stickerImage';
import { stripExifFromImageBuffer } from '../../../services/attachments/ExifStrip';

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

const source = (format: 'png' | 'webp'): Promise<Buffer> => {
  const image = sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 200, g: 40, b: 90, alpha: 0.6 } } });
  return (format === 'png' ? image.png() : image.webp()).withMetadata({ exif: { IFD0: { Copyright: 'tiers' } } }).toBuffer();
};

describe('les octets gardés d’un élément de pack survivent au dépouillement de l’envoi (#23026)', () => {
  it.each(['png', 'webp'] as const)('%s : même empreinte avant et après le dépouillement', async (format) => {
    const outcome = await normalizeStickerImage(await source(format));
    if (!outcome.ok) throw new Error(`normalisation refusée : ${outcome.reason}`);
    const { bytes, mimeType } = outcome.image;

    const stripped = await stripExifFromImageBuffer(bytes, mimeType);

    expect(sha256(stripped)).toBe(sha256(bytes));
  });
});
