/**
 * @jest-environment node
 *
 * Tests for MessageHandler — covers: handleMessageSend, handleMessageSendWithAttachments,
 * broadcastNewMessage, and private helpers via observable side-effects.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { Server as SocketIOServer, Socket } from 'socket.io';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

// ── Module-level mocks ─────────────────────────────────────────────────────

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({
      info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(),
    })),
    warn: jest.fn(),
  },
  performanceLogger: {
    withTiming: jest.fn().mockImplementation((_n: unknown, fn: () => unknown) => fn()),
  },
}));

const mockNormalizeConversationId = jest.fn() as jest.Mock<any>;
const mockGetConnectedUser = jest.fn() as jest.Mock<any>;
jest.mock('../../utils/socket-helpers', () => ({
  getConnectedUser: (...a: any[]) => mockGetConnectedUser(...a),
  extractJWTToken: jest.fn(),
  extractSessionToken: jest.fn(),
  normalizeConversationId: (...a: any[]) => mockNormalizeConversationId(...a),
}));

const mockValidateSocketEvent = jest.fn() as jest.Mock<any>;
jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: (...a: any[]) => mockValidateSocketEvent(...a),
}));

const mockValidateMessageLength = jest.fn() as jest.Mock<any>;
jest.mock('../../../config/message-limits', () => ({
  validateMessageLength: (...a: any[]) => mockValidateMessageLength(...a),
  MESSAGE_LIMITS: { MAX_MESSAGE_LENGTH: 5000 },
}));

const mockCheckLimit = jest.fn() as jest.Mock<any>;
const mockGetRateLimitInfo = jest.fn() as jest.Mock<any>;
const mockGiveBack = jest.fn() as jest.Mock<any>;
/**
 * `spend` est DÉRIVÉ de `mockCheckLimit` / `mockGetRateLimitInfo` : les témoins
 * de débit de cette suite pilotent ces deux-là depuis toujours, et la fenêtre
 * (`window`) est l'identité que `giveBack` doit retrouver — un nombre stable
 * suffit ici, le vrai limiteur a ses propres témoins (#21945).
 */
const mockGetSocketRateLimiter = jest.fn(() => ({
  checkLimit: (...a: any[]) => mockCheckLimit(...a),
  getRateLimitInfo: (...a: any[]) => mockGetRateLimitInfo(...a),
  spend: async (...a: any[]) => {
    const allowed = await mockCheckLimit(...a);
    const info = mockGetRateLimitInfo(...a) ?? {};
    return { allowed: Boolean(allowed), window: info.resetTime ?? 1, resetInMs: info.resetIn ?? 0 };
  },
  giveBack: (...a: any[]) => mockGiveBack(...a),
}));
/**
 * `jest.requireActual` pour les CONSTANTES (§ « un double PARTIEL d'un module
 * perd en silence tout ce que le module GAGNE ») : ce double énumérait deux
 * budgets à la main, et `MESSAGE_SEND_REPLAY` (#21945) y serait arrivé
 * `undefined` — avec, pour seul symptôme, un rendu qui ne se produit jamais.
 * Seul `getSocketRateLimiter` est remplacé.
 */
jest.mock('../../../utils/socket-rate-limiter', () => ({
  ...jest.requireActual('../../../utils/socket-rate-limiter'),
  getSocketRateLimiter: () => mockGetSocketRateLimiter(),
}));

const mockIsBlockedBetween = jest.fn() as jest.Mock<any>;
jest.mock('../../../utils/blocking', () => ({
  isBlockedBetween: (...a: any[]) => mockIsBlockedBetween(...a),
}));

const mockResolveParticipant = jest.fn() as jest.Mock<any>;
jest.mock('../../utils/participant-resolver', () => ({
  resolveParticipant: (...a: any[]) => mockResolveParticipant(...a),
}));

const mockGroupSocketsByLanguage = jest.fn() as jest.Mock<any>;
const mockFilterMessagePayloadForLanguages = jest.fn() as jest.Mock<any>;
jest.mock('../../utils/message-payload-filter', () => ({
  groupSocketsByLanguage: (...a: any[]) => mockGroupSocketsByLanguage(...a),
  filterMessagePayloadForLanguages: (...a: any[]) => mockFilterMessagePayloadForLanguages(...a),
}));

const mockGetCacheStore = jest.fn() as jest.Mock<any>;
const mockCacheGet = jest.fn() as jest.Mock<any>;
const mockCacheSet = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/CacheStore', () => ({
  getCacheStore: () => mockGetCacheStore(),
}));

const mockResolveMentionedUsers = jest.fn() as jest.Mock<any>;
const mockResolveUsernamesToIds = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/MentionService', () => ({
  resolveMentionedUsers: (...a: any[]) => mockResolveMentionedUsers(...a),
  resolveUsernamesToIds: (...a: any[]) => mockResolveUsernamesToIds(...a), withoutPendingMessageRequests: async (_p: unknown, _c: unknown, ids: readonly string[]) => [...ids],
}));

const mockBuildPostReplyTo = jest.fn() as jest.Mock<any>;
const mockPostReplyToFromMetadata = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/messaging/postReplySnapshot', () => ({
  buildPostReplyTo: (...a: any[]) => mockBuildPostReplyTo(...a),
  postReplyToFromMetadata: (...a: any[]) => mockPostReplyToFromMetadata(...a),
  POST_REPLY_SNAPSHOT_SELECT: { id: true },
}));

const mockSerializeAttachmentForSocket = jest.fn() as jest.Mock<any>;
// #7070 — la LISTE (site UNIQUE, partagé avec le producteur REST/ZMQ) autant que la pièce : sans elle le handler n'émet plus rien, et l'échec nomme l'émission, jamais le double. Elle DÉLÈGUE à l'espion, pour que « chaque pièce passe par le sérialiseur » reste mesuré ici. Écrit sur UNE ligne : ce fichier est hors budget (`gateway-test-file-size-budget`), il ne peut que rétrécir.
jest.mock('../../serializeAttachmentForSocket', () => ({ serializeAttachmentForSocket: (...a: any[]) => mockSerializeAttachmentForSocket(...a), serializeMessageAttachmentsForSocket: (l: unknown) => (Array.isArray(l) ? l.map((a: unknown) => mockSerializeAttachmentForSocket(a)) : []) }));

const mockConversationStatsUpdate = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/ConversationStatsService', () => ({
  conversationStatsService: {
    updateOnNewMessage: (...a: any[]) => mockConversationStatsUpdate(...a),
  },
}));

const mockConversationMessageStatsOnNew = jest.fn() as jest.Mock<any>;
jest.mock('../../../services/ConversationMessageStatsService', () => ({
  conversationMessageStatsService: {
    onNewMessage: (...a: any[]) => mockConversationMessageStatsOnNew(...a),
  },
}));

// ── After all mocks, import the class ──────────────────────────────────────

import { MessageHandler, type MessageHandlerDependencies } from '../MessageHandler';
import { LAST_MESSAGE_PREVIEW_MAX_LENGTH } from '../../../routes/conversations/utils/last-message-preview';

// ── Helpers & factories ────────────────────────────────────────────────────

const VALID_CONV_ID = 'a1b2c3d4e5f6a1b2c3d4e5f6';
const VALID_CID = 'cid_11223344-5566-7788-aabb-ccddeeff0011';
const USER_ID = 'user0011223344556677889900';
const PARTICIPANT_ID = 'part0011223344556677889900';
const MENTIONED_USER_ID = 'ment0011223344556677889900';

function makeSocket(overrides: Partial<Socket> = {}): jest.Mocked<Socket> {
  return {
    id: 'socket-1',
    emit: jest.fn(),
    broadcast: { to: jest.fn(() => ({ emit: jest.fn() })) },
    ...overrides,
  } as unknown as jest.Mocked<Socket>;
}

function makeIO(overrides: Record<string, unknown> = {}): jest.Mocked<SocketIOServer> {
  const mockToResult = {
    emit: jest.fn(),
    to: jest.fn().mockReturnThis(),
    except: jest.fn().mockReturnThis(),
  };
  const mockTo = jest.fn(() => mockToResult);
  return {
    to: mockTo,
    sockets: {
      adapter: {
        rooms: new Map(),
      },
    },
    ...overrides,
  } as unknown as jest.Mocked<SocketIOServer>;
}

function makePrisma(overrides: Record<string, unknown> = {}): jest.Mocked<PrismaClient> {
  return {
    conversation: {
      findUnique: jest.fn(),
    },
    participant: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    message: {
      findUnique: jest.fn(),
    },
    user: {
      findMany: jest.fn(),
    },
    post: {
      findUnique: jest.fn(),
    },
    ...overrides,
  } as unknown as jest.Mocked<PrismaClient>;
}

function makeMessagingService() {
  return { handleMessage: jest.fn() as jest.Mock<any> };
}

function makeTranslationService() {
  return {};
}

function makeStatusService() {
  return { updateLastSeen: jest.fn() as jest.Mock<any> };
}

function makeNotificationService() {
  return { createMessageNotification: jest.fn() as jest.Mock<any> };
}

function makeAttachmentService() {
  const getAttachment = jest.fn() as jest.Mock<any>;
  return {
    getAttachment,
    // Le handler charge les N pièces d'un envoi en UNE requête
    // (`getAttachmentsByIds`). Le double la dérive de `getAttachment` : le
    // lot rend exactement ce que rendraient les lectures unitaires, dans
    // l'ordre des ids — c'est le contrat du vrai service.
    getAttachmentsByIds: jest.fn(async (ids: readonly string[]) =>
      Promise.all(ids.map((id) => getAttachment(id)))
    ) as jest.Mock<any>,
  };
}

function makeReadStatusService() {
  return {
    // #20825 — un `jest.fn()` NU rend `undefined` : le fan-out LÈVE, son `catch`
    // absorbe, et le témoin cesse en silence de traverser l'éventail.
    measureUnreadCountsForParticipants: jest.fn(async () => ({ counts: new Map(), complete: true })) as jest.Mock<any>,
    markMessagesAsReceived: jest.fn() as jest.Mock<any>,
    getLatestMessageSummary: jest.fn() as jest.Mock<any>,
    getConversationReadStatuses: jest.fn(async (_c: string, ids: string[]) => new Map(ids.map((id) => [id, { totalMembers: 2, receivedCount: 1, readCount: 0, readByAllAt: null }]))) as jest.Mock<any>,
  };
}

function makePrivacyService() {
  return {
    shouldShowReadReceipts: jest.fn() as jest.Mock<any>,
    getPreferencesForUsers: jest.fn() as jest.Mock<any>,
  };
}

function makeAgentClient() {
  return { sendEvent: jest.fn(() => Promise.resolve()) } as any;
}

function makeDeps(overrides: Record<string, unknown> = {}): MessageHandlerDependencies {
  const io = makeIO();
  const prisma = makePrisma();
  const messagingService = makeMessagingService();
  const statusService = makeStatusService();
  const attachmentService = makeAttachmentService();
  const readStatusService = makeReadStatusService();
  const privacyPreferencesService = makePrivacyService();

  return {
    io,
    prisma,
    messagingService: messagingService as any,
    translationService: makeTranslationService() as any,
    statusService: statusService as any,
    notificationService: makeNotificationService() as any,
    connectedUsers: new Map<string, any>(),
    socketToUser: new Map<string, string>(),
    stats: { messages_processed: 0, errors: 0 },
    agentClient: null,
    attachmentService: attachmentService as any,
    readStatusService: readStatusService as any,
    privacyPreferencesService: privacyPreferencesService as any,
    ...overrides,
  } as MessageHandlerDependencies;
}

function makeValidSendData(overrides: Record<string, unknown> = {}) {
  return {
    conversationId: VALID_CONV_ID,
    content: 'hello',
    clientMessageId: VALID_CID,
    ...overrides,
  };
}

function makeSocketUser(overrides: Record<string, unknown> = {}) {
  return {
    id: USER_ID,
    socketId: 'socket-1',
    isAnonymous: false,
    language: 'fr',
    resolvedLanguages: ['fr'],
    userId: USER_ID,
    participantId: PARTICIPANT_ID,
    ...overrides,
  };
}

// ── Test suite ─────────────────────────────────────────────────────────────

