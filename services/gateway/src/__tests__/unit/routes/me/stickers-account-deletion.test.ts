/**
 * La suppression de compte efface les stickers (#7973, suivi de #7938) :
 * la purge traverse le VRAI `POST /me/stickers` et le VRAI disque
 * (`diskStickerFileStore` à l'écriture, `diskPackFileStore` à la purge),
 * sur un `mkdtemp`. Après la purge, les lignes `UserSticker` et le
 * répertoire `stickers/<userId>/` sont partis — orphelins compris —, le
 * voisin garde tout, et les copies déjà envoyées hors de ce répertoire
 * restent.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import sharp from 'sharp';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { diskStickerFileStore, meStickersRoutes } from '../../../../routes/me/stickers';
import { StickerLibrary } from '../../../../services/stickers/StickerLibrary';
import { memoryStickerDb } from '../../../../services/stickers/__tests__/stickerLibraryMemoryDb';
import { diskPackFileStore, purgePackData, type PackPrivacyDb } from '../../../../services/packs/PackPrivacy';

const ALICE = '507f1f77bcf86cd799439011';
const BOB = '507f1f77bcf86cd799439022';
const NEW_ACCOUNT = '507f1f77bcf86cd799439033';

const appsToClose: FastifyInstance[] = [];
const rootsToRemove: string[] = [];

afterEach(async () => {
  while (appsToClose.length > 0) await appsToClose.pop()?.close();
  while (rootsToRemove.length > 0) await fs.rm(rootsToRemove.pop() as string, { recursive: true, force: true });
});

async function makeWorld() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'meeshy-stickers-purge-'));
  rootsToRemove.push(root);
  return { root, db: memoryStickerDb() };
}
type World = Awaited<ReturnType<typeof makeWorld>>;

async function buildApp(world: World, userId: string) {
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(multipart);
  app.decorate('prisma', world.db.prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = {
      type: 'user',
      isAuthenticated: true,
      isAnonymous: false,
      userId,
      registeredUser: { id: userId, role: 'USER' },
    };
  });
  await app.register(meStickersRoutes, {
    library: new StickerLibrary({ prisma: world.db.prisma, files: diskStickerFileStore(world.root) }),
  });
  await app.ready();
  appsToClose.push(app);
  return app;
}

/** Seules `userSticker` et `userStickerCitation` sont réelles ; les autres tables de packs sont vides. */
function packPrivacyDb(world: World): PackPrivacyDb {
  const empty = {
    findMany: async () => [],
    findFirst: async () => null,
    findUnique: async () => null,
    count: async () => 0,
    updateMany: async () => ({ count: 0 }),
    deleteMany: async () => ({ count: 0 }),
  };
  return {
    userSticker: world.db.prisma.userSticker,
    userStickerCitation: world.db.prisma.userStickerCitation,
    userStickerPack: empty,
    stickerPack: empty,
    stickerPackItem: empty,
    userPackOwnership: empty,
    communityAppearancePack: empty,
    lensPack: empty,
    lensPackAsset: empty,
    partnerProfile: empty,
    lensUsageDaily: empty,
  } as unknown as PackPrivacyDb;
}

