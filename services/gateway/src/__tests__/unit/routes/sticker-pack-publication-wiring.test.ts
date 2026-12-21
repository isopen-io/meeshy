/**
 * #23143 — LE CÂBLAGE DE PRODUCTION de la publication des versions : `/sticker-packs` et `/pack-assets`
 * montés comme `routes/index.ts` les monte, sur le volume des téléversements, sans rien injecter de la
 * publication — seul le registre officiel est remplacé par un index vide, pour que le témoin ne dépende pas
 * des packs du dépôt.
 *
 * La proposition passe la VRAIE porte des images, l'approbation le VRAI portail des actifs ; le manifeste
 * se lit par la route des versions, qui lit le registre officiel PUIS la base, et chaque actif est servi
 * par `/pack-assets` depuis le magasin du volume, là où l'approbation l'a gardé.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readStickerPackRevision, stickerAssetFile } from '@meeshy/shared/types/sticker-pack-revision';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { stickerPacksRoutes } from '../../../routes/sticker-packs';
import { packAssetsRoutes } from '../../../routes/pack-assets';
import { EMPTY_PACK_INDEX } from '../../../services/packs/PackIndex';
import { STICKER_PACK_ASSET_FOLDER } from '../../../services/packs/stickerPackAssets';
import { memoryPrisma } from './sticker-packs.harness';
import { pngOf, revisionTable, sha256Hex } from '../services/packs/sticker-pack-publication.fakes';

const ALICE = '68b0000000000000000000a1';
const MODO = '68b0000000000000000000c3';

const uploads = mkdtempSync(join(tmpdir(), 'sticker-pack-wiring-'));
const previousUploads = process.env.UPLOAD_PATH;

function multipartOf(body: unknown, assets: Readonly<Record<string, Buffer>>) {
  const boundary = '----meeshy-pack';
  const parts = [
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="manifest"\r\n\r\n${JSON.stringify(body)}\r\n`),
    ...Object.entries(assets).flatMap(([name, bytes]) => [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: image/png\r\n\r\n`),
      bytes,
      Buffer.from('\r\n'),
    ]),
    Buffer.from(`--${boundary}--\r\n`),
  ];
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

let app: FastifyInstance;
let assetsApp: FastifyInstance;
let who = { userId: ALICE, role: 'USER' };

beforeAll(async () => {
  process.env.UPLOAD_PATH = uploads;
  const db = memoryPrisma();
  const prisma = { ...db.prisma, stickerPackRevision: revisionTable().stickerPackRevision };

  app = Fastify({ logger: false });
  await app.register(multipart);
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = {
      type: 'user', isAuthenticated: true, isAnonymous: false, userId: who.userId, registeredUser: { id: who.userId, role: who.role },
    };
  });
  await app.register(stickerPacksRoutes, { index: EMPTY_PACK_INDEX });
  await app.ready();

  assetsApp = Fastify({ logger: false });
  assetsApp.decorate('prisma', prisma as never);
  await assetsApp.register(rateLimit, { global: true, max: 1000, timeWindow: '1 minute' });
  await assetsApp.register(packAssetsRoutes, {
    prefix: '/api/v1/pack-assets',
    index: EMPTY_PACK_INDEX,
    assetsDir: tmpdir(),
    community: { approvedContract: async () => null },
    lens: { approvedFile: async () => null },
  });
  await assetsApp.ready();
});

afterAll(async () => {
  await app.close();
  await assetsApp.close();
  if (previousUploads === undefined) delete process.env.UPLOAD_PATH;
  else process.env.UPLOAD_PATH = previousUploads;
  rmSync(uploads, { recursive: true, force: true });
});

describe('le câblage de production publie une version que les deux routes servent (#23143)', () => {
  it('proposer, approuver, puis lire le manifeste et chacun de ses actifs, sur le volume des téléversements', async () => {
    const manifest = {
      slug: 'chats-de-paris',
      name: 'Chats de Paris',
      description: 'Des chats qui flânent sur les quais.',
      author: 'Studio Minou',
      items: [
        { key: 'bonjour', title: 'Bonjour', emoji: '👋', kind: 'static', asset: 'bonjour.png' },
        { key: 'dodo', title: 'Dodo', emoji: '😴', kind: 'static', asset: 'dodo.png' },
        { key: 'bravo', title: 'Bravo', emoji: '🎉', kind: 'static', asset: 'bravo.png' },
      ],
    };
    const images = { 'bonjour.png': await pngOf(230, 30, 30, 128), 'dodo.png': await pngOf(30, 200, 60, 128), 'bravo.png': await pngOf(40, 40, 220, 128) };

    who = { userId: ALICE, role: 'USER' };
    expect((await app.inject({ method: 'POST', url: '/submissions', ...multipartOf(manifest, images) })).statusCode).toBe(201);
    who = { userId: MODO, role: 'MODERATOR' };
    const approved = await app.inject({ method: 'POST', url: '/chats-de-paris/review', payload: { decision: 'approve' } });
    expect([approved.statusCode, approved.json().data?.status]).toEqual([200, 'approved']);

    const served = await app.inject({ method: 'GET', url: '/chats-de-paris/revisions/1' });
    expect(served.statusCode).toBe(200);
    const reading = readStickerPackRevision(JSON.parse(served.body) as unknown);
    if (!reading.ok) throw new Error(`manifeste refusé : ${JSON.stringify(reading.problems)}`);
    expect(reading.revision.items.map((item) => item.key)).toEqual(['bonjour', 'dodo', 'bravo']);

    for (const variant of reading.revision.items.flatMap((item) => item.variants)) {
      expect(existsSync(join(uploads, STICKER_PACK_ASSET_FOLDER, stickerAssetFile(variant)))).toBe(true);
      const asset = await assetsApp.inject({ method: 'GET', url: `/api/v1/pack-assets/${stickerAssetFile(variant)}` });
      expect([asset.statusCode, sha256Hex(asset.rawPayload)]).toEqual([200, variant.sha256]);
    }
  });
});
