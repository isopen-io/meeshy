/**
 * LES COMBINAISONS D'UN PACK DE CRÉATEUR (#22861) — un pack déclare deux
 * moitiés et le sticker entier que leur réunion affiche. La proposition
 * traverse le VRAI multipart, le VRAI validateur partagé et le VRAI
 * sérialiseur ; la table servie à qui lit une conversation ne porte que les
 * packs PUBLIÉS, dans l'ordre de leur publication.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { stickerPacksRoutes } from '../../../routes/sticker-packs';
import { stickerCombinationsRoutes, STICKER_COMBINATIONS_CACHE_CONTROL } from '../../../routes/sticker-combinations';
import { stickerPackSummary } from '../../../services/packs/stickerPackSpec';
import { stickerPackCombinationsEnabled } from '../../../services/stickers/stickerCombinationsFlag';
import { StickerPacks } from '../../../services/stickers/StickerPacks';
import type { StickerFileStore } from '../../../services/stickers/StickerLibrary';
import type { StickerImageOutcome } from '../../../services/stickers/stickerImage';
import { memoryPrisma } from './sticker-packs.harness';

const ALICE = '68b0000000000000000000a1';
const BOB = '68b0000000000000000000b2';
const MODO = '68b0000000000000000000c3';

const fakeNormalize = async (bytes: Buffer): Promise<StickerImageOutcome> => ({
  ok: true,
  image: { bytes, mimeType: 'image/png', width: 512, height: 512, animated: false },
});

type AppOptions = {
  /** L'horloge de la table ne bouge pas : deux lectures tombent dans la même minute. */
  readonly frozenTable?: boolean;
  /** Le dépôt de combinaisons est fermé par défaut en production ; ces témoins l'ouvrent, sauf à dire le contraire. */
  readonly acceptsCombinations?: boolean;
  readonly acceptsFilms?: boolean;
  readonly maxCombinations?: number;
  readonly maxPacks?: number;
};

async function buildApp(options: AppOptions = {}) {
  const db = memoryPrisma();
  const stored = new Map<string, Buffer>();
  const files: StickerFileStore = { write: async (path, bytes) => void stored.set(path, bytes), remove: async (path) => void stored.delete(path) };
  let who: { readonly userId: string; readonly role: string } | null = { userId: ALICE, role: 'USER' };
  let clock = Date.UTC(2026, 11, 8, 12, 0, 0);
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(multipart);
  app.decorate('prisma', db.prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext =
      who === null
        ? { type: 'anonymous', isAuthenticated: true, isAnonymous: true, sessionToken: 'session' }
        : { type: 'user', isAuthenticated: true, isAnonymous: false, userId: who.userId, registeredUser: { id: who.userId, role: who.role } };
  });
  const packs = new StickerPacks({
    prisma: db.prisma,
    files,
    normalize: fakeNormalize,
    now: () => new Date((clock += 60_000)),
    acceptsCombinations: () => options.acceptsCombinations ?? true,
    acceptsFilms: () => options.acceptsFilms ?? false,
  });
  await app.register(stickerPacksRoutes, { packs, prefix: '/sticker-packs' });
  await app.register(stickerCombinationsRoutes, {
    prefix: '/sticker-combinations',
    now: options.frozenTable === true ? () => 0 : () => (clock += 60_000),
    ...(options.maxCombinations === undefined ? {} : { maxCombinations: options.maxCombinations }),
    ...(options.maxPacks === undefined ? {} : { maxPacks: options.maxPacks }),
  });
  await app.ready();
  return { app, ...db, as: (userId: string | null, role = 'USER') => void (who = userId === null ? null : { userId, role }) };
}

type App = Awaited<ReturnType<typeof buildApp>>;
type Manifest = { readonly slug: string; readonly items: readonly { readonly asset: string; readonly film?: string }[] };

const sticker = (key: string, over: Record<string, unknown> = {}) => ({ key, title: `Sticker ${key}`, emoji: '🧸', kind: 'static', asset: `${key}.png`, ...over });

const trio = (key: string, over: Record<string, unknown> = {}) => ({ key, a: `${key}-a`, b: `${key}-b`, fusion: `${key}-entier`, ...over });

