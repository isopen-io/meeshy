/**
 * #26356 — `PUT /user-preferences/conversations/:id { appearance }` accepte une photo OU
 * une vidéo que je viens de déposer pour cela, et dit pourquoi elle ne convient pas. La
 * loi du fichier a sa suite (`services/appearance/__tests__/backgroundMediaGuard.test.ts`) ;
 * ici, ce que la ROUTE répond, range et diffuse. La suite livrée
 * (`conversation-appearance-preferences.test.ts`) reste telle quelle.
 *
 * @jest-environment node
 */
import Fastify from 'fastify';
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import conversationPreferencesRoutes from '../../../routes/conversation-preferences';
import { buildPackIndex } from '../../../services/packs/PackIndex';
import { streamKindsOf, TINY_GIF, TINY_JPEG, writeLoopVideo, writeStoredFile } from '../../helpers/background-media-files';
import { matchesMongoWhere } from '../../helpers/mongo-where';

type Row = Record<string, unknown>;

const ME = '507f1f77bcf86cd799439011';
const CONVERSATION = '507f1f77bcf86cd799439abc';
const PIECE = '507f1f77bcf86cd799439f01';
const DIR = '2026/12/507f1f77bcf86cd799439011';

let uploadRoot: string;
const previousUploadPath = process.env.UPLOAD_PATH;
const absolute = (name: string) => path.join(uploadRoot, DIR, name);

beforeAll(async () => {
  uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'appearance-media-'));
  process.env.UPLOAD_PATH = uploadRoot;
  await writeStoredFile(uploadRoot, `${DIR}/photo.jpg`, TINY_JPEG);
  await writeStoredFile(uploadRoot, `${DIR}/gif.jpg`, TINY_GIF);
  writeLoopVideo(absolute('parlee.mp4'), { seconds: 1, sound: true });
  writeLoopVideo(absolute('longue.mp4'), { seconds: 31, sound: false });
});
afterAll(async () => {
  if (previousUploadPath === undefined) delete process.env.UPLOAD_PATH;
  else process.env.UPLOAD_PATH = previousUploadPath;
  await fs.rm(uploadRoot, { recursive: true, force: true });
});

const upload = (file: string): Row => ({
  id: PIECE, messageId: null, message: null, filePath: `${DIR}/${file}`, mimeType: file.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg', fileSize: 1,
  uploadedBy: ME, isAnonymous: false, isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false,
});

function build(piece: Row | null) {
  const stored: { row: Row | null } = { row: null };
  const emits: Array<{ room: string; payload: any }> = [];
  const prisma = {
    participant: { findFirst: async () => ({ id: 'p1' }) },
    userConversationCategory: { findFirst: async () => null },
    messageAttachment: {
      findUnique: async () => (piece === null ? null : { ...piece }),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        if (piece === null || !matchesMongoWhere(piece, where)) return { count: 0 };
        Object.assign(piece, data);
        return { count: 1 };
      },
    },
    userConversationPreferences: {
      findUnique: async () => stored.row,
      upsert: async ({ create, update }: { create: Row; update: Row & { version?: unknown } }) => {
        stored.row = stored.row
          ? { ...stored.row, ...update, version: (stored.row.version as number) + 1 }
          : { id: 'pref-1', isPinned: false, isMuted: false, mentionsOnly: false, isArchived: false, tags: [], categoryId: null, orderInCategory: null, customName: null, reaction: null, readingMode: 'auto', clearHistoryBefore: null, ...create };
        return { ...stored.row, category: null };
      },
    },
  };
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma as never);
  app.decorate('socketIOHandler', { getManager: () => ({ io: { to: (room: string) => ({ emit: (_event: string, payload: unknown) => emits.push({ room, payload }) }) } }) } as never);
  app.decorate('authenticate', async (request: any) => {
    request.authContext = { isAuthenticated: true, registeredUser: { id: ME, role: 'USER' }, userId: ME };
  });
  return { app, stored, emits };
}

describe('PUT /user-preferences/conversations/:id — un fichier déposé pour le fond (#26356)', () => {
  let env: ReturnType<typeof build>;
  const boot = async (piece: Row | null) => {
    env = build(piece);
    await env.app.register(conversationPreferencesRoutes, { index: buildPackIndex({ registries: [], retained: [], contractItemKeys: () => [] }) });
    await env.app.ready();
  };
  const put = (kind: 'photo' | 'video', veil = 0.3) =>
    env.app.inject({
      method: 'PUT',
      url: `/user-preferences/conversations/${CONVERSATION}`,
      payload: { appearance: { v: 1, background: { kind, attachmentId: PIECE, veil, blur: 0 }, accent: 'corail', animate: true } },
    });

  beforeEach(() => boot(null));
  afterEach(() => env.app.close());

  it('une vidéo que rien ne connaît est refusée comme une photo : 404 ATTACHMENT_NOT_AVAILABLE', async () => {
    const response = await put('video');
    expect(response.statusCode).toBe(404);
    expect(response.json().code).toBe('ATTACHMENT_NOT_AVAILABLE');
    expect(env.stored.row).toBeNull();
    expect(env.emits).toEqual([]);
  });

  it.each([['photo', 'photo.jpg'], ['video', 'parlee.mp4']] as const)('une %s déposée est rangée, marquée et diffusée à mes appareils', async (kind, file) => {
    const piece = upload(file);
    await env.app.close();
    await boot(piece);

    const response = await put(kind);

    expect(response.statusCode).toBe(200);
    expect(response.json().data.appearance).toEqual({ v: 1, background: { kind, attachmentId: PIECE, veil: 0.3, blur: 0 }, accent: 'corail', animate: true });
    expect(env.emits.map((emit) => emit.room)).toEqual([`user:${ME}`]);
    expect(piece.wallpaperConversationId).toBe(CONVERSATION);
    if (kind === 'video') expect(streamKindsOf(absolute(file))).toEqual(['video']);
  });

  it('régler ensuite le voile garde le fichier et avance la version', async () => {
    await env.app.close();
    await boot(upload('photo.jpg'));
    await put('photo');
    const response = await put('photo', 0.6);
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({ version: 2, appearance: { background: { attachmentId: PIECE, veil: 0.6 } } });
  });

  it.each([
    ['trop longue', 'video', 'longue.mp4', 413, 'BACKGROUND_VIDEO_TOO_LONG'],
    ['dans un format qui ne convient pas', 'photo', 'gif.jpg', 415, 'BACKGROUND_MEDIA_UNSUPPORTED'],
  ] as const)('un fichier %s : la réponse porte son code, et rien n’est écrit', async (_label, kind, file, status, code) => {
    const piece = upload(file);
    await env.app.close();
    await boot(piece);

    const response = await put(kind);

    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ success: false, code });
    expect(typeof response.json().message).toBe('string');
    expect(env.stored.row).toBeNull();
    expect(piece.wallpaperConversationId).toBeUndefined();
  });
});
