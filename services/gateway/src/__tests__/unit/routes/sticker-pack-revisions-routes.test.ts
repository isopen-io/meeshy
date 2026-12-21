/**
 * LES VERSIONS DES PACKS DE STICKERS SERVIES (#23143, #23144).
 *
 * - `GET /sticker-packs/:slug/revisions/:rev` : le manifeste IMMUABLE d'une
 *   version, les octets du magasin à l'octet, public (rien de qui le demande
 *   n'est lu), `public, max-age=31536000, immutable`, ETag fort égal à leur
 *   empreinte, 304 sur `If-None-Match`, 404 sur toute autre version.
 * - `GET /sticker-packs/installed/revisions` : les paires (slug, rev) des
 *   packs installés par l'appelant, ETag fort, 304 tant qu'elles ne changent
 *   pas — ce qu'un client relit pour savoir quels manifestes télécharger.
 *
 * Le VRAI module de route, sur un VRAI `@fastify/rate-limit` global, avec le
 * vrai producteur des refus de schéma (`schemaValidationErrorResponse`).
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import type { PackAssetRef } from '@meeshy/shared/types/content-pack';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { stickerPacksRoutes, STICKER_PACK_REVISIONS_CACHE_CONTROL } from '../../../routes/sticker-packs';
import { buildPackIndex } from '../../../services/packs/PackIndex';
import { StickerPacks } from '../../../services/stickers/StickerPacks';
import { officialStickerPackRevisions, readStickerPackRevisionFile } from '../../../services/stickers/StickerPackRevisions';
import { schemaValidationErrorResponse } from '../../../utils/schema-validation-error';
import { memoryPrisma } from './sticker-packs.harness';
import { shelve, stickerManifestBytes, stickerRegistryEntry, type MemoryStore } from '../services/packs/sticker-pack-revisions.fixtures';

const ALICE = '68b0000000000000000000a1';
const AT = new Date('2026-12-10T09:00:00.000Z');

type Fixture = { readonly store: MemoryStore; readonly v1: PackAssetRef; readonly v2: PackAssetRef; readonly meteo: PackAssetRef; readonly bytes: { readonly v1: Buffer; readonly v2: Buffer } };

const fixture = (): Fixture => {
  const store: MemoryStore = new Map();
  const v1Bytes = stickerManifestBytes({ pack: 'coucou', rev: 1, name: 'Coucou d’avant' });
  const v2Bytes = stickerManifestBytes({ pack: 'coucou', rev: 2 });
  return {
    store,
    v1: shelve(store, v1Bytes),
    v2: shelve(store, v2Bytes),
    meteo: shelve(store, stickerManifestBytes({ pack: 'meteo', rev: 5 })),
    bytes: { v1: v1Bytes, v2: v2Bytes },
  };
};

async function buildApp(data: Fixture = fixture(), options: { readonly installsOfficial?: boolean } = {}) {
  const db = memoryPrisma();
  const reads: string[] = [];
  const index = buildPackIndex({
    registries: [[stickerRegistryEntry('coucou', 2, data.v2), stickerRegistryEntry('meteo', 5, data.meteo, { order: 1, installedByDefault: false })]],
    retained: [],
    stickerRetained: { 'coucou@1': data.v1 },
    stickerManifest: (manifest) => readStickerPackRevisionFile(data.store.get(manifest.src) ?? null, manifest),
  });
  const revisions = officialStickerPackRevisions({
    shelf: index,
    read: async (manifest) => {
      reads.push(manifest.src);
      return data.store.get(manifest.src) ?? null;
    },
  });
  const app = Fastify({ logger: false });
  await app.register(multipart);
  await app.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute' });
  app.setErrorHandler(async (error, _request, reply) => {
    const refusal = schemaValidationErrorResponse(error);
    if (!refusal) throw error;
    const { statusCode, ...body } = refusal;
    return reply.code(statusCode).send(body);
  });
  app.decorate('prisma', db.prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    const who = request.headers['x-user'];
    if (who === undefined) return reply.code(401).send({ success: false, error: 'Authentication required' });
    (request as unknown as Record<string, unknown>).authContext =
      who === 'invite'
        ? { type: 'anonymous', isAuthenticated: true, isAnonymous: true, userId: 'p1', participantId: 'p1' }
        : { type: 'user', isAuthenticated: true, isAnonymous: false, userId: who, registeredUser: { id: who, role: 'USER' } };
  });
  const files = { write: async () => undefined, remove: async () => undefined };
  await app.register(stickerPacksRoutes, { prefix: '/sticker-packs', packs: new StickerPacks({ prisma: db.prisma, files, now: () => AT, ...(options.installsOfficial === true ? { official: () => index } : {}) }), index, revisions });
  await app.ready();
  return { app, db, reads: () => [...reads] };
}

const etagOf = (sha256: string): string => `"${sha256}"`;

describe('GET /sticker-packs/:slug/revisions/:rev — le manifeste immuable d’une version', () => {
  it('sert le fichier du magasin octet pour octet, sans authentification, immuable un an, ETag fort égal à son empreinte', async () => {
    const data = fixture();
    const { app } = await buildApp(data);
    try {
      const res = await app.inject({ method: 'GET', url: '/sticker-packs/coucou/revisions/2' });
      expect(res.statusCode).toBe(200);
      expect(res.rawPayload.equals(data.bytes.v2)).toBe(true);
      expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(STICKER_PACK_REVISIONS_CACHE_CONTROL).toBe('public, max-age=31536000, immutable');
      expect(res.headers.etag).toBe(etagOf(data.v2.sha256));
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    } finally {
      await app.close();
    }
  });

  it('sert aussi une version QUITTÉE : un message qui la cite se relit toujours', async () => {
    const data = fixture();
    const { app } = await buildApp(data);
    try {
      const res = await app.inject({ method: 'GET', url: '/sticker-packs/coucou/revisions/1' });
      expect(res.statusCode).toBe(200);
      expect(res.rawPayload.equals(data.bytes.v1)).toBe(true);
      expect(res.headers.etag).toBe(etagOf(data.v1.sha256));
    } finally {
      await app.close();
    }
  });

  it('404 sur une version inconnue, d’un pack connu ou non — rien de mis en cache, rien lu au magasin', async () => {
    const { app, reads } = await buildApp();
    try {
      for (const url of ['/sticker-packs/coucou/revisions/3', '/sticker-packs/meteo/revisions/4', '/sticker-packs/inconnu/revisions/1', '/sticker-packs/coucou/revisions/2147483648']) {
        const res = await app.inject({ method: 'GET', url });
        expect({ url, status: res.statusCode, code: res.json().code }).toEqual({ url, status: 404, code: 'STICKER_PACK_REVISION_NOT_FOUND' });
        expect(res.headers['cache-control'] ?? '').not.toContain('immutable');
        expect(res.headers.etag).toBeUndefined();
      }
      expect(reads()).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('304 sans corps à une revalidation qui nomme l’empreinte, forte ou faible ; 200 pour toute autre', async () => {
    const data = fixture();
    const { app } = await buildApp(data);
    try {
      for (const tag of [etagOf(data.v2.sha256), `W/${etagOf(data.v2.sha256)}`, `"autre", ${etagOf(data.v2.sha256)}`]) {
        const res = await app.inject({ method: 'GET', url: '/sticker-packs/coucou/revisions/2', headers: { 'if-none-match': tag } });
        expect({ tag, status: res.statusCode, body: res.body }).toEqual({ tag, status: 304, body: '' });
        expect(res.headers.etag).toBe(etagOf(data.v2.sha256));
        expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      }
      const stale = await app.inject({ method: 'GET', url: '/sticker-packs/coucou/revisions/2', headers: { 'if-none-match': etagOf(data.v1.sha256) } });
      expect(stale.statusCode).toBe(200);
      expect(stale.rawPayload.equals(data.bytes.v2)).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('refuse un slug réservé (référence d’un sticker, segment d’adresse) sans jamais toucher au magasin', async () => {
    const { app, reads } = await buildApp();
    try {
      for (const slug of ['klipy', 'user', 'emoji', 'submissions', 'pending', 'mine', 'favorites', 'shop', 'installed']) {
        const res = await app.inject({ method: 'GET', url: `/sticker-packs/${slug}/revisions/1` });
        expect({ slug, status: res.statusCode }).toEqual({ slug, status: 404 });
      }
      expect(reads()).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('refuse une version qui n’est pas un entier canonique, et un slug hors de la forme d’un pack : 400', async () => {
    const { app, reads } = await buildApp();
    try {
      for (const url of ['/sticker-packs/coucou/revisions/0', '/sticker-packs/coucou/revisions/02', '/sticker-packs/coucou/revisions/-1', '/sticker-packs/coucou/revisions/1.0', '/sticker-packs/coucou/revisions/abc', '/sticker-packs/coucou/revisions/12345678901', '/sticker-packs/Coucou/revisions/1', '/sticker-packs/glory-frame.afrique/revisions/1']) {
        const res = await app.inject({ method: 'GET', url });
        expect({ url, status: res.statusCode }).toEqual({ url, status: 400 });
      }
      expect(reads()).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('un manifeste altéré sur le disque depuis le démarrage ne se sert pas : 404, jamais des octets que l’empreinte ne nomme pas', async () => {
    const data = fixture();
    const { app } = await buildApp(data);
    try {
      data.store.set(data.v2.src, Buffer.concat([data.bytes.v2.subarray(0, data.bytes.v2.length - 1), Buffer.from('!')]));
      const res = await app.inject({ method: 'GET', url: '/sticker-packs/coucou/revisions/2' });
      expect(res.statusCode).toBe(404);
      expect(res.headers.etag).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});

describe('GET /sticker-packs/installed/revisions — les paires (slug, rev) des packs installés', () => {
  it('rend la version courante de chaque pack installé, ETag fort, à revalider à chaque lecture', async () => {
    const { app } = await buildApp();
    try {
      const res = await app.inject({ method: 'GET', url: '/sticker-packs/installed/revisions', headers: { 'x-user': ALICE } });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ success: true, data: { revisions: [{ slug: 'coucou', rev: 2 }] } });
      expect(res.headers.etag).toMatch(/^"[0-9a-f]{64}"$/);
      expect(res.headers['cache-control']).toBe('private, no-cache');
    } finally {
      await app.close();
    }
  });

  it('304 tant que les paires ne changent pas ; un choix qui change les paires change l’empreinte', async () => {
    const { app, db } = await buildApp();
    try {
      const first = await app.inject({ method: 'GET', url: '/sticker-packs/installed/revisions', headers: { 'x-user': ALICE } });
      const etag = first.headers.etag as string;
      const again = await app.inject({ method: 'GET', url: '/sticker-packs/installed/revisions', headers: { 'x-user': ALICE, 'if-none-match': etag } });
      expect({ status: again.statusCode, body: again.body, etag: again.headers.etag }).toEqual({ status: 304, body: '', etag });

      db.choices.push({ id: 'c1', userId: ALICE, packSlug: 'meteo', installedAt: AT, updatedAt: AT }, { id: 'c2', userId: ALICE, packSlug: 'coucou', installedAt: null, updatedAt: AT });
      const changed = await app.inject({ method: 'GET', url: '/sticker-packs/installed/revisions', headers: { 'x-user': ALICE, 'if-none-match': etag } });
      expect(changed.statusCode).toBe(200);
      expect(changed.json().data).toEqual({ revisions: [{ slug: 'meteo', rev: 5 }] });
      expect(changed.headers.etag).not.toBe(etag);
    } finally {
      await app.close();
    }
  });

  it('PUT puis DELETE d’un pack officiel écrivent le choix : les paires le reflètent et leur empreinte change (#23246)', async () => {
    const { app } = await buildApp(fixture(), { installsOfficial: true });
    try {
      const pairs = () => app.inject({ method: 'GET', url: '/sticker-packs/installed/revisions', headers: { 'x-user': ALICE } });
      const before = await pairs();

      const installed = await app.inject({ method: 'PUT', url: '/sticker-packs/meteo/install', headers: { 'x-user': ALICE } });
      expect(installed.statusCode).toBe(200);
      expect(installed.json().data).toMatchObject({ slug: 'meteo', installed: true, builtin: false });
      const after = await pairs();
      expect(after.json().data).toEqual({ revisions: [{ slug: 'coucou', rev: 2 }, { slug: 'meteo', rev: 5 }] });
      expect(after.headers.etag).not.toBe(before.headers.etag);

      expect((await app.inject({ method: 'DELETE', url: '/sticker-packs/meteo/install', headers: { 'x-user': ALICE } })).statusCode).toBe(200);
      expect((await pairs()).json().data).toEqual({ revisions: [{ slug: 'coucou', rev: 2 }] });
    } finally {
      await app.close();
    }
  });

  it('est réservée aux comptes inscrits : 401 sans jeton, 403 pour l’invité d’un lien', async () => {
    const { app } = await buildApp();
    try {
      expect((await app.inject({ method: 'GET', url: '/sticker-packs/installed/revisions' })).statusCode).toBe(401);
      const guest = await app.inject({ method: 'GET', url: '/sticker-packs/installed/revisions', headers: { 'x-user': 'invite' } });
      expect({ status: guest.statusCode, code: guest.json().code }).toEqual({ status: 403, code: 'REGISTERED_USER_REQUIRED' });
    } finally {
      await app.close();
    }
  });
});
