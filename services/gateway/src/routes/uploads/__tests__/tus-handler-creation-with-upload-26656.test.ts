/**
 * `POST /api/v1/uploads` avec les octets du fichier (`creation-with-upload`,
 * tus 1.0) — #26656.
 *
 * iOS envoie ainsi tout fichier de 4 Mo au plus : une requête au lieu de deux.
 * Les autres suites de `tus-handler` doublent `@tus/server` et n'exercent que
 * les crochets ; celle-ci monte le VRAI serveur tus derrière une vraie route
 * Fastify, parce que ce qu'elle garde est la chaîne : corps non consommé par
 * Fastify, création, réception et clôture dans la même requête.
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import jwt from 'jsonwebtoken';
import fastify, { type FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { LIVE_SID, liveSession } from '../../../services/auth/__tests__/live-session-double';

// `@tus/*` est publié en ESM seul, que le chargeur de jest refuse et que celui de Node accepte. Jest remplace la classe
// `Module` par une sous-classe : sa classe mère est la vraie, avec le `createRequire` de Node.
const mockNativeRequire = (id: string) =>
  Object.getPrototypeOf(jest.requireActual<object>('module')).createRequire(`${process.cwd()}/package.json`)(id);

jest.mock('@tus/server', () => mockNativeRequire('@tus/server'));
jest.mock('@tus/file-store', () => mockNativeRequire('@tus/file-store'));

jest.mock('../../../services/attachments/ThumbHashGenerator', () => ({
  ThumbHashGenerator: { generate: jest.fn(async () => null) },
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
}));

const JWT_SECRET = 'test-secret-tus-creation-with-upload';
const ORIGINAL_JWT_SECRET = process.env.JWT_SECRET;
const ORIGINAL_UPLOAD_PATH = process.env.UPLOAD_PATH;
const USER_ID = '507f1f77bcf86cd799439011';

function buildFakePrisma() {
  return {
    participant: { findFirst: jest.fn(async () => null) },
    conversationShareLink: { findUnique: jest.fn(async () => null) },
    messageAttachment: { create: jest.fn(async () => ({ id: 'created-attachment' })) },
    postMedia: { create: jest.fn(async () => ({ id: 'created-post-media' })) },
    userSession: {
      findFirst: jest.fn(async () => liveSession()),
      update: jest.fn(() => ({ catch: jest.fn() })),
    },
  };
}

const metadata = (entries: Record<string, string>) =>
  Object.entries(entries).map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`).join(',');

const photo = () =>
  sharp({ create: { width: 40, height: 20, channels: 3, background: { r: 5, g: 6, b: 7 } } }).jpeg().toBuffer();

describe("POST /api/v1/uploads — un petit fichier part avec l'ouverture de sa session (#26656)", () => {
  let uploadDir: string;
  let app: FastifyInstance;
  let prisma: ReturnType<typeof buildFakePrisma>;
  let origin: string;

  beforeEach(async () => {
    uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tus-creation-with-upload-'));
    process.env.JWT_SECRET = JWT_SECRET;
    process.env.UPLOAD_PATH = uploadDir;
    prisma = buildFakePrisma();
    app = fastify();
    app.decorate('prisma', prisma as any);
    let register!: typeof import('../tus-handler').registerTusRoutes;
    jest.isolateModules(() => {
      register = require('../tus-handler').registerTusRoutes;
    });
    await register(app);
    origin = await app.listen({ port: 0, host: '127.0.0.1' });
  });

  afterEach(async () => {
    await app.close();
    await fs.rm(uploadDir, { recursive: true, force: true });
    if (ORIGINAL_JWT_SECRET === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = ORIGINAL_JWT_SECRET;
    if (ORIGINAL_UPLOAD_PATH === undefined) delete process.env.UPLOAD_PATH;
    else process.env.UPLOAD_PATH = ORIGINAL_UPLOAD_PATH;
  });

  const open = (params: { size: number; body?: Buffer }) =>
    fetch(`${origin}/api/v1/uploads`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt.sign({ userId: USER_ID, sid: LIVE_SID }, JWT_SECRET)}`,
        'Tus-Resumable': '1.0.0',
        'Upload-Length': String(params.size),
        'Upload-Metadata': metadata({ filename: 'photo.jpg', filetype: 'image/jpeg' }),
        ...(params.body ? { 'Content-Type': 'application/offset+octet-stream' } : {}),
      },
      body: params.body ? new Uint8Array(params.body) : undefined,
    });

  it('rend la pièce jointe dans la réponse qui ouvre la session', async () => {
    const bytes = await photo();

    const response = await open({ size: bytes.length, body: bytes });

    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.attachment).toMatchObject({ mimeType: 'image/jpeg', originalName: 'photo.jpg' });
    expect(prisma.messageAttachment.create).toHaveBeenCalledTimes(1);
  });

  it("dit combien d'octets il tient quand le corps est incomplet, sans créer de pièce jointe", async () => {
    const bytes = await photo();
    const received = Math.floor(bytes.length / 2);

    const response = await open({ size: bytes.length, body: bytes.subarray(0, received) });

    expect(response.status).toBe(201);
    expect(response.headers.get('location')).toContain('/api/v1/uploads/');
    expect(response.headers.get('upload-offset')).toBe(String(received));
    expect(prisma.messageAttachment.create).not.toHaveBeenCalled();
  });

  it('ouvre une session vide pour un client qui envoie ses octets ensuite', async () => {
    const bytes = await photo();

    const response = await open({ size: bytes.length });

    expect(response.status).toBe(201);
    expect(response.headers.get('location')).toContain('/api/v1/uploads/');
    expect(prisma.messageAttachment.create).not.toHaveBeenCalled();
  });

  it('refuse un fichier dont les octets contredisent le type annoncé', async () => {
    const bytes = Buffer.from('%PDF-1.4\nreste du document\n');

    const response = await open({ size: bytes.length, body: bytes });

    expect(response.status).toBe(400);
    expect(prisma.messageAttachment.create).not.toHaveBeenCalled();
  });
});
