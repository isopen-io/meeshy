/**
 * Témoin de #21177 / #21184 — origine (`origin`) et nature (`audiokind`)
 * déclarées par le client via les métadonnées TUS (`Upload-Metadata`), sur le
 * TROISIÈME site de création d'attachement (celui qu'emprunte iOS, qui écrit
 * `MessageAttachment` lui-même sans passer par `UploadProcessor`).
 *
 * Extrait de `tus-handler.test.ts` (#21209) — ce fichier dépassait son budget
 * de taille hérité (`gateway-test-file-size-budget.test.ts`) après l'ajout de
 * ce bloc. Même méthode de mock que la suite jumelle, reprise à l'identique
 * (nécessaire : `@tus/server`/`@tus/file-store` sont publiés en ESM pur, non
 * transformable par Jest ; on mocke leur plomberie du protocole resumable
 * — hors périmètre de ce test — en CAPTURANT les vraies options
 * `onUploadCreate`/`onUploadFinish` passées par `registerTusRoutes`).
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import jwt from 'jsonwebtoken';
import { LIVE_SID, liveSession } from '../../../services/auth/__tests__/live-session-double';

type CapturedTusOptions = {
  onIncomingRequest: (req: any, uploadId: string) => Promise<void>;
  onUploadCreate: (req: any, upload: any) => Promise<{ metadata?: Record<string, string> }>;
  onUploadFinish: (req: any, upload: any) => Promise<{ status_code?: number; headers?: any; body?: string }>;
};

let captured: CapturedTusOptions | null = null;

jest.mock('@tus/server', () => ({
  Server: class MockTusServer {
    constructor(opts: any) {
      captured = opts;
    }
    handle() {
      // Plomberie du protocole TUS (chunked resumable) — hors périmètre.
    }
  },
}));

const mockFileStoreRecords = new Map<string, { metadata?: Record<string, string> }>();

jest.mock('@tus/file-store', () => ({
  FileStore: class MockFileStore {
    constructor(_opts: any) {}
    async create(file: any) {
      mockFileStoreRecords.set(file.id, { metadata: file.metadata });
      return file;
    }
    async getUpload(id: string) {
      const record = mockFileStoreRecords.get(id);
      if (!record) {
        throw { status_code: 404, body: 'Not found\n' };
      }
      return { id, metadata: record.metadata, offset: 0, size: undefined, storage: undefined };
    }
  },
}));

const mockExtractMetadata = jest.fn<any>().mockResolvedValue({});
jest.mock('../../../services/attachments/MetadataManager', () => ({
  MetadataManager: jest.fn().mockImplementation(() => ({
    extractMetadata: (...a: any[]) => mockExtractMetadata(...a),
    generateThumbnail: jest.fn().mockResolvedValue(null),
    generateVideoThumbnail: jest.fn().mockResolvedValue(null),
  })),
}));

jest.mock('../../../services/attachments/ThumbHashGenerator', () => ({
  ThumbHashGenerator: { generate: jest.fn().mockResolvedValue(null) },
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) },
}));

const WEBM_HEADER = Buffer.concat([
  Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
  Buffer.from([0x42, 0x82, 0x84]),
  Buffer.from('webm', 'ascii'),
]); // vocal WebM authentique (DocType "webm")

const PNG_HEADER = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0x00, 0x00, 0x00, 0x0d]),
  Buffer.from('IHDR', 'ascii'),
]);

const JWT_SECRET = 'test-secret-tus-handler-declared-provenance';
const ORIGINAL_JWT_SECRET = process.env.JWT_SECRET;
const ORIGINAL_UPLOAD_PATH = process.env.UPLOAD_PATH;

function buildFakeFastify(prisma: any) {
  return {
    prisma,
    addContentTypeParser: jest.fn(),
    route: jest.fn(),
  } as any;
}

function buildFakePrisma(overrides: {
  participant?: unknown;
  shareLink?: unknown;
  createAttachment?: jest.Mock<any>;
  trustedSession?: unknown;
} = {}) {
  return {
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue(overrides.participant ?? null),
    },
    conversationShareLink: {
      findUnique: jest.fn<any>().mockResolvedValue(overrides.shareLink ?? null),
    },
    messageAttachment: {
      create: overrides.createAttachment ?? jest.fn<any>().mockResolvedValue({ id: 'created-attachment' }),
    },
    postMedia: { create: jest.fn<any>().mockResolvedValue({ id: 'created-post-media' }) },
    userSession: {
      findFirst: jest.fn<any>().mockResolvedValue(overrides.trustedSession ?? liveSession()),
      update: jest.fn<any>().mockReturnValue({ catch: jest.fn() }),
    },
  };
}

function headersFrom(map: Record<string, string>) {
  return { get: (key: string) => map[key.toLowerCase()] };
}

async function importFreshTusHandler(uploadPath: string) {
  process.env.UPLOAD_PATH = uploadPath;
  jest.resetModules();
  return import('../tus-handler');
}

describe('registerTusRoutes — origine et nature déclarées par TUS (#21177, #21184)', () => {
  let uploadDir: string;

  beforeEach(async () => {
    captured = null;
    mockFileStoreRecords.clear();
    mockExtractMetadata.mockClear();
    mockExtractMetadata.mockResolvedValue({});
    uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tus-handler-provenance-test-'));
    process.env.JWT_SECRET = JWT_SECRET;
  });

  afterEach(async () => {
    await fs.rm(uploadDir, { recursive: true, force: true });
    if (ORIGINAL_JWT_SECRET === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = ORIGINAL_JWT_SECRET;
    if (ORIGINAL_UPLOAD_PATH === undefined) delete process.env.UPLOAD_PATH;
    else process.env.UPLOAD_PATH = ORIGINAL_UPLOAD_PATH;
  });

  /** Simule une upload TUS complète : create, écrit les octets, finish. */
  async function runFullUpload(params: {
    prisma: ReturnType<typeof buildFakePrisma>;
    headers: Record<string, string>;
    filename: string;
    filetype: string;
    bytes: Buffer;
    uploadId?: string;
    extraMetadata?: Record<string, string>;
  }) {
    const { registerTusRoutes } = await importFreshTusHandler(uploadDir);
    await registerTusRoutes(buildFakeFastify(params.prisma));
    if (!captured) throw new Error('onUploadCreate/onUploadFinish not captured');

    const uploadId = params.uploadId ?? 'upload-1';
    const created = await captured.onUploadCreate(
      { headers: headersFrom(params.headers) },
      {
        metadata: { filename: params.filename, filetype: params.filetype, ...(params.extraMetadata ?? {}) },
        size: params.bytes.length,
      }
    );

    const tusTempPath = path.join(uploadDir, '.tus-resumable');
    await fs.mkdir(tusTempPath, { recursive: true });
    await fs.writeFile(path.join(tusTempPath, uploadId), params.bytes);

    try {
      return await captured.onUploadFinish(
        {},
        { id: uploadId, metadata: created.metadata, size: params.bytes.length, storage: undefined }
      );
    } catch (thrown) {
      return thrown as { status_code?: number; body?: string };
    }
  }

  const ANONYMOUS_HEADERS = { 'x-session-token': 'anon-session-token-xyz' };
  const openLinkPrisma = () => buildFakePrisma({
    participant: { id: 'participant-1', anonymousSession: { shareLinkId: 'sharelink-open' } },
    shareLink: { allowAnonymousFiles: true, allowAnonymousImages: true },
  });
  const createdData = (prisma: any): any => (prisma.messageAttachment.create as jest.Mock<any>).mock.calls[0][0].data;
  const createdPostMediaData = (prisma: any): any => (prisma.postMedia.create as jest.Mock<any>).mock.calls[0][0].data;
  const REGISTERED_HEADERS = () => ({
    authorization: `Bearer ${jwt.sign({ userId: '5f00000000000000000000a0', sid: LIVE_SID }, JWT_SECRET)}`,
  });

  it('retient origin et audiokind portés en chaînes', async () => {
    const prisma = openLinkPrisma();
    const result = await runFullUpload({
      prisma, headers: ANONYMOUS_HEADERS, filename: 'voice.webm', filetype: 'audio/webm', bytes: WEBM_HEADER,
      extraMetadata: { origin: 'captured', audiokind: 'voice' },
    });
    expect(result.status_code).toBe(200);
    expect(createdData(prisma).origin).toBe('captured');
    expect(createdData(prisma).audioKind).toBe('voice');
    expect(createdData(prisma).capturedInApp).toBe(true);
  });

  it('ignore une origine forwarded et une nature inconnue, sans refuser', async () => {
    const prisma = openLinkPrisma();
    const result = await runFullUpload({
      prisma, headers: ANONYMOUS_HEADERS, filename: 'voice.webm', filetype: 'audio/webm', bytes: WEBM_HEADER,
      extraMetadata: { origin: 'forwarded', audiokind: 'podcast' },
    });
    expect(result.status_code).toBe(200);
    expect('origin' in createdData(prisma)).toBe(false);
    expect('audioKind' in createdData(prisma)).toBe(false);
    expect(createdData(prisma).capturedInApp).toBe(false);
  });

  it('fait primer l’origine importée sur l’ancien capturedinapp', async () => {
    const prisma = openLinkPrisma();
    await runFullUpload({
      prisma, headers: ANONYMOUS_HEADERS, filename: 'voice.webm', filetype: 'audio/webm', bytes: WEBM_HEADER,
      extraMetadata: { origin: 'imported', capturedinapp: 'true', audiokind: 'file' },
    });
    expect(createdData(prisma).origin).toBe('imported');
    expect(createdData(prisma).audioKind).toBe('file');
    expect(createdData(prisma).capturedInApp).toBe(false);
  });

  describe('branche PostMedia — uploadcontext=post (#21810)', () => {
    it('retient la nature déclarée d’un fichier son posté', async () => {
      const prisma = buildFakePrisma();
      const result = await runFullUpload({
        prisma, headers: REGISTERED_HEADERS(), filename: 'voice.webm', filetype: 'audio/webm', bytes: WEBM_HEADER,
        extraMetadata: { uploadcontext: 'post', audiokind: 'file' },
      });
      expect(result.status_code).toBe(200);
      expect(createdPostMediaData(prisma).audioKind).toBe('file');
    });

    it('retient la nature déclarée d’un talkie posté', async () => {
      const prisma = buildFakePrisma();
      const result = await runFullUpload({
        prisma, headers: REGISTERED_HEADERS(), filename: 'voice.webm', filetype: 'audio/webm', bytes: WEBM_HEADER,
        extraMetadata: { uploadcontext: 'post', audiokind: 'talkie' },
      });
      expect(result.status_code).toBe(200);
      expect(createdPostMediaData(prisma).audioKind).toBe('talkie');
    });

    it('ignore une nature inconnue sur un PostMedia, sans refuser', async () => {
      const prisma = buildFakePrisma();
      const result = await runFullUpload({
        prisma, headers: REGISTERED_HEADERS(), filename: 'voice.webm', filetype: 'audio/webm', bytes: WEBM_HEADER,
        extraMetadata: { uploadcontext: 'post', audiokind: 'podcast' },
      });
      expect(result.status_code).toBe(200);
      expect('audioKind' in createdPostMediaData(prisma)).toBe(false);
    });

    it('ignore une nature déclarée sur un média non-audio', async () => {
      const prisma = buildFakePrisma();
      const result = await runFullUpload({
        prisma, headers: REGISTERED_HEADERS(), filename: 'photo.png', filetype: 'image/png', bytes: PNG_HEADER,
        extraMetadata: { uploadcontext: 'post', audiokind: 'file' },
      });
      expect(result.status_code).toBe(200);
      expect('audioKind' in createdPostMediaData(prisma)).toBe(false);
    });

    it('une messagerie déclarée sur un média de publication est un vocal ordinaire', async () => {
      const prisma = buildFakePrisma();
      await runFullUpload({
        prisma, headers: REGISTERED_HEADERS(), filename: 'voice.webm', filetype: 'audio/webm', bytes: WEBM_HEADER,
        extraMetadata: { uploadcontext: 'post', audiokind: 'voicemail', voicemailcallid: '5f00000000000000000000c1' },
      });
      expect(createdPostMediaData(prisma).audioKind).toBe('voice');
    });

    it('ne pose pas origin ni voicemailCallId sur un PostMedia', async () => {
      const prisma = buildFakePrisma();
      const result = await runFullUpload({
        prisma, headers: REGISTERED_HEADERS(), filename: 'voice.webm', filetype: 'audio/webm', bytes: WEBM_HEADER,
        extraMetadata: { uploadcontext: 'post', origin: 'imported', audiokind: 'file', voicemailcallid: 'call-1' },
      });
      expect(result.status_code).toBe(200);
      expect(createdPostMediaData(prisma).audioKind).toBe('file');
      expect('origin' in createdPostMediaData(prisma)).toBe(false);
      expect('voicemailCallId' in createdPostMediaData(prisma)).toBe(false);
    });
  });
});
