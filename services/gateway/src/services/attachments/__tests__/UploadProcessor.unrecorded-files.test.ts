/**
 * Un envoi multipart dont la ligne ne s'écrit pas ne laisse aucun fichier, en
 * clair comme chiffré (#26476). Le disque et `sharp` sont réels.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import sharp from 'sharp';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
}));

const USER_ID = '507f1f77bcf86cd799439011';
const UPLOAD_PATH = process.env.UPLOAD_PATH;
const DATABASE_DOWN = new Error('primary stepped down');

let uploadDir: string;

beforeEach(async () => {
  uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'multipart-unrecorded-'));
  process.env.UPLOAD_PATH = uploadDir;
});
afterEach(async () => {
  if (UPLOAD_PATH === undefined) delete process.env.UPLOAD_PATH;
  else process.env.UPLOAD_PATH = UPLOAD_PATH;
  await fs.rm(uploadDir, { recursive: true, force: true });
});

async function processorWith(row: { id: string } | null) {
  const { UploadProcessor } = await import('../UploadProcessor');
  const messageAttachment = { create: async () => { throw DATABASE_DOWN; }, findFirst: async () => row };
  return new UploadProcessor({ messageAttachment } as never, { mediaQueue: null });
}

async function photo() {
  const buffer = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: { r: 10, g: 120, b: 220 } } }).jpeg().toBuffer();
  return { buffer, filename: 'photo.jpg', mimeType: 'image/jpeg', size: buffer.length };
}

async function storedFiles(): Promise<string[]> {
  const entries = await fs.readdir(uploadDir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map(({ name }) => name);
}

describe('un envoi multipart dont la ligne ne s’écrit pas (#26476)', () => {
  it('en clair : ni l’original ni ses rendus ne restent', async () => {
    const processor = await processorWith(null);
    await expect(processor.uploadFile(await photo(), USER_ID)).rejects.toBe(DATABASE_DOWN);
    expect(await storedFiles()).toEqual([]);
  });

  it('chiffré par le serveur : ni le fichier ni sa vignette ne restent', async () => {
    const processor = await processorWith(null);
    await expect(processor.uploadEncryptedFile(await photo(), USER_ID, 'e2ee')).rejects.toBe(DATABASE_DOWN);
    expect(await storedFiles()).toEqual([]);
  });

  it('la ligne existe malgré l’erreur : tout reste', async () => {
    const processor = await processorWith({ id: 'ligne' });
    await expect(processor.uploadFile(await photo(), USER_ID)).rejects.toBe(DATABASE_DOWN);
    expect(await storedFiles()).not.toEqual([]);
  });
});