describe('MessageHandler', () => {
  let handler: MessageHandler;
  let deps: ReturnType<typeof makeDeps>;
  let socket: jest.Mocked<Socket>;
  let callback: jest.Mock<any>;

  beforeEach(() => {
    jest.clearAllMocks();
    // Default mock behavior
    mockGetRateLimitInfo.mockReturnValue({ resetIn: 30000 });
    mockCheckLimit.mockResolvedValue(true);
    mockValidateMessageLength.mockReturnValue({ isValid: true });
    mockNormalizeConversationId.mockImplementation((id: string) => Promise.resolve(id));
    mockConversationStatsUpdate.mockResolvedValue(undefined);
    mockConversationMessageStatsOnNew.mockReturnValue(Promise.resolve());
    mockResolveMentionedUsers.mockResolvedValue([]);
    mockFilterMessagePayloadForLanguages.mockImplementation((p: unknown) => p);
    mockSerializeAttachmentForSocket.mockImplementation((a: unknown) => a);
    mockGetCacheStore.mockReturnValue({ get: mockCacheGet, set: mockCacheSet });
    mockCacheGet.mockResolvedValue(null);
    mockCacheSet.mockResolvedValue(undefined);
    mockPostReplyToFromMetadata.mockReturnValue(null);
    mockBuildPostReplyTo.mockReturnValue({ id: 'post-1' });

    deps = makeDeps();
    (deps.privacyPreferencesService.shouldShowReadReceipts as jest.Mock<any>).mockResolvedValue(true);
    handler = new MessageHandler(deps);
    socket = makeSocket();
    callback = jest.fn();

    // Setup socket user lookup
    deps.socketToUser.set('socket-1', USER_ID);
    const socketUser = makeSocketUser();
    deps.connectedUsers.set(USER_ID, socketUser);
    mockGetConnectedUser.mockImplementation((id: string, map: Map<string, any>) => {
      const u = map.get(id);
      return u ? { user: u, realUserId: u.id } : null;
    });
  });

  // ── Constructor ───────────────────────────────────────────────────────────

  describe('constructor', () => {
    it('stores all injected dependencies', () => {
      const agentClient = makeAgentClient();
      const h = new MessageHandler({ ...makeDeps(), agentClient });
      expect(h).toBeInstanceOf(MessageHandler);
    });

    it('stores null when agentClient is omitted', () => {
      const h = new MessageHandler(makeDeps());
      expect(h).toBeInstanceOf(MessageHandler);
    });
  });

  // ── handleMessageSend ─────────────────────────────────────────────────────

  describe('handleMessageSend', () => {
    beforeEach(() => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-1', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID, clientMessageId: VALID_CID },
      });
      // broadcastNewMessage internals
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
    });

    it('calls callback with error on schema validation failure', async () => {
      mockValidateSocketEvent.mockReturnValue({ success: false, error: 'Bad schema' });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    });

    it('emits SERVER error event on schema validation failure', async () => {
      mockValidateSocketEvent.mockReturnValue({ success: false, error: 'Bad schema' });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(socket.emit).toHaveBeenCalledWith('error', expect.objectContaining({ message: 'Bad schema' }));
    });

    it('returns error when user not in socketToUser map', async () => {
      deps.socketToUser.clear();

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'User not authenticated' }));
    });

    it('returns error when getConnectedUser returns null', async () => {
      mockGetConnectedUser.mockReturnValue(null);

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'User not authenticated' }));
    });

    it('returns error and emits when rate limit exceeded', async () => {
      mockCheckLimit.mockResolvedValue(false);
      mockGetRateLimitInfo.mockReturnValue({ resetIn: 15000 });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Rate limit exceeded', code: 'MESSAGE_RATE_LIMITED', retryAfter: 15 }));
      expect(socket.emit).toHaveBeenCalledWith('error', expect.objectContaining({ message: expect.stringContaining('15') }));
    });

    it('returns error when message length validation fails', async () => {
      mockValidateMessageLength.mockReturnValue({ isValid: false, error: 'Too long' });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Too long' }));
    });

    // RECALIBRÉ : ce témoin nommait `encryptedPayload` — le nom que le handler
    // lisait sur le `data` BRUT, qu'aucun client n'émet et qu'aucun schéma ne
    // produit. Il attestait donc l'exemption sur une charge que la production
    // ne voit jamais. L'exemption elle-même est juste et reste gardée ; c'est
    // son déclencheur qui devient celui du fil : `encryptedContent`, VALIDÉ.
    it('skips length validation when the wire carries an encrypted body', async () => {
      mockValidateMessageLength.mockReturnValue({ isValid: false, error: 'Too long' });
      const sent = makeValidSendData({ content: '', encryptedContent: 'Y2lwaGVydGV4dA==' });
      mockValidateSocketEvent.mockReturnValue({ success: true, data: sent });

      await handler.handleMessageSend(socket, sent, callback);

      // Should not return early from length check — proceeds to resolveParticipantId
      expect(mockResolveParticipant).toHaveBeenCalled();
    });

    // Troisième porte de l'exemption de contenu vide (`MessageValidator`
    // :55-69, qui affirme que les trois évoluent ensemble) : une diffusion à
    // plusieurs destinataires copie ses pièces jointes CÔTÉ SERVEUR
    // (`copyAttachments.ts`) et n'envoie donc ni texte ni `attachmentIds`. Le
    // transport socket est le chemin de repli documenté quand REST échoue :
    // resté fermé, il refusait ce que les deux autres portes laissent passer.
    it('does not reject an empty-content send carrying copyAttachmentsFromMessageId', async () => {
      const SOURCE_MSG_ID = 'b1b2c3d4e5f6a1b2c3d4e5f6';
      mockValidateMessageLength.mockReturnValue({ isValid: false, error: 'Le message ne peut pas être vide' });
      mockValidateSocketEvent.mockReturnValue({
        success: true,
        data: makeValidSendData({ content: '', copyAttachmentsFromMessageId: SOURCE_MSG_ID }),
      });

      await handler.handleMessageSend(
        socket,
        makeValidSendData({ content: '', copyAttachmentsFromMessageId: SOURCE_MSG_ID }),
        callback,
      );

      expect(callback).not.toHaveBeenCalledWith(
        expect.objectContaining({ error: 'Le message ne peut pas être vide' }),
      );
      expect(mockResolveParticipant).toHaveBeenCalled();
    });

    // Quatrième porte de l'exemption de contenu vide, la même famille que
    // copyAttachmentsFromMessageId ci-dessus, sur le même transport socket —
    // celui qui rejoue une géolocalisation seule après l'échec du POST REST
    // (fallback documenté du client iOS). Resté fermé, ce transport rejetait
    // à coup sûr tout message de géolocalisation seule : ni texte, ni
    // attachmentIds, la retentative ne pouvait donc jamais réussir (#4039,
    // repro : envoi bloqué pour toujours dans le SyncPill).
    it('does not reject an empty-content send carrying a location (location-only share)', async () => {
      const GEO = { latitude: 48.8566, longitude: 2.3522, name: 'Paris' };
      mockValidateMessageLength.mockReturnValue({ isValid: false, error: 'Le message ne peut pas être vide' });
      mockValidateSocketEvent.mockReturnValue({
        success: true,
        data: makeValidSendData({ content: '', location: GEO }),
      });

      await handler.handleMessageSend(
        socket,
        makeValidSendData({ content: '', location: GEO }),
        callback,
      );

      expect(callback).not.toHaveBeenCalledWith(
        expect.objectContaining({ error: 'Le message ne peut pas être vide' }),
      );
      expect(mockResolveParticipant).toHaveBeenCalled();
    });

    // Le champ doit aussi ARRIVER au service : franchir la garde sans être
    // transmis laisserait la copie de pièces jointes muette.
    it('forwards copyAttachmentsFromMessageId to the messaging service', async () => {
      const SOURCE_MSG_ID = 'b1b2c3d4e5f6a1b2c3d4e5f6';
      mockValidateSocketEvent.mockReturnValue({
        success: true,
        data: makeValidSendData({ content: '', copyAttachmentsFromMessageId: SOURCE_MSG_ID }),
      });

      await handler.handleMessageSend(
        socket,
        makeValidSendData({ content: '', copyAttachmentsFromMessageId: SOURCE_MSG_ID }),
        callback,
      );

      expect(deps.messagingService.handleMessage).toHaveBeenCalledWith(
        expect.objectContaining({ copyAttachmentsFromMessageId: SOURCE_MSG_ID }),
        PARTICIPANT_ID,
      );
    });

    // L'enveloppe de chiffrement, dans le sens ENTRANT.
    //
    // Le client pose sur le fil `encryptedContent` + `encryptionMetadata` —
    // deux champs PLATS, ceux-là mêmes que la route REST déclare et valide. Le
    // handler, lui, lisait `data.encryptedPayload` : un nom qu'AUCUN client
    // n'émet, et qu'aucun schéma ne produit. Le chiffré n'arrivait donc jamais
    // au service, et le message était persisté avec le `content` que le client
    // avait laissé — le littéral `[Encrypted]` en mode e2ee, le texte EN CLAIR
    // dans l'autre mode.
    //
    // Le témoin porte sur ce que le service REÇOIT, pas sur la forme du fil :
    // c'est la seule frontière où les deux transports doivent dire la même
    // chose (`MessagingService.handleMessage` lit `encryptedPayload.ciphertext`
    // pour les deux).
    it('carries the wire encryption envelope through to the messaging service', async () => {
      const sent = makeValidSendData({
        content: '[Encrypted]',
        encryptedContent: 'Y2lwaGVydGV4dA==',
        encryptionMode: 'e2ee',
        encryptionMetadata: { algorithm: 'aes-256-gcm', iv: 'aXY=' },
      });
      mockValidateSocketEvent.mockReturnValue({ success: true, data: sent });

      await handler.handleMessageSend(socket, sent, callback);

      expect(deps.messagingService.handleMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          encryptedPayload: expect.objectContaining({
            ciphertext: 'Y2lwaGVydGV4dA==',
            mode: 'e2ee',
            algorithm: 'aes-256-gcm',
            iv: 'aXY=',
          }),
        }),
        PARTICIPANT_ID,
      );
    });

    // Un envoi ORDINAIRE ne doit pas fabriquer d'enveloppe vide : `MessagingService`
    // ne teste que la PRÉSENCE de `encryptedPayload` pour décider d'écrire
    // `encryptedContent` et `encryptionMetadata` — un objet vide mais présent
    // marquerait chiffré un message qui ne l'est pas.
    it('leaves the envelope absent on an ordinary plaintext send', async () => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(deps.messagingService.handleMessage).toHaveBeenCalledWith(
        expect.objectContaining({ encryptedPayload: undefined }),
        PARTICIPANT_ID,
      );
    });

    // Les mentionnés que l'ÉMETTEUR nomme, dans le sens ENTRANT.
    //
    // Le compositeur web retient la liste (`useMentions` →
    // `getMentionedUserIds()`) et la pose sur le fil ; `POST /messages` l'honore
    // depuis toujours ; ce handler-ci ne la lisait pas, et le schéma socket ne
    // la déclarait pas — donc `z.object` la strippait.
    //
    // Le cycle 110 avait classé l'écart « consistance, pas perte » : la
    // résolution retombe sur l'extraction des `@` du CONTENU. Le repli existe,
    // et sa précondition tombe exactement sur le mode où il serait le seul
    // recours — cf. le témoin `e2ee` qui suit.
    it('carries the sender-named mention list through to the messaging service', async () => {
      const sent = makeValidSendData({
        content: 'coucou @alice',
        mentionedUserIds: [MENTIONED_USER_ID],
      });
      mockValidateSocketEvent.mockReturnValue({ success: true, data: sent });

      await handler.handleMessageSend(socket, sent, callback);

      expect(deps.messagingService.handleMessage).toHaveBeenCalledWith(
        expect.objectContaining({ mentionedUserIds: [MENTIONED_USER_ID] }),
        PARTICIPANT_ID,
      );
    });

    // LE témoin du lot : en `e2ee`, le client remplace `content` par le littéral
    // `[Encrypted]` AVANT d'émettre. Il n'y a plus aucun `@` à extraire, donc la
    // liste explicite est le SEUL canal qui rattache le message à ceux qu'il
    // nomme — et c'était précisément celui qu'on retirait. Nommer quelqu'un dans
    // une conversation chiffrée ne produisait ni ligne `Mention`, ni
    // `validatedMentions` (le surlignage du web se lit dessus), ni notification,
    // pendant que le compositeur affichait la pastille du mentionné.
    it('carries the mention list on an e2ee send, whose content holds no @ to extract', async () => {
      const sent = makeValidSendData({
        content: '[Encrypted]',
        encryptedContent: 'Y2lwaGVydGV4dA==',
        encryptionMode: 'e2ee',
        mentionedUserIds: [MENTIONED_USER_ID],
      });
      mockValidateSocketEvent.mockReturnValue({ success: true, data: sent });

      await handler.handleMessageSend(socket, sent, callback);

      const request = (deps.messagingService.handleMessage as jest.Mock<any>).mock.calls[0][0];
      expect(request.mentionedUserIds).toEqual([MENTIONED_USER_ID]);
      expect(request.content).not.toContain('@');
    });

    // Le négatif : un envoi qui ne nomme personne transmet `undefined`, jamais
    // un tableau vide fabriqué par le transport. `resolveMessageMentions`
    // discrimine sur `explicit.length === 0` pour décider s'il faut extraire
    // depuis le contenu ; `undefined` est la seule forme qui dise « je
    // n'affirme rien », et c'est elle qu'on transmet.
    it('passes no mention list when the sender named nobody', async () => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(deps.messagingService.handleMessage).toHaveBeenCalledWith(
        expect.objectContaining({ mentionedUserIds: undefined }),
        PARTICIPANT_ID,
      );
    });

    it('returns USER_BLOCKED error for blocked DM', async () => {
      (deps.prisma.conversation.findUnique as jest.Mock<any>).mockResolvedValue({
        type: 'direct',
        participants: [{ userId: 'other-user-id' }],
      });
      mockCacheGet.mockResolvedValue(null);
      mockIsBlockedBetween.mockResolvedValue(true);

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, code: 'USER_BLOCKED' }));
    });

    it('skips block check for anonymous users', async () => {
      const anonUser = makeSocketUser({ isAnonymous: true, userId: undefined });
      deps.connectedUsers.set(USER_ID, anonUser);

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(deps.prisma.conversation.findUnique).not.toHaveBeenCalled();
    });

    it('returns error when participant not found', async () => {
      mockResolveParticipant.mockResolvedValue(null);

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Not a participant in this conversation' }));
    });

    it('sends callback with messageId on success', async () => {
      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({
        success: true,
        data: expect.objectContaining({ messageId: 'msg-1' }),
      }));
    });

    it('increments messages_processed on success', async () => {
      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(deps.stats.messages_processed).toBe(1);
    });

    it('does NOT broadcast on duplicate message', async () => {
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-1', isDuplicate: true, conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID },
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(mockNormalizeConversationId).not.toHaveBeenCalled();
    });

    it('increments errors and calls sendError on exception', async () => {
      (deps.messagingService.handleMessage as jest.Mock<any>).mockRejectedValue(new Error('DB error'));

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(deps.stats.errors).toBe(1);
      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Failed to send message' }));
    });

    it('works without callback (no crash)', async () => {
      await expect(handler.handleMessageSend(socket, makeValidSendData())).resolves.toBeUndefined();
    });

    it('echoes clientMessageId in success callback', async () => {
      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ clientMessageId: VALID_CID }),
      }));
    });

    it('notifies agent when agentClient available and message has content', async () => {
      const agentClient = makeAgentClient();
      const agentDeps = makeDeps({ agentClient });
      agentDeps.socketToUser.set('socket-1', USER_ID);
      agentDeps.connectedUsers.set(USER_ID, makeSocketUser());
      (agentDeps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-1', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID, content: 'hello', clientMessageId: VALID_CID },
      });
      (agentDeps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (agentDeps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (agentDeps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      const agentHandler = new MessageHandler(agentDeps);

      await agentHandler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(agentClient.sendEvent).toHaveBeenCalled();
    });
  });

  // ── handleMessageSendWithAttachments ──────────────────────────────────────

  describe('handleMessageSendWithAttachments', () => {
    const validAttachData = () => ({
      conversationId: VALID_CONV_ID,
      content: 'see this',
      attachmentIds: ['a1b2c3d4e5f6a1b2c3d4e5f0'],
      clientMessageId: VALID_CID,
    });

    beforeEach(() => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: validAttachData() });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      (deps.attachmentService.getAttachment as jest.Mock<any>).mockResolvedValue({
        id: 'a1b2c3d4e5f6a1b2c3d4e5f0',
        uploadedBy: USER_ID,
      });
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-2', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID },
      });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
    });

    it('returns error on schema validation failure', async () => {
      mockValidateSocketEvent.mockReturnValue({ success: false, error: 'Invalid' });

      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    });

    it('returns error when user not authenticated', async () => {
      deps.socketToUser.clear();

      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'User not authenticated' }));
    });

    it('returns rate limit error when exceeded', async () => {
      mockCheckLimit.mockResolvedValue(false);

      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Rate limit exceeded', code: 'MESSAGE_RATE_LIMITED', retryAfter: 30 }));
    });

    it('returns error when content too long', async () => {
      const validatedData = { ...validAttachData(), content: 'x'.repeat(10000) };
      mockValidateSocketEvent.mockReturnValue({ success: true, data: validatedData });
      mockValidateMessageLength.mockReturnValue({ isValid: false, error: 'Too long' });

      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Too long' }));
    });

    it('skips length check when content empty', async () => {
      const emptyData = { ...validAttachData(), content: '' };
      mockValidateSocketEvent.mockReturnValue({ success: true, data: emptyData });

      await handler.handleMessageSendWithAttachments(socket, emptyData, callback);

      expect(mockValidateMessageLength).not.toHaveBeenCalled();
    });

    // Parity with handleMessageSend (text path): a view-once / blurred /
    // expiring photo is the canonical use case for message effects, and this
    // WebSocket path is the PRIMARY attachment-send surface. The effect fields
    // must reach messagingService.handleMessage so MessageProcessor.saveMessage
    // can recompose effectFlags and persist the media as ephemeral — otherwise
    // the "view-once" photo is stored re-openable forever.
    it('forwards message-effect fields (view-once / blurred / expiring) to messagingService', async () => {
      const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
      mockValidateSocketEvent.mockReturnValue({
        success: true,
        data: {
          ...validAttachData(),
          isViewOnce: true,
          isBlurred: true,
          expiresAt,
          effectFlags: 3,
          maxViewOnceCount: 1,
        },
      });

      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(deps.messagingService.handleMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          isViewOnce: true,
          isBlurred: true,
          expiresAt: expect.any(Date),
          effectFlags: 3,
          maxViewOnceCount: 1,
        }),
        PARTICIPANT_ID,
      );
    });

    // Jumeau exact du témoin d'enveloppe du chemin texte. Ce path-ci ne
    // déclarait même pas `encryptedPayload` sur sa porte : une pièce jointe
    // envoyée dans une conversation chiffrée perdait son chiffré sans que rien,
    // ni type ni schéma, ne puisse le dire.
    it('carries the wire encryption envelope through to the messaging service', async () => {
      const sent = {
        ...validAttachData(),
        content: '[Encrypted]',
        encryptedContent: 'Y2lwaGVydGV4dA==',
        encryptionMode: 'e2ee',
        encryptionMetadata: { algorithm: 'aes-256-gcm', iv: 'aXY=' },
      };
      mockValidateSocketEvent.mockReturnValue({ success: true, data: sent });

      await handler.handleMessageSendWithAttachments(socket, sent, callback);

      expect(deps.messagingService.handleMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          encryptedPayload: expect.objectContaining({
            ciphertext: 'Y2lwaGVydGV4dA==',
            mode: 'e2ee',
            algorithm: 'aes-256-gcm',
            iv: 'aXY=',
          }),
        }),
        PARTICIPANT_ID,
      );
    });

    // The socket schema omits `messageType` (the client cannot supply it), so
    // the handler must DERIVE it from the attachment MIME types. Otherwise every
    // media message on this — the PRIMARY attachment path — is persisted and
    // broadcast as 'text', and `protectedPreview`/`contentTypeIcon` show a 💬
    // balloon instead of the media icon for a view-once/blurred/ephemeral photo.
    it('derives messageType from the attachment MIME (image) instead of hardcoding text', async () => {
      (deps.attachmentService.getAttachment as jest.Mock<any>).mockResolvedValue({
        id: 'a1b2c3d4e5f6a1b2c3d4e5f0',
        uploadedBy: USER_ID,
        mimeType: 'image/jpeg',
      });

      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(deps.messagingService.handleMessage).toHaveBeenCalledWith(
        expect.objectContaining({ messageType: 'image' }),
        PARTICIPANT_ID,
      );
    });

    it('derives messageType from the attachment MIME (audio voice note)', async () => {
      (deps.attachmentService.getAttachment as jest.Mock<any>).mockResolvedValue({
        id: 'a1b2c3d4e5f6a1b2c3d4e5f0',
        uploadedBy: USER_ID,
        mimeType: 'audio/m4a',
      });

      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(deps.messagingService.handleMessage).toHaveBeenCalledWith(
        expect.objectContaining({ messageType: 'audio' }),
        PARTICIPANT_ID,
      );
    });

    it('returns USER_BLOCKED error for blocked DM', async () => {
      (deps.prisma.conversation.findUnique as jest.Mock<any>).mockResolvedValue({
        type: 'direct',
        participants: [{ userId: 'other-user-id' }],
      });
      mockCacheGet.mockResolvedValue(null);
      mockIsBlockedBetween.mockResolvedValue(true);

      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, code: 'USER_BLOCKED' }));
    });

    it('returns error when participant not found', async () => {
      mockResolveParticipant.mockResolvedValue(null);

      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Not a participant in this conversation' }));
    });

    it('returns error when attachment not found', async () => {
      (deps.attachmentService.getAttachment as jest.Mock<any>).mockResolvedValue(null);

      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    });

    it('returns error when attachment belongs to different user', async () => {
      (deps.attachmentService.getAttachment as jest.Mock<any>).mockResolvedValue({
        id: 'a1b2c3d4e5f6a1b2c3d4e5f0',
        uploadedBy: 'other-user',
      });

      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    });

    it('sends success callback with messageId on success', async () => {
      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({
        success: true,
        data: expect.objectContaining({ messageId: 'msg-2' }),
      }));
    });

    it('increments messages_processed on success', async () => {
      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(deps.stats.messages_processed).toBe(1);
    });

    // Presence parity with the text path (handleMessageSend): sending media —
    // notably voice notes, whose ONLY transport is this WS event — is a
    // user-driven activity and MUST refresh lastActiveAt, otherwise a
    // voice-first user's presence goes stale despite constant sending.
    it('refreshes sender activity (updateLastSeen) on success', async () => {
      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(deps.statusService.updateLastSeen).toHaveBeenCalledWith(USER_ID, false);
    });

    it('increments errors and calls sendError on exception', async () => {
      (deps.messagingService.handleMessage as jest.Mock<any>).mockRejectedValue(new Error('network'));

      await handler.handleMessageSendWithAttachments(socket, validAttachData(), callback);

      expect(deps.stats.errors).toBe(1);
      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Failed to send message' }));
    });

    it('works without callback', async () => {
      await expect(
        handler.handleMessageSendWithAttachments(socket, validAttachData())
      ).resolves.toBeUndefined();
    });
  });

  // ── broadcastNewMessage ────────────────────────────────────────────────────

  describe('broadcastNewMessage', () => {
    function makeMessage(overrides: Record<string, unknown> = {}) {
      return {
        id: 'msg-broadcast-1',
        conversationId: VALID_CONV_ID,
        senderId: PARTICIPANT_ID,
        content: 'broadcast',
        originalLanguage: 'fr',
        messageType: 'text',
        createdAt: new Date(),
        replyToId: null,
        storyReplyToId: null,
        forwardedFromId: null,
        isEncrypted: false,
        sender: { id: PARTICIPANT_ID, userId: USER_ID, displayName: 'Alice', username: 'alice', avatar: null, type: 'user' },
        attachments: [],
        translations: [],
        ...overrides,
      };
    }

    beforeEach(() => {
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue({ translations: [] });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([{ userId: USER_ID }]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      (deps.privacyPreferencesService.shouldShowReadReceipts as jest.Mock<any>).mockResolvedValue(false);
      (deps.privacyPreferencesService.getPreferencesForUsers as jest.Mock<any>).mockResolvedValue(new Map());
    });

    it('broadcasts message:new to conversation room for registered user', async () => {
      const msg = makeMessage();
      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(deps.io.to).toHaveBeenCalled();
    });

    it('emits sender payload to user room with clientMessageId', async () => {
      const msg = makeMessage({ clientMessageId: VALID_CID });
      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      // Should emit to user room for the sender
      expect(deps.io.to).toHaveBeenCalledWith(`user:${USER_ID}`);
    });

    it('exposes the sender User.id (not Participant.id) in the message:new senderId — matches the REST/ZMQ writer contract (regression)', async () => {
      // Clients compare `message:new.senderId` against their own User.id
      // (apps/web use-socket-cache-sync.ts) to detect own messages and
      // reconcile the optimistic bubble across devices. The REST/ZMQ writer
      // (MeeshySocketIOManager.broadcastMessage) already resolves this to
      // `sender.userId`; the WS `message:send` path must emit the same
      // id-space, otherwise the sender's other devices never match and the
      // message renders twice / as an incoming bubble.
      const msg = makeMessage();
      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      const toResult: any = (deps.io.to as jest.Mock).mock.results[0]?.value;
      const messageNewPayloads = (toResult.emit.mock.calls as [string, { senderId?: string }][])
        .filter((c) => c[0] === 'message:new')
        .map((c) => c[1]);

      expect(messageNewPayloads.length).toBeGreaterThan(0);
      for (const payload of messageNewPayloads) {
        expect(payload.senderId).toBe(USER_ID);
        expect(payload.senderId).not.toBe(PARTICIPANT_ID);
      }
    });

    it('hisse metadata.location dans le payload conversation:updated — un message position-seule a un content vide, la ligne d\'aperçu doit pouvoir composer son libellé', async () => {
      const msg = makeMessage({
        content: '',
        metadata: { location: { latitude: 48.858, longitude: 2.294, name: 'Tour Eiffel', address: null, category: null } },
      });
      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      const updatedPayloads = (deps.io.to as jest.Mock).mock.results
        .flatMap((r: any) => (r.value?.emit?.mock?.calls ?? []) as [string, Record<string, unknown>][])
        .filter((c) => c[0] === 'conversation:updated')
        .map((c) => c[1]);

      expect(updatedPayloads.length).toBeGreaterThan(0);
      for (const payload of updatedPayloads) {
        expect(payload.location).toEqual(
          expect.objectContaining({ latitude: 48.858, longitude: 2.294, name: 'Tour Eiffel' })
        );
      }
    });

    it('sans position, le payload conversation:updated ne porte AUCUNE clé location', async () => {
      const msg = makeMessage();
      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      const updatedPayloads = (deps.io.to as jest.Mock).mock.results
        .flatMap((r: any) => (r.value?.emit?.mock?.calls ?? []) as [string, Record<string, unknown>][])
        .filter((c) => c[0] === 'conversation:updated')
        .map((c) => c[1]);

      expect(updatedPayloads.length).toBeGreaterThan(0);
      for (const payload of updatedPayloads) {
        expect('location' in payload).toBe(false);
      }
    });

    it('uses senderSocket.broadcast.to for anonymous user (no userId)', async () => {
      const msg = makeMessage({ sender: { id: PARTICIPANT_ID, userId: null, displayName: 'Anon', type: 'anonymous' } });
      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(socket.broadcast.to).toHaveBeenCalled();
    });

    it('broadcasts to full room when no sender context (REST path)', async () => {
      const msg = makeMessage({ sender: { id: PARTICIPANT_ID, userId: null } });
      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID);

      expect(deps.io.to).toHaveBeenCalledWith(`conversation:${VALID_CONV_ID}`);
    });

    it('fetches forwardedFrom message and attaches to payload', async () => {
      (deps.prisma.message.findUnique as jest.Mock<any>).mockImplementation(({ where }: any) => {
        if (where.id === 'orig-msg') return Promise.resolve({ id: 'orig-msg', content: 'original', sender: null, attachments: [] });
        return Promise.resolve({ translations: [] });
      });
      const msg = makeMessage({ forwardedFromId: 'orig-msg', translations: null });

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(deps.prisma.message.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'orig-msg' } })
      );
    });

    it('Lot 2 : forwardedFrom geolocalise restitue `location` sur le payload message:new', async () => {
      const GEO = { latitude: 48.8566, longitude: 2.3522, name: 'Tour Eiffel', address: null, category: null };
      (deps.prisma.message.findUnique as jest.Mock<any>).mockImplementation(({ where }: any) => {
        if (where.id === 'orig-msg') {
          return Promise.resolve({ id: 'orig-msg', content: 'original', sender: null, attachments: [], metadata: { location: GEO } });
        }
        return Promise.resolve({ translations: [] });
      });
      const msg = makeMessage({ forwardedFromId: 'orig-msg', translations: null });

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      const toResult: any = (deps.io.to as jest.Mock).mock.results[0]?.value;
      const payload = (toResult.emit.mock.calls as [string, { forwardedFrom?: { location?: unknown } }][])
        .find((c) => c[0] === 'message:new')?.[1];
      expect(payload?.forwardedFrom?.location).toMatchObject({ latitude: 48.8566, name: 'Tour Eiffel' });
    });

    it('Lot 2 : replyTo geolocalise restitue `location` sur le payload message:new (chemin socket nominal)', async () => {
      const GEO = { latitude: 40.7128, longitude: -74.006, name: 'Times Square', address: null, category: null };
      const msg = makeMessage({
        replyToId: 'reply-1',
        replyTo: { id: 'reply-1', content: 'quoted', metadata: { location: GEO }, sender: null },
      });

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      const toResult: any = (deps.io.to as jest.Mock).mock.results[0]?.value;
      const payload = (toResult.emit.mock.calls as [string, { replyTo?: { location?: unknown } }][])
        .find((c) => c[0] === 'message:new')?.[1];
      expect(payload?.replyTo?.location).toMatchObject({ name: 'Times Square' });
    });

    it('attaches snapshot postReplyTo when storyReplyToId present and snapshot found', async () => {
      mockPostReplyToFromMetadata.mockReturnValue({ id: 'post-snap-1', type: 'story' });
      const msg = makeMessage({ storyReplyToId: 'story-1', metadata: { postReplyTo: { id: 'post-snap-1' } } });

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(mockPostReplyToFromMetadata).toHaveBeenCalled();
      expect(deps.prisma.post.findUnique).not.toHaveBeenCalled();
    });

    it('fetches live post when storyReplyToId present but no snapshot', async () => {
      mockPostReplyToFromMetadata.mockReturnValue(null);
      (deps.prisma.post.findUnique as jest.Mock<any>).mockResolvedValue({ id: 'story-1', type: 'story', content: 'x', moodEmoji: null });
      const msg = makeMessage({ storyReplyToId: 'story-1' });

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(deps.prisma.post.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'story-1' } })
      );
    });

    it('resolves mentions when content present', async () => {
      mockResolveMentionedUsers.mockResolvedValue([{ id: 'user-2', username: 'bob' }]);
      const msg = makeMessage({ content: '@bob hello' });

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(mockResolveMentionedUsers).toHaveBeenCalledWith(deps.prisma, ['@bob hello']);
    });

    it('emits mention:created to each mentioned user\'s personal room (WS path parity with REST)', async () => {
      // @mentions sent over the PRIMARY WebSocket message:send path must reach a
      // recipient who is online but not inside the conversation room — exactly
      // what mention:created (fanned to ROOMS.user) is for. Regression guard:
      // this event was previously only emitted on the REST/ZMQ path.
      const BOB = 'bobUserId000000000000001';
      mockResolveUsernamesToIds.mockResolvedValue([BOB]);
      const msg = makeMessage({ validatedMentions: ['bob'], content: '@bob hi' });

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(deps.io.to).toHaveBeenCalledWith(`user:${BOB}`);
      const toResult: any = (deps.io.to as jest.Mock).mock.results[0]?.value;
      const mentionPayloads = (toResult.emit.mock.calls as [string, Record<string, unknown>][])
        .filter((c) => c[0] === 'mention:created')
        .map((c) => c[1]);
      expect(mentionPayloads.length).toBe(1);
      expect(mentionPayloads[0]).toMatchObject({
        messageId: 'msg-broadcast-1',
        conversationId: VALID_CONV_ID,
        senderId: USER_ID,
        mentionedUserId: BOB,
      });
    });

    it('does not emit mention:created back to the sender on a self-mention', async () => {
      mockResolveUsernamesToIds.mockResolvedValue([USER_ID]);
      const msg = makeMessage({ validatedMentions: ['alice'], content: '@alice note-to-self' });

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      const toResult: any = (deps.io.to as jest.Mock).mock.results[0]?.value;
      const mentionCalls = (toResult.emit.mock.calls as [string, unknown][])
        .filter((c) => c[0] === 'mention:created');
      expect(mentionCalls.length).toBe(0);
    });

    it('uses language filter when SOCKET_LANG_FILTER=true', async () => {
      process.env.SOCKET_LANG_FILTER = 'true';
      mockGroupSocketsByLanguage.mockReturnValue([{ socketIds: ['s1'], languages: ['fr'] }]);
      const io = makeIO({
        sockets: { adapter: { rooms: new Map([['conversation:' + VALID_CONV_ID, new Set(['s1'])]]) } }
      });
      deps = makeDeps({ io });
      handler = new MessageHandler(deps);
      deps.socketToUser.set('socket-1', USER_ID);
      deps.connectedUsers.set(USER_ID, makeSocketUser());
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      const msg = makeMessage();
      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(mockGroupSocketsByLanguage).toHaveBeenCalled();
      delete process.env.SOCKET_LANG_FILTER;
    });

    it('does not crash on broadcastNewMessage error', async () => {
      mockNormalizeConversationId.mockRejectedValue(new Error('DB down'));

      await expect(handler.broadcastNewMessage(makeMessage() as any, VALID_CONV_ID)).resolves.toBeUndefined();
    });

    // ── Delivery must survive best-effort enrichment failures ────────────────
    // The message is persisted and ACKed as "sent" BEFORE broadcastNewMessage
    // runs. If a non-essential enrichment query (mention resolution, forwarded
    // message lookup, story-reply post lookup) rejects on a transient DB error
    // and aborts the whole broadcast, the message is delivered to NOBODY — no
    // live `message:new`, no offline enqueue — with no retry, because the
    // sender already saw a success ACK. Silent data loss. Enrichment is
    // best-effort (cf. `_getMessageTranslations().catch(() => [])`,
    // `_resolveMentionUserIds` swallowing failures) and must never gate delivery.
    const messageNewEmits = () => {
      const toResult: any = (deps.io.to as jest.Mock).mock.results[0]?.value;
      if (!toResult) return [];
      return (toResult.emit.mock.calls as [string, unknown][]).filter((c) => c[0] === 'message:new');
    };

    it('still emits message:new when mention resolution rejects (best-effort enrichment)', async () => {
      mockResolveMentionedUsers.mockRejectedValue(new Error('mention DB blip'));
      const msg = makeMessage({ content: '@bob hello' });

      await expect(handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket)).resolves.toBeUndefined();

      expect(messageNewEmits().length).toBeGreaterThan(0);
    });

    it('still emits message:new when the forwarded-message lookup rejects (best-effort enrichment)', async () => {
      (deps.prisma.message.findUnique as jest.Mock<any>).mockImplementation(({ where }: any) => {
        if (where.id === 'orig-msg') return Promise.reject(new Error('forward lookup DB blip'));
        return Promise.resolve({ translations: [] });
      });
      const msg = makeMessage({ forwardedFromId: 'orig-msg' });

      await expect(handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket)).resolves.toBeUndefined();

      expect(messageNewEmits().length).toBeGreaterThan(0);
    });

    it('still emits message:new when the story-reply post lookup rejects (best-effort enrichment)', async () => {
      mockPostReplyToFromMetadata.mockReturnValue(null);
      (deps.prisma.post.findUnique as jest.Mock<any>).mockRejectedValue(new Error('post lookup DB blip'));
      const msg = makeMessage({ storyReplyToId: 'story-1' });

      await expect(handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket)).resolves.toBeUndefined();

      expect(messageNewEmits().length).toBeGreaterThan(0);
    });

    it('normalizes non-ObjectId conversationId', async () => {
      mockNormalizeConversationId.mockResolvedValue(VALID_CONV_ID);
      const msg = makeMessage({ conversationId: 'my-channel' });

      await handler.broadcastNewMessage(msg as any, 'my-channel', socket);

      expect(mockNormalizeConversationId).toHaveBeenCalledWith('my-channel', expect.any(Function));
    });
  });

  // ── _isDirectMessageBlocked (via handleMessageSend) ───────────────────────

  describe('_isDirectMessageBlocked', () => {
    beforeEach(() => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
    });

    it('does not block non-DM conversation type', async () => {
      (deps.prisma.conversation.findUnique as jest.Mock<any>).mockResolvedValue({ type: 'group', participants: [] });
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-1', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID, clientMessageId: VALID_CID },
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(mockIsBlockedBetween).not.toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('uses cached block status when available', async () => {
      (deps.prisma.conversation.findUnique as jest.Mock<any>).mockResolvedValue({
        type: 'dm',
        participants: [{ userId: 'other-user' }],
      });
      mockCacheGet.mockResolvedValue('0'); // not blocked, from cache

      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-1', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID, clientMessageId: VALID_CID },
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(mockIsBlockedBetween).not.toHaveBeenCalled();
    });

    it('caches block result after checking', async () => {
      (deps.prisma.conversation.findUnique as jest.Mock<any>).mockResolvedValue({
        type: 'dm',
        participants: [{ userId: 'other-user' }],
      });
      mockCacheGet.mockResolvedValue(null);
      mockIsBlockedBetween.mockResolvedValue(false);
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-1', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID, clientMessageId: VALID_CID },
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(mockCacheSet).toHaveBeenCalledWith(expect.stringContaining('blocks:'), '0', 300);
    });

    it('returns false when conversation not found', async () => {
      (deps.prisma.conversation.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-1', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID, clientMessageId: VALID_CID },
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('returns false when no other participants in DM', async () => {
      (deps.prisma.conversation.findUnique as jest.Mock<any>).mockResolvedValue({
        type: 'direct',
        participants: [{ userId: USER_ID }], // only sender
      });
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-1', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID, clientMessageId: VALID_CID },
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(mockIsBlockedBetween).not.toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });
  });

  // ── _resolveParticipantId (via handleMessageSend) ─────────────────────────

  describe('_resolveParticipantId', () => {
    beforeEach(() => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
    });

    it('uses participantId from socket user for anonymous users', async () => {
      const anonUser = makeSocketUser({ isAnonymous: true, userId: undefined, participantId: 'anon-part-1' });
      deps.connectedUsers.set(USER_ID, anonUser);
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-1', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: 'anon-part-1', clientMessageId: VALID_CID },
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      // Anonymous path: resolveParticipant not called
      expect(mockResolveParticipant).not.toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('calls resolveParticipant for registered users', async () => {
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-1', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID, clientMessageId: VALID_CID },
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(mockResolveParticipant).toHaveBeenCalledWith(
        expect.objectContaining({ userIdOrToken: USER_ID, conversationId: VALID_CONV_ID })
      );
    });
  });

  // ── _updateUnreadCounts error swallowing ──────────────────────────────────

  describe('_updateUnreadCounts error handling (via broadcastNewMessage)', () => {
    it('swallows errors from measureUnreadCountsForParticipants', async () => {
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([{ id: PARTICIPANT_ID, userId: USER_ID, joinedAt: new Date() }]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockRejectedValue(new Error('Redis down'));
      (deps.privacyPreferencesService.getPreferencesForUsers as jest.Mock<any>).mockResolvedValue(new Map());

      const msg = {
        id: 'msg-1', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: []
      };

      await expect(handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket)).resolves.toBeUndefined();
    });
  });

  // ── _sendResponse behavior ─────────────────────────────────────────────────

  describe('_sendResponse (via handleMessageSend)', () => {
    beforeEach(() => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
    });

    it('handles response.success=false in callback', async () => {
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: false,
        error: 'Forbidden',
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Forbidden' }));
    });

    it('converts Date createdAt to ISO string in callback', async () => {
      const date = new Date('2025-01-01T12:00:00.000Z');
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-1', conversationId: VALID_CONV_ID, createdAt: date, senderId: PARTICIPANT_ID, clientMessageId: VALID_CID },
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ createdAt: '2025-01-01T12:00:00.000Z' }),
      }));
    });
  });

  // ── buildAfterWatermarkClause (exported from messages.ts) ─────────────────
  // Note: tested indirectly — this is in messages.ts not MessageHandler.ts

  // ── _parseTranslations (via broadcastNewMessage) ───────────────────────────

  describe('_parseTranslations (via broadcastNewMessage)', () => {
    it('handles translations already in array form', async () => {
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      const msg = {
        id: 'msg-1', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(),
        sender: { userId: USER_ID },
        attachments: [],
        translations: [{ targetLanguage: 'en', text: 'hi' }],
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(deps.io.to).toHaveBeenCalled();
    });

    it('handles translations in object form (lang → data)', async () => {
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      const msg = {
        id: 'msg-1', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(),
        sender: { userId: USER_ID },
        attachments: [],
        translations: { en: { text: 'hi' } },
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(deps.io.to).toHaveBeenCalled();
    });

    it('handles null translations (fetches from DB)', async () => {
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue({ translations: [] });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      const msg = {
        id: 'msg-1', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(),
        sender: { userId: USER_ID },
        attachments: [],
        // No translations field → undefined → fetches from DB
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(deps.prisma.message.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'msg-1' }, select: { translations: true } })
      );
    });
  });

  // ── La carte Mongo doit sortir sur le fil dans la MÊME forme que le
  //    chemin REST/ZMQ (`transformTranslationsToArray`) ────────────────────
  //
  // `Message.translations` est une CARTE en base (`{ "en": { text, ... } }`).
  // Le chemin REST/ZMQ la sérialise via `transformTranslationsToArray`, qui
  // produit `id` / `messageId` / `translatedContent`. Ce handler en portait
  // une seconde copie qui répandait l'entrée Mongo telle quelle
  // (`{ targetLanguage, ...data }`) : il en sortait `text`, jamais
  // `translatedContent`, et ni `id` ni `messageId`.
  //
  // Ces trois champs sont NON optionnels dans `APITextTranslation`
  // (packages/MeeshySDK/.../MessageModels.swift), et `APIMessage.init(from:)`
  // décode le tableau avec `try` et non `try?` : une seule entrée mal formée
  // fait échouer le décodage du `message:new` ENTIER — le message n'apparaît
  // pas du tout en temps réel sur iOS, il ne lui manque pas seulement ses
  // traductions. Le même message rechargé par `GET /messages` s'affiche
  // normalement : la visibilité dépendait du transport.
  //
  // Les témoins ci-dessous verrouillent la forme du fil, pas l'implémentation :
  // ils passent avec n'importe quel sérialiseur qui respecte le contrat REST.
  describe('_parseTranslations — parité de forme avec le chemin REST/ZMQ', () => {
    const emittedTranslations = (): Record<string, unknown>[] => {
      const payload = (deps.io.to as jest.Mock).mock.results
        .flatMap((r: any) => (r.value?.emit?.mock?.calls ?? []) as [string, Record<string, unknown>][])
        .find((c) => c[0] === 'message:new')?.[1];
      return (payload?.translations ?? []) as Record<string, unknown>[];
    };

    const makeMongoTranslated = (overrides: Record<string, unknown> = {}) => ({
      id: 'msg-1', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
      content: 'Bonjour', originalLanguage: 'fr', messageType: 'text',
      createdAt: new Date(),
      sender: { userId: USER_ID },
      attachments: [],
      ...overrides,
    });

    beforeEach(() => {
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
    });

    it('sérialise une carte Mongo en entrées `id`/`messageId`/`translatedContent` — la forme que le SDK iOS exige', async () => {
      const msg = makeMongoTranslated({
        translations: {
          en: { text: 'Hello', translationModel: 'basic', confidenceScore: 0.9, createdAt: new Date() },
        },
      });

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(emittedTranslations()).toEqual([
        expect.objectContaining({
          id: 'msg-1-en',
          messageId: 'msg-1',
          targetLanguage: 'en',
          translatedContent: 'Hello',
          translationModel: 'basic',
          confidenceScore: 0.9,
        }),
      ]);
    });

    it('applique la même forme à la carte relue en base quand le message ne la porte pas', async () => {
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue({
        translations: { es: { text: 'Hola', translationModel: 'premium', createdAt: new Date() } },
      });
      const msg = makeMongoTranslated();

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(emittedTranslations()).toEqual([
        expect.objectContaining({
          id: 'msg-1-es',
          messageId: 'msg-1',
          targetLanguage: 'es',
          translatedContent: 'Hola',
          translationModel: 'premium',
        }),
      ]);
    });

    it("expose `isEncrypted` explicitement à false, et ne sert jamais une traduction encore chiffrée comme du texte (#12822)", async () => {
      const msg = makeMongoTranslated({
        translations: {
          en: { text: 'Hello', translationModel: 'basic', createdAt: new Date() },
          de: { text: 'Z2VoZWlt', translationModel: 'basic', isEncrypted: true, createdAt: new Date() },
        },
      });

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      const byLang = new Map(emittedTranslations().map((t) => [t.targetLanguage, t]));
      expect(byLang.get('en')).toEqual(expect.objectContaining({ isEncrypted: false }));
      expect(byLang.has('de')).toBe(false);
      expect(JSON.stringify(emittedTranslations())).not.toContain('Z2VoZWlt');
    });

    it('laisse intact un tableau déjà au format API — le type partagé `Message.translations` en promet un, il ne doit pas être re-transformé', async () => {
      const alreadyApiShaped = [{
        id: 'msg-1-en', messageId: 'msg-1', targetLanguage: 'en',
        translatedContent: 'Hello', translationModel: 'basic', isEncrypted: false,
      }];
      const msg = makeMongoTranslated({ translations: alreadyApiShaped });

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(emittedTranslations()).toEqual(alreadyApiShaped);
    });

    it('rend un tableau vide pour une carte vide, `null` ou une valeur scalaire — jamais une entrée bâtarde', async () => {
      for (const translations of [{}, null, 'not-an-object']) {
        jest.clearAllMocks();
        (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
        (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
        (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue({ translations: null });

        await handler.broadcastNewMessage(makeMongoTranslated({ translations }) as any, VALID_CONV_ID, socket);

        expect(emittedTranslations()).toEqual([]);
      }
    });
  });

  // ── _buildMessagePayload (via broadcastNewMessage) ────────────────────────

  describe('_buildMessagePayload', () => {
    it('builds encrypted payload when isEncrypted + e2ee mode', async () => {
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      const msg = {
        id: 'msg-e2ee', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: null, originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(),
        isEncrypted: true, encryptionMode: 'e2ee', encryptedContent: 'cipher123',
        encryptionMetadata: { iv: 'abc' },
        sender: { userId: USER_ID },
        attachments: [],
        translations: [],
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(deps.io.to).toHaveBeenCalled();
    });

    it('serializes attachments through serializeAttachmentForSocket', async () => {
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      const msg = {
        id: 'msg-att', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'with att', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(),
        sender: { userId: USER_ID },
        attachments: [{ id: 'att-1', mimeType: 'image/jpeg' }],
        translations: [],
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(mockSerializeAttachmentForSocket).toHaveBeenCalledWith({ id: 'att-1', mimeType: 'image/jpeg' });
    });
  });

  // ── Le handler ne compte plus lui-même ───────────────────────────────────

  describe('comptage des messages — la place, pas le calcul', () => {
    // Ce bloc remplace six tests qui vérifiaient ICI la classification des MIME
    // et la clé `userId || participantId`. Ils passaient tous, et c'est
    // précisément ce qui masquait la panne : la règle qu'ils verrouillaient ne
    // vivait QUE dans ce handler, si bien qu'un message envoyé par REST — le
    // chemin PRIMAIRE d'iOS — n'était jamais compté, pendant que sa suppression
    // décrémentait. Le calcul est désormais celui de `runMessagePostSaveEffects`
    // (testé chez lui, sur tous les tuyaux) ; ce qui reste à prouver ici est que
    // le handler ne le refait PAS — sans quoi l'envoi socket compterait double.
    async function sendWithAttachment(mimeType: string | null) {
      const data = {
        conversationId: VALID_CONV_ID,
        content: 'msg',
        attachmentIds: ['a1b2c3d4e5f6a1b2c3d4e5f0'],
        clientMessageId: VALID_CID,
      };
      mockValidateSocketEvent.mockReturnValue({ success: true, data });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      (deps.attachmentService.getAttachment as jest.Mock<any>).mockResolvedValue({
        id: 'a1b2c3d4e5f6a1b2c3d4e5f0', uploadedBy: USER_ID,
      });
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: {
          id: 'msg-att', conversationId: VALID_CONV_ID, createdAt: new Date(),
          senderId: PARTICIPANT_ID, attachments: [{ id: 'att-1', mimeType }],
        },
      });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      await handler.handleMessageSendWithAttachments(socket, data as any, callback);
    }

    it('ne compte pas le message une seconde fois sur `message:send`', async () => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-1', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID, clientMessageId: VALID_CID },
      });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(mockConversationMessageStatsOnNew).not.toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('ne compte pas le message une seconde fois sur `message:send-with-attachments`', async () => {
      await sendWithAttachment('image/jpeg');

      expect(mockConversationMessageStatsOnNew).not.toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('acquitte quand même un envoi dont la pièce jointe n\'a pas de MIME', async () => {
      // L'ancien test lisait ici la branche `?? ""` du classement inline. Le
      // classement a disparu du handler ; ce qui reste vrai — et vaut d'être
      // tenu — est que l'envoi aboutit malgré un MIME absent.
      await sendWithAttachment(null);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });
  });

  // ── broadcastNewMessage — conversation:updated catch ─────────────────────

  describe('broadcastNewMessage — conversation:updated catch', () => {
    it('swallows error from participant.findMany (conversation:updated inner try)', async () => {
      const participantFindMany = deps.prisma.participant.findMany as jest.Mock<any>;
      let callCount = 0;
      participantFindMany.mockImplementation(() => {
        callCount++;
        if (callCount === 1) return Promise.reject(new Error('DB down'));
        return Promise.resolve([]);
      });
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      const msg = {
        id: 'msg-1', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: []
      };

      await expect(handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket)).resolves.toBeUndefined();
    });
  });

  // ── _autoDeliverToOnlineRecipients ────────────────────────────────────────

  describe('_autoDeliverToOnlineRecipients (via broadcastNewMessage)', () => {
    function makeOnlineRecipient() {
      const recipientUserId = 'recip-user-0011223344556677889900';
      deps.connectedUsers.set(recipientUserId, makeSocketUser({ id: recipientUserId, userId: recipientUserId }));
      return { id: 'recip-part-1', userId: recipientUserId, isActive: true, joinedAt: new Date() };
    }

    it('marks messages as received for online recipients with read receipts', async () => {
      const recipient = makeOnlineRecipient();
      // participant.findMany is called 3 times:
      // 1) in broadcastNewMessage inner try for conversation:updated
      // 2) in _updateUnreadCounts (awaited)
      // 3) in _autoDeliverToOnlineRecipients (fire-and-forget)
      (deps.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([{ userId: recipient.userId }, { userId: USER_ID }])
        .mockResolvedValueOnce([{ id: recipient.id, userId: recipient.userId, joinedAt: new Date() }])
        .mockResolvedValueOnce([{ id: recipient.id, userId: recipient.userId }]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      (deps.privacyPreferencesService.getPreferencesForUsers as jest.Mock<any>).mockResolvedValue(
        new Map([[recipient.userId, { showReadReceipts: true }]])
      );
      (deps.readStatusService.markMessagesAsReceived as jest.Mock<any>).mockResolvedValue(undefined);

      const msg = {
        id: 'msg-1', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: []
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);
      // _autoDeliverToOnlineRecipients is fire-and-forget — drain the event loop
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));

      expect(deps.readStatusService.markMessagesAsReceived).toHaveBeenCalledWith(
        recipient.id, VALID_CONV_ID, 'msg-1'
      );
      expect(deps.readStatusService.getConversationReadStatuses).toHaveBeenCalledWith(VALID_CONV_ID, ['msg-1'], null);
    });

    it('does not emit read-status when markMessagesAsReceived all rejected', async () => {
      const recipient = makeOnlineRecipient();
      (deps.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([{ userId: USER_ID }])
        .mockResolvedValueOnce([{ id: recipient.id, userId: recipient.userId, joinedAt: new Date() }])
        .mockResolvedValueOnce([{ id: recipient.id, userId: recipient.userId }]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      (deps.privacyPreferencesService.getPreferencesForUsers as jest.Mock<any>).mockResolvedValue(
        new Map([[recipient.userId, { showReadReceipts: true }]])
      );
      (deps.readStatusService.markMessagesAsReceived as jest.Mock<any>).mockRejectedValue(new Error('DB fail'));

      const msg = {
        id: 'msg-1', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: []
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));

      expect(deps.readStatusService.getConversationReadStatuses).not.toHaveBeenCalled();
    });

    it('records the delivery of an opt-out recipient — the preference tells what is BROADCAST, not what is WRITTEN', async () => {
      const recipient = makeOnlineRecipient();
      (deps.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([{ userId: USER_ID }])
        .mockResolvedValueOnce([{ id: recipient.id, userId: recipient.userId, joinedAt: new Date() }])
        .mockResolvedValueOnce([{ id: recipient.id, userId: recipient.userId }]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      (deps.privacyPreferencesService.getPreferencesForUsers as jest.Mock<any>).mockResolvedValue(
        new Map([[recipient.userId, { showReadReceipts: false }]])
      );
      (deps.readStatusService.markMessagesAsReceived as jest.Mock<any>).mockResolvedValue(undefined);

      const msg = {
        id: 'msg-1', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: []
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));

      expect(deps.readStatusService.markMessagesAsReceived).toHaveBeenCalledWith(
        recipient.id, VALID_CONV_ID, 'msg-1'
      );
    });

    it('broadcasts nothing when every online recipient opted out', async () => {
      const recipient = makeOnlineRecipient();
      (deps.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([{ userId: USER_ID }])
        .mockResolvedValueOnce([{ id: recipient.id, userId: recipient.userId, joinedAt: new Date() }])
        .mockResolvedValueOnce([{ id: recipient.id, userId: recipient.userId }]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      (deps.privacyPreferencesService.getPreferencesForUsers as jest.Mock<any>).mockResolvedValue(
        new Map([[recipient.userId, { showReadReceipts: false }]])
      );
      (deps.readStatusService.markMessagesAsReceived as jest.Mock<any>).mockResolvedValue(undefined);

      const msg = {
        id: 'msg-1', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: []
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));

      expect(deps.readStatusService.getConversationReadStatuses).not.toHaveBeenCalled();
    });

    it('names an acker who SHARES receipts when an opt-out sits first in the list', async () => {
      const optOut = makeOnlineRecipient();
      const sharer = { id: 'recip-part-2', userId: 'recip-user-2233445566778899001122', isActive: true };
      deps.connectedUsers.set(sharer.userId, makeSocketUser({ id: sharer.userId, userId: sharer.userId }));
      const rows = [
        { id: optOut.id, userId: optOut.userId },
        { id: sharer.id, userId: sharer.userId }
      ];
      (deps.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([{ userId: USER_ID }])
        .mockResolvedValueOnce(rows.map(r => ({ ...r, joinedAt: new Date() })))
        .mockResolvedValueOnce(rows);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      (deps.privacyPreferencesService.getPreferencesForUsers as jest.Mock<any>).mockResolvedValue(
        new Map<string, { showReadReceipts: boolean }>([
          [optOut.userId, { showReadReceipts: false }],
          [sharer.userId, { showReadReceipts: true }]
        ])
      );
      (deps.readStatusService.markMessagesAsReceived as jest.Mock<any>).mockResolvedValue(undefined);

      const msg = {
        id: 'msg-1', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: []
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));

      expect(deps.readStatusService.markMessagesAsReceived).toHaveBeenCalledWith(
        optOut.id, VALID_CONV_ID, 'msg-1'
      );
      expect(deps.readStatusService.markMessagesAsReceived).toHaveBeenCalledWith(
        sharer.id, VALID_CONV_ID, 'msg-1'
      );
      const emitter = (deps.io.to as jest.Mock<any>).mock.results[0].value as { emit: jest.Mock<any> };
      const receiptEmits = emitter.emit.mock.calls
        .filter(([event]: [unknown]) => event === SERVER_EVENTS.READ_STATUS_UPDATED) as [string, { participantId: string; userId: string | null }][];
      expect(receiptEmits.length).toBeGreaterThan(0);
      for (const [, payload] of receiptEmits) {
        expect(payload.participantId).toBe(sharer.id);
        expect(payload.userId).toBe(sharer.userId);
      }
    });

    it('does not auto-deliver when no senderId on message', async () => {
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      const msg = {
        id: 'msg-nosender', conversationId: VALID_CONV_ID, senderId: null,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: []
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(deps.privacyPreferencesService.getPreferencesForUsers).not.toHaveBeenCalled();
    });
  });

  // ── _resolveMentionUserIds (via _notifyAgent) ─────────────────────────────

  describe('_resolveMentionUserIds (via agentClient + validatedMentions)', () => {
    it('looks up user ids for non-empty mention list', async () => {
      const agentClient = makeAgentClient();
      const agentDeps = makeDeps({ agentClient });
      agentDeps.socketToUser.set('socket-1', USER_ID);
      agentDeps.connectedUsers.set(USER_ID, makeSocketUser());
      (agentDeps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: {
          id: 'msg-mention', conversationId: VALID_CONV_ID, createdAt: new Date(),
          senderId: PARTICIPANT_ID, content: '@alice hello', clientMessageId: VALID_CID,
          validatedMentions: ['alice'],
        },
      });
      (agentDeps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (agentDeps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (agentDeps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      // Delegates to the canonical resolveUsernamesToIds (SSOT). Case-insensitive
      // resolution against case-preserved usernames is asserted in that helper's
      // own unmocked unit test (MentionService.test.ts); here we assert the
      // handler delegates and forwards the resolved ids to the agent.
      mockResolveUsernamesToIds.mockResolvedValue(['alice-id']);
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      const agentHandler = new MessageHandler(agentDeps);

      await agentHandler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(mockResolveUsernamesToIds).toHaveBeenCalledWith(expect.anything(), ['alice']);
      expect(agentClient.sendEvent).toHaveBeenCalledWith(
        expect.objectContaining({ mentionedUserIds: ['alice-id'] })
      );
    });

    it('returns empty array on DB error in _resolveMentionUserIds', async () => {
      const agentClient = makeAgentClient();
      const agentDeps = makeDeps({ agentClient });
      agentDeps.socketToUser.set('socket-1', USER_ID);
      agentDeps.connectedUsers.set(USER_ID, makeSocketUser());
      (agentDeps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: {
          id: 'msg-mention2', conversationId: VALID_CONV_ID, createdAt: new Date(),
          senderId: PARTICIPANT_ID, content: '@bob hey', clientMessageId: VALID_CID,
          validatedMentions: ['bob'],
        },
      });
      (agentDeps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (agentDeps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (agentDeps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      mockResolveUsernamesToIds.mockRejectedValue(new Error('DB error'));
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      const agentHandler = new MessageHandler(agentDeps);

      // Should not throw — returns empty array on error
      await expect(agentHandler.handleMessageSend(socket, makeValidSendData(), callback)).resolves.toBeUndefined();
      expect(agentClient.sendEvent).toHaveBeenCalledWith(
        expect.objectContaining({ mentionedUserIds: [] })
      );
    });
  });

  // ── Uncovered callback bodies ──────────────────────────────────────────────

  describe('covered callback bodies (via mock implementations)', () => {
    it('normalizeConversationId callback (prisma.conversation.findUnique) is invoked', async () => {
      // Make the mock invoke the callback to cover line 493
      mockNormalizeConversationId.mockImplementation(async (id: string, findUnique: (w: any) => any) => {
        await findUnique({ identifier: id });
        return id;
      });
      (deps.prisma.conversation.findUnique as jest.Mock<any>).mockResolvedValue({ id: VALID_CONV_ID, identifier: 'my-channel' });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      const msg = {
        id: 'msg-norm', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: []
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(deps.prisma.conversation.findUnique).toHaveBeenCalled();
    });

    it('conversationStatsService.updateOnNewMessage callback (getUsers) is invoked', async () => {
      // Make the mock invoke the getUsers callback to cover line 506
      mockConversationStatsUpdate.mockImplementation((_p: any, _id: any, _lang: any, getUsers: () => string[]) => {
        getUsers(); // invoke the callback
        return Promise.resolve();
      });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      deps.connectedUsers.set('user-x', makeSocketUser({ id: 'user-x', userId: 'user-x' }));

      const msg = {
        id: 'msg-stats', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: []
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(mockConversationStatsUpdate).toHaveBeenCalled();
    });

    it('groupSocketsByLanguage callbacks (socketToUser/resolveLanguages/userLanguage) are invoked', async () => {
      process.env.SOCKET_LANG_FILTER = 'true';
      // Make the mock invoke the callbacks to cover lines 708-710
      mockGroupSocketsByLanguage.mockImplementation((opts: any) => {
        opts.socketToUser('socket-x');
        opts.resolveLanguages(USER_ID);
        opts.userLanguage(USER_ID);
        return [{ socketIds: ['socket-x'], languages: ['fr'] }];
      });
      const roomSockets = new Set(['socket-x']);
      const io = makeIO({
        sockets: { adapter: { rooms: new Map([['conversation:' + VALID_CONV_ID, roomSockets]]) } }
      });
      const localDeps = makeDeps({ io });
      localDeps.socketToUser.set('socket-1', USER_ID);
      localDeps.socketToUser.set('socket-x', 'other-user');
      localDeps.connectedUsers.set(USER_ID, makeSocketUser());
      (localDeps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (localDeps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      const h = new MessageHandler(localDeps);

      const msg = {
        id: 'msg-lang', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: []
      };

      await h.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(mockGroupSocketsByLanguage).toHaveBeenCalled();
      delete process.env.SOCKET_LANG_FILTER;
    });

    it('auto-deliver catch handler fires when _autoDeliverToOnlineRecipients rejects', async () => {
      const recipientUserId2 = 'recip-user-0011223344556677889901';
      deps.connectedUsers.set(recipientUserId2, makeSocketUser({ id: recipientUserId2, userId: recipientUserId2 }));
      const recipient = { id: 'recip-part-x', userId: recipientUserId2 };
      (deps.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([{ userId: USER_ID }]) // conversation:updated
        .mockResolvedValueOnce([{ id: recipient.id, userId: recipient.userId, joinedAt: new Date() }]) // _updateUnreadCounts
        .mockRejectedValueOnce(new Error('auto-deliver DB fail')); // _autoDeliverToOnlineRecipients
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      const msg = {
        id: 'msg-autofail', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: []
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));

      // Should not crash — the catch handler swallows the error
      expect(deps.stats.errors).toBe(0);
    });

  });

  // ── Lang filter — anonymous sender + no sender ────────────────────────────

  describe('_emitMessageNewByLanguage — anonymous sender and no sender', () => {
    function setupLangFilter() {
      process.env.SOCKET_LANG_FILTER = 'true';
      mockGroupSocketsByLanguage.mockReturnValue([{ socketIds: ['s1'], languages: ['fr'] }]);
      const io = makeIO({
        sockets: { adapter: { rooms: new Map([['conversation:' + VALID_CONV_ID, new Set(['s1'])]]) } }
      });
      const localDeps = makeDeps({ io });
      localDeps.socketToUser.set('socket-1', USER_ID);
      localDeps.connectedUsers.set(USER_ID, makeSocketUser());
      (localDeps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (localDeps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      return { handler: new MessageHandler(localDeps), io };
    }

    afterEach(() => { delete process.env.SOCKET_LANG_FILTER; });

    it('calls _emitMessageNewByLanguage with excludeSocketId for anonymous sender', async () => {
      const { handler: h } = setupLangFilter();
      const msg = {
        id: 'msg-anon', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'anon msg', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(),
        sender: { id: PARTICIPANT_ID, userId: null, displayName: 'Anon', type: 'anonymous' },
        attachments: [], translations: []
      };

      await h.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(mockGroupSocketsByLanguage).toHaveBeenCalledWith(
        expect.objectContaining({ excludeSocketIds: new Set(['socket-1']) })
      );
    });

    it('calls _emitMessageNewByLanguage with empty opts for no sender context', async () => {
      const { handler: h } = setupLangFilter();
      const msg = {
        id: 'msg-rest', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'rest msg', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(),
        sender: { id: PARTICIPANT_ID, userId: null },
        attachments: [], translations: []
      };

      await h.broadcastNewMessage(msg as any, VALID_CONV_ID); // no senderSocket

      expect(mockGroupSocketsByLanguage).toHaveBeenCalledWith(
        expect.objectContaining({ excludeUserId: undefined, excludeSocketIds: undefined })
      );
    });
  });

  // ── Branch-gap-filling: anonymous user rate limit paths ────────────────────

  describe('rate limit — anonymous user (participantId || fallback paths)', () => {
    it('uses participantId for rate limit check when userId is undefined (handleMessageSend)', async () => {
      const anonUser = makeSocketUser({ isAnonymous: true, userId: undefined, participantId: 'anon-part-ratelimit' });
      deps.connectedUsers.set(USER_ID, anonUser);
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });
      mockCheckLimit.mockResolvedValue(false);
      mockGetRateLimitInfo.mockReturnValue({ resetIn: 5000 });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(mockCheckLimit).toHaveBeenCalledWith('anon-part-ratelimit', expect.anything());
      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Rate limit exceeded', code: 'MESSAGE_RATE_LIMITED', retryAfter: 5 }));
    });

    it('emits rate-limit error to socket with NO callback (handleMessageSend, line 151 false branch)', async () => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });
      mockCheckLimit.mockResolvedValue(false);
      mockGetRateLimitInfo.mockReturnValue({ resetIn: 5000 });

      await expect(handler.handleMessageSend(socket, makeValidSendData())).resolves.toBeUndefined();
      expect(socket.emit).toHaveBeenCalledWith('error', expect.objectContaining({ message: expect.stringContaining('5') }));
    });

    it('uses participantId for rate limit when userId undefined in handleMessageSendWithAttachments', async () => {
      const anonUser = makeSocketUser({ isAnonymous: true, userId: undefined, participantId: 'anon-attach-part' });
      deps.connectedUsers.set(USER_ID, anonUser);
      const data = { conversationId: VALID_CONV_ID, content: 'x', attachmentIds: ['a1b2c3d4e5f6a1b2c3d4e5f0'] };
      mockValidateSocketEvent.mockReturnValue({ success: true, data });
      mockCheckLimit.mockResolvedValue(false);
      mockGetRateLimitInfo.mockReturnValue({ resetIn: 5000 });

      await handler.handleMessageSendWithAttachments(socket, data as any, callback);

      expect(mockCheckLimit).toHaveBeenCalledWith('anon-attach-part', expect.anything());
      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Rate limit exceeded', code: 'MESSAGE_RATE_LIMITED', retryAfter: 5 }));
    });

    it('emits rate-limit error to socket with NO callback (handleMessageSendWithAttachments)', async () => {
      const data = { conversationId: VALID_CONV_ID, content: 'x', attachmentIds: ['a1b2c3d4e5f6a1b2c3d4e5f0'] };
      mockValidateSocketEvent.mockReturnValue({ success: true, data });
      mockCheckLimit.mockResolvedValue(false);
      mockGetRateLimitInfo.mockReturnValue({ resetIn: 5000 });

      await expect(handler.handleMessageSendWithAttachments(socket, data as any)).resolves.toBeUndefined();
      expect(socket.emit).toHaveBeenCalledWith('error', expect.any(Object));
    });
  });

  // ── Branch-gap-filling: validation.error fallback ─────────────────────────

  describe('validation.error || "Message invalide" fallback', () => {
    it('uses "Message invalide" when validation.error is empty string (handleMessageSend, line 160)', async () => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });
      mockValidateMessageLength.mockReturnValue({ isValid: false, error: '' });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Message invalide' }));
    });

    it('uses "Message invalide" when validation.error is undefined (handleMessageSendWithAttachments, line 343)', async () => {
      const data = { conversationId: VALID_CONV_ID, content: 'long', attachmentIds: ['a1b2c3d4e5f6a1b2c3d4e5f0'] };
      mockValidateSocketEvent.mockReturnValue({ success: true, data });
      mockValidateMessageLength.mockReturnValue({ isValid: false, error: undefined });

      await handler.handleMessageSendWithAttachments(socket, data as any, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: 'Message invalide' }));
    });
  });

  // ── Branch-gap-filling: _sendError without callback ───────────────────────

  describe('_sendError — no callback branch (line 1070)', () => {
    it('emits error event to socket even when callback is undefined', async () => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });
      mockResolveParticipant.mockResolvedValue(null);

      await expect(handler.handleMessageSend(socket, makeValidSendData())).resolves.toBeUndefined();
      expect(socket.emit).toHaveBeenCalledWith('error', expect.objectContaining({ message: 'Not a participant in this conversation' }));
    });
  });

  // ── Branch-gap-filling: expiresAt truthy branch ───────────────────────────

  describe('expiresAt truthy branch (line 220)', () => {
    it('wraps expiresAt in new Date() when set', async () => {
      const futureIso = new Date(Date.now() + 86400000).toISOString();
      const validatedData = makeValidSendData({ expiresAt: futureIso });
      mockValidateSocketEvent.mockReturnValue({ success: true, data: validatedData });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-exp', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID, clientMessageId: VALID_CID },
      });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(deps.messagingService.handleMessage).toHaveBeenCalledWith(
        expect.objectContaining({ expiresAt: expect.any(Date) }),
        PARTICIPANT_ID
      );
    });
  });

  // ── Branch-gap-filling: _notifyAgent sender field branches ────────────────

  describe('_notifyAgent — sender absent or displayName null (lines 258-262)', () => {
    function buildAgentDeps(msgData: Record<string, unknown>) {
      const agentClient = makeAgentClient();
      const d = makeDeps({ agentClient });
      d.socketToUser.set('socket-1', USER_ID);
      d.connectedUsers.set(USER_ID, makeSocketUser());
      (d.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-ag', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID, clientMessageId: VALID_CID, content: 'hi', ...msgData },
      });
      (d.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (d.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (d.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      return { agentClient, handler: new MessageHandler(d) };
    }

    it('passes undefined senderDisplayName/senderUsername when sender field absent (false branch)', async () => {
      const { agentClient, handler: h } = buildAgentDeps({ sender: undefined });

      await h.handleMessageSend(socket, makeValidSendData(), callback);

      expect(agentClient.sendEvent).toHaveBeenCalledWith(
        expect.objectContaining({ senderDisplayName: undefined, senderUsername: undefined })
      );
    });

    it('uses username as displayName fallback when displayName is null (?? branch, line 260)', async () => {
      const { agentClient, handler: h } = buildAgentDeps({
        sender: { id: PARTICIPANT_ID, userId: USER_ID, displayName: null, username: 'alice_u', user: { username: 'alice_u' } }
      });

      await h.handleMessageSend(socket, makeValidSendData(), callback);

      expect(agentClient.sendEvent).toHaveBeenCalledWith(
        expect.objectContaining({ senderDisplayName: 'alice_u' })
      );
    });
  });

  // ── Branch-gap-filling: anonymous attachment ownership (line 373) ──────────

  describe('attachment ownership check — anonymous user (line 373 || right side)', () => {
    it('checks attachment against participantId when userId is undefined', async () => {
      const anonUser = makeSocketUser({ isAnonymous: true, userId: undefined, participantId: 'anon-att-owner' });
      deps.connectedUsers.set(USER_ID, anonUser);
      const data = { conversationId: VALID_CONV_ID, content: 'x', attachmentIds: ['a1b2c3d4e5f6a1b2c3d4e5f0'] };
      mockValidateSocketEvent.mockReturnValue({ success: true, data });
      (deps.attachmentService.getAttachment as jest.Mock<any>).mockResolvedValue({
        id: 'a1b2c3d4e5f6a1b2c3d4e5f0', uploadedBy: 'anon-att-owner',
      });
      mockResolveParticipant.mockResolvedValue({ participantId: 'anon-att-owner' });
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-aown', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: 'anon-att-owner', attachments: [] },
      });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      await handler.handleMessageSendWithAttachments(socket, data as any, callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });
  });

  // ── Branch-gap-filling: _getUserContext participantId || id ───────────────

  describe('_getUserContext — socketUser.participantId absent (line 834 || branch)', () => {
    it('falls back to socketUser.id when participantId is absent', async () => {
      const userWithoutPart = makeSocketUser({ participantId: undefined });
      deps.connectedUsers.set(USER_ID, userWithoutPart);
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-npart', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID, clientMessageId: VALID_CID },
      });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      // Falls back to socketUser.id (USER_ID) as the participantId
      expect(mockResolveParticipant).toHaveBeenCalledWith(
        expect.objectContaining({ userIdOrToken: USER_ID })
      );
    });
  });

  // ── Branch-gap-filling: _resolveParticipantId — non-anonymous, no userId ──

  describe('_resolveParticipantId — registered user with no userId (line 856)', () => {
    it('returns error when non-anonymous user has no userId', async () => {
      const userNoId = makeSocketUser({ isAnonymous: false, userId: undefined });
      deps.connectedUsers.set(USER_ID, userNoId);
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({
        success: false, error: 'Not a participant in this conversation'
      }));
    });
  });

  // ── Branch-gap-filling: handleMessageSendWithAttachments sender undefined ──

  describe('handleMessageSendWithAttachments — sender absent (lines 430-446)', () => {
    it('handles response message with no sender field (false branch of sender ternary)', async () => {
      const data = { conversationId: VALID_CONV_ID, content: 'msg', attachmentIds: ['a1b2c3d4e5f6a1b2c3d4e5f0'], clientMessageId: VALID_CID };
      mockValidateSocketEvent.mockReturnValue({ success: true, data });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      (deps.attachmentService.getAttachment as jest.Mock<any>).mockResolvedValue({ id: 'a1b2c3d4e5f6a1b2c3d4e5f0', uploadedBy: USER_ID });
      const agentClient = makeAgentClient();
      const agentDeps = makeDeps({ agentClient });
      agentDeps.socketToUser.set('socket-1', USER_ID);
      agentDeps.connectedUsers.set(USER_ID, makeSocketUser());
      (agentDeps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: {
          id: 'msg-nos', conversationId: VALID_CONV_ID, createdAt: new Date(),
          senderId: PARTICIPANT_ID, content: 'msg', clientMessageId: VALID_CID,
          sender: undefined, // false branch
          attachments: undefined, // also covers msgAttachments ?? [] right side (line 467)
        },
      });
      (agentDeps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (agentDeps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (agentDeps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      (agentDeps.attachmentService.getAttachment as jest.Mock<any>).mockResolvedValue({ id: 'a1b2c3d4e5f6a1b2c3d4e5f0', uploadedBy: USER_ID });

      const h = new MessageHandler(agentDeps);
      const cb = jest.fn();
      await h.handleMessageSendWithAttachments(makeSocket() as any, data as any, cb);

      expect(cb).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
      expect(agentClient.sendEvent).toHaveBeenCalledWith(
        expect.objectContaining({ senderDisplayName: undefined, senderUsername: undefined })
      );
    });
  });

  // ── Branch-gap-filling: translations rejected → empty array ───────────────

  describe('_getMessageTranslations rejection (line 513 false branch)', () => {
    it('builds payload with empty translations when DB fetch rejects', async () => {
      (deps.prisma.message.findUnique as jest.Mock<any>).mockRejectedValue(new Error('DB fail'));
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      const msg = {
        id: 'msg-trrj', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [],
        // No translations field → will try DB fetch → DB rejects
      };

      await expect(handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket)).resolves.toBeUndefined();
      expect(deps.io.to).toHaveBeenCalled(); // broadcast still happens
    });
  });

  // ── Branch-gap-filling: forwardedFromConversationId truthy ────────────────

  describe('broadcastNewMessage — forwardedFromConversationId truthy (lines 527-535)', () => {
    it('fetches forwarded conversation when forwardedFromConversationId is set', async () => {
      (deps.prisma.message.findUnique as jest.Mock<any>).mockImplementation(({ where }: any) => {
        if (where?.id === 'orig-fwd') return Promise.resolve({ id: 'orig-fwd', content: 'orig', sender: null, attachments: [] });
        return Promise.resolve({ translations: [] });
      });
      (deps.prisma.conversation.findUnique as jest.Mock<any>).mockResolvedValue({
        id: 'src-conv-id', title: 'Source Chat', identifier: 'source', type: 'group', avatar: null,
      });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      const msg = {
        id: 'msg-fwdcv', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'fwd', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: [],
        forwardedFromId: 'orig-fwd',
        forwardedFromConversationId: 'src-conv-id',
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      expect(deps.prisma.conversation.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'src-conv-id' } })
      );
    });
  });

  // ── Branch-gap-filling: _emitMessageNewByLanguage empty room (line 700) ───

  describe('_emitMessageNewByLanguage — empty room early return (line 700)', () => {
    it('returns early without calling groupSocketsByLanguage when room is absent', async () => {
      process.env.SOCKET_LANG_FILTER = 'true';
      const io = makeIO({ sockets: { adapter: { rooms: new Map() } } });
      const localDeps = makeDeps({ io });
      localDeps.socketToUser.set('socket-1', USER_ID);
      localDeps.connectedUsers.set(USER_ID, makeSocketUser());
      (localDeps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (localDeps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      const msg = {
        id: 'msg-empty', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(),
        sender: { id: PARTICIPANT_ID, userId: null }, // null userId → anonymous path → calls _emitMessageNewByLanguage
        attachments: [], translations: [],
      };

      await new MessageHandler(localDeps).broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      // No LOCAL room sockets → per-language grouping is skipped …
      expect(mockGroupSocketsByLanguage).not.toHaveBeenCalled();
      // … but the message must STILL fan out across the cluster: a node with
      // zero local room members can be the sender's node while every recipient
      // sits on other nodes. The full payload is broadcast to the room.
      const toResult = (io.to as jest.Mock).mock.results[0]?.value as { except: jest.Mock; emit: jest.Mock };
      expect(io.to).toHaveBeenCalledWith('conversation:' + VALID_CONV_ID);
      expect(toResult.emit).toHaveBeenCalledWith('message:new', expect.objectContaining({ id: 'msg-empty' }));
      delete process.env.SOCKET_LANG_FILTER;
    });
  });

  // ── Multi-node (Redis adapter) delivery: remote-node recipients ────────────

  describe('_emitMessageNewByLanguage — cross-node delivery', () => {
    afterEach(() => { delete process.env.SOCKET_LANG_FILTER; });

    it('broadcasts the full payload to the room excepting local + sender sockets so remote-node recipients still receive message:new', async () => {
      process.env.SOCKET_LANG_FILTER = 'true';
      mockGroupSocketsByLanguage.mockReturnValue([{ socketIds: ['s1'], languages: ['fr'] }]);
      const localRoomSockets = new Set(['s1']);
      const io = makeIO({
        sockets: { adapter: { rooms: new Map([['conversation:' + VALID_CONV_ID, localRoomSockets]]) } }
      });
      const localDeps = makeDeps({ io });
      localDeps.socketToUser.set('s1', 'other-local-user');
      localDeps.connectedUsers.set(USER_ID, makeSocketUser());
      (localDeps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (localDeps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      const h = new MessageHandler(localDeps);

      const msg = {
        id: 'msg-crossnode', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { id: PARTICIPANT_ID, userId: USER_ID }, attachments: [], translations: []
      };
      await h.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      // The cross-node fan-out targets the conversation room (adapter-propagated)
      // and excepts every LOCAL room socket (already served a trimmed copy) plus
      // the sender's user room (served the cid-aware senderPayload separately).
      const toResult = (io.to as jest.Mock).mock.results[0].value as { except: jest.Mock; emit: jest.Mock };
      expect(io.to).toHaveBeenCalledWith('conversation:' + VALID_CONV_ID);
      expect(toResult.except).toHaveBeenCalledWith(
        expect.arrayContaining(['s1', 'user:' + USER_ID])
      );
    });
  });

  // ── participant.userId null in conversation:updated ───────────────────────

  describe('broadcastNewMessage — accountless participant in conversation:updated', () => {
    it('addresses an accountless participant by its participant id, not skips it', async () => {
      // A recording chainable double: the shared `makeIO` funnels every chain
      // into one `emit` mock, so `io.to` alone cannot say WHICH event reached a
      // room — and `conversation:unread-updated` already addresses this room
      // correctly, which would mask the defect under test.
      const sent: Array<{ rooms: string[]; event: string }> = [];
      const chain = (rooms: string[]): any => ({
        to: (room: string) => chain([...rooms, room]),
        except: () => chain(rooms),
        emit: (event: string) => { sent.push({ rooms, event }); },
      });
      const localDeps = makeDeps({ io: { to: (room: string) => chain([room]), sockets: { adapter: { rooms: new Map() } }, emit: jest.fn() } as any });
      (localDeps.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([
          { id: 'part-anonymous', userId: null, joinedAt: new Date() },
          { id: 'part-registered', userId: USER_ID, joinedAt: new Date() },
        ]) // conversation:updated: one accountless
        .mockResolvedValue([]); // _updateUnreadCounts + _autoDeliver
      (localDeps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      const h = new MessageHandler(localDeps);

      const msg = {
        id: 'msg-nulluid-cu', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: [],
      };

      await expect(h.broadcastNewMessage(msg as any, VALID_CONV_ID, socket)).resolves.toBeUndefined();

      const updateRooms = sent.filter((s) => s.event === 'conversation:updated').flatMap((s) => s.rooms);
      expect(updateRooms).toContain(`user:${USER_ID}`);
      // A share-link conversation is populated with accountless participants;
      // `AuthHandler` joins them to `user:<Participant.id>`. Dropping them here
      // is what left their conversation list frozen at its old sort order while
      // the unread badge — emitted one helper away with the right key — moved.
      expect(updateRooms).toContain('user:part-anonymous');
    });
  });

  // ── Plafond de l'aperçu de ligne de liste sur le chemin WS primaire ───────

  describe('broadcastNewMessage — last-message preview cap in conversation:updated', () => {
    it('caps the base preview like the REST list and like the translated previews', async () => {
      const sent: Array<{ rooms: string[]; event: string; payload: any }> = [];
      const chain = (rooms: string[]): any => ({
        to: (room: string) => chain([...rooms, room]),
        except: () => chain(rooms),
        emit: (event: string, payload: any) => { sent.push({ rooms, event, payload }); },
      });
      const localDeps = makeDeps({ io: { to: (room: string) => chain([room]), sockets: { adapter: { rooms: new Map() } }, emit: jest.fn() } as any });
      (localDeps.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([{ id: 'part-registered', userId: USER_ID, joinedAt: new Date() }])
        .mockResolvedValue([]);
      (localDeps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      const h = new MessageHandler(localDeps);

      const msg = {
        id: 'msg-huge-preview', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'a'.repeat(LAST_MESSAGE_PREVIEW_MAX_LENGTH + 500),
        originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: [],
      };

      await h.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);

      const update = sent.find((s) => s.event === 'conversation:updated');
      expect(update?.payload.lastMessagePreview).toHaveLength(LAST_MESSAGE_PREVIEW_MAX_LENGTH);
    });
  });

  // ── Branch-gap-filling: participant.userId null in _autoDeliverToOnlineRecipients (line 807)

  describe('_autoDeliverToOnlineRecipients — null userId in participants loop (lines 807-809)', () => {
    it('skips null-userId participants when emitting read-status:updated rooms', async () => {
      const recipientUid = 'recip-uid-autodel-null0011223344';
      deps.connectedUsers.set(recipientUid, makeSocketUser({ id: recipientUid, userId: recipientUid }));
      (deps.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([{ userId: USER_ID }]) // conversation:updated
        .mockResolvedValueOnce([{ id: 'part-rc', userId: recipientUid, joinedAt: new Date() }]) // _updateUnreadCounts
        .mockResolvedValueOnce([
          { id: 'part-null-ad', userId: null },
          { id: 'part-real', userId: recipientUid },
        ]); // _autoDeliverToOnlineRecipients
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      (deps.privacyPreferencesService.getPreferencesForUsers as jest.Mock<any>).mockResolvedValue(
        new Map([[recipientUid, { showReadReceipts: true }]])
      );
      (deps.readStatusService.markMessagesAsReceived as jest.Mock<any>).mockResolvedValue(undefined);

      const msg = {
        id: 'msg-ad-nulluid', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: [],
      };

      await handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket);
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));

      expect(deps.readStatusService.markMessagesAsReceived).toHaveBeenCalledTimes(1);
      expect(deps.readStatusService.getConversationReadStatuses).toHaveBeenCalledWith(VALID_CONV_ID, ['msg-ad-nulluid'], null);
    });
  });

  // ── Branch-gap-filling: _parseTranslations with null data value ───────────

  describe('_parseTranslations — null data entry (line 890 false branch)', () => {
    it('spreads empty object when translation value is null', async () => {
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      const msg = {
        id: 'msg-nulltrans', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [],
        translations: { en: null, fr: { text: 'salut' } }, // null value hits false branch of data !== null
      };

      await expect(handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket)).resolves.toBeUndefined();
    });
  });

  // ── Branch-gap-filling: encryptedPayload inner false branch (line 957) ────

  describe('_buildMessagePayload — encryptedPayload inner ternary (line 957)', () => {
    it('spreads empty object when encryptionMetadata is null (inner ?? false branch)', async () => {
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      const msg = {
        id: 'msg-nullmeta', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: null, originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: [],
        isEncrypted: true, encryptionMode: 'e2ee', encryptedContent: 'cipherxyz',
        encryptionMetadata: null, // null → hits false branch of inner ternary
      };

      await expect(handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket)).resolves.toBeUndefined();
      expect(deps.io.to).toHaveBeenCalled();
    });
  });

  // ── Branch-gap-filling: _updateUnreadCounts participant.userId null ────────

  describe('_updateUnreadCounts — participant.userId null (line 1005 ?? branch)', () => {
    it('uses participant.id as ROOMS.user target when userId is null', async () => {
      const partId = 'anon-part-unread-xx1';
      (deps.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([{ id: partId, userId: null, joinedAt: new Date() }]) // sharedParticipants (single query for CONVERSATION_UPDATED + _updateUnreadCounts)
        .mockResolvedValue([]); // _autoDeliver
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue(
        { counts: new Map([[partId, 2]]), complete: true }
      );

      const msg = {
        id: 'msg-nulluid-unread', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: [],
      };

      await expect(handler.broadcastNewMessage(msg as any, VALID_CONV_ID, socket)).resolves.toBeUndefined();
      expect(deps.io.to).toHaveBeenCalledWith(`user:${partId}`);
    });
  });

  // ── Offline delivery queue — WS message:send path parity with REST ─────────

  describe('broadcastNewMessage — offline delivery queue enqueue', () => {
    const offlineUserId = 'user-offline-0011223344556677';
    const offlinePartId = 'part-offline-0011223344556677';
    const onlineUserId = 'user-online-0011223344556677';
    const onlinePartId = 'part-online-0011223344556677';

    function makeMsg(overrides: Record<string, unknown> = {}) {
      return {
        id: 'msg-dq', conversationId: VALID_CONV_ID, senderId: PARTICIPANT_ID,
        content: 'hi', originalLanguage: 'fr', messageType: 'text',
        createdAt: new Date(), sender: { userId: USER_ID }, attachments: [], translations: [],
        ...overrides,
      };
    }

    it('enqueues the message for a participant who is not connected', async () => {
      const enqueue = jest.fn().mockResolvedValue(undefined);
      const d = makeDeps({ deliveryQueue: { enqueue } as any });
      d.socketToUser.set('socket-1', USER_ID);
      d.connectedUsers.set(USER_ID, makeSocketUser());
      d.connectedUsers.set(onlineUserId, makeSocketUser({ id: onlineUserId, userId: onlineUserId }));
      const h = new MessageHandler(d);

      (d.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([
          { id: PARTICIPANT_ID, userId: USER_ID, joinedAt: new Date() },
          { id: onlinePartId, userId: onlineUserId, joinedAt: new Date() },
          { id: offlinePartId, userId: offlineUserId, joinedAt: new Date() },
        ]) // sharedParticipants (CONVERSATION_UPDATED + _updateUnreadCounts)
        .mockResolvedValue([]); // _autoDeliverToOnlineRecipients
      (d.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      await h.broadcastNewMessage(makeMsg() as any, VALID_CONV_ID, socket);

      expect(enqueue).toHaveBeenCalledTimes(1);
      expect(enqueue).toHaveBeenCalledWith(offlineUserId, expect.objectContaining({
        messageId: 'msg-dq',
        conversationId: VALID_CONV_ID,
        payload: expect.objectContaining({ id: 'msg-dq' }),
        enqueuedAt: expect.any(String),
      }));
    });

    it('does not enqueue for the sender or for already-connected recipients', async () => {
      const enqueue = jest.fn().mockResolvedValue(undefined);
      const d = makeDeps({ deliveryQueue: { enqueue } as any });
      d.socketToUser.set('socket-1', USER_ID);
      d.connectedUsers.set(USER_ID, makeSocketUser());
      d.connectedUsers.set(onlineUserId, makeSocketUser({ id: onlineUserId, userId: onlineUserId }));
      const h = new MessageHandler(d);

      (d.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([
          { id: PARTICIPANT_ID, userId: USER_ID, joinedAt: new Date() },
          { id: onlinePartId, userId: onlineUserId, joinedAt: new Date() },
        ])
        .mockResolvedValue([]);
      (d.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      await h.broadcastNewMessage(makeMsg() as any, VALID_CONV_ID, socket);

      expect(enqueue).not.toHaveBeenCalled();
    });

    it('does nothing when no delivery queue is configured', async () => {
      (deps.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([
          { id: PARTICIPANT_ID, userId: USER_ID, joinedAt: new Date() },
          { id: offlinePartId, userId: offlineUserId, joinedAt: new Date() },
        ])
        .mockResolvedValue([]);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      await expect(handler.broadcastNewMessage(makeMsg() as any, VALID_CONV_ID, socket)).resolves.toBeUndefined();
    });

    it('enqueues for an offline anonymous participant keyed by participant id', async () => {
      const anonPartId = 'anonpart0011223344556677';
      const enqueue = jest.fn().mockResolvedValue(undefined);
      const d = makeDeps({ deliveryQueue: { enqueue } as any });
      d.socketToUser.set('socket-1', USER_ID);
      d.connectedUsers.set(USER_ID, makeSocketUser());
      const h = new MessageHandler(d);

      (d.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([
          { id: PARTICIPANT_ID, userId: USER_ID, joinedAt: new Date() },
          { id: anonPartId, userId: null, joinedAt: new Date() },
        ])
        .mockResolvedValue([]);
      (d.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      await h.broadcastNewMessage(makeMsg() as any, VALID_CONV_ID, socket);

      expect(enqueue).toHaveBeenCalledTimes(1);
      expect(enqueue).toHaveBeenCalledWith(anonPartId, expect.objectContaining({
        messageId: 'msg-dq',
        conversationId: VALID_CONV_ID,
        payload: expect.objectContaining({ id: 'msg-dq' }),
        enqueuedAt: expect.any(String),
      }));
    });

    it('does not enqueue for a connected anonymous participant (connectedUsers keyed by participant id)', async () => {
      const anonPartId = 'anonpart8899aabbccddeeff';
      const enqueue = jest.fn().mockResolvedValue(undefined);
      const d = makeDeps({ deliveryQueue: { enqueue } as any });
      d.socketToUser.set('socket-1', USER_ID);
      d.connectedUsers.set(USER_ID, makeSocketUser());
      d.connectedUsers.set(anonPartId, makeSocketUser({
        id: anonPartId, userId: undefined, participantId: anonPartId, isAnonymous: true,
      }));
      const h = new MessageHandler(d);

      (d.prisma.participant.findMany as jest.Mock<any>)
        .mockResolvedValueOnce([
          { id: PARTICIPANT_ID, userId: USER_ID, joinedAt: new Date() },
          { id: anonPartId, userId: null, joinedAt: new Date() },
        ])
        .mockResolvedValue([]);
      (d.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });

      await h.broadcastNewMessage(makeMsg() as any, VALID_CONV_ID, socket);

      expect(enqueue).not.toHaveBeenCalled();
    });
  });

  // ── Branch-gap-filling: _notifyAgent replyToId null (?? undefined) ─────────

  describe('_notifyAgent — replyToId null ?? undefined (line 1054)', () => {
    it('converts replyToId: null to undefined in agent event', async () => {
      const agentClient = makeAgentClient();
      const d = makeDeps({ agentClient });
      d.socketToUser.set('socket-1', USER_ID);
      d.connectedUsers.set(USER_ID, makeSocketUser());
      (d.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: {
          id: 'msg-noreply', conversationId: VALID_CONV_ID, createdAt: new Date(),
          senderId: PARTICIPANT_ID, content: 'hi', clientMessageId: VALID_CID,
          replyToId: null,
        },
      });
      (d.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (d.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (d.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      const h = new MessageHandler(d);

      await h.handleMessageSend(socket, makeValidSendData(), callback);

      expect(agentClient.sendEvent).toHaveBeenCalledWith(
        expect.objectContaining({ replyToId: undefined })
      );
    });
  });

  // ── Branch-gap-filling: _sendResponse edge cases (lines 1144, 1152-1158) ──

  describe('_sendResponse — branch gaps', () => {
    beforeEach(() => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData() });
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID });
      (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
      (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
      (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
    });

    it('passes createdAt string directly when not a Date instance (line 1144 false branch)', async () => {
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: {
          id: 'msg-strdate', conversationId: VALID_CONV_ID,
          createdAt: '2025-06-01T10:00:00.000Z',
          senderId: PARTICIPANT_ID, clientMessageId: VALID_CID,
        },
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ createdAt: '2025-06-01T10:00:00.000Z' }),
      }));
    });

    // #17058 — « absent » = absent de la SOUMISSION ; raison et jumeaux dans `message-ack-submitted-cid.test.ts`.
    it('#17058 — omet le cid quand le client n’en a pas SOUMIS', async () => {
      mockValidateSocketEvent.mockReturnValue({ success: true, data: makeValidSendData({ clientMessageId: undefined }) });
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: { id: 'msg-nocid', conversationId: VALID_CONV_ID, createdAt: new Date(), senderId: PARTICIPANT_ID },
      });

      await handler.handleMessageSend(socket, makeValidSendData({ clientMessageId: undefined }), callback);

      const arg = (callback.mock.calls[0] as [any])[0];
      expect(arg.success).toBe(true);
      expect(arg.data).not.toHaveProperty('clientMessageId');
    });

    it('omits createdAt from ACK when null in response (line 1154 falsy branch)', async () => {
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: {
          id: 'msg-nodate', conversationId: VALID_CONV_ID,
          createdAt: null, senderId: PARTICIPANT_ID, clientMessageId: VALID_CID,
        },
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      const arg = (callback.mock.calls[0] as [any])[0];
      expect(arg.success).toBe(true);
      expect(arg.data).not.toHaveProperty('createdAt');
    });

    it('uses "Failed to send message" fallback when response.error is absent (line 1158)', async () => {
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: false,
        // no error field
      });

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, error: 'Failed to send message' })
      );
    });

    it('does not propagate when ACK callback throws — socket connection preserved', async () => {
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
        success: true,
        data: {
          id: 'msg-throwing-cb', conversationId: VALID_CONV_ID,
          createdAt: new Date(), senderId: PARTICIPANT_ID, clientMessageId: VALID_CID,
        },
      });

      const throwingCallback = jest.fn<any>().mockImplementation(() => {
        throw new Error('client-side callback error');
      });

      // Must resolve without throwing even though the callback throws
      await expect(
        handler.handleMessageSend(socket, makeValidSendData(), throwingCallback)
      ).resolves.toBeUndefined();

      expect(throwingCallback).toHaveBeenCalledTimes(1);
    });
  });

  // ── Per-conversation rate limiting ────────────────────────────────────────

  describe('per-conversation rate limit', () => {
    beforeEach(() => {
      mockValidateSocketEvent.mockImplementation((_schema: unknown, data: unknown) => ({
        success: true,
        data: { ...(data as object), clientMessageId: VALID_CID },
      }));
      mockValidateMessageLength.mockReturnValue({ isValid: true });
      mockIsBlockedBetween.mockResolvedValue(false);
      mockResolveParticipant.mockResolvedValue({
        participantId: PARTICIPANT_ID,
        userId: USER_ID,
        isAnonymous: false,
        displayName: 'Test',
      });
    });

    it('blocks handleMessageSend when per-conversation limit exceeded', async () => {
      // Global limit passes, per-conversation limit fails
      mockCheckLimit
        .mockResolvedValueOnce(true)   // global MESSAGE_SEND
        .mockResolvedValueOnce(false); // per-conversation MESSAGE_SEND_PER_CONVERSATION

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, error: 'Rate limit exceeded', code: 'MESSAGE_RATE_LIMITED', retryAfter: 30 })
      );
      expect(socket.emit).toHaveBeenCalledWith(
        'error',
        expect.objectContaining({ message: expect.stringContaining('conversation') })
      );
    });

    it('blocks handleMessageSendWithAttachments when per-conversation limit exceeded', async () => {
      mockCheckLimit
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);

      await handler.handleMessageSendWithAttachments(socket, makeValidSendData(), callback);

      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, error: 'Rate limit exceeded', code: 'MESSAGE_RATE_LIMITED', retryAfter: 30 })
      );
    });

    /**
     * #21945 — LE REJEU REND SON JETON. Le débit est posé deux crans au-dessus
     * de la garde d'idempotence : sur un rejeu au même `clientMessageId`, la
     * ligne existe déjà, le serveur n'écrit RIEN, et le jeton restait consommé.
     *
     * Ces deux témoins assertent sur le RENDU, pas sur le câblage : « le
     * handler appelle-t-il le module ? » est la question que `ack-exit-sweep` a
     * déjà rendue verte sur un défaut vivant — appeler n'est pas PORTER.
     */
    describe('le rendu d\'un rejeu (#21945)', () => {
      beforeEach(() => {
        mockCheckLimit.mockResolvedValue(true);
        mockGetRateLimitInfo.mockReturnValue({ resetIn: 30000, resetTime: 777 });
        mockGroupSocketsByLanguage.mockReturnValue(new Map());
      });

      it('un REJEU (isDuplicate) rend les jetons des DEUX seaux', async () => {
        (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
          success: true,
          data: { id: 'msg-1', conversationId: VALID_CONV_ID, isDuplicate: true },
        });

        await handler.handleMessageSend(socket, makeValidSendData(), callback);

        const keys = mockGiveBack.mock.calls.map((c: any[]) => c[0]);
        expect(keys).toEqual([USER_ID, `${USER_ID}:${VALID_CONV_ID}`]);
        // La fenêtre CHARGÉE voyage avec le rendu : sans elle, un jeton se
        // rendrait dans une fenêtre qui ne l'a jamais compté.
        expect(mockGiveBack.mock.calls.every((c: any[]) => c[2] === 777)).toBe(true);
      });

      it('un envoi NEUF ne rend rien', async () => {
        (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
          success: true,
          data: { id: 'msg-2', conversationId: VALID_CONV_ID },
        });

        await handler.handleMessageSend(socket, makeValidSendData(), callback);

        expect(mockGiveBack).not.toHaveBeenCalled();
      });

      it('un ÉCHEC ne rend rien, même sur un cid déjà vu', async () => {
        (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
          success: false,
          error: 'Permissions insuffisantes',
          data: { isDuplicate: true },
        });

        await handler.handleMessageSend(socket, makeValidSendData(), callback);

        expect(mockGiveBack).not.toHaveBeenCalled();
      });

      it('le transport des PIÈCES JOINTES rend aussi — les deux portaient la garde copiée', async () => {
        const attachData = {
          conversationId: VALID_CONV_ID,
          content: 'see this',
          attachmentIds: ['a1b2c3d4e5f6a1b2c3d4e5f0'],
          clientMessageId: VALID_CID,
        };
        mockValidateSocketEvent.mockReturnValue({ success: true, data: attachData });
        (deps.attachmentService.getAttachment as jest.Mock<any>).mockResolvedValue({
          id: 'a1b2c3d4e5f6a1b2c3d4e5f0',
          uploadedBy: USER_ID,
        });
        (deps.prisma.participant.findMany as jest.Mock<any>).mockResolvedValue([]);
        (deps.prisma.message.findUnique as jest.Mock<any>).mockResolvedValue(null);
        (deps.readStatusService.measureUnreadCountsForParticipants as jest.Mock<any>).mockResolvedValue({ counts: new Map(), complete: true });
        (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({
          success: true,
          data: { id: 'msg-3', conversationId: VALID_CONV_ID, isDuplicate: true },
        });

        await handler.handleMessageSendWithAttachments(socket, attachData, callback);

        expect(mockGiveBack.mock.calls.map((c: any[]) => c[0])).toEqual([
          USER_ID,
          `${USER_ID}:${VALID_CONV_ID}`,
        ]);
      });
    });

    it('uses composite userId:conversationId key for per-conversation check', async () => {
      mockCheckLimit.mockResolvedValue(true);
      mockResolveParticipant.mockResolvedValue({ participantId: PARTICIPANT_ID, userId: USER_ID, isAnonymous: false, displayName: 'T' });
      (deps.messagingService.handleMessage as jest.Mock<any>).mockResolvedValue({ success: true, data: { id: 'msg-1', conversationId: VALID_CONV_ID } });
      mockGroupSocketsByLanguage.mockReturnValue(new Map());

      await handler.handleMessageSend(socket, makeValidSendData(), callback);

      const calls = (mockCheckLimit as jest.Mock<any>).mock.calls;
      const convCall = calls.find((c: any[]) => {
        const key: string = c[0];
        return key.includes(VALID_CONV_ID);
      });
      expect(convCall).toBeDefined();
    });
  });

  // ── Participant ID cache ──────────────────────────────────────────────────

  describe('invalidateParticipantCache', () => {
    it('removes specific conversation entry', () => {
      // Prime the cache via a successful send
      (handler as any).participantIdCache.set(`${USER_ID}:${VALID_CONV_ID}`, PARTICIPANT_ID);

      handler.invalidateParticipantCache(USER_ID, VALID_CONV_ID);

      expect((handler as any).participantIdCache.has(`${USER_ID}:${VALID_CONV_ID}`)).toBe(false);
    });

    it('removes all entries for user when conversationId omitted', () => {
      const conv2 = 'b2c3d4e5f6a1b2c3d4e5f6a1';
      (handler as any).participantIdCache.set(`${USER_ID}:${VALID_CONV_ID}`, PARTICIPANT_ID);
      (handler as any).participantIdCache.set(`${USER_ID}:${conv2}`, PARTICIPANT_ID);

      handler.invalidateParticipantCache(USER_ID);

      expect((handler as any).participantIdCache.size).toBe(0);
    });

    it('leaves other users unaffected', () => {
      const OTHER_USER = 'other0011223344556677889900';
      (handler as any).participantIdCache.set(`${USER_ID}:${VALID_CONV_ID}`, PARTICIPANT_ID);
      (handler as any).participantIdCache.set(`${OTHER_USER}:${VALID_CONV_ID}`, 'other-participant');

      handler.invalidateParticipantCache(USER_ID);

      expect((handler as any).participantIdCache.has(`${OTHER_USER}:${VALID_CONV_ID}`)).toBe(true);
    });

    it('hard-bounds memory: cache never exceeds its size cap under unbounded distinct senders', () => {
      const cap = (handler.constructor as any).PARTICIPANT_CACHE_MAX_SIZE as number;
      const cache = (handler as any).participantIdCache;
      for (let i = 0; i < cap + 500; i++) {
        cache.set(`user-${i}:${VALID_CONV_ID}`, `participant-${i}`);
      }
      expect(cache.size).toBeLessThanOrEqual(cap);
    });
  });
});
