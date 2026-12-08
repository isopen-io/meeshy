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

async function buildApp(options: { readonly frozenTable?: boolean } = {}) {
  const db = memoryPrisma();
  const stored = new Map<string, Buffer>();
  const files: StickerFileStore = { write: async (path, bytes) => void stored.set(path, bytes), remove: async (path) => void stored.delete(path) };
  let who = { userId: ALICE, role: 'USER' };
  let clock = Date.UTC(2026, 11, 8, 12, 0, 0);
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(multipart);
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
  const packs = new StickerPacks({ prisma: db.prisma, files, normalize: fakeNormalize, now: () => new Date((clock += 60_000)) });
  await app.register(stickerPacksRoutes, { packs, prefix: '/sticker-packs' });
  const tableClock = options.frozenTable === true ? () => 0 : () => (clock += 60_000);
  await app.register(stickerCombinationsRoutes, { prefix: '/sticker-combinations', now: tableClock });
  await app.ready();
  return { app, ...db, as: (userId: string, role = 'USER') => void (who = { userId, role }) };
}

type App = Awaited<ReturnType<typeof buildApp>>;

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

function submission(manifest: { readonly items: readonly { readonly asset: string }[] }) {
  const boundary = '----meeshy-pack';
  const parts = [
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="manifest"\r\n\r\n${JSON.stringify(manifest)}\r\n`),
    ...manifest.items.flatMap(({ asset }) => [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${asset}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      Buffer.from(`S-${asset}`),
      Buffer.from('\r\n'),
    ]),
    Buffer.from(`--${boundary}--\r\n`),
  ];
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const submit = (app: FastifyInstance, manifest: ReturnType<typeof pack>) =>
  app.inject({ method: 'POST', url: '/sticker-packs/submissions', ...submission(manifest as never) });

async function review({ app, as }: App, slug: string, decision: 'approve' | 'reject', back = ALICE) {
  as(MODO, 'MODERATOR');
  const res = await app.inject({ method: 'POST', url: `/sticker-packs/${slug}/review`, payload: { decision } });
  as(back);
  return res;
}

const table = (app: FastifyInstance) => app.inject({ method: 'GET', url: '/sticker-combinations' });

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

  it('ne dit rien des combinaisons d’un pack qui n’en déclare aucune', async () => {
    const built = await buildApp();
    const res = await submit(built.app, pack('ours', { combinations: undefined }));

    expect(res.statusCode).toBe(201);
    expect(res.json().data).not.toHaveProperty('combinations');
    const empty = await submit(built.app, pack('miel', { combinations: [] }));
    expect(empty.statusCode).toBe(201);
    expect(empty.json().data).not.toHaveProperty('combinations');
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
    expect(combination.fusionItem).toMatchObject({ key: 'calin-entier', title: 'Sticker calin-entier', emoji: '🧸', kind: 'static', mimeType: 'image/png', width: 512, height: 512 });
    expect(combination.fusionItem.fileUrl).toMatch(/^sticker-packs\/[^/]+\/calin-entier\.png$/);
    expect(combination.fusionItem.asset.src).toMatch(/^[0-9a-f]{16}\.png$/);
    expect(after.headers['cache-control']).toBe(STICKER_COMBINATIONS_CACHE_CONTROL);
    await built.app.close();
  });

  it('sert la table à un lecteur qui ne possède pas le pack', async () => {
    const built = await buildApp();
    await submit(built.app, pack('ours'));
    await review(built, 'ours', 'approve', BOB);

    const res = await table(built.app);
    expect(res.json().data.combinations.map((combination: { key: string }) => combination.key)).toEqual(['ours.calin']);
    expect(built.choices).toEqual([]);
    await built.app.close();
  });

  it('ne sert jamais le trio d’un pack refusé', async () => {
    const built = await buildApp();
    await submit(built.app, pack('ours'));
    await review(built, 'ours', 'reject');

    expect((await table(built.app)).json().data.combinations).toEqual([]);
    await built.app.close();
  });

  it('range les combinaisons dans l’ordre de PUBLICATION des packs, pas dans celui de leur dépôt', async () => {
    const built = await buildApp();
    await submit(built.app, pack('ours'));
    await submit(built.app, pack('miel'));
    await review(built, 'miel', 'approve');
    await review(built, 'ours', 'approve');

    const keys = (await table(built.app)).json().data.combinations.map((combination: { key: string }) => combination.key);
    expect(keys).toEqual(['miel.calin', 'ours.calin']);
    await built.app.close();
  });

  it('laisse de côté une combinaison gardée dont la fusion n’est plus un sticker du pack', async () => {
    const built = await buildApp();
    await submit(built.app, pack('ours'));
    await review(built, 'ours', 'approve');
    const row = built.packs.find((candidate) => candidate.slug === 'ours');
    if (row !== undefined) row.combinations = [trio('calin'), { key: 'fantome', a: 'calin-a', b: 'calin-a', fusion: 'parti' }];

    const keys = (await table(built.app)).json().data.combinations.map((combination: { key: string }) => combination.key);
    expect(keys).toEqual(['ours.calin']);
    await built.app.close();
  });

  it('relit la base au plus une fois par minute : la table est la même pour tout compte', async () => {
    const built = await buildApp({ frozenTable: true });
    await submit(built.app, pack('ours'));
    await review(built, 'ours', 'approve');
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
    await submit(built.app, pack('ours'));
    await review(built, 'ours', 'approve');
    jest.spyOn(built.prisma.stickerPack, 'findMany').mockRejectedValueOnce(new Error('base injoignable'));

    expect((await table(built.app)).statusCode).toBe(500);
    const retried = await table(built.app);
    expect(retried.statusCode).toBe(200);
    expect(retried.json().data.combinations).toHaveLength(1);
    await built.app.close();
  });

  it('lit une colonne abîmée comme aucune combinaison', async () => {
    const built = await buildApp();
    await submit(built.app, pack('ours'));
    await review(built, 'ours', 'approve');
    const row = built.packs.find((candidate) => candidate.slug === 'ours');
    if (row !== undefined) row.combinations = 'calin';

    expect((await table(built.app)).json().data).toEqual({ version: 1, combinations: [] });
    expect((await built.app.inject({ method: 'GET', url: '/sticker-packs/ours' })).json().data).not.toHaveProperty('combinations');
    await built.app.close();
  });
});