const pack = (slug: string, over: Record<string, unknown> = {}) => ({
  slug,
  name: `Pack ${slug}`,
  description: 'Un pack qui se joue à deux.',
  author: 'Studio Miel',
  items: [sticker('calin-a'), sticker('calin-b'), sticker('calin-entier')],
  combinations: [trio('calin')],
  ...over,
});

const fixed = (k: number | readonly number[]) => ({ a: 0, k });
const still = { ty: 'tr', a: fixed([0, 0]), p: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100), sk: fixed(0), sa: fixed(0) };
const disc = { ty: 'gr', it: [{ ty: 'el', p: fixed([120, 120]), s: fixed([80, 80]) }, { ty: 'fl', c: fixed([1, 0.4, 0.2, 1]), o: fixed(100), r: 1 }, still] };
const FILM = Buffer.from(
  JSON.stringify({
    v: '5.12.0', fr: 30, ip: 0, op: 228, w: 240, h: 240, nm: 'calin', ddd: 0, assets: [],
    markers: [{ cm: 'boucle', tm: 48, dr: 180 }],
    layers: [{ ddd: 0, ind: 1, ty: 4, nm: 'art', sr: 1, ip: 0, op: 228, st: 0, bm: 0, ks: { o: fixed(100), r: fixed(0), p: fixed([0, 0, 0]), a: fixed([0, 0, 0]), s: fixed([100, 100, 100]) }, shapes: [disc] }],
  }),
  'utf8',
);

