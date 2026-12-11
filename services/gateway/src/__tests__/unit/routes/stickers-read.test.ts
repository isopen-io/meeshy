/**
 * `GET /api/v1/stickers/:id` et `GET /api/v1/stickers/file/:token` (#23143, #23150, G3b) — un sticker de
 * bibliothèque ne se lit que par qui le voit cité, par une adresse signée COURTE, `Cache-Control: private`.
 *
 * Traversés par le VRAI sérialiseur, la VRAIE signature et la VRAIE porte (`UserStickerReader`). La loi de
 * lecture est injectée ici — ses propres témoins sont dans `userStickerReadAccess.test.ts` — pour prouver
 * qu'elle est REJOUÉE à chaque requête de fichier, et que tout refus a la forme d'un identifiant inconnu.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { stickersRoutes } from '../../../routes/stickers';
import { StickerLibrary } from '../../../services/stickers/StickerLibrary';
import { UserStickerReader, type StickerReadLaw } from '../../../services/stickers/UserStickerReader';
import type { StickerReader } from '../../../services/stickers/stickerFileSignature';
import { memoryStickerDb, memoryStickerFiles } from '../../../services/stickers/__tests__/stickerLibraryMemoryDb';

const ALICE = '68b0000000000000000000a1';
const BOB = '68b0000000000000000000b2';
const GUEST = '68b0000000000000000000c3';
const PUBLIC_ID = '0123456789abcdef0123456789abcdef';
const FILE = `stickers/${ALICE}/x.webp`;
const BYTES = Buffer.from('RIFF....WEBPVP8L', 'latin1');
const KEY = Buffer.alloc(32, 3);

type Caller = { readonly userId: string } | { readonly guest: string } | { readonly unauthenticated: true };

async function buildApp(seed: { readonly hidden?: boolean; readonly withKey?: boolean } = {}) {
  const db = memoryStickerDb();
  const disk = memoryStickerFiles();
  db.rows.push({
    id: '68b00000000000000000aa01', userId: ALICE, publicId: PUBLIC_ID, contentHash: 'h', mimeType: 'image/webp', filePath: FILE,
    width: 512, height: 480, animated: false, name: 'Mon chat', description: 'secret', sourceKey: `sha256:${'a'.repeat(64)}`,
    lastUsedAt: new Date(0), createdAt: new Date(0), deletedAt: null, moderationHiddenAt: seed.hidden ? new Date(0) : null,
  });
  await disk.files.write(FILE, BYTES);
  const allowed = new Set<string>([`u${ALICE}`]);
  const law = jest.fn<StickerReadLaw>(async ({ sticker, reader }) =>
    !sticker.moderationHiddenAt && allowed.has(reader.kind === 'user' ? `u${reader.userId}` : `p${reader.participantId}`),
  );
  const reader = new UserStickerReader({
    prisma: db.prisma,
    law,
    keys: () => ({ current: seed.withKey === false ? null : KEY, previous: null }),
    readFile: async (path) => disk.stored.get(path) ?? null,
  });
  const caller: { current: Caller } = { current: { userId: ALICE } };
  const app: FastifyInstance = Fastify({ logger: false });
  app.decorate('prisma', db.prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    const who = caller.current;
    if ('unauthenticated' in who) return reply.code(401).send({ success: false, error: 'Authentication required', code: 'UNAUTHORIZED' });
    (request as unknown as Record<string, unknown>).authContext =
      'guest' in who
        ? { type: 'anonymous', isAuthenticated: true, isAnonymous: true, userId: who.guest, participantId: who.guest }
        : { type: 'user', isAuthenticated: true, isAnonymous: false, userId: who.userId, registeredUser: { id: who.userId, role: 'USER' } };
  });
  await app.register(stickersRoutes, { library: new StickerLibrary({ prisma: db.prisma, files: disk.files }), reader });
  await app.ready();
  return {
    app,
    db,
    law,
    as: (who: Caller) => void (caller.current = who),
    allow: (reader: StickerReader) => void allowed.add(reader.kind === 'user' ? `u${reader.userId}` : `p${reader.participantId}`),
    forbid: (reader: StickerReader) => void allowed.delete(reader.kind === 'user' ? `u${reader.userId}` : `p${reader.participantId}`),
  };
}

const read = (app: FastifyInstance, id = PUBLIC_ID) => app.inject({ method: 'GET', url: `/${id}` });
const fileAt = (app: FastifyInstance, url: string) => app.inject({ method: 'GET', url: url.replace('/api/v1/stickers', '') });

describe('GET /stickers/:id', () => {
  it('remet au propriétaire une adresse signée, private, sans nom, description ni source', async () => {
    const { app } = await buildApp();

    const res = await read(app);

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const data = res.json().data;
    expect(Object.keys(data).sort()).toEqual(['animated', 'expiresAt', 'height', 'id', 'mimeType', 'url', 'width']);
    expect(data).toMatchObject({ id: PUBLIC_ID, mimeType: 'image/webp', width: 512, height: 480, animated: false });
    expect(data.url).toMatch(/^\/api\/v1\/stickers\/file\/[0-9a-f]{32}\.u[0-9a-f]{24}\.\d+\.[A-Za-z0-9_-]{22}$/);
    expect(JSON.stringify(res.json())).not.toContain('secret');
    expect(JSON.stringify(res.json())).not.toContain(FILE);
    await app.close();
  });

  it('rend à un non-membre le même 404 qu’à un identifiant inconnu, sans fuite d’existence', async () => {
    const { app, as } = await buildApp();

    as({ userId: BOB });
    const refused = await read(app);
    const unknown = await read(app, 'f'.repeat(32));

    expect(refused.statusCode).toBe(404);
    expect(refused.json()).toEqual(unknown.json());
    await app.close();
  });

  it('sert l’invité de lien que la loi admet, par sa participation', async () => {
    const { app, as, allow, law } = await buildApp();
    allow({ kind: 'participant', participantId: GUEST });

    as({ guest: GUEST });
    const res = await read(app);

    expect(res.statusCode).toBe(200);
    expect(res.json().data.url).toContain(`.p${GUEST}.`);
    expect(law).toHaveBeenLastCalledWith(expect.objectContaining({ reader: { kind: 'participant', participantId: GUEST } }));
    await app.close();
  });

  it('ne sert pas un sticker masqué par la modération, même à son propriétaire', async () => {
    const { app } = await buildApp({ hidden: true });

    expect((await read(app)).statusCode).toBe(404);
    await app.close();
  });

  it('refuse de servir sans clé de signature : aucune adresse nue de repli (503)', async () => {
    const { app } = await buildApp({ withKey: false });

    const res = await read(app);

    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('STICKER_SIGNING_UNAVAILABLE');
    await app.close();
  });

  it('refuse un identifiant malformé', async () => {
    const { app } = await buildApp();

    expect((await read(app, 'pas-un-id')).statusCode).toBe(400);
    await app.close();
  });

  it('exige une authentification', async () => {
    const { app, as } = await buildApp();

    as({ unauthenticated: true });
    expect((await read(app)).statusCode).toBe(401);
    await app.close();
  });
});

describe('GET /stickers/file/:token', () => {
  it('sert les octets de l’adresse, private et bornés par son échéance', async () => {
    const { app } = await buildApp();
    const { url } = (await read(app)).json().data;

    const res = await fileAt(app, url);

    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(BYTES)).toBe(true);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers['cache-control']).toMatch(/^private, max-age=\d+$/);
    expect(Number(String(res.headers['cache-control']).split('=')[1])).toBeLessThanOrEqual(15 * 60);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    await app.close();
  });

  it('rejoue la loi : une adresse remise avant un départ ne sert plus rien', async () => {
    const { app, as, allow, forbid } = await buildApp();
    allow({ kind: 'user', userId: BOB });
    as({ userId: BOB });
    const { url } = (await read(app)).json().data;

    forbid({ kind: 'user', userId: BOB });
    const res = await fileAt(app, url);

    expect(res.statusCode).toBe(404);
    await app.close();
  });

  it('refuse une adresse falsifiée ou étrangère', async () => {
    const { app } = await buildApp();
    const { url } = (await read(app)).json().data as { url: string };
    const borrowed = url.replace(`.u${ALICE}.`, `.u${BOB}.`);

    expect((await fileAt(app, borrowed)).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/file/abc' })).statusCode).toBe(404);
    await app.close();
  });

  it('refuse une adresse expirée', async () => {
    const { app } = await buildApp();
    const { url, expiresAt } = (await read(app)).json().data as { url: string; expiresAt: string };
    jest.useFakeTimers({ now: Date.parse(expiresAt) + 1000, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask', 'clearTimeout', 'clearInterval'] });
    try {
      const res = await fileAt(app, url);
      expect(res.statusCode).toBe(404);
    } finally {
      jest.useRealTimers();
    }
    await app.close();
  });

  it('ne sert plus rien quand la ligne a été purgée avec le compte', async () => {
    const { app, db } = await buildApp();
    const { url } = (await read(app)).json().data;

    db.rows.splice(0, db.rows.length);

    expect((await fileAt(app, url)).statusCode).toBe(404);
    expect((await read(app)).statusCode).toBe(404);
    await app.close();
  });
});
