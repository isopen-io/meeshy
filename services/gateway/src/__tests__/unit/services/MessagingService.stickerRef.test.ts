/**
 * `MessagingService.handleMessage` — le message de type `sticker` (#23142, #23146) : UNE référence
 * admise champ par champ, aucune pièce jointe, le texte composé par la passerelle. Les trois transports
 * (REST, `message:send`, `message:send-with-attachments`) convergent ici ; les manifestes et la
 * bibliothèque sont des doubles, la loi d'admission est la vraie.
 *
 * Harnais repris de `MessagingService.catalogSticker.test.ts` (#23026), fichier séparé pour la même raison.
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


const mockManifestItems: { current: readonly unknown[] } = { current: [] };
const mockUserSticker: { current: unknown } = { current: null };
const mockMayRead: { current: boolean } = { current: false };
const mockMarked: string[] = [];
jest.mock('../../../services/messaging/messageStickerRefSend', () => {
  const actual = jest.requireActual('../../../services/messaging/messageStickerRefSend') as Record<string, unknown>;
  return {
    ...actual,
    productionStickerRefAdmissionDeps: () => ({
      revisions: {
        revision: async (slug: string, rev: number) =>
          slug === 'mee' && rev === 3
            ? { manifest: { pack: 'mee', rev: 3, publisher: { kind: 'meeshy' }, names: {}, categories: [], items: mockManifestItems.current, combinations: [] }, bytes: Buffer.from('{}'), sha256: '00' }
            : null,
      },
      findUserSticker: async () => mockUserSticker.current,
      mayReadCited: async () => mockMayRead.current,
      markCited: async (rowId: string) => {
        mockMarked.push(rowId);
        return true;
      },
    }),
  };
});

import { MessagingService } from '../../../services/MessagingService';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { resetParticipantLookupCache } from '../../../utils/participant-lookup-cache';

const CONVERSATION_ID = '507f1f77bcf86cd799439012';
const MESSAGE_ID = '507f1f77bcf86cd799439013';
const PARTICIPANT_ID = '507f1f77bcf86cd799439014';
const OWNER_ID = '507f1f77bcf86cd799439099';
const PUBLIC_ID = 'c'.repeat(32);

const zone = (slot: string, maxLength: number, defaultText: string, y: number) => ({
  slot, label: slot, box: { x: 0, y, width: 512, height: 128 }, defaultText, maxLength,
  maxLines: 2, minFontSize: 14, maxFontSize: 48, color: '#000000', weight: 'regular', align: 'center',
});

const ITEMS = [
  { key: 'instant-soleil', titles: { fr: 'Soleil' }, alt: '☀️', meaning: { keywords: {} }, variants: [{ lang: '*', format: 'lottie', sha256: 'ab'.repeat(32), bytes: 6144 }], zones: [zone('temp', 4, '20°', 0), zone('ville', 12, 'Paris', 128)] },
  { key: 'coucou', titles: { fr: 'Coucou', en: 'Hello' }, alt: '👋', meaning: { keywords: {} }, variants: [{ lang: '*', format: 'lottie', sha256: 'cd'.repeat(32), bytes: 6144 }], zones: [] },
];

const packRef = (over: Record<string, unknown> = {}) => ({ kind: 'pack', pack: 'mee', rev: 3, key: 'coucou', alt: '👋', ...over });
const userRef = { kind: 'user', id: PUBLIC_ID, alt: '🐱' };

type Created = { data: { content: string; messageType: string; metadata?: { sticker?: unknown }; originalLanguage?: string } };

describe('MessagingService.handleMessage — un message sticker porte une référence admise (#23142)', () => {
  let service: MessagingService;
  let prisma: any;

  const created = (): Created['data'] => (prisma.message.create.mock.calls[0]![0] as Created).data;
  const refusalCode = (response: unknown): string | undefined => (response as { code?: string }).code;

  beforeEach(() => {
    jest.clearAllMocks();
    resetParticipantLookupCache();
    mockManifestItems.current = ITEMS;
    mockUserSticker.current = { id: 'd'.repeat(24), userId: OWNER_ID, description: null, deletedAt: null, moderationHiddenAt: null };
    mockMayRead.current = false;
    mockMarked.length = 0;
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ language: 'fr' }) }) as any;
    mockHandleNewMessage.mockResolvedValue(undefined);
    mockUpdateOnNewMessage.mockResolvedValue({ messageCount: 1, participantCount: 2 });
    mockExtractMentions.mockReturnValue([]);
    mockResolveUsernames.mockResolvedValue(new Map());
    mockValidateMentionPermissions.mockResolvedValue({ isValid: true, validUserIds: [], invalidUsernames: [], errors: [] });
    mockMarkMessagesAsRead.mockResolvedValue(undefined);
    mockGetUnreadCount.mockResolvedValue(0);

    prisma = {
      conversation: {
        findUnique: jest.fn().mockResolvedValue({ id: CONVERSATION_ID, type: 'group', encryptionMode: null }),
        findFirst: jest.fn().mockResolvedValue({ id: CONVERSATION_ID, identifier: 'c', type: 'group' }),
        update: jest.fn().mockResolvedValue({ id: CONVERSATION_ID, lastMessageAt: new Date() }),
      },
      participant: {
        findUnique: jest.fn().mockResolvedValue({ id: PARTICIPANT_ID, conversationId: CONVERSATION_ID, isActive: true, userId: OWNER_ID, type: 'user' }),
        findFirst: jest.fn(async ({ where }: { where: { id?: string; isActive?: boolean } }) =>
          where.id === PARTICIPANT_ID && where.isActive === true ? { userId: OWNER_ID } : null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      message: {
        create: jest.fn(async ({ data }: Created) => ({
          id: MESSAGE_ID, conversationId: CONVERSATION_ID, senderId: PARTICIPANT_ID, deletedAt: null, isEdited: false,
          validatedMentions: [], createdAt: new Date(), updatedAt: new Date(), replyToId: null,
          ...data,
          sender: { id: PARTICIPANT_ID, displayName: 'Awa', avatar: null, role: 'member', type: 'user', language: 'fr' },
          attachments: [], replyTo: null,
        })),
        update: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      trackingLink: { updateMany: jest.fn() },
      messageAttachment: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      userSticker: { findFirst: jest.fn().mockResolvedValue({ id: 'd'.repeat(24), moderationHiddenAt: null }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      userStickerCitation: { create: jest.fn().mockResolvedValue({}) },
      $runCommandRaw: jest.fn().mockResolvedValue({ n: 1, nModified: 1, ok: 1 }),
    };
    service = new MessagingService(prisma as unknown as PrismaClient, { handleNewMessage: mockHandleNewMessage } as any, {
      createMentionNotification: jest.fn(), createMentionNotificationsBatch: jest.fn().mockResolvedValue(0),
    } as any);
  });

  const send = (over: Record<string, unknown>) =>
    service.handleMessage({ conversationId: CONVERSATION_ID, content: '', originalLanguage: 'fr', ...over } as any, PARTICIPANT_ID);

  it('écrit la référence ADMISE, seule, sous le type sticker, sans pièce jointe', async () => {
    const response = await send({ sticker: { ref: packRef() } });

    expect(response.success).toBe(true);
    expect(created().messageType).toBe('sticker');
    expect(created().metadata?.sticker).toEqual({ emoji: '👋', ref: { kind: 'pack', pack: 'mee', rev: 3, key: 'coucou', alt: '👋' } });
  });

  it('un ancien lecteur, qui ne connaît pas ref, lit l’alt projeté en emoji hérité, jamais une bulle vide', async () => {
    await send({ sticker: { ref: userRef } });

    expect(created().metadata?.sticker).toMatchObject({ emoji: '🐱' });
  });

  it('un GIF KLIPY part par référence, sans URL, avec son titre pour texte', async () => {
    const ref = { kind: 'provider', provider: 'klipy', media: 'gif', slug: 'happy-cat', title: 'Happy cat', width: 480, height: 270 };
    await send({ sticker: { ref: { ...ref, url: 'https://static.klipy.com/x.gif' } } });

    expect(created().metadata?.sticker).toEqual({ ref });
    expect(created().content).toBe('Happy cat');
    expect(created().messageType).toBe('sticker');
  });

  it('un texte puis un GIF de même titre, dans la fenêtre, restent DEUX messages', async () => {
    prisma.message.findFirst.mockResolvedValue({ id: '507f1f77bcf86cd799439077', conversationId: CONVERSATION_ID, content: 'Happy cat', messageType: 'text', createdAt: new Date() });
    const ref = { kind: 'provider', provider: 'klipy', media: 'gif', slug: 'happy-cat', title: 'Happy cat', width: 480, height: 270 };

    await send({ sticker: { ref } });

    expect(prisma.message.create).toHaveBeenCalledTimes(1);
    expect(created().messageType).toBe('sticker');
  });

  it('un transfert qui joint la référence de sa source n’est pas refusé : seul le descripteur hérité part', async () => {
    const response = await send({ content: 'fwd', sticker: { emoji: '👋', ref: packRef() }, forwardedFromId: '507f1f77bcf86cd799439088', messageType: 'sticker' });

    expect((response as { error?: string }).error ?? '').not.toMatch(/whole sticker/);
  });

  it('un expéditeur qui n’est plus vivant ne cite rien, même si le cache le croyait membre', async () => {
    prisma.participant.findFirst.mockResolvedValue(null);

    const response = await send({ sticker: { ref: userRef } });

    expect(refusalCode(response)).toBe('STICKER_USER_UNAVAILABLE');
    expect(mockMarked).toEqual([]);
  });

  it('refuse un lieu partagé posé à côté d’une référence', async () => {
    const response = await send({ sticker: { ref: packRef() }, location: { latitude: 14.7, longitude: -17.4 } });

    expect(refusalCode(response)).toBe('STICKER_REF_MALFORMED');
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('compose content depuis les textes des zones, jamais depuis ce que le client a posé', async () => {
    await send({ content: 'texte forgé', sticker: { ref: packRef({ key: 'instant-soleil', alt: '☀️', slots: { temp: '31°', ville: 'Dakar' } }) } });

    expect(created().content).toBe('31°\nDakar');
  });

  it('réécrit un alt falsifié et retire les clés étrangères', async () => {
    await send({ sticker: { ref: { ...packRef({ alt: '💩' }), url: 'https://evil.example/x.png' }, animation: 'pulse', extra: true } });

    expect(created().metadata?.sticker).toEqual({ emoji: '👋', ref: { kind: 'pack', pack: 'mee', rev: 3, key: 'coucou', alt: '👋' } });
  });

  it.each([
    ['une version inexistante', packRef({ rev: 4 })],
    ['une clé inexistante', packRef({ key: 'absent' })],
  ])('refuse %s, sans rien écrire', async (_label, ref) => {
    const response = await send({ sticker: { ref } });

    expect(response.success).toBe(false);
    expect(refusalCode(response)).toBe('STICKER_PACK_ITEM_UNKNOWN');
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('refuse le sticker de bibliothèque d’un autre compte, sans le marquer cité', async () => {
    mockUserSticker.current = { id: 'd'.repeat(24), userId: '507f1f77bcf86cd799439011', description: null, deletedAt: null, moderationHiddenAt: null };

    const response = await send({ sticker: { ref: userRef } });

    expect(refusalCode(response)).toBe('STICKER_USER_UNAVAILABLE');
    expect(mockMarked).toEqual([]);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('cite le sticker de son propriétaire avec la conversation et le message LUS EN BASE', async () => {
    const response = await send({ sticker: { ref: userRef } });

    expect(response.success).toBe(true);
    expect(mockMarked).toEqual(['d'.repeat(24)]);
    expect(prisma.userStickerCitation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ subject: `message:${MESSAGE_ID}`, conversationId: CONVERSATION_ID, messageId: MESSAGE_ID }),
    });
  });

  it('refuse une référence avec une pièce jointe', async () => {
    const response = await send({ sticker: { ref: packRef() }, attachmentIds: ['507f1f77bcf86cd799439055'] });

    expect((response as { error?: string }).error).toMatch(/sticker reference is the whole sticker/);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('refuse une référence en clair dans une conversation chiffrée de bout en bout, avant toute lecture', async () => {
    prisma.conversation.findUnique.mockResolvedValue({ id: CONVERSATION_ID, type: 'direct', encryptionMode: 'e2ee', encryptionEnabledAt: new Date() });

    const response = await send({ sticker: { ref: userRef } });

    expect(refusalCode(response)).toBe('E2EE_PLAINTEXT_REFUSED');
    expect(mockMarked).toEqual([]);
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('refuse un type sticker déclaré sans référence', async () => {
    const response = await send({ messageType: 'sticker', sticker: { templateId: 'cadre' } });

    expect(refusalCode(response)).toBe('STICKER_TYPE_WITHOUT_REFERENCE');
  });

  it('garde l’ancien format tel quel : descripteur hérité, type et texte du client', async () => {
    await send({ content: 'coucou', sticker: { templateId: 'cadre', slots: { titre: 'Salut' }, animation: 'pulse' } });

    expect(created().messageType).toBe('text');
    expect(created().content).toBe('coucou');
    expect(created().metadata?.sticker).toEqual({ templateId: 'cadre', slots: { titre: 'Salut' }, animation: 'pulse' });
  });
});