/** Chaque pack dépose SES octets : deux packs aux mêmes clés ne gardent pas le même fichier. */
function submission(manifest: Manifest) {
  const boundary = '----meeshy-pack';
  const attached = manifest.items.flatMap(({ asset, film }) => [
    { name: asset, bytes: Buffer.from(`S-${manifest.slug}-${asset}`) },
    ...(film === undefined ? [] : [{ name: film, bytes: FILM }]),
  ]);
  const parts = [
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="manifest"\r\n\r\n${JSON.stringify(manifest)}\r\n`),
    ...attached.flatMap(({ name, bytes }) => [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      bytes,
      Buffer.from('\r\n'),
    ]),
    Buffer.from(`--${boundary}--\r\n`),
  ];
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const submit = (app: FastifyInstance, manifest: ReturnType<typeof pack>) =>
  app.inject({ method: 'POST', url: '/sticker-packs/submissions', ...submission(manifest as never) });

async function review({ app, as }: App, slug: string, decision: 'approve' | 'reject', back: string | null = ALICE) {
  as(MODO, 'MODERATOR');
  const res = await app.inject({ method: 'POST', url: `/sticker-packs/${slug}/review`, payload: { decision } });
  as(back);
  return res;
}

async function published(built: App, ...slugs: readonly string[]) {
  for (const slug of slugs) {
    await submit(built.app, pack(slug));
    await review(built, slug, 'approve');
  }
}

const table = (app: FastifyInstance, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url: '/sticker-combinations', headers });

type ServedCombination = { readonly key: string; readonly fusion: string; readonly fusionItem: { readonly fileUrl: string; readonly asset: { readonly sha256: string }; readonly film?: Record<string, unknown> } };

const combinationsOf = async (app: FastifyInstance): Promise<readonly ServedCombination[]> => (await table(app)).json().data.combinations;
const keysOf = async (app: FastifyInstance) => (await combinationsOf(app)).map((combination) => combination.key);

const OURS_CALIN = { key: 'ours.calin', a: 'pack.ours.calin-a', b: 'pack.ours.calin-b', fusion: 'pack.ours.calin-entier' };

describe('POST /sticker-packs/submissions — un pack déclare ses combinaisons', () => {
  it('garde le trio et le rend à son auteur sous sa forme publiée', async () => {
    const built = await buildApp();
    const res = await submit(built.app, pack('ours'));

    expect(res.statusCode).toBe(201);
    expect(res.json().data.combinations).toEqual([OURS_CALIN]);
    const detail = await built.app.inject({ method: 'GET', url: '/sticker-packs/ours' });
    expect(detail.json().data.combinations).toEqual([OURS_CALIN]);
    await built.app.close();
  });

  it('montre les combinaisons au modérateur, dans la file de relecture', async () => {
    const built = await buildApp();
    await submit(built.app, pack('ours'));
    built.as(MODO, 'MODERATOR');

    const pending = await built.app.inject({ method: 'GET', url: '/sticker-packs/pending' });
    expect(pending.json().data[0].combinations).toEqual([OURS_CALIN]);
    await built.app.close();
  });

  it('ne dit rien des combinaisons d’un pack qui n’en déclare aucune', async () => {
    const built = await buildApp();
    const res = await submit(built.app, pack('ours', { combinations: undefined }));

    expect(res.statusCode).toBe(201);
    expect(res.json().data).not.toHaveProperty('combinations');
    const empty = await submit(built.app, pack('miel', { combinations: [] }));
    expect(empty.statusCode).toBe(201);
    expect(empty.json().data).not.toHaveProperty('combinations');
    expect(built.packs.map((row) => 'combinations' in row)).toEqual([false, false]);
    await built.app.close();
  });

  it('ne met pas les combinaisons dans le résumé d’un pack : la vitrine ne les sert pas', async () => {
    const built = await buildApp();
    const res = await submit(built.app, pack('ours'));

    const summary = stickerPackSummary(res.json().data);
    expect(summary).toMatchObject({ slug: 'ours' });
    expect(summary).not.toHaveProperty('combinations');
    expect(summary).not.toHaveProperty('items');
    await built.app.close();
  });

  it('refuse le dépôt d’un trio incomplet en nommant le rôle qui manque, et ne garde rien', async () => {
    const built = await buildApp();
    const res = await submit(built.app, pack('ours', { combinations: [trio('calin', { b: 'calin-absent' })] }));

    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ success: false, code: 'STICKER_PACK_INVALID', problems: [{ path: 'combinations.0.b', code: 'combination-unknown-sticker' }] });
    expect(built.packs).toEqual([]);
    await built.app.close();
  });

  it('refuse deux stickers déjà réunis dans le même pack', async () => {
    const built = await buildApp();
    const items = [sticker('calin-a'), sticker('calin-b'), sticker('calin-entier'), sticker('autre-entier')];
    const res = await submit(built.app, pack('ours', { items, combinations: [trio('calin'), { key: 'envers', a: 'calin-b', b: 'calin-a', fusion: 'autre-entier' }] }));

    expect(res.statusCode).toBe(422);
    expect(res.json().problems).toEqual([{ path: 'combinations.1', code: 'combination-pair-taken' }]);
    await built.app.close();
  });
});

describe('le dépôt de combinaisons est fermé tant que la relecture ne les montre pas', () => {
  it('refuse une proposition qui déclare une combinaison, et ne garde rien', async () => {
    const built = await buildApp({ acceptsCombinations: false });
    const res = await submit(built.app, pack('ours'));

    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ success: false, code: 'STICKER_PACK_COMBINATIONS_CLOSED' });
    expect(built.packs).toEqual([]);
    await built.app.close();
  });

  it('laisse passer, fermé, un pack qui n’en déclare aucune', async () => {
    const built = await buildApp({ acceptsCombinations: false });
    expect((await submit(built.app, pack('ours', { combinations: undefined }))).statusCode).toBe(201);
    expect((await submit(built.app, pack('miel', { combinations: [] }))).statusCode).toBe(201);
    await built.app.close();
  });

  it('dit d’abord ce que le manifeste a de travers : un créateur corrige avant d’apprendre que le dépôt est fermé', async () => {
    const built = await buildApp({ acceptsCombinations: false });
    const res = await submit(built.app, pack('ours', { combinations: [trio('calin', { b: 'calin-absent' })] }));
    expect(res.json().code).toBe('STICKER_PACK_INVALID');
    await built.app.close();
  });

  it('ne s’ouvre que par STICKER_PACK_COMBINATIONS_ENABLED=true', () => {
    const before = process.env.STICKER_PACK_COMBINATIONS_ENABLED;
    delete process.env.STICKER_PACK_COMBINATIONS_ENABLED;
    const unset = stickerPackCombinationsEnabled();
    process.env.STICKER_PACK_COMBINATIONS_ENABLED = '1';
    const one = stickerPackCombinationsEnabled();
    process.env.STICKER_PACK_COMBINATIONS_ENABLED = 'true';
    const open = stickerPackCombinationsEnabled();
    if (before === undefined) delete process.env.STICKER_PACK_COMBINATIONS_ENABLED;
    else process.env.STICKER_PACK_COMBINATIONS_ENABLED = before;

    expect([unset, one, open]).toEqual([false, false, true]);
  });
});

describe('GET /sticker-combinations — la table des packs publiés', () => {
  it('ne sert rien d’un pack en attente, puis sert son trio une fois publié, avec le sticker entier de la fusion', async () => {
    const built = await buildApp();
    await submit(built.app, pack('ours'));

    const before = await table(built.app);
    expect(before.statusCode).toBe(200);
    expect(before.json().data).toEqual({ version: 1, combinations: [] });

    expect((await review(built, 'ours', 'approve')).statusCode).toBe(200);
    const after = await table(built.app);
    const [combination, ...others] = after.json().data.combinations;
    expect(others).toEqual([]);
    expect(combination).toMatchObject(OURS_CALIN);
    expect(combination.fusionItem).toMatchObject({ key: 'calin-entier', title: 'Sticker calin-entier', emoji: '🧸', kind: 'static', mimeType: 'image/png', width: 512, height: 512, zones: [] });
    expect(combination.fusionItem.fileUrl).toMatch(/^sticker-packs\/[^/]+\/calin-entier\.png$/);
    expect(combination.fusionItem.asset.src).toMatch(/^[0-9a-f]{16}\.png$/);
    expect(after.headers['cache-control']).toBe(STICKER_COMBINATIONS_CACHE_CONTROL);
    await built.app.close();
  });

  it('sert avec chaque fusion le sticker de SON pack, quand deux packs portent les mêmes clés', async () => {
    const built = await buildApp();
    await published(built, 'ours', 'miel');
    const itemOf = async (slug: string) => {
      const detail = await built.app.inject({ method: 'GET', url: `/sticker-packs/${slug}` });
      return detail.json().data.items.find((item: { key: string }) => item.key === 'calin-entier');
    };

    const [ours, miel] = await combinationsOf(built.app);
    expect(ours?.fusionItem).toEqual(await itemOf('ours'));
    expect(miel?.fusionItem).toEqual(await itemOf('miel'));
    expect(ours?.fusionItem.asset.sha256).not.toBe(miel?.fusionItem.asset.sha256);
    await built.app.close();
  });

  it('sert le film de la fusion, avec son adresse dans le magasin et le début de sa boucle', async () => {
    const built = await buildApp({ acceptsFilms: true });
    const items = [sticker('calin-a'), sticker('calin-b'), sticker('calin-entier', { kind: 'cinematic', film: 'calin-entier.json' })];
    expect((await submit(built.app, pack('ours', { items }))).statusCode).toBe(201);
    await review(built, 'ours', 'approve');

    const [combination] = await combinationsOf(built.app);
    expect(combination?.fusionItem.film).toMatchObject({ frames: 228, loopFrom: 48, src: expect.stringMatching(/^[0-9a-f]{16}\.lottie$/) });
    expect(combination?.fusionItem.film?.fileUrl).toMatch(/^sticker-packs\/[^/]+\/calin-entier\.lottie$/);
    await built.app.close();
  });

  it('sert la table à un lecteur qui ne possède pas le pack', async () => {
    const built = await buildApp();
    await submit(built.app, pack('ours'));
    await review(built, 'ours', 'approve', BOB);

    expect(await keysOf(built.app)).toEqual(['ours.calin']);
    expect(built.choices).toEqual([]);
    await built.app.close();
  });

  it('refuse un participant anonyme : la table va aux comptes inscrits', async () => {
    const built = await buildApp();
    await published(built, 'ours');
    built.as(null);

    const res = await table(built.app);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ success: false, code: 'REGISTERED_USER_REQUIRED' });
    await built.app.close();
  });

  it('ne sert jamais le trio d’un pack refusé', async () => {
    const built = await buildApp();
    await submit(built.app, pack('ours'));
    await review(built, 'ours', 'reject');

    expect(await keysOf(built.app)).toEqual([]);
    await built.app.close();
  });

  it('range les combinaisons dans l’ordre de PUBLICATION des packs, pas dans celui de leur dépôt', async () => {
    const built = await buildApp();
    await submit(built.app, pack('ours'));
    await submit(built.app, pack('miel'));
    await review(built, 'miel', 'approve');
    await review(built, 'ours', 'approve');

    expect(await keysOf(built.app)).toEqual(['miel.calin', 'ours.calin']);
    await built.app.close();
  });

  it('borne la table : au-delà, les premières combinaisons publiées restent', async () => {
    const capped = await buildApp({ maxCombinations: 1 });
    await published(capped, 'ours', 'miel');
    expect(await keysOf(capped.app)).toEqual(['ours.calin']);
    await capped.app.close();

    const fewPacks = await buildApp({ maxPacks: 1 });
    await published(fewPacks, 'ours', 'miel');
    expect(await keysOf(fewPacks.app)).toEqual(['ours.calin']);
    await fewPacks.app.close();
  });

  it('ne compte pas dans sa borne les packs publiés qui ne déclarent aucune combinaison', async () => {
    const built = await buildApp({ maxPacks: 1 });
    await submit(built.app, pack('sans', { combinations: undefined }));
    await review(built, 'sans', 'approve');
    await published(built, 'ours');

    expect(await keysOf(built.app)).toEqual(['ours.calin']);
    await built.app.close();
  });

  it('laisse de côté une combinaison gardée dont la fusion n’est plus un sticker du pack', async () => {
    const built = await buildApp();
    await published(built, 'ours');
    const row = built.packs.find((candidate) => candidate.slug === 'ours');
    if (row !== undefined) row.combinations = [trio('calin'), { key: 'fantome', a: 'calin-a', b: 'calin-a', fusion: 'parti' }];

    expect(await keysOf(built.app)).toEqual(['ours.calin']);
    await built.app.close();
  });

  it('lit une colonne abîmée ou nulle comme aucune combinaison', async () => {
    const built = await buildApp();
    await published(built, 'ours', 'miel');
    const row = (slug: string) => built.packs.find((candidate) => candidate.slug === slug);
    Object.assign(row('ours') ?? {}, { combinations: 'calin' });
    Object.assign(row('miel') ?? {}, { combinations: null });

    expect((await table(built.app)).json().data).toEqual({ version: 1, combinations: [] });
    expect((await built.app.inject({ method: 'GET', url: '/sticker-packs/ours' })).json().data).not.toHaveProperty('combinations');
    await built.app.close();
  });
});

describe('GET /sticker-combinations — une lecture chaude', () => {
  it('relit la base au plus une fois par minute : la table est la même pour tout compte', async () => {
    const built = await buildApp({ frozenTable: true });
    await published(built, 'ours');
    const reads = jest.spyOn(built.prisma.stickerPack, 'findMany');

    const first = await table(built.app);
    await submit(built.app, pack('miel'));
    await review(built, 'miel', 'approve', BOB);
    const second = await table(built.app);

    expect(second.json()).toEqual(first.json());
    expect(reads).toHaveBeenCalledTimes(1);
    await built.app.close();
  });

  it('relit la base au passage suivant quand une lecture a échoué', async () => {
    const built = await buildApp({ frozenTable: true });
    await published(built, 'ours');
    jest.spyOn(built.prisma.stickerPack, 'findMany').mockRejectedValueOnce(new Error('base injoignable'));

    expect((await table(built.app)).statusCode).toBe(500);
    const retried = await table(built.app);
    expect(retried.statusCode).toBe(200);
    expect(retried.json().data.combinations).toHaveLength(1);
    await built.app.close();
  });

  it('rend 304 sans corps à qui présente l’empreinte de la table, et une nouvelle empreinte quand la table change', async () => {
    const built = await buildApp();
    await published(built, 'ours');

    const first = await table(built.app);
    const etag = String(first.headers.etag);
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);

    const unchanged = await table(built.app, { 'if-none-match': etag });
    expect(unchanged.statusCode).toBe(304);
    expect(unchanged.body).toBe('');
    expect(unchanged.headers.etag).toBe(etag);

    await published(built, 'miel');
    const changed = await table(built.app, { 'if-none-match': etag });
    expect(changed.statusCode).toBe(200);
    expect(changed.headers.etag).not.toBe(etag);
    expect(changed.json().data.combinations).toHaveLength(2);
    await built.app.close();
  });
});
