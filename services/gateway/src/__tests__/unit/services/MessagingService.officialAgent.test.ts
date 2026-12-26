/**
 * #24284 — ce qu'un message écrit à l'agent Meeshy déclenche, par le VRAI service :
 * la question lui est transmise, une fois, et elle ne rapporte aucun point de Jeu.
 *
 * @jest-environment node
 */
import { afterEach, describe, it, expect, beforeEach } from '@jest/globals';

// Create mock functions first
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

// Mock MessageTranslationService
jest.mock('../../../services/message-translation/MessageTranslationService', () => ({
  MessageTranslationService: jest.fn().mockImplementation(() => ({
    handleNewMessage: mockHandleNewMessage
  }))
}));

// Mock ConversationStatsService
jest.mock('../../../services/ConversationStatsService', () => ({
  conversationStatsService: {
    updateOnNewMessage: mockUpdateOnNewMessage
  }
}));

// Les COMPTEURS de conversation (distincts des statistiques de langue
// ci-dessus). Seul le singleton est doublé : `resolveAttachmentType` et
// `statsAuthorKey` restent les vrais, sans quoi ces tests prouveraient la
// cohérence du double et non celle du système.
const mockOnNewMessage: any = jest.fn(async () => undefined);
jest.mock('../../../services/ConversationMessageStatsService', () => ({
  ...(jest.requireActual('../../../services/ConversationMessageStatsService') as object),
  conversationMessageStatsService: {
    onNewMessage: (...a: any[]) => mockOnNewMessage(...a)
  }
}));

// Mock TrackingLinkService
// `processExplicitLinksInContent` porte désormais l'algorithme `[[url]]` /
// `<url>` en UN seul exemplaire ; l'envoi le traverse au lieu d'appeler
// lui-même `findExistingTrackingLink` / `createTrackingLink`. Le double garde
// ces deux-là (d'autres chemins les utilisent) et gagne le point d'entrée réel.
jest.mock('../../../services/TrackingLinkService', () => ({
  TrackingLinkService: jest.fn().mockImplementation(() => ({
    findExistingTrackingLink: mockFindExistingTrackingLink,
    createTrackingLink: mockCreateTrackingLink,
    processExplicitLinksInContent: mockProcessExplicitLinksInContent,
    collectContentTrackingLinks: jest.fn(async () => [])
  }))
}));

// Mock MentionService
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

// Mock MessageReadStatusService
jest.mock('../../../services/MessageReadStatusService', () => ({
  MessageReadStatusService: jest.fn().mockImplementation(() => ({
    markMessagesAsRead: mockMarkMessagesAsRead,
    measureUnreadCount: mockGetUnreadCount
  }))
}));

// Mock logger
jest.mock('../../../utils/logger', () => ({
  logger: {
    info: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  }
}));

// Import after mocks are set up
import { MessagingService } from '../../../services/MessagingService';
import { setOfficialAgentHost, type OfficialAgentHost } from '../../../services/official-agent/host';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { resetParticipantLookupCache } from '../../../utils/participant-lookup-cache';

describe('MessagingService — écrire à l’agent Meeshy (#24284)', () => {
  const testUserId = '507f1f77bcf86cd799439011';
  const testConversationId = '507f1f77bcf86cd799439012';
  const testMessageId = '507f1f77bcf86cd799439013';
  const testParticipantId = '507f1f77bcf86cd799439099';
  let mockPrisma: any;
  let mockTranslationService: any;

  beforeEach(() => {
    jest.clearAllMocks();
    resetParticipantLookupCache();
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ language: 'en' }) }) as any;
    mockHandleNewMessage.mockResolvedValue(undefined);
    mockPrisma = {
      conversation: {
        findUnique: jest.fn().mockResolvedValue({ id: testConversationId, type: 'private' }),
        findFirst: jest.fn().mockResolvedValue({ id: testConversationId, identifier: 'test-conv', type: 'private' }),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      participant: {
        findUnique: jest.fn().mockResolvedValue({
          id: testParticipantId, conversationId: testConversationId, isActive: true, type: 'user', userId: testUserId,
        }),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      message: {
        create: jest.fn().mockResolvedValue({
          id: testMessageId, conversationId: testConversationId, senderId: testParticipantId, content: 'Hello',
          originalLanguage: 'en', messageType: 'text', replyToId: null, deletedAt: null, isEdited: false,
          validatedMentions: [], createdAt: new Date(), updatedAt: new Date(),
          sender: { id: testParticipantId, userId: testUserId }, attachments: [], replyTo: null,
        }),
        update: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      trackingLink: { updateMany: jest.fn() },
      messageAttachment: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    };
    mockTranslationService = { handleNewMessage: mockHandleNewMessage };
  });


  const send = async (talksToAgent: boolean | Error, messageSource = 'user') => {
    mockPrisma.conversation.update.mockResolvedValue({});
    mockMarkMessagesAsRead.mockResolvedValue(0);
    const row = await mockPrisma.message.create();
    mockPrisma.message.create.mockResolvedValue({ ...row, messageSource });
    const answer = jest.fn(async (_question: unknown) => {
      if (talksToAgent instanceof Error) throw talksToAgent;
    });
    setOfficialAgentHost({
      assistant: { answer, welcome: jest.fn() },
      talksToAgent: async () => {
        if (talksToAgent instanceof Error) throw talksToAgent;
        return talksToAgent;
      },
    } as unknown as OfficialAgentHost);
    const engagement = { recordActivity: jest.fn(async () => undefined), record: jest.fn(async () => undefined) };
    const points: string[] = [];
    const service = new MessagingService(mockPrisma as unknown as PrismaClient, mockTranslationService, undefined, undefined);
    Object.assign(service, {
      engagementService: new Proxy(engagement, { get: (_target, name) => async () => { points.push(String(name)); } }),
    });
    const sent = await service.handleMessage({ conversationId: testConversationId, content: 'Hello' }, testParticipantId);
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    return { sent, answer, points };
  };

  afterEach(() => setOfficialAgentHost(null));

  it('transmet la question une seule fois, et ne donne aucun point', async () => {
    const { sent, answer, points } = await send(true);
    expect(sent.success).toBe(true);
    expect(answer.mock.calls).toEqual([[{ conversationId: testConversationId, messageId: testMessageId, authorUserId: testUserId }]]);
    expect(points).toEqual([]);
  });

  it('entre deux personnes, le Jeu compte comme avant', async () => {
    const { points } = await send(false);
    expect(points.length).toBeGreaterThan(0);
  });

  it('ce que dit l’agent ne lui est pas renvoyé', async () => {
    const { answer } = await send(true, 'agent');
    expect(answer).not.toHaveBeenCalled();
  });

  it('une panne de l’agent ne touche pas l’envoi', async () => {
    const { sent } = await send(new Error('database down'));
    expect(sent.success).toBe(true);
  });
});
