/**
 * `/api/v1/stickers` (#23143, #23150) — la bibliothèque par référence, traversée par le VRAI multipart, le
 * VRAI portail des actifs et le VRAI sérialiseur : un schéma de réponse qui oublierait l'identifiant opaque
 * le supprimerait en silence, et c'est ce que ces témoins lisent.
 *
 * @jest-environment node
 */
import { createHash } from 'node:crypto';
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import sharp from 'sharp';
import { STICKER_LIMITS, isStickerPublicId } from '@meeshy/shared/types/sticker-definition';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { stickersRoutes } from '../../../routes/stickers';
import { StickerLibrary } from '../../../services/stickers/StickerLibrary';
import type { StickerAssetGate } from '../../../services/stickers/stickerAssetGate';
import { StickerImageConverterUnavailableError } from '../../../services/stickers/stickerImage';
import { memoryStickerDb, memoryStickerFiles } from '../../../services/stickers/__tests__/stickerLibraryMemoryDb';

const ALICE = '68b0000000000000000000a1';
const BOB = '68b0000000000000000000b2';

type Caller = { readonly userId: string } | { readonly anonymous: true } | { readonly unauthenticated: true };

async function buildApp(options: { readonly gate?: StickerAssetGate } = {}) {
  const db = memoryStickerDb();
  const disk = memoryStickerFiles();
  const caller: { current: Caller } = { current: { userId: ALICE } };
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(multipart);
  app.decorate('prisma', db.prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    const who = caller.current;
    if ('unauthenticated' in who) return reply.code(401).send({ success: false, error: 'Authentication required', code: 'UNAUTHORIZED' });
    (request as unknown as Record<string, unknown>).authContext =
      'anonymous' in who
        ? { type: 'anonymous', isAuthenticated: true, isAnonymous: true, userId: 'p1', participantId: 'p1' }
        : { type: 'user', isAuthenticated: true, isAnonymous: false, userId: who.userId, registeredUser: { id: who.userId, role: 'USER' } };
  });
  await app.register(stickersRoutes, { library: new StickerLibrary({ prisma: db.prisma, files: disk.files, ...(options.gate ? { gate: options.gate } : {}) }) });
  await app.ready();
  const as = (who: Caller) => {
    caller.current = who;
  };
  return { app, as, ...db, ...disk };
}

