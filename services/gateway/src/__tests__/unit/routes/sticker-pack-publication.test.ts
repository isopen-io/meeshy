/**
 * #23143 — LES PACKS DE TIERS PUBLIENT DES VERSIONS IMMUABLES : approuver une proposition publie la
 * version N+1 de son slug.
 *
 * - chaque fichier gardé de la proposition repasse par le portail des actifs (`admitStickerAsset`) : un
 *   fichier qu'il refuse arrête la publication, avec sa raison ; ceux qu'il admet entrent dans le magasin
 *   adressé, servis par `GET /api/v1/pack-assets/<sha16>.<ext>` ;
 * - le manifeste, jugé par `readStickerPackRevision`, est gardé à l'octet et servi par
 *   `GET /sticker-packs/:slug/revisions/:rev` ; une version publiée n'est jamais réécrite ;
 * - un slug que Meeshy tient (registre officiel, intégré, nom de référence) ne se publie jamais.
 *
 * Le parcours est celui de la production : la VRAIE proposition multipart, la VRAIE modération, le VRAI
 * portail des actifs sur de VRAIES images, le VRAI module `/pack-assets`. Seule la porte de la proposition
 * est un passe-plat, pour garder telles quelles les octets qu'un témoin veut faire refuser au portail.
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { tmpdir } from 'node:os';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { readStickerPackRevision, stickerAssetFile, type StickerPackRevision } from '@meeshy/shared/types/sticker-pack-revision';
import { judgeStickerWebp } from '@meeshy/shared/utils/sticker-webp-format';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { stickerPacksRoutes } from '../../../routes/sticker-packs';
import { packAssetsRoutes } from '../../../routes/pack-assets';
import { NEUTRAL_PUBLISHER } from '../../../services/packs/PackPublishers';
import { EMPTY_PACK_INDEX, buildPackIndex, type PackIndex } from '../../../services/packs/PackIndex';
import { StickerPackAssets, type StickerPackAssetStore } from '../../../services/packs/stickerPackAssets';
import { StickerPacks } from '../../../services/stickers/StickerPacks';
import { admitStickerAsset } from '../../../services/stickers/stickerAssetGate';
import {
  communityStickerPackRevisions,
  layeredStickerPackRevisions,
  officialStickerPackRevisions,
  readStickerPackRevisionFile,
} from '../../../services/stickers/StickerPackRevisions';
import type { StickerFileStore } from '../../../services/stickers/StickerLibrary';
import type { StickerImageOutcome } from '../../../services/stickers/stickerImage';
import { memoryPrisma } from './sticker-packs.harness';
import { memoryAssetStore, pngOf, revisionTable, sha256Hex, type RevisionRow } from '../services/packs/sticker-pack-publication.fakes';
import { shelve, stickerManifestBytes, stickerRegistryEntry, type MemoryStore } from '../services/packs/sticker-pack-revisions.fixtures';

const ALICE = '68b0000000000000000000a1';
const BOB = '68b0000000000000000000b2';
const MODO = '68b0000000000000000000c3';
/** La proposition qui a publié une version plus ancienne du slug, et dont la ligne n'est plus. */
const EARLIER_PROPOSAL = '68b0000000000000000000e1';
const publishedEarlier = (rows: readonly RevisionRow[]): readonly RevisionRow[] => rows.map((row) => ({ ...row, packId: EARLIER_PROPOSAL }));

/** La porte de la proposition, en passe-plat : les octets gardés sont ceux envoyés. */
const passThrough = async (bytes: Buffer): Promise<StickerImageOutcome> => ({
  ok: true,
  image: { bytes, mimeType: 'image/png', width: 64, height: 64, animated: false },
});

const ZONE = {
  slot: 'prenom',
  label: 'Prénom',
  box: { x: 40, y: 400, width: 432, height: 90 },
  defaultText: 'Léa',
  maxLength: 14,
  maxLines: 1,
  minFontSize: 14,
  maxFontSize: 64,
  color: '#ffffff',
  weight: 'black',
  align: 'center',
};

type Images = Readonly<Record<string, Buffer>>;

