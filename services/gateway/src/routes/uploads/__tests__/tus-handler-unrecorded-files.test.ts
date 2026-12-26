/**
 * Un téléversement dont la ligne ne s'écrit pas ne laisse RIEN sur le disque ;
 * une fois la ligne écrite, aucun échec n'efface ses fichiers (#26476).
 *
 * `sharp` et le disque sont réels : ce sont les rendus produits qui prouvent
 * que l'effacement les atteint aussi.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { createHash } from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import { LIVE_SID, liveSession } from '../../../services/auth/__tests__/live-session-double';

type CapturedTusOptions = {
  onUploadCreate: (req: unknown, upload: unknown) => Promise<{ metadata?: Record<string, string> }>;
  onUploadFinish: (req: unknown, upload: unknown) => Promise<{ status_code?: number }>;
};

const tus: { options: CapturedTusOptions | null; handle: () => Promise<void> } = { options: null, handle: async () => undefined };
const mockTus = tus;

jest.mock('@tus/server', () => ({
  Server: class MockTusServer {
    constructor(options: CapturedTusOptions) { mockTus.options = options; }
    handle() { return mockTus.handle(); }
  },
}));
jest.mock('@tus/file-store', () => ({ FileStore: class MockFileStore {} }));
jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
}));

const USER_ID = '507f1f77bcf86cd799439011';
const ENV = { JWT_SECRET: process.env.JWT_SECRET, UPLOAD_PATH: process.env.UPLOAD_PATH };
const DATABASE_DOWN = new Error('primary stepped down');

type Table = { readonly create: () => Promise<{ id: string }>; readonly findFirst: () => Promise<{ id: string } | null> };
const absent = async () => null;
const refusing: Table = { create: async () => { throw DATABASE_DOWN; }, findFirst: absent };

const prismaWith = (table: Partial<Table>) => {
  const rows: Table = { create: async () => ({ id: 'ligne' }), findFirst: absent, ...table };
  return {
    participant: { findFirst: absent },
    messageAttachment: rows,
    postMedia: rows,
    userSession: { findFirst: async () => liveSession(), update: () => Promise.resolve() },
  };
};

const photo = () => sharp({ create: { width: 2400, height: 1600, channels: 3, background: { r: 10, g: 120, b: 220 } } }).jpeg().toBuffer();

let uploadDir: string;

async function upload(params: { readonly table?: Partial<Table>; readonly metadata: Record<string, string>; readonly bytes: Buffer; readonly quota?: () => Promise<void> }) {
  jest.resetModules();
  if (params.quota) {
    const quota = await import('../../../services/attachments/upload-quota');
    jest.spyOn(quota, 'createUploadQuota').mockReturnValue({ check: async () => ({ allowed: true }), record: params.quota } as never);
  }
  const { registerTusRoutes } = await import('../tus-handler');
  await registerTusRoutes({ prisma: prismaWith(params.table ?? {}), addContentTypeParser: jest.fn(), route: jest.fn() } as never);
  const authorization = `Bearer ${jwt.sign({ userId: USER_ID, sid: LIVE_SID }, process.env.JWT_SECRET!)}`;
  const headers = { get: (name: string) => (name.toLowerCase() === 'authorization' ? authorization : undefined) };
  const size = params.bytes.length;
  const created = await tus.options!.onUploadCreate({ headers }, { metadata: params.metadata, size });
  await fs.mkdir(path.join(uploadDir, '.tus-resumable'), { recursive: true });
  await fs.writeFile(path.join(uploadDir, '.tus-resumable', 'envoi'), params.bytes);
  return tus.options!.onUploadFinish({ headers }, { id: 'envoi', metadata: created.metadata, size, storage: undefined });
}

async function storedFiles(): Promise<string[]> {
  const now = new Date();
  return fs.readdir(path.join(uploadDir, String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), USER_ID)).catch(() => []);
}

const image = (context: Record<string, string> = {}) => ({ filename: 'photo.jpg', filetype: 'image/jpeg', ...context });

beforeEach(async () => {
  uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tus-unrecorded-'));
  process.env.JWT_SECRET = 'test-secret-tus-unrecorded';
  process.env.UPLOAD_PATH = uploadDir;
});
afterEach(async () => {
  jest.restoreAllMocks();
  await fs.rm(uploadDir, { recursive: true, force: true });
  Object.entries(ENV).forEach(([name, value]) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; });
});

describe('un téléversement dont la ligne ne s’écrit pas', () => {
  it.each([
    ['une pièce de message', {}],
    ['un média de publication', { uploadcontext: 'post' }],
  ])('%s : ni le fichier ni ses rendus ne restent', async (_, context) => {
    await expect(upload({ table: refusing, metadata: image(context), bytes: await photo() })).rejects.toBe(DATABASE_DOWN);
    expect(await storedFiles()).toEqual([]);
  });

  it('une pièce chiffrée de bout en bout : le blob ne reste pas', async () => {
    const bytes = Buffer.from('octets chiffrés');
    const metadata = { uploadcontext: 'e2ee-attachment', digest: createHash('sha256').update(bytes).digest('base64') };
    await expect(upload({ table: refusing, metadata, bytes })).rejects.toBe(DATABASE_DOWN);
    expect(await storedFiles()).toEqual([]);
  });

  it('garde les fichiers voisins du même dossier', async () => {
    const now = new Date();
    const directory = path.join(uploadDir, String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), USER_ID);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'photo_0f8fad5b-d9cb-469f-a165-70867728950e.jpg'), 'voisin');
    await expect(upload({ table: refusing, metadata: image(), bytes: await photo() })).rejects.toBe(DATABASE_DOWN);
    expect(await storedFiles()).toEqual(['photo_0f8fad5b-d9cb-469f-a165-70867728950e.jpg']);
  });
});

describe('un fichier qu’une ligne nomme, ou pourrait nommer, ne s’efface pas', () => {
  it('l’écriture rend une erreur alors que la ligne existe', async () => {
    const table = { ...refusing, findFirst: async () => ({ id: 'ligne' }) };
    await expect(upload({ table, metadata: image(), bytes: await photo() })).rejects.toBe(DATABASE_DOWN);
    expect(await storedFiles()).not.toEqual([]);
  });

  it('la base ne répond plus à la relecture : dans le doute, le fichier reste', async () => {
    const table = { ...refusing, findFirst: async () => { throw DATABASE_DOWN; } };
    await expect(upload({ table, metadata: image(), bytes: await photo() })).rejects.toBe(DATABASE_DOWN);
    expect(await storedFiles()).not.toEqual([]);
  });

  it('un échec APRÈS la ligne', async () => {
    const quota = async () => { throw new Error('quota injoignable'); };
    await expect(upload({ metadata: image(), bytes: await photo(), quota })).rejects.toThrow('quota injoignable');
    expect(await storedFiles()).not.toEqual([]);
  });
});

describe('le serveur TUS rejette hors de sa propre gestion', () => {
  it('la réponse se ferme en 500, sans rejet détaché', async () => {
    tus.handle = async () => { throw new Error('magasin illisible'); };
    const route = jest.fn<(options: { handler: (request: unknown, reply: unknown) => unknown }) => void>();
    jest.resetModules();
    const { registerTusRoutes } = await import('../tus-handler');
    await registerTusRoutes({ prisma: prismaWith({}), addContentTypeParser: jest.fn(), route } as never);
    const answers = await Promise.all(route.mock.calls.map(async ([{ handler }]) => {
      const raw = { headersSent: false, writableEnded: false, statusCode: 200, end: jest.fn() };
      handler({ raw: {} }, { raw });
      await new Promise((resolve) => { setImmediate(resolve); });
      return { status: raw.statusCode, ended: raw.end.mock.calls.length };
    }));
    tus.handle = async () => undefined;
    expect(answers).toEqual([{ status: 500, ended: 1 }, { status: 500, ended: 1 }]);
  });
});
