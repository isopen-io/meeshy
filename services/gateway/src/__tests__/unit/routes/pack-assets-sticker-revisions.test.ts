/**
 * Les ACTIFS des packs de stickers officiels au magasin adressé par contenu
 * (#23143) : chaque variante qu'un manifeste servi nomme — `.lottie` pour ce
 * que Meeshy dessine, `.webp` pour une image — est un fichier
 * `GET /api/v1/pack-assets/<sha16>.<format>`, public, immuable un an, ETag fort
 * égal à son empreinte. Un `.lottie` est une archive : `application/zip`, comme
 * le film d'un pack de tiers (`STICKER_PACK_FILM_CONTENT_TYPE`).
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STICKER_PACK_FILM_CONTENT_TYPE } from '@meeshy/shared/types/sticker-pack-asset';
import { packAssetsRoutes, PACK_ASSETS_CACHE_CONTROL } from '../../../routes/pack-assets';
import { buildPackIndex } from '../../../services/packs/PackIndex';
import { readStickerPackRevisionFile } from '../../../services/stickers/StickerPackRevisions';
import { shelve, stickerManifestBytes, stickerRegistryEntry, variantFile, type MemoryStore } from '../services/packs/sticker-pack-revisions.fixtures';

const FILM = variantFile('coucou', 'lottie');
const IMAGE = variantFile('bravo-fr', 'webp');

async function withStore(run: (app: FastifyInstance, dir: string) => Promise<void>) {
  const store: MemoryStore = new Map();
  const manifest = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 2 }));
  const index = buildPackIndex({
    registries: [[stickerRegistryEntry('coucou', 2, manifest)]],
    retained: [],
    stickerManifest: (ref) => readStickerPackRevisionFile(store.get(ref.src) ?? null, ref),
  });
  const dir = mkdtempSync(join(tmpdir(), 'meeshy-sticker-assets-'));
  writeFileSync(join(dir, FILM), 'actif:coucou');
  writeFileSync(join(dir, IMAGE), 'actif:bravo-fr');
  writeFileSync(join(dir, variantFile('jamais-nomme', 'lottie')), 'actif:jamais-nomme');
  const app = Fastify({ logger: false });
  await app.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute' });
  await app.register(packAssetsRoutes, {
    prefix: '/api/v1/pack-assets',
    index,
    assetsDir: dir,
    community: { approvedContract: async () => null },
    lens: { approvedFile: async () => null },
    stickers: { approvedFile: async () => null, isApproved: async () => false },
  });
  await app.ready();
  try {
    await run(app, dir);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('GET /api/v1/pack-assets — les actifs d’un pack de stickers officiel', () => {
  it('sert le .lottie d’une variante comme une archive, immuable un an, ETag fort égal à son empreinte', async () => {
    await withStore(async (app) => {
      const res = await app.inject({ method: 'GET', url: `/api/v1/pack-assets/${FILM}` });
      expect(res.statusCode).toBe(200);
      expect(res.body).toBe('actif:coucou');
      expect(res.headers['content-type']).toBe(STICKER_PACK_FILM_CONTENT_TYPE);
      expect(STICKER_PACK_FILM_CONTENT_TYPE).toBe('application/zip');
      expect(res.headers['cache-control']).toBe(PACK_ASSETS_CACHE_CONTROL);
      expect(res.headers.etag).toBe(`"${FILM.slice(0, 16)}"`);
      expect(res.headers['x-content-type-options']).toBe('nosniff');

      const again = await app.inject({ method: 'GET', url: `/api/v1/pack-assets/${FILM}`, headers: { 'if-none-match': `"${FILM.slice(0, 16)}"` } });
      expect({ status: again.statusCode, body: again.body }).toEqual({ status: 304, body: '' });
    });
  });

  it('sert le .webp d’une variante comme une image', async () => {
    await withStore(async (app) => {
      const res = await app.inject({ method: 'GET', url: `/api/v1/pack-assets/${IMAGE}` });
      expect({ status: res.statusCode, type: res.headers['content-type'], body: res.body }).toEqual({ status: 200, type: 'image/webp', body: 'actif:bravo-fr' });
    });
  });

  it('404 pour un .lottie qu’aucun manifeste servi ne nomme, même posé sur le disque', async () => {
    await withStore(async (app) => {
      const res = await app.inject({ method: 'GET', url: `/api/v1/pack-assets/${variantFile('jamais-nomme', 'lottie')}` });
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toContain('actif');
    });
  });
});
