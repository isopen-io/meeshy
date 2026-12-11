/**
 * #23143 — LE MAGASIN ADRESSÉ DES ACTIFS PUBLIÉS DES PACKS DE TIERS, sur le disque.
 *
 * - un actif se garde sous son adresse `<sha16>.webp|lottie`, une fois pour toutes : rien ne le réécrit,
 *   les mêmes octets s'y retrouvent, d'autres octets à la même adresse sont une COLLISION, refusée ;
 * - l'écriture est atomique : un fichier à son adresse est entier, ou absent ;
 * - `/pack-assets` le sert par son adresse, relu contre son empreinte, et une revalidation ne lit rien.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { STICKER_PACK_ASSET_FOLDER, StickerPackAssets, diskStickerPackAssetStore } from '../../../../services/packs/stickerPackAssets';
import { memoryPrisma } from '../../routes/sticker-packs.harness';
import { sha256Hex } from './sticker-pack-publication.fakes';

const assetOf = (bytes: Buffer, format: 'webp' | 'lottie' = 'webp') => {
  const sha256 = sha256Hex(bytes);
  return { file: `${sha256.slice(0, 16)}.${format}`, bytes, sha256 };
};

const withUploads = async (run: (root: string) => Promise<void>): Promise<void> => {
  const root = mkdtempSync(join(tmpdir(), 'sticker-pack-assets-'));
  try {
    await run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

describe('diskStickerPackAssetStore — un actif, une adresse, une fois pour toutes', () => {
  it('garde l’actif sous son adresse, et le retrouve', () =>
    withUploads(async (root) => {
      const store = diskStickerPackAssetStore(root);
      const asset = assetOf(Buffer.from('RIFF un webp'));
      expect(await store.has(asset.file)).toBe(false);
      expect(await store.keep(asset)).toBe('kept');
      expect(readFileSync(join(root, STICKER_PACK_ASSET_FOLDER, asset.file)).equals(asset.bytes)).toBe(true);
      expect(await store.has(asset.file)).toBe(true);
      expect((await store.read(asset.file))?.equals(asset.bytes)).toBe(true);
      expect(readdirSync(join(root, STICKER_PACK_ASSET_FOLDER))).toEqual([asset.file]);
    }));

  it('les mêmes octets s’y retrouvent ; une adresse qui garde déjà d’autres octets est une collision, et rien n’est réécrit', () =>
    withUploads(async (root) => {
      const store = diskStickerPackAssetStore(root);
      const asset = assetOf(Buffer.from('RIFF un webp'));
      await store.keep(asset);
      expect(await store.keep(asset)).toBe('kept');
      const other = assetOf(Buffer.from('RIFF un autre webp'));
      writeFileSync(join(root, STICKER_PACK_ASSET_FOLDER, other.file), 'autre chose');
      expect(await store.keep(other)).toBe('collision');
      expect(readFileSync(join(root, STICKER_PACK_ASSET_FOLDER, other.file), 'utf8')).toBe('autre chose');
      expect((await store.read(asset.file))?.equals(asset.bytes)).toBe(true);
      expect(readdirSync(join(root, STICKER_PACK_ASSET_FOLDER)).sort()).toEqual([asset.file, other.file].sort());
    }));

  it('ne garde des octets que sous LEUR adresse : d’autres octets sous l’adresse d’un actif sont refusés, rien n’est écrit', () =>
    withUploads(async (root) => {
      const store = diskStickerPackAssetStore(root);
      const asset = assetOf(Buffer.from('RIFF un webp'));
      const impostor = { file: asset.file, bytes: Buffer.from('autre chose'), sha256: sha256Hex(Buffer.from('autre chose')) };
      await expect(store.keep(impostor)).rejects.toThrow('Not the address of these bytes');
      await expect(store.keep({ ...asset, sha256: sha256Hex(Buffer.from('autre chose')) })).rejects.toThrow('Not the address of these bytes');
      expect(await store.has(asset.file)).toBe(false);
    }));

  it('ne connaît que les adresses d’un actif : tout autre nom n’est ni gardé, ni lu', () =>
    withUploads(async (root) => {
      const store = diskStickerPackAssetStore(root);
      writeFileSync(join(root, 'secret.txt'), 'du volume');
      for (const name of ['../secret.txt', 'secret.txt', `${'a'.repeat(16)}.png`, `${'A'.repeat(16)}.webp`, `.${'a'.repeat(16)}.webp`]) {
        expect(await store.has(name)).toBe(false);
        expect(await store.read(name)).toBeNull();
      }
      await expect(store.keep({ file: '../secret.txt', bytes: Buffer.from('x'), sha256: sha256Hex(Buffer.from('x')) })).rejects.toThrow();
    }));
});

describe('StickerPackAssets — /pack-assets sert les actifs publiés par leur adresse', () => {
  it('sert l’actif gardé, et le revalide sans lire aucun octet', () =>
    withUploads(async (root) => {
      const store = diskStickerPackAssetStore(root);
      const webp = assetOf(Buffer.from('RIFF un webp'));
      const film = assetOf(Buffer.from('PK un film'), 'lottie');
      await store.keep(webp);
      await store.keep(film);
      const reads: string[] = [];
      const assets = new StickerPackAssets({ prisma: memoryPrisma().prisma, files: { read: async (path) => (reads.push(path), null) }, store });
      expect(await assets.approvedFile(webp.file)).toEqual({ bytes: webp.bytes, contentType: 'image/webp' });
      expect(await assets.approvedFile(film.file)).toEqual({ bytes: film.bytes, contentType: 'application/zip' });
      expect(await assets.isApproved(webp.file)).toBe(true);
      expect(await assets.isApproved(`${'0'.repeat(16)}.webp`)).toBe(false);
      expect(reads).toEqual([]);
    }));

  it('ne sert jamais un actif altéré sur le volume', () =>
    withUploads(async (root) => {
      const store = diskStickerPackAssetStore(root);
      const webp = assetOf(Buffer.from('RIFF un webp'));
      await store.keep(webp);
      writeFileSync(join(root, STICKER_PACK_ASSET_FOLDER, webp.file), 'altéré');
      const assets = new StickerPackAssets({ prisma: memoryPrisma().prisma, files: { read: async () => null }, store });
      expect(await assets.approvedFile(webp.file)).toBeNull();
    }));
});
