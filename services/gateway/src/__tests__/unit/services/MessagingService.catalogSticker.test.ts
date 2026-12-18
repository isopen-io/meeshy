/**
 * `MessagingService.handleMessage` — un sticker du CATALOGUE prouvé part même
 * images fermées, dans une demande de message en attente (#23026, #23022).
 *
 * La preuve est l'empreinte SHA-256 des octets GARDÉS de la pièce, confrontée
 * aux éléments des packs PUBLIÉS et au gabarit du descripteur. Les octets sont
 * de VRAIS fichiers sous un `UPLOAD_PATH` temporaire, et le double de
 * `stickerPackItem.findMany` ÉVALUE sa clause (empreinte + pack publié) : un
 * témoin dont le double ne lirait pas le `where` resterait vert sans elle.
 *
 * Harnais repris de `MessagingService.attachmentRights.test.ts` (#5151).
 *
 * FICHIER SÉPARÉ, comme `MessagingService.writePermission.test.ts` (#4855) :
 * `MessagingService.test.ts` est hors budget, un comportement nouveau rejoint
 * un fichier à sa taille plutôt que le tas (§ `gateway-test-file-size-budget.test.ts`).
 *
 * `canSendFiles`/`canSendImages`/`canSendVideos`/`canSendAudios` gouvernent ce
 * qu'on a le droit de JOINDRE — distinct de `canSendMessages`, qui gouverne ce
 * qu'on a le droit d'ÉCRIRE. Un participant peut avoir `canSendMessages: true`
 * et `canSendImages: false` : `upload.ts` ne gardait que le TÉLÉVERSEMENT du
 * fichier, jamais son admission au moment où il est RATTACHÉ à un message
 * envoyé par la route REST canonique ou par `message:send-with-attachments`
 * (les deux convergent sur `handleMessage`).
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import type { MessageRequest } from '@meeshy/shared/types';

const mockHandleNewMessage = jest.fn();
const mockUpdateOnNewMessage = jest.fn();
const mockFindExistingTrackingLink = jest.fn();
const mockCreateTrackingLink = jest.fn();
const mockProcessExplicitLinksInContent = jest.fn(
  async ({ content }: { content: string }) => ({ processedContent: content, trackingLinks: [] })
);
const mockExtractMentions = jest.fn();
const mockResolveUsernames = jest.fn();
const mockValidateMentionPermissions = jest.fn();
const mockCreateMentions = jest.fn();
const mockMarkMessagesAsRead = jest.fn();
const mockGetUnreadCount = jest.fn();

jest.mock('../../../services/message-translation/MessageTranslationService', () => ({
  MessageTranslationService: jest.fn().mockImplementation(() => ({
    handleNewMessage: mockHandleNewMessage
  }))
}));

jest.mock('../../../services/ConversationStatsService', () => ({
  conversationStatsService: {
    updateOnNewMessage: mockUpdateOnNewMessage
  }
}));

const mockOnNewMessage: any = jest.fn(async () => undefined);
jest.mock('../../../services/ConversationMessageStatsService', () => ({
  ...(jest.requireActual('../../../services/ConversationMessageStatsService') as object),
  conversationMessageStatsService: {
    onNewMessage: (...a: any[]) => mockOnNewMessage(...a)
  }
}));

jest.mock('../../../services/TrackingLinkService', () => ({
  TrackingLinkService: jest.fn().mockImplementation(() => ({
    findExistingTrackingLink: mockFindExistingTrackingLink,
    createTrackingLink: mockCreateTrackingLink,
    processExplicitLinksInContent: mockProcessExplicitLinksInContent,
    collectContentTrackingLinks: jest.fn(async () => [])
  }))
}));

const mockExtractMentionsWithParticipants = jest.fn().mockReturnValue([]);
jest.mock('../../../services/MentionService', () => ({
  MentionService: jest.fn().mockImplementation(() => ({
    extractMentions: mockExtractMentions,
    extractMentionsWithParticipants: mockExtractMentionsWithParticipants,
    resolveUsernames: mockResolveUsernames,
    validateMentionPermissions: mockValidateMentionPermissions,
    createMentions: mockCreateMentions
  }))
}));

jest.mock('../../../services/MessageReadStatusService', () => ({
  MessageReadStatusService: jest.fn().mockImplementation(() => ({
    markMessagesAsRead: mockMarkMessagesAsRead,
    getUnreadCount: mockGetUnreadCount
  }))
}));

jest.mock('../../../utils/logger', () => ({
  logger: {
    info: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  }
}));

import { MessagingService } from '../../../services/MessagingService';
import type { PrismaClient, Message } from '@meeshy/shared/prisma/client';
import { resetParticipantLookupCache } from '../../../utils/participant-lookup-cache';
import { NEW_MEMBER_PERMISSIONS } from '../../../services/participantRights';
import { requesterPermissionsFor } from '../../../services/messaging/messageRequests';
import { createHash } from 'crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import * as atRestFiles from '../../../services/attachments/atRest/atRestFiles';

describe('MessagingService.handleMessage — un sticker du catalogue prouvé part dans une demande en attente (#23026)', () => {
  let service: MessagingService;
  let mockPrisma: any;
  let mockTranslationService: any;
  let mockNotificationService: any;

  const testConversationId = '507f1f77bcf86cd799439012';
  const testMessageId = '507f1f77bcf86cd799439013';
  const testParticipantId = '507f1f77bcf86cd799439014';
  const testAttachmentId = '507f1f77bcf86cd799439055';

  const createMockMessage = (overrides: Partial<Message> = {}): any => ({
    id: testMessageId,
    conversationId: testConversationId,
    senderId: testParticipantId,
    content: '',
    originalLanguage: 'en',
    messageType: 'image',
    replyToId: null,
    deletedAt: null,
    isEdited: false,
    validatedMentions: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides
  });

  const PACK_BYTES = Buffer.from('octets-gardes-du-sticker-salut-du-pack-publie');
  const PACK_SHA256 = createHash('sha256').update(PACK_BYTES).digest('hex');
  const TEMPLATE_ID = 'pack.exemple-meeshy.salut';
  const STORED_PATH = '2026/12/sender/sticker_salut.png';
  let uploadRoot = '';
  const previousUploadPath = process.env.UPLOAD_PATH;

  type PackItemRow = { key: string; sha256: string | null; sizeBytes: number; pack: { slug: string; status: string } };
  const catalogue = (rows: PackItemRow[]) => jest.fn(async (args: {
    where: { sizeBytes?: number; sha256?: { not: null }; pack?: { is?: { status?: string } } };
    select: unknown;
  }) => rows
    .filter((row) => args.where.sizeBytes === undefined || row.sizeBytes === args.where.sizeBytes)
    .filter((row) => args.where.sha256?.not !== null || row.sha256 !== null)
    .filter((row) => args.where.pack?.is?.status === undefined || row.pack.status === args.where.pack.is.status)
    .map((row) => ({ key: row.key, sha256: row.sha256, pack: { slug: row.pack.slug } })));
  const PUBLISHED = [{ key: 'salut', sha256: PACK_SHA256, sizeBytes: PACK_BYTES.length, pack: { slug: 'exemple-meeshy', status: 'approved' } }];
  const pieceRow = (overrides: Record<string, unknown> = {}) => ({
    mimeType: 'image/png', filePath: STORED_PATH, fileSize: PACK_BYTES.length, isEncrypted: false, ...overrides
  });

  const storeAttachment = (bytes: Buffer, relativePath = STORED_PATH) => {
    const absolute = path.join(uploadRoot, relativePath);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, bytes);
  };

  const stickerRequest = (overrides: Partial<MessageRequest> = {}): MessageRequest => ({
    conversationId: testConversationId,
    content: '',
    attachmentIds: [testAttachmentId],
    sticker: { templateId: TEMPLATE_ID, emoji: '👋' },
    ...overrides
  });

  const pendingRequester = () => ({
    id: testParticipantId,
    conversationId: testConversationId,
    isActive: true,
    type: 'anonymous',
    permissions: requesterPermissionsFor({ kind: 'request', risk: 0, recipientMinor: false }, NEW_MEMBER_PERMISSIONS)
  });

  const refusalCode = (response: unknown): string | undefined => (response as { code?: string }).code;

  beforeEach(() => {
    jest.clearAllMocks();
    resetParticipantLookupCache();

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ language: 'en' })
    }) as any;

    mockHandleNewMessage.mockResolvedValue(undefined);
    mockUpdateOnNewMessage.mockResolvedValue({ messageCount: 10, participantCount: 2 });
    mockFindExistingTrackingLink.mockResolvedValue(null);
    mockCreateTrackingLink.mockResolvedValue({ token: 'abc123' });
    mockExtractMentions.mockReturnValue([]);
    mockResolveUsernames.mockResolvedValue(new Map());
    mockValidateMentionPermissions.mockResolvedValue({
      isValid: true,
      validUserIds: [],
      invalidUsernames: [],
      errors: []
    });
    mockCreateMentions.mockResolvedValue(undefined);
    mockMarkMessagesAsRead.mockResolvedValue(undefined);
    mockGetUnreadCount.mockResolvedValue(0);

    mockPrisma = {
      conversation: {
        findUnique: jest.fn().mockResolvedValue({ id: testConversationId, type: 'private' }),
        findFirst: jest.fn().mockResolvedValue({ id: testConversationId, identifier: 'test-conv', type: 'private' }),
        update: jest.fn().mockResolvedValue({ id: testConversationId, lastMessageAt: new Date() })
      },
      participant: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([])
      },
      message: {
        create: jest.fn().mockResolvedValue({
          ...createMockMessage(),
          sender: {
            id: testParticipantId, displayName: 'Test User', avatar: null, role: 'member',
            isOnline: true, type: 'user', userId: undefined, language: 'en'
          },
          attachments: [],
          replyTo: null
        }),
        update: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue(null)
      },
      trackingLink: { updateMany: jest.fn() },
      messageAttachment: {
        findMany: jest.fn().mockResolvedValue([pieceRow()]),
        // #19956 — `AttachmentService.associateAttachmentsToMessage` écrit ICI.
        // Le double l'omettait, et la liaison levait donc `TypeError` à CHAQUE
        // envoi de ces suites : le `catch` qui journalisait rendait l'envoi
        // « réussi » par-dessus, et aucun témoin ne pouvait le voir. Un double
        // INCOMPLET ne se signale que le jour où l'on cesse d'avaler l'échec.
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      stickerPackItem: { findMany: catalogue(PUBLISHED) }
    };
    mockPrisma.participant.findUnique.mockResolvedValue(pendingRequester());
    uploadRoot = mkdtempSync(path.join(tmpdir(), 'catalog-sticker-'));
    process.env.UPLOAD_PATH = uploadRoot;

    mockTranslationService = { handleNewMessage: mockHandleNewMessage };
    mockNotificationService = {
      createMentionNotification: jest.fn().mockResolvedValue({ id: 'notif123' }),
      createMentionNotificationsBatch: jest.fn().mockResolvedValue(0)
    };

    service = new MessagingService(
      mockPrisma as unknown as PrismaClient,
      mockTranslationService,
      mockNotificationService
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(uploadRoot, { recursive: true, force: true });
    if (previousUploadPath === undefined) delete process.env.UPLOAD_PATH;
    else process.env.UPLOAD_PATH = previousUploadPath;
  });

  it('le demandeur a bien ses droits médias fermés : le témoin vit dans une demande en attente', () => {
    expect(pendingRequester().permissions.canSendImages).toBe(false);
    expect(pendingRequester().permissions.canSendMessages).toBe(true);
  });

  it('un sticker du catalogue PROUVÉ par son empreinte part dans une demande en attente', async () => {
    storeAttachment(PACK_BYTES);

    const response = await service.handleMessage(stickerRequest(), testParticipantId);

    expect(response.success).toBe(true);
    expect(mockPrisma.message.create).toHaveBeenCalledTimes(1);
  });

  it('une image quelconque DÉCLARÉE sticker est refusée', async () => {
    storeAttachment(Buffer.from('une-photo-quelconque-de-meme-taille-que-lelement').subarray(0, PACK_BYTES.length));

    const response = await service.handleMessage(stickerRequest(), testParticipantId);

    expect(response.success).toBe(false);
    expect(refusalCode(response)).toBe('ATTACHMENT_RIGHT_NOT_PERMITTED');
    expect(mockPrisma.message.create).not.toHaveBeenCalled();
  });

  it('les octets du catalogue sous le descripteur d’un AUTRE élément sont refusés', async () => {
    storeAttachment(PACK_BYTES);

    const response = await service.handleMessage(stickerRequest({ sticker: { templateId: 'pack.exemple-meeshy.autre' } }), testParticipantId);

    expect(refusalCode(response)).toBe('ATTACHMENT_RIGHT_NOT_PERMITTED');
    expect(mockPrisma.message.create).not.toHaveBeenCalled();
  });

  it('un élément d’un pack NON publié ne prouve rien', async () => {
    storeAttachment(PACK_BYTES);
    mockPrisma.stickerPackItem.findMany = catalogue([{ ...PUBLISHED[0]!, pack: { slug: 'exemple-meeshy', status: 'pending' } }]);

    const response = await service.handleMessage(stickerRequest(), testParticipantId);

    expect(refusalCode(response)).toBe('ATTACHMENT_RIGHT_NOT_PERMITTED');
  });

  it('les octets du catalogue SANS descripteur restent une image, refusée', async () => {
    storeAttachment(PACK_BYTES);

    const response = await service.handleMessage(stickerRequest({ sticker: undefined }), testParticipantId);

    expect(refusalCode(response)).toBe('ATTACHMENT_RIGHT_NOT_PERMITTED');
  });

  it('un fichier introuvable sur le disque ne prouve rien', async () => {
    const response = await service.handleMessage(stickerRequest(), testParticipantId);

    expect(refusalCode(response)).toBe('ATTACHMENT_RIGHT_NOT_PERMITTED');
  });

  it('une pièce dont le chemin sort de la racine des dépôts ne se lit pas', async () => {
    storeAttachment(PACK_BYTES);
    mockPrisma.messageAttachment.findMany.mockResolvedValue([pieceRow({ filePath: '../../etc/passwd' })]);

    const response = await service.handleMessage(stickerRequest(), testParticipantId);

    expect(refusalCode(response)).toBe('ATTACHMENT_RIGHT_NOT_PERMITTED');
  });

  it('une pièce CHIFFRÉE n’est pas prouvée, même à la bonne empreinte', async () => {
    storeAttachment(PACK_BYTES);
    mockPrisma.messageAttachment.findMany.mockResolvedValue([pieceRow({ isEncrypted: true })]);

    const response = await service.handleMessage(stickerRequest(), testParticipantId);

    expect(refusalCode(response)).toBe('ATTACHMENT_RIGHT_NOT_PERMITTED');
  });

  it('un TRANSFERT qui porte le sticker ne passe pas par la preuve', async () => {
    storeAttachment(PACK_BYTES);

    const response = await service.handleMessage(stickerRequest({ forwardedFromId: '507f1f77bcf86cd799439099' }), testParticipantId);

    expect(response.success).toBe(false);
    expect(mockPrisma.message.create).not.toHaveBeenCalled();
  });

  it('un sticker prouvé reste refusé à qui n’a pas le droit d’ÉCRIRE', async () => {
    storeAttachment(PACK_BYTES);
    mockPrisma.participant.findUnique.mockResolvedValue({
      ...pendingRequester(),
      permissions: { ...pendingRequester().permissions, canSendMessages: false }
    });

    const response = await service.handleMessage(stickerRequest(), testParticipantId);

    expect(refusalCode(response)).toBe('WRITE_NOT_PERMITTED');
  });

  it('hors demande, images ouvertes, une image ordinaire part sans lecture du catalogue', async () => {
    mockPrisma.participant.findUnique.mockResolvedValue({ ...pendingRequester(), permissions: NEW_MEMBER_PERMISSIONS });
    mockPrisma.messageAttachment.findMany.mockResolvedValue([pieceRow({ mimeType: 'image/jpeg', filePath: 'x.jpg' })]);

    const response = await service.handleMessage(stickerRequest({ sticker: undefined }), testParticipantId);

    expect(response.success).toBe(true);
    expect(mockPrisma.stickerPackItem.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['une VIDÉO déclarée sticker', { mimeType: 'video/mp4', fileSize: 1_900_000_000 }],
    ['une image au-delà du plafond des stickers gardés', { fileSize: 50 * 1024 * 1024 }],
    ['une image dont aucun élément publié n’a la taille', { fileSize: PACK_BYTES.length + 1 }]
  ])('%s n’est jamais LUE : refusée sans charger ses octets', async (_label, row) => {
    storeAttachment(PACK_BYTES);
    mockPrisma.messageAttachment.findMany.mockResolvedValue([pieceRow(row)]);
    const reads = jest.spyOn(atRestFiles, 'readStoredFileBytes');

    const response = await service.handleMessage(stickerRequest(), testParticipantId);

    expect(refusalCode(response)).toBe('ATTACHMENT_RIGHT_NOT_PERMITTED');
    expect(reads).not.toHaveBeenCalled();
  });

  it('dans une conversation chiffrée de bout en bout, le sticker prouvé reste refusé (E2EE inchangé)', async () => {
    storeAttachment(PACK_BYTES);
    mockPrisma.conversation.findUnique.mockResolvedValue({
      id: testConversationId, type: 'private', encryptionMode: 'e2ee', encryptionEnabledAt: new Date(), serverEncryptionKeyId: null, encryptionEpoch: 1
    });

    const response = await service.handleMessage(stickerRequest(), testParticipantId);

    expect(response.success).toBe(false);
    expect(mockPrisma.message.create).not.toHaveBeenCalled();
  });
});
