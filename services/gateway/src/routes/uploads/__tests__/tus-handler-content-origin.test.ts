/**
 * Origine et nature déclarées par TUS (#21177, #21184) — extrait de
 * `tus-handler.test.ts`, qui dépassait sa dette héritée (#21209).
 *
 * Les métadonnées TUS sont des CHAÎNES (en-tête `Upload-Metadata`) : c'est la
 * forme réelle du canal. `@tus/server`/`@tus/file-store` sont publiés en ESM
 * pur ; on mocke la plomberie du protocole et on capture les vraies options
 * passées par `registerTusRoutes`, invoquées avec un `prisma` factice et un
 * vrai répertoire temporaire.
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { liveSession } from '../../../services/auth/__tests__/live-session-double';

type CapturedTusOptions = {
  onUploadCreate: (req: any, upload: any) => Promise<{ metadata?: Record<string, string> }>;
  onUploadFinish: (req: any, upload: any) => Promise<{ status_code?: number; headers?: any; body?: string }>;
};

let captured: CapturedTusOptions | null = null;

jest.mock('@tus/server', () => ({
  Server: class MockTusServer {
    constructor(opts: any) {
      captured = opts;
    }
    handle() {}
  },
}));

jest.mock('@tus/file-store', () => ({
  FileStore: class MockFileStore {
    constructor(_opts: any) {}
    async create(file: any) {
      return file;
    }
    async getUpload(_id: string) {
      throw { status_code: 404, body: 'Not found\n' };
    }
  },
}));

jest.mock('../../../services/attachments/MetadataManager', () => ({
  MetadataManager: jest.fn().mockImplementation(() => ({
    extractMetadata: jest.fn<any>().mockResolvedValue({}),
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
]);

const ANONYMOUS_HEADERS = { 'x-session-token': 'anon-session-token-xyz' };
const ORIGINAL_UPLOAD_PATH = process.env.UPLOAD_PATH;

function openLinkPrisma() {
  return {
    participant: {
      findFirst: jest.fn<any>().mockResolvedValue({
        id: 'participant-1',
        anonymousSession: { shareLinkId: 'sharelink-open' },
      }),
    },
    conversationShareLink: {
      findUnique: jest.fn<any>().mockResolvedValue({ allowAnonymousFiles: true, allowAnonymousImages: true }),
    },
    messageAttachment: { create: jest.fn<any>().mockResolvedValue({ id: 'created-attachment' }) },
    postMedia: { create: jest.fn<any>().mockResolvedValue({ id: 'created-post-media' }) },
    userSession: {
      findFirst: jest.fn<any>().mockResolvedValue(liveSession()),
      update: jest.fn<any>().mockReturnValue({ catch: jest.fn() }),
    },
  };
}

const createdData = (prisma: ReturnType<typeof openLinkPrisma>): any =>
  (prisma.messageAttachment.create.mock.calls[0][0] as any).data;

describe('origine et nature déclarées par TUS (#21177, #21184)', () => {
  let uploadDir: string;

  beforeEach(async () => {
    captured = null;
    uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tus-content-origin-'));
  });

  afterEach(async () => {
    await fs.rm(uploadDir, { recursive: true, force: true });
    if (ORIGINAL_UPLOAD_PATH === undefined) delete process.env.UPLOAD_PATH;
    else process.env.UPLOAD_PATH = ORIGINAL_UPLOAD_PATH;
  });

  async function runFullUpload(params: {
    prisma: ReturnType<typeof openLinkPrisma>;
    extraMetadata: Record<string, string>;
  }) {
    process.env.UPLOAD_PATH = uploadDir;
    jest.resetModules();
    const { registerTusRoutes } = await import('../tus-handler');
    await registerTusRoutes({ prisma: params.prisma, addContentTypeParser: jest.fn(), route: jest.fn() } as any);
    if (!captured) throw new Error('onUploadCreate/onUploadFinish not captured');

    const uploadId = 'upload-1';
    const created = await captured.onUploadCreate(
      { headers: { get: (key: string) => (ANONYMOUS_HEADERS as Record<string, string>)[key.toLowerCase()] } },
      {
        metadata: { filename: 'voice.webm', filetype: 'audio/webm', ...params.extraMetadata },
        size: WEBM_HEADER.length,
      }
    );

    const tusTempPath = path.join(uploadDir, '.tus-resumable');
    await fs.mkdir(tusTempPath, { recursive: true });
    await fs.writeFile(path.join(tusTempPath, uploadId), WEBM_HEADER);

    try {
      return await captured.onUploadFinish(
        {},
        { id: uploadId, metadata: created.metadata, size: WEBM_HEADER.length, storage: undefined }
      );
    } catch (thrown) {
      return thrown as { status_code?: number; body?: string };
    }
  }

  it('retient origin et audiokind portés en chaînes', async () => {
    const prisma = openLinkPrisma();
    const result = await runFullUpload({ prisma, extraMetadata: { origin: 'captured', audiokind: 'voice' } });
    expect(result.status_code).toBe(200);
    expect(createdData(prisma).origin).toBe('captured');
    expect(createdData(prisma).audioKind).toBe('voice');
    expect(createdData(prisma).capturedInApp).toBe(true);
  });

  it('ignore une origine forwarded et une nature inconnue, sans refuser', async () => {
    const prisma = openLinkPrisma();
    const result = await runFullUpload({ prisma, extraMetadata: { origin: 'forwarded', audiokind: 'podcast' } });
    expect(result.status_code).toBe(200);
    expect('origin' in createdData(prisma)).toBe(false);
    expect('audioKind' in createdData(prisma)).toBe(false);
    expect(createdData(prisma).capturedInApp).toBe(false);
  });

  it('fait primer l’origine importée sur l’ancien capturedinapp', async () => {
    const prisma = openLinkPrisma();
    await runFullUpload({
      prisma,
      extraMetadata: { origin: 'imported', capturedinapp: 'true', audiokind: 'file' },
    });
    expect(createdData(prisma).origin).toBe('imported');
    expect(createdData(prisma).audioKind).toBe('file');
    expect(createdData(prisma).capturedInApp).toBe(false);
  });
});