const imagesOf = async (): Promise<Images> => ({ 'bonjour.png': await pngOf(230, 30, 30), 'dodo.png': await pngOf(30, 200, 60), 'bravo.png': await pngOf(40, 40, 220) });

const manifest = (over: Record<string, unknown> = {}) => ({
  slug: 'chats-de-paris',
  name: 'Chats de Paris',
  description: 'Des chats qui flânent sur les quais.',
  author: 'Studio Minou',
  items: [
    { key: 'bonjour', title: 'Bonjour', emoji: '👋', kind: 'static', asset: 'bonjour.png' },
    { key: 'dodo', title: 'Dodo', emoji: '😴', kind: 'static', asset: 'dodo.png' },
    { key: 'bravo', title: 'Bravo', emoji: '🎉', kind: 'instant', asset: 'bravo.png', zones: [ZONE] },
  ],
  ...over,
});

function multipartOf(body: unknown, assets: Images) {
  const boundary = '----meeshy-pack';
  const parts = [
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="manifest"\r\n\r\n${JSON.stringify(body)}\r\n`),
    ...Object.entries(assets).flatMap(([name, bytes]) => [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      bytes,
      Buffer.from('\r\n'),
    ]),
    Buffer.from(`--${boundary}--\r\n`),
  ];
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

/** Un registre officiel qui tient le slug `coucou`. */
function officialCoucou(): { readonly index: PackIndex; readonly store: MemoryStore } {
  const store: MemoryStore = new Map();
  const coucou = shelve(store, stickerManifestBytes({ pack: 'coucou', rev: 1 }));
  const index = buildPackIndex({
    registries: [[stickerRegistryEntry('coucou', 1, coucou)]],
    retained: [],
    stickerManifest: (ref) => readStickerPackRevisionFile(store.get(ref.src) ?? null, ref),
  });
  return { index, store };
}

type WorldOptions = { readonly history?: readonly RevisionRow[]; readonly store?: StickerPackAssetStore & { readonly kept: Map<string, Buffer> }; readonly official?: { readonly index: PackIndex; readonly store: MemoryStore } };

async function world(options: WorldOptions = {}) {
  const db = memoryPrisma();
  const table = revisionTable(options.history);
  const prisma = { ...db.prisma, stickerPackRevision: table.stickerPackRevision } as unknown as PrismaClient;
  const stored = new Map<string, Buffer>();
  const files: StickerFileStore = { write: async (path, bytes) => void stored.set(path, bytes), remove: async (path) => void stored.delete(path) };
  const reader = { read: async (path: string) => stored.get(path) ?? null };
  const assets = options.store ?? memoryAssetStore();
  const registry = { current: options.official?.index ?? EMPTY_PACK_INDEX };
  const manifests = options.official?.store ?? new Map<string, Buffer>();
  let who = { userId: ALICE, role: 'USER' };

  const packs = new StickerPacks({ prisma, files, normalize: passThrough, publication: { files: reader, store: assets, official: () => registry.current } });
  const revisions = layeredStickerPackRevisions({
    shelf: registry.current,
    official: officialStickerPackRevisions({ shelf: registry.current, read: async (ref) => manifests.get(ref.src) ?? null }),
    community: communityStickerPackRevisions({ prisma }),
  });

  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(multipart);
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = {
      type: 'user', isAuthenticated: true, isAnonymous: false, userId: who.userId, registeredUser: { id: who.userId, role: who.role },
    };
  });
  await app.register(stickerPacksRoutes, { packs, index: registry.current, revisions });
  await app.ready();

  const assetsApp: FastifyInstance = Fastify({ logger: false });
  await assetsApp.register(rateLimit, { global: true, max: 1000, timeWindow: '1 minute' });
  await assetsApp.register(packAssetsRoutes, {
    prefix: '/api/v1/pack-assets',
    index: EMPTY_PACK_INDEX,
    assetsDir: tmpdir(),
    community: { approvedContract: async () => null },
    lens: { approvedFile: async () => null },
    stickers: new StickerPackAssets({ prisma, files: reader, store: assets }),
  });
  await assetsApp.ready();

  const as = (userId: string, role = 'USER') => void (who = { userId, role });
  const submit = async (body: unknown, images: Images) => {
    as(ALICE);
    return app.inject({ method: 'POST', url: '/submissions', ...multipartOf(body, images) });
  };
  const review = async (slug: string, decision: 'approve' | 'reject' = 'approve') => {
    as(MODO, 'MODERATOR');
    return app.inject({ method: 'POST', url: `/${slug}/review`, payload: { decision } });
  };
  const revision = (slug: string, rev: number) => app.inject({ method: 'GET', url: `/${slug}/revisions/${rev}` });
  const close = async () => {
    await app.close();
    await assetsApp.close();
  };
  return { app, assetsApp, db, table, stored, assets, registry, as, submit, review, revision, close };
}

const manifestOf = (body: string): StickerPackRevision => {
  const reading = readStickerPackRevision(JSON.parse(body) as unknown);
  if (!reading.ok) throw new Error(`manifeste refusé : ${JSON.stringify(reading.problems)}`);
  return reading.revision;
};

describe('approuver une proposition publie la version N+1 de son slug (#23143)', () => {
  it('la première approbation publie la version 1 : un manifeste que le juge admet, chaque actif passé au portail et servi par son adresse', async () => {
    const w = await world();
    try {
      expect((await w.submit(manifest(), await imagesOf())).statusCode).toBe(201);
      const approved = await w.review('chats-de-paris');
      expect(approved.statusCode).toBe(200);
      expect(approved.json().data.status).toBe('approved');

      const served = await w.revision('chats-de-paris', 1);
      expect(served.statusCode).toBe(200);
      expect(served.headers.etag).toBe(`"${sha256Hex(served.rawPayload)}"`);
      expect(served.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      const published = manifestOf(served.body);
      expect(published).toMatchObject({ pack: 'chats-de-paris', rev: 1, publisher: NEUTRAL_PUBLISHER, names: { fr: { name: 'Chats de Paris', description: 'Des chats qui flânent sur les quais.' } } });
      expect(published.items.map((item) => [item.key, item.titles, item.alt])).toEqual([
        ['bonjour', { fr: 'Bonjour' }, '👋'],
        ['dodo', { fr: 'Dodo' }, '😴'],
        ['bravo', { fr: 'Bravo' }, '🎉'],
      ]);
      expect(published.items.map((item) => item.zones)).toEqual([[], [], [ZONE]]);

      for (const item of published.items) {
        expect(item.variants).toEqual([{ lang: '*', format: 'webp', sha256: expect.any(String), bytes: expect.any(Number) }]);
        const variant = item.variants[0];
        const asset = await w.assetsApp.inject({ method: 'GET', url: `/api/v1/pack-assets/${stickerAssetFile(variant)}` });
        expect(asset.statusCode).toBe(200);
        expect(asset.headers['content-type']).toBe('image/webp');
        expect(sha256Hex(asset.rawPayload)).toBe(variant.sha256);
        expect(asset.rawPayload.length).toBe(variant.bytes);
        expect(judgeStickerWebp(asset.rawPayload).ok).toBe(true);
      }
      expect(w.table.rows.map((row) => [row.slug, row.rev, row.submitterId])).toEqual([['chats-de-paris', 1, ALICE]]);
    } finally {
      await w.close();
    }
  });

  it('le slug a déjà une version publiée : l’approbation suivante publie la version 2 sans toucher la version 1, qui reste servie à l’octet', async () => {
    const images = await imagesOf();
    const first = await world();
    const assets = first.assets;
    await first.submit(manifest(), images);
    await first.review('chats-de-paris');
    const v1 = await first.revision('chats-de-paris', 1);
    const history = publishedEarlier(first.table.rows);
    await first.close();

    const next = await world({ history, store: assets });
    try {
      const changed = { ...images, 'dodo.png': await pngOf(250, 210, 20), 'merci.png': await pngOf(120, 20, 160) };
      const items = [...manifest().items, { key: 'merci', title: 'Merci', emoji: '🙏', kind: 'static', asset: 'merci.png' }];
      expect((await next.submit(manifest({ items }), changed)).statusCode).toBe(201);
      expect((await next.review('chats-de-paris')).statusCode).toBe(200);

      const again = await next.revision('chats-de-paris', 1);
      expect(again.statusCode).toBe(200);
      expect(again.rawPayload.equals(v1.rawPayload)).toBe(true);
      expect(again.headers.etag).toBe(v1.headers.etag);
      expect(next.table.rows[0]).toEqual(history[0]);

      const v2 = manifestOf((await next.revision('chats-de-paris', 2)).body);
      const before = manifestOf(v1.body);
      const shaOf = (revision: StickerPackRevision, key: string) => revision.items.find((item) => item.key === key)?.variants[0]?.sha256;
      expect(v2.rev).toBe(2);
      expect(v2.items.map((item) => item.key)).toEqual(['bonjour', 'dodo', 'bravo', 'merci']);
      expect(shaOf(v2, 'bonjour')).toBe(shaOf(before, 'bonjour'));
      expect(shaOf(v2, 'dodo')).not.toBe(shaOf(before, 'dodo'));

      for (const variant of [...before.items, ...v2.items].flatMap((item) => item.variants)) {
        const asset = await next.assetsApp.inject({ method: 'GET', url: `/api/v1/pack-assets/${stickerAssetFile(variant)}` });
        expect([asset.statusCode, sha256Hex(asset.rawPayload)]).toEqual([200, variant.sha256]);
      }
      expect(next.table.rows.map((row) => row.rev)).toEqual([1, 2]);
    } finally {
      await next.close();
    }
  });

  it('une description écrite sur plusieurs lignes se publie sur une seule : un manifeste ne porte aucun caractère de contrôle', async () => {
    const w = await world();
    try {
      const written = manifest({ description: 'Des chats\nqui flânent\r\n\n sur les quais.' });
      expect((await w.submit(written, await imagesOf())).statusCode).toBe(201);
      expect((await w.review('chats-de-paris')).statusCode).toBe(200);
      const published = manifestOf((await w.revision('chats-de-paris', 1)).body);
      expect(published.names.fr?.description).toBe('Des chats qui flânent sur les quais.');
    } finally {
      await w.close();
    }
  });

  it('une proposition publie une version, une seule, même approuvée deux fois à la fois', async () => {
    const w = await world();
    try {
      await w.submit(manifest(), await imagesOf());
      w.as(MODO, 'MODERATOR');
      const [a, b] = await Promise.all([
        w.app.inject({ method: 'POST', url: '/chats-de-paris/review', payload: { decision: 'approve' } }),
        w.app.inject({ method: 'POST', url: '/chats-de-paris/review', payload: { decision: 'approve' } }),
      ]);
      expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
      expect(w.table.rows.map((row) => row.rev)).toEqual([1]);
    } finally {
      await w.close();
    }
  });

  /** Retient la première décision après sa lecture de la proposition : l'autre aboutit entre les deux. */
  const holdFirstDecision = (w: Awaited<ReturnType<typeof world>>) => {
    const packs = w.db.prisma.stickerPack;
    const read = packs.findUnique.bind(packs) as unknown as (args: unknown) => Promise<unknown>;
    const gate = { read: () => undefined as void, release: () => undefined as void };
    const hasRead = new Promise<void>((resolve) => void (gate.read = resolve));
    const released = new Promise<void>((resolve) => void (gate.release = resolve));
    jest.spyOn(packs, 'findUnique').mockImplementationOnce((async (args: unknown) => {
      const row = await read(args);
      gate.read();
      await released;
      return row;
    }) as never);
    return { hasRead, release: () => gate.release() };
  };

  it.each([
    ['un refus lu avant une approbation ne la défait pas', 'reject', 'approve', [404, 200]],
    ['une approbation lue avant un refus publie, et le pack est approuvé', 'approve', 'reject', [200, 200]],
  ] as const)('deux décisions contraires à la fois : %s', async (_name, held, between, statuses) => {
    const w = await world();
    try {
      await w.submit(manifest(), await imagesOf());
      const hold = holdFirstDecision(w);
      const first = w.review('chats-de-paris', held);
      await hold.hasRead;
      const second = await w.review('chats-de-paris', between);
      hold.release();

      expect([(await first).statusCode, second.statusCode]).toEqual(statuses);
      expect(w.table.rows.map((row) => row.rev)).toEqual([1]);
      expect(w.db.packs.map((pack) => pack.status)).toEqual(['approved']);
    } finally {
      await w.close();
    }
  });

  it('refuser une proposition ne publie rien', async () => {
    const w = await world();
    try {
      await w.submit(manifest(), await imagesOf());
      expect((await w.review('chats-de-paris', 'reject')).statusCode).toBe(200);
      expect(w.table.rows).toEqual([]);
      expect(w.assets.kept.size).toBe(0);
      expect((await w.revision('chats-de-paris', 1)).statusCode).toBe(404);
    } finally {
      await w.close();
    }
  });

  it('le slug d’un autre éditeur ne se reprend pas : ni à la proposition, ni à l’approbation', async () => {
    const first = await world();
    await first.submit(manifest(), await imagesOf());
    await first.review('chats-de-paris');
    const history = publishedEarlier(first.table.rows);
    const assets = first.assets;
    await first.close();

    const next = await world({ history, store: assets });
    try {
      next.as(BOB);
      const proposed = await next.app.inject({ method: 'POST', url: '/submissions', ...multipartOf(manifest(), await imagesOf()) });
      expect([proposed.statusCode, proposed.json().code]).toEqual([409, 'STICKER_PACK_SLUG_TAKEN']);

      await next.submit(manifest(), await imagesOf());
      const pending = next.db.packs.find((row) => row.slug === 'chats-de-paris');
      if (pending === undefined) throw new Error('proposition absente');
      pending.submitterId = BOB;
      const refused = await next.review('chats-de-paris');
      expect([refused.statusCode, refused.json().code, refused.json().reason]).toEqual([422, 'STICKER_PACK_PUBLICATION_REFUSED', 'slug-owned']);
      expect(next.table.rows.map((row) => row.rev)).toEqual([1]);
    } finally {
      await next.close();
    }
  });
});

describe('un slug que Meeshy tient ne se publie jamais (#23143)', () => {
  it('une proposition sous un slug du registre officiel est refusée à son dépôt', async () => {
    const w = await world({ official: officialCoucou() });
    try {
      const refused = await w.submit(manifest({ slug: 'coucou' }), await imagesOf());
      expect(refused.statusCode).toBe(422);
      expect(refused.json()).toMatchObject({ code: 'STICKER_PACK_INVALID', problems: [{ path: 'slug', code: 'reserved-slug' }] });
    } finally {
      await w.close();
    }
  });

  it('une proposition dont le registre officiel a pris le slug depuis son dépôt reste en attente, sans version', async () => {
    const w = await world();
    try {
      expect((await w.submit(manifest({ slug: 'coucou' }), await imagesOf())).statusCode).toBe(201);
      w.registry.current = officialCoucou().index;
      const refused = await w.review('coucou');
      expect([refused.statusCode, refused.json().code, refused.json().reason]).toEqual([422, 'STICKER_PACK_PUBLICATION_REFUSED', 'reserved-slug']);
      expect(w.table.rows).toEqual([]);
      expect(w.assets.kept.size).toBe(0);
      expect(w.db.packs.find((row) => row.slug === 'coucou')?.status).toBe('pending');
    } finally {
      await w.close();
    }
  });

  it.each(['meo', 'klipy', 'emoji'])('une proposition d’avant la réserve, sous « %s », n’est pas publiée', async (slug) => {
    const w = await world();
    try {
      await w.submit(manifest({ slug: 'chats-de-paris' }), await imagesOf());
      const pending = w.db.packs.find((row) => row.slug === 'chats-de-paris');
      if (pending === undefined) throw new Error('proposition absente');
      pending.slug = slug;
      const refused = await w.review(slug);
      expect([refused.statusCode, refused.json().reason]).toEqual([422, 'reserved-slug']);
      expect(w.table.rows).toEqual([]);
    } finally {
      await w.close();
    }
  });
});

describe('un fichier que le portail refuse arrête la publication, et le refus dit pourquoi (#23143)', () => {
  it('un fichier hors format : la raison du portail, la clé du sticker, aucune version ; seul ce que le portail a admis avant lui reste au magasin', async () => {
    const w = await world();
    try {
      const images = { ...(await imagesOf()), 'dodo.png': Buffer.from('pas une image, du texte') };
      const before = await admitStickerAsset(images['bonjour.png']);
      if (!before.ok) throw new Error('le portail refuse l’image du témoin');
      expect((await w.submit(manifest(), images)).statusCode).toBe(201);
      const refused = await w.review('chats-de-paris');
      expect(refused.statusCode).toBe(422);
      expect(refused.json()).toMatchObject({
        success: false,
        code: 'STICKER_PACK_PUBLICATION_REFUSED',
        reason: 'asset-refused',
        key: 'dodo',
        refusals: [{ reason: 'unknown-format', path: '' }],
      });
      expect(w.table.rows).toEqual([]);
      expect([...w.assets.kept.keys()]).toEqual([stickerAssetFile(before.asset)]);
      expect(w.db.packs.find((row) => row.slug === 'chats-de-paris')?.status).toBe('pending');
    } finally {
      await w.close();
    }
  });

  it('une adresse du magasin qui garde déjà un autre actif : refusé, sous la clé de son sticker, et rien n’y est réécrit', async () => {
    const images = await imagesOf();
    const admitted = await admitStickerAsset(images['dodo.png']);
    if (!admitted.ok) throw new Error('le portail refuse l’image du témoin');
    const store = memoryAssetStore();
    const squatter = Buffer.from('un autre actif, à la même adresse');
    store.kept.set(stickerAssetFile(admitted.asset), squatter);
    const w = await world({ store });
    try {
      await w.submit(manifest(), images);
      const refused = await w.review('chats-de-paris');
      expect([refused.statusCode, refused.json().reason, refused.json().key]).toEqual([422, 'asset-collision', 'dodo']);
      expect(w.table.rows).toEqual([]);
      expect(store.kept.get(stickerAssetFile(admitted.asset))?.equals(squatter)).toBe(true);
      expect(w.db.packs.find((row) => row.slug === 'chats-de-paris')?.status).toBe('pending');
    } finally {
      await w.close();
    }
  });

  it('un texte que le manifeste refuse arrête la publication avant qu’un seul fichier soit converti', async () => {
    const w = await world();
    try {
      await w.submit(manifest(), await imagesOf());
      const pending = w.db.packs.find((row) => row.slug === 'chats-de-paris');
      if (pending === undefined) throw new Error('proposition absente');
      pending.name = 'Chats\u202ede Paris';
      const refused = await w.review('chats-de-paris');
      expect([refused.statusCode, refused.json().reason]).toEqual([422, 'manifest-invalid']);
      expect(refused.json().problems).toEqual([{ path: 'names.fr.name', code: 'invalid' }]);
      expect(w.assets.kept.size).toBe(0);
      expect(w.table.rows).toEqual([]);
    } finally {
      await w.close();
    }
  });

  it.each([
    ['disparu', (stored: Map<string, Buffer>, path: string) => void stored.delete(path)],
    ['altéré', (stored: Map<string, Buffer>, path: string) => void stored.set(path, Buffer.from('autre chose'))],
  ])('un fichier gardé %s : refusé, sous la clé de son sticker', async (_label, damage) => {
    const w = await world();
    try {
      await w.submit(manifest(), await imagesOf());
      const path = [...w.stored.keys()].find((key) => key.endsWith('/bonjour.png'));
      if (path === undefined) throw new Error('fichier absent');
      damage(w.stored, path);
      const refused = await w.review('chats-de-paris');
      expect([refused.statusCode, refused.json().reason, refused.json().key]).toEqual([422, 'asset-missing', 'bonjour']);
      expect(w.table.rows).toEqual([]);
    } finally {
      await w.close();
    }
  });
});
