/**
 * LE FILM D'UN STICKER DE PACK (#22860) — un créateur joint à sa proposition
 * le JSON du film d'un sticker animé. La route traverse le VRAI multipart, la
 * VRAIE loi du format, le VRAI empaqueteur et le VRAI sérialiseur : un schéma
 * de réponse qui oublierait `film` le supprimerait en silence.
 *
 * @jest-environment node
 */
import { createHash } from 'node:crypto';
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { tmpdir } from 'node:os';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { stickerPacksRoutes, STICKER_PACK_SUBMISSION_RATE } from '../../../routes/sticker-packs';
import { packAssetsRoutes, PACK_ASSETS_CACHE_CONTROL } from '../../../routes/pack-assets';
import { EMPTY_PACK_INDEX } from '../../../services/packs/PackIndex';
import { StickerPackAssets } from '../../../services/packs/stickerPackAssets';
import { StickerPacks } from '../../../services/stickers/StickerPacks';
import { stickerPackFilmsEnabled } from '../../../services/stickers/stickerFilmsFlag';
import type { StickerFileStore } from '../../../services/stickers/StickerLibrary';
import type { StickerImageOutcome } from '../../../services/stickers/stickerImage';
import { memoryPrisma } from './sticker-packs.harness';

const ALICE = '68b0000000000000000000a1';
const MODO = '68b0000000000000000000c3';

/** Un double de normalisation d'image : les octets qui commencent par « A » sont animés. */
const fakeNormalize = async (bytes: Buffer): Promise<StickerImageOutcome> => {
  const animated = bytes.subarray(0, 1).toString() === 'A';
  return { ok: true, image: { bytes, mimeType: animated ? 'image/webp' : 'image/png', width: 512, height: 512, animated } };
};

type AppOptions = {
  /** Le dépôt de films est fermé par défaut en production ; ces témoins l'ouvrent, sauf à dire le contraire. */
  readonly acceptsFilms?: boolean;
  readonly maxFilmsBytes?: number;
  readonly rateLimited?: boolean;
  readonly write?: (path: string, bytes: Buffer, stored: Map<string, Buffer>) => Promise<void>;
};

async function buildApp(options: AppOptions = {}) {
  const db = memoryPrisma();
  const stored = new Map<string, Buffer>();
  const write = options.write ?? (async (path: string, bytes: Buffer) => void stored.set(path, bytes));
  const files: StickerFileStore = { write: (p, b) => write(p, b, stored), remove: async (p) => void stored.delete(p) };
  let who = { userId: ALICE, role: 'USER' };
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(multipart);
  if (options.rateLimited === true) await app.register(rateLimit, { global: false });
  app.decorate('prisma', db.prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = {
      type: 'user',
      isAuthenticated: true,
      isAnonymous: false,
      userId: who.userId,
      registeredUser: { id: who.userId, role: who.role },
    };
  });
  const packs = new StickerPacks({
    prisma: db.prisma,
    files,
    normalize: fakeNormalize,
    acceptsFilms: () => options.acceptsFilms ?? true,
    ...(options.maxFilmsBytes === undefined ? {} : { maxFilmsBytes: options.maxFilmsBytes }),
  });
  await app.register(stickerPacksRoutes, { packs });
  await app.ready();
  return { app, ...db, stored, as: (userId: string, role = 'USER') => void (who = { userId, role }) };
}

/** Le magasin adressé, branché sur la même base et le même volume que la proposition. */
async function buildStore(db: Awaited<ReturnType<typeof buildApp>>) {
  const store: FastifyInstance = Fastify({ logger: false });
  await store.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute' });
  await store.register(packAssetsRoutes, {
    prefix: '/api/v1/pack-assets',
    index: EMPTY_PACK_INDEX,
    assetsDir: tmpdir(),
    community: { approvedContract: async () => null },
    lens: { approvedFile: async () => null },
    stickers: new StickerPackAssets({ prisma: db.prisma, files: { read: async (path) => db.stored.get(path) ?? null } }),
  });
  await store.ready();
  return store;
}

const fixed = (k: number | readonly number[]) => ({ a: 0, k });
const still = { ty: 'tr', a: fixed([0, 0]), p: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100), sk: fixed(0), sa: fixed(0) };
const disc = { ty: 'gr', it: [{ ty: 'el', p: fixed([120, 120]), s: fixed([80, 80]) }, { ty: 'fl', c: fixed([1, 0.4, 0.2, 1]), o: fixed(100), r: 1 }, still] };
const film = (over: Record<string, unknown> = {}) => ({
  v: '5.12.0',
  fr: 30,
  ip: 0,
  op: 90,
  w: 240,
  h: 240,
  nm: 'dodo',
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: 'art',
      sr: 1,
      ip: 0,
      op: 90,
      st: 0,
      bm: 0,
      ks: { o: fixed(100), r: fixed(0), p: fixed([0, 0, 0]), a: fixed([0, 0, 0]), s: fixed([100, 100, 100]) },
      shapes: [disc],
    },
  ],
  ...over,
});
const filmBytes = (over: Record<string, unknown> = {}): Buffer => Buffer.from(JSON.stringify(film(over)), 'utf8');