const png = (red: number) =>
  sharp({ create: { width: 80, height: 40, channels: 4, background: { r: red, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();

const sourceOf = (bytes: Buffer) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

function multipartBody(bytes: Buffer | null, fields: Record<string, string> = {}) {
  const boundary = '----meeshy-sticker-ref';
  const head = Object.entries(fields)
    .map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
    .join('');
  const file =
    bytes === null
      ? []
      : [
          Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="genmoji.png"\r\nContent-Type: image/png\r\n\r\n`),
          bytes,
          Buffer.from('\r\n'),
        ];
  const payload = Buffer.concat([Buffer.from(head), ...file, Buffer.from(`--${boundary}--\r\n`)]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const resolve = (app: FastifyInstance, sourceKey: string) => app.inject({ method: 'POST', url: '/resolve', payload: { sourceKey } });

async function upload(app: FastifyInstance, bytes: Buffer, fields: Record<string, string> = {}) {
  return app.inject({ method: 'POST', url: '/', ...multipartBody(bytes, { sourceKey: sourceOf(bytes), ...fields }) });
}

describe('POST /stickers/resolve', () => {
  it('rend { id: null } pour une source inconnue', async () => {
    const { app } = await buildApp();

    const res = await resolve(app, `sha256:${'c'.repeat(64)}`);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { id: null } });
    await app.close();
  });

  it('rend l’identifiant opaque d’une source déjà rangée', async () => {
    const { app } = await buildApp();
    const bytes = await png(1);
    const created = await upload(app, bytes);

    const res = await resolve(app, sourceOf(bytes));

    expect(res.json().data).toEqual({ id: created.json().data.id });
    await app.close();
  });

  it('rend null pour la source d’un autre compte, exactement comme pour une source inconnue', async () => {
    const { app, as } = await buildApp();
    const bytes = await png(2);
    await upload(app, bytes);

    as({ userId: BOB });
    const res = await resolve(app, sourceOf(bytes));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { id: null } });
    await app.close();
  });

  it('refuse une clé de source sans l’une des deux formes', async () => {
    const { app } = await buildApp();

    const res = await resolve(app, `sha256:${'C'.repeat(64)}`);

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_ERROR');
    await app.close();
  });

  it('refuse un invité de lien et un appel sans authentification', async () => {
    const { app, as } = await buildApp();

    as({ anonymous: true });
    const anonymous = await resolve(app, `sha256:${'c'.repeat(64)}`);
    as({ unauthenticated: true });
    const nobody = await resolve(app, `sha256:${'c'.repeat(64)}`);

    expect(anonymous.statusCode).toBe(403);
    expect(anonymous.json().code).toBe('REGISTERED_USER_REQUIRED');
    expect(nobody.statusCode).toBe(401);
    await app.close();
  });
});

describe('POST /stickers', () => {
  it('range une source neuve et rend son identifiant opaque avec la définition entière', async () => {
    const { app, stored } = await buildApp();
    const bytes = await png(3);

    const res = await upload(app, bytes, { origin: 'paste', description: 'Un chat qui fait la fête' });

    expect(res.statusCode).toBe(201);
    const { id, sticker } = res.json().data;
    expect(isStickerPublicId(id)).toBe(true);
    expect(sticker).toMatchObject({ publicId: id, sourceKey: sourceOf(bytes), mimeType: 'image/webp', origin: 'paste', description: 'Un chat qui fait la fête' });
    expect(Object.keys(sticker).sort()).toEqual(
      [
        'animated', 'createdAt', 'description', 'fileUrl', 'height', 'id', 'lastUsedAt', 'mimeType', 'name', 'origin', 'publicId', 'sha256',
        'sizeBytes', 'sourceKey', 'width',
      ].sort(),
    );
    expect(stored.has(sticker.fileUrl)).toBe(true);
    await app.close();
  });

  it('la même source téléversée deux fois rend le même identifiant, en 200', async () => {
    const { app, rows } = await buildApp();
    const bytes = await png(4);

    const first = await upload(app, bytes);
    const again = await upload(app, bytes);

    expect(again.statusCode).toBe(200);
    expect(again.json().data.id).toBe(first.json().data.id);
    expect(rows).toHaveLength(1);
    await app.close();
  });

  it('refuse un téléversement sans clé de source, ou sans fichier', async () => {
    const { app } = await buildApp();
    const bytes = await png(5);

    const keyless = await app.inject({ method: 'POST', url: '/', ...multipartBody(bytes) });
    const fileless = await app.inject({ method: 'POST', url: '/', ...multipartBody(null, { sourceKey: sourceOf(bytes) }) });

    expect(keyless.statusCode).toBe(400);
    expect(fileless.statusCode).toBe(400);
    await app.close();
  });

  it('ce qui n’est pas une image rend 415', async () => {
    const { app, rows } = await buildApp();

    const res = await app.inject({ method: 'POST', url: '/', ...multipartBody(Buffer.from('%PDF-1.7'), { sourceKey: `sha256:${'d'.repeat(64)}` }) });

    expect(res.statusCode).toBe(415);
    expect(res.json().code).toBe('STICKER_NOT_AN_IMAGE');
    expect(rows).toHaveLength(0);
    await app.close();
  });

  it('une bibliothèque pleine rend 409', async () => {
    const { app, rows } = await buildApp();
    rows.push(
      ...[...Array(STICKER_LIMITS.maxCount)].map((_, i) => ({
        id: `68b0000000000099${String(i).padStart(8, '0')}`,
        userId: ALICE,
        contentHash: `hash-${i}`,
        lastUsedAt: new Date(0),
      })),
    );

    const res = await upload(app, await png(6));

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('STICKER_LIBRARY_FULL');
    await app.close();
  });

  it('refuse un invité de lien', async () => {
    const { app, as } = await buildApp();

    as({ anonymous: true });
    const res = await upload(app, await png(7));

    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it('la source d’un sticker retiré par la modération rend 409, sans le ressusciter', async () => {
    const { app, rows } = await buildApp();
    const bytes = await png(10);
    await upload(app, bytes);
    rows[0] = { ...rows[0]!, moderationHiddenAt: new Date() };

    const res = await upload(app, bytes);

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('STICKER_WITHDRAWN');
    expect(rows).toHaveLength(1);
    await app.close();
  });

  it('une source plus lourde que la borne rend 413, sans rien écrire', async () => {
    const { app, rows, stored } = await buildApp();

    const res = await upload(app, Buffer.alloc(STICKER_LIMITS.maxSourceBytes + 1, 1));

    expect(res.statusCode).toBe(413);
    expect(res.json().code).toBe('STICKER_TOO_LARGE');
    expect(rows).toHaveLength(0);
    expect(stored.size).toBe(0);
    await app.close();
  });

  it('une image que le portail ne sait pas ramener au format d’un sticker rend 422', async () => {
    const tooComplex: StickerAssetGate = async () => ({ ok: false, format: null, refusals: [{ reason: 'too-complex', path: '' }] });
    const { app, rows } = await buildApp({ gate: tooComplex });

    const res = await upload(app, await png(11));

    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('STICKER_NOT_CONVERTIBLE');
    expect(rows).toHaveLength(0);
    await app.close();
  });

  it('une conversion absente de la machine rend 503 : une panne, jamais le refus de l’image', async () => {
    const { app, rows } = await buildApp({
      gate: async () => {
        throw new StickerImageConverterUnavailableError(new Error('ENOENT'));
      },
    });

    const res = await upload(app, await png(12));

    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('STICKER_CONVERTER_UNAVAILABLE');
    expect(rows).toHaveLength(0);
    await app.close();
  });
});

describe('DELETE /stickers/:id', () => {
  it('retire un sticker de la bibliothèque : il n’est plus résolu, et un second retrait rend 404', async () => {
    const { app } = await buildApp();
    const bytes = await png(8);
    const { id } = (await upload(app, bytes)).json().data;

    const removed = await app.inject({ method: 'DELETE', url: `/${id}` });
    const again = await app.inject({ method: 'DELETE', url: `/${id}` });

    expect(removed.statusCode).toBe(200);
    expect(removed.json().data).toEqual({ id, removed: true });
    expect((await resolve(app, sourceOf(bytes))).json().data).toEqual({ id: null });
    expect(again.statusCode).toBe(404);
    await app.close();
  });

  it('le sticker d’un autre compte rend le même 404 qu’un sticker inconnu', async () => {
    const { app, as } = await buildApp();
    const { id } = (await upload(app, await png(9))).json().data;

    as({ userId: BOB });
    const res = await app.inject({ method: 'DELETE', url: `/${id}` });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('STICKER_NOT_FOUND');
    await app.close();
  });

  it('refuse un identifiant qui n’est pas opaque', async () => {
    const { app } = await buildApp();

    const res = await app.inject({ method: 'DELETE', url: '/68b0000000000000000000a1' });

    expect(res.statusCode).toBe(400);
    await app.close();
  });
});
