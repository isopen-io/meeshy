/**
 * Unit tests for UploadProcessor
 *
 * Tests the upload processor module responsible for:
 * - File validation (size, MIME type)
 * - File upload (standard and encrypted)
 * - Path generation (structured by date/user)
 * - URL generation (public and relative paths)
 * - Multiple file uploads
 * - Text attachment creation
 *
 * This module handles the core file processing logic after AttachmentService
 * refactoring into an orchestrator pattern.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest, afterEach } from '@jest/globals';
import { promises as fs } from 'fs';
import path from 'path';

// Mock dependencies before imports
const mockMetadataManager = {
  extractMetadata: jest.fn(),
  generateThumbnail: jest.fn(),
  generateImageVariants: jest.fn(),
  generateThumbnailFromBuffer: jest.fn(),
  extractImageMetadataFromBuffer: jest.fn(),
} as any;

const mockEncryptionService = {
  encryptAttachment: jest.fn(),
  decryptAttachment: jest.fn(),
} as any;

const mockPrismaClient = {
  messageAttachment: {
    create: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn(),
    delete: jest.fn(),
  },
  lensPack: { findUnique: jest.fn() },
  userStickerPack: { findFirst: jest.fn() },
} as any;

jest.mock('../../../services/attachments/MetadataManager', () => ({
  MetadataManager: jest.fn().mockImplementation(() => mockMetadataManager),
}));

jest.mock('../../../services/AttachmentEncryptionService', () => ({
  getAttachmentEncryptionService: jest.fn(() => mockEncryptionService),
}));

jest.mock('fs', () => ({
  promises: {
    mkdir: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    writeFile: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    chmod: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    unlink: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    readFile: jest.fn<() => Promise<Buffer>>().mockResolvedValue(Buffer.from('amplified')),
  },
}));

// Import after mocks
import { UploadProcessor, type FileToUpload } from '../../../services/attachments/UploadProcessor';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SIGNATURE_BYTES_BY_MIME_TYPE } from '../../../services/attachments/__tests__/signature-fixtures';

describe('UploadProcessor — origine et nature déclarées (#21177, #21184)', () => {
  let processor: UploadProcessor;
  let mockPrisma: any;

  const testUserId = '507f1f77bcf86cd799439011';
  const testMessageId = '507f1f77bcf86cd799439012';
  const testAttachmentId = '507f1f77bcf86cd799439013';

  const createTestFile = (overrides?: Partial<FileToUpload>): FileToUpload => ({
    buffer: SIGNATURE_BYTES_BY_MIME_TYPE[overrides?.mimeType ?? 'image/jpeg'] ?? Buffer.from('test file content'),
    filename: 'test_image.jpg',
    mimeType: 'image/jpeg',
    size: 1024 * 100, // 100KB
    ...overrides,
  });

  const createMockAttachment = (overrides?: any) => ({
    id: testAttachmentId,
    messageId: testMessageId,
    fileName: 'test_image_uuid.jpg',
    originalName: 'test_image.jpg',
    mimeType: 'image/jpeg',
    fileSize: 1024 * 100,
    filePath: '2024/01/test/test_image_uuid.jpg',
    fileUrl: '/api/v1/attachments/file/2024%2F01%2Ftest%2Ftest_image_uuid.jpg',
    thumbnailPath: '2024/01/test/test_image_uuid_thumb.jpg',
    thumbnailUrl: '/api/v1/attachments/file/2024%2F01%2Ftest%2Ftest_image_uuid_thumb.jpg',
    width: 1920,
    height: 1080,
    uploadedBy: testUserId,
    isAnonymous: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();

    // Setup environment
    process.env.UPLOAD_PATH = '/test/uploads';
    process.env.PUBLIC_URL = 'https://test.meeshy.me';
    process.env.NODE_ENV = 'test';

    mockPrisma = mockPrismaClient as unknown as PrismaClient;

    // Setup default mock behaviors
    mockMetadataManager.extractMetadata.mockResolvedValue({
      width: 1920,
      height: 1080,
      thumbnailGenerated: false,
    });
    mockMetadataManager.generateThumbnail.mockResolvedValue('2024/01/test/test_image_uuid_thumb.webp');
    // D4: responsive WebP variants. Default to none (source small enough that no
    // downscaled variant is worthwhile); a dedicated test exercises the populated path.
    mockMetadataManager.generateImageVariants.mockResolvedValue([]);
    mockMetadataManager.generateThumbnailFromBuffer.mockResolvedValue(Buffer.from('thumbnail'));
    mockMetadataManager.extractImageMetadataFromBuffer.mockResolvedValue({
      width: 1920,
      height: 1080,
    });

    mockEncryptionService.encryptAttachment.mockResolvedValue({
      encryptedBuffer: Buffer.from('encrypted content'),
      metadata: {
        encryptionKey: 'test-key',
        iv: 'test-iv',
        authTag: 'test-auth-tag',
        hmac: 'test-hmac',
        originalSize: 1024 * 100,
        originalHash: 'test-hash',
        encryptedSize: 1024 * 110,
        encryptedHash: 'encrypted-hash',
        mode: 'e2ee' as any,
      },
    });

    mockPrismaClient.messageAttachment.create.mockImplementation(async (args: any) => createMockAttachment(args.data));

    (fs.mkdir as jest.MockedFunction<typeof fs.mkdir>).mockResolvedValue(undefined as any);
    (fs.writeFile as jest.MockedFunction<typeof fs.writeFile>).mockResolvedValue(undefined);
    (fs.chmod as jest.MockedFunction<typeof fs.chmod>).mockResolvedValue(undefined);

    processor = new UploadProcessor(mockPrisma);
  });

  afterEach(() => {
    delete process.env.UPLOAD_PATH;
    delete process.env.PUBLIC_URL;
    delete process.env.NODE_ENV;
  });

  const createdData = (): any => (mockPrismaClient.messageAttachment.create.mock.calls.at(-1)[0] as any).data;
  const audioFile = () => createTestFile({ mimeType: 'audio/mpeg', filename: 'note.mp3' });

  it('persiste une origine importée, et capturedInApp faux', async () => {
    await processor.uploadFile(createTestFile(), testUserId, false, testMessageId, { origin: 'imported' });
    expect(createdData().origin).toBe('imported');
    expect(createdData().capturedInApp).toBe(false);
  });

  it('traduit l’ancien capturedInApp vrai seul en origine captured', async () => {
    await processor.uploadFile(createTestFile(), testUserId, false, testMessageId, { capturedInApp: true });
    expect(createdData().origin).toBe('captured');
    expect(createdData().capturedInApp).toBe(true);
  });

  it('fait primer l’origine déclarée sur l’ancien booléen', async () => {
    await processor.uploadFile(createTestFile(), testUserId, false, testMessageId, { origin: 'pasted', capturedInApp: true });
    expect(createdData().origin).toBe('pasted');
    expect(createdData().capturedInApp).toBe(false);
  });

  it('ignore une origine forwarded déclarée — l’upload passe, sans origine', async () => {
    const result = await processor.uploadFile(createTestFile(), testUserId, false, testMessageId, { origin: 'forwarded' });
    expect(createdData().origin ?? null).toBeNull();
    expect(createdData().capturedInApp).toBe(false);
    expect(result.id).toBe(testAttachmentId);
  });

  it('n’écrit aucune origine pour un ancien client muet', async () => {
    await processor.uploadFile(createTestFile(), testUserId, false, testMessageId, {});
    expect('origin' in createdData()).toBe(false);
    expect('audioKind' in createdData()).toBe(false);
    expect(createdData().capturedInApp).toBe(false);
  });

  it('retient la nature d’un audio, et la rend dans le résultat', async () => {
    const result = await processor.uploadFile(audioFile(), testUserId, false, testMessageId, { origin: 'captured', audioKind: 'voice' });
    expect(createdData().audioKind).toBe('voice');
    expect(result.audioKind).toBe('voice');
    expect(result.origin).toBe('captured');
  });

  it('ne retient aucune nature d’audio sur une image', async () => {
    await processor.uploadFile(createTestFile(), testUserId, false, testMessageId, { audioKind: 'voice' });
    expect('audioKind' in createdData()).toBe(false);
  });

  it('applique les mêmes règles à une pièce chiffrée, en clair à côté', async () => {
    await processor.uploadEncryptedFile(audioFile(), testUserId, 'e2ee' as any, false, testMessageId, { origin: 'captured', audioKind: 'voice', duration: 12000 });
    expect(createdData().origin).toBe('captured');
    expect(createdData().audioKind).toBe('voice');
    expect(createdData().capturedInApp).toBe(true);
  });
});