const manifest = (dodo: Record<string, unknown> = { film: 'dodo.json' }) => ({
  slug: 'chats-de-paris',
  name: 'Chats de Paris',
  description: 'Des chats qui flânent sur les quais.',
  author: 'Studio Minou',
  items: [
    { key: 'bonjour', title: 'Bonjour', emoji: '👋', kind: 'static', asset: 'bonjour.png' },
    { key: 'dodo', title: 'Dodo', emoji: '😴', kind: 'cinematic', asset: 'dodo.png', ...dodo },
    { key: 'salut', title: 'Salut', emoji: '🙌', kind: 'static', asset: 'salut.png' },
  ],
});

const STILLS: Record<string, Buffer> = { 'bonjour.png': Buffer.from('S-bonjour'), 'dodo.png': Buffer.from('S-dodo'), 'salut.png': Buffer.from('S-salut') };

function submission(m: unknown, assets: Record<string, Buffer>) {
  const boundary = '----meeshy-pack';
  const parts = [
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="manifest"\r\n\r\n${JSON.stringify(m)}\r\n`),
    ...Object.entries(assets).flatMap(([name, bytes]) => [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      bytes,
      Buffer.from('\r\n'),
    ]),
    Buffer.from(`--${boundary}--\r\n`),
  ];
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const submit = (app: FastifyInstance, m: unknown = manifest(), assets: Record<string, Buffer> = { ...STILLS, 'dodo.json': filmBytes() }) =>
  app.inject({ method: 'POST', url: '/submissions', ...submission(m, assets) });

type ServedFilm = { fileUrl: string; sha256: string; bytes: number; frames: number; loopFrom: number; src?: string };
type ServedItem = { key: string; kind: string; fileUrl: string; film?: ServedFilm };

describe('POST /submissions — un sticker animé par son film', () => {
  it('accepts a cinematic sticker whose poster is a still image when its film is attached, and serves the film to its author', async () => {
    const { app, stored } = await buildApp();
    const res = await submit(app);

    expect(res.statusCode).toBe(201);
    const items: ServedItem[] = res.json().data.items;
    const served = items[1]?.film;
    expect(served).toMatchObject({ frames: 90, loopFrom: 0 });
    expect(served?.fileUrl).toMatch(/^sticker-packs\/[^/]+\/dodo\.lottie$/);
    const kept = stored.get(served?.fileUrl ?? '');
    expect(kept?.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(served?.sha256).toBe(createHash('sha256').update(kept ?? Buffer.alloc(0)).digest('hex'));
    expect(served?.bytes).toBe(kept?.length);
    expect(served).not.toHaveProperty('src');
    expect(items.map((item) => 'film' in item)).toEqual([false, true, false]);
    expect(stored.has(items[1]?.fileUrl ?? '')).toBe(true);
    await app.close();
  });

  it('keeps the loop start of a fusion film', async () => {
    const { app } = await buildApp();
    const res = await submit(app, manifest(), { ...STILLS, 'dodo.json': filmBytes({ op: 228, markers: [{ cm: 'boucle', tm: 48, dr: 180 }] }) });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.items[1].film).toMatchObject({ frames: 228, loopFrom: 48 });
    await app.close();
  });

  it('announces the film address in the store only once the pack is published', async () => {
    const { app, as } = await buildApp();
    await submit(app);
    as(MODO, 'MODERATOR');
    const reviewed = await app.inject({ method: 'POST', url: '/chats-de-paris/review', payload: { decision: 'approve' } });
    expect(reviewed.statusCode).toBe(200);
    as(ALICE);
    const detail = await app.inject({ method: 'GET', url: '/chats-de-paris' });
    const served: ServedFilm = detail.json().data.items[1].film;
    expect(served.src).toBe(`${served.sha256.slice(0, 16)}.lottie`);
    await app.close();
  });

  it('still refuses a cinematic sticker whose image does not move when no film is attached', async () => {
    const { app, stored } = await buildApp();
    const res = await submit(app, manifest({}), STILLS);
    expect(res.statusCode).toBe(415);
    expect(res.json()).toMatchObject({ code: 'STICKER_PACK_ASSET_REFUSED' });
    expect(stored.size).toBe(0);
    await app.close();
  });

  it('refuses a film the format law refuses, naming the sticker and the reasons, and stores nothing', async () => {
    const { app, packs, stored } = await buildApp();
    const res = await submit(app, manifest(), { ...STILLS, 'dodo.json': filmBytes({ assets: [{ id: 'image_0', p: 'https://ailleurs.example/visage.png' }] }) });

    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({
      success: false,
      code: 'STICKER_PACK_FILM_REFUSED',
      key: 'dodo',
      refusals: [{ reason: 'external-asset', path: 'assets', found: 1 }],
    });
    expect(stored.size).toBe(0);
    expect(packs).toHaveLength(0);
    await app.close();
  });

  it('refuses a film that is not even JSON', async () => {
    const { app, stored } = await buildApp();
    const res = await submit(app, manifest(), { ...STILLS, 'dodo.json': Buffer.from('PK\u0003\u0004', 'latin1') });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: 'STICKER_PACK_FILM_REFUSED', key: 'dodo', refusals: [{ reason: 'malformed', path: '' }] });
    expect(stored.size).toBe(0);
    await app.close();
  });

  it('refuses a proposal whose film file was not attached', async () => {
    const { app, stored } = await buildApp();
    const res = await submit(app, manifest(), STILLS);
    expect(res.statusCode).toBe(415);
    expect(res.json()).toMatchObject({ code: 'STICKER_PACK_ASSET_REFUSED' });
    expect(stored.size).toBe(0);
    await app.close();
  });

  it('removes the film with the refused pack it belonged to when the pack is proposed again', async () => {
    const { app, as, stored } = await buildApp();
    const first = await submit(app);
    const firstFilm: string = first.json().data.items[1].film.fileUrl;
    as(MODO, 'MODERATOR');
    await app.inject({ method: 'POST', url: '/chats-de-paris/review', payload: { decision: 'reject', note: 'Trop sombre.' } });
    as(ALICE);
    const second = await submit(app);

    expect(second.statusCode).toBe(201);
    const secondFilm: string = second.json().data.items[1].film.fileUrl;
    expect(secondFilm).not.toBe(firstFilm);
    expect(stored.has(firstFilm)).toBe(false);
    expect(stored.has(secondFilm)).toBe(true);
    expect([...stored.keys()].filter((path) => path.endsWith('.lottie'))).toHaveLength(1);
    await app.close();
  });
});

describe('POST /submissions — ce que l’audit du dépôt a relevé (#22860)', () => {
  const BOB = '68b0000000000000000000b2';

  it('says what it found when the refusal names a word, not a number', async () => {
    const { app, stored } = await buildApp();
    const rounded = { ty: 'gr', it: [{ ty: 'rd', r: fixed(8) }, still] };
    const res = await submit(app, manifest(), { ...STILLS, 'dodo.json': filmBytes({ layers: [{ ...film().layers[0], shapes: [rounded] }] }) });

    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: 'STICKER_PACK_FILM_REFUSED', key: 'dodo' });
    expect(res.json().refusals).toEqual([expect.objectContaining({ reason: 'unknown-shape', found: 'rd' })]);
    expect(stored.size).toBe(0);
    await app.close();
  });

  it('refuses any film while the deposit of films is closed, and stores nothing', async () => {
    const { app, packs, stored } = await buildApp({ acceptsFilms: false });
    const res = await submit(app);

    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ success: false, code: 'STICKER_PACK_FILMS_CLOSED' });
    expect(stored.size).toBe(0);
    expect(packs).toHaveLength(0);
    await app.close();
  });

  it('still accepts a pack without any film while the deposit of films is closed', async () => {
    const { app } = await buildApp({ acceptsFilms: false });
    const res = await submit(app, manifest({ asset: 'dodo.webp' }), { ...STILLS, 'dodo.webp': Buffer.from('A-dodo') });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.items.some((item: ServedItem) => 'film' in item)).toBe(false);
    await app.close();
  });

  it('keeps the deposit of films closed unless the environment opens it', async () => {
    const before = process.env.STICKER_PACK_FILMS_ENABLED;
    const flag = () => stickerPackFilmsEnabled();
    delete process.env.STICKER_PACK_FILMS_ENABLED;
    const unset = flag();
    process.env.STICKER_PACK_FILMS_ENABLED = '1';
    const loose = flag();
    process.env.STICKER_PACK_FILMS_ENABLED = 'true';
    const open = flag();
    if (before === undefined) delete process.env.STICKER_PACK_FILMS_ENABLED;
    else process.env.STICKER_PACK_FILMS_ENABLED = before;
    expect([unset, loose, open]).toEqual([false, false, true]);
  });

  it('refuses a proposal whose films weigh more together than a proposal may carry', async () => {
    const { app, packs, stored } = await buildApp({ maxFilmsBytes: filmBytes().length - 1 });
    const res = await submit(app);

    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({ code: 'STICKER_PACK_TOO_LARGE' });
    expect(stored.size).toBe(0);
    expect(packs).toHaveLength(0);
    await app.close();
  });

  it('leaves no file behind when one write fails while the others are still in flight', async () => {
    const slowly = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const { app, packs, stored } = await buildApp({
      write: async (path, bytes, kept) => {
        if (path.endsWith('bonjour.png')) throw new Error('disque plein');
        await slowly(15);
        kept.set(path, bytes);
      },
    });
    const res = await submit(app);
    await slowly(60);

    expect(res.statusCode).toBe(500);
    expect([...stored.keys()]).toEqual([]);
    expect(packs).toHaveLength(0);
    await app.close();
  });

  it('limits how many proposals one account may send, without holding back the others', async () => {
    const { app, as } = await buildApp({ rateLimited: true });
    const empty = { method: 'POST' as const, url: '/submissions', ...submission({}, {}) };
    const statuses = await Array.from({ length: STICKER_PACK_SUBMISSION_RATE.max }).reduce<Promise<readonly number[]>>(
      async (seen) => [...(await seen), (await app.inject(empty)).statusCode],
      Promise.resolve([]),
    );
    const refused = await app.inject(empty);
    as(BOB);
    const other = await app.inject(empty);

    expect(statuses.every((status) => status === 422)).toBe(true);
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ success: false, code: 'RATE_LIMITED' });
    expect(other.statusCode).toBe(422);
    await app.close();
  });
});

describe('GET /pack-assets/<sha16>.lottie — le film d’un pack publié', () => {
  async function proposed(decision: 'approve' | 'reject' | null) {
    const db = await buildApp();
    const created = await submit(db.app);
    const item: ServedItem = created.json().data.items[1];
    const film = item.film as ServedFilm;
    if (decision !== null) {
      db.as(MODO, 'MODERATOR');
      await db.app.inject({ method: 'POST', url: '/chats-de-paris/review', payload: { decision } });
    }
    const store = await buildStore(db);
    const src = `${film.sha256.slice(0, 16)}.lottie`;
    const close = async () => {
      await db.app.close();
      await store.close();
    };
    return { ...db, store, item, film, src, close };
  }

  it('serves the film of a published pack by its content address, as an archive that never changes', async () => {
    const { store, stored, film, src, close } = await proposed('approve');
    const res = await store.inject({ method: 'GET', url: `/api/v1/pack-assets/${src}` });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers.etag).toBe(`"${film.sha256.slice(0, 16)}"`);
    expect(res.headers['cache-control']).toBe(PACK_ASSETS_CACHE_CONTROL);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.rawPayload.equals(stored.get(film.fileUrl) as Buffer)).toBe(true);
    await close();
  });

  it('answers a revalidation without reading the film again', async () => {
    const { store, film, src, close } = await proposed('approve');
    const res = await store.inject({ method: 'GET', url: `/api/v1/pack-assets/${src}`, headers: { 'if-none-match': `"${film.sha256.slice(0, 16)}"` } });
    expect(res.statusCode).toBe(304);
    expect(res.rawPayload).toHaveLength(0);
    await close();
  });

  it.each([null, 'reject'] as const)('serves no film of a pack that is not published (review: %s)', async (decision) => {
    const { store, src, close } = await proposed(decision);
    const res = await store.inject({ method: 'GET', url: `/api/v1/pack-assets/${src}` });
    expect(res.statusCode).toBe(404);
    const revalidated = await store.inject({ method: 'GET', url: `/api/v1/pack-assets/${src}`, headers: { 'if-none-match': `"${src.slice(0, 16)}"` } });
    expect(revalidated.statusCode).toBe(404);
    await close();
  });

  it('never serves a film whose bytes changed on the volume', async () => {
    const { store, stored, film, src, close } = await proposed('approve');
    stored.set(film.fileUrl, Buffer.from('PK autre chose'));
    const res = await store.inject({ method: 'GET', url: `/api/v1/pack-assets/${src}` });
    expect(res.statusCode).toBe(404);
    await close();
  });

  it('keeps images and films under their own addresses', async () => {
    const { store, items, film, close } = await proposed('approve');
    const image = String(items[1]?.sha256);
    const imageAsFilm = await store.inject({ method: 'GET', url: `/api/v1/pack-assets/${image.slice(0, 16)}.lottie` });
    const filmAsImage = await store.inject({ method: 'GET', url: `/api/v1/pack-assets/${film.sha256.slice(0, 16)}.png` });
    expect([imageAsFilm.statusCode, filmAsImage.statusCode]).toEqual([404, 404]);
    await close();
  });
});