function multipartBody(bytes: Buffer, fields: Record<string, string> = {}) {
  const boundary = '----meeshy-sticker';
  const head = Object.entries(fields)
    .map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
    .join('');
  const payload = Buffer.concat([
    Buffer.from(
      `${head}--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="pasted.png"\r\nContent-Type: image/png\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const png = (red: number) =>
  sharp({ create: { width: 80, height: 40, channels: 4, background: { r: red, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();

async function createSticker(app: FastifyInstance, red: number) {
  const res = await app.inject({ method: 'POST', url: '/stickers', ...multipartBody(await png(red), { origin: 'paste' }) });
  expect(res.statusCode).toBe(201);
  return res.json().data as { id: string; fileUrl: string };
}

async function listIds(app: FastifyInstance): Promise<string[]> {
  const res = await app.inject({ method: 'GET', url: '/stickers' });
  expect(res.statusCode).toBe(200);
  return (res.json().data as { id: string }[]).map((sticker) => sticker.id);
}

describe('suppression de compte — les stickers (#7973)', () => {
  it('après la purge, un compte neuf ne voit rien, les lignes sont vides et le répertoire n’existe plus', async () => {
    const world = await makeWorld();
    const alice = await buildApp(world, ALICE);
    const created = await createSticker(alice, 1);
    expect(await listIds(alice)).toEqual([created.id]);
    expect(world.db.rows).toHaveLength(1);

    // Un sticker retiré et cité part aussi : la purge ne filtre pas sur `deletedAt`.
    const row = world.db.rows[0]!;
    row.deletedAt = new Date('2026-12-28T10:00:00.000Z');
    world.db.citations.push({
      id: 'citation-purge-1',
      stickerId: created.id,
      subject: 'message:m1',
      conversationId: 'cv1',
      messageId: 'm1',
    });

    // Un orphelin sans ligne, dans le répertoire du compte, part avec lui.
    const orphanPath = path.join(world.root, 'stickers', ALICE, 'orphelin.png');
    await fs.writeFile(orphanPath, Buffer.from('orphelin'));
    // Une copie déjà envoyée, hors de `stickers/<userId>/`, reste.
    const datedPath = path.join(world.root, 'uploads', '2026-12-28', 'copie.webp');
    await fs.mkdir(path.dirname(datedPath), { recursive: true });
    await fs.writeFile(datedPath, Buffer.from('copie'));

    const summary = await purgePackData(packPrivacyDb(world), ALICE, { files: diskPackFileStore(world.root) });

    expect(summary.libraryDeleted).toBe(1);
    expect(summary.filesDeleted).toBeGreaterThanOrEqual(1);
    expect(world.db.rows).toEqual([]);
    expect(world.db.citations).toEqual([]);
    await expect(fs.stat(path.join(world.root, 'stickers', ALICE))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(orphanPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(datedPath)).resolves.toBeDefined();

    const fresh = await buildApp(world, NEW_ACCOUNT);
    expect(await listIds(fresh)).toEqual([]);
  });

  it('le voisin garde sa ligne, son fichier et son répertoire', async () => {
    const world = await makeWorld();
    const alice = await buildApp(world, ALICE);
    const bob = await buildApp(world, BOB);
    await createSticker(alice, 2);
    const bobSticker = await createSticker(bob, 3);
    const bobRow = world.db.rows.find((r) => r.userId === BOB)!;
    expect(bobRow.filePath).toBeDefined();

    await purgePackData(packPrivacyDb(world), ALICE, { files: diskPackFileStore(world.root) });

    expect(world.db.rows.map((r) => r.userId)).toEqual([BOB]);
    await expect(fs.stat(path.join(world.root, String(bobRow.filePath)))).resolves.toBeDefined();
    const bobDirectory = await fs.stat(path.join(world.root, 'stickers', BOB));
    expect(bobDirectory.isDirectory()).toBe(true);
    expect(await listIds(bob)).toEqual([bobSticker.id]);
    expect(await listIds(alice)).toEqual([]);
  });

  it('rejouer la purge, ou purger un compte sans répertoire, n’est pas une erreur', async () => {
    const world = await makeWorld();
    const alice = await buildApp(world, ALICE);
    await createSticker(alice, 4);

    await purgePackData(packPrivacyDb(world), ALICE, { files: diskPackFileStore(world.root) });
    await expect(fs.stat(path.join(world.root, 'stickers', ALICE))).rejects.toMatchObject({ code: 'ENOENT' });

    const second = await purgePackData(packPrivacyDb(world), ALICE, { files: diskPackFileStore(world.root) });
    expect(second).toEqual({
      choicesDeleted: 0,
      libraryDeleted: 0,
      submissionsDeleted: 0,
      publishedAnonymized: 0,
      filesDeleted: 0,
      ownershipsDeleted: 0,
      partnerProfilesDeleted: 0,
    });

    const neverExisted = await purgePackData(packPrivacyDb(world), NEW_ACCOUNT, { files: diskPackFileStore(world.root) });
    expect(neverExisted).toEqual(second);
    await expect(fs.stat(path.join(world.root, 'stickers', NEW_ACCOUNT))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('un identifiant hors forme ne fait supprimer ni lignes ni répertoires', async () => {
    const world = await makeWorld();
    const alice = await buildApp(world, ALICE);
    const bob = await buildApp(world, BOB);
    await createSticker(alice, 5);
    await createSticker(bob, 6);

    const summary = await purgePackData(packPrivacyDb(world), '../stickers', { files: diskPackFileStore(world.root) });

    expect(summary.filesDeleted).toBe(0);
    expect(world.db.rows).toHaveLength(2);
    await expect(fs.stat(path.join(world.root, 'stickers', ALICE))).resolves.toBeDefined();
    await expect(fs.stat(path.join(world.root, 'stickers', BOB))).resolves.toBeDefined();
  });
});
